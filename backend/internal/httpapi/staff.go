package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/labstack/echo/v4"
	"gorm.io/gorm"

	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/authz"
	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/model"
	"gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/store"
)

// The staff API: /api/admin/** (change staff-activity, design D3, D6, D8, D10).
//
// Three properties hold for the whole tree and are wired once, here:
//
//   - It answers only on the configured staff host. On any other host, and on
//     every host when none is configured, every path is a 404 — the same rule
//     webui.Handler uses to choose the staff bundle, so the staff API and the
//     staff UI are reachable on one hostname and nowhere else.
//   - It is read-only. Every route is a GET except signing out; a test walks
//     the route table and fails on anything else.
//   - Authorization IS route middleware here, unlike under /api/v1, because
//     there is one question ("is this a staff session?") and no object to ask
//     it about. StaffSession admits a staff-plane session; Staff admits one
//     whose groups name a configured admin group. Neither consults any account,
//     membership, role or grant (design constraint 2).
//
// Every data route records what it served in staff_reads, in the transaction
// that read it. /me and auth/* record nothing: they return only the caller's
// own identity.
//
// /api/admin/** stays out of openapi.yaml on purpose: it is the staff tree, not
// the published contract.

// StaffAuth is the part of *oidcauth.Service the staff sign-in routes use.
type StaffAuth interface {
	StaffLogin(w http.ResponseWriter, r *http.Request) error
	StaffCallback(w http.ResponseWriter, r *http.Request) error
	StaffLogout(ctx context.Context, w http.ResponseWriter, r *http.Request) (string, error)
}

// Staff list paging: the console's lists default to 25 rows and refuse more
// than 200, exactly like the customer console's (D10).
const (
	staffDefaultLimit = 25
	staffMaxLimit     = 200
	staffDefaultDays  = 30
)

func staffNotFound(c echo.Context) error {
	return echo.NewHTTPError(http.StatusNotFound, "no such staff endpoint: "+c.Request().URL.Path)
}

// registerStaff mounts the staff tree. It replaces the unconditional 404 the
// tree answered with before anything lived in it.
func (a *admin) registerStaff(e *echo.Echo) {
	o := a.opts
	if o.Staff == nil {
		// No staff sign-in wired (a test, or a build without it): the tree
		// exists and every path in it is a 404, as before.
		e.Any("/api/admin", staffNotFound)
		e.Any("/api/admin/*", staffNotFound)
		return
	}

	st := e.Group("/api/admin", a.staffHostOnly(), o.Auth.CSRF())

	st.GET("/auth/login", func(c echo.Context) error { return o.Staff.StaffLogin(c.Response(), c.Request()) })
	st.GET("/auth/callback", func(c echo.Context) error { return o.Staff.StaffCallback(c.Response(), c.Request()) })
	// The two verbs answer differently for the reason the console's do: a
	// browser following the GET must be moved, a program POSTing has nowhere
	// to be moved to. See the console's logout in admin.go.
	logout := func(redirect bool) echo.HandlerFunc {
		return func(c echo.Context) error {
			next, err := o.Staff.StaffLogout(c.Request().Context(), c.Response(), c.Request())
			if err != nil {
				return err
			}
			if redirect {
				if next == "" {
					next = "/"
				}
				return c.Redirect(http.StatusSeeOther, next)
			}
			return c.NoContent(http.StatusNoContent)
		}
	}
	st.GET("/auth/logout", logout(true))
	st.POST("/auth/logout", logout(false))

	sess := st.Group("", o.Guard.StaffSession())
	sess.GET("/me", a.staffMe)
	sess.GET("/theme", a.instanceTheme)
	sess.GET("/theme/logo", a.instanceThemeLogo)

	staff := sess.Group("", o.Guard.Staff(a.staffAdminGroups))
	staff.GET("/domains", a.staffDomains)
	staff.GET("/domains/:id", a.staffDomain)
	staff.GET("/domains/:id/publications", a.staffDomainPublications)
	staff.GET("/accounts", a.staffAccounts)
	staff.GET("/accounts/:id", a.staffAccount)
	staff.GET("/accounts/:id/members", a.staffAccountMembers)
	staff.GET("/users", a.staffUsers)
	staff.GET("/users/:id", a.staffUser)
	staff.GET("/users/:id/accounts", a.staffUserAccounts)
	staff.GET("/changes", a.staffChanges)
	staff.GET("/reads", a.staffReads)
	staff.PATCH("/theme", a.staffThemePatch)
	staff.PUT("/theme/logo", a.staffThemeLogoPut)
	staff.DELETE("/theme/logo", a.staffThemeLogoDelete)

	// Unknown staff paths stay a JSON 404 rather than the SPA's index.html, and
	// go through the host check like everything else.
	st.Any("", staffNotFound)
	st.Any("/*", staffNotFound)
}

// staffAdminGroups is read per request so the running configuration decides.
func (a *admin) staffAdminGroups() []string { return a.opts.Config.StaffAdminGroups }

// staffHostOnly answers 404 unless the request's host is the staff host.
func (a *admin) staffHostOnly() echo.MiddlewareFunc {
	want := strings.ToLower(strings.TrimSpace(a.opts.Config.StaffHost))
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if want == "" || requestHostOf(c.Request()) != want {
				return staffNotFound(c)
			}
			return next(c)
		}
	}
}

// requestHostOf is webui.requestHost: the Host header lowercased and without
// its port, the form a configured host is compared against.
func requestHostOf(r *http.Request) string {
	h := strings.ToLower(r.Host)
	if host, _, err := net.SplitHostPort(h); err == nil {
		return host
	}
	return h
}

// staffConsoleURL is the staff console's address for /api/v1/me (D4): the
// origin of the staff redirect URL, and nil when no staff host is configured.
func staffConsoleURL(staffHost, redirectURL string) *string {
	if strings.TrimSpace(staffHost) == "" || redirectURL == "" {
		return nil
	}
	u, err := url.Parse(redirectURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil
	}
	origin := u.Scheme + "://" + u.Host
	return &origin
}

// --- /me ---------------------------------------------------------------------

type staffMeView struct {
	Subject     string    `json:"subject"`
	DisplayName string    `json:"displayName"`
	Groups      []string  `json:"groups"`
	Staff       bool      `json:"staff"`
	AdminGroups []string  `json:"adminGroups"`
	SignedInAt  time.Time `json:"signedInAt"`
	ExpiresAt   time.Time `json:"expiresAt"`
}

// staffMe answers any staff-plane session, staff or not: a refused person is
// shown who they are, the groups they signed in with and the groups needed
// (D10, D11). Only somebody the identity provider admitted to the staff
// application ever has such a session.
func (a *admin) staffMe(c echo.Context) error {
	sess := authz.SessionFromContext(c)
	if sess == nil {
		return echo.ErrUnauthorized
	}
	groups := []string(sess.Groups)
	if groups == nil {
		groups = []string{}
	}
	need := []string{}
	for _, g := range a.opts.Config.StaffAdminGroups {
		if g = strings.TrimSpace(g); g != "" {
			need = append(need, g)
		}
	}
	return c.JSON(http.StatusOK, staffMeView{
		Subject: sess.Subject, DisplayName: sess.DisplayName, Groups: groups,
		Staff:       authz.IsStaff(groups, need),
		AdminGroups: need,
		SignedInAt:  sess.CreatedAt, ExpiresAt: sess.ExpiresAt,
	})
}

// --- recording ---------------------------------------------------------------

// staffTarget is what one read concerned, when it concerned one thing.
type staffTarget struct {
	Account *model.ID
	User    *model.ID
	// Domain is an alias the read was about. staff_reads has no column for it
	// (the log is about accounts and people); it is recorded among the params
	// as "domain", where the staff log finds it.
	Domain *model.ID
}

// staffRead runs one staff data read and its staff_reads row in ONE
// cross-account transaction (D8). read returns the response body and the
// number of rows on this page. If the row cannot be written the transaction
// fails and the client gets a 500 with no data: a read nobody can be shown to
// have made is not served. read may fill in target (a domain's account is
// known only once the domain is read); it is recorded after read returns.
func (a *admin) staffRead(c echo.Context, view string, target *staffTarget, read func(tx *gorm.DB) (any, int, error)) error {
	sess := authz.SessionFromContext(c)
	if sess == nil {
		return echo.ErrUnauthorized
	}
	ctx := c.Request().Context()

	params := map[string]string{}
	for k, v := range c.QueryParams() {
		if len(v) > 0 {
			params[k] = v[0]
		}
	}
	if target.Domain != nil {
		params["domain"] = target.Domain.String()
	}
	rawParams, err := json.Marshal(params)
	if err != nil {
		return err
	}

	var body any
	var readErr error
	err = store.CrossAccount(ctx, a.db(), func(tx *gorm.DB) error {
		var n int
		body, n, readErr = read(tx)
		if readErr != nil {
			return readErr
		}
		row := &model.StaffRead{
			ActorSubject:    sess.Subject,
			ActorName:       sess.DisplayName,
			ActorGroups:     sess.Groups,
			View:            view,
			Params:          rawParams,
			TargetAccountID: target.Account,
			TargetUserID:    target.User,
			ResultCount:     n,
		}
		if id := c.Response().Header().Get(echo.HeaderXRequestID); id != "" {
			row.RequestID = &id
		} else if id := c.Request().Header.Get(echo.HeaderXRequestID); id != "" {
			row.RequestID = &id
		}
		return store.RecordStaffRead(ctx, tx, row)
	})
	if readErr != nil {
		// The read itself was refused (a bad parameter, an unknown id): nothing
		// was served, so nothing is recorded, and the error keeps its status.
		c.Response().Header().Del(totalCountHeader)
		return readErr
	}
	if err != nil {
		c.Response().Header().Del(totalCountHeader)
		a.log().ErrorContext(ctx, "staff read not recorded; refusing to serve it",
			slog.String("view", view), slog.Any("error", err))
		return echo.NewHTTPError(http.StatusInternalServerError,
			"nothing was returned: the read could not be recorded in the staff log")
	}
	return c.JSON(http.StatusOK, body)
}

// --- parameters --------------------------------------------------------------

func staffPage(c echo.Context) (store.StaffPage, error) {
	p, err := readPage(c, staffDefaultLimit, staffMaxLimit)
	if err != nil {
		return store.StaffPage{}, err
	}
	return store.StaffPage{Limit: p.Limit, Offset: p.Offset}, nil
}

func staffDays(c echo.Context) (int, error) {
	v := c.QueryParam("days")
	if v == "" {
		return staffDefaultDays, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, echo.NewHTTPError(http.StatusBadRequest, "days must be 7, 30 or 90")
	}
	if err := store.CheckStaffPeriod(n); err != nil {
		return 0, err
	}
	return n, nil
}

func staffSort(c echo.Context) store.StaffSort {
	return store.StaffSort{Key: c.QueryParam("sort"), Dir: c.QueryParam("dir")}
}

// optionalID reads an optional identifier query parameter; malformed is a 400.
func optionalID(c echo.Context, name string) (*model.ID, error) {
	v := c.QueryParam(name)
	if v == "" {
		return nil, nil
	}
	id, err := model.ParseID(v)
	if err != nil || id == model.NilID {
		return nil, echo.NewHTTPError(http.StatusBadRequest, name+" must be an identifier, got "+strconv.Quote(v))
	}
	return &id, nil
}

// --- response shapes (the allowlist, D9) ---------------------------------------
//
// Every staff response is built field by field from these structs. Nothing is
// serialized from a model or a row type directly, so a column added to a table
// cannot reach a staff response by accident.

type staffAccountRef struct {
	ID        model.ID `json:"id"`
	Name      string   `json:"name"`
	Kind      string   `json:"kind"`
	Suspended bool     `json:"suspended"`
}

type staffPersonRef struct {
	ID          model.ID `json:"id"`
	DisplayName string   `json:"displayName"`
	Email       *string  `json:"email"`
}

type staffDomainView struct {
	ID        model.ID        `json:"id"`
	Names     []string        `json:"names"`
	State     string          `json:"state"`
	CreatedAt time.Time       `json:"createdAt"`
	Account   staffAccountRef `json:"account"`
	Project   struct {
		ID   model.ID `json:"id"`
		Slug string   `json:"slug"`
		Name string   `json:"name"`
	} `json:"project"`
	Owner   staffPersonRef `json:"owner"`
	AddedBy struct {
		Source      *string   `json:"source"`
		UserID      *model.ID `json:"userId"`
		DisplayName *string   `json:"displayName"`
	} `json:"addedBy"`
	Use struct {
		Days            int        `json:"days"`
		Challenges      int64      `json:"challenges"`
		Unqueried       int64      `json:"unqueried"`
		Queries         int64      `json:"queries"`
		LastPublishedAt *time.Time `json:"lastPublishedAt"`
		// Daily is the challenges per 24 hours over the period, oldest first;
		// it sums to Challenges. Previous is the period before's count.
		Daily    []int64 `json:"daily"`
		Previous int64   `json:"previous"`
	} `json:"use"`
}

type staffPublicationView struct {
	ID             model.ID   `json:"id"`
	PublishedAt    time.Time  `json:"publishedAt"`
	Names          []string   `json:"names"`
	Outcome        string     `json:"outcome"` // "queried" | "unqueried" | "open"
	ClosedAt       *time.Time `json:"closedAt"`
	Abandoned      bool       `json:"abandoned"`
	Queries        int64      `json:"queries"`
	FirstQueriedAt *time.Time `json:"firstQueriedAt"`
}

type staffAccountView struct {
	ID        model.ID       `json:"id"`
	Name      string         `json:"name"`
	Slug      string         `json:"slug"`
	Kind      string         `json:"kind"`
	Suspended bool           `json:"suspended"`
	CreatedAt time.Time      `json:"createdAt"`
	Owner     staffPersonRef `json:"owner"`
	Members   int64          `json:"members"`
	Projects  int64          `json:"projects"`
	Domains   int64          `json:"domains"`
	Use       struct {
		Days            int        `json:"days"`
		Challenges      int64      `json:"challenges"`
		LastPublishedAt *time.Time `json:"lastPublishedAt"`
		// Daily and Previous as on a domain row, across the account's aliases.
		Daily    []int64 `json:"daily"`
		Previous int64   `json:"previous"`
	} `json:"use"`
	// DomainStates counts the account's domains that need a look: not
	// resolving now, and with an unqueried publication in the period.
	DomainStates struct {
		NotResolving int64 `json:"notResolving"`
		Unqueried    int64 `json:"unqueried"`
	} `json:"domainStates"`
}

type staffMemberView struct {
	User           staffPersonRef `json:"user"`
	Role           *string        `json:"role"`
	Owner          bool           `json:"owner"`
	JoinedAt       time.Time      `json:"joinedAt"`
	LastSignedInAt *time.Time     `json:"lastSignedInAt"`
}

type staffUserView struct {
	ID             model.ID   `json:"id"`
	DisplayName    string     `json:"displayName"`
	Email          *string    `json:"email"`
	CreatedAt      time.Time  `json:"createdAt"`
	LastSignedInAt *time.Time `json:"lastSignedInAt"`
	LastChangeAt   *time.Time `json:"lastChangeAt"`
	LastActiveAt   *time.Time `json:"lastActiveAt"`
	// Activity is the person's recorded changes in the period, per day as
	// a domain row's use.
	Activity struct {
		Days     int     `json:"days"`
		Changes  int64   `json:"changes"`
		Daily    []int64 `json:"daily"`
		Previous int64   `json:"previous"`
	} `json:"activity"`
	Accounts     int64 `json:"accounts"`
	Owns         int64 `json:"owns"`
	DomainsAdded int64 `json:"domainsAdded"`
}

type staffUserAccountView struct {
	Account  staffAccountRef `json:"account"`
	Role     *string         `json:"role"`
	Owner    bool            `json:"owner"`
	JoinedAt time.Time       `json:"joinedAt"`
}

type staffChangeView struct {
	ID         model.ID  `json:"id"`
	OccurredAt time.Time `json:"occurredAt"`
	Actor      struct {
		Source      string    `json:"source"`
		Subject     *string   `json:"subject"`
		DisplayName *string   `json:"displayName"`
		UserID      *model.ID `json:"userId"`
	} `json:"actor"`
	Action      string    `json:"action"`
	ObjectType  string    `json:"objectType"`
	ObjectLabel string    `json:"objectLabel"`
	ObjectID    *model.ID `json:"objectId"`
	// AliasID is the challenge name a domain's (or a challenge name's) entry
	// is about, while it still exists: the row links to its screen.
	AliasID *model.ID `json:"aliasId"`
	Account *struct {
		ID   model.ID `json:"id"`
		Name *string  `json:"name"`
	} `json:"account"`
	ProjectID *model.ID `json:"projectId"`
}

type staffReadView struct {
	ID         model.ID  `json:"id"`
	OccurredAt time.Time `json:"occurredAt"`
	FirstAt    time.Time `json:"firstAt"`
	Times      int64     `json:"times"`
	// Views are the views the entry's reads were, oldest first, each once.
	Views []string `json:"views"`
	Actor struct {
		Subject     string `json:"subject"`
		DisplayName string `json:"displayName"`
	} `json:"actor"`
	View          string          `json:"view"`
	Params        json.RawMessage `json:"params"`
	TargetAccount *struct {
		ID   model.ID `json:"id"`
		Name *string  `json:"name"`
	} `json:"targetAccount"`
	TargetUser *struct {
		ID          model.ID `json:"id"`
		DisplayName *string  `json:"displayName"`
	} `json:"targetUser"`
	TargetDomain *struct {
		ID   model.ID `json:"id"`
		Name *string  `json:"name"`
	} `json:"targetDomain"`
	ResultCount int `json:"resultCount"`
}

func staffDomainOut(r store.StaffDomainRow, days int) staffDomainView {
	v := staffDomainView{ID: r.AliasID, Names: []string(r.Names), State: r.State, CreatedAt: r.CreatedAt}
	if v.Names == nil {
		v.Names = []string{}
	}
	v.Account = staffAccountRef{ID: r.AccountID, Name: r.AccountName, Kind: r.AccountKind, Suspended: r.AccountSuspend}
	v.Project.ID, v.Project.Slug, v.Project.Name = r.ProjectID, r.ProjectSlug, r.ProjectName
	v.Owner = staffPersonRef{ID: r.OwnerID, DisplayName: r.OwnerName, Email: r.OwnerEmail}
	v.AddedBy.Source, v.AddedBy.UserID, v.AddedBy.DisplayName = r.AddedSource, r.AddedUserID, r.AddedName
	if r.AddedSource == nil || *r.AddedSource != "console" {
		// Only a person has a name worth showing; the command line and the
		// service are reported by source alone.
		v.AddedBy.DisplayName = nil
	}
	v.Use.Days, v.Use.Challenges, v.Use.Unqueried, v.Use.Queries = days, r.Challenges, r.Unqueried, r.Queries
	v.Use.LastPublishedAt = r.LastPublishedAt
	v.Use.Daily = make([]int64, days)
	return v
}

// withSeries puts a page's per-day series into its rows.
func withSeries(out []staffDomainView, series map[model.ID]store.StaffDomainSeries) {
	for i := range out {
		if s, ok := series[out[i].ID]; ok {
			out[i].Use.Daily, out[i].Use.Previous = s.Daily, s.Previous
		}
	}
}

// staffStatesHeader carries the domains list's state counts
// (store.StaffDomainStates) beside X-Total-Count, so the pills above the
// list cost no second request and no second staff_reads row.
const staffStatesHeader = "X-State-Counts"

func staffPublicationOut(r store.StaffPublicationRow) staffPublicationView {
	v := staffPublicationView{ID: r.ID, PublishedAt: r.PublishedAt, Names: []string(r.DomainNames),
		ClosedAt: r.WithdrawnAt, Abandoned: r.Abandoned, Queries: r.QueryCount, FirstQueriedAt: r.FirstQueriedAt}
	if v.Names == nil {
		v.Names = []string{}
	}
	switch {
	case r.QueryCount > 0:
		v.Outcome = "queried"
	case r.WithdrawnAt != nil || r.Abandoned:
		v.Outcome = "unqueried"
	default:
		v.Outcome = "open"
	}
	return v
}

func staffAccountOut(r store.StaffAccountRow, days int, x store.StaffAccountExtra) staffAccountView {
	v := staffAccountView{
		ID: r.ID, Name: r.Name, Slug: r.Slug, Kind: r.Kind, Suspended: r.Suspended, CreatedAt: r.CreatedAt,
		Owner:   staffPersonRef{ID: r.OwnerID, DisplayName: r.OwnerName, Email: r.OwnerEmail},
		Members: r.Members, Projects: r.Projects, Domains: r.Domains,
	}
	v.Use.Days, v.Use.Challenges, v.Use.LastPublishedAt = days, r.Challenges, r.LastPublishedAt
	v.Use.Daily, v.Use.Previous = x.Series.Daily, x.Series.Previous
	if v.Use.Daily == nil {
		v.Use.Daily = make([]int64, days)
	}
	v.DomainStates.NotResolving, v.DomainStates.Unqueried = x.NotResolving, x.Unqueried
	return v
}

func staffUserOut(r store.StaffUserRow, days int, series store.StaffSeries) staffUserView {
	v := staffUserView{
		ID: r.ID, DisplayName: r.DisplayName, Email: r.Email, CreatedAt: r.CreatedAt,
		LastSignedInAt: r.LastSignedInAt, LastChangeAt: r.LastChangeAt, LastActiveAt: r.LastActiveAt,
		Accounts: r.Accounts, Owns: r.Owns, DomainsAdded: r.DomainsAdded,
	}
	v.Activity.Days, v.Activity.Changes = days, r.Changes
	v.Activity.Daily, v.Activity.Previous = series.Daily, series.Previous
	if v.Activity.Daily == nil {
		v.Activity.Daily = make([]int64, days)
	}
	return v
}

// staffUnfilteredHeader is how many rows a list has with no text or state
// filter (but its fixed account or person), beside X-Total-Count, so a
// filtered page can say "0 of 13".
const staffUnfilteredHeader = "X-Unfiltered-Count"

// --- handlers ----------------------------------------------------------------

// GET /api/admin/domains
func (a *admin) staffDomains(c echo.Context) error {
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	days, err := staffDays(c)
	if err != nil {
		return err
	}
	account, err := optionalID(c, "account")
	if err != nil {
		return err
	}
	addedBy, err := optionalID(c, "addedBy")
	if err != nil {
		return err
	}
	f := store.StaffDomainFilter{
		Days: days, Q: c.QueryParam("q"), State: c.QueryParam("state"),
		Account: account, AddedBy: addedBy, Sort: staffSort(c), Page: page,
	}
	return a.staffRead(c, "domains", &staffTarget{Account: account, User: addedBy}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		rows, total, err := store.StaffDomains(ctx, tx, f)
		if err != nil {
			return nil, 0, err
		}
		states, err := store.StaffDomainStates(ctx, tx, f)
		if err != nil {
			return nil, 0, err
		}
		ids := make([]model.ID, 0, len(rows))
		out := make([]staffDomainView, 0, len(rows))
		for _, r := range rows {
			ids = append(ids, r.AliasID)
			out = append(out, staffDomainOut(r, days))
		}
		series, err := store.StaffDomainsSeries(ctx, tx, ids, days)
		if err != nil {
			return nil, 0, err
		}
		withSeries(out, series)
		setTotal(c, total)
		c.Response().Header().Set(staffUnfilteredHeader, strconv.FormatInt(states.Unfiltered, 10))
		c.Response().Header().Set(staffStatesHeader, fmt.Sprintf("active=%d,waiting=%d,not-resolving=%d,unqueried=%d",
			states.Active, states.Waiting, states.NotResolving, states.Unqueried))
		return out, len(out), nil
	})
}

// GET /api/admin/domains/:id — one challenge name (alias id), with its series.
func (a *admin) staffDomain(c echo.Context) error {
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	days, err := staffDays(c)
	if err != nil {
		return err
	}
	target := &staffTarget{Domain: &id}
	return a.staffRead(c, "domain", target, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		r, err := store.StaffDomain(ctx, tx, id, days)
		if err != nil {
			return nil, 0, err
		}
		target.Account = &r.AccountID
		series, err := store.StaffDomainsSeries(ctx, tx, []model.ID{id}, days)
		if err != nil {
			return nil, 0, err
		}
		out := []staffDomainView{staffDomainOut(*r, days)}
		withSeries(out, series)
		return out[0], 1, nil
	})
}

// GET /api/admin/domains/:id/publications — its publications, newest first.
func (a *admin) staffDomainPublications(c echo.Context) error {
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	target := &staffTarget{Domain: &id}
	return a.staffRead(c, "domain-publications", target, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		r, err := store.StaffDomain(ctx, tx, id, staffDefaultDays)
		if err != nil {
			return nil, 0, err
		}
		target.Account = &r.AccountID
		rows, total, err := store.StaffDomainPublications(ctx, tx, id, page)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		out := make([]staffPublicationView, 0, len(rows))
		for _, p := range rows {
			out = append(out, staffPublicationOut(p))
		}
		return out, len(out), nil
	})
}

// GET /api/admin/accounts
func (a *admin) staffAccounts(c echo.Context) error {
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	days, err := staffDays(c)
	if err != nil {
		return err
	}
	f := store.StaffAccountFilter{Days: days, Q: c.QueryParam("q"), Sort: staffSort(c), Page: page}
	return a.staffRead(c, "accounts", &staffTarget{}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		rows, total, err := store.StaffAccounts(ctx, tx, f)
		if err != nil {
			return nil, 0, err
		}
		all, err := store.StaffAccountsUnfiltered(ctx, tx)
		if err != nil {
			return nil, 0, err
		}
		ids := make([]model.ID, 0, len(rows))
		for _, r := range rows {
			ids = append(ids, r.ID)
		}
		extras, err := store.StaffAccountsExtras(ctx, tx, ids, days)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		c.Response().Header().Set(staffUnfilteredHeader, strconv.FormatInt(all, 10))
		out := make([]staffAccountView, 0, len(rows))
		for _, r := range rows {
			out = append(out, staffAccountOut(r, days, extras[r.ID]))
		}
		return out, len(out), nil
	})
}

// GET /api/admin/accounts/:id
func (a *admin) staffAccount(c echo.Context) error {
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	days, err := staffDays(c)
	if err != nil {
		return err
	}
	return a.staffRead(c, "account", &staffTarget{Account: &id}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		r, err := store.StaffAccount(ctx, tx, id, days)
		if err != nil {
			return nil, 0, err
		}
		extras, err := store.StaffAccountsExtras(ctx, tx, []model.ID{id}, days)
		if err != nil {
			return nil, 0, err
		}
		return staffAccountOut(*r, days, extras[id]), 1, nil
	})
}

// GET /api/admin/accounts/:id/members
func (a *admin) staffAccountMembers(c echo.Context) error {
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	return a.staffRead(c, "account-members", &staffTarget{Account: &id}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		// An unknown account is a 404, not an empty list.
		if _, err := store.StaffAccount(ctx, tx, id, staffDefaultDays); err != nil {
			return nil, 0, err
		}
		rows, total, err := store.StaffAccountMembers(ctx, tx, id, page)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		out := make([]staffMemberView, 0, len(rows))
		for _, r := range rows {
			out = append(out, staffMemberView{
				User: staffPersonRef{ID: r.UserID, DisplayName: r.DisplayName, Email: r.Email},
				Role: r.Role, Owner: r.Owner, JoinedAt: r.JoinedAt, LastSignedInAt: r.LastSignedInAt,
			})
		}
		return out, len(out), nil
	})
}

// GET /api/admin/users
func (a *admin) staffUsers(c echo.Context) error {
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	days, err := staffDays(c)
	if err != nil {
		return err
	}
	f := store.StaffUserFilter{Days: days, Q: c.QueryParam("q"), Sort: staffSort(c), Page: page}
	return a.staffRead(c, "users", &staffTarget{}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		rows, total, err := store.StaffUsers(ctx, tx, f)
		if err != nil {
			return nil, 0, err
		}
		all, err := store.StaffUsersUnfiltered(ctx, tx)
		if err != nil {
			return nil, 0, err
		}
		ids := make([]model.ID, 0, len(rows))
		for _, r := range rows {
			ids = append(ids, r.ID)
		}
		series, err := store.StaffUsersSeries(ctx, tx, ids, days)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		c.Response().Header().Set(staffUnfilteredHeader, strconv.FormatInt(all, 10))
		out := make([]staffUserView, 0, len(rows))
		for _, r := range rows {
			out = append(out, staffUserOut(r, days, series[r.ID]))
		}
		return out, len(out), nil
	})
}

// GET /api/admin/users/:id
func (a *admin) staffUser(c echo.Context) error {
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	days, err := staffDays(c)
	if err != nil {
		return err
	}
	return a.staffRead(c, "user", &staffTarget{User: &id}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		r, err := store.StaffUser(ctx, tx, id, days)
		if err != nil {
			return nil, 0, err
		}
		series, err := store.StaffUsersSeries(ctx, tx, []model.ID{id}, days)
		if err != nil {
			return nil, 0, err
		}
		return staffUserOut(*r, days, series[id]), 1, nil
	})
}

// GET /api/admin/users/:id/accounts
func (a *admin) staffUserAccounts(c echo.Context) error {
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	return a.staffRead(c, "user-accounts", &staffTarget{User: &id}, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		if _, err := store.StaffUser(ctx, tx, id, staffDefaultDays); err != nil {
			return nil, 0, err
		}
		rows, total, err := store.StaffUserAccounts(ctx, tx, id, page)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		out := make([]staffUserAccountView, 0, len(rows))
		for _, r := range rows {
			out = append(out, staffUserAccountView{
				Account: staffAccountRef{ID: r.AccountID, Name: r.AccountName, Kind: r.AccountKind, Suspended: r.Suspended},
				Role:    r.Role, Owner: r.Owner, JoinedAt: r.JoinedAt,
			})
		}
		return out, len(out), nil
	})
}

// GET /api/admin/changes
func (a *admin) staffChanges(c echo.Context) error {
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	account, err := optionalID(c, "account")
	if err != nil {
		return err
	}
	user, err := optionalID(c, "user")
	if err != nil {
		return err
	}
	domain, err := optionalID(c, "domain")
	if err != nil {
		return err
	}
	f := store.StaffChangeFilter{Account: account, User: user, Domain: domain, Page: page}
	target := &staffTarget{Account: account, User: user, Domain: domain}
	return a.staffRead(c, "changes", target, func(tx *gorm.DB) (any, int, error) {
		ctx := c.Request().Context()
		if domain != nil && account == nil {
			// A domain's changes are a read about the domain, recorded with its
			// account as the target like the domain's other reads, so the staff
			// log shows the domain's screen and its Changes tab as one look. An
			// unknown domain is a 404, not an empty list.
			r, err := store.StaffDomain(ctx, tx, *domain, staffDefaultDays)
			if err != nil {
				return nil, 0, err
			}
			target.Account = &r.AccountID
		}
		rows, total, err := store.StaffChanges(ctx, tx, f)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		out := make([]staffChangeView, 0, len(rows))
		for _, r := range rows {
			v := staffChangeView{ID: r.ID, OccurredAt: r.OccurredAt, Action: r.Action,
				ObjectType: r.ObjectType, ObjectLabel: r.ObjectLabel, ObjectID: r.ObjectID, AliasID: r.AliasID, ProjectID: r.ProjectID}
			v.Actor.Source, v.Actor.Subject, v.Actor.DisplayName, v.Actor.UserID = r.ActorSource, r.ActorSubject, r.ActorName, r.ActorUserID
			if r.AccountID != nil {
				v.Account = &struct {
					ID   model.ID `json:"id"`
					Name *string  `json:"name"`
				}{ID: *r.AccountID, Name: r.AccountName}
			}
			out = append(out, v)
		}
		return out, len(out), nil
	})
}

// GET /api/admin/reads
func (a *admin) staffReads(c echo.Context) error {
	page, err := staffPage(c)
	if err != nil {
		return err
	}
	account, err := optionalID(c, "account")
	if err != nil {
		return err
	}
	user, err := optionalID(c, "user")
	if err != nil {
		return err
	}
	f := store.StaffReadFilter{Actor: c.QueryParam("actor"), Targeted: c.QueryParam("targeted") == "true",
		Account: account, User: user, Page: page}
	return a.staffRead(c, "reads", &staffTarget{}, func(tx *gorm.DB) (any, int, error) {
		rows, total, err := store.StaffReads(c.Request().Context(), tx, f)
		if err != nil {
			return nil, 0, err
		}
		setTotal(c, total)
		out := make([]staffReadView, 0, len(rows))
		for _, r := range rows {
			v := staffReadView{ID: r.ID, OccurredAt: r.OccurredAt, FirstAt: r.FirstAt, Times: r.Times,
				Views: []string(r.Views), View: r.View, Params: r.Params, ResultCount: r.ResultCount}
			if v.Views == nil {
				v.Views = []string{r.View}
			}
			v.Actor.Subject, v.Actor.DisplayName = r.ActorSubject, r.ActorName
			if r.TargetAccountID != nil {
				v.TargetAccount = &struct {
					ID   model.ID `json:"id"`
					Name *string  `json:"name"`
				}{ID: *r.TargetAccountID, Name: r.TargetAccountName}
			}
			if r.TargetUserID != nil {
				v.TargetUser = &struct {
					ID          model.ID `json:"id"`
					DisplayName *string  `json:"displayName"`
				}{ID: *r.TargetUserID, DisplayName: r.TargetUserName}
			}
			if r.TargetDomainID != nil {
				v.TargetDomain = &struct {
					ID   model.ID `json:"id"`
					Name *string  `json:"name"`
				}{ID: *r.TargetDomainID, Name: r.TargetDomainName}
			}
			out = append(out, v)
		}
		return out, len(out), nil
	})
}
