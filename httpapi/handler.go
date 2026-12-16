// Package httpapi embeds consent endpoints in an existing application. It does
// not provide administration, authentication, or a standalone production server.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/RCooLeR/consent"
)

// RateLimiter allows hosts to integrate their own bounded abuse controls.
// The default limiter is global per handler and retains no client identifiers.
type RateLimiter interface {
	Allow(context.Context, *http.Request) bool
}
type RateLimiterFunc func(context.Context, *http.Request) bool

func (f RateLimiterFunc) Allow(ctx context.Context, r *http.Request) bool { return f(ctx, r) }

type Options struct {
	ConfigProvider consent.ConfigProvider
	Store          consent.ReceiptStore
	// Origin is the exact browser origin, including a non-default port. HTTP is
	// supported for local development; production hosts should supply HTTPS.
	Origin       string
	ConfigPath   string
	ReceiptsPath string
	Clock        func() time.Time
	CheckCSRF    func(*http.Request) bool
	RateLimiter  RateLimiter
	// RegionResolver must use trusted host information or explicitly trusted
	// immediate proxies. Errors and missing resolvers use strict unknown scope.
	RegionResolver func(*http.Request) (consent.Location, error)
}

type handler struct{ options Options }

func New(options Options) (http.Handler, error) {
	if options.ConfigProvider == nil || options.Store == nil {
		return nil, errors.New("configuration provider and receipt store are required")
	}
	u, err := url.Parse(options.Origin)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return nil, errors.New("origin must be an exact HTTP(S) origin")
	}
	if options.ConfigPath == "" {
		options.ConfigPath = "/consent/config"
	}
	if options.ReceiptsPath == "" {
		options.ReceiptsPath = "/consent/receipts"
	}
	if !routePath(options.ConfigPath) || !routePath(options.ReceiptsPath) || options.ConfigPath == options.ReceiptsPath {
		return nil, errors.New("endpoint paths must be distinct same-origin paths")
	}
	if options.Clock == nil {
		options.Clock = time.Now
	}
	if options.RateLimiter == nil {
		options.RateLimiter = NewLimiter(20, 100, options.Clock)
	}
	return &handler{options}, nil
}

func routePath(s string) bool {
	u, e := url.Parse(s)
	return e == nil && strings.HasPrefix(s, "/") && !strings.HasPrefix(s, "//") && u.Host == "" && u.RawQuery == "" && u.Fragment == "" && u.RawPath == "" && !strings.ContainsAny(s, "\r\n\\")
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Path != h.options.ConfigPath && r.URL.Path != h.options.ReceiptsPath {
		http.NotFound(w, r)
		return
	}
	location, gpc, _ := consent.RequestPrivacyFromContext(r.Context())
	if h.options.RegionResolver != nil {
		resolved, err := h.options.RegionResolver(r)
		if err != nil {
			location = consent.Location{Source: "unknown"}
		} else {
			location = resolved
		}
	}
	for _, value := range r.Header.Values("Sec-GPC") {
		for _, part := range strings.Split(value, ",") {
			if strings.TrimSpace(part) == "1" {
				gpc = true
			}
		}
	}
	r = r.WithContext(consent.WithRequestPrivacy(r.Context(), location, gpc))
	if r.URL.Path == h.options.ConfigPath {
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			writeError(w, 405, "method_not_allowed")
			return
		}
		if !h.options.RateLimiter.Allow(r.Context(), r) {
			w.Header().Set("Retry-After", "1")
			writeError(w, 429, "rate_limited")
			return
		}
		c, err := h.current(r.Context())
		if err != nil {
			writeError(w, 503, "unavailable")
			return
		}
		writeJSON(w, 200, c)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		writeError(w, 405, "method_not_allowed")
		return
	}
	if r.Header.Get("Origin") != h.options.Origin || (r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") || (h.options.CheckCSRF != nil && !h.options.CheckCSRF(r)) {
		writeError(w, 403, "invalid_origin")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		writeError(w, 415, "invalid_content_type")
		return
	}
	if !h.options.RateLimiter.Allow(r.Context(), r) {
		w.Header().Set("Retry-After", "1")
		writeError(w, 429, "rate_limited")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, consent.MaxSubmissionBytes)
	s, err := consent.DecodeSubmission(r.Body)
	if err != nil {
		writeError(w, 400, "invalid_submission")
		return
	}
	c, err := h.current(r.Context())
	if err != nil {
		writeError(w, 503, "unavailable")
		return
	}
	if !c.Enabled {
		writeError(w, 409, "stale_policy")
		return
	}
	if c.PrivacySignals != nil && c.PrivacySignals.GPC {
		r = r.WithContext(consent.WithRequestPrivacy(r.Context(), location, true))
	}
	now := h.options.Clock().UTC()
	if err = s.Validate(c.Policy, now); err != nil {
		if errors.Is(err, consent.ErrStalePolicy) {
			writeError(w, 409, "stale_policy")
		} else {
			writeError(w, 400, "invalid_submission")
		}
		return
	}
	if err := consent.ValidateRequestPrivacy(r.Context(), c.Policy, s); err != nil {
		if errors.Is(err, consent.ErrStaleRegion) {
			writeError(w, 409, "stale_region")
		} else {
			writeError(w, 409, "privacy_signals_changed")
		}
		return
	}
	if s.Evidence != nil && s.Evidence.Action == "embed" {
		// A scoped click is never a category grant. Check only this declared destination.
		if s.Restrictions == nil || s.PrivacySignals == nil || !c.ServiceAllowed(s.Evidence.ServiceID, consent.Choices{Marketing: true, Preferences: true, Analytics: true}, *s.Restrictions, s.PrivacySignals.GPC) {
			writeError(w, 409, "service_unavailable")
			return
		}
	}
	receipt, err := h.options.Store.Record(r.Context(), c.Policy, s, now)
	if err != nil {
		switch {
		case errors.Is(err, consent.ErrStalePolicy):
			writeError(w, 409, "stale_policy")
		case errors.Is(err, consent.ErrConflict):
			writeError(w, 409, "conflict")
		case errors.Is(err, consent.ErrStaleRegion):
			writeError(w, 409, "stale_region")
		case errors.Is(err, consent.ErrPrivacySignals):
			writeError(w, 409, "privacy_signals_changed")
		default:
			writeError(w, 503, "unavailable")
		}
		return
	}
	writeJSON(w, 200, struct {
		ID         string    `json:"receipt_id"`
		EventID    string    `json:"event_id"`
		ReceivedAt time.Time `json:"received_at"`
		ExpiresAt  time.Time `json:"expires_at"`
	}{receipt.ID, receipt.Submission.EventID, receipt.ReceivedAt, receipt.ExpiresAt})
}

func (h *handler) current(ctx context.Context) (consent.Config, error) {
	c, err := h.options.ConfigProvider.CurrentConfig(ctx)
	if err != nil {
		return consent.Config{}, err
	}
	if c.RecheckAfterSeconds == 0 {
		c.RecheckAfterSeconds = 10
	}
	c.ReceiptVersion = 2
	if c.ReceiptURL == "" {
		c.ReceiptURL = h.options.ReceiptsPath
	}
	if c.ReceiptURL != h.options.ReceiptsPath {
		return consent.Config{}, errors.New("receipt URL must match this handler's receipt path")
	}
	location, gpc, _ := consent.RequestPrivacyFromContext(ctx)
	selection, err := consent.ResolveRegion(c.Policy, location)
	if err != nil {
		return consent.Config{}, err
	}
	c.Region = &selection
	if c.PrivacySignals != nil && c.PrivacySignals.GPC {
		gpc = true
	}
	c.PrivacySignals = &consent.PrivacySignals{GPC: gpc}
	if err := c.Validate(); err != nil {
		return consent.Config{}, err
	}
	return c, nil
}

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, struct {
		Error string `json:"error"`
	}{code})
}
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// Limiter is a token bucket with a fixed memory footprint. Hosts serving high
// traffic should configure a rate/burst or supply their own site-scoped limiter.
type Limiter struct {
	mu                     sync.Mutex
	rate, capacity, tokens float64
	last                   time.Time
	clock                  func() time.Time
}

func NewLimiter(perSecond float64, burst int, clock func() time.Time) *Limiter {
	if perSecond <= 0 {
		perSecond = 20
	}
	if burst < 1 {
		burst = 100
	}
	if clock == nil {
		clock = time.Now
	}
	return &Limiter{rate: perSecond, capacity: float64(burst), tokens: float64(burst), last: clock(), clock: clock}
}
func (l *Limiter) Allow(ctx context.Context, _ *http.Request) bool {
	if ctx.Err() != nil {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.clock()
	elapsed := now.Sub(l.last).Seconds()
	if elapsed > 0 {
		l.tokens = min(l.capacity, l.tokens+elapsed*l.rate)
		l.last = now
	}
	if l.tokens < 1 {
		return false
	}
	l.tokens--
	return true
}
