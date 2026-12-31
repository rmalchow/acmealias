package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/authz"
	"git.rand0m.me/share/picoalias/backend/internal/inventory"
	"git.rand0m.me/share/picoalias/backend/internal/model"
	"git.rand0m.me/share/picoalias/backend/internal/store"
)

// The staff API (change staff-activity). These run the real router against a
// real database; the only stand-ins are the session lookup (testAuth, which
// applies the plane rule) and the staff sign-in routes.

const staffHost = "admin.test"

type testStaffAuth struct{}

func (testStaffAuth) StaffLogin(w http.ResponseWriter, r *http.Request) error {
	http.Redirect(w, r, "https://idp.example/authorize?client_id=staff", http.StatusFound)
	return nil
}
func (testStaffAuth) StaffCallback(http.ResponseWriter, *http.Request) error { return nil }
func (testStaffAuth) StaffLogout(context.Context, http.ResponseWriter, *http.Request) (string, error) {
	return "", nil
}

// newStaffEnv is newAdminEnv with a staff surface configured on admin.test.
func newStaffEnv(t *testing.T) *adminEnv {
	t.Helper()
	v := newAdminEnv(t)
	v.opts.Config.StaffHost = staffHost
	v.opts.Config.StaffOIDCRedirectURL = "https://" + staffHost + "/api/admin/auth/callback"
	v.opts.Config.StaffAdminGroups = []string{"acmealias-admins"}
	v.opts.Staff = testStaffAuth{}
	v.reregister(t)
	return v
}

// staffSession inserts a staff-plane session with the given groups and returns
// a client on the staff host.
func (v *adminEnv) staffSession(subject string, groups ...string) *client {
	v.t.Helper()
	now := time.Now().UTC()
	s := &model.Session{
		ID: subject + "-staff-" + hexish(), Subject: subject, DisplayName: "Staff " + subject,
		Groups: model.StringArray(groups), CreatedAt: now, LastSeenAt: now, ExpiresAt: now.Add(2 * time.Hour),
		Plane: model.PlaneStaff,
	}
	if err := store.CreateSession(v.t.Context(), v.db, s); err != nil {
		v.t.Fatalf("create staff session: %v", err)
	}
	return &client{t: v.t, e: v.e, sessionID: s.ID, host: staffHost}
}

func staffReadCount(t *testing.T, db *gorm.DB) int64 {
	t.Helper()
	var n int64
	if err := db.Model(&model.StaffRead{}).Count(&n).Error; err != nil {
		t.Fatal(err)
	}
	return n
}

// staffDataPaths is one concrete request per data route, for the tests that
// walk all of them.
func staffDataPaths(v *adminEnv, userID model.ID) []string {
	acc := v.sc.AccountID().String()
	alias := v.fixtureAlias(v.t).String()
	return []string{
		"/api/admin/domains",
		"/api/admin/domains/" + alias,
		"/api/admin/domains/" + alias + "/publications",
		"/api/admin/accounts",
		"/api/admin/accounts/" + acc,
		"/api/admin/accounts/" + acc + "/members",
		"/api/admin/users",
		"/api/admin/users/" + userID.String(),
		"/api/admin/users/" + userID.String() + "/accounts",
		"/api/admin/changes",
		"/api/admin/reads",
	}
}

// TestStaffRouteTable is task 4.4: every /api/admin route but sign-out is a
// GET, and every data route is behind Staff() — a non-staff staff session is
// refused on each, and a staff session is not.
func TestStaffRouteTable(t *testing.T) {
	v := newStaffEnv(t)
	owner := v.fixtureOwner(t)

	dataRoutes := map[string]bool{}
	for _, r := range v.e.Routes() {
		if !strings.HasPrefix(r.Path, "/api/admin") || !isHTTPMethod(r.Method) {
			continue
		}
		if r.Path == "/api/admin" || strings.HasSuffix(r.Path, "*") {
			continue // the JSON 404 catch-alls
		}
		if r.Method != http.MethodGet && !(r.Method == http.MethodPost && r.Path == "/api/admin/auth/logout") {
			t.Errorf("%s %s: the staff tree is read-only; only POST /api/admin/auth/logout may be other than GET", r.Method, r.Path)
		}
		if r.Method == http.MethodGet && r.Path != "/api/admin/me" && !strings.HasPrefix(r.Path, "/api/admin/auth/") {
			dataRoutes[r.Path] = true
		}
	}
	if len(dataRoutes) != 11 {
		t.Errorf("found %d staff data routes, want 11: %v", len(dataRoutes), dataRoutes)
	}

	refused := v.staffSession("outsider", "acme-admin")
	staff := v.staffSession("insider", "acmealias-admins")
	covered := map[string]bool{}
	for _, p := range staffDataPaths(v, owner) {
		covered[routeOf(t, v, p)] = true
		if rec := refused.do(http.MethodGet, p, ""); rec.Code != http.StatusForbidden {
			t.Errorf("GET %s as a non-staff staff session: %d, want 403", p, rec.Code)
		}
		if rec := staff.do(http.MethodGet, p, ""); rec.Code != http.StatusOK {
			t.Errorf("GET %s as staff: %d %s, want 200", p, rec.Code, rec.Body.String())
		}
	}
	for r := range dataRoutes {
		if !covered[r] {
			t.Errorf("staff data route %s has no row in staffDataPaths", r)
		}
	}
}

// routeOf resolves a concrete path to its registered pattern.
func routeOf(t *testing.T, v *adminEnv, path string) string {
	t.Helper()
	acc := v.sc.AccountID().String()
	p := strings.Replace(path, acc, ":id", 1)
	parts := strings.Split(p, "/")
	for i, s := range parts {
		if _, err := model.ParseID(s); err == nil {
			parts[i] = ":id"
		}
	}
	return strings.Join(parts, "/")
}

// fixtureAlias is a challenge name in the fixture account: the first one there
// is, or a new one created the way adminctl does it.
func (v *adminEnv) fixtureAlias(t *testing.T) model.ID {
	t.Helper()
	var ids []model.ID
	if err := store.CrossAccount(t.Context(), v.db, func(tx *gorm.DB) error {
		return tx.Raw("SELECT alias_id FROM domains WHERE account_id = ? ORDER BY created_at LIMIT 1", v.sc.AccountID()).Scan(&ids).Error
	}); err != nil {
		t.Fatal(err)
	}
	if len(ids) > 0 {
		return ids[0]
	}
	d, err := inventory.CreateDomain(t.Context(), v.db, v.sc, authz.CLISubject(v.sc.AccountID()), v.projID, "fixture.example.net", false, false)
	if err != nil {
		t.Fatal(err)
	}
	return d.Alias.ID
}

func (v *adminEnv) fixtureOwner(t *testing.T) model.ID {
	t.Helper()
	acc, err := store.GetAccount(t.Context(), v.db, v.sc)
	if err != nil {
		t.Fatal(err)
	}
	return acc.OwnerUserID
}

func TestStaffAPIAnswersOnlyOnTheStaffHost(t *testing.T) {
	v := newStaffEnv(t)
	staff := v.staffSession("insider", "acmealias-admins")

	for _, p := range []string{"/api/admin/domains", "/api/admin/me", "/api/admin/auth/login", "/api/admin/nothing"} {
		wrong := *staff
		wrong.host = "console.test"
		if rec := wrong.do(http.MethodGet, p, ""); rec.Code != http.StatusNotFound {
			t.Errorf("GET %s on the console host: %d, want 404", p, rec.Code)
		}
	}
	// On the staff host, an unknown path is still a JSON 404, not the SPA.
	rec := staff.do(http.MethodGet, "/api/admin/nothing", "")
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Header().Get("Content-Type"), "json") {
		t.Errorf("unknown staff path: %d %q, want a JSON 404", rec.Code, rec.Header().Get("Content-Type"))
	}
	if rec := staff.do(http.MethodGet, "/api/admin/auth/login", ""); rec.Code != http.StatusFound {
		t.Errorf("staff login on the staff host: %d, want 302", rec.Code)
	}

	// No staff host configured: 404 everywhere, whatever the Host says.
	v.opts.Config.StaffHost = ""
	v.reregister(t)
	staff = v.staffSession("insider2", "acmealias-admins")
	for _, p := range []string{"/api/admin/domains", "/api/admin/me", "/api/admin/auth/login"} {
		if rec := staff.do(http.MethodGet, p, ""); rec.Code != http.StatusNotFound {
			t.Errorf("GET %s with no staff host: %d, want 404", p, rec.Code)
		}
	}
}

func TestStaffAndConsoleSessionsDoNotStandInForEachOther(t *testing.T) {
	v := newStaffEnv(t)

	console := v.session("person", roleAdmin)
	console.host = staffHost
	for _, p := range []string{"/api/admin/me", "/api/admin/domains"} {
		if rec := console.do(http.MethodGet, p, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("console session at %s: %d, want 401", p, rec.Code)
		}
	}

	staff := v.staffSession("insider", "acmealias-admins")
	staff.host = ""
	if rec := staff.do(http.MethodGet, "/api/v1/me", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("staff session at /api/v1/me: %d, want 401", rec.Code)
	}
}

func TestStaffMe(t *testing.T) {
	v := newStaffEnv(t)

	out := v.staffSession("outsider", "acme-admin", "picoidp Admins")
	rec := out.do(http.MethodGet, "/api/admin/me", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("/api/admin/me as non-staff: %d %s", rec.Code, rec.Body.String())
	}
	var me staffMeView
	decode(t, rec, &me)
	if me.Staff || strings.Join(me.Groups, ",") != "acme-admin,picoidp Admins" ||
		strings.Join(me.AdminGroups, ",") != "acmealias-admins" || me.DisplayName == "" {
		t.Errorf("/api/admin/me = %+v, want staff false with its groups and the admin groups", me)
	}
	if rec := out.do(http.MethodGet, "/api/admin/domains", ""); rec.Code != http.StatusForbidden {
		t.Errorf("non-staff at /api/admin/domains: %d, want 403", rec.Code)
	}

	in := v.staffSession("insider", "acmealias-admins")
	decode(t, in.do(http.MethodGet, "/api/admin/me", ""), &me)
	if !me.Staff {
		t.Errorf("/api/admin/me for a staff member says staff false")
	}
	if n := staffReadCount(t, v.db); n != 0 {
		t.Errorf("/api/admin/me wrote %d staff_reads rows; it must write none", n)
	}
}

func TestConsoleMeSaysWhetherTheCallerIsStaff(t *testing.T) {
	v := newStaffEnv(t)
	type me struct {
		Staff           bool    `json:"staff"`
		StaffConsoleURL *string `json:"staffConsoleUrl"`
	}
	read := func(cl *client) me {
		var m me
		rec := cl.do(http.MethodGet, "/api/v1/me", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("/api/v1/me: %d %s", rec.Code, rec.Body.String())
		}
		decode(t, rec, &m)
		return m
	}

	staffSess := func(subject string) *client {
		now := time.Now().UTC()
		s := &model.Session{ID: subject + "-" + hexish(), Subject: subject, DisplayName: subject,
			Groups: model.StringArray{"acme-admin", "acmealias-admins"}, CreatedAt: now, LastSeenAt: now,
			ExpiresAt: now.Add(time.Hour)}
		if err := store.CreateSession(t.Context(), v.db, s); err != nil {
			t.Fatal(err)
		}
		return &client{t: t, e: v.e, sessionID: s.ID}
	}
	staff := read(staffSess("op"))
	if !staff.Staff || staff.StaffConsoleURL == nil || *staff.StaffConsoleURL != "https://"+staffHost {
		t.Errorf("staff /api/v1/me = %+v, want staff true and https://%s", staff, staffHost)
	}
	plain := read(v.session("plain", roleAdmin))
	if plain.Staff || plain.StaffConsoleURL != nil {
		t.Errorf("non-staff /api/v1/me = %+v, want staff false and no address", plain)
	}

	v.opts.Config.StaffHost = ""
	v.reregister(t)
	noHost := read(staffSess("op2"))
	if !noHost.Staff || noHost.StaffConsoleURL != nil {
		t.Errorf("staff /api/v1/me with no staff host = %+v, want staff true and no address", noHost)
	}
}

// --- recording -----------------------------------------------------------------

func TestEveryStaffReadIsRecordedOnce(t *testing.T) {
	v := newStaffEnv(t)
	owner := v.fixtureOwner(t)
	staff := v.staffSession("insider", "acmealias-admins")

	rec := staff.do(http.MethodGet, "/api/admin/domains?days=7&sort=name&dir=asc&limit=10&offset=0&q=demo", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("domains: %d %s", rec.Code, rec.Body.String())
	}
	var rows []model.StaffRead
	v.db.Order("occurred_at").Find(&rows)
	if len(rows) != 1 {
		t.Fatalf("%d staff_reads rows after one read, want 1", len(rows))
	}
	r := rows[0]
	var params map[string]string
	_ = json.Unmarshal(r.Params, &params)
	if r.ActorSubject != "insider" || r.ActorName != "Staff insider" || r.View != "domains" ||
		params["days"] != "7" || params["sort"] != "name" || params["q"] != "demo" || params["limit"] != "10" ||
		strings.Join(r.ActorGroups, ",") != "acmealias-admins" || r.TargetAccountID != nil {
		t.Errorf("recorded %+v params %v", r, params)
	}

	acc := v.sc.AccountID()
	staff.do(http.MethodGet, "/api/admin/accounts/"+acc.String()+"/members", "")
	staff.do(http.MethodGet, "/api/admin/users/"+owner.String(), "")
	rows = nil
	v.db.Order("occurred_at").Find(&rows)
	if len(rows) != 3 {
		t.Fatalf("%d rows after three reads, want 3", len(rows))
	}
	if rows[1].View != "account-members" || rows[1].TargetAccountID == nil || *rows[1].TargetAccountID != acc || rows[1].ResultCount != 1 {
		t.Errorf("members read recorded as %+v", rows[1])
	}
	if rows[2].View != "user" || rows[2].TargetUserID == nil || *rows[2].TargetUserID != owner {
		t.Errorf("user read recorded as %+v", rows[2])
	}

	// A refused read records nothing and serves nothing.
	if rec := staff.do(http.MethodGet, "/api/admin/accounts/"+model.NewID().String(), ""); rec.Code != http.StatusNotFound {
		t.Errorf("unknown account: %d, want 404", rec.Code)
	}
	if rec := staff.do(http.MethodGet, "/api/admin/domains?days=14", ""); rec.Code != http.StatusBadRequest {
		t.Errorf("days=14: %d, want 400", rec.Code)
	}
	if n := staffReadCount(t, v.db); n != 3 {
		t.Errorf("%d rows after two refused reads, want still 3", n)
	}

	// The staff log shows it to every staff member.
	other := v.staffSession("colleague", "acmealias-admins")
	var log []staffReadView
	rec = other.do(http.MethodGet, "/api/admin/reads?actor=insider", "")
	decode(t, rec, &log)
	if len(log) != 3 || log[0].View != "user" || log[1].TargetAccount == nil || log[1].TargetAccount.Name == nil {
		t.Errorf("staff log for insider = %+v", log)
	}
	if rec.Header().Get(totalCountHeader) != "3" {
		t.Errorf("staff log total = %q, want 3", rec.Header().Get(totalCountHeader))
	}
}

// If the staff_reads row cannot be written, the read is not served (D8).
func TestAnUnrecordableStaffReadIsNotServed(t *testing.T) {
	v := newStaffEnv(t)
	staff := v.staffSession("insider", "acmealias-admins")
	for _, stmt := range []string{
		`create function refuse_staff_read() returns trigger language plpgsql as $$
		 begin raise exception 'staff log unavailable'; end $$`,
		`create trigger refuse_staff_read before insert on staff_reads
		 for each row execute function refuse_staff_read()`,
	} {
		if err := v.db.Exec(stmt).Error; err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	for _, p := range staffDataPaths(v, v.fixtureOwner(t)) {
		rec := staff.do(http.MethodGet, p, "")
		if rec.Code != http.StatusInternalServerError {
			t.Errorf("GET %s with the staff log failing: %d, want 500", p, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "Acme Fixture") || rec.Header().Get(totalCountHeader) != "" {
			t.Errorf("GET %s served data it could not record: %s", p, rec.Body.String())
		}
	}
}

// No account sees a staff read: not in its audit trail, and no /api/v1 code
// reads staff_reads at all.
func TestStaffReadsAreInvisibleToAccounts(t *testing.T) {
	v := newStaffEnv(t)
	member := v.session("member", roleAdmin)
	acc := v.sc.AccountID().String()

	audit := func() int {
		rec := member.do(http.MethodGet, "/api/v1/accounts/"+acc+"/audit?limit=200", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("audit: %d %s", rec.Code, rec.Body.String())
		}
		n, _ := strconv.Atoi(rec.Header().Get(totalCountHeader))
		return n
	}
	before := audit()
	staff := v.staffSession("insider", "acmealias-admins")
	staff.do(http.MethodGet, "/api/admin/accounts/"+acc, "")
	staff.do(http.MethodGet, "/api/admin/accounts/"+acc+"/members", "")
	if after := audit(); after != before {
		t.Errorf("the account's audit trail grew from %d to %d after staff looked at it", before, after)
	}

	// Source check: staff_reads is read by staff.go and by nothing else here.
	files, _ := filepath.Glob("*.go")
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") || f == "staff.go" {
			continue
		}
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(src), "StaffRead") || strings.Contains(string(src), "staff_reads") {
			t.Errorf("%s touches the staff log; only the staff tree (staff.go) may", f)
		}
	}
}

// --- what the lists say ------------------------------------------------------

// seedDomain creates a domain through the console route as cl, so the
// domain.create audit entry is the console's.
func (v *adminEnv) seedDomain(t *testing.T, cl *client, accountID, projectID model.ID, name string, wildcard bool) domainCreated {
	t.Helper()
	body := `{"name":"` + name + `","includeWildcard":` + strconv.FormatBool(wildcard) + `}`
	rec := cl.do(http.MethodPost, "/api/v1/accounts/"+accountID.String()+"/projects/"+projectID.String()+"/domains", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create domain %s: %d %s", name, rec.Code, rec.Body.String())
	}
	var out domainCreated
	decode(t, rec, &out)
	return out
}

func (v *adminEnv) seedPublication(t *testing.T, aliasID, projectID model.ID, at time.Time, queries int64, withdrawn bool, clientIP string) {
	t.Helper()
	in := &model.ChallengeInteraction{
		ProjectID: &projectID, AliasID: &aliasID, AliasLabel: "x", ChallengeFQDN: "_acme-challenge.x.example.com",
		DomainNames: model.StringArray{"x.example.com"}, FQDNForm: "alias",
		ValueDigest: store.ValueDigest(at.String()), PublishedAt: at, QueryCount: queries,
	}
	if withdrawn {
		w := at.Add(time.Minute)
		in.WithdrawnAt = &w
	}
	if clientIP != "" {
		in.ClientIP = &clientIP
	}
	if err := v.db.Create(in).Error; err != nil {
		t.Fatalf("seed publication: %v", err)
	}
}

// TestStaffDomainsAcrossAccounts is task 10.1.
func TestStaffDomainsAcrossAccounts(t *testing.T) {
	v := newStaffEnv(t)
	ctx := t.Context()
	admin := v.session("ada", roleAdmin)

	// Account one: demo.example.com and its wildcard on one alias, added in the
	// console by ada.
	demo := v.seedDomain(t, admin, v.sc.AccountID(), v.projID, "demo.example.com", true)

	// Account two: a team account of somebody else, with a domain created the
	// way adminctl does it — inventory directly, and a cli audit entry.
	bob, err := store.FindOrCreateUser(ctx, v.db, "bob", "Bob Builder", "bob@example.com")
	if err != nil {
		t.Fatal(err)
	}
	acc2, err := store.CreateAccountWithOwner(ctx, v.db, "bobs-team", "Bobs Team", bob.ID)
	if err != nil {
		t.Fatal(err)
	}
	sc2, _ := store.ScopeForSelection(ctx, v.db, acc2.ID)
	p2, err := inventory.CreateProject(ctx, v.db, sc2, authz.CLISubject(acc2.ID), "shop", "Shop")
	if err != nil {
		t.Fatal(err)
	}
	shop, err := inventory.CreateDomain(ctx, v.db, sc2, authz.CLISubject(acc2.ID), p2.ID, "shop.example.org", false, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.AppendAuditEntry(ctx, v.db, &model.AuditEntry{
		OccurredAt: time.Now(), AccountID: &acc2.ID, ActorSource: "cli", Action: "domain.create", ObjectType: "domain",
		ObjectID: &shop.Domain.ID, ObjectLabel: "shop.example.org", ProjectID: &p2.ID,
	}); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	// demo: two in the last 30 days (one unqueried), and one 40 days ago.
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-time.Hour), 4, true, "")
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-48*time.Hour), 0, true, "")
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-40*24*time.Hour), 9, true, "")
	// shop: used only 40 days ago.
	v.seedPublication(t, shop.Alias.ID, p2.ID, now.Add(-40*24*time.Hour), 3, true, "")

	staff := v.staffSession("insider", "acmealias-admins")
	rec := staff.do(http.MethodGet, "/api/admin/domains?days=30", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("domains: %d %s", rec.Code, rec.Body.String())
	}
	var rows []staffDomainView
	decode(t, rec, &rows)
	if len(rows) != 2 || rec.Header().Get(totalCountHeader) != "2" {
		t.Fatalf("domains = %d rows (total %s), want 2: %s", len(rows), rec.Header().Get(totalCountHeader), rec.Body.String())
	}
	// Sorted by use: demo first.
	d, s := rows[0], rows[1]
	if strings.Join(d.Names, ",") != "demo.example.com,*.demo.example.com" {
		t.Errorf("demo names = %v, want the bare name then its wildcard on one row", d.Names)
	}
	if d.Account.ID != v.sc.AccountID() || d.Account.Name != "Acme Fixture" || d.Project.Slug != "acme" ||
		d.Owner.DisplayName != "Fixture Owner" {
		t.Errorf("demo where = %+v %+v %+v", d.Account, d.Project, d.Owner)
	}
	if d.AddedBy.Source == nil || *d.AddedBy.Source != "console" || d.AddedBy.DisplayName == nil || *d.AddedBy.DisplayName != "ADA" || d.AddedBy.UserID == nil {
		t.Errorf("demo added by = %+v, want ada in the console", d.AddedBy)
	}
	if d.Use.Days != 30 || d.Use.Challenges != 2 || d.Use.Unqueried != 1 || d.Use.Queries != 4 || d.Use.LastPublishedAt == nil {
		t.Errorf("demo use = %+v, want 2 challenges, 1 unqueried, 4 queries", d.Use)
	}
	if d.State != "waiting" {
		t.Errorf("demo state = %q, want waiting (never seen)", d.State)
	}
	if s.Account.ID != acc2.ID || s.Account.Kind != "team" || s.Owner.Email == nil || *s.Owner.Email != "bob@example.com" {
		t.Errorf("shop where = %+v %+v", s.Account, s.Owner)
	}
	if s.AddedBy.Source == nil || *s.AddedBy.Source != "cli" || s.AddedBy.DisplayName != nil {
		t.Errorf("shop added by = %+v, want the command line", s.AddedBy)
	}
	if s.Use.Challenges != 0 || s.Use.LastPublishedAt == nil || time.Since(*s.Use.LastPublishedAt) < 39*24*time.Hour {
		t.Errorf("shop use = %+v, want 0 in the period and the latest use 40 days ago", s.Use)
	}

	// 90 days counts the old ones too.
	decode(t, staff.do(http.MethodGet, "/api/admin/domains?days=90&sort=name", ""), &rows)
	if rows[0].Names[0] != "demo.example.com" || rows[0].Use.Challenges != 3 || rows[1].Use.Challenges != 1 {
		t.Errorf("90-day use = %+v / %+v", rows[0].Use, rows[1].Use)
	}

	// Filters: account, addedBy, q, state.
	decode(t, staff.do(http.MethodGet, "/api/admin/domains?account="+acc2.ID.String(), ""), &rows)
	if len(rows) != 1 || rows[0].Account.ID != acc2.ID {
		t.Errorf("account filter = %+v", rows)
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/domains?addedBy="+d.AddedBy.UserID.String(), ""), &rows)
	if len(rows) != 1 || rows[0].ID != demo.AliasID {
		t.Errorf("addedBy filter = %+v", rows)
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/domains?q=SHOP+bob", ""), &rows)
	if len(rows) != 1 || rows[0].ID != shop.Alias.ID {
		t.Errorf("q=SHOP bob = %+v, want only shop (ANDed, case-insensitive)", rows)
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/domains?q=shop+demo", ""), &rows)
	if len(rows) != 0 {
		t.Errorf("q=shop demo = %d rows, want none: more words never return more", len(rows))
	}
	if rec := staff.do(http.MethodGet, "/api/admin/domains?state=broken", ""); rec.Code != http.StatusBadRequest {
		t.Errorf("state=broken: %d, want 400", rec.Code)
	}

	// The accounts and people lists agree.
	var accounts []staffAccountView
	decode(t, staff.do(http.MethodGet, "/api/admin/accounts?sort=name", ""), &accounts)
	byName := map[string]staffAccountView{}
	for _, a := range accounts {
		byName[a.Name] = a
	}
	// One unit everywhere: demo.example.com and its wildcard are one row of the
	// domains list, so one domain of the account and one added by ada.
	if a := byName["Acme Fixture"]; a.Domains != 1 || a.Projects != 1 || a.Use.Challenges != 2 {
		t.Errorf("Acme Fixture = %+v", a)
	}
	if a := byName["Bobs Team"]; a.Domains != 1 || a.Kind != "team" || a.Owner.DisplayName != "Bob Builder" {
		t.Errorf("Bobs Team = %+v", a)
	}

	var people []staffUserView
	decode(t, staff.do(http.MethodGet, "/api/admin/users?q=ada", ""), &people)
	if len(people) != 1 || people[0].DomainsAdded != 1 || people[0].LastChangeAt == nil || people[0].Accounts != 1 {
		t.Errorf("ada = %+v, want 1 domain (one challenge name) added, a last change, one account", people)
	}

	// The changes view spans accounts and carries no payload.
	var changes []staffChangeView
	decode(t, staff.do(http.MethodGet, "/api/admin/changes?user="+d.AddedBy.UserID.String(), ""), &changes)
	creates := 0
	for _, c := range changes {
		if c.Action == "domain.create" && c.Account != nil && c.Account.ID == v.sc.AccountID() {
			creates++
		}
	}
	if len(changes) > 0 && (changes[0].Actor.UserID == nil || *changes[0].Actor.UserID != *d.AddedBy.UserID) {
		t.Errorf("a console actor's changes carry their user id: %+v", changes[0].Actor)
	}
	if creates != 2 {
		t.Errorf("ada's changes hold %d domain.create entries in her account, want 2: %+v", creates, changes)
	}
	var bobsChanges []staffChangeView
	decode(t, staff.do(http.MethodGet, "/api/admin/changes?account="+acc2.ID.String(), ""), &bobsChanges)
	if len(bobsChanges) != 1 || bobsChanges[0].Actor.Source != "cli" {
		t.Errorf("Bobs Team changes = %+v", bobsChanges)
	}
}

// TestStaffResponsesCarryNoExcludedField is task 10.2 (design D9).
func TestStaffResponsesCarryNoExcludedField(t *testing.T) {
	v := newStaffEnv(t)
	ctx := t.Context()
	admin := v.session("ada", roleAdmin)
	proj := "/api/v1/accounts/" + v.sc.AccountID().String() + "/projects/" + v.projID.String()

	dom := v.seedDomain(t, admin, v.sc.AccountID(), v.projID, "demo.example.com", false)

	rec := admin.do(http.MethodPost, proj+"/keys", `{"note":"NOTE-MARKER-traefik"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create key: %d %s", rec.Code, rec.Body.String())
	}
	var key keyCreated
	decode(t, rec, &key)

	challengeValue := "TXT-VALUE-MARKER-abcdef"
	if err := v.db.Create(&model.Challenge{AliasID: dom.AliasID, Value: challengeValue,
		PublishedBy: &key.Key.Identifier, CreatedAt: time.Now(), ExpiresAt: time.Now().Add(time.Hour)}).Error; err != nil {
		t.Fatal(err)
	}
	v.seedPublication(t, dom.AliasID, v.projID, time.Now().Add(-time.Minute), 2, true, "198.51.100.77")
	// The publication's value digest and challenge name are not the value, but
	// the drill-down's publications must not carry them either.
	var digest string
	if err := v.db.Raw("SELECT value_digest FROM challenge_interactions WHERE alias_id = ?", dom.AliasID).Scan(&digest).Error; err != nil || digest == "" {
		t.Fatalf("digest: %q %v", digest, err)
	}
	clientIP := "192.0.2.99"
	if err := store.AppendAuditEntry(ctx, v.db, &model.AuditEntry{
		OccurredAt: time.Now(), AccountID: ptrID(v.sc.AccountID()), ActorSource: "console", ActorSubject: ptrStr("ada"), ActorName: ptrStr("ADA"),
		ClientIP: &clientIP, Action: "project.update", ObjectType: "project", ObjectID: &v.projID, ObjectLabel: "acme",
		Before: json.RawMessage(`{"name":"BEFORE-STATE-MARKER"}`), After: json.RawMessage(`{"name":"AFTER-STATE-MARKER"}`),
	}); err != nil {
		t.Fatal(err)
	}

	staff := v.staffSession("insider", "acmealias-admins")
	// One read first, so the staff log has a row to serialize too.
	staff.do(http.MethodGet, "/api/admin/domains", "")

	forbidden := []string{
		challengeValue, key.Secret, key.Key.Identifier, key.Key.DisplayPrefix, "NOTE-MARKER",
		"203.0.113.10", "2001:db8:1::10", // the fixture's node
		"198.51.100.77", clientIP,
		"BEFORE-STATE-MARKER", "AFTER-STATE-MARKER",
		staff.sessionID, admin.sessionID,
		digest, "_acme-challenge", `"keyId"`, `"valueDigest"`,
		`"before"`, `"after"`, `"clientIp"`, `"client_ip"`, `"value"`, `"secret"`,
	}
	owner := v.fixtureOwner(t)
	for _, p := range staffDataPaths(v, owner) {
		rec := staff.do(http.MethodGet, p, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s: %d %s", p, rec.Code, rec.Body.String())
		}
		body := rec.Body.String()
		for _, f := range forbidden {
			if f != "" && strings.Contains(body, f) {
				t.Errorf("GET %s returned %q, which a staff response must never carry:\n%s", p, f, body)
			}
		}
	}
}

func ptrStr(s string) *string { return &s }

// TestStaffListPaging is task 10.3.
func TestStaffListPaging(t *testing.T) {
	v := newStaffEnv(t)
	ctx := t.Context()
	// Seven more accounts, all with zero use, so the default sort ties on every
	// row and only the tie-breaker decides the pages.
	for i := 0; i < 7; i++ {
		u, err := store.FindOrCreateUser(ctx, v.db, "pager-"+strconv.Itoa(i), "Pager "+strconv.Itoa(i), "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.EnsurePersonalAccount(ctx, v.db, u); err != nil {
			t.Fatal(err)
		}
	}
	staff := v.staffSession("insider", "acmealias-admins")

	seen := map[model.ID]int{}
	var total string
	for off := 0; off < 12; off += 3 {
		rec := staff.do(http.MethodGet, "/api/admin/accounts?limit=3&offset="+strconv.Itoa(off), "")
		if rec.Code != http.StatusOK {
			t.Fatalf("page at %d: %d %s", off, rec.Code, rec.Body.String())
		}
		total = rec.Header().Get(totalCountHeader)
		var page []staffAccountView
		decode(t, rec, &page)
		for _, a := range page {
			seen[a.ID]++
		}
	}
	if total != "8" || len(seen) != 8 {
		t.Errorf("total %s, %d distinct accounts across pages, want 8 and 8", total, len(seen))
	}
	for id, n := range seen {
		if n != 1 {
			t.Errorf("account %s appeared on %d pages, want exactly one", id, n)
		}
	}

	if rec := staff.do(http.MethodGet, "/api/admin/accounts?limit=201", ""); rec.Code != http.StatusBadRequest {
		t.Errorf("limit=201: %d, want 400", rec.Code)
	}
	if rec := staff.do(http.MethodGet, "/api/admin/users?sort=password", ""); rec.Code != http.StatusBadRequest {
		t.Errorf("unknown sort: %d, want 400", rec.Code)
	}

	var people []staffUserView
	rec := staff.do(http.MethodGet, "/api/admin/users?q=PAGER+3", "")
	decode(t, rec, &people)
	if len(people) != 1 || people[0].DisplayName != "Pager 3" || rec.Header().Get(totalCountHeader) != "1" {
		t.Errorf("q=PAGER 3 = %+v", people)
	}
}

// TestStaffDomainStatesSeriesAndDrillDown covers what the domains list says
// beyond its rows: the state counts header, the per-day series and the period
// before, the unqueried filter, and one domain's drill-down — its row, its
// publications and its changes.
func TestStaffDomainStatesSeriesAndDrillDown(t *testing.T) {
	v := newStaffEnv(t)
	admin := v.session("ada", roleAdmin)
	demo := v.seedDomain(t, admin, v.sc.AccountID(), v.projID, "demo.example.com", true)
	other := v.seedDomain(t, admin, v.sc.AccountID(), v.projID, "other.example.com", false)

	now := time.Now()
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-time.Hour), 4, true, "") // today, queried
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-time.Hour-time.Minute), 3, true, "")
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-50*time.Hour), 0, true, "")    // 2 days ago, unqueried
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-9*24*time.Hour), 1, true, "")  // the period before (7d)
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-20*24*time.Hour), 1, true, "") // outside both
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-time.Minute), 0, false, "")    // still open

	staff := v.staffSession("insider", "acmealias-admins")
	rec := staff.do(http.MethodGet, "/api/admin/domains?days=7", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("domains: %d %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get(staffStatesHeader); got != "active=0,waiting=2,not-resolving=0,unqueried=1" {
		t.Errorf("state counts = %q", got)
	}
	var rows []staffDomainView
	decode(t, rec, &rows)
	if len(rows) != 2 || rows[0].ID != demo.AliasID {
		t.Fatalf("rows = %+v", rows)
	}
	d := rows[0]
	if len(d.Use.Daily) != 7 {
		t.Fatalf("daily = %v, want 7 days", d.Use.Daily)
	}
	var sum int64
	for _, n := range d.Use.Daily {
		sum += n
	}
	if sum != d.Use.Challenges || d.Use.Challenges != 4 || d.Use.Daily[6] != 3 || d.Use.Daily[4] != 1 || d.Use.Previous != 1 {
		t.Errorf("use = %+v, want 4 challenges as [.. 1 at day -2 .. 3 today], previous 1", d.Use)
	}
	if o := rows[1]; o.Use.Challenges != 0 || len(o.Use.Daily) != 7 || o.Use.Previous != 0 {
		t.Errorf("other use = %+v, want seven zero days", o.Use)
	}

	// The state counts ignore the state filter itself, and unqueried filters.
	rec = staff.do(http.MethodGet, "/api/admin/domains?days=7&state=unqueried", "")
	decode(t, rec, &rows)
	if len(rows) != 1 || rows[0].ID != demo.AliasID || rec.Header().Get(staffStatesHeader) != "active=0,waiting=2,not-resolving=0,unqueried=1" {
		t.Errorf("state=unqueried = %+v, counts %q", rows, rec.Header().Get(staffStatesHeader))
	}

	// One domain: its row with a 30-day series, recorded once with its account.
	before := staffReadCount(t, v.db)
	var one staffDomainView
	rec = staff.do(http.MethodGet, "/api/admin/domains/"+demo.AliasID.String(), "")
	decode(t, rec, &one)
	if one.ID != demo.AliasID || len(one.Use.Daily) != 30 || one.Use.Challenges != 6 || len(one.Names) != 2 {
		t.Errorf("domain = %+v", one)
	}
	var last model.StaffRead
	v.db.Order("occurred_at desc").First(&last)
	var params map[string]string
	_ = json.Unmarshal(last.Params, &params)
	if staffReadCount(t, v.db) != before+1 || last.View != "domain" || params["domain"] != demo.AliasID.String() ||
		last.TargetAccountID == nil || *last.TargetAccountID != v.sc.AccountID() {
		t.Errorf("domain read recorded as %+v %v", last, params)
	}
	if rec := staff.do(http.MethodGet, "/api/admin/domains/"+model.NewID().String(), ""); rec.Code != http.StatusNotFound {
		t.Errorf("unknown domain: %d, want 404", rec.Code)
	}
	if rec := staff.do(http.MethodGet, "/api/admin/domains/nope", ""); rec.Code != http.StatusBadRequest {
		t.Errorf("malformed domain id: %d, want 400", rec.Code)
	}

	// Its publications, newest first, with their outcome.
	var pubs []staffPublicationView
	rec = staff.do(http.MethodGet, "/api/admin/domains/"+demo.AliasID.String()+"/publications?limit=3", "")
	decode(t, rec, &pubs)
	if rec.Header().Get(totalCountHeader) != "6" || len(pubs) != 3 {
		t.Fatalf("publications = %d (total %s)", len(pubs), rec.Header().Get(totalCountHeader))
	}
	if pubs[0].Outcome != "open" || pubs[0].ClosedAt != nil || pubs[1].Outcome != "queried" || pubs[1].Queries != 4 {
		t.Errorf("publications = %+v", pubs)
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/domains/"+demo.AliasID.String()+"/publications?offset=3", ""), &pubs)
	if len(pubs) != 3 || pubs[0].Outcome != "unqueried" {
		t.Errorf("older publications = %+v", pubs)
	}

	// Its changes: the alias's and its two domains', not the other domain's.
	var changes []staffChangeView
	decode(t, staff.do(http.MethodGet, "/api/admin/changes?domain="+demo.AliasID.String(), ""), &changes)
	labels := []string{}
	for _, c := range changes {
		labels = append(labels, c.ObjectType+":"+c.ObjectLabel)
		if c.ObjectLabel == "other.example.com" {
			t.Errorf("changes of demo include other: %+v", c)
		}
	}
	if !slicesContain(labels, "domain:demo.example.com") || !slicesContain(labels, "domain:*.demo.example.com") {
		t.Errorf("changes of demo = %v", labels)
	}
	// Recorded as a read about the domain, with its account, like its other reads.
	last = model.StaffRead{}
	v.db.Order("occurred_at desc").First(&last)
	params = nil
	_ = json.Unmarshal(last.Params, &params)
	if last.View != "changes" || params["domain"] != demo.AliasID.String() || last.TargetAccountID == nil || *last.TargetAccountID != v.sc.AccountID() {
		t.Errorf("domain changes read recorded as %+v %v", last, params)
	}
	if rec := staff.do(http.MethodGet, "/api/admin/changes?domain="+model.NewID().String(), ""); rec.Code != http.StatusNotFound {
		t.Errorf("changes of an unknown domain: %d, want 404", rec.Code)
	}
	_ = other
}

func slicesContain(xs []string, x string) bool {
	for _, s := range xs {
		if s == x {
			return true
		}
	}
	return false
}

// The staff log shows a run of identical reads once, with how many; filters by
// what the reads were about.
func TestStaffLogGroupsRunsAndFiltersByTarget(t *testing.T) {
	v := newStaffEnv(t)
	owner := v.fixtureOwner(t)
	acc := v.sc.AccountID().String()
	staff := v.staffSession("insider", "acmealias-admins")

	for i := 0; i < 3; i++ { // paging: one run
		staff.do(http.MethodGet, "/api/admin/domains?offset="+strconv.Itoa(i*25), "")
	}
	staff.do(http.MethodGet, "/api/admin/domains?q=shop", "") // another filter: a run of its own
	staff.do(http.MethodGet, "/api/admin/accounts/"+acc, "")
	staff.do(http.MethodGet, "/api/admin/accounts/"+acc, "")
	staff.do(http.MethodGet, "/api/admin/users/"+owner.String(), "")
	staff.do(http.MethodGet, "/api/admin/domains", "") // same as the first, but not consecutive

	colleague := v.staffSession("colleague", "acmealias-admins")
	var log []staffReadView
	rec := colleague.do(http.MethodGet, "/api/admin/reads?actor=insider", "")
	decode(t, rec, &log)
	got := []string{}
	for _, r := range log {
		got = append(got, r.View+"x"+strconv.FormatInt(r.Times, 10))
	}
	if strings.Join(got, " ") != "domainsx1 userx1 accountx2 domainsx1 domainsx3" || rec.Header().Get(totalCountHeader) != "5" {
		t.Errorf("runs = %v (total %s)", got, rec.Header().Get(totalCountHeader))
	}
	if r := log[4]; !r.FirstAt.Before(r.OccurredAt) {
		t.Errorf("a run of three spans %v..%v", r.FirstAt, r.OccurredAt)
	}

	decode(t, colleague.do(http.MethodGet, "/api/admin/reads?actor=insider&targeted=true", ""), &log)
	if len(log) != 2 || log[0].View != "user" || log[1].View != "account" {
		t.Errorf("targeted = %+v", log)
	}
	decode(t, colleague.do(http.MethodGet, "/api/admin/reads?account="+acc, ""), &log)
	if len(log) != 1 || log[0].Times != 2 || log[0].TargetAccount == nil {
		t.Errorf("about the account = %+v", log)
	}
	decode(t, colleague.do(http.MethodGet, "/api/admin/reads?user="+owner.String(), ""), &log)
	if len(log) != 1 || log[0].TargetUser == nil {
		t.Errorf("about the owner = %+v", log)
	}

	// A domain read names its domain.
	alias := v.fixtureAlias(t)
	staff.do(http.MethodGet, "/api/admin/domains/"+alias.String(), "")
	decode(t, colleague.do(http.MethodGet, "/api/admin/reads?actor=insider&limit=1", ""), &log)
	if len(log) != 1 || log[0].TargetDomain == nil || log[0].TargetDomain.Name == nil || *log[0].TargetDomain.Name != "fixture.example.net" {
		t.Errorf("domain read = %+v", log)
	}
}

// The accounts list sorts by its domains and people too.
func TestStaffAccountsSortByDomainsAndMembers(t *testing.T) {
	v := newStaffEnv(t)
	ctx := t.Context()
	for i := 0; i < 2; i++ {
		u, err := store.FindOrCreateUser(ctx, v.db, "solo-"+strconv.Itoa(i), "Solo "+strconv.Itoa(i), "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.EnsurePersonalAccount(ctx, v.db, u); err != nil {
			t.Fatal(err)
		}
	}
	v.fixtureAlias(t)
	v.session("member", roleAdmin) // a second person in the fixture account
	staff := v.staffSession("insider", "acmealias-admins")
	var accounts []staffAccountView
	decode(t, staff.do(http.MethodGet, "/api/admin/accounts?sort=domains", ""), &accounts)
	if len(accounts) != 3 || accounts[0].ID != v.sc.AccountID() || accounts[0].Domains != 1 {
		t.Errorf("by domains = %+v", accounts)
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/accounts?sort=members&dir=asc", ""), &accounts)
	if len(accounts) != 3 || accounts[2].ID != v.sc.AccountID() || accounts[2].Members != 2 {
		t.Errorf("by members ascending = %+v", accounts)
	}
}

// The accounts list flags what needs a look the way the domains list does
// (a per-day series, the period before, and its domains not resolving or
// unqueried, from set-based queries for the page); the people list counts
// each person's changes in the period with a series; the filtered lists say
// how many rows there are unfiltered; and a domain's change links to it.
func TestStaffAccountsAndPeopleShowTheUnusual(t *testing.T) {
	v := newStaffEnv(t)
	admin := v.session("ada", roleAdmin)
	demo := v.seedDomain(t, admin, v.sc.AccountID(), v.projID, "demo.example.com", true)
	broken := v.seedDomain(t, admin, v.sc.AccountID(), v.projID, "broken.example.com", false)
	// broken: seen once, the last check failed — not resolving.
	if err := store.CrossAccount(t.Context(), v.db, func(tx *gorm.DB) error {
		return tx.Exec(`UPDATE domains SET last_success_at = now() - interval '2 days', last_checked_at = now()
		                 WHERE alias_id = ?`, broken.AliasID).Error
	}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-time.Hour), 4, true, "")
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-50*time.Hour), 0, true, "")   // unqueried
	v.seedPublication(t, demo.AliasID, v.projID, now.Add(-9*24*time.Hour), 1, true, "") // the period before
	// A second account with nothing to flag.
	bob, err := store.FindOrCreateUser(t.Context(), v.db, "bob", "Bob Builder", "bob@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.EnsurePersonalAccount(t.Context(), v.db, bob); err != nil {
		t.Fatal(err)
	}

	staff := v.staffSession("insider", "acmealias-admins")
	rec := staff.do(http.MethodGet, "/api/admin/accounts?days=7&sort=name", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("accounts: %d %s", rec.Code, rec.Body.String())
	}
	var accounts []staffAccountView
	decode(t, rec, &accounts)
	byName := map[string]staffAccountView{}
	for _, a := range accounts {
		byName[a.Name] = a
	}
	acme := byName["Acme Fixture"]
	if len(acme.Use.Daily) != 7 || acme.Use.Daily[6] != 1 || acme.Use.Daily[4] != 1 || acme.Use.Previous != 1 || acme.Use.Challenges != 2 {
		t.Errorf("Acme use = %+v, want [.. 1 at day -2 .. 1 today], previous 1", acme.Use)
	}
	if acme.DomainStates.NotResolving != 1 || acme.DomainStates.Unqueried != 1 {
		t.Errorf("Acme domain states = %+v, want 1 not resolving, 1 unqueried", acme.DomainStates)
	}
	if b := byName["Bob Builder"]; len(b.Use.Daily) != 7 || b.DomainStates.NotResolving != 0 || b.DomainStates.Unqueried != 0 {
		t.Errorf("Bob = %+v, want seven zero days and nothing to flag", b)
	}
	if got := rec.Header().Get(staffUnfilteredHeader); got != "2" {
		t.Errorf("accounts unfiltered = %q, want 2", got)
	}
	var one staffAccountView
	decode(t, staff.do(http.MethodGet, "/api/admin/accounts/"+v.sc.AccountID().String()+"?days=7", ""), &one)
	if one.DomainStates.NotResolving != 1 || len(one.Use.Daily) != 7 {
		t.Errorf("one account = %+v", one)
	}

	// Filtered, the lists still say how many there are.
	rec = staff.do(http.MethodGet, "/api/admin/accounts?q=nobody-at-all", "")
	if rec.Header().Get(totalCountHeader) != "0" || rec.Header().Get(staffUnfilteredHeader) != "2" {
		t.Errorf("filtered accounts: total %s of %s", rec.Header().Get(totalCountHeader), rec.Header().Get(staffUnfilteredHeader))
	}
	rec = staff.do(http.MethodGet, "/api/admin/domains?q=demo&state=waiting", "")
	if rec.Header().Get(totalCountHeader) != "1" || rec.Header().Get(staffUnfilteredHeader) != "2" ||
		rec.Header().Get(staffStatesHeader) != "active=0,waiting=1,not-resolving=0,unqueried=1" {
		t.Errorf("filtered domains: total %s of %s, states %s", rec.Header().Get(totalCountHeader),
			rec.Header().Get(staffUnfilteredHeader), rec.Header().Get(staffStatesHeader))
	}
	rec = staff.do(http.MethodGet, "/api/admin/domains?account="+v.sc.AccountID().String()+"&q=zzz", "")
	if rec.Header().Get(totalCountHeader) != "0" || rec.Header().Get(staffUnfilteredHeader) != "2" {
		t.Errorf("an account's filtered domains: total %s of %s", rec.Header().Get(totalCountHeader), rec.Header().Get(staffUnfilteredHeader))
	}

	// People: ada's changes in the period (two domain creations), as a series.
	rec = staff.do(http.MethodGet, "/api/admin/users?days=7&q=ada", "")
	var people []staffUserView
	decode(t, rec, &people)
	if len(people) != 1 {
		t.Fatalf("ada = %+v", people)
	}
	ada := people[0]
	var sum int64
	for _, n := range ada.Activity.Daily {
		sum += n
	}
	if ada.Activity.Days != 7 || len(ada.Activity.Daily) != 7 || ada.Activity.Changes < 2 || sum != ada.Activity.Changes ||
		ada.Activity.Daily[6] != ada.Activity.Changes {
		t.Errorf("ada activity = %+v, want her changes today, summing to the count", ada.Activity)
	}
	if ada.LastActiveAt == nil || ada.LastChangeAt == nil || !ada.LastActiveAt.Equal(*ada.LastChangeAt) {
		t.Errorf("ada last active = %v, want her last change %v", ada.LastActiveAt, ada.LastChangeAt)
	}
	if rec.Header().Get(staffUnfilteredHeader) == "" || rec.Header().Get(staffUnfilteredHeader) == "1" {
		t.Errorf("people unfiltered = %q, want every person", rec.Header().Get(staffUnfilteredHeader))
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/users?sort=changes", ""), &people)
	if people[0].ID != ada.ID {
		t.Errorf("by changes = %+v, want ada first", people[0])
	}
	if rec := staff.do(http.MethodGet, "/api/admin/users?days=14", ""); rec.Code != http.StatusBadRequest {
		t.Errorf("users days=14: %d, want 400", rec.Code)
	}

	// A domain's change links to its challenge name; one about a deleted domain does not.
	var changes []staffChangeView
	decode(t, staff.do(http.MethodGet, "/api/admin/changes?account="+v.sc.AccountID().String(), ""), &changes)
	linked := 0
	for _, c := range changes {
		if c.ObjectType == "domain" && c.ObjectLabel == "demo.example.com" {
			if c.AliasID == nil || *c.AliasID != demo.AliasID {
				t.Errorf("demo's change = %+v, want alias %s", c, demo.AliasID)
			}
			linked++
		}
		if c.ObjectType != "domain" && c.ObjectType != "alias" && c.AliasID != nil {
			t.Errorf("a %s change carries an alias: %+v", c.ObjectType, c)
		}
	}
	if linked == 0 {
		t.Errorf("no change about demo.example.com: %+v", changes)
	}
	if err := store.AppendAuditEntry(t.Context(), v.db, &model.AuditEntry{
		OccurredAt: time.Now(), AccountID: ptrID(v.sc.AccountID()), ActorSource: "cli", Action: "domain.delete", ObjectType: "domain",
		ObjectID: ptrID(model.NewID()), ObjectLabel: "gone.example.com",
	}); err != nil {
		t.Fatal(err)
	}
	decode(t, staff.do(http.MethodGet, "/api/admin/changes?account="+v.sc.AccountID().String()+"&limit=1", ""), &changes)
	if len(changes) != 1 || changes[0].ObjectLabel != "gone.example.com" || changes[0].AliasID != nil {
		t.Errorf("a deleted domain's change = %+v, want no alias", changes)
	}
}

func ptrID(id model.ID) *model.ID { return &id }
