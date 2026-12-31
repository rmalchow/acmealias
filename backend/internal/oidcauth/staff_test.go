package oidcauth

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"git.rand0m.me/share/picoalias/backend/internal/model"
	"git.rand0m.me/share/picoalias/backend/internal/store"
)

// Staff sign-in (staff-activity D3): a second OIDC client on the same issuer,
// a session that knows its plane, and no customer arriving.

const stubStaffClientID = "acme-staff"

func staffService(idp *stubIDP) *Service {
	s := idp.service()
	s.cfg.StaffHost = "admin.example.com"
	s.cfg.StaffOIDCClientID = stubStaffClientID
	s.cfg.StaffOIDCClientSecret = "staff-secret"
	s.cfg.StaffOIDCRedirectURL = "https://admin.example.com/api/admin/auth/callback"
	s.cfg.StaffSessionMaxLifetime = 2 * time.Hour
	return s
}

// startStaffFlow is startFlow for StaffLogin.
func startStaffFlow(t *testing.T, s *Service) (*http.Cookie, flowState, *url.URL) {
	t.Helper()
	rec := httptest.NewRecorder()
	if err := s.StaffLogin(rec, httptest.NewRequest(http.MethodGet, "/api/admin/auth/login", nil)); err != nil {
		t.Fatalf("staff login: %v", err)
	}
	var c *http.Cookie
	for _, got := range rec.Result().Cookies() {
		if got.Name == StaffFlowCookieName {
			c = got
		}
	}
	if c == nil {
		t.Fatal("staff login set no staff flow cookie")
	}
	raw, _ := base64.RawURLEncoding.DecodeString(c.Value)
	var fs flowState
	if err := json.Unmarshal(raw, &fs); err != nil {
		t.Fatalf("unmarshal flow cookie: %v", err)
	}
	loc, _ := url.Parse(rec.Header().Get("Location"))
	return c, fs, loc
}

func staffCallbackRequest(c *http.Cookie, state string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/api/admin/auth/callback?code=abc&state="+url.QueryEscape(state), nil)
	if c != nil {
		r.AddCookie(c)
	}
	return r
}

func TestStaffLoginUsesTheStaffClient(t *testing.T) {
	idp := newStubIDP(t)
	_, _, loc := startStaffFlow(t, staffService(idp))
	q := loc.Query()
	if q.Get("client_id") != stubStaffClientID {
		t.Errorf("client_id = %q, want the staff client", q.Get("client_id"))
	}
	if q.Get("redirect_uri") != "https://admin.example.com/api/admin/auth/callback" {
		t.Errorf("redirect_uri = %q, want the staff callback", q.Get("redirect_uri"))
	}
}

// A token minted for the CONSOLE's client is refused at the staff callback:
// the audience is the staff client (D3, public-edition U12). The service has a
// nil database, so reaching session creation would panic.
func TestStaffCallbackRefusesACustomerToken(t *testing.T) {
	idp := newStubIDP(t)
	s := staffService(idp)
	c, fs, _ := startStaffFlow(t, s)
	idp.token = idp.sign(t, map[string]any{"nonce": fs.Nonce, "aud": stubClientID})

	err := s.StaffCallback(httptest.NewRecorder(), staffCallbackRequest(c, fs.State))
	if !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("err = %v, want ErrAuthFailed", err)
	}
}

// And the other way round: a staff token does not sign anybody in to the
// console.
func TestConsoleCallbackRefusesAStaffToken(t *testing.T) {
	idp := newStubIDP(t)
	s := staffService(idp)
	c, fs, _ := startFlow(t, s)
	idp.token = idp.sign(t, map[string]any{"nonce": fs.Nonce, "aud": stubStaffClientID})
	if _, err := s.verifyCallback(callbackRequest(c, fs.State)); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("err = %v, want ErrAuthFailed", err)
	}
}

// A console flow cookie does not complete a staff sign-in.
func TestStaffCallbackNeedsTheStaffFlowCookie(t *testing.T) {
	idp := newStubIDP(t)
	s := staffService(idp)
	c, fs, _ := startFlow(t, s) // console flow
	idp.token = idp.sign(t, map[string]any{"nonce": fs.Nonce, "aud": stubStaffClientID})
	if err := s.StaffCallback(httptest.NewRecorder(), staffCallbackRequest(c, fs.State)); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("err = %v, want ErrAuthFailed", err)
	}
}

func cookieNamed(rec *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range rec.Result().Cookies() {
		if c.Name == name && c.Value != "" {
			return c
		}
	}
	return nil
}

// TestIntegrationStaffSignIn walks a staff sign-in end to end: the session is a
// staff session in its own cookie, it lives the staff lifetime, it creates no
// user and no account, it does not touch a customer's last sign-in, and it is
// refused by the console plane — as a console session is by the staff plane.
func TestIntegrationStaffSignIn(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	idp := newStubIDP(t)
	s := staffService(idp)
	s.db = db

	subject := "staff-" + randomToken()[:12]
	c, fs, _ := startStaffFlow(t, s)
	idp.token = idp.sign(t, map[string]any{
		"nonce": fs.Nonce, "aud": stubStaffClientID, "sub": subject,
		"name": "Staff Person", "groups": []string{"/acme/acmealias-admins"},
	})
	rec := httptest.NewRecorder()
	if err := s.StaffCallback(rec, staffCallbackRequest(c, fs.State)); err != nil {
		t.Fatalf("staff callback: %v", err)
	}
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != "/" {
		t.Fatalf("staff callback = %d %q, want 302 to /", rec.Code, rec.Header().Get("Location"))
	}
	if cookieNamed(rec, SessionCookieName) != nil {
		t.Fatal("a staff sign-in set the console's session cookie")
	}
	sc := cookieNamed(rec, StaffSessionCookieName)
	if sc == nil {
		t.Fatal("staff callback set no staff session cookie")
	}
	assertCookieAttrs(t, sc)

	sess, err := s.Authenticate(ctx, requestWith(rec), model.PlaneStaff)
	if err != nil {
		t.Fatalf("authenticate staff: %v", err)
	}
	if sess.Plane != model.PlaneStaff {
		t.Errorf("plane = %q, want staff", sess.Plane)
	}
	if got := []string(sess.Groups); len(got) != 1 || got[0] != "acmealias-admins" {
		t.Errorf("groups = %v, want the prefix stripped", got)
	}
	if life := sess.ExpiresAt.Sub(sess.CreatedAt); life != 2*time.Hour {
		t.Errorf("staff session lifetime = %s, want the staff setting (2h)", life)
	}

	// No customer arrived.
	var users int64
	db.Model(&model.User{}).Where("subject = ?", subject).Count(&users)
	if users != 0 {
		t.Errorf("a staff sign-in created %d user rows; it must create none", users)
	}

	// The staff cookie value presented as a console cookie is refused.
	forged := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	forged.AddCookie(newCookie(SessionCookieName, sc.Value, time.Hour))
	if _, err := s.Authenticate(ctx, forged, model.PlaneConsole); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("staff session on the console plane: err = %v, want ErrSessionInvalid", err)
	}

	// Signing out of the staff surface ends it.
	out := httptest.NewRequest(http.MethodPost, "/api/admin/auth/logout", nil)
	out.AddCookie(sc)
	next, err := s.StaffLogout(ctx, httptest.NewRecorder(), out)
	if err != nil {
		t.Fatalf("staff logout: %v", err)
	}
	if u, _ := url.Parse(next); u == nil || u.Query().Get("client_id") != stubStaffClientID {
		t.Errorf("staff logout end-session URL %q does not name the staff client", next)
	}
	if _, err := s.Authenticate(ctx, requestWith(rec), model.PlaneStaff); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("after staff logout: err = %v, want ErrSessionInvalid", err)
	}
}

// A console sign-in stamps users.last_signed_in_at; a later staff sign-in by
// the same person leaves it alone (identity-and-roles, staff-activity D7).
func TestIntegrationConsoleSignInStampsLastSignIn(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	idp := newStubIDP(t)
	s := staffService(idp)
	s.db = db

	subject := "person-" + randomToken()[:12]
	c, fs, _ := startFlow(t, s)
	idp.token = idp.sign(t, map[string]any{"nonce": fs.Nonce, "sub": subject, "name": "Person"})
	rec := httptest.NewRecorder()
	if err := s.Callback(rec, callbackRequest(c, fs.State)); err != nil {
		t.Fatalf("callback: %v", err)
	}
	consoleSess, err := s.Authenticate(ctx, requestWith(rec), model.PlaneConsole)
	if err != nil {
		t.Fatalf("authenticate: %v", err)
	}
	if consoleSess.Plane != model.PlaneConsole {
		t.Errorf("plane = %q, want console", consoleSess.Plane)
	}
	// The console session is refused by the staff plane, cookie copied or not.
	forged := httptest.NewRequest(http.MethodGet, "/api/admin/me", nil)
	forged.AddCookie(newCookie(StaffSessionCookieName, consoleSess.ID, time.Hour))
	if _, err := s.Authenticate(ctx, forged, model.PlaneStaff); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("console session on the staff plane: err = %v, want ErrSessionInvalid", err)
	}

	u, err := store.FindOrCreateUser(ctx, db, subject, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if u.LastSignedInAt == nil || time.Since(*u.LastSignedInAt) > time.Minute {
		t.Fatalf("last_signed_in_at = %v, want the time of this sign-in", u.LastSignedInAt)
	}
	stamped := *u.LastSignedInAt

	time.Sleep(10 * time.Millisecond)
	sc, sfs, _ := startStaffFlow(t, s)
	idp.token = idp.sign(t, map[string]any{"nonce": sfs.Nonce, "aud": stubStaffClientID, "sub": subject})
	if err := s.StaffCallback(httptest.NewRecorder(), staffCallbackRequest(sc, sfs.State)); err != nil {
		t.Fatalf("staff callback: %v", err)
	}
	u, _ = store.FindOrCreateUser(ctx, db, subject, "", "")
	if u.LastSignedInAt == nil || !u.LastSignedInAt.Equal(stamped) {
		t.Fatalf("a staff sign-in moved last_signed_in_at from %v to %v", stamped, u.LastSignedInAt)
	}
}

// A provider that gives the staff client its own issuer has the staff client
// discovered at that issuer; a token whose issuer is the console's is refused.
func TestStaffSignInUsesItsOwnIssuer(t *testing.T) {
	consoleIDP := newStubIDP(t)
	staffIDP := newStubIDP(t)
	s := staffService(consoleIDP)
	s.cfg.StaffOIDCIssuer = staffIDP.srv.URL

	c, fs, loc := startStaffFlow(t, s)
	if got := loc.Scheme + "://" + loc.Host; got != staffIDP.srv.URL {
		t.Fatalf("staff login went to %s, want the staff issuer %s", got, staffIDP.srv.URL)
	}

	// Signed by the staff provider and naming it: accepted up to session
	// creation (the nil database stops it there, so only verification runs).
	staffIDP.token = staffIDP.sign(t, map[string]any{"nonce": fs.Nonce, "aud": stubStaffClientID})
	if _, err := s.verifyCallbackFor(staffCallbackRequest(c, fs.State), s.client(model.PlaneStaff)); err != nil {
		t.Fatalf("a token from the staff issuer was refused: %v", err)
	}

	// Naming the console's issuer: refused.
	c, fs, _ = startStaffFlow(t, s)
	staffIDP.token = staffIDP.sign(t, map[string]any{"nonce": fs.Nonce, "aud": stubStaffClientID, "iss": consoleIDP.srv.URL})
	if _, err := s.verifyCallbackFor(staffCallbackRequest(c, fs.State), s.client(model.PlaneStaff)); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("a token naming the console issuer at the staff callback: err = %v, want ErrAuthFailed", err)
	}
}
