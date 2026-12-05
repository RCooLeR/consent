// Package browser serves the generated self-hosted consent browser distribution.
package browser

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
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
	// Embedded files have no modification time, so revalidation needs a content tag.
	tags := map[string]string{}
	for _, name := range []string{"consent.js", "consent.css"} {
		content, _ := fs.ReadFile(files, name)
		hash := sha256.Sum256(content)
		tags["/"+name] = `"` + hex.EncodeToString(hash[:16]) + `"`
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		tag, ok := tags[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=0, must-revalidate")
		w.Header().Set("ETag", tag)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		server.ServeHTTP(w, r)
	})
}
