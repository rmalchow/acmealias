package authz

import (
	"log/slog"
	"net/http"
	"strings"

	"github.com/labstack/echo/v4"

	"git.rand0m.me/share/picoalias/backend/internal/model"
)

// Who is staff (staff-activity D1, D2).
//
// One list of identity-provider group names, one tier. Nothing here touches
// the tenant model: no account, membership, role or grant is consulted, so a
// bug in tenant permissions can neither widen nor narrow what staff see
// (design constraint 2). Nothing is stored on the session either; the answer
// is recomputed per request from the groups recorded at sign-in and the
// running configuration, so changing PICOALIAS_STAFF_ADMIN_GROUPS and restarting
// applies to every open session.

// IsStaff reports whether a session's recorded groups name any configured
// admin group. Comparison is exact and case-sensitive on the values as
// recorded, which oidcauth.Groups has already stripped of the configured
// prefix. Blank entries in either list match nothing; an empty adminGroups
// makes nobody staff.
func IsStaff(groups, adminGroups []string) bool {
	for _, want := range adminGroups {
		want = strings.TrimSpace(want)
		if want == "" {
			continue
		}
		for _, g := range groups {
			if g == want {
				return true
			}
		}
	}
	return false
}

// AnyStaffGroup reports whether the configured list names any group at all,
// for the start-up warning about a staff surface that refuses everybody.
func AnyStaffGroup(adminGroups []string) bool {
	for _, g := range adminGroups {
		if strings.TrimSpace(g) != "" {
			return true
		}
	}
	return false
}

// StaffSession resolves a STAFF-surface session and refuses a request without
// one with 401. A console session is not one: the authenticator is asked for
// the staff plane and refuses a row minted by the console (D3).
//
// It does not decide whether the session is staff. /api/admin/me sits behind
// this alone so the staff console can show a refused person who they are.
func (g *Guard) StaffSession() echo.MiddlewareFunc {
	return g.authenticate(model.PlaneStaff)
}

// Staff refuses, with 403, a staff-surface session whose groups name none of
// adminGroups(). Mount it behind StaffSession. adminGroups is a function so the
// list is read per request from the running configuration rather than
// captured at registration.
func (g *Guard) Staff(adminGroups func() []string) echo.MiddlewareFunc {
	log := g.logger()
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			sess := SessionFromContext(c)
			if sess == nil {
				// Unreachable behind StaffSession; fails closed if rewired.
				return echo.NewHTTPError(http.StatusUnauthorized, "not signed in")
			}
			if sess.Plane != model.PlaneStaff {
				return echo.NewHTTPError(http.StatusUnauthorized, "not signed in")
			}
			if !IsStaff([]string(sess.Groups), adminGroups()) {
				log.DebugContext(c.Request().Context(), "staff request refused: no admin group",
					slog.String("subject", sess.Subject))
				return echo.NewHTTPError(http.StatusForbidden, "not staff: the groups this session signed in with name no staff group")
			}
			return next(c)
		}
	}
}
