package httpapi

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"strings"
	"testing"
)

// pngBase64 is a small PNG in base64, as the Appearance page sends a logo.
func pngBase64(t *testing.T, width, height int) string {
	t.Helper()
	m := image.NewNRGBA(image.Rect(0, 0, width, height))
	for i := range width * height {
		m.Set(i%width, i/width, color.NRGBA{0xc2, 0x41, 0x0c, 0xff})
	}
	var b bytes.Buffer
	if err := png.Encode(&b, m); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(b.Bytes())
}

// lookAnswer is the answer of /api/admin/appearance, as far as these tests read it.
type lookAnswer struct {
	Wordmark        string `json:"wordmark"`
	DefaultWordmark string `json:"default_wordmark"`
	Accent          string `json:"accent"`
	DefaultAccent   string `json:"default_accent"`
	Logo            *struct {
		URL    string `json:"url"`
		Width  int    `json:"width"`
		Height int    `json:"height"`
	} `json:"logo"`
	Rev   int64 `json:"rev"`
	Brand struct {
		Wordmark      string  `json:"wordmark"`
		LogoURL       *string `json:"logo_url"`
		Accent        string  `json:"accent"`
		BackgroundURL *string `json:"background_url"`
	} `json:"brand"`
}

// errorShape is picogit's refusal: {"error": {"code", "message", "fields"}}.
type errorShape struct {
	Error struct {
		Code   string `json:"code"`
		Fields []struct {
			Name string `json:"name"`
			Code string `json:"code"`
		} `json:"fields"`
	} `json:"error"`
}

func TestAppearanceContractAndChange(t *testing.T) {
	v := newStaffEnv(t)
	ana := v.staffSession("ana", "acmealias-admins")

	rec := ana.do(http.MethodGet, "/api/admin/appearance", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET appearance: %d %s", rec.Code, rec.Body.String())
	}
	var before lookAnswer
	decode(t, rec, &before)
	if before.Wordmark != "" || before.Logo != nil || before.DefaultWordmark != "PicoAlias" || before.DefaultAccent != "#0b5cad" ||
		before.Accent != "#0b5cad" || before.Brand.Wordmark != "PicoAlias" || before.Brand.Accent != "#0b5cad" || before.Brand.LogoURL != nil {
		t.Fatalf("the factory look: %s", rec.Body.String())
	}

	// A change names the rev it was made against; a missing rev is refused as picogit refuses it.
	if rec := ana.do(http.MethodPatch, "/api/admin/appearance", `{"wordmark":"ACME"}`); rec.Code != http.StatusUnprocessableEntity {
		t.Errorf("PATCH without rev: %d %s", rec.Code, rec.Body.String())
	} else {
		var e errorShape
		decode(t, rec, &e)
		if e.Error.Code != "validation" || len(e.Error.Fields) != 1 || e.Error.Fields[0].Name != "rev" || e.Error.Fields[0].Code != "required" {
			t.Errorf("PATCH without rev: %s", rec.Body.String())
		}
	}

	body := `{"rev":` + revText(before.Rev) + `,"wordmark":"  ACME Alias ","accent":"#C2410C","logo":{"data":"` + pngBase64(t, 1024, 256) + `"}}`
	rec = ana.do(http.MethodPatch, "/api/admin/appearance", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH: %d %s", rec.Code, rec.Body.String())
	}
	var after lookAnswer
	decode(t, rec, &after)
	if after.Wordmark != "ACME Alias" || after.Accent != "#c2410c" || after.Rev != before.Rev+1 || after.Logo == nil {
		t.Fatalf("after the change: %s", rec.Body.String())
	}
	if after.Logo.Width != 640 || after.Logo.Height != 160 {
		t.Errorf("logo drawn at %dx%d, want 640x160 (the picture fits 640 x 128 by its width)", after.Logo.Width, after.Logo.Height)
	}
	if after.Brand.LogoURL == nil || *after.Brand.LogoURL != after.Logo.URL || !strings.HasPrefix(after.Logo.URL, "/api/brand/logo?v=") {
		t.Errorf("brand.logo_url %v, logo.url %q", after.Brand.LogoURL, after.Logo.URL)
	}

	// The logo is public, served as a picture, and fingerprinted.
	logo := ana.do(http.MethodGet, after.Logo.URL, "")
	if logo.Code != http.StatusOK || logo.Header().Get("Content-Type") != "image/png" || logo.Header().Get("X-Content-Type-Options") != "nosniff" ||
		logo.Header().Get("Content-Security-Policy") != "sandbox; default-src 'none'" || logo.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" ||
		logo.Header().Get("ETag") == "" {
		t.Errorf("GET logo: %d %v", logo.Code, logo.Header())
	}
	if rec := ana.do(http.MethodGet, "/api/brand/logo?v=other", ""); rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("an unknown fingerprint is revalidated, got %q", rec.Header().Get("Cache-Control"))
	}

	// A stale rev is a conflict.
	if rec := ana.do(http.MethodPatch, "/api/admin/appearance", `{"rev":`+revText(before.Rev)+`,"wordmark":"Late"}`); rec.Code != http.StatusConflict {
		t.Errorf("stale rev: %d %s", rec.Code, rec.Body.String())
	}
	// A wordmark of 65 characters is too long; a bad accent is a format error.
	long := strings.Repeat("x", 65)
	rec = ana.do(http.MethodPatch, "/api/admin/appearance", `{"rev":`+revText(after.Rev)+`,"wordmark":"`+long+`","accent":"blue"}`)
	var e errorShape
	decode(t, rec, &e)
	if rec.Code != http.StatusUnprocessableEntity || len(e.Error.Fields) != 2 {
		t.Errorf("invalid values: %d %s", rec.Code, rec.Body.String())
	}

	// null removes the logo; the public address then has none.
	rec = ana.do(http.MethodPatch, "/api/admin/appearance", `{"rev":`+revText(after.Rev)+`,"logo":null}`)
	var gone lookAnswer
	decode(t, rec, &gone)
	if rec.Code != http.StatusOK || gone.Logo != nil || gone.Brand.LogoURL != nil {
		t.Errorf("logo null: %d %s", rec.Code, rec.Body.String())
	}
	if rec := ana.do(http.MethodGet, "/api/brand/logo", ""); rec.Code != http.StatusNotFound {
		t.Errorf("logo after removal: %d", rec.Code)
	}
}

func TestAppearanceIsForAdministratorsOnly(t *testing.T) {
	v := newStaffEnv(t)
	staffNoAdmin := v.staffSession("bob")
	if rec := staffNoAdmin.do(http.MethodGet, "/api/admin/appearance", ""); rec.Code == http.StatusOK {
		t.Errorf("GET appearance without an admin group: %d", rec.Code)
	}
	if rec := staffNoAdmin.do(http.MethodPatch, "/api/admin/appearance", `{"rev":0}`); rec.Code == http.StatusOK {
		t.Errorf("PATCH appearance without an admin group: %d", rec.Code)
	}
}

func TestOldThemeRoutesAreGone(t *testing.T) {
	v := newStaffEnv(t)
	staff := v.staffSession("ana", "acmealias-admins")
	for _, p := range []string{"/api/v1/theme", "/api/v1/theme/logo", "/api/admin/theme", "/api/admin/theme/logo"} {
		if rec := staff.do(http.MethodGet, p, ""); rec.Code != http.StatusNotFound {
			t.Errorf("GET %s: %d, want 404", p, rec.Code)
		}
	}
}

func TestMeCarriesTheBrandAndSignedOutToo(t *testing.T) {
	v := newAdminEnv(t)
	signedOut := v.session("nobody")
	signedOut.sessionID = ""
	rec := signedOut.do(http.MethodGet, "/api/me", "")
	var out struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
		Brand struct {
			Wordmark string `json:"wordmark"`
			Accent   string `json:"accent"`
		} `json:"brand"`
	}
	decode(t, rec, &out)
	if rec.Code != http.StatusUnauthorized || out.Error.Code != "unauthenticated" || out.Brand.Wordmark != "PicoAlias" || out.Brand.Accent != "#0b5cad" {
		t.Errorf("signed-out /api/me: %d %s", rec.Code, rec.Body.String())
	}
	cl := v.session("alice")
	if rec := cl.do(http.MethodGet, "/api/me", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"accent":"#0b5cad"`) {
		t.Errorf("signed-in /api/me: %d %s", rec.Code, rec.Body.String())
	}
}

func revText(n int64) string { b, _ := json.Marshal(n); return string(b) }
