package authz

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/labstack/echo/v4"

	"git.rand0m.me/share/picoalias/backend/internal/model"
	"git.rand0m.me/share/picoalias/backend/internal/oidcauth"
)

func TestIsStaff(t *testing.T) {
	def := []string{"acmealias-admins"}
	for _, tc := range []struct {
		name          string
		groups, admin []string
		want          bool
	}{
		{"a listed group", []string{"acme-admin", "acmealias-admins"}, def, true},
		{"none listed", []string{"acme-admin", "picoidp Admins"}, def, false},
		{"no groups at all", nil, def, false},
		{"an empty list admits nobody", []string{"acmealias-admins"}, nil, false},
		{"a list of blanks admits nobody", []string{"acmealias-admins", ""}, []string{"", "  "}, false},
		{"duplicates in the setting", []string{"ops"}, []string{"ops", "ops"}, true},
		{"duplicates in the claim", []string{"ops", "ops"}, []string{"ops"}, true},
		{"case is significant", []string{"PicoAlias-Admins"}, def, false},
		{"exact, not a substring", []string{"acmealias-admins-old"}, def, false},
		{"blanks around a setting are ignored", []string{"ops"}, []string{" ops "}, true},
		{"any of several", []string{"sre"}, []string{"ops", "sre"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := IsStaff(tc.groups, tc.admin); got != tc.want {
				t.Errorf("IsStaff(%q, %q) = %v, want %v", tc.groups, tc.admin, got, tc.want)
			}
		})
	}
}

// The prefix is stripped by oidcauth.Groups before anything is recorded, so a
// Keycloak full path matches the bare configured name.
func TestIsStaffAfterThePrefixIsStripped(t *testing.T) {
	groups := oidcauth.Groups(map[string]any{"groups": []any{"/acme/acmealias-admins"}}, "groups", "/acme/")
	if !IsStaff(groups, []string{"acmealias-admins"}) {
		t.Fatalf("groups %q after stripping /acme/ should be staff", groups)
	}
}

func TestStaffGuard(t *testing.T) {
	admin := func() []string { return []string{"acmealias-admins"} }
	run := func(sess *model.Session) int {
		g := guard(&fakeAuth{sess: sess})
		e := echo.New()
		e.GET("/x", func(c echo.Context) error { return c.String(http.StatusOK, "ok") }, g.StaffSession(), g.Staff(admin))
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/x", nil))
		return rec.Code
	}
	staff := &model.Session{Subject: "s", Plane: model.PlaneStaff, Groups: model.StringArray{"acmealias-admins"}}
	notStaff := &model.Session{Subject: "s", Plane: model.PlaneStaff, Groups: model.StringArray{"acme-admin"}}
	console := &model.Session{Subject: "s", Plane: model.PlaneConsole, Groups: model.StringArray{"acmealias-admins"}}

	if got := run(staff); got != http.StatusOK {
		t.Errorf("staff session: %d, want 200", got)
	}
	if got := run(notStaff); got != http.StatusForbidden {
		t.Errorf("non-staff staff-plane session: %d, want 403", got)
	}
	// Even if an authenticator wrongly handed over a console row, the guard
	// refuses it: a console session is never staff on this surface.
	if got := run(console); got != http.StatusUnauthorized {
		t.Errorf("console session behind Staff: %d, want 401", got)
	}
}
