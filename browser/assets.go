// Package browser serves the generated self-hosted consent browser distribution.
package browser

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed dist/consent.js dist/consent.css
var distribution embed.FS

// Assets serves consent.js and consent.css. Mount with http.StripPrefix when
// using a route prefix. Stable filenames revalidate so policy fixes propagate;
// hosts may fingerprint the content and add immutable caching themselves.
func Assets() http.Handler {
	files, _ := fs.Sub(distribution, "dist")
	server := http.FileServer(http.FS(files))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if r.URL.Path != "/consent.js" && r.URL.Path != "/consent.css" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=0, must-revalidate")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		server.ServeHTTP(w, r)
	})
}
