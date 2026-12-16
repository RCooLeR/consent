// Package consent defines framework-independent consent policies and receipts.
package consent

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/netip"
	"net/url"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	SchemaVersion            = 1
	MaxSafeInteger     int64 = 9007199254740991
	MaxPolicyBytes           = 256 << 10
	MaxSubmissionBytes       = 16 << 10
)

var (
	slugPattern         = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,62}$`)
	identifierPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	localePattern       = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$`)
	measurementPattern  = regexp.MustCompile(`^G-[A-Z0-9]{1,32}$`)
	cookieNamePattern   = regexp.MustCompile("^[!#$%&'*+\\-.^_`|~0-9A-Za-z]+$")
	cookieDomainPattern = regexp.MustCompile(`^\.?[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$`)
	badEscapePattern    = regexp.MustCompile(`%(?:$|[^0-9A-Fa-f]|[0-9A-Fa-f](?:$|[^0-9A-Fa-f]))`)
	authorityPattern    = regexp.MustCompile(`^(\[[0-9A-Fa-f:.]+\]|[^\[\]:]+)(?::([0-9]*))?$`)
	hostPattern         = regexp.MustCompile(`^(?:[A-Za-z0-9._~!$&'()*+,;=-]|[^\x00-\x7F\p{Z}\p{C}])+$`)
	numericLabelPattern = regexp.MustCompile(`^(?:[0-9]+|0[xX][0-9A-Fa-f]*)$`)
)

type Notice struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	PrivacyURL  string `json:"privacy_url"`
}

type Storage struct {
	Name   string `json:"name"`
	Type   string `json:"type"`
	Domain string `json:"domain,omitempty"`
	Path   string `json:"path,omitempty"`
}

type Service struct {
	Descriptions          map[string]string `json:"descriptions,omitempty"`
	RequiresAuthorization bool              `json:"requires_authorization,omitempty"`
	ID                    string            `json:"id"`
	Name                  string            `json:"name"`
	Description           string            `json:"description"`
	Provider              string            `json:"provider"`
	Category              string            `json:"category"`
	Kind                  string            `json:"kind"`
	Destination           string            `json:"destination,omitempty"`
	MeasurementID         string            `json:"measurement_id,omitempty"`
	TagID                 string            `json:"tag_id,omitempty"`
	PolicyURL             string            `json:"policy_url"`
	Storage               []Storage         `json:"storage"`
	Processing            *Processing       `json:"processing,omitempty"`
}

type Policy struct {
	RememberUntilChange bool              `json:"remember_until_change,omitempty"`
	SchemaVersion       int               `json:"schema_version"`
	Site                string            `json:"site"`
	Epoch               string            `json:"epoch"`
	Version             int64             `json:"version"`
	ExpiresAfterDays    int               `json:"expires_after_days"`
	RetentionDays       int               `json:"retention_days"`
	Notices             map[string]Notice `json:"notices"`
	Services            []Service         `json:"services"`
	Regional            *RegionalPolicy   `json:"regional,omitempty"`
	Vendors             *VendorSettings   `json:"vendors,omitempty"`
}

// ChoiceExpiry is the upper bound for an acknowledgement. An earlier server
// expiry always wins. Until-change policies retain evidence while active.
func (p Policy) ChoiceExpiry(decidedAt time.Time) time.Time {
	if p.RememberUntilChange {
		return time.Date(9999, time.December, 31, 23, 59, 59, 0, time.UTC)
	}
	return decidedAt.UTC().Add(time.Duration(p.ExpiresAfterDays) * 24 * time.Hour)
}

// DecodePolicy applies defaults only to omitted duration fields, and rejects
// unknown fields, duplicate keys, trailing data, and oversized input.
func DecodePolicy(r io.Reader) (Policy, error) {
	p := Policy{ExpiresAfterDays: 180, RetentionDays: 365}
	if err := decodeStrict(r, MaxPolicyBytes, &p); err != nil {
		return Policy{}, err
	}
	if err := p.Validate(); err != nil {
		return Policy{}, err
	}
	return p, nil
}

func (p Policy) Validate() error {
	if p.Regional != nil {
		if err := p.Regional.Validate(); err != nil {
			return err
		}
	}
	if p.Vendors != nil {
		if err := p.Vendors.validate(); err != nil {
			return err
		}
	}
	if p.SchemaVersion != SchemaVersion || !slugPattern.MatchString(p.Site) || !identifierPattern.MatchString(p.Epoch) || p.Version < 1 || p.Version > MaxSafeInteger {
		return errors.New("invalid policy identity")
	}
	if p.ExpiresAfterDays < 1 || p.ExpiresAfterDays > 3650 || p.RetentionDays < 1 || p.RetentionDays > 3650 {
		return errors.New("policy durations must be between 1 and 3650 days")
	}
	if !p.RememberUntilChange && p.RetentionDays < p.ExpiresAfterDays {
		return errors.New("receipt retention must cover the choice lifetime")
	}
	if len(p.Notices) < 1 || len(p.Notices) > 256 {
		return errors.New("policy requires between 1 and 256 notices")
	}
	for locale, n := range p.Notices {
		if !localePattern.MatchString(locale) || !textValid(n.Title, 120) || !textValid(n.Description, 4000) || !ValidURL(n.PrivacyURL, true) {
			return fmt.Errorf("invalid notice %q", locale)
		}
	}
	if p.Services == nil || len(p.Services) > 64 {
		return errors.New("services must be an array with at most 64 entries")
	}
	seen := make(map[string]bool, len(p.Services))
	tagged := map[string]bool{}
	measurementServices := 0
	for _, s := range p.Services {
		if !slugPattern.MatchString(s.ID) || seen[s.ID] {
			return errors.New("invalid or duplicate service ID")
		}
		seen[s.ID] = true
		if !textValid(s.Name, 120) || !textValid(s.Description, 4000) || !textValid(s.Provider, 200) || !ValidURL(s.PolicyURL, true) {
			return fmt.Errorf("invalid service %q", s.ID)
		}
		if len(s.Descriptions) > 256 {
			return errors.New("too many service descriptions")
		}
		for lang, description := range s.Descriptions {
			if !localePattern.MatchString(lang) || !textValid(description, 4000) {
				return errors.New("invalid localized service description")
			}
		}
		switch s.Category {
		case "necessary", "preferences", "analytics", "marketing":
		default:
			return errors.New("unknown category")
		}
		switch s.Kind {
		case "ga4", "iframe", "script", "custom":
		default:
			if _, ok := vendorRules[s.Kind]; !ok {
				return errors.New("unknown service kind")
			}
		}
		if err := validateVendorService(s, tagged); err != nil {
			return err
		}
		if s.Destination != "" && !ValidURL(s.Destination, false) {
			return errors.New("invalid service destination")
		}
		if s.Category == "necessary" && s.Processing != nil && s.Processing.Any() {
			return errors.New("necessary service cannot declare restricted processing")
		}
		if s.Kind == "ga4" {
			measurementServices++
			if measurementServices > 1 {
				return errors.New("policy permits one GA4 service")
			}
			if s.Category != "analytics" || !measurementPattern.MatchString(s.MeasurementID) {
				return errors.New("GA4 requires analytics category and measurement ID")
			}
		} else if s.MeasurementID != "" {
			return errors.New("measurement ID is only valid for GA4")
		}
		if s.Storage == nil || len(s.Storage) > 32 {
			return errors.New("storage must be an array with at most 32 entries")
		}
		storageSeen := map[string]bool{}
		for _, v := range s.Storage {
			if !textValid(v.Name, 128) || (v.Type != "cookie" && v.Type != "localStorage") {
				return errors.New("invalid storage declaration")
			}
			if v.Type == "cookie" && !cookieNamePattern.MatchString(v.Name) {
				return errors.New("invalid cookie name")
			}
			if len(v.Domain) > 253 || (v.Domain != "" && (!cookieDomainPattern.MatchString(v.Domain) || strings.Contains(v.Domain, ".."))) || len(v.Path) > 512 || (v.Path != "" && (!strings.HasPrefix(v.Path, "/") || strings.Contains(v.Path, ";"))) {
				return errors.New("invalid storage scope")
			}
			for _, r := range v.Path {
				if r < 32 || r == 127 {
					return errors.New("invalid cookie path")
				}
			}
			if v.Type == "localStorage" && (v.Domain != "" || v.Path != "") {
				return errors.New("localStorage has no cookie scope")
			}
			key := v.Type + "\x00" + v.Name + "\x00" + v.Domain + "\x00" + v.Path
			if storageSeen[key] {
				return errors.New("duplicate storage declaration")
			}
			storageSeen[key] = true
		}
	}
	if p.Regional != nil {
		for _, ids := range p.Regional.BlockedServices {
			for _, id := range ids {
				if !seen[id] {
					return errors.New("unknown excluded service")
				}
			}
		}
	}
	if err := p.validateGA4Delivery(); err != nil {
		return err
	}
	b, err := json.Marshal(p)
	if err != nil || len(b) > MaxPolicyBytes {
		return errors.New("policy exceeds size limit")
	}
	return nil
}

func textValid(s string, max int) bool {
	if !utf8.ValidString(s) || strings.TrimFunc(s, blank) == "" || utf8.RuneCountInString(s) > max {
		return false
	}
	for _, r := range s {
		if r < 32 && r != '\n' && r != '\t' {
			return false
		}
	}
	return true
}

// blank matches what either validator treats as whitespace, including the byte
// order mark which only the browser's trim removes.
func blank(r rune) bool { return unicode.IsSpace(r) || r == '\ufeff' }

// ValidURL accepts HTTPS destinations and, when enabled, same-origin paths. It
// must not accept what safeURL in the browser rejects: one such address makes the
// browser refuse the whole configuration.
func ValidURL(s string, allowPath bool) bool {
	if len(s) < 1 || len(s) > 2048 || strings.ContainsAny(s, "\r\n\t\\") || badEscapePattern.MatchString(s) {
		return false
	}
	u, err := url.Parse(s)
	if err != nil || u.User != nil || u.Fragment != "" {
		return false
	}
	if allowPath && strings.HasPrefix(s, "/") && !strings.HasPrefix(s, "//") && u.Scheme == "" && u.Host == "" {
		return !strings.Contains(s, "#")
	}
	rest, ok := strings.CutPrefix(s, "https://")
	if !ok || u.Opaque != "" {
		return false
	}
	if end := strings.IndexAny(rest, "/?#"); end >= 0 {
		rest = rest[:end]
	}
	return validAuthority(rest)
}

// validAuthority is the host grammar shared with the browser validator.
func validAuthority(authority string) bool {
	match := authorityPattern.FindStringSubmatch(authority)
	if match == nil {
		return false
	}
	host, port := match[1], match[2]
	if port != "" {
		if _, err := strconv.ParseUint(port, 10, 16); err != nil {
			return false
		}
	}
	if literal, ok := strings.CutPrefix(host, "["); ok {
		address, err := netip.ParseAddr(strings.TrimSuffix(literal, "]"))
		return err == nil && address.Is6()
	}
	if !hostPattern.MatchString(host) {
		return false
	}
	labels := strings.Split(strings.TrimSuffix(host, "."), ".")
	if !numericLabelPattern.MatchString(labels[len(labels)-1]) {
		return true
	}
	address, err := netip.ParseAddr(host)
	return err == nil && address.Is4()
}

func decodeStrict(r io.Reader, max int, v any) error {
	b, err := io.ReadAll(io.LimitReader(r, int64(max)+1))
	if err != nil {
		return err
	}
	if len(b) > max {
		return errors.New("JSON exceeds size limit")
	}
	d := json.NewDecoder(bytes.NewReader(b))
	if err := uniqueJSON(d, 0); err != nil {
		return err
	}
	if _, err = d.Token(); err != io.EOF {
		return errors.New("unexpected trailing JSON")
	}
	d = json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return err
	}
	return exactFields(b, reflect.TypeOf(v))
}

// encoding/json accepts case-insensitive struct keys. The wire schema uses
// exact JSON names so Go and browser validators accept the same objects.
func exactFields(b []byte, t reflect.Type) error {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if t == reflect.TypeFor[time.Time]() || t == reflect.TypeFor[json.RawMessage]() {
		return nil
	}
	switch t.Kind() {
	case reflect.Struct:
		var object map[string]json.RawMessage
		if err := json.Unmarshal(b, &object); err != nil {
			return err
		}
		fields := map[string]reflect.Type{}
		for i := 0; i < t.NumField(); i++ {
			field := t.Field(i)
			name := strings.Split(field.Tag.Get("json"), ",")[0]
			if name != "" && name != "-" {
				fields[name] = field.Type
			}
		}
		for name, value := range object {
			field, ok := fields[name]
			if !ok {
				return fmt.Errorf("unknown JSON field %q", name)
			}
			if err := exactFields(value, field); err != nil {
				return err
			}
		}
	case reflect.Map:
		var object map[string]json.RawMessage
		if err := json.Unmarshal(b, &object); err != nil {
			return err
		}
		for _, value := range object {
			if err := exactFields(value, t.Elem()); err != nil {
				return err
			}
		}
	case reflect.Slice:
		var array []json.RawMessage
		if err := json.Unmarshal(b, &array); err != nil {
			return err
		}
		for _, value := range array {
			if err := exactFields(value, t.Elem()); err != nil {
				return err
			}
		}
	}
	return nil
}

func uniqueJSON(d *json.Decoder, depth int) error {
	if depth > 24 {
		return errors.New("JSON nesting too deep")
	}
	t, err := d.Token()
	if err != nil {
		return err
	}
	if t == nil {
		return errors.New("null is not permitted")
	}
	delim, ok := t.(json.Delim)
	if !ok {
		return nil
	}
	switch delim {
	case '{':
		seen := map[string]bool{}
		for d.More() {
			key, err := d.Token()
			if err != nil {
				return err
			}
			s, ok := key.(string)
			if !ok || seen[s] {
				return errors.New("duplicate JSON field")
			}
			seen[s] = true
			if err := uniqueJSON(d, depth+1); err != nil {
				return err
			}
		}
	case '[':
		for d.More() {
			if err := uniqueJSON(d, depth+1); err != nil {
				return err
			}
		}
	default:
		return errors.New("unexpected JSON delimiter")
	}
	_, err = d.Token()
	return err
}
