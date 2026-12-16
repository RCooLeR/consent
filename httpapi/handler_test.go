package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/RCooLeR/consent"
	"github.com/RCooLeR/consent/memorystore"
)

func setup(t *testing.T, modify func(*Options)) (http.Handler, consent.Submission, *memorystore.Store) {
	t.Helper()
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	p := consent.Policy{SchemaVersion: 1, Site: "example", Epoch: "epoch-1", Version: 1, ExpiresAfterDays: 180, RetentionDays: 365, Notices: map[string]consent.Notice{"en": {Title: "Privacy", Description: "Choose services.", PrivacyURL: "/privacy"}}, Services: []consent.Service{}}
	store := memorystore.New()
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	opts := Options{Origin: "https://example.test", Store: store, Clock: func() time.Time { return now }, ConfigProvider: consent.ConfigProviderFunc(func(context.Context) (consent.Config, error) {
		return consent.Config{Enabled: true, Policy: p, AllowedServices: []string{}}, nil
	})}
	if modify != nil {
		modify(&opts)
	}
	h, err := New(opts)
	if err != nil {
		t.Fatal(err)
	}
	region, err := consent.ResolveRegion(p, consent.Location{Source: "unknown"})
	if err != nil {
		t.Fatal(err)
	}
	return h, consent.Submission{EventID: "event-1", Site: p.Site, Epoch: p.Epoch, PolicyVersion: p.Version, Locale: "en", Choices: consent.Choices{Analytics: true}, DecidedAt: now, Sequence: 1, Region: &region, PrivacySignals: &consent.PrivacySignals{}, Restrictions: &consent.Processing{}}, store
}

func post(h http.Handler, body, origin, contentType string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, "https://example.test/consent/receipts", strings.NewReader(body))
	r.Header.Set("Origin", origin)
	r.Header.Set("Content-Type", contentType)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestOriginBoundJSONAndIdempotentReceipt(t *testing.T) {
	h, s, store := setup(t, nil)
	b, _ := json.Marshal(s)
	for _, tc := range []struct {
		origin, content string
		status          int
	}{{"", "application/json", 403}, {"https://evil.test", "application/json", 403}, {"https://example.test", "text/plain", 415}} {
		w := post(h, string(b), tc.origin, tc.content)
		if w.Code != tc.status {
			t.Fatalf("got %d", w.Code)
		}
	}
	if receipts, _ := store.Counts(); receipts != 0 {
		t.Fatal("invalid request reached store")
	}
	w := post(h, string(b), "https://example.test", "application/json")
	if w.Code != 200 {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	var ack map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &ack); err != nil {
		t.Fatal(err)
	}
	if len(ack) != 4 || ack["event_id"] != s.EventID || ack["receipt_id"] == "" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("bad acknowledgement: %v", ack)
	}
	retry := post(h, string(b), "https://example.test", "application/json")
	if retry.Body.String() != w.Body.String() {
		t.Fatal("retry acknowledgement changed")
	}
	s.Choices.Analytics = false
	b, _ = json.Marshal(s)
	if w := post(h, string(b), "https://example.test", "application/json"); w.Code != 409 {
		t.Fatalf("conflicting event returned %d", w.Code)
	}
}

func TestReceiptsAcceptVersionedBrowserEvidence(t *testing.T) {
	h, s, _ := setup(t, nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "https://example.test/consent/config", nil))
	var c consent.Config
	if err := json.Unmarshal(w.Body.Bytes(), &c); err != nil || c.ReceiptVersion != 2 {
		t.Fatal("missing receipt capability", err)
	}
	s.Evidence = &consent.Evidence{Action: "accept", Channel: "browser", ControlsRevision: "2026-12-16", Controls: "en", Notices: map[string]string{"base": "en"}}
	body, _ := json.Marshal(s)
	first := post(h, string(body), "https://example.test", "application/json")
	if first.Code != 200 {
		t.Fatal(first.Code, first.Body.String())
	}
	again := post(h, string(body), "https://example.test", "application/json")
	if again.Body.String() != first.Body.String() {
		t.Fatal("different receipt on retry")
	}
	s.Evidence.Action = "reject"
	body, _ = json.Marshal(s)
	if denied := post(h, string(body), "https://example.test", "application/json"); denied.Code != 400 {
		t.Fatal("accepted incompatible refusal evidence")
	}
}

func TestFailureStalePolicyAndBoundedInput(t *testing.T) {
	h, s, _ := setup(t, nil)
	s.Epoch = "restored"
	b, _ := json.Marshal(s)
	if w := post(h, string(b), "https://example.test", "application/json"); w.Code != 409 {
		t.Fatalf("stale policy returned %d", w.Code)
	}
	if w := post(h, strings.Repeat("x", consent.MaxSubmissionBytes+1), "https://example.test", "application/json"); w.Code != 400 {
		t.Fatalf("oversized input returned %d", w.Code)
	}
	h, s, _ = setup(t, func(o *Options) { o.Store = failingStore{} })
	b, _ = json.Marshal(s)
	if w := post(h, string(b), "https://example.test", "application/json"); w.Code != 503 {
		t.Fatalf("storage failure returned %d", w.Code)
	}
	h, s, _ = setup(t, func(o *Options) {
		o.RateLimiter = RateLimiterFunc(func(context.Context, *http.Request) bool { return false })
	})
	b, _ = json.Marshal(s)
	if w := post(h, string(b), "https://example.test", "application/json"); w.Code != 429 {
		t.Fatalf("limiter returned %d", w.Code)
	}
}

type failingStore struct{}

func (failingStore) Record(context.Context, consent.Policy, consent.Submission, time.Time) (consent.Receipt, error) {
	return consent.Receipt{}, errors.New("database unavailable")
}

func TestConfigEndpointDefaultsAndMethod(t *testing.T) {
	h, _, _ := setup(t, nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "https://example.test/consent/config", nil))
	var c consent.Config
	if err := json.Unmarshal(w.Body.Bytes(), &c); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || c.ReceiptURL != "/consent/receipts" || c.RecheckAfterSeconds != 10 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected config %d %v", w.Code, c)
	}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "https://example.test/consent/config", nil))
	if w.Code != 405 || w.Header().Get("Allow") != "GET" {
		t.Fatal("wrong method accepted")
	}
}

func TestLimiterRecoversWithoutClientStorage(t *testing.T) {
	now := time.Now()
	limiter := NewLimiter(1, 1, func() time.Time { return now })
	ctx := context.Background()
	if !limiter.Allow(ctx, nil) || limiter.Allow(ctx, nil) {
		t.Fatal("burst not enforced")
	}
	now = now.Add(time.Second)
	if !limiter.Allow(ctx, nil) {
		t.Fatal("limiter did not refill")
	}
}
