// Package docs serves the documentation for people, docs/public in the repository, from inside the binary.
// `npm run build` in docs/site writes it to dist/site/, below the dist/.gitkeep that keeps the package compiling
// before the first build, as the console does in internal/webui. Everybody may read it: there is no session here
// and nothing about this installation.
package docs

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"git.rand0m.me/share/picoalias/backend/internal/embedded"
)

//go:embed all:dist
var dist embed.FS

// Build is the embedded website, empty when the binary was built without it.
func Build() fs.FS {
	sub, err := fs.Sub(dist, "dist/site")
	if err != nil {
		panic(err) // the path is valid
	}
	return sub
}

const (
	root = "/docs/"
	// pageCache lets a browser keep a page for 15 minutes before it asks again.
	pageCache = "max-age=900"
	// assetCache is for names with a fingerprint of their content in them: they never change, so they are kept for good.
	assetCache = "public, max-age=31536000, immutable"
	// policy lets a browser load this site's own scripts, styles, pictures, font and search index, and nothing else.
	// The search runs WebAssembly, which is the one thing 'wasm-unsafe-eval' allows; no inline script is allowed.
	policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; " +
		"style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; " +
		"form-action 'none'; frame-ancestors 'none'"
)

// entry is one file of the website: where it is in the embedded folder and how long a browser may keep it.
// The content itself is not kept here; it is read from the embedded folder when a request needs it.
type entry struct {
	name  string
	cache string
}

type handler struct {
	build fs.FS
	files map[string]entry // by address; a page's ends with a slash
	fail  func(w http.ResponseWriter, r *http.Request, status int)
}

// New records the structure of the website: which files it has, by address. fail writes the answers that
// are none of its pages: 405, 503 when it is not in this build, and 404 should it have no page for that.
func New(build fs.FS, fail func(w http.ResponseWriter, r *http.Request, status int)) (http.Handler, error) {
	h := &handler{build, map[string]entry{}, fail}
	if _, err := fs.Stat(build, "index.html"); err != nil {
		return h, nil
	}
	return h, fs.WalkDir(build, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		address := name
		if name == "index.html" || strings.HasSuffix(name, "/index.html") {
			address = strings.TrimSuffix(name, "index.html")
		}
		cache := pageCache
		if strings.HasPrefix(name, "_astro/") {
			cache = assetCache
		}
		h.files[root+address] = entry{name, cache}
		return nil
	})
}

// serve reads the file from the embedded folder and answers with it.
func (h *handler) serve(w http.ResponseWriter, r *http.Request, e entry, status int) {
	b, err := fs.ReadFile(h.build, e.name)
	if err != nil {
		h.fail(w, r, http.StatusInternalServerError)
		return
	}
	if strings.HasSuffix(e.name, ".html") {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
	}
	embedded.Serve(w, r, b, status, e.cache)
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	head := w.Header()
	head.Set("Content-Security-Policy", policy)
	at := r.URL.Path
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		head.Set("Allow", "GET, HEAD")
		h.fail(w, r, http.StatusMethodNotAllowed)
		return
	}
	if len(h.files) == 0 {
		h.fail(w, r, http.StatusServiceUnavailable)
		return
	}
	if e, ok := h.files[at]; ok {
		if strings.HasSuffix(at, "/") {
			head.Set("Content-Type", "text/html; charset=utf-8")
		}
		h.serve(w, r, e, http.StatusOK)
		return
	}
	if _, ok := h.files[at+"/"]; ok {
		// at is the address of a page, so it cannot lead to another server.
		head.Set("Cache-Control", "no-cache")
		http.Redirect(w, r, at+"/", http.StatusPermanentRedirect)
		return
	}
	if e, ok := h.files[root+"404.html"]; ok {
		h.serve(w, r, e, http.StatusNotFound)
		return
	}
	h.fail(w, r, http.StatusNotFound)
}

// Export writes the website to dir as plain files, in the structure it is embedded in: the page
// for /docs/runners/ becomes dir/runners/index.html, the same file the server answers with. dir is
// created, and must be empty or absent; it returns how many files were written.
func Export(build fs.FS, dir string) (int, error) {
	if _, err := fs.Stat(build, "index.html"); err != nil {
		return 0, errors.New("this binary has no documentation built into it")
	}
	if entries, err := os.ReadDir(dir); err == nil && len(entries) > 0 {
		return 0, fmt.Errorf("%s is not empty", dir)
	} else if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return 0, err
	}
	n := 0
	err := fs.WalkDir(build, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		target := filepath.Join(dir, filepath.FromSlash(name))
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		b, err := fs.ReadFile(build, name)
		if err != nil {
			return err
		}
		n++
		return os.WriteFile(target, b, 0o644)
	})
	return n, err
}
