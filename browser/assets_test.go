package browser

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAssetsRevalidateByContent(t *testing.T) {
	handler := Assets()
	get := func(path, tag string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		if tag != "" {
			r.Header.Set("If-None-Match", tag)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	script, style := get("/consent.js", ""), get("/consent.css", "")
	tag := script.Header().Get("ETag")
	if script.Code != http.StatusOK || script.Body.Len() == 0 || tag == "" || tag == style.Header().Get("ETag") {
		t.Fatalf("unexpected asset response: %d %q", script.Code, tag)
	}
	if again := get("/consent.js", tag); again.Code != http.StatusNotModified || again.Body.Len() != 0 {
		t.Fatalf("unchanged asset was sent again: %d", again.Code)
	}
	if stale := get("/consent.js", `"earlier"`); stale.Code != http.StatusOK {
		t.Fatalf("changed asset was not sent: %d", stale.Code)
	}
	if other := get("/index.html", ""); other.Code != http.StatusNotFound || other.Header().Get("ETag") != "" {
		t.Fatalf("unexpected extra asset: %d", other.Code)
	}
}
