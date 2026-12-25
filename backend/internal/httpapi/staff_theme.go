package httpapi

import (
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/labstack/echo/v4"
	"gorm.io/gorm"

	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/authz"
	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/store"
)

// The instance theme of the staff console (staff theming). The shape follows
// picoidp's default login theme: GET and PATCH /theme, and PUT and DELETE
// /theme/logo, so the two products read alike. There is one theme for the
// whole instance; the factory default is in the code, and the stored row
// overrides it field by field.
//
// Reading needs a staff session; editing needs the staff admin groups, like the
// other writes of the staff tree.

const (
	themeFactoryWordmark = "AcmeAlias"
	// themeFactoryAccent is the mint of the logo mark (redesign-ui palette, dark theme).
	themeFactoryAccent = "#55ffdd"
	themeMaxWordmark   = 60
	themeMaxLogoBytes  = 2 << 20
	themeLogoURL       = "/api/admin/theme/logo"
)

var (
	themeAccentRe = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	// themeLogoTypes is what the logo may be, by the content type it is sent
	// with. The bytes must also sniff as that type.
	themeLogoTypes = map[string]string{"image/png": "image/png", "image/jpeg": "image/jpeg", "image/webp": "image/webp"}
)

// themeImage is a stored picture: the address to show it at and its type.
type themeImage struct {
	URL         string `json:"url"`
	ContentType string `json:"content_type"`
}

// themeOut is the instance theme as the editor shows it. wordmark, accent and
// logo are the effective values; the factory block is what a reset restores.
// logo is null while the built-in mark applies.
type themeOut struct {
	Wordmark string       `json:"wordmark"`
	Accent   string       `json:"accent"`
	Logo     *themeImage  `json:"logo"`
	Factory  themeFactory `json:"factory"`
	Own      themeOwn     `json:"own"`
}

type themeFactory struct {
	Wordmark string `json:"wordmark"`
	Accent   string `json:"accent"`
}

// themeOwn says which fields the override sets, so the editor can offer a reset
// only where one exists.
type themeOwn struct {
	Wordmark bool `json:"wordmark"`
	Accent   bool `json:"accent"`
	Logo     bool `json:"logo"`
}

func themeView(t store.StaffTheme) themeOut {
	out := themeOut{
		Wordmark: themeFactoryWordmark,
		Accent:   themeFactoryAccent,
		Factory:  themeFactory{Wordmark: themeFactoryWordmark, Accent: themeFactoryAccent},
	}
	if t.Wordmark != "" {
		out.Wordmark = t.Wordmark
		out.Own.Wordmark = true
	}
	if t.Accent != "" {
		out.Accent = t.Accent
		out.Own.Accent = true
	}
	if len(t.Logo) > 0 {
		out.Logo = &themeImage{URL: fmt.Sprintf("%s?v=%d", themeLogoURL, t.UpdatedAt.UnixNano()), ContentType: t.LogoType}
		out.Own.Logo = true
	}
	return out
}

// instanceTheme answers GET /api/admin/theme and GET /api/v1/theme: the same public branding for everybody.
func (a *admin) instanceTheme(c echo.Context) error {
	t, err := store.GetStaffTheme(c.Request().Context(), a.db())
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, themeView(t))
}

// instanceThemeLogo answers GET /api/admin/theme/logo and GET /api/v1/theme/logo with the stored picture.
func (a *admin) instanceThemeLogo(c echo.Context) error {
	t, err := store.GetStaffTheme(c.Request().Context(), a.db())
	if err != nil {
		return err
	}
	if len(t.Logo) == 0 {
		return echo.NewHTTPError(http.StatusNotFound, "the instance has no logo")
	}
	c.Response().Header().Set("Cache-Control", "private, no-cache")
	return c.Blob(http.StatusOK, t.LogoType, t.Logo)
}

// themePatch is PATCH /api/admin/theme. A field that is absent is left as it
// is; an empty string resets the field to the factory default.
type themePatch struct {
	Wordmark *string `json:"wordmark"`
	Accent   *string `json:"accent"`
}

// staffThemePatch answers PATCH /api/admin/theme.
func (a *admin) staffThemePatch(c echo.Context) error {
	var p themePatch
	if err := c.Bind(&p); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "the body is not a theme patch")
	}
	if p.Wordmark != nil {
		w := strings.TrimSpace(*p.Wordmark)
		if len(w) > themeMaxWordmark {
			return echo.NewHTTPError(http.StatusBadRequest, fmt.Sprintf("wordmark: at most %d characters", themeMaxWordmark))
		}
		p.Wordmark = &w
	}
	if p.Accent != nil {
		ac := strings.TrimSpace(*p.Accent)
		if ac != "" && !themeAccentRe.MatchString(ac) {
			return echo.NewHTTPError(http.StatusBadRequest, "accent: a colour as #rrggbb")
		}
		p.Accent = &ac
	}
	ctx := c.Request().Context()
	actor := authz.ConsoleActor(c, nil)
	by := nonEmptySubject(actor.Subject)

	return a.db().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		before, err := store.GetStaffTheme(ctx, tx)
		if err != nil {
			return err
		}
		if err := store.PatchStaffTheme(ctx, tx, p.Wordmark, p.Accent, by); err != nil {
			return err
		}
		after, err := store.GetStaffTheme(ctx, tx)
		if err != nil {
			return err
		}
		if err := authz.Record(ctx, tx, a.opts.Metrics, actor, authz.Event{
			Action: "theme.update", ObjectType: "theme", ObjectLabel: "instance",
			Before: themeView(before), After: themeView(after),
		}); err != nil {
			return echo.NewHTTPError(http.StatusInternalServerError, "nothing was applied: the change could not be recorded in the audit trail")
		}
		return c.JSON(http.StatusOK, themeView(after))
	})
}

// staffThemeLogoPut answers PUT /api/admin/theme/logo with the picture as the body.
func (a *admin) staffThemeLogoPut(c echo.Context) error {
	ct := strings.TrimSpace(strings.Split(c.Request().Header.Get("Content-Type"), ";")[0])
	want, ok := themeLogoTypes[ct]
	if !ok {
		return echo.NewHTTPError(http.StatusUnsupportedMediaType, "the logo is a PNG, JPEG or WebP picture")
	}
	data, err := io.ReadAll(io.LimitReader(c.Request().Body, themeMaxLogoBytes+1))
	if err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "the logo could not be read")
	}
	if len(data) > themeMaxLogoBytes {
		return echo.NewHTTPError(http.StatusRequestEntityTooLarge, "the logo is larger than 2 MiB")
	}
	if got := http.DetectContentType(data); got != want && !(want == "image/webp" && strings.HasPrefix(got, "image/webp")) {
		return echo.NewHTTPError(http.StatusBadRequest, "the bytes are not a "+want+" picture")
	}
	ctx := c.Request().Context()
	actor := authz.ConsoleActor(c, nil)
	by := nonEmptySubject(actor.Subject)

	return a.db().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		before, err := store.GetStaffTheme(ctx, tx)
		if err != nil {
			return err
		}
		if err := store.SetStaffThemeLogo(ctx, tx, data, want, by); err != nil {
			return err
		}
		after, err := store.GetStaffTheme(ctx, tx)
		if err != nil {
			return err
		}
		if err := authz.Record(ctx, tx, a.opts.Metrics, actor, authz.Event{
			Action: "theme.logo.update", ObjectType: "theme", ObjectLabel: "instance",
			Before: themeView(before), After: themeView(after),
		}); err != nil {
			return echo.NewHTTPError(http.StatusInternalServerError, "nothing was applied: the change could not be recorded in the audit trail")
		}
		return c.JSON(http.StatusOK, themeView(after))
	})
}

// staffThemeLogoDelete answers DELETE /api/admin/theme/logo. The built-in mark applies again.
func (a *admin) staffThemeLogoDelete(c echo.Context) error {
	ctx := c.Request().Context()
	actor := authz.ConsoleActor(c, nil)
	by := nonEmptySubject(actor.Subject)

	return a.db().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		before, err := store.GetStaffTheme(ctx, tx)
		if err != nil {
			return err
		}
		if err := store.DeleteStaffThemeLogo(ctx, tx, by); err != nil {
			return err
		}
		after, err := store.GetStaffTheme(ctx, tx)
		if err != nil {
			return err
		}
		if err := authz.Record(ctx, tx, a.opts.Metrics, actor, authz.Event{
			Action: "theme.logo.delete", ObjectType: "theme", ObjectLabel: "instance",
			Before: themeView(before), After: themeView(after),
		}); err != nil {
			return echo.NewHTTPError(http.StatusInternalServerError, "nothing was applied: the change could not be recorded in the audit trail")
		}
		return c.JSON(http.StatusOK, themeView(after))
	})
}

// nonEmptySubject is the subject as a pointer, nil when there is none.
func nonEmptySubject(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
