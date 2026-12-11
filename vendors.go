package consent

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
)

// Vendor loading modes. Basic loads vendor tags only after permission. Advanced
// loads Google, Clarity and Microsoft UET tags on eligible pages with denied
// signals; the other vendors still wait for permission.
const (
	VendorModeBasic    = "basic"
	VendorModeAdvanced = "advanced"
)

// Who loads GA4 when a Tag Manager container is declared beside a GA4 service.
const (
	GA4DeliveryDirect = "direct"
	GA4DeliveryGTM    = "gtm"
)

// VendorSettings configures the built-in vendor adapters. It is part of the
// immutable policy, so changing it needs a new policy version.
type VendorSettings struct {
	Mode   string          `json:"mode"`
	Google *GoogleSettings `json:"google,omitempty"`
}

// GoogleSettings holds the Consent Mode options of Google tags.
type GoogleSettings struct {
	// GA4Delivery is required when the policy declares both a ga4 and a gtm
	// service. With "gtm" the library never loads gtag.js for GA4 itself.
	GA4Delivery string `json:"ga4_delivery,omitempty"`
	// WaitForUpdateMS is Google's wait_for_update; zero omits it.
	WaitForUpdateMS  int  `json:"wait_for_update_ms,omitempty"`
	AdsDataRedaction bool `json:"ads_data_redaction,omitempty"`
	URLPassthrough   bool `json:"url_passthrough,omitempty"`
	// RegionDefaults relax what Google tags assume before a choice in the named
	// regions. They require the advanced mode and are an operator's legal
	// decision: leave them empty to keep opt-in everywhere.
	RegionDefaults []RegionDefault `json:"region_defaults,omitempty"`
}

// RegionDefault grants Consent Mode types by default in ISO 3166-2 regions.
type RegionDefault struct {
	Regions []string `json:"regions"`
	Granted []string `json:"granted"`
}

type vendorRule struct {
	tag                 *regexp.Regexp // nil for embeds, which take no identifier
	categories          []string
	requiresDestination bool
}

var optionalCategories = []string{"preferences", "analytics", "marketing"}

// vendorRules lists the built-in vendor kinds. Keep in step with vendorRules in
// the browser validator.
var vendorRules = map[string]vendorRule{
	"gtm":                  {regexp.MustCompile(`^GTM-[A-Z0-9]{4,16}$`), optionalCategories, false},
	"google_ads":           {regexp.MustCompile(`^AW-[0-9]{5,20}$`), []string{"marketing"}, false},
	"clarity":              {regexp.MustCompile(`^[a-z0-9]{4,32}$`), []string{"analytics"}, false},
	"uet":                  {regexp.MustCompile(`^[0-9]{4,20}$`), []string{"marketing"}, false},
	"meta_pixel":           {regexp.MustCompile(`^[0-9]{5,20}$`), []string{"marketing"}, false},
	"tiktok_pixel":         {regexp.MustCompile(`^[A-Z0-9]{10,40}$`), []string{"marketing"}, false},
	"linkedin_insight":     {regexp.MustCompile(`^[0-9]{3,12}$`), []string{"marketing"}, false},
	"pinterest_tag":        {regexp.MustCompile(`^[0-9]{8,20}$`), []string{"marketing"}, false},
	"x_pixel":              {regexp.MustCompile(`^[a-z0-9]{4,16}$`), []string{"marketing"}, false},
	"reddit_pixel":         {regexp.MustCompile(`^[at]2_[a-z0-9]{4,24}$`), []string{"marketing"}, false},
	"snapchat_pixel":       {regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`), []string{"marketing"}, false},
	"plausible":            {regexp.MustCompile(`^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$`), []string{"analytics"}, false},
	"matomo":               {regexp.MustCompile(`^[0-9]{1,10}$`), []string{"analytics"}, true},
	"umami":                {regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`), []string{"analytics"}, false},
	"posthog":              {regexp.MustCompile(`^phc_[A-Za-z0-9_-]{10,80}$`), []string{"analytics"}, false},
	"hotjar":               {regexp.MustCompile(`^[0-9]{4,12}$`), []string{"analytics"}, false},
	"cloudflare_analytics": {regexp.MustCompile(`^[0-9a-f]{32}$`), []string{"analytics"}, false},
	"youtube":              {nil, optionalCategories, false},
	"google_maps":          {nil, optionalCategories, false},
}

var (
	googleConsentTypes = []string{"ad_storage", "ad_user_data", "ad_personalization", "analytics_storage", "functionality_storage", "personalization_storage"}
	regionCodePattern  = regexp.MustCompile(`^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$`)
)

// ValidVendorTagID reports whether a vendor kind accepts the identifier. Kinds
// without an identifier accept only the empty string.
func ValidVendorTagID(kind, tagID string) bool {
	rule, ok := vendorRules[kind]
	if !ok || rule.tag == nil {
		return tagID == ""
	}
	return rule.tag.MatchString(tagID)
}

// validateVendorService checks one service against its kind. tagged records the
// tagged kinds already seen, because each vendor owns a single page global.
func validateVendorService(s Service, tagged map[string]bool) error {
	if !ValidVendorTagID(s.Kind, s.TagID) {
		return fmt.Errorf("invalid tag ID for service %q", s.ID)
	}
	rule, ok := vendorRules[s.Kind]
	if !ok {
		return nil
	}
	if !slices.Contains(rule.categories, s.Category) {
		return fmt.Errorf("category %q is not valid for %s", s.Category, s.Kind)
	}
	if rule.requiresDestination && s.Destination == "" {
		return fmt.Errorf("service %q (%s) requires a destination URL", s.ID, s.Kind)
	}
	if rule.tag != nil {
		if tagged[s.Kind] {
			return fmt.Errorf("policy permits one %s service", s.Kind)
		}
		tagged[s.Kind] = true
	}
	return nil
}

func (v VendorSettings) validate() error {
	if v.Mode != VendorModeBasic && v.Mode != VendorModeAdvanced {
		return errors.New("vendor mode must be basic or advanced")
	}
	google := v.Google
	if google == nil {
		return nil
	}
	if google.GA4Delivery != "" && google.GA4Delivery != GA4DeliveryDirect && google.GA4Delivery != GA4DeliveryGTM {
		return errors.New("invalid GA4 delivery")
	}
	if google.WaitForUpdateMS < 0 || google.WaitForUpdateMS > 10000 {
		return errors.New("wait_for_update_ms must be between 0 and 10000")
	}
	if len(google.RegionDefaults) > 20 {
		return errors.New("at most 20 region defaults are permitted")
	}
	if len(google.RegionDefaults) > 0 && v.Mode != VendorModeAdvanced {
		return errors.New("region defaults require the advanced mode")
	}
	regions := map[string]bool{}
	for _, entry := range google.RegionDefaults {
		if len(entry.Regions) < 1 || len(entry.Regions) > 64 || len(entry.Granted) < 1 {
			return errors.New("a region default needs regions and granted types")
		}
		for _, code := range entry.Regions {
			if !regionCodePattern.MatchString(code) || regions[code] {
				return errors.New("invalid or duplicate default region")
			}
			regions[code] = true
		}
		granted := map[string]bool{}
		for _, consentType := range entry.Granted {
			if !slices.Contains(googleConsentTypes, consentType) || granted[consentType] {
				return errors.New("invalid or duplicate granted consent type")
			}
			granted[consentType] = true
		}
	}
	return nil
}

// validateGA4Delivery requires a container beside a GA4 service to say which of
// them loads GA4, so that it cannot silently load twice.
func (p Policy) validateGA4Delivery() error {
	measurement, container := false, ""
	for _, s := range p.Services {
		switch s.Kind {
		case "ga4":
			measurement = true
		case "gtm":
			container = s.Category
		}
	}
	delivery := ""
	if p.Vendors != nil && p.Vendors.Google != nil {
		delivery = p.Vendors.Google.GA4Delivery
	}
	if delivery == GA4DeliveryGTM {
		if !measurement || container != "analytics" {
			return errors.New("GA4 delivery through GTM needs a GA4 service and an analytics GTM service")
		}
		return nil
	}
	if measurement && container != "" && delivery != GA4DeliveryDirect {
		return errors.New("GA4 beside GTM needs an explicit GA4 delivery")
	}
	return nil
}
