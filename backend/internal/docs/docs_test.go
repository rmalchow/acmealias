package docs

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func handlerOf(t *testing.T, build fs.FS) http.Handler {
	t.Helper()
	h, err := New(build, func(w http.ResponseWriter, _ *http.Request, status int) { w.WriteHeader(status) })
	if err != nil {
		t.Fatal(err)
	}
	return h
}

var built = fstest.MapFS{
	"index.html":              {Data: []byte("overview")},
	"runners/index.html":      {Data: []byte(strings.Repeat("runners ", 100))},
	"404.html":                {Data: []byte(strings.Repeat("no such page, the menu ", 100))},
	"favicon.svg":             {Data: []byte("<svg/>")},
	"_astro/Page.D31Uq_x.css": {Data: []byte("a{}")},
}

func get(h http.Handler, method, path string, headers ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, nil)
	for i := 0; i < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestPages(t *testing.T) {
	h := handlerOf(t, built)
	for _, tc := range []struct {
		path        string
		status      int
		body        string // its beginning
		contentType string
		kept        string
		to          string
	}{
		{"/docs/", 200, "overview", "text/html; charset=utf-8", "max-age=900", ""},
		{"/docs/runners/", 200, "runners", "text/html; charset=utf-8", "max-age=900", ""},
		{"/docs/favicon.svg", 200, "<svg/>", "image/svg+xml", "max-age=900", ""},
		{"/docs/_astro/Page.D31Uq_x.css", 200, "a{}", "text/css; charset=utf-8", "public, max-age=31536000, immutable", ""},
		{"/docs", 308, "", "", "no-cache", "/docs/"},
		{"/docs/runners", 308, "", "", "no-cache", "/docs/runners/"},
		{"/docs/nonsense/", 404, "no such page", "text/html; charset=utf-8", "max-age=900", ""},
		{"/docs/_astro/old.css", 404, "no such page", "text/html; charset=utf-8", "max-age=900", ""},
		{"/docs/../runners/", 404, "no such page", "text/html; charset=utf-8", "max-age=900", ""},
		{"/docs//example.org", 404, "no such page", "text/html; charset=utf-8", "max-age=900", ""},
	} {
		w := get(h, "GET", tc.path)
		head := w.Header()
		if w.Code != tc.status || !strings.HasPrefix(w.Body.String(), tc.body) || head.Get("Cache-Control") != tc.kept || head.Get("Location") != tc.to ||
			tc.contentType != "" && head.Get("Content-Type") != tc.contentType {
			t.Errorf("%s: %d %v %.40s", tc.path, w.Code, head, w.Body)
		}
		policy := head.Get("Content-Security-Policy")
		if !strings.HasPrefix(policy, "default-src 'none'; ") || !strings.Contains(policy, "script-src 'self' 'wasm-unsafe-eval'") || strings.Contains(policy, "unsafe-inline") || strings.Contains(policy, "'unsafe-eval'") || !strings.Contains(policy, "frame-ancestors 'none'") {
			t.Errorf("%s: %s", tc.path, policy)
		}
	}
	if w := get(h, "HEAD", "/docs/nonsense"); w.Code != 404 || w.Body.Len() != 0 || w.Header().Get("Content-Length") == "0" {
		t.Errorf("HEAD: %d %v", w.Code, w.Header())
	}
	if w := get(h, "POST", "/docs/"); w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD" {
		t.Errorf("POST: %d", w.Code)
	}
}

// What a browser has already is not sent again, but an unknown page stays unknown.
func TestAgain(t *testing.T) {
	h := handlerOf(t, built)
	page := get(h, "GET", "/docs/runners/", "Accept-Encoding", "gzip")
	if page.Header().Get("Content-Encoding") != "gzip" {
		t.Error("not compressed")
	}
	if w := get(h, "GET", "/docs/runners/", "If-None-Match", page.Header().Get("ETag")); w.Code != 304 {
		t.Errorf("sent again: %d", w.Code)
	}
	if w := get(h, "GET", "/docs/no/", "Accept-Encoding", "gzip", "If-None-Match", "*", "Range", "bytes=0-1"); w.Code != 404 || w.Header().Get("Content-Encoding") != "gzip" {
		t.Errorf("unknown: %d %v", w.Code, w.Header())
	}
}

func TestWithoutBuild(t *testing.T) {
	h := handlerOf(t, fstest.MapFS{".gitkeep": {}})
	for _, path := range []string{"/docs", "/docs/", "/docs/runners/"} {
		if w := get(h, "GET", path); w.Code != 503 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
}

func TestExport(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "out")
	n, err := Export(built, dir)
	if err != nil || n != len(built) {
		t.Fatalf("Export = %d, %v; want %d files", n, err, len(built))
	}
	for name, f := range built {
		got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
		if err != nil || string(got) != string(f.Data) {
			t.Errorf("%s: %q, %v", name, got, err)
		}
	}
	if _, err := Export(built, dir); err == nil {
		t.Error("a non-empty folder was written to")
	}
	if _, err := Export(fstest.MapFS{".gitkeep": {}}, filepath.Join(t.TempDir(), "x")); err == nil {
		t.Error("an empty build was exported")
	}
}
