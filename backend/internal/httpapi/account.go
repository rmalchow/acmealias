package httpapi

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v4"

	"git.rand0m.me/share/picoalias/backend/internal/appearance"
	"git.rand0m.me/share/picoalias/backend/internal/authz"
	"git.rand0m.me/share/picoalias/backend/internal/store"
)

// GET /api/me and PATCH /api/me: the account and brand contract every app's
// shell reads (picorules/api-account.md). It sits BESIDE GET /api/v1/me, which
// keeps its own shape for its own clients; nothing here renames it.
//
// The brand is the instance's look (appearance store), as picogit carries it. Fields it has no value for take the
// contract's defaults, and the list is written out on contractAccount below so the proposal can point at it.

// accountDefaultLanguage is i18n/config.json's defaultLanguage. picoalias has
// no per-user language choice yet, so every user is answered this.
const accountDefaultLanguage = "en"

// contractAccount is the contract's shape, field for field.
type contractAccount struct {
	ID            string        `json:"id"`
	Username      string        `json:"username"`
	Email         string        `json:"email"`
	EmailVerified bool          `json:"email_verified"`
	DisplayName   string        `json:"display_name"`
	GivenName     string        `json:"given_name"`
	FamilyName    string        `json:"family_name"`
	AvatarURL     *string       `json:"avatar_url"`
	Language      string        `json:"language"`
	Brand         contractBrand `json:"brand"`
}

// contractBrand is the brand as the appearance store has it (picogit's Brand): the same four fields.
type contractBrand = appearance.Brand

// signedOutBrand adds the brand to the 401 that GET /api/me answers without a session, as picogit does, so that the sign-in
// page can show the instance's name and logo. It wraps the guard, so it sees the guard's refusal and answers in its place.
func (a *admin) signedOutBrand(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		err := next(c)
		var he *echo.HTTPError
		if errors.As(err, &he) && he.Code == http.StatusUnauthorized {
			return c.JSON(http.StatusUnauthorized, map[string]any{
				"error": map[string]any{"code": "unauthenticated", "message": "not signed in"},
				"brand": a.opts.Brand.Current(),
			})
		}
		return err
	}
}

// accountMe answers the signed-in person. The session guard has already run, so
// a nil session is unreachable; it is checked anyway so a rewiring that drops
// the guard fails closed instead of answering an empty user.
func (a *admin) accountMe(c echo.Context) error {
	sess := authz.SessionFromContext(c)
	if sess == nil {
		return echo.ErrUnauthorized
	}
	user, err := store.FindOrCreateUser(c.Request().Context(), a.db(), sess.Subject, sess.DisplayName, "")
	if err != nil {
		return err
	}
	v := contractAccount{
		ID: user.ID.String(),
		// REAL: the OIDC subject. picoalias does not store the provider's
		// preferred_username, so the stable sign-in identifier it holds stands in.
		Username: user.Subject,
		// REAL: users.email, written from the provider's email claim at sign-in.
		Email: "",
		// DEFAULT: the identity source (picoidp) hardcodes email_verified to
		// false for every user; see oidcauth emailClaim. Reported as the source
		// says, not as picoalias's enrolment argument would have it.
		EmailVerified: false,
		// REAL: users.display_name.
		DisplayName: user.DisplayName,
		// DEFAULT: not stored anywhere in picoalias.
		GivenName:  "",
		FamilyName: "",
		// DEFAULT: no avatar is stored.
		AvatarURL: nil,
		// DEFAULT: no per-user language is stored.
		Language: accountDefaultLanguage,
		// REAL: the instance's look, from the appearance store.
		Brand: a.opts.Brand.Current(),
	}
	if user.Email != nil {
		v.Email = *user.Email
	}
	return c.JSON(http.StatusOK, v)
}

// accountMePatch refuses every PATCH. picoalias lets a user change none of the
// contract's accepted fields (display_name, given_name, family_name, language)
// through the API, so the contract says the route is not offered: 405, with the
// one method that is.
//
// Registered explicitly because the /api/* catch-all below would otherwise
// answer 404 for a method it does not match on this path.
func (a *admin) accountMePatch(c echo.Context) error {
	c.Response().Header().Set(echo.HeaderAllow, http.MethodGet)
	return echo.NewHTTPError(http.StatusMethodNotAllowed, "the profile is not editable through this API")
}
