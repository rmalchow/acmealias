package httpapi

// The instance's look, on picogit's paths and in picogit's shapes (picogit backend/internal/httpapi/adminapi/appearance.go):
//
//	GET   /api/admin/appearance   the look and its rev, for a staff administrator
//	PATCH /api/admin/appearance   a change, naming the rev it was made against
//	GET   /api/brand/logo         the logo picture, for everybody (the sign-in page shows it)
//
// The brand the console draws comes from GET /api/me and from the 401 answer of that route, as in picogit.

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"time"

	"github.com/labstack/echo/v4"
	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/appearance"
	"git.rand0m.me/share/picoalias/backend/internal/authz"
)

// lookLogo is the logo as the look carries it.
type lookLogo struct {
	URL    string `json:"url"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

// look is the answer of GET and PATCH /api/admin/appearance.
type look struct {
	Wordmark        string           `json:"wordmark"`
	DefaultWordmark string           `json:"default_wordmark"`
	Accent          string           `json:"accent"`
	DefaultAccent   string           `json:"default_accent"`
	Logo            *lookLogo        `json:"logo"`
	Rev             int64            `json:"rev"`
	Brand           appearance.Brand `json:"brand"`
}

func (a *admin) presentLook(s appearance.Stored) look {
	out := look{Wordmark: s.Wordmark, DefaultWordmark: a.opts.Brand.DefaultWordmark(), Accent: s.Accent, DefaultAccent: appearance.DefaultAccent, Rev: s.Rev, Brand: s.Brand}
	if s.Logo != nil {
		out.Logo = &lookLogo{s.Logo.URL, s.Logo.Width, s.Logo.Height}
	}
	return out
}

// lookFail answers a refusal in picogit's error shape: {"error": {"code", "message", "fields"}}.
func lookFail(c echo.Context, status int, code, message string, fields ...appearance.Field) error {
	shape := map[string]any{"code": code, "message": message}
	if len(fields) > 0 {
		shape["fields"] = fields
	}
	return c.JSON(status, map[string]any{"error": shape})
}

// lookRefused turns a refusal of the store into its answer; anything else is an error of the server.
func lookRefused(c echo.Context, err error) error {
	var p *appearance.Problem
	if !errors.As(err, &p) {
		return err
	}
	switch p.Code {
	case "conflict":
		return lookFail(c, http.StatusConflict, "conflict", "the appearance was changed by somebody else; read it again")
	case "validation":
		return lookFail(c, http.StatusUnprocessableEntity, "validation", "some values are not accepted", p.Fields...)
	}
	return err
}

// appearanceGet answers GET /api/admin/appearance.
func (a *admin) appearanceGet(c echo.Context) error {
	s, err := a.opts.Brand.Stored(c.Request().Context())
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, a.presentLook(s))
}

// upload is the field logo: absent, null to remove it, or an object with the file as base64.
type upload struct {
	given, none bool
	Data        string `json:"data"`
}

func (u *upload) UnmarshalJSON(b []byte) error {
	u.given = true
	if u.none = string(b) == "null"; u.none {
		return nil
	}
	type plain upload // without this method
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	return d.Decode((*plain)(u))
}

// maxLook is for a picture of 2 MiB in base64, and the rest.
const maxLook = 3 << 20

// appearancePatch answers PATCH /api/admin/appearance. rev is required; wordmark and accent are left as they are when absent;
// logo is left as it is when absent, removed when null, and replaced by {"data": base64} otherwise.
func (a *admin) appearancePatch(c echo.Context) error {
	r := c.Request()
	if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != "application/json" {
		return lookFail(c, http.StatusUnprocessableEntity, "validation", "some values are not accepted", appearance.Field{Name: "content-type", Code: "json_required"})
	}
	var body struct {
		Rev      *int64  `json:"rev"`
		Wordmark *string `json:"wordmark"`
		Accent   *string `json:"accent"`
		Logo     upload  `json:"logo"`
	}
	d := json.NewDecoder(http.MaxBytesReader(c.Response(), r.Body, maxLook))
	d.DisallowUnknownFields()
	if err := d.Decode(&body); err != nil {
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			return lookFail(c, http.StatusRequestEntityTooLarge, "too_large", "the request is larger than the limit")
		}
		return lookFail(c, http.StatusUnprocessableEntity, "validation", "some values are not accepted", appearance.Field{Name: "body", Code: "malformed"})
	}
	if _, err := d.Token(); !errors.Is(err, io.EOF) {
		return lookFail(c, http.StatusUnprocessableEntity, "validation", "some values are not accepted", appearance.Field{Name: "body", Code: "malformed"})
	}
	if body.Rev == nil {
		return lookFail(c, http.StatusUnprocessableEntity, "validation", "some values are not accepted", appearance.Field{Name: "rev", Code: "required"})
	}
	ch := appearance.Changes{Rev: *body.Rev, Wordmark: body.Wordmark, Accent: body.Accent}
	if body.Logo.given {
		file, err := base64.StdEncoding.DecodeString(body.Logo.Data)
		if !body.Logo.none && (err != nil || len(file) == 0) {
			file = []byte("no picture") // refused like any other file that is none
		}
		ch.Logo = &file
	}
	ctx := r.Context()
	actor := authz.ConsoleActor(c, nil)
	ch.Record = func(tx *gorm.DB, before, after appearance.Stored) error {
		if err := authz.Record(ctx, tx, a.opts.Metrics, actor, authz.Event{
			Action: "appearance.update", ObjectType: "appearance", ObjectLabel: "instance",
			Before: a.presentLook(before), After: a.presentLook(after),
		}); err != nil {
			return echo.NewHTTPError(http.StatusInternalServerError, "nothing was applied: the change could not be recorded in the audit trail")
		}
		return nil
	}
	s, err := a.opts.Brand.Edit(ctx, ch)
	if err != nil {
		return lookRefused(c, err)
	}
	return c.JSON(http.StatusOK, a.presentLook(s))
}

// brandLogo answers GET /api/brand/logo with the stored picture. Its address carries a fingerprint (?v=), so the picture
// may be kept for ever under that address, and an unknown or old one is revalidated.
func (a *admin) brandLogo(c echo.Context) error {
	picture, version := a.opts.Brand.Logo()
	if picture == nil {
		return echo.NewHTTPError(http.StatusNotFound, "the instance has no logo")
	}
	head := c.Response().Header()
	head.Set("Content-Type", "image/png")
	head.Set("X-Content-Type-Options", "nosniff")
	head.Set("Content-Security-Policy", "sandbox; default-src 'none'") // for somebody who opens it as a page
	head.Set("ETag", `"`+version+`"`)
	head.Set("Cache-Control", "no-cache")
	if c.QueryParam("v") == version {
		head.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	http.ServeContent(c.Response(), c.Request(), "", time.Time{}, bytes.NewReader(picture))
	return nil
}
