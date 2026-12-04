package consent

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
)

// RegionalRulesVersion identifies a location/profile catalogue, not a claim of
// legal certification. Every profile keeps optional services behind opt-in.
const RegionalRulesVersion = "2026-12-03"

var (
	ErrStaleRegion     = errors.New("consent region changed")
	ErrPrivacySignals  = errors.New("consent privacy signals changed")
	subdivisionPattern = regexp.MustCompile(`^[A-Z]{2}-[A-Z0-9]{1,3}$`)
	countryPattern     = regexp.MustCompile(`^[A-Z]{2}$`)
	selectionPattern   = regexp.MustCompile(`^[a-f0-9]{64}$`)
)

type RightsLinks struct {
	RequestURL string `json:"request_url,omitempty"`
	AppealURL  string `json:"appeal_url,omitempty"`
}

// RegionalPolicy is part of the immutable canonical policy. Notices and links
// are declarative; profile identifiers select the built-in strict catalogue.
type RegionalPolicy struct {
	RulesVersion       string                       `json:"rules_version"`
	ApplicableProfiles []string                     `json:"applicable_profiles"`
	Notices            map[string]map[string]Notice `json:"notices,omitempty"`
	Rights             map[string]RightsLinks       `json:"rights,omitempty"`
}

// Location contains only trusted coarse information, never a client IP. A host
// sets ResolutionVersion when changing its location/trusted-proxy configuration.
type Location struct {
	Country           string `json:"country,omitempty"`
	Subdivision       string `json:"subdivision,omitempty"`
	Source            string `json:"source"`
	ResolutionVersion string `json:"resolution_version,omitempty"`
}

type RegionSelection struct {
	Country            string   `json:"country,omitempty"`
	Subdivision        string   `json:"subdivision,omitempty"`
	Source             string   `json:"source"`
	ResolutionVersion  string   `json:"resolution_version,omitempty"`
	ProfileID          string   `json:"profile_id"`
	ApplicableProfiles []string `json:"applicable_profiles"`
	RulesVersion       string   `json:"rules_version"`
	SelectionID        string   `json:"selection_id"`
}

func (s RegionSelection) Validate() error {
	if s.RulesVersion != RegionalRulesVersion || !selectionPattern.MatchString(s.SelectionID) || s.ApplicableProfiles == nil || len(s.ApplicableProfiles) > 64 {
		return ErrStaleRegion
	}
	if s.Source != "unknown" && s.Source != "host" && s.Source != "trusted_proxy" {
		return ErrStaleRegion
	}
	if s.ResolutionVersion != "" && !identifierPattern.MatchString(s.ResolutionVersion) {
		return ErrStaleRegion
	}
	if s.Source == "unknown" {
		if s.Country != "" || s.Subdivision != "" {
			return ErrStaleRegion
		}
	} else if !countryPattern.MatchString(s.Country) {
		return ErrStaleRegion
	}
	if s.Subdivision != "" && (!subdivisionPattern.MatchString(s.Subdivision) || !strings.HasPrefix(s.Subdivision, s.Country+"-")) {
		return ErrStaleRegion
	}
	known := RegionalProfiles()
	if !slices.Contains(known, s.ProfileID) {
		return ErrStaleRegion
	}
	seen := map[string]bool{}
	for _, id := range s.ApplicableProfiles {
		if !slices.Contains(known, id) || seen[id] {
			return ErrStaleRegion
		}
		seen[id] = true
	}
	if !seen[s.ProfileID] || !seen["global-strict"] {
		return ErrStaleRegion
	}
	return nil
}

// Processing describes restricted processing independently of category choices.
// All four fields must be booleans when this object appears on the wire.
type Processing struct {
	Sale                bool `json:"sale"`
	Sharing             bool `json:"sharing"`
	TargetedAdvertising bool `json:"targeted_advertising"`
	SensitiveData       bool `json:"sensitive_data"`
}

func (p Processing) Any() bool {
	return p.Sale || p.Sharing || p.TargetedAdvertising || p.SensitiveData
}
func (p *Processing) UnmarshalJSON(b []byte) error {
	var raw struct {
		Sale                *bool `json:"sale"`
		Sharing             *bool `json:"sharing"`
		TargetedAdvertising *bool `json:"targeted_advertising"`
		SensitiveData       *bool `json:"sensitive_data"`
	}
	if err := decodeStrict(strings.NewReader(string(b)), MaxSubmissionBytes, &raw); err != nil {
		return err
	}
	if raw.Sale == nil || raw.Sharing == nil || raw.TargetedAdvertising == nil || raw.SensitiveData == nil {
		return errors.New("all processing flags are required")
	}
	*p = Processing{*raw.Sale, *raw.Sharing, *raw.TargetedAdvertising, *raw.SensitiveData}
	return nil
}

type PrivacySignals struct {
	GPC bool `json:"gpc"`
}

func (p *PrivacySignals) UnmarshalJSON(b []byte) error {
	var raw struct {
		GPC *bool `json:"gpc"`
	}
	if err := decodeStrict(strings.NewReader(string(b)), MaxSubmissionBytes, &raw); err != nil {
		return err
	}
	if raw.GPC == nil {
		return errors.New("gpc must be a boolean")
	}
	p.GPC = *raw.GPC
	return nil
}

var stateCodes = strings.Fields("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY")
var canadianCodes = strings.Fields("AB BC MB NB NL NS NT NU ON PE QC SK YT")
var countryProfiles = map[string]string{
	"AT": "eea", "BE": "eea", "BG": "eea", "HR": "eea", "CY": "eea", "CZ": "eea", "DK": "eea", "EE": "eea", "FI": "eea", "FR": "eea", "DE": "eea", "GR": "eea", "HU": "eea", "IS": "eea", "IE": "eea", "IT": "eea", "LI": "eea", "LV": "eea", "LT": "eea", "LU": "eea", "MT": "eea", "NL": "eea", "NO": "eea", "PL": "eea", "PT": "eea", "RO": "eea", "SK": "eea", "SI": "eea", "ES": "eea", "SE": "eea",
	"GB": "uk", "CH": "ch", "BR": "br", "CA": "ca", "US": "us", "AU": "au", "NZ": "nz", "JP": "jp", "KR": "kr", "ZA": "za", "IN": "in",
}

// RegionalProfiles returns catalogue identifiers. Coverage of a location does
// not mean its laws have been reviewed; consult the versioned source metadata.
func RegionalProfiles() []string {
	profiles := []string{"global-strict", "eea", "uk", "ch", "br", "ca", "ca-qc", "us", "au", "nz", "jp", "kr", "za", "in"}
	for _, state := range stateCodes {
		profiles = append(profiles, "us-"+strings.ToLower(state))
	}
	slices.Sort(profiles)
	return profiles
}

func (p RegionalPolicy) Validate() error {
	if p.RulesVersion != RegionalRulesVersion || p.ApplicableProfiles == nil || len(p.ApplicableProfiles) > 32 || len(p.Notices) > 32 || len(p.Rights) > 20 {
		return errors.New("invalid regional policy")
	}
	known := RegionalProfiles()
	seen := map[string]bool{}
	for _, id := range p.ApplicableProfiles {
		if !slices.Contains(known, id) || seen[id] {
			return errors.New("unknown or duplicate regional profile")
		}
		seen[id] = true
	}
	for id, notices := range p.Notices {
		if !slices.Contains(known, id) || len(notices) < 1 || len(notices) > 20 {
			return errors.New("invalid profile notices")
		}
		for locale, n := range notices {
			if !localePattern.MatchString(locale) || !textValid(n.Title, 120) || !textValid(n.Description, 4000) || !ValidURL(n.PrivacyURL, true) {
				return errors.New("invalid regional notice")
			}
		}
	}
	for locale, links := range p.Rights {
		if !localePattern.MatchString(locale) || (links.RequestURL == "" && links.AppealURL == "") || (links.RequestURL != "" && !ValidURL(links.RequestURL, true)) || (links.AppealURL != "" && !ValidURL(links.AppealURL, true)) {
			return errors.New("invalid regional rights links")
		}
	}
	return nil
}

func normalizeLocation(location Location) Location {
	unknown := Location{Source: "unknown"}
	if location.ResolutionVersion != "" && identifierPattern.MatchString(location.ResolutionVersion) {
		unknown.ResolutionVersion = location.ResolutionVersion
	}
	if location.Source != "host" && location.Source != "trusted_proxy" {
		return unknown
	}
	if location.ResolutionVersion != "" && !identifierPattern.MatchString(location.ResolutionVersion) {
		return unknown
	}
	if _, ok := countryProfiles[location.Country]; !ok {
		return unknown
	}
	if location.Subdivision != "" {
		if !subdivisionPattern.MatchString(location.Subdivision) || !strings.HasPrefix(location.Subdivision, location.Country+"-") {
			return unknown
		}
		code := strings.TrimPrefix(location.Subdivision, location.Country+"-")
		if location.Country == "US" && !slices.Contains(stateCodes, code) {
			return unknown
		}
		if location.Country == "CA" && !slices.Contains(canadianCodes, code) {
			return unknown
		}
	}
	return location
}

// ResolveRegion derives a strict selection from the immutable policy and trusted
// coarse location. Unsupported, malformed, or untrusted locations lose all codes
// and select global-strict. Operator applicability can only add profiles.
func ResolveRegion(policy Policy, location Location) (RegionSelection, error) {
	if err := policy.Validate(); err != nil {
		return RegionSelection{}, err
	}
	location = normalizeLocation(location)
	selection := RegionSelection{Country: location.Country, Subdivision: location.Subdivision, Source: location.Source, ResolutionVersion: location.ResolutionVersion, ProfileID: "global-strict", RulesVersion: RegionalRulesVersion, ApplicableProfiles: []string{"global-strict"}}
	if policy.Regional != nil {
		selection.ApplicableProfiles = append(selection.ApplicableProfiles, policy.Regional.ApplicableProfiles...)
		if profile, ok := countryProfiles[location.Country]; ok {
			selection.ProfileID = profile
			selection.ApplicableProfiles = append(selection.ApplicableProfiles, profile)
			if location.Country == "US" && location.Subdivision != "" {
				selection.ProfileID = "us-" + strings.ToLower(strings.TrimPrefix(location.Subdivision, "US-"))
				selection.ApplicableProfiles = append(selection.ApplicableProfiles, selection.ProfileID)
			}
			if location.Subdivision == "CA-QC" {
				selection.ProfileID = "ca-qc"
				selection.ApplicableProfiles = append(selection.ApplicableProfiles, "ca-qc")
			}
		}
	} else {
		// Legacy policies have no regional notices or catalogue opt-in. Binding
		// their coarse context still prevents saved choices crossing locations.
		selection.ProfileID = "global-strict"
	}
	slices.Sort(selection.ApplicableProfiles)
	selection.ApplicableProfiles = slices.Compact(selection.ApplicableProfiles)
	id, err := selectionID(policy, selection)
	if err != nil {
		return RegionSelection{}, err
	}
	selection.SelectionID = id
	return selection, nil
}

func selectionID(policy Policy, selection RegionSelection) (string, error) {
	selection.SelectionID = ""
	// Round-trip through generic JSON objects to sort every object key. All
	// numeric fields are bounded to the JavaScript-safe integer range.
	b, err := json.Marshal(map[string]any{"policy": policy, "selection": selection})
	if err != nil {
		return "", err
	}
	var canonical any
	if err := json.Unmarshal(b, &canonical); err != nil {
		return "", err
	}
	b, err = json.Marshal(canonical)
	if err != nil {
		return "", err
	}
	hash := sha256.Sum256(b)
	return hex.EncodeToString(hash[:]), nil
}

type requestPrivacy struct {
	location Location
	gpc      bool
}
type requestPrivacyKey struct{}

// WithRequestPrivacy accepts server-resolved information. Never build this
// context from the visitor's JSON body or untrusted forwarded headers.
func WithRequestPrivacy(ctx context.Context, location Location, headerGPC bool) context.Context {
	return context.WithValue(ctx, requestPrivacyKey{}, requestPrivacy{normalizeLocation(location), headerGPC})
}
func RequestPrivacyFromContext(ctx context.Context) (Location, bool, bool) {
	value, ok := ctx.Value(requestPrivacyKey{}).(requestPrivacy)
	return value.location, value.gpc, ok
}

// ValidateRequestPrivacy must run against the locked active policy inside the
// store transaction. The HTTP boundary performs the same check before storage.
// Legacy receipts without a request context remain readable for nil regional
// policies; new HTTP requests always carry a trusted context and selection.
func ValidateRequestPrivacy(ctx context.Context, policy Policy, submission Submission) error {
	location, headerGPC, present := RequestPrivacyFromContext(ctx)
	if present || policy.Regional != nil || submission.Region != nil {
		expected, err := ResolveRegion(policy, location)
		if err != nil {
			return err
		}
		if submission.Region == nil || !selectionPattern.MatchString(submission.Region.SelectionID) || !sameSelection(*submission.Region, expected) {
			return ErrStaleRegion
		}
		if submission.PrivacySignals == nil || submission.Restrictions == nil {
			return ErrPrivacySignals
		}
	}
	clientGPC := submission.PrivacySignals != nil && submission.PrivacySignals.GPC
	if headerGPC && !clientGPC {
		return ErrPrivacySignals
	}
	if headerGPC || clientGPC {
		if submission.Restrictions == nil || !submission.Restrictions.Sale || !submission.Restrictions.Sharing || !submission.Restrictions.TargetedAdvertising {
			return ErrPrivacySignals
		}
	}
	return nil
}

func sameSelection(a, b RegionSelection) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

// ValidateRegionSelection checks a selection's exact binding to its policy.
func ValidateRegionSelection(policy Policy, selection RegionSelection) error {
	if !selectionPattern.MatchString(selection.SelectionID) {
		return ErrStaleRegion
	}
	expected, err := ResolveRegion(policy, Location{Country: selection.Country, Subdivision: selection.Subdivision, Source: selection.Source, ResolutionVersion: selection.ResolutionVersion})
	if err != nil {
		return err
	}
	if !sameSelection(selection, expected) {
		return ErrStaleRegion
	}
	return nil
}

// NoticeLocaleAvailable includes displayed regional notices in receipt locale
// validation. The base policy remains available for legacy receipts and links.
func NoticeLocaleAvailable(policy Policy, selection *RegionSelection, locale string) bool {
	if !localePattern.MatchString(locale) {
		return false
	}
	if _, ok := policy.Notices[locale]; ok {
		return true
	}
	if policy.Regional == nil || selection == nil {
		return false
	}
	for _, profile := range selection.ApplicableProfiles {
		if _, ok := policy.Regional.Notices[profile][locale]; ok {
			return true
		}
	}
	return false
}

// ServiceAllowed combines choices with independent processing restrictions.
// Missing processing declarations are conservatively blocked under any active
// restriction. Necessary services cannot declare restricted processing.
func ServiceAllowed(service Service, choices Choices, restrictions Processing, gpc bool) bool {
	if service.Category == "necessary" {
		return service.Processing == nil || !service.Processing.Any()
	}
	if gpc {
		restrictions.Sale = true
		restrictions.Sharing = true
		restrictions.TargetedAdvertising = true
	}
	allowed := false
	switch service.Category {
	case "preferences":
		allowed = choices.Preferences
	case "analytics":
		allowed = choices.Analytics
	case "marketing":
		allowed = choices.Marketing
	}
	if !allowed {
		return false
	}
	if !restrictions.Any() {
		return true
	}
	if service.Processing == nil {
		return false
	}
	processing := *service.Processing
	if service.Category == "marketing" && gpc {
		return false
	}
	return !(processing.Sale && restrictions.Sale || processing.Sharing && restrictions.Sharing || processing.TargetedAdvertising && restrictions.TargetedAdvertising || processing.SensitiveData && restrictions.SensitiveData)
}
