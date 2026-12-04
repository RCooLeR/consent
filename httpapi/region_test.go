package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"

	"github.com/RCooLeR/consent"
)

func TestTrustedImmediateProxyRegion(t *testing.T) {
	resolver, err := TrustedProxyRegionResolver(TrustedProxyOptions{Prefixes: []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24")}})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest("GET", "https://example.test/consent/config", nil)
	request.RemoteAddr = "192.0.2.3:1234"
	request.Header.Set("X-Pressprout-Country", "US")
	request.Header.Set("X-Pressprout-Subdivision", "US-CA")
	location, err := resolver(request)
	if err != nil || location.Source != "trusted_proxy" || location.Country != "US" || location.Subdivision != "US-CA" || location.ResolutionVersion == "" {
		t.Fatalf("unexpected trusted result %+v %v", location, err)
	}
	request.RemoteAddr = "198.51.100.1:1234"
	request.Header.Set("X-Forwarded-For", "192.0.2.3")
	location, _ = resolver(request)
	if location.Source != "unknown" || location.Country != "" {
		t.Fatal("forwarded peer spoof trusted")
	}
	request.RemoteAddr = "192.0.2.3:1234"
	request.Header.Add("X-Pressprout-Country", "CA")
	location, _ = resolver(request)
	if location.Source != "unknown" {
		t.Fatal("duplicate country trusted")
	}
	resolver, err = TrustedProxyRegionResolver(TrustedProxyOptions{})
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("X-Pressprout-Country", "US")
	location, _ = resolver(request)
	if location.Source != "unknown" {
		t.Fatal("empty trust list trusted proxy")
	}
}

func TestHeaderGPCRequiresAcknowledgedRestrictions(t *testing.T) {
	h, s, store := setup(t, nil)
	b, _ := json.Marshal(s)
	request := httptest.NewRequest(http.MethodPost, "https://example.test/consent/receipts", strings.NewReader(string(b)))
	request.Header.Set("Origin", "https://example.test")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Sec-GPC", "1")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, request)
	if w.Code != 409 || !strings.Contains(w.Body.String(), "privacy_signals_changed") {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	if receipts, _ := store.Counts(); receipts != 0 {
		t.Fatal("contradictory GPC reached store")
	}
	s.PrivacySignals = &consent.PrivacySignals{GPC: true}
	s.Restrictions = &consent.Processing{Sale: true, Sharing: true, TargetedAdvertising: true}
	b, _ = json.Marshal(s)
	request = httptest.NewRequest(http.MethodPost, "https://example.test/consent/receipts", strings.NewReader(string(b)))
	request.Header.Set("Origin", "https://example.test")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Sec-GPC", "1")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, request)
	if w.Code != 200 {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
}
