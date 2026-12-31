//go:build acceptance

package acceptance

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"git.rand0m.me/share/picoalias/backend/internal/oidcauth"
)

// The staff console's sign-in, through the stack's real picoidp and the
// staff OIDC client (change staff-activity, task 10.4). What only this can
// prove: the blueprint puts admin@example.com in acmealias-admins and admits
// that group — and only that group — to the staff application; the staff
// client's tokens verify against the staff audience; the session lands on
// admin.localhost and nowhere else; and the groups claim arrives in the shape
// PICOALIAS_STAFF_ADMIN_GROUPS is compared against.

const (
	staffURL       = "http://admin.localhost"
	staffPerson    = "admin@example.com"
	nonStaffPerson = "user@example.com"
)

func TestStaffSignInReadsDomains(t *testing.T) {
	jar := newLaxJar()
	client := &http.Client{Jar: jar, Timeout: 30 * time.Second}

	landed, err := walkSignIn(client, staffURL+"/api/admin/auth/login", staffPerson, devPassword)
	if err != nil {
		t.Fatalf("staff sign-in as %s: %v", staffPerson, err)
	}
	if !jar.has("admin.localhost", oidcauth.StaffSessionCookieName) {
		t.Fatalf("no %s cookie for admin.localhost after the staff sign-in (landed on %s)",
			oidcauth.StaffSessionCookieName, landed)
	}
	if jar.has("console.localhost", oidcauth.SessionCookieName) {
		t.Errorf("a staff sign-in left a console session cookie behind")
	}

	get := func(path string) (int, []byte, http.Header) {
		t.Helper()
		resp, err := client.Get(staffURL + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		return resp.StatusCode, raw, resp.Header
	}

	status, raw, _ := get("/api/admin/me")
	if status != http.StatusOK {
		t.Fatalf("GET /api/admin/me: %d %s", status, raw)
	}
	var me struct {
		Staff       bool     `json:"staff"`
		Groups      []string `json:"groups"`
		AdminGroups []string `json:"adminGroups"`
	}
	if err := json.Unmarshal(raw, &me); err != nil {
		t.Fatal(err)
	}
	if !me.Staff {
		t.Fatalf("%s is not staff: groups %v, admin groups %v — is the blueprint's acmealias-admins group applied?",
			staffPerson, me.Groups, me.AdminGroups)
	}

	status, raw, hdr := get("/api/admin/domains?days=30")
	if status != http.StatusOK {
		t.Fatalf("GET /api/admin/domains: %d %s", status, raw)
	}
	var rows []struct {
		Names   []string `json:"names"`
		AddedBy struct {
			Source *string `json:"source"`
		} `json:"addedBy"`
	}
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, r := range rows {
		if strings.Join(r.Names, ",") == demoDomain+","+wildcardDomain {
			found = true
		}
	}
	if !found {
		t.Errorf("the seeded %s and %s are not one row of the staff domains list (total %s): %s",
			demoDomain, wildcardDomain, hdr.Get("X-Total-Count"), raw)
	}

	// The read is in the staff log, under this person.
	status, raw, _ = get("/api/admin/reads?limit=5")
	if status != http.StatusOK || !strings.Contains(string(raw), `"view":"domains"`) {
		t.Errorf("the staff log does not show the domains read: %d %s", status, raw)
	}

	// The staff session is not a console session, and the staff API is not on
	// the console's host.
	console, err := http.NewRequest(http.MethodGet, consoleURL+"/api/admin/domains", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Do(console)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Errorf("GET /api/admin/domains on the console host: %d, want 404", resp.StatusCode)
	}
}

// picoidp refuses user@example.com the staff application: the policy binding
// admits acmealias-admins only. The refusal is picoidp's own page at the
// authorize endpoint — the walk never reaches our callback — so no staff
// session exists afterwards.
func TestStaffApplicationRefusesANonStaffPerson(t *testing.T) {
	jar := newLaxJar()
	client := &http.Client{Jar: jar, Timeout: 30 * time.Second}

	landed, err := walkSignIn(client, staffURL+"/api/admin/auth/login", nonStaffPerson, devPassword)
	if err == nil && landed.Host == "admin.localhost" {
		t.Fatalf("%s was sent back to the staff callback (%s); picoidp must refuse it the staff application", nonStaffPerson, landed)
	}
	if jar.has("admin.localhost", oidcauth.StaffSessionCookieName) {
		t.Fatalf("%s holds a staff session after being refused", nonStaffPerson)
	}
	// Belt and braces: the identity provider did not hand over anything our
	// staff tree accepts.
	resp, err := client.Get(staffURL + "/api/admin/me")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("GET /api/admin/me after the refusal: %d, want 401", resp.StatusCode)
	}
}

// A staff member signing in to the CUSTOMER console is told they are staff and
// where the staff console is; anybody else is told neither.
func TestConsoleIdentityPointsStaffAtTheStaffConsole(t *testing.T) {
	type me struct {
		Staff           bool    `json:"staff"`
		StaffConsoleURL *string `json:"staffConsoleUrl"`
	}
	var m me
	if err := mustSignIn(t, staffPerson, devPassword).getJSON("/api/v1/me", &m); err != nil {
		t.Fatal(err)
	}
	if !m.Staff || m.StaffConsoleURL == nil || *m.StaffConsoleURL != staffURL {
		t.Errorf("%s /api/v1/me = staff %v, staffConsoleUrl %v; want true and %s", staffPerson, m.Staff, m.StaffConsoleURL, staffURL)
	}
	m = me{}
	if err := mustSignIn(t, nonStaffPerson, devPassword).getJSON("/api/v1/me", &m); err != nil {
		t.Fatal(err)
	}
	if m.Staff || m.StaffConsoleURL != nil {
		t.Errorf("%s /api/v1/me = staff %v, staffConsoleUrl %v; want false and null", nonStaffPerson, m.Staff, m.StaffConsoleURL)
	}
}
