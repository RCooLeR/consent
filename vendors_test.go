package consent

import (
	"bytes"
	"encoding/json"
	"maps"
	"os"
	"testing"
)

func TestSharedVendorFixtures(t *testing.T) {
	b, err := os.ReadFile("testdata/vendors.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Name     string            `json:"name"`
		Valid    bool              `json:"valid"`
		Vendors  json.RawMessage   `json:"vendors"`
		Services []json.RawMessage `json:"services"`
	}
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			services := []map[string]any{}
			for _, raw := range fixture.Services {
				service := map[string]any{"name": "Service", "description": "Optional service.", "provider": "Example", "policy_url": "/privacy", "storage": []any{}}
				var fields map[string]any
				if err := json.Unmarshal(raw, &fields); err != nil {
					t.Fatal(err)
				}
				maps.Copy(service, fields)
				services = append(services, service)
			}
			policy := map[string]any{"schema_version": 1, "site": "example", "epoch": "install-1", "version": 1,
				"notices": map[string]any{"en": map[string]any{"title": "Privacy", "description": "Choose.", "privacy_url": "/privacy"}}, "services": services}
			if fixture.Vendors != nil {
				policy["vendors"] = fixture.Vendors
			}
			encoded, err := json.Marshal(policy)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := DecodePolicy(bytes.NewReader(encoded)); (err == nil) != fixture.Valid {
				t.Fatalf("valid=%v, error=%v", fixture.Valid, err)
			}
		})
	}
}
