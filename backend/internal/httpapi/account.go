package httpapi

import (
	"net/http"

	"github.com/labstack/echo/v4"

	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/authz"
	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/store"
)

// GET /api/me and PATCH /api/me: the account and brand contract every app's
// shell reads (picorules/api-account.md). It sits BESIDE GET /api/v1/me, which
// keeps its own shape for its own clients; nothing here renames it.
//
// Sections 1 and 2 of the contract are answered from what acmealias stores.
// Fields it has no value for take the contract's defaults, and the list is
// written out on contractAccount below so the proposal can point at it.

const (
	// accountDefaultLanguage is i18n/config.json's defaultLanguage. acmealias has
	// no per-user language choice yet, so every user is answered this.
	accountDefaultLanguage = "en"

	// accountWordmark is the name the shell shows in its top bar
	// (frontend/projects/shared/src/lib/ui/shell.component.ts, the `product`
	// input's default).
	accountWordmark = "AcmeAlias"

	// accountAccent is the accent of the shared token file
	// (frontend/projects/shared/src/kit/styles/acme-tokens.css). The backend
	// has no theme editor, so the value is fixed here and must move with it.
	accountAccent = "#b5672e"

	// accountDefaultAccent is the built-in blue, used whenever an app sets no
	// accent. It is never an empty string.
	accountDefaultAccent = "#0b5cad"
)

// brandAccent is the accent the shell receives: the app's own when it sets one,
// otherwise the built-in blue.
func brandAccent(set string) string {
	if set == "" {
		return accountDefaultAccent
	}
	return set
}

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

type contractBrand struct {
	Wordmark      string  `json:"wordmark"`
	LogoURL       *string `json:"logo_url"`
	Accent        string  `json:"accent"`
	BackgroundURL *string `json:"background_url"`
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
		// REAL: the OIDC subject. acmealias does not store the provider's
		// preferred_username, so the stable sign-in identifier it holds stands in.
		Username: user.Subject,
		// REAL: users.email, written from the provider's email claim at sign-in.
		Email: "",
		// DEFAULT: the identity source (authentik) hardcodes email_verified to
		// false for every user; see oidcauth emailClaim. Reported as the source
		// says, not as acmealias's enrolment argument would have it.
		EmailVerified: false,
		// REAL: users.display_name.
		DisplayName: user.DisplayName,
		// DEFAULT: not stored anywhere in acmealias.
		GivenName:  "",
		FamilyName: "",
		// DEFAULT: no avatar is stored.
		AvatarURL: nil,
		// DEFAULT: no per-user language is stored.
		Language: accountDefaultLanguage,
		Brand: contractBrand{
			// DEFAULT: fixed constants, see the const block above.
			Wordmark: accountWordmark,
			LogoURL:  nil,
			Accent:   brandAccent(accountAccent),
			// DEFAULT: no background image is configured.
			BackgroundURL: nil,
		},
	}
	if user.Email != nil {
		v.Email = *user.Email
	}
	return c.JSON(http.StatusOK, v)
}

// accountMePatch refuses every PATCH. acmealias lets a user change none of the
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
