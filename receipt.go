package consent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"slices"
	"time"
)

var (
	ErrStalePolicy = errors.New("consent policy changed")
	ErrConflict    = errors.New("consent event conflicts with an existing event")
)

type Choices struct {
	Preferences bool `json:"preferences"`
	Analytics   bool `json:"analytics"`
	Marketing   bool `json:"marketing"`
}

func (c *Choices) UnmarshalJSON(b []byte) error {
	var raw struct {
		Preferences *bool `json:"preferences"`
		Analytics   *bool `json:"analytics"`
		Marketing   *bool `json:"marketing"`
	}
	if err := decodeStrictBytes(b, &raw); err != nil {
		return err
	}
	if raw.Preferences == nil || raw.Analytics == nil || raw.Marketing == nil {
		return errors.New("all choices must be booleans")
	}
	*c = Choices{*raw.Preferences, *raw.Analytics, *raw.Marketing}
	return nil
}

// Evidence identifies variants in the immutable policy without a URL, IP or user ID.
type Evidence struct {
	ControlsRevision string            `json:"controls_revision,omitempty"`
	Channel          string            `json:"channel,omitempty"`
	Descriptions     map[string]string `json:"descriptions,omitempty"`
	Action           string            `json:"action"`
	Notices          map[string]string `json:"notices"`
	ServiceID        string            `json:"service_id,omitempty"`
	Controls         string            `json:"controls,omitempty"`
}

func (e Evidence) validate(p Policy, s Submission) error {
	invalid := errors.New("invalid consent evidence")
	if e.Controls != "" && !localePattern.MatchString(e.Controls) {
		return invalid
	}
	if e.ControlsRevision != "" && !identifierPattern.MatchString(e.ControlsRevision) {
		return invalid
	}
	if e.Channel != "" {
		channel := "browser"
		if e.Action == "privacy_signal" {
			channel = "signal"
		} else if e.Action == "embed" {
			channel = "embed"
		}
		if e.Channel != channel {
			return invalid
		}
	}
	for id, language := range e.Descriptions {
		found := false
		for _, service := range p.Services {
			if service.ID == id {
				_, found = service.Descriptions[language]
				break
			}
		}
		if !found {
			return invalid
		}
	}
	if e.Action != "embed" && e.ServiceID != "" {
		return invalid
	}
	switch e.Action {
	case "embed":
		if s.Choices != (Choices{}) || e.ServiceID == "" {
			return invalid
		}
		found := false
		for _, service := range p.Services {
			if service.ID == e.ServiceID && (service.Kind == "youtube" || service.Kind == "google_maps") {
				found = true
			}
		}
		if !found {
			return invalid
		}
	case "privacy_signal":
		if s.PrivacySignals == nil || !s.PrivacySignals.GPC || s.Choices.Marketing {
			return invalid
		}
	case "reject":
		if s.Choices != (Choices{}) {
			return invalid
		}
	case "opt_out":
		if s.Restrictions == nil || !s.Restrictions.Any() {
			return invalid
		}
	case "accept", "preferences", "confirm":
	default:
		return invalid
	}
	if _, ok := p.Notices[e.Notices["base"]]; !ok {
		return invalid
	}
	displayed := e.Notices["base"] == s.Locale
	for profile, language := range e.Notices {
		if profile == "base" {
			continue
		}
		if p.Regional == nil || s.Region == nil || !slices.Contains(s.Region.ApplicableProfiles, profile) {
			return invalid
		}
		if _, ok := p.Regional.Notices[profile][language]; !ok {
			return invalid
		}
		displayed = displayed || language == s.Locale
	}
	if !displayed {
		return invalid
	}
	if p.Regional != nil && s.Region != nil {
		for _, id := range s.Region.ApplicableProfiles {
			if len(p.Regional.Notices[id]) > 0 && e.Notices[id] == "" {
				return invalid
			}
		}
	}
	return nil
}

// Submission is an unauthenticated report of a browser choice, not proof of identity.
type Submission struct {
	Evidence          *Evidence        `json:"evidence,omitempty"`
	EventID           string           `json:"event_id"`
	PreviousReceiptID string           `json:"previous_receipt_id,omitempty"`
	Site              string           `json:"site"`
	Epoch             string           `json:"epoch"`
	PolicyVersion     int64            `json:"policy_version"`
	Locale            string           `json:"locale"`
	Choices           Choices          `json:"choices"`
	DecidedAt         time.Time        `json:"decided_at"`
	Sequence          int64            `json:"sequence"`
	Region            *RegionSelection `json:"region,omitempty"`
	PrivacySignals    *PrivacySignals  `json:"privacy_signals,omitempty"`
	Restrictions      *Processing      `json:"restrictions,omitempty"`
}

func DecodeSubmission(r io.Reader) (Submission, error) {
	var b json.RawMessage
	if err := decodeStrict(r, MaxSubmissionBytes, &b); err != nil {
		return Submission{}, err
	}
	var s Submission
	if err := decodeStrict(bytes.NewReader(b), MaxSubmissionBytes, &s); err != nil {
		return Submission{}, err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(b, &fields); err != nil {
		return Submission{}, err
	}
	if _, ok := fields["choices"]; !ok {
		return Submission{}, errors.New("choices are required")
	}
	return s, nil
}

func (s Submission) Validate(p Policy, now time.Time) error {
	if s.Site != p.Site || s.Epoch != p.Epoch || s.PolicyVersion != p.Version {
		return ErrStalePolicy
	}
	if !identifierPattern.MatchString(s.EventID) || (s.PreviousReceiptID != "" && !identifierPattern.MatchString(s.PreviousReceiptID)) || s.Sequence < 1 || s.Sequence > MaxSafeInteger {
		return errors.New("invalid event identity")
	}
	if s.Evidence != nil {
		if err := s.Evidence.validate(p, s); err != nil {
			return err
		}
	}
	if !NoticeLocaleAvailable(p, s.Region, s.Locale) {
		return errors.New("unsupported notice locale")
	}
	if s.DecidedAt.IsZero() || s.DecidedAt.After(now.Add(5*time.Minute)) || s.DecidedAt.Before(now.Add(-24*time.Hour)) {
		return errors.New("decision timestamp outside permitted window")
	}
	return nil
}

// Receipt retains the immutable policy used to interpret a decision. Hosts must
// avoid adding IP addresses, full visited URLs, or fingerprinting data by default.
type Receipt struct {
	ID         string     `json:"receipt_id"`
	Submission Submission `json:"submission"`
	Policy     Policy     `json:"policy"`
	ReceivedAt time.Time  `json:"received_at"`
	ExpiresAt  time.Time  `json:"expires_at"`
}

type Config struct {
	ReceiptVersion      int              `json:"receipt_version,omitempty"`
	Enabled             bool             `json:"enabled"`
	Policy              Policy           `json:"policy"`
	AllowedServices     []string         `json:"allowed_services"`
	ReceiptURL          string           `json:"receipt_url,omitempty"`
	RecheckAfterSeconds int              `json:"recheck_after_seconds"`
	Region              *RegionSelection `json:"region,omitempty"`
	PrivacySignals      *PrivacySignals  `json:"privacy_signals,omitempty"`
}

func (c Config) Validate() error {
	if err := c.Policy.Validate(); err != nil {
		return err
	}
	if c.ReceiptVersion != 0 && c.ReceiptVersion != 2 {
		return errors.New("invalid receipt version")
	}
	if c.RecheckAfterSeconds < 1 || c.RecheckAfterSeconds > 3600 {
		return errors.New("invalid recheck interval")
	}
	if c.ReceiptURL != "" && (!ValidURL(c.ReceiptURL, true) || c.ReceiptURL[0] != '/') {
		return errors.New("receipt URL must be a same-origin path")
	}
	known := map[string]bool{}
	for _, s := range c.Policy.Services {
		known[s.ID] = true
	}
	seen := map[string]bool{}
	if c.AllowedServices == nil {
		return errors.New("allowed_services must be an array")
	}
	if c.Region != nil {
		if err := c.Region.Validate(); err != nil {
			return err
		}
	}
	for _, id := range c.AllowedServices {
		if !known[id] || seen[id] {
			return errors.New("invalid allowed service")
		}
		seen[id] = true
	}
	return nil
}

type ConfigProvider interface {
	CurrentConfig(context.Context) (Config, error)
}
type ConfigProviderFunc func(context.Context) (Config, error)

func (f ConfigProviderFunc) CurrentConfig(ctx context.Context) (Config, error) { return f(ctx) }

// ReceiptStore implementations MUST, in one atomic operation:
//   - compare the policy with the site's currently active policy (ErrStalePolicy),
//   - reject a reused event ID with a different submission (ErrConflict),
//   - return the original receipt for an identical retry, and
//   - append the receipt and exact immutable policy snapshot durably.
//
// Event IDs are scoped to a site and epoch. A receipt must be durable before this
// method succeeds. The HTTP handler validates input, but adapters should enforce
// invariants too. Policy snapshots remain while referenced by retained receipts.
// The host owns policy publication, retention scheduling, and backup retention.
// For requests carrying WithRequestPrivacy context, adapters MUST also invoke
// ValidateRequestPrivacy against the locked current policy before deduplication
// or append. Regional selection and newly asserted GPC must not reuse an older
// affirmative acknowledgement. Historical receipts can retain omitted optional
// regional fields; new HTTP requests always supply the complete context.
type ReceiptStore interface {
	Record(context.Context, Policy, Submission, time.Time) (Receipt, error)
}

func decodeStrictBytes(b []byte, v any) error {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	for k := range raw {
		if k != "preferences" && k != "analytics" && k != "marketing" {
			return errors.New("unknown choices field")
		}
	}
	return json.Unmarshal(b, v)
}
