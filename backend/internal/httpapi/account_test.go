package httpapi

import (
	"encoding/json"
	"net/http"
	"regexp"
	"testing"

	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/store"
)

// The account contract (picorules/api-account.md, section 1) at GET /api/me,
// beside the unchanged GET /api/v1/me.

// contractKeys is the top-level key set section 1 fixes. A missing key is a
// bug in the shared shell, so the test names every one.
var contractKeys = []string{
	"id", "username", "email", "email_verified", "display_name", "given_name",
	"family_name", "avatar_url", "language", "brand",
}

var brandKeys = []string{"wordmark", "logo_url", "accent", "background_url"}

func TestAccountMeAnswersTheContractShapeForASignedInUser(t *testing.T) {
	v := newAdminEnv(t)
	ctx := t.Context()
	// Written before the session, so the sign-in's own FindOrCreateUser keeps it.
	user, err := store.FindOrCreateUser(ctx, v.db, "alice", "Alice Example", "alice@example.org")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	cl := v.session("alice")

	rec := cl.do(http.MethodGet, "/api/me", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}

	var raw map[string]json.RawMessage
	decode(t, rec, &raw)
	for _, k := range contractKeys {
		if _, ok := raw[k]; !ok {
			t.Errorf("response lacks contract field %q: %s", k, rec.Body.String())
		}
	}
	var brand map[string]json.RawMessage
	if err := json.Unmarshal(raw["brand"], &brand); err != nil {
		t.Fatalf("brand is not an object: %v", err)
	}
	for _, k := range brandKeys {
		if _, ok := brand[k]; !ok {
			t.Errorf("brand lacks contract field %q", k)
		}
	}

	var me struct {
		ID            string  `json:"id"`
		Username      string  `json:"username"`
		Email         string  `json:"email"`
		EmailVerified bool    `json:"email_verified"`
		DisplayName   string  `json:"display_name"`
		GivenName     string  `json:"given_name"`
		FamilyName    string  `json:"family_name"`
		AvatarURL     *string `json:"avatar_url"`
		Language      string  `json:"language"`
		Brand         struct {
			Wordmark      string  `json:"wordmark"`
			LogoURL       *string `json:"logo_url"`
			Accent        string  `json:"accent"`
			BackgroundURL *string `json:"background_url"`
		} `json:"brand"`
	}
	decode(t, rec, &me)

	if me.ID != user.ID.String() {
		t.Errorf("id %q, want the user's id %s", me.ID, user.ID)
	}
	if me.Username != "alice" {
		t.Errorf("username %q, want the subject", me.Username)
	}
	// Sign-in lower-cases the address before it is stored.
	if me.Email != "alice@example.org" {
		t.Errorf("email %q, want the stored address", me.Email)
	}
	if me.EmailVerified {
		t.Error("email_verified true; the identity source never asserts it, so the contract default is false")
	}
	if me.DisplayName != "Alice Example" {
		t.Errorf("display_name %q, want the stored name", me.DisplayName)
	}
	if me.GivenName != "" || me.FamilyName != "" {
		t.Errorf("given_name %q / family_name %q, want empty: acmealias stores neither", me.GivenName, me.FamilyName)
	}
	if me.AvatarURL != nil {
		t.Errorf("avatar_url %v, want null without an avatar", *me.AvatarURL)
	}
	if me.Language != "en" {
		t.Errorf("language %q, want the default en", me.Language)
	}
	if me.Brand.Wordmark != "AcmeAlias" {
		t.Errorf("brand.wordmark %q", me.Brand.Wordmark)
	}
	if !regexp.MustCompile(`^#[0-9a-f]{6}$`).MatchString(me.Brand.Accent) {
		t.Errorf("brand.accent %q is not #rrggbb in lower case", me.Brand.Accent)
	}
	if me.Brand.Accent != "#b5672e" {
		t.Errorf("brand.accent %q, want the shared token #b5672e", me.Brand.Accent)
	}
	if me.Brand.LogoURL != nil || me.Brand.BackgroundURL != nil {
		t.Errorf("logo_url %v / background_url %v, want both null", me.Brand.LogoURL, me.Brand.BackgroundURL)
	}
}

func TestAccountMeWithoutEmailAnswersEmpty(t *testing.T) {
	v := newAdminEnv(t)
	cl := v.session("bob")
	rec := cl.do(http.MethodGet, "/api/me", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var me struct {
		Email string `json:"email"`
	}
	decode(t, rec, &me)
	if me.Email != "" {
		t.Errorf("email %q, want empty when the provider gave none", me.Email)
	}
}

func TestAccountMeIs401WhenSignedOut(t *testing.T) {
	v := newAdminEnv(t)
	cl := &client{t: t, e: v.e}
	rec := cl.do(http.MethodGet, "/api/me", "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status %d, want 401: %s", rec.Code, rec.Body.String())
	}
}

// acmealias lets a user change none of the contract's fields through the API,
// so PATCH /api/me is not offered: 405, naming GET as the method that is.
func TestAccountMePatchIsNotOffered(t *testing.T) {
	v := newAdminEnv(t)
	cl := v.session("carol")
	rec := cl.do(http.MethodPatch, "/api/me", `{"display_name":"Carol"}`)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status %d, want 405: %s", rec.Code, rec.Body.String())
	}
	if allow := rec.Header().Get("Allow"); allow != http.MethodGet {
		t.Errorf("Allow %q, want GET", allow)
	}
}

// GET /api/v1/me keeps its own shape for its own clients: the contract adds a
// path and renames nothing.
func TestV1MeStillAnswersItsOwnShape(t *testing.T) {
	v := newAdminEnv(t)
	cl := v.session("dave", roleAdmin)
	rec := cl.do(http.MethodGet, "/api/v1/me", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var raw map[string]json.RawMessage
	decode(t, rec, &raw)
	for _, k := range []string{"subject", "displayName", "groups", "roles", "permissions"} {
		if _, ok := raw[k]; !ok {
			t.Errorf("/api/v1/me lost its %q field: %s", k, rec.Body.String())
		}
	}
	if _, ok := raw["username"]; ok {
		t.Error("/api/v1/me grew contract fields; it must keep its own shape")
	}
}

// The accent falls back to the built-in blue when an app sets none, and is
// never an empty string.
func TestBrandAccentFallsBackToTheBuiltInBlue(t *testing.T) {
	if got := brandAccent(""); got != "#0b5cad" {
		t.Errorf("brandAccent(\"\") = %q, want the built-in blue #0b5cad", got)
	}
	if got := brandAccent("#b5672e"); got != "#b5672e" {
		t.Errorf("brandAccent(set) = %q, want the app's own accent", got)
	}
}
