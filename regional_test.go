package consent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func regionalPolicy(t *testing.T) Policy {
	t.Helper()
	b, err := os.ReadFile("testdata/policies.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct{ Policy json.RawMessage }
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	p, err := DecodePolicy(bytes.NewReader(fixtures[0].Policy))
	if err != nil {
		t.Fatal(err)
	}
	p.Regional = &RegionalPolicy{RulesVersion: RegionalRulesVersion, ApplicableProfiles: []string{"uk"}}
	return p
}

func TestResolveRegionProfilesAndBinding(t *testing.T) {
	p := regionalPolicy(t)
	for _, tc := range []struct {
		name     string
		location Location
		profile  string
		known    bool
	}{
		{"unknown", Location{}, "global-strict", false},
		{"untrusted", Location{Country: "US", Subdivision: "US-CA", Source: "browser"}, "global-strict", false},
		{"California", Location{Country: "US", Subdivision: "US-CA", Source: "host"}, "us-ca", true},
		{"US country", Location{Country: "US", Source: "host"}, "us", true},
		{"Quebec", Location{Country: "CA", Subdivision: "CA-QC", Source: "trusted_proxy"}, "ca-qc", true},
		{"Ontario", Location{Country: "CA", Subdivision: "CA-ON", Source: "host"}, "ca", true},
		{"EEA", Location{Country: "RO", Source: "host"}, "eea", true},
		{"invalid state", Location{Country: "US", Subdivision: "US-ZZ", Source: "host"}, "global-strict", false},
		{"conflicting state", Location{Country: "US", Subdivision: "CA-QC", Source: "host"}, "global-strict", false},
		{"unsupported country", Location{Country: "MX", Source: "host"}, "global-strict", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			selection, err := ResolveRegion(p, tc.location)
			if err != nil {
				t.Fatal(err)
			}
			if selection.ProfileID != tc.profile || (selection.Country != "") != tc.known {
				t.Fatalf("unexpected selection %+v", selection)
			}
			if !slices.Contains(selection.ApplicableProfiles, "uk") || !slices.Contains(selection.ApplicableProfiles, "global-strict") {
				t.Fatal("operator/global profile lost")
			}
			if err := ValidateRegionSelection(p, selection); err != nil {
				t.Fatal(err)
			}
		})
	}
	a, err := ResolveRegion(p, Location{Country: "US", Subdivision: "US-CA", Source: "host", ResolutionVersion: "trust-1"})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := ResolveRegion(p, Location{Country: "US", Subdivision: "US-CA", Source: "host", ResolutionVersion: "trust-2"})
	if a.SelectionID == b.SelectionID {
		t.Fatal("trust configuration change did not invalidate selection")
	}
	p.Version++
	if err := ValidateRegionSelection(p, a); !errors.Is(err, ErrStaleRegion) {
		t.Fatalf("old policy context accepted: %v", err)
	}
}

func TestPrivacySignalsAndLocale(t *testing.T) {
	p := regionalPolicy(t)
	p.Regional.Notices = map[string]map[string]Notice{"us-ca": {"fr": {Title: "Confidentialité", Description: "Choisissez les services facultatifs.", PrivacyURL: "/privacy"}}}
	location := Location{Country: "US", Subdivision: "US-CA", Source: "host"}
	selection, err := ResolveRegion(p, location)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	s := Submission{EventID: "event-1", Site: p.Site, Epoch: p.Epoch, PolicyVersion: p.Version, Locale: "fr", Choices: Choices{Analytics: true, Marketing: true}, DecidedAt: now, Sequence: 1, Region: &selection}
	if err := s.Validate(p, now); err != nil {
		t.Fatal("displayed override locale rejected", err)
	}
	ctx := WithRequestPrivacy(context.Background(), location, true)
	if err := ValidateRequestPrivacy(ctx, p, s); !errors.Is(err, ErrPrivacySignals) {
		t.Fatalf("missing GPC denial accepted: %v", err)
	}
	s.PrivacySignals = &PrivacySignals{GPC: true}
	s.Restrictions = &Processing{Sale: true, Sharing: true, TargetedAdvertising: true}
	if err := ValidateRequestPrivacy(ctx, p, s); err != nil {
		t.Fatal(err)
	}
	ctx = WithRequestPrivacy(context.Background(), location, false)
	if err := ValidateRequestPrivacy(ctx, p, s); err != nil {
		t.Fatal("browser GPC denial was relaxed", err)
	}
	ctx = WithRequestPrivacy(context.Background(), Location{Country: "CA", Subdivision: "CA-QC", Source: "host"}, false)
	if err := ValidateRequestPrivacy(ctx, p, s); !errors.Is(err, ErrStaleRegion) {
		t.Fatalf("location change accepted: %v", err)
	}
}

func TestIndependentProcessingRestrictions(t *testing.T) {
	choices := Choices{Analytics: true, Marketing: true, Preferences: true}
	service := Service{Category: "analytics"}
	if ServiceAllowed(service, choices, Processing{}, true) {
		t.Fatal("undeclared processing allowed under GPC")
	}
	service.Processing = &Processing{}
	if !ServiceAllowed(service, choices, Processing{}, true) {
		t.Fatal("explicit nonrestricted analytics unnecessarily denied")
	}
	service.Processing.TargetedAdvertising = true
	if ServiceAllowed(service, choices, Processing{}, true) {
		t.Fatal("targeted advertising ignored GPC")
	}
	service.Category = "marketing"
	service.Processing = &Processing{}
	if ServiceAllowed(service, choices, Processing{}, true) {
		t.Fatal("marketing ignored GPC")
	}
	if !ServiceAllowed(service, choices, Processing{Sale: true}, false) {
		t.Fatal("independent restriction confused with category rejection")
	}
	for _, raw := range []string{`{}`, `{"sale":false,"sharing":false,"targeted_advertising":false}`, `{"sale":false,"sharing":false,"targeted_advertising":false,"sensitive_data":null}`} {
		var p Processing
		if err := json.Unmarshal([]byte(raw), &p); err == nil {
			t.Fatal("accepted incomplete restriction flags")
		}
	}
}

func TestSharedRegionalSelectionFixtures(t *testing.T) {
	b, err := os.ReadFile("testdata/regions.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Name      string          `json:"name"`
		Valid     bool            `json:"valid"`
		Selection json.RawMessage `json:"selection"`
	}
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			var selection RegionSelection
			err := decodeStrict(strings.NewReader(string(fixture.Selection)), MaxSubmissionBytes, &selection)
			if err == nil {
				err = selection.Validate()
			}
			if (err == nil) != fixture.Valid {
				t.Fatalf("valid=%v error=%v", fixture.Valid, err)
			}
		})
	}
}
