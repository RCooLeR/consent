package consent

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

func TestSharedPolicyFixtures(t *testing.T) {
	b, err := os.ReadFile("testdata/policies.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Name   string          `json:"name"`
		Valid  bool            `json:"valid"`
		Policy json.RawMessage `json:"policy"`
	}
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			_, err := DecodePolicy(bytes.NewReader(fixture.Policy))
			if (err == nil) != fixture.Valid {
				t.Fatalf("valid=%v, error=%v", fixture.Valid, err)
			}
		})
	}
	// Case-insensitive decoding in encoding/json must not broaden the wire schema.
	if _, err := DecodePolicy(strings.NewReader(strings.Replace(string(fixtures[0].Policy), "schema_version", "Schema_Version", 1))); err == nil {
		t.Fatal("accepted case-mismatched field")
	}
}

func TestSharedURLFixtures(t *testing.T) {
	b, err := os.ReadFile("testdata/urls.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		URL      string `json:"url"`
		Path     bool   `json:"path"`
		Absolute bool   `json:"absolute"`
	}
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		if path, absolute := ValidURL(fixture.URL, true), ValidURL(fixture.URL, false); path != fixture.Path || absolute != fixture.Absolute {
			t.Errorf("%q: path=%v absolute=%v", fixture.URL, path, absolute)
		}
	}
}

func TestBlankTextMatchesBrowser(t *testing.T) {
	for _, value := range []string{"", " \n\t", "\ufeff", "\u0085", "\u00a0\u2003"} {
		if textValid(value, 10) {
			t.Errorf("accepted blank text %q", value)
		}
	}
}

func TestStrictJSON(t *testing.T) {
	for _, input := range []string{
		`{"schema_version":1,"schema_version":1}`,
		`{"schema_version":1,"Schema_Version":1}`,
		`{} {}`,
		`{"notices":{"en":null}}`,
		strings.Repeat("[", 26) + "0" + strings.Repeat("]", 26),
		strings.Repeat(" ", MaxPolicyBytes+1),
	} {
		if _, err := DecodePolicy(strings.NewReader(input)); err == nil {
			t.Fatalf("accepted invalid JSON of %d bytes", len(input))
		}
	}
}

func TestCookieDomainByteLimit(t *testing.T) {
	b, err := os.ReadFile("testdata/policies.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Policy json.RawMessage `json:"policy"`
	}
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	p, err := DecodePolicy(bytes.NewReader(fixtures[0].Policy))
	if err != nil {
		t.Fatal(err)
	}
	p.Services[0].Storage[0].Domain = "." + strings.Repeat("a", 253)
	if err := p.Validate(); err == nil {
		t.Fatal("accepted cookie domain longer than 253 bytes")
	}
}

func TestSubmissionRequiresExplicitChoices(t *testing.T) {
	base := `{"event_id":"event-1","site":"example","epoch":"install-1","policy_version":1,"locale":"en","decided_at":"2026-12-03T12:00:00Z","sequence":1`
	for _, suffix := range []string{`}`, `,"choices":{}}`, `,"choices":{"analytics":false,"marketing":false}}`, `,"choices":{"preferences":false,"analytics":false,"marketing":false,"other":true}}`, `,"choices":{"preferences":false,"analytics":false,"analytics":true,"marketing":false}}`} {
		if _, err := DecodeSubmission(strings.NewReader(base + suffix)); err == nil {
			t.Fatal("accepted incomplete or ambiguous choices")
		}
	}
	s, err := DecodeSubmission(strings.NewReader(base + `,"choices":{"preferences":false,"analytics":true,"marketing":false}}`))
	if err != nil {
		t.Fatal(err)
	}
	p := Policy{Site: "example", Epoch: "install-1", Version: 1, Notices: map[string]Notice{"en": {}}}
	if err := s.Validate(p, time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	p.Epoch = "restored"
	if err := s.Validate(p, s.DecidedAt); err != ErrStalePolicy {
		t.Fatalf("wanted stale policy, got %v", err)
	}
}
