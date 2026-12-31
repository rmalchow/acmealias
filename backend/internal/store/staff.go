package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/model"
)

// Cross-account reads for the staff API (change staff-activity, design D6, D7).
//
// EVERY FUNCTION HERE IS NAMED Staff… AND RUNS INSIDE CrossAccount, so a
// reviewer finds every cross-account read a person can reach by grepping one
// prefix in one file. None takes a Scope: these reads are made in no account.
//
// They are reads of metadata only. No query below selects a challenge value, a
// key or its identifier, a node address, a client address, an audit entry's
// before or after state, a session id or an invitation token (D9); the
// response structs in internal/httpapi are the second half of that allowlist.
//
// Each list returns its rows and the number of rows matching before paging,
// for X-Total-Count. Every sort ends in the row id, so a row appears on exactly
// one page.

// ErrStaffInvalid is a staff list asked for something it does not offer: an
// unknown sort or state, or a period other than 7, 30 or 90 days. The HTTP
// layer answers 400.
var ErrStaffInvalid = errors.New("store: invalid staff list request")

// StaffPeriods are the use periods a staff list may count over (D7).
var StaffPeriods = []int{7, 30, 90}

// StaffPage is one page of a staff list.
type StaffPage struct {
	Limit  int
	Offset int
}

// StaffSort is a requested sort key and direction. An empty Key is the view's
// default; an empty Dir is that key's default direction.
type StaffSort struct {
	Key string
	Dir string // "asc" | "desc" | ""
}

// sortSpec is one sortable key of a view: the SQL expression and the
// direction it sorts in when none is asked for.
type sortSpec struct {
	expr string
	desc bool
}

// orderBy resolves a requested sort against a view's whitelist. The tie-breaker
// is always the row id in the same direction, which keeps pages stable.
func orderBy(req StaffSort, specs map[string]sortSpec, def, idExpr string) (string, error) {
	key := req.Key
	if key == "" {
		key = def
	}
	spec, ok := specs[key]
	if !ok {
		return "", fmt.Errorf("%w: unknown sort %q", ErrStaffInvalid, req.Key)
	}
	desc := spec.desc
	switch req.Dir {
	case "":
	case "asc":
		desc = false
	case "desc":
		desc = true
	default:
		return "", fmt.Errorf("%w: dir must be asc or desc, got %q", ErrStaffInvalid, req.Dir)
	}
	dir := "ASC NULLS FIRST"
	if desc {
		dir = "DESC NULLS LAST"
	}
	return fmt.Sprintf("%s %s, %s %s", spec.expr, dir, idExpr, strings.Fields(dir)[0]), nil
}

// CheckStaffPeriod refuses a period other than 7, 30 or 90 days.
func CheckStaffPeriod(days int) error {
	for _, d := range StaffPeriods {
		if d == days {
			return nil
		}
	}
	return fmt.Errorf("%w: days must be 7, 30 or 90, got %d", ErrStaffInvalid, days)
}

// textFilter is the staff free-text rule (D10, from staff-plane S17): split on
// whitespace, and every part must be a case-insensitive substring of at least
// one of cols. Parts are ANDed, so typing more never returns more.
func textFilter(q string, cols ...string) (string, []any) {
	parts := strings.Fields(q)
	if len(parts) == 0 {
		return "", nil
	}
	var clauses []string
	var args []any
	for _, p := range parts {
		pat := "%" + likeEscaper.Replace(p) + "%"
		ors := make([]string, len(cols))
		for i, c := range cols {
			ors[i] = fmt.Sprintf("%s ILIKE ? ESCAPE '\\'", c)
			args = append(args, pat)
		}
		clauses = append(clauses, "("+strings.Join(ors, " OR ")+")")
	}
	return strings.Join(clauses, " AND "), args
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// where accumulates ANDed predicates and their arguments.
type where struct {
	clauses []string
	args    []any
}

func (w *where) add(clause string, args ...any) {
	if clause == "" {
		return
	}
	w.clauses = append(w.clauses, clause)
	w.args = append(w.args, args...)
}

// addAll is add for a clause whose arguments arrive as one slice (textFilter's
// result). Passing that slice to add would bind it as ONE argument, which the
// driver expands into a row value.
func (w *where) addAll(clause string, args []any) { w.add(clause, args...) }

func (w *where) sql() string {
	if len(w.clauses) == 0 {
		return ""
	}
	return " WHERE " + strings.Join(w.clauses, " AND ")
}

// pagedList runs one staff list: count the filtered rows, then read one page of
// them. base is a SELECT whose output columns the filter and order refer to; it
// is wrapped as a subquery so they can be referred to by name.
func pagedList[T any](tx *gorm.DB, base string, baseArgs []any, w where, order string, page StaffPage) ([]T, int64, error) {
	from := "(" + base + ") AS v" + w.sql()
	args := append(append([]any{}, baseArgs...), w.args...)

	var total int64
	if err := tx.Raw("SELECT count(*) FROM "+from, args...).Scan(&total).Error; err != nil {
		return nil, 0, err
	}
	rows := []T{}
	if err := tx.Raw("SELECT * FROM "+from+" ORDER BY "+order+" LIMIT ? OFFSET ?",
		append(args, page.Limit, page.Offset)...).Scan(&rows).Error; err != nil {
		return nil, 0, err
	}
	return rows, total, nil
}

// --- domains -----------------------------------------------------------------

// StaffDomainFilter narrows the domains list (D10).
type StaffDomainFilter struct {
	Days    int
	Q       string
	State   string    // "" | "active" | "waiting" | "not-resolving"
	Account *model.ID // only this account's domains
	AddedBy *model.ID // only domains this person created
	Sort    StaffSort
	Page    StaffPage
}

// StaffDomainRow is one challenge name (alias) with every domain name on it.
type StaffDomainRow struct {
	AliasID         model.ID
	Names           model.StringArray `gorm:"type:text[]"`
	State           string
	CreatedAt       time.Time
	AccountID       model.ID
	AccountName     string
	AccountSlug     string
	AccountKind     string
	AccountSuspend  bool `gorm:"column:account_suspended"`
	ProjectID       model.ID
	ProjectSlug     string
	ProjectName     string
	OwnerID         model.ID
	OwnerName       string
	OwnerEmail      *string
	AddedSource     *string
	AddedUserID     *model.ID
	AddedName       *string
	Challenges      int64
	Unqueried       int64
	Queries         int64
	LastPublishedAt *time.Time
}

// staffDomainsBase is one row per alias. The names are ordered so the bare name
// precedes its wildcard counterpart; state is the customer console's
// activationChip rule over the alias's domains; "added by" is the actor of the
// creation entry of the alias's first domain (D7).
const staffDomainsBase = `
WITH d AS (
  SELECT a.id AS alias_id, a.account_id, a.project_id,
         array_agg(dm.name ORDER BY (dm.name LIKE '*.%'), dm.name) AS names,
         max(dm.last_success_at) AS last_success_at,
         max(dm.last_checked_at) AS last_checked_at,
         min(dm.created_at) AS created_at,
         (array_agg(dm.id ORDER BY dm.created_at, dm.id))[1] AS first_domain_id
    FROM aliases a
    JOIN domains dm ON dm.alias_id = a.id
   GROUP BY a.id
)
SELECT d.alias_id, d.names, d.created_at,
       CASE WHEN d.last_success_at IS NULL THEN 'waiting'
            WHEN d.last_checked_at > d.last_success_at THEN 'not-resolving'
            ELSE 'active' END AS state,
       ac.id AS account_id, ac.name AS account_name, ac.slug AS account_slug,
       ac.kind AS account_kind, ac.staff_suspended AS account_suspended,
       p.id AS project_id, p.slug AS project_slug, p.name AS project_name,
       u.id AS owner_id, u.display_name AS owner_name, u.email AS owner_email,
       ae.actor_source AS added_source, ae.actor_name AS added_name, au.id AS added_user_id,
       coalesce(ci.challenges, 0) AS challenges,
       coalesce(ci.unqueried, 0) AS unqueried,
       coalesce(ci.queries, 0) AS queries,
       lu.last_published_at
  FROM d
  JOIN accounts ac ON ac.id = d.account_id
  JOIN projects p ON p.id = d.project_id
  JOIN users u ON u.id = ac.owner_user_id
  LEFT JOIN LATERAL (
    SELECT e.actor_source, e.actor_subject, e.actor_name
      FROM audit_entries e
     WHERE e.object_type = 'domain' AND e.action = 'domain.create' AND e.object_id = d.first_domain_id
     ORDER BY e.occurred_at, e.id LIMIT 1) ae ON true
  LEFT JOIN users au ON ae.actor_source = 'console' AND au.subject = ae.actor_subject
  LEFT JOIN LATERAL (
    SELECT count(*) AS challenges,
           count(*) FILTER (WHERE (i.withdrawn_at IS NOT NULL OR i.abandoned) AND i.query_count = 0) AS unqueried,
           sum(i.query_count) AS queries
      FROM challenge_interactions i
     WHERE i.alias_id = d.alias_id AND i.published_at >= now() - make_interval(days => ?)) ci ON true
  LEFT JOIN LATERAL (
    SELECT max(i.published_at) AS last_published_at
      FROM challenge_interactions i
     WHERE i.alias_id = d.alias_id) lu ON true`

var staffDomainSorts = map[string]sortSpec{
	"use":   {expr: "challenges", desc: true},
	"last":  {expr: "last_published_at", desc: true},
	"name":  {expr: "names[1]", desc: false},
	"added": {expr: "created_at", desc: true},
}

// staffDomainWhere builds the domains list's filter. The state counts
// (StaffDomainStates) leave out the state, so each count says how many rows
// choosing that state would show, and count the text filter apart (as a
// FILTER), so they can also say how many rows there are with no filter typed.
func staffDomainWhere(f StaffDomainFilter, withState, withQ bool) (where, error) {
	var w where
	if withState {
		clause, err := staffDomainStateClause(f.State)
		if err != nil {
			return where{}, err
		}
		w.add(clause)
	}
	if f.Account != nil {
		w.add("account_id = ?", *f.Account)
	}
	if f.AddedBy != nil {
		// Any domain on the alias created by that person, not only the first:
		// filtering by a person must find the wildcard they added later too.
		w.add(`EXISTS (SELECT 1 FROM domains dm
		                 JOIN audit_entries e ON e.object_type = 'domain' AND e.action = 'domain.create' AND e.object_id = dm.id
		                 JOIN users au ON au.subject = e.actor_subject AND e.actor_source = 'console'
		                WHERE dm.alias_id = v.alias_id AND au.id = ?)`, *f.AddedBy)
	}
	if withQ {
		w.addAll(staffDomainText(f.Q))
	}
	return w, nil
}

func staffDomainStateClause(state string) (string, error) {
	switch state {
	case "":
		return "", nil
	case "active", "waiting", "not-resolving":
		return "state = '" + state + "'", nil
	case "unqueried":
		// Not an activation state: the rows with a publication in the period
		// the certificate authority never asked for.
		return "unqueried > 0", nil
	default:
		return "", fmt.Errorf("%w: state must be active, waiting, not-resolving or unqueried, got %q", ErrStaffInvalid, state)
	}
}

func staffDomainText(q string) (string, []any) {
	return textFilter(q, "array_to_string(names, ' ')", "account_name", "account_slug",
		"project_slug", "coalesce(owner_email, '')", "coalesce(added_name, '')")
}

// StaffDomains lists every challenge name in use across all accounts.
func StaffDomains(ctx context.Context, db *gorm.DB, f StaffDomainFilter) ([]StaffDomainRow, int64, error) {
	if err := CheckStaffPeriod(f.Days); err != nil {
		return nil, 0, err
	}
	order, err := orderBy(f.Sort, staffDomainSorts, "use", "alias_id")
	if err != nil {
		return nil, 0, err
	}
	w, err := staffDomainWhere(f, true, true)
	if err != nil {
		return nil, 0, err
	}

	var rows []StaffDomainRow
	var total int64
	err = CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffDomainRow](tx, staffDomainsBase, []any{f.Days}, w, order, f.Page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff domains: %w", err)
	}
	return rows, total, nil
}

// StaffDomainStateCounts is how many rows of the domains list, under every
// filter but the state, are in each state, and how many had an unqueried
// publication in the period. One query, for the pills above the list that are
// its state filter. Unfiltered is the rows under the fixed filters alone
// (account, addedBy) — no text, no state — so the page can say "0 of 13".
type StaffDomainStateCounts struct {
	Active       int64
	Waiting      int64
	NotResolving int64
	Unqueried    int64
	Unfiltered   int64
}

// StaffDomainStates counts the domains list by state (see
// StaffDomainStateCounts). f.State, f.Sort and f.Page are ignored.
func StaffDomainStates(ctx context.Context, db *gorm.DB, f StaffDomainFilter) (StaffDomainStateCounts, error) {
	var out StaffDomainStateCounts
	if err := CheckStaffPeriod(f.Days); err != nil {
		return out, err
	}
	w, err := staffDomainWhere(f, false, false)
	if err != nil {
		return out, err
	}
	// The text filter is a FILTER on the state counts, not part of the WHERE,
	// so the one aggregate also counts the rows with no text typed.
	q, qArgs := staffDomainText(f.Q)
	if q == "" {
		q = "true"
	}
	args := []any{}
	for i := 0; i < 4; i++ {
		args = append(args, qArgs...)
	}
	args = append(append(args, f.Days), w.args...)
	err = CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Raw(`SELECT count(*) FILTER (WHERE (`+q+`) AND state = 'active') AS active,
		                      count(*) FILTER (WHERE (`+q+`) AND state = 'waiting') AS waiting,
		                      count(*) FILTER (WHERE (`+q+`) AND state = 'not-resolving') AS not_resolving,
		                      count(*) FILTER (WHERE (`+q+`) AND unqueried > 0) AS unqueried,
		                      count(*) AS unfiltered
		                 FROM (`+staffDomainsBase+`) AS v`+w.sql(), args...).Scan(&out).Error
	})
	if err != nil {
		return out, fmt.Errorf("store: staff domain states: %w", err)
	}
	return out, nil
}

// StaffDomain reads one challenge name's row. gorm.ErrRecordNotFound when
// there is no such alias, or it holds no domain.
func StaffDomain(ctx context.Context, db *gorm.DB, aliasID model.ID, days int) (*StaffDomainRow, error) {
	if err := CheckStaffPeriod(days); err != nil {
		return nil, err
	}
	var rows []StaffDomainRow
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Raw("SELECT * FROM ("+staffDomainsBase+") AS v WHERE alias_id = ?", days, aliasID).Scan(&rows).Error
	})
	if err != nil {
		return nil, fmt.Errorf("store: staff domain %s: %w", aliasID, err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("store: staff domain %s: %w", aliasID, gorm.ErrRecordNotFound)
	}
	return &rows[0], nil
}

// StaffSeries is one row's counts per day over a period: Daily[0] is the
// oldest day, Daily[days-1] the last 24 hours, and Previous the count of the
// period before.
type StaffSeries struct {
	Daily    []int64
	Previous int64
}

// StaffDomainSeries is one alias's challenges per day (see StaffSeries).
type StaffDomainSeries = StaffSeries

// seriesBucket is one (row, day) count of a series query: Ago is how many
// whole 24-hour windows before now the events fall in.
type seriesBucket struct {
	Key model.ID
	Ago int
	N   int64
}

// staffSeries runs a series query over the given rows (one page of a list)
// and folds its buckets into one StaffSeries per row. The query selects
// "key", "ago" and "n" over the last 2 × days, its first argument being the
// keys and its second 2 × days. A "day" is a 24-hour window counted back from
// now, not a calendar day, so a series sums to exactly the period's count,
// which uses the same window (now() - days).
func staffSeries(tx *gorm.DB, query string, ids []model.ID, days int) (map[model.ID]StaffSeries, error) {
	out := make(map[model.ID]StaffSeries, len(ids))
	for _, id := range ids {
		out[id] = StaffSeries{Daily: make([]int64, days)}
	}
	if len(ids) == 0 {
		return out, nil
	}
	var rows []seriesBucket
	if err := tx.Raw(query, ids, 2*days).Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, b := range rows {
		s, ok := out[b.Key]
		if !ok {
			continue
		}
		switch {
		case b.Ago < 0:
			s.Daily[days-1] += b.N // "in the future" by clock skew: today
		case b.Ago < days:
			s.Daily[days-1-b.Ago] += b.N
		case b.Ago < 2*days:
			s.Previous += b.N
		}
		out[b.Key] = s
	}
	return out, nil
}

// StaffDomainsSeries reads the per-day challenge series of the given aliases
// (one page of the list) in one query.
func StaffDomainsSeries(ctx context.Context, db *gorm.DB, aliasIDs []model.ID, days int) (map[model.ID]StaffDomainSeries, error) {
	if err := CheckStaffPeriod(days); err != nil {
		return nil, err
	}
	var out map[model.ID]StaffSeries
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		out, err = staffSeries(tx, `SELECT i.alias_id AS key,
		                      floor(extract(epoch FROM (now() - i.published_at)) / 86400)::int AS ago,
		                      count(*) AS n
		                 FROM challenge_interactions i
		                WHERE i.alias_id IN ? AND i.published_at >= now() - make_interval(days => ?)
		                GROUP BY 1, 2`, aliasIDs, days)
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("store: staff domain series: %w", err)
	}
	return out, nil
}

// StaffPublicationRow is one publication at an alias, as staff may see it:
// when, for which names, how it ended and how often it was queried. Never the
// value (nor its digest), the key that published it or the client address
// (D9): they are not selected.
type StaffPublicationRow struct {
	ID             model.ID
	PublishedAt    time.Time
	DomainNames    model.StringArray `gorm:"type:text[]"`
	WithdrawnAt    *time.Time
	Abandoned      bool
	QueryCount     int64
	FirstQueriedAt *time.Time
}

const staffPublicationsBase = `
SELECT i.id, i.published_at, i.domain_names, i.withdrawn_at, i.abandoned, i.query_count, i.first_queried_at
  FROM challenge_interactions i
 WHERE i.alias_id = ?`

// StaffDomainPublications lists one alias's publications, newest first.
func StaffDomainPublications(ctx context.Context, db *gorm.DB, aliasID model.ID, page StaffPage) ([]StaffPublicationRow, int64, error) {
	var rows []StaffPublicationRow
	var total int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffPublicationRow](tx, staffPublicationsBase, []any{aliasID}, where{},
			"published_at DESC, id DESC", page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff publications of %s: %w", aliasID, err)
	}
	return rows, total, nil
}

// --- accounts ----------------------------------------------------------------

// StaffAccountFilter narrows the accounts list.
type StaffAccountFilter struct {
	Days int
	Q    string
	Sort StaffSort
	Page StaffPage
}

// StaffAccountRow is one account with its size and use.
type StaffAccountRow struct {
	ID              model.ID
	Name            string
	Slug            string
	Kind            string
	Suspended       bool
	CreatedAt       time.Time
	OwnerID         model.ID
	OwnerName       string
	OwnerEmail      *string
	Members         int64
	Projects        int64
	Domains         int64
	Challenges      int64
	LastPublishedAt *time.Time
}

const staffAccountsBase = `
SELECT ac.id, ac.name, ac.slug, ac.kind, ac.staff_suspended AS suspended, ac.created_at,
       u.id AS owner_id, u.display_name AS owner_name, u.email AS owner_email,
       (SELECT count(DISTINCT m.user_id) FROM account_members m WHERE m.account_id = ac.id) AS members,
       (SELECT count(*) FROM projects p WHERE p.account_id = ac.id) AS projects,
       (SELECT count(DISTINCT dm.alias_id) FROM domains dm WHERE dm.account_id = ac.id) AS domains,
       (SELECT count(*) FROM challenge_interactions i JOIN aliases a ON a.id = i.alias_id
         WHERE a.account_id = ac.id AND i.published_at >= now() - make_interval(days => ?)) AS challenges,
       (SELECT max(i.published_at) FROM challenge_interactions i JOIN aliases a ON a.id = i.alias_id
         WHERE a.account_id = ac.id) AS last_published_at
  FROM accounts ac
  JOIN users u ON u.id = ac.owner_user_id`

var staffAccountSorts = map[string]sortSpec{
	"use":     {expr: "challenges", desc: true},
	"last":    {expr: "last_published_at", desc: true},
	"name":    {expr: "lower(name)", desc: false},
	"created": {expr: "created_at", desc: true},
	"domains": {expr: "domains", desc: true},
	"members": {expr: "members", desc: true},
}

// StaffAccounts lists every account.
func StaffAccounts(ctx context.Context, db *gorm.DB, f StaffAccountFilter) ([]StaffAccountRow, int64, error) {
	if err := CheckStaffPeriod(f.Days); err != nil {
		return nil, 0, err
	}
	order, err := orderBy(f.Sort, staffAccountSorts, "use", "id")
	if err != nil {
		return nil, 0, err
	}
	var w where
	w.addAll(textFilter(f.Q, "name", "slug", "id::text", "coalesce(owner_email, '')", "owner_name"))

	var rows []StaffAccountRow
	var total int64
	err = CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffAccountRow](tx, staffAccountsBase, []any{f.Days}, w, order, f.Page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff accounts: %w", err)
	}
	return rows, total, nil
}

// StaffAccount reads one account's facts. gorm.ErrRecordNotFound when there is
// no such account.
func StaffAccount(ctx context.Context, db *gorm.DB, id model.ID, days int) (*StaffAccountRow, error) {
	if err := CheckStaffPeriod(days); err != nil {
		return nil, err
	}
	var rows []StaffAccountRow
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Raw("SELECT * FROM ("+staffAccountsBase+") AS v WHERE id = ?", days, id).Scan(&rows).Error
	})
	if err != nil {
		return nil, fmt.Errorf("store: staff account %s: %w", id, err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("store: staff account %s: %w", id, gorm.ErrRecordNotFound)
	}
	return &rows[0], nil
}

// StaffAccountExtra is what an account row says beyond its own columns: its
// challenges per day over the period (across its aliases), and how many of its
// domains — challenge names, the domains list's unit — need a look: not
// resolving now, or with a publication in the period the certificate
// authority never asked for.
type StaffAccountExtra struct {
	Series       StaffSeries
	NotResolving int64
	Unqueried    int64
}

// StaffAccountsExtras reads the extras of the given accounts (one page of the
// list) in two set-based queries, whatever the page size: one for the series,
// one for the domain states.
func StaffAccountsExtras(ctx context.Context, db *gorm.DB, ids []model.ID, days int) (map[model.ID]StaffAccountExtra, error) {
	if err := CheckStaffPeriod(days); err != nil {
		return nil, err
	}
	out := make(map[model.ID]StaffAccountExtra, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	type states struct {
		ID           model.ID
		NotResolving int64
		Unqueried    int64
	}
	var rows []states
	var series map[model.ID]StaffSeries
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		series, err = staffSeries(tx, `SELECT a.account_id AS key,
		                      floor(extract(epoch FROM (now() - i.published_at)) / 86400)::int AS ago,
		                      count(*) AS n
		                 FROM challenge_interactions i
		                 JOIN aliases a ON a.id = i.alias_id
		                WHERE a.account_id IN ? AND i.published_at >= now() - make_interval(days => ?)
		                GROUP BY 1, 2`, ids, days)
		if err != nil {
			return err
		}
		// The same state rule as the domains list, per alias, then counted per account.
		return tx.Raw(`WITH d AS (
		                 SELECT a.account_id, a.id AS alias_id,
		                        max(dm.last_success_at) AS last_success_at, max(dm.last_checked_at) AS last_checked_at
		                   FROM aliases a JOIN domains dm ON dm.alias_id = a.id
		                  WHERE a.account_id IN ?
		                  GROUP BY a.id)
		               SELECT d.account_id AS id,
		                      count(*) FILTER (WHERE d.last_success_at IS NOT NULL AND d.last_checked_at > d.last_success_at) AS not_resolving,
		                      count(*) FILTER (WHERE EXISTS (
		                        SELECT 1 FROM challenge_interactions i
		                         WHERE i.alias_id = d.alias_id AND i.published_at >= now() - make_interval(days => ?)
		                           AND (i.withdrawn_at IS NOT NULL OR i.abandoned) AND i.query_count = 0)) AS unqueried
		                 FROM d GROUP BY d.account_id`, ids, days).Scan(&rows).Error
	})
	if err != nil {
		return nil, fmt.Errorf("store: staff account extras: %w", err)
	}
	for _, id := range ids {
		out[id] = StaffAccountExtra{Series: series[id]}
	}
	for _, r := range rows {
		x := out[r.ID]
		x.NotResolving, x.Unqueried = r.NotResolving, r.Unqueried
		out[r.ID] = x
	}
	return out, nil
}

// StaffAccountsUnfiltered is how many accounts there are, for "0 of 13".
func StaffAccountsUnfiltered(ctx context.Context, db *gorm.DB) (int64, error) {
	var n int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Raw("SELECT count(*) FROM accounts").Scan(&n).Error
	})
	if err != nil {
		return 0, fmt.Errorf("store: staff accounts count: %w", err)
	}
	return n, nil
}

// StaffMemberRow is one person's membership of one account.
type StaffMemberRow struct {
	ID             model.ID // the membership row
	UserID         model.ID
	DisplayName    string
	Email          *string
	Role           *string
	Owner          bool
	JoinedAt       time.Time
	LastSignedInAt *time.Time
}

const staffMembersBase = `
SELECT m.id, u.id AS user_id, u.display_name, u.email, r.name AS role,
       (ac.owner_user_id = u.id) AS owner, m.created_at AS joined_at, u.last_signed_in_at
  FROM account_members m
  JOIN accounts ac ON ac.id = m.account_id
  JOIN users u ON u.id = m.user_id
  LEFT JOIN roles r ON r.id = m.role_id
 WHERE m.account_id = ?`

// StaffAccountMembers lists one account's members, owner first, then by when
// they joined.
func StaffAccountMembers(ctx context.Context, db *gorm.DB, accountID model.ID, page StaffPage) ([]StaffMemberRow, int64, error) {
	var rows []StaffMemberRow
	var total int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffMemberRow](tx, staffMembersBase, []any{accountID}, where{},
			"owner DESC, joined_at ASC, id ASC", page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff members of %s: %w", accountID, err)
	}
	return rows, total, nil
}

// --- people ------------------------------------------------------------------

// StaffUserFilter narrows the people list. Days is the period the changes
// column counts over.
type StaffUserFilter struct {
	Days int
	Q    string
	Sort StaffSort
	Page StaffPage
}

// StaffUserRow is one person known to the service.
type StaffUserRow struct {
	ID             model.ID
	Subject        string
	DisplayName    string
	Email          *string
	CreatedAt      time.Time
	LastSignedInAt *time.Time
	LastChangeAt   *time.Time
	// LastActiveAt is the later of the two: when the person was last seen at
	// all, signing in or changing something.
	LastActiveAt *time.Time
	// Changes is the person's recorded changes in the period.
	Changes      int64
	Accounts     int64
	Owns         int64
	DomainsAdded int64
}

// "Domains added" counts the challenge names (rows of the domains list) holding
// a domain the person created that still exists (D7): a domain added and later
// deleted is no longer in use, and a name with its wildcard is one row, as on
// the domains list.
// "Last active" is greatest() of sign-in and last change, which ignores a
// null: a person who never changed anything is last active at their sign-in.
const staffUsersBase = `
SELECT w.*, greatest(w.last_signed_in_at, w.last_change_at) AS last_active_at FROM (
SELECT u.id, u.subject, u.display_name, u.email, u.created_at, u.last_signed_in_at,
       (SELECT max(e.occurred_at) FROM audit_entries e WHERE e.actor_subject = u.subject) AS last_change_at,
       (SELECT count(*) FROM audit_entries e
         WHERE e.actor_subject = u.subject AND e.occurred_at >= now() - make_interval(days => ?)) AS changes,
       (SELECT count(DISTINCT m.account_id) FROM account_members m WHERE m.user_id = u.id) AS accounts,
       (SELECT count(*) FROM accounts ac WHERE ac.owner_user_id = u.id) AS owns,
       (SELECT count(DISTINCT dm.alias_id) FROM domains dm
          JOIN audit_entries e ON e.object_type = 'domain' AND e.action = 'domain.create' AND e.object_id = dm.id
         WHERE e.actor_subject = u.subject AND e.actor_source = 'console') AS domains_added
  FROM users u) w`

var staffUserSorts = map[string]sortSpec{
	"active":  {expr: "last_active_at", desc: true},
	"changes": {expr: "changes", desc: true},
	"signin":  {expr: "last_signed_in_at", desc: true},
	"name":    {expr: "lower(display_name)", desc: false},
	"domains": {expr: "domains_added", desc: true},
	"change":  {expr: "last_change_at", desc: true},
}

// StaffUsers lists every person known to the service.
func StaffUsers(ctx context.Context, db *gorm.DB, f StaffUserFilter) ([]StaffUserRow, int64, error) {
	if err := CheckStaffPeriod(f.Days); err != nil {
		return nil, 0, err
	}
	order, err := orderBy(f.Sort, staffUserSorts, "active", "id")
	if err != nil {
		return nil, 0, err
	}
	var w where
	w.addAll(textFilter(f.Q, "display_name", "coalesce(email, '')", "subject"))

	var rows []StaffUserRow
	var total int64
	err = CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffUserRow](tx, staffUsersBase, []any{f.Days}, w, order, f.Page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff users: %w", err)
	}
	return rows, total, nil
}

// StaffUser reads one person. gorm.ErrRecordNotFound when there is no such
// person.
func StaffUser(ctx context.Context, db *gorm.DB, id model.ID, days int) (*StaffUserRow, error) {
	if err := CheckStaffPeriod(days); err != nil {
		return nil, err
	}
	var rows []StaffUserRow
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Raw("SELECT * FROM ("+staffUsersBase+") AS v WHERE id = ?", days, id).Scan(&rows).Error
	})
	if err != nil {
		return nil, fmt.Errorf("store: staff user %s: %w", id, err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("store: staff user %s: %w", id, gorm.ErrRecordNotFound)
	}
	return &rows[0], nil
}

// StaffUsersSeries reads the given people's recorded changes per day (one page
// of the list) in one query, keyed by user id.
func StaffUsersSeries(ctx context.Context, db *gorm.DB, ids []model.ID, days int) (map[model.ID]StaffSeries, error) {
	if err := CheckStaffPeriod(days); err != nil {
		return nil, err
	}
	var out map[model.ID]StaffSeries
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		out, err = staffSeries(tx, `SELECT u.id AS key,
		                      floor(extract(epoch FROM (now() - e.occurred_at)) / 86400)::int AS ago,
		                      count(*) AS n
		                 FROM users u
		                 JOIN audit_entries e ON e.actor_subject = u.subject
		                WHERE u.id IN ? AND e.occurred_at >= now() - make_interval(days => ?)
		                GROUP BY 1, 2`, ids, days)
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("store: staff user series: %w", err)
	}
	return out, nil
}

// StaffUsersUnfiltered is how many people the service knows, for "0 of 13".
func StaffUsersUnfiltered(ctx context.Context, db *gorm.DB) (int64, error) {
	var n int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Raw("SELECT count(*) FROM users").Scan(&n).Error
	})
	if err != nil {
		return 0, fmt.Errorf("store: staff users count: %w", err)
	}
	return n, nil
}

// StaffUserAccountRow is one account a person belongs to.
type StaffUserAccountRow struct {
	ID          model.ID // the membership row
	AccountID   model.ID
	AccountName string
	AccountKind string
	Suspended   bool
	Role        *string
	Owner       bool
	JoinedAt    time.Time
}

const staffUserAccountsBase = `
SELECT m.id, ac.id AS account_id, ac.name AS account_name, ac.kind AS account_kind,
       ac.staff_suspended AS suspended, r.name AS role,
       (ac.owner_user_id = m.user_id) AS owner, m.created_at AS joined_at
  FROM account_members m
  JOIN accounts ac ON ac.id = m.account_id
  LEFT JOIN roles r ON r.id = m.role_id
 WHERE m.user_id = ?`

// StaffUserAccounts lists the accounts one person is a member of, owned first.
func StaffUserAccounts(ctx context.Context, db *gorm.DB, userID model.ID, page StaffPage) ([]StaffUserAccountRow, int64, error) {
	var rows []StaffUserAccountRow
	var total int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffUserAccountRow](tx, staffUserAccountsBase, []any{userID}, where{},
			"owner DESC, joined_at ASC, id ASC", page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff accounts of %s: %w", userID, err)
	}
	return rows, total, nil
}

// --- changes -----------------------------------------------------------------

// StaffChangeFilter narrows the cross-account audit trail.
type StaffChangeFilter struct {
	Account *model.ID
	User    *model.ID // resolved to the person's subject
	Domain  *model.ID // an alias: its own entries and those of its domains
	Page    StaffPage
}

// StaffChangeRow is one audit entry WITHOUT its before and after state and
// client address (audit-trail, staff read).
type StaffChangeRow struct {
	ID           model.ID
	OccurredAt   time.Time
	ActorSource  string
	ActorSubject *string
	ActorName    *string
	ActorUserID  *model.ID
	Action       string
	ObjectType   string
	ObjectLabel  string
	ObjectID     *model.ID
	// AliasID is the challenge name the entry is about, when it is about a
	// domain or a challenge name that still exists: where its row links to.
	AliasID     *model.ID
	AccountID   *model.ID
	AccountName *string
	ProjectID   *model.ID
}

// The column list is explicit on purpose: before, after and client_ip are never
// selected, so they cannot reach a response by accident. An API key's entries
// are labelled with the key's identifier, which D9 never returns, so their
// label is withheld here and the action and object type say what happened.
const staffChangesBase = `
SELECT e.id, e.occurred_at, e.actor_source, e.actor_subject, e.actor_name,
       e.action, e.object_type,
       CASE WHEN e.object_type = 'api_key' THEN '' ELSE e.object_label END AS object_label,
       e.object_id, e.account_id, ac.name AS account_name, e.project_id,
       au.id AS actor_user_id,
       CASE e.object_type
         WHEN 'domain' THEN (SELECT dm.alias_id FROM domains dm WHERE dm.id = e.object_id)
         WHEN 'alias' THEN (SELECT dm.alias_id FROM domains dm WHERE dm.alias_id = e.object_id LIMIT 1)
       END AS alias_id
  FROM audit_entries e
  LEFT JOIN accounts ac ON ac.id = e.account_id
  LEFT JOIN users au ON e.actor_source = 'console' AND au.subject = e.actor_subject`

// StaffChanges lists audit entries across accounts, newest first.
func StaffChanges(ctx context.Context, db *gorm.DB, f StaffChangeFilter) ([]StaffChangeRow, int64, error) {
	var w where
	if f.Account != nil {
		w.add("account_id = ?", *f.Account)
	}
	if f.User != nil {
		w.add("actor_subject = (SELECT subject FROM users WHERE id = ?)", *f.User)
	}
	if f.Domain != nil {
		// The alias's own entries, those of its live domains, and those of a
		// domain since deleted that carried one of its names in its account
		// (a deleted domain's id is gone, its label is not).
		w.add(`((object_type = 'alias' AND object_id = ?)
		     OR (object_type = 'domain' AND object_id IN (SELECT dm.id FROM domains dm WHERE dm.alias_id = ?))
		     OR (object_type = 'domain' AND (account_id, object_label) IN
		           (SELECT a.account_id, dm.name FROM aliases a JOIN domains dm ON dm.alias_id = a.id WHERE a.id = ?)))`,
			*f.Domain, *f.Domain, *f.Domain)
	}
	var rows []StaffChangeRow
	var total int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffChangeRow](tx, staffChangesBase, nil, w, "occurred_at DESC, id DESC", f.Page)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff changes: %w", err)
	}
	return rows, total, nil
}

// --- the staff log -----------------------------------------------------------

// StaffReadFilter narrows the staff log.
type StaffReadFilter struct {
	Actor    string    // subject; "" for everybody
	Targeted bool      // only reads about one account, person or domain
	Account  *model.ID // only reads about this account
	User     *model.ID // only reads about this person
	Page     StaffPage
}

// StaffReadRow is one entry of the staff log: several reads shown once (see
// staffReadsBase). The fields are the entry's newest read's; Times and FirstAt
// say how many reads it stands for and since when, Views which views they
// were, oldest first, each once.
type StaffReadRow struct {
	ID                model.ID
	OccurredAt        time.Time
	FirstAt           time.Time
	Times             int64
	Views             model.StringArray `gorm:"type:text[]"`
	ActorSubject      string
	ActorName         string
	View              string
	Params            json.RawMessage `gorm:"type:jsonb"`
	TargetAccountID   *model.ID
	TargetAccountName *string
	TargetUserID      *model.ID
	TargetUserName    *string
	TargetDomainID    *model.ID
	TargetDomainName  *string
	ResultCount       int
}

// StaffReadMergeWindow is how long a pause may be between two reads by one
// member of staff about one account, person or domain for them to stay one
// entry of the log.
const StaffReadMergeWindow = 5 * time.Minute

// staffReadsBase folds the staff log into entries. Every request is one
// staff_reads row (D8), which is right for the record and noise to read, in
// two ways, and each has its own rule:
//
//   - A read about one thing (a target account, person or domain): opening an
//     account writes the account, its Domains tab, then People, then Changes —
//     four rows saying "Ada looked at Internal". Reads by the same staff member
//     about the same target are one entry as long as no pause between two of
//     them is longer than StaffReadMergeWindow; the entry lists the views. Other
//     reads in between (by anybody) do not split it.
//   - A read about nobody in particular (a list): a run of consecutive identical
//     reads — same staff member, view, filter text and state — is one entry, so
//     paging, sorting or changing the period of one list is one line. Any other
//     read in between ends the run (gaps and islands: a run starts where the key
//     differs from the previous row's, newest first).
//
// /*where*/ is the filter's WHERE; entries are formed after it, and paged over.
const staffReadsBase = `
WITH f AS (
  SELECT r.*,
         CASE WHEN r.params->>'domain' ~ '^[0-9a-f-]{36}$' THEN (r.params->>'domain')::uuid END AS target_domain_id,
         (r.target_account_id IS NOT NULL OR r.target_user_id IS NOT NULL OR r.params->>'domain' IS NOT NULL) AS targeted,
         concat_ws('|', r.actor_subject, r.view, r.target_account_id, r.target_user_id,
                   r.params->>'domain', r.params->>'q', r.params->>'state', r.params->>'actor') AS k,
         concat_ws('|', r.actor_subject, r.target_account_id, r.target_user_id, r.params->>'domain') AS tk
    FROM staff_reads r /*where*/
), s AS (
  SELECT f.*,
         CASE WHEN k IS DISTINCT FROM lag(k) OVER (ORDER BY occurred_at DESC, id DESC) THEN 1 ELSE 0 END AS starts,
         CASE WHEN lag(occurred_at) OVER (PARTITION BY targeted, tk ORDER BY occurred_at DESC, id DESC) - occurred_at
                   <= make_interval(secs => /*window*/) THEN 0 ELSE 1 END AS tstarts
    FROM f
), g AS (
  SELECT s.id, s.occurred_at, s.view,
         CASE WHEN targeted
              THEN 't|' || tk || '|' || sum(tstarts) OVER (PARTITION BY targeted, tk ORDER BY occurred_at DESC, id DESC)
              ELSE 'u|' || sum(starts) OVER (ORDER BY occurred_at DESC, id DESC) END AS run
    FROM s
), runs AS (
  SELECT (array_agg(id ORDER BY occurred_at DESC, id DESC))[1] AS id,
         count(*) AS times, min(occurred_at) AS first_at,
         array_agg(view ORDER BY occurred_at, id) AS views
    FROM g GROUP BY run
)
SELECT r.id, r.occurred_at, runs.first_at, runs.times, runs.views, r.actor_subject, r.actor_name,
       r.view, r.params,
       r.target_account_id, ac.name AS target_account_name,
       r.target_user_id, u.display_name AS target_user_name,
       r.target_domain_id,
       (SELECT dm.name FROM domains dm WHERE dm.alias_id = r.target_domain_id
         ORDER BY (dm.name LIKE '*.%'), dm.name LIMIT 1) AS target_domain_name,
       r.result_count
  FROM runs
  JOIN f r ON r.id = runs.id
  LEFT JOIN accounts ac ON ac.id = r.target_account_id
  LEFT JOIN users u ON u.id = r.target_user_id`

// StaffReads lists the staff log, newest first, one entry per run of
// identical reads.
func StaffReads(ctx context.Context, db *gorm.DB, f StaffReadFilter) ([]StaffReadRow, int64, error) {
	var w where
	if f.Actor != "" {
		w.add("r.actor_subject = ?", f.Actor)
	}
	if f.Targeted {
		w.add("(r.target_account_id IS NOT NULL OR r.target_user_id IS NOT NULL OR r.params->>'domain' IS NOT NULL)")
	}
	if f.Account != nil {
		w.add("r.target_account_id = ?", *f.Account)
	}
	if f.User != nil {
		w.add("r.target_user_id = ?", *f.User)
	}
	base := strings.Replace(staffReadsBase, "/*where*/", w.sql(), 1)
	base = strings.Replace(base, "/*window*/", fmt.Sprint(int(StaffReadMergeWindow/time.Second)), 1)
	var rows []StaffReadRow
	var total int64
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		var err error
		rows, total, err = pagedList[StaffReadRow](tx, base, w.args, where{}, "occurred_at DESC, id DESC", f.Page)
		return err
	})
	for i := range rows {
		rows[i].Views = distinctInOrder(rows[i].Views)
	}
	if err != nil {
		return nil, 0, fmt.Errorf("store: staff log: %w", err)
	}
	return rows, total, nil
}

// distinctInOrder keeps each value's first occurrence.
func distinctInOrder(xs model.StringArray) model.StringArray {
	seen := map[string]bool{}
	out := model.StringArray{}
	for _, x := range xs {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	return out
}

// RecordStaffRead appends one row to the staff log. Call it on the transaction
// the read ran in, so a read nobody can be shown to have made is not served
// (D8).
func RecordStaffRead(ctx context.Context, tx *gorm.DB, r *model.StaffRead) error {
	if r.OccurredAt.IsZero() {
		r.OccurredAt = time.Now().UTC()
	}
	if r.ActorGroups == nil {
		r.ActorGroups = model.StringArray{}
	}
	if len(r.Params) == 0 {
		r.Params = json.RawMessage(`{}`)
	}
	if err := tx.WithContext(ctx).Create(r).Error; err != nil {
		return fmt.Errorf("store: record staff read: %w", err)
	}
	return nil
}
