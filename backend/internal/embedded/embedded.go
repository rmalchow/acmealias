// Package embedded serves files that are part of the program. The content is read by the caller
// on each request, from the embedded filesystem, so nothing here keeps a copy of it.
package embedded

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Serve answers with b, whose type comes from the end of the address unless the header has one.
// cache is the Cache-Control value to send. The ETag is a hash of b, so a browser that asks again
// with it gets 304 when nothing changed.
func Serve(w http.ResponseWriter, r *http.Request, b []byte, status int, cache string) {
	head := w.Header()
	sum := sha256.Sum256(b)
	head.Set("ETag", `"`+base64.RawURLEncoding.EncodeToString(sum[:12])+`"`)
	head.Set("Cache-Control", cache)
	content := b
	if gz := compress(b); gz != nil && acceptsGzip(r) {
		head.Set("Vary", "Accept-Encoding")
		head.Set("Content-Encoding", "gzip")
		content = gz
	}
	if status == http.StatusOK {
		http.ServeContent(w, r, r.URL.Path, time.Time{}, bytes.NewReader(content))
		return
	}
	// An error is sent whole: "not changed" or a part of it would hide the status.
	head.Del("ETag")
	head.Set("Content-Length", strconv.Itoa(len(content)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(content)
	}
}

// compress returns nil when it saves less than a tenth, as with images and fonts.
func compress(b []byte) []byte {
	var out bytes.Buffer
	z, _ := gzip.NewWriterLevel(&out, gzip.BestCompression)
	_, _ = z.Write(b) // a buffer does not fail
	_ = z.Close()
	if out.Len() > len(b)*9/10 {
		return nil
	}
	return out.Bytes()
}

func acceptsGzip(r *http.Request) bool {
	for part := range strings.SplitSeq(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(part, ";")
		if strings.TrimSpace(name) != "gzip" {
			continue
		}
		q, given := strings.CutPrefix(strings.TrimSpace(params), "q=")
		v, err := strconv.ParseFloat(q, 64)
		return !given || (err == nil && v > 0)
	}
	return false
}
