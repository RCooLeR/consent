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
const RegionalRulesVersion = "2026-12-16"
const legacyRulesVersion = "2026-12-03"

func supportedVersion(version string) bool {
	return version == RegionalRulesVersion || version == legacyRulesVersion
}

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
	ProfileRights      map[string]map[string]RightsLinks `json:"profile_rights,omitempty"`
	BlockedServices    map[string][]string               `json:"blocked_services,omitempty"`
	RulesVersion       string                            `json:"rules_version"`
	ApplicableProfiles []string                          `json:"applicable_profiles"`
	Notices            map[string]map[string]Notice      `json:"notices,omitempty"`
	Rights             map[string]RightsLinks            `json:"rights,omitempty"`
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
	if !supportedVersion(s.RulesVersion) || !selectionPattern.MatchString(s.SelectionID) || s.ApplicableProfiles == nil || len(s.ApplicableProfiles) > len(RegionalProfiles()) {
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

var countryCodes = strings.Fields("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW")
var eeaCodes = strings.Fields("AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LI LV LT LU MT NL NO PL PT RO SK SI ES SE")
var subdivisions = map[string][]string{
	"US": strings.Fields("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR UM VI"),
	"CA": strings.Fields("AB BC MB NB NL NS NT NU ON PE QC SK YT"),
	"AU": strings.Fields("ACT NSW NT QLD SA TAS VIC WA"),
}

func countryProfile(country string) string {
	if country == "GB" {
		return "uk"
	}
	return strings.ToLower(country)
}

func parentProfile(profile string) string {
	if strings.Contains(profile, "-") && profile != "global-strict" {
		return strings.SplitN(profile, "-", 2)[0]
	}
	if slices.Contains(eeaCodes, strings.ToUpper(profile)) {
		return "eea"
	}
	return ""
}

// RegionalProfiles lists location keys. No key confers a legal exemption.
func RegionalProfiles() []string {
	profiles := []string{"global-strict", "eea"}
	for _, country := range countryCodes {
		profiles = append(profiles, countryProfile(country))
		for _, code := range subdivisions[country] {
			profiles = append(profiles, strings.ToLower(country+"-"+code))
		}
	}
	slices.Sort(profiles)
	return profiles
}

func (p RegionalPolicy) Validate() error {
	if !supportedVersion(p.RulesVersion) || p.ApplicableProfiles == nil || len(p.ApplicableProfiles) > len(RegionalProfiles()) || len(p.Rights) > 256 {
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
		if !slices.Contains(known, id) || len(notices) < 1 || len(notices) > 256 {
			return errors.New("invalid profile notices")
		}
		for locale, n := range notices {
			if !localePattern.MatchString(locale) || !textValid(n.Title, 120) || !textValid(n.Description, 4000) || !ValidURL(n.PrivacyURL, true) {
				return errors.New("invalid regional notice")
			}
		}
	}
	for profile, list := range p.BlockedServices {
		if !slices.Contains(known, profile) || len(list) < 1 || len(list) > 64 {
			return errors.New("invalid profile service exclusions")
		}
		ids := map[string]bool{}
		for _, id := range list {
			if ids[id] || !slugPattern.MatchString(id) {
				return errors.New("invalid excluded service")
			}
			ids[id] = true
		}
	}
	for profile, links := range p.ProfileRights {
		if !slices.Contains(known, profile) {
			return errors.New("unknown rights profile")
		}
		if err := validateRights(links); err != nil {
			return err
		}
	}
	return validateRights(p.Rights)
}

func validateRights(rights map[string]RightsLinks) error {
	if len(rights) > 256 {
		return errors.New("too many rights links")
	}
	for locale, links := range rights {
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
	if !slices.Contains(countryCodes, location.Country) {
		return unknown
	}
	if location.Subdivision != "" {
		if !subdivisionPattern.MatchString(location.Subdivision) || !strings.HasPrefix(location.Subdivision, location.Country+"-") {
			return unknown
		}
		code := strings.TrimPrefix(location.Subdivision, location.Country+"-")
		if codes, ok := subdivisions[location.Country]; ok && !slices.Contains(codes, code) {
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
		selection.RulesVersion = policy.Regional.RulesVersion
		if location.Country != "" {
			profile := countryProfile(location.Country)
			if selection.RulesVersion == legacyRulesVersion {
				if slices.Contains(eeaCodes, location.Country) {
					profile = "eea"
				} else if !slices.Contains([]string{"uk", "ch", "br", "ca", "us", "au", "nz", "jp", "kr", "za", "in"}, profile) {
					profile = "global-strict"
				}
			}
			selection.ProfileID = profile
			selection.ApplicableProfiles = append(selection.ApplicableProfiles, profile)
			if location.Subdivision != "" && subdivisions[location.Country] != nil && (selection.RulesVersion == RegionalRulesVersion || location.Country == "US" || location.Subdivision == "CA-QC") {
				selection.ProfileID = strings.ToLower(location.Subdivision)
				selection.ApplicableProfiles = append(selection.ApplicableProfiles, selection.ProfileID)
			}
		}
		for _, id := range selection.ApplicableProfiles {
			if parent := parentProfile(id); parent != "" {
				selection.ApplicableProfiles = append(selection.ApplicableProfiles, parent)
			}
		}
	} else {
		selection.RulesVersion = legacyRulesVersion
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

// ServiceAllowed requires a reviewed declaration. Sensitive processing and uses
// requiring separate authority cannot be authorized by a category decision.
func ServiceAllowed(service Service, choices Choices, restrictions Processing, gpc bool) bool {
	if service.Processing == nil || service.RequiresAuthorization || service.Processing.SensitiveData {
		return false
	}
	if service.Category == "necessary" {
		return !service.Processing.Any()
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
	processing := *service.Processing
	if service.Category == "marketing" && gpc {
		return false
	}
	return !(processing.Sale && restrictions.Sale || processing.Sharing && restrictions.Sharing || processing.TargetedAdvertising && restrictions.TargetedAdvertising || processing.SensitiveData && restrictions.SensitiveData)
}

// ServiceAllowed also applies trusted page eligibility and all regional exclusions.
// Hosts still decide age, role, account and other independent eligibility upstream.
func (c Config) ServiceAllowed(id string, choices Choices, restrictions Processing, gpc bool) bool {
	if !c.Enabled || !slices.Contains(c.AllowedServices, id) {
		return false
	}
	if c.Policy.Regional != nil {
		profiles := slices.Concat([]string{"global-strict"}, c.Policy.Regional.ApplicableProfiles)
		if c.Region != nil {
			profiles = append(profiles, c.Region.ApplicableProfiles...)
		}
		for _, profile := range profiles {
			for _, key := range []string{profile, parentProfile(profile)} {
				if slices.Contains(c.Policy.Regional.BlockedServices[key], id) {
					return false
				}
			}
		}
	}
	for _, service := range c.Policy.Services {
		if service.ID == id {
			return ServiceAllowed(service, choices, restrictions, gpc || (c.PrivacySignals != nil && c.PrivacySignals.GPC))
		}
	}
	return false
}
