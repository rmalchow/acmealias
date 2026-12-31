## Context

The proposal explains what the owner asked for and why the three foundations — who is staff, a
working staff sign-in, an audited cross-account read — are missing. This document explains how each
is built, what was rejected, and where every number on every screen comes from.

Vocabulary used below, each explained once more where it first matters:

- **Customer console / staff console** — `frontend/projects/console` at `console.localhost`, and
  `frontend/projects/admin` at `admin.localhost`. One Go process serves both; the request's `Host`
  header decides which Angular bundle is returned (`backend/internal/webui/webui.go`), so a
  customer's browser never downloads the staff bundle.
- **Plane** — which of the two surfaces a request or a session belongs to. "Tenant plane" in
  `staff-plane` means the same thing as "customer" here.
- **Groups claim** — the list of group names in the identity token the identity provider issues at
  sign-in, recorded verbatim in `sessions.groups` (a PostgreSQL `text[]`).
- **Row-level security (RLS)** — the database rule on every tenant table that hides rows of other
  accounts. `store.CrossAccount(ctx, db, fn)` lifts it for one transaction by setting
  `app.cross_account = on`; every policy reads that through the SQL function `cross_account_read()`.
- **Alias / challenge name** — when a customer adds `shop.example.com`, the service creates an
  *alias*: a label under our own zone that the customer's `_acme-challenge.shop.example.com` CNAME
  points at. Their ACME client (the program that renews certificates, e.g. lego or certbot)
  *publishes* a TXT value there through our API, the certificate authority *queries* it over DNS,
  and the client *withdraws* it. A domain and its wildcard counterpart (`shop.example.com` and
  `*.shop.example.com`) share one alias, because both are validated at the same
  `_acme-challenge.shop.example.com` name.
- **Challenge interaction** — one row of `challenge_interactions`, written per published TXT value:
  `published_at`, `query_count` (DNS queries answered for it), `first_queried_at`,
  `last_queried_at`, `withdrawn_at`, `abandoned`, `alias_id`, `project_id`, `domain_names`. The
  usage-reporting spec calls one such row a **challenge attempt**.

### A walkthrough of the finished slice

`admin@example.com` is in the development identity provider's groups `acme-admin`,
`picoidp Admins` and — after this change — `acmealias-admins`. Nothing is configured beyond the
defaults, so `staff.admin_groups` is `["acmealias-admins"]`.

1. She opens `http://console.localhost`. The console asks `GET /api/v1/me` and gets, among the
   existing fields:

   ```json
   { "subject": "4f1c…", "displayName": "Admin Example",
     "groups": ["acme-admin", "acmealias-admins", "picoidp Admins"],
     "staff": true, "staffConsoleUrl": "http://admin.localhost" }
   ```

   `user@example.com`, whose groups are `["acme-read-only"]`, gets `"staff": false,
   "staffConsoleUrl": null`.
2. Her avatar menu now has a **Staff console** item above the theme toggle; the account switcher
   has the same item under "All accounts". She clicks it; `http://admin.localhost` opens in a new
   tab.
3. The staff console asks `GET /api/admin/me`. There is no cookie for `admin.localhost` yet
   (cookies are host-only), so it answers 401 and the console shows the shared signed-out screen.
   "Sign in" goes to `/api/admin/auth/login`, which starts the **staff** OIDC client's flow
   (`picoalias-admin`). picoidp admits her because the staff application is bound to
   `acmealias-admins`, and — since she is already signed in at picoidp from step 1 — asks for no
   password. The browser returns to `http://admin.localhost/api/admin/auth/callback`; the service
   writes a `sessions` row with `plane = 'staff'` and her groups, sets the `picoalias_staff_session`
   cookie on `admin.localhost`, and redirects to `/`.
4. `GET /api/admin/me` now answers `{"staff": true, …}` and the console opens the Domains screen,
   which asks:

   ```
   GET /api/admin/domains?days=30&sort=use&dir=desc&limit=25&offset=0
   X-Total-Count: 1
   ```

   One row comes back, for the development seed's `demo` project (D10 shows the full shape): the
   names `demo.example.com` and `*.demo.example.com` on one row because they share one alias, the
   account and project they belong to, "Added by: command line" because `scripts/seed.sh` created
   them with `adminctl`, and the number of challenges the development load balancer published in
   the last 30 days.
5. In the same database transaction as that read, one row is appended to `staff_reads`:
   `actor_subject = '4f1c…'`, `view = 'domains'`,
   `params = {"days":30,"sort":"use","dir":"desc","limit":25,"offset":0}`, `result_count = 1`.
   Any staff member can see it on the Staff log screen.
6. She clicks the account name; the account screen shows its owner, members and recent changes.
   Each tab's request writes its own `staff_reads` row with `target_account_id` set.

Had `PICOALIAS_STAFF_ADMIN_GROUPS` been set to `ops`, steps 1–2 would show her no link, and if she typed
`admin.localhost` anyway, step 4 would show the refusal screen: signed in as Admin Example, the
identity provider sent `acme-admin`, `acmealias-admins`, `picoidp Admins`; staff access needs
`ops`; one button, Sign out.

### Constraints

1. **Read-only.** Nothing in this slice changes data other than the session rows and the staff log.
2. **No path through the tenant evaluator.** Staff code does not call `authz.Can`/`PermittedOn`;
   a bug in tenant permissions must not widen or narrow what staff see (the reason `staff-plane`
   gives for two planes, which still holds).
3. **Self-hosted proportions.** The people running the service are the organisation whose users
   and domains these are. Controls are sized for that: every look is recorded, nobody is asked for
   a reason.
4. **No money words** (`remove-payment-self-host`), and personal versus team means only how people
   collaborate.

## Goals / Non-Goals

**Goals:**

- One list, `staff.admin_groups`, decides who is staff; one tier.
- Staff sign in to the staff console through the staff OIDC client, and a staff session and a
  customer session cannot stand in for each other.
- Staff members find the staff console from the customer console; nobody else learns it exists.
- Staff see, across all accounts: domains in use with owner, adder and use; accounts; people; the
  audit trail without its payloads; and each other's reads.
- Every staff data read is recorded before it is served.

**Non-Goals:**

- Any staff action that changes data: suspension, blocklists, ending sessions, ownership repair
  (`staff-plane`).
- Support access into an account's contents (nodes, keys, verification) and time-boxed access
  grants (`staff-plane` S3).
- Per-permission staff roles.
- Showing staff reads to the accounts that were read (open question 1: the owner decided they are
  not shown).
- Charts or trends over `project_daily_stats`.
- A link from the staff console back to the customer console (the customer console's tab is still
  open; the D5 link opens a new one).

## Decisions

### D1. One setting, one tier: `staff.admin_groups`

```yaml
# config.yaml
staff:
  host: '${PICOALIAS_STAFF_HOST:}'
  # Identity-provider groups whose members are staff. A session is staff when the
  # groups claim it was signed in with names at least one of these.
  admin_groups: '${PICOALIAS_STAFF_ADMIN_GROUPS:acmealias-admins}'
  oidc: …
```

In Go: `staffBlock` gains `AdminGroups []string \`koanf:"admin_groups"\``, default
`["acmealias-admins"]`; the env table gains
`{"PICOALIAS_STAFF_ADMIN_GROUPS", "staff.admin_groups", kindList}`; `Config` gains
`StaffAdminGroups []string`, rendered by the redacted effective-configuration endpoint like every
other non-secret setting.

The predicate lives in `internal/authz`, beside nothing else from the tenant model:

```go
// IsStaff reports whether a session's recorded groups name any configured admin group.
func IsStaff(groups, adminGroups []string) bool
```

Comparison is exact and case-sensitive, on the values as recorded — which are already stripped of
`PICOALIAS_OIDC_GROUP_PREFIX` by `oidcauth.Groups`. So with a Keycloak full-path claim
`/acme/acmealias-admins` and the prefix `/acme/`, the recorded group is `acmealias-admins` and it
matches. Duplicate and blank entries in the setting are ignored; an empty list makes `IsStaff`
false for everybody, and the service logs one warning at start-up when a staff host is configured
with no admin groups.

**Why the default is a real group name rather than empty.** The owner named it. It also means a
fresh deployment's staff console works the moment somebody puts themselves into
`acmealias-admins` at the identity provider, which is the same place they would have to go anyway.
The risk — an identity provider where ordinary users can create or join groups by themselves — is
a property of that identity provider's configuration, and the setting exists to point at a group
the operator controls.

**Rejected: `staff-plane`'s seven permissions mapped from seven group settings.** It was designed
for a commercial operator with support, billing and abuse desks. A self-hosted deployment has a
handful of administrators who do all of it; seven settings that are always set to the same group
are seven chances to get one wrong. If a second tier is ever needed it is added beside this one
(proposal, "How staff-plane must later be adjusted").

**Rejected: reusing `acme-admin`.** It is the group the development identity provider already
restricts the staff application to, and it would need no blueprint change. But `acme-admin` is a
leftover of the removed role mapping, carries the old `acme-` product prefix, and the owner chose
`acmealias-admins`.

**Rejected: a list of staff people stored in the database.** "Membership is rows we write, not
claims we read" is how *account* membership works, for good reason: an account is ours to model.
Who administers the deployment is the organisation's decision and already lives in its identity
provider; a second list would drift from it and needs its own bootstrap (who adds the first
staff member?).

### D2. Staff is decided per request, from the groups recorded at sign-in

The session row records the groups claim once, at sign-in. Every staff request computes
`IsStaff(session.Groups, cfg.StaffAdminGroups)` again; nothing is stored on the session.

Consequences, which match how `identity-and-roles` already describes group changes:

- Changing `PICOALIAS_STAFF_ADMIN_GROUPS` takes effect at restart, for every existing session.
- Removing somebody from `acmealias-admins` at the identity provider takes effect at their next
  sign-in, bounded by `staff.session_max_lifetime` (2 hours by default; see open question 3). Ending their sessions is
  the immediate lever. Today only the person can do that from the console; for anybody else it is a
  `DELETE FROM sessions WHERE subject = …` by the operator, until `staff-plane` adds ending other
  people's sessions as a staff action (the comment in `admin_sessions.go` already reserves it).

**Rejected: a `staff` boolean written on the session at sign-in.** It would survive a
configuration change, which is the one lever an operator has for "nobody is staff any more, now".

**Rejected: asking the identity provider on every request.** The service keeps no access or
refresh token (`identity-and-roles`: "Tokens obtained from the provider SHALL NOT be exposed" and
none is stored beyond the logout hint), and a staff console that stops working when the identity
provider is slow is a worse trade than a two-hour bound.

### D3. Staff sign in through the staff client, and sessions know their plane

```
admin.localhost/api/admin/auth/login     → staff client (picoalias-admin) authorization request
admin.localhost/api/admin/auth/callback  → verify, write sessions(plane='staff'), cookie picoalias_staff_session
admin.localhost/api/admin/auth/logout    → end session; GET redirects like /api/v1/auth/logout
```

`internal/oidcauth.Service` gains a second `oauth2.Config` built from
`StaffOIDCClientID`/`Secret`/`RedirectURL` against the same groups claim, and the same issuer unless `PICOALIAS_STAFF_OIDC_ISSUER` names the staff application's own (see Implementation notes) (the shared
`OIDCClient` type in `schema.go` was made for exactly this). The identity token is validated with
the **staff client id as audience**, so a token minted for `picoalias-console` is refused here,
which is the separation `public-edition` U12 rests on.

Three things differ from a customer sign-in:

1. The session row carries **`plane = 'staff'`** (new column, `text not null default 'console'`,
   check `plane in ('console','staff')`). The cookie is **`picoalias_staff_session`**, not
   `picoalias_session`. `Authenticate` reads the cookie of the plane it is asked for and refuses a row of
   the other plane. So `/api/v1/**` refuses a staff session and `/api/admin/**` refuses a customer
   session, even if somebody copies a cookie value by hand, and even in a deployment where both
   surfaces end up on one host behind a proxy.
2. **No user row and no personal account** are created. `createSession` for the console
   materializes a personal account on first sign-in ("a user has one because they are a user");
   signing in to the staff console is not a customer arriving, and an administrator who only ever
   uses the staff console should not appear in the People list with an empty personal account.
3. A non-staff person still gets a session, so the staff console can show *who* was refused (D11,
   the refusal screen). Every staff endpoint except `me` and `auth/*` refuses that session with 403.

The whole `/api/admin/**` tree answers only when the request's host is `PICOALIAS_STAFF_HOST`; on any
other host, or when no staff host is configured, it keeps today's 404. That is the same rule
`webui.Handler` uses to choose the bundle, so the staff API and the staff UI are reachable on the
same hostname and nowhere else.

**Rejected: one session shared by both hostnames** (a cookie with `Domain=` covering both). It
needs the two hosts under one registrable domain, which `console.localhost`/`admin.localhost` are
not, and it would make a customer-console session usable on the staff API, so any script running in
the customer console's origin — an XSS bug, a malicious browser extension scoped to it — could call
staff endpoints.

**Rejected: staff endpoints under `/api/v1` with a staff check.** Same reason, plus it puts
staff-only routes one forgotten annotation away from the public `openapi.yaml` (the reason
`/api/admin/**` is a separate tree, per the comment in `admin.go`).

**Rejected: refusing non-staff at the callback.** The person would land on an error from the
callback URL with no name and no groups shown, and an operator debugging "why am I not staff"
would have nothing to read. The refusal screen is the diagnostic `oidcauth.Groups`' comment
promises: "visible to the user and cannot grant anything".

### D4. `/api/v1/me` says whether the caller is staff, and where to go

`meView` gains:

```go
Staff           bool    `json:"staff"`
StaffConsoleURL *string `json:"staffConsoleUrl"`
```

`staff` is `IsStaff(session.Groups, cfg.StaffAdminGroups)`. `staffConsoleUrl` is set only when
`staff` is true **and** a staff host is configured, and is the *origin* (scheme, host, port) of
`PICOALIAS_STAFF_OIDC_REDIRECT_URL` — `http://admin.localhost` in development,
`https://admin.example.com` in the example stacks. Configuration validation refuses a staff host
whose staff redirect URL is on a different host, so the two cannot disagree.

**Rejected: a new `staff.console_url` setting.** One more value to keep equal to two that already
exist.

**Rejected: building it from `PICOALIAS_STAFF_HOST` and the request's scheme.** Behind a TLS-terminating
proxy the service sees `http` for an `https` site.

**Rejected: returning the staff URL to everybody.** It tells every customer where the staff surface
is. The development blueprint already removed the staff application's tile from customers'
picoidp dashboard for that reason (comment above the `app-admin` policy binding).

### D5. Two menu items, and nothing for anybody else

In `frontend/projects/console/src/app/app.component.html`, the user menu gains, between the
"who this is" block and the theme toggle:

```
┌──────────────────────────┐
│ Admin Example            │
│ [owner]                  │
├──────────────────────────┤
│ ⛨ Staff console          │   ← only when me.staffConsoleUrl
├──────────────────────────┤
│ ☾ Dark mode              │
├──────────────────────────┤
│ ⇥ Sign out               │
└──────────────────────────┘
```

and `account-switcher.component.ts` gains the same item after "Add a team account", behind a
separator. Both are `<a role="menuitem" [href]="url" target="_blank" rel="noopener">` with a
new `shield` icon added to the kit (`shared/src/kit/icons.ts` has none yet) and the label; no other
text.

**New tab, because a staff member works with both open** (`redesign-ui-idp-kit` D7 gives the same
reason for the violet accent), and the staff console needs its own sign-in on first visit.

**Rejected: a sidebar navigation item.** The customer sidebar is about the selected account
(Projects, Audit, Settings); the staff console is not part of any account, and a nav item that
does not follow the account would be the only one.

**Rejected: a disabled item with a lock for non-staff.** It advertises the staff surface to every
customer, which D4 just avoided.

### D6. The staff API tree: GET only, staff only, cross-account by construction

```go
// internal/httpapi/staff.go
st := e.Group("/api/admin", a.staffHostOnly(), a.opts.Auth.CSRF())
st.GET("/auth/login", …); st.GET("/auth/callback", …)
st.GET("/auth/logout", …); st.POST("/auth/logout", …)

sess := st.Group("", a.opts.Guard.StaffSession())      // plane='staff' session, 401 otherwise
sess.GET("/me", a.staffMe)

staff := sess.Group("", a.opts.Guard.Staff(cfg))       // IsStaff, 403 otherwise
staff.GET("/domains", a.staffDomains)
staff.GET("/accounts", a.staffAccounts)
staff.GET("/accounts/:id", a.staffAccount)
staff.GET("/accounts/:id/members", a.staffAccountMembers)
staff.GET("/users", a.staffUsers)
staff.GET("/users/:id", a.staffUser)
staff.GET("/users/:id/accounts", a.staffUserAccounts)
staff.GET("/changes", a.staffChanges)
staff.GET("/reads", a.staffReads)
st.Any("/*", notFound)                                   // unknown staff path: JSON 404, as today
```

Unlike the customer routes, the authorization *is* route middleware here, because there is one
question ("is this a staff session?") and no object to evaluate it against. A test walks Echo's
route table and fails if any `/api/admin/` route other than `POST /api/admin/auth/logout` uses a
method other than GET, or is registered outside the `staff` group (except `me` and `auth/*`).

The queries live in one file, `internal/store/staff.go`, every function wrapped in
`store.CrossAccount` and named `Staff…` so a reviewer can find every cross-account read by
grepping one prefix. They take no `Scope`.

**Rejected: `staff-plane`'s `ScopeForStaffAccess` per account.** That mechanism admits one staff
member into one account's own queries, which is right for *entering* an account later. A list of
every domain is not one account's read repeated N times; building N scopes to union them would be
CrossAccount with extra steps.

### D7. What every number is, and where it comes from

The owner's three questions are *what domains are used*, *by who*, *how often*. Each column of each
screen answers one of them from a table that really holds it:

| Shown as | Meaning | Source |
| --- | --- | --- |
| Domain names | the names on one alias, e.g. `demo.example.com` + `*.demo.example.com` | `domains.name` grouped by `domains.alias_id` |
| State | `active`, `waiting` (delegation never seen), `not resolving` (seen once, last check failed) | `domains.last_success_at`, `domains.last_checked_at` — the same rule as the customer console's `activationChip` |
| Account, kind, suspended | where it lives | `accounts.name`, `accounts.kind`, `accounts.staff_suspended` |
| Project | which project | `projects.slug`, `projects.name` |
| Owner | the account's owner | `accounts.owner_user_id` → `users.display_name`, `users.email` |
| Members | how many people share the account | `count(account_members)` per account (distinct `user_id`) |
| Added by | who created the domain | the `audit_entries` row with `object_type = 'domain'`, `action = 'domain.create'`, `object_id = domains.id`: `actor_name` for `actor_source = 'console'`, "command line" for `cli`, "service" for `system`, "—" when no row exists |
| Challenges | challenge attempts in the period | `count(*)` of `challenge_interactions` with that `alias_id` and `published_at >= now() - days` |
| Unqueried | of those, how many the certificate authority never asked for | same rows with `withdrawn_at is not null and query_count = 0` |
| Queries | DNS queries answered for them | `sum(query_count)` over the same rows |
| Last use | the latest publication at all | `max(published_at)` for the alias, no period |
| Domains (account, person) | live count of challenge names — the same unit as the Domains list's rows | `count(DISTINCT domains.alias_id)` per account; per person, the distinct aliases holding a domain their `domain.create` audit row created that still exists |
| How often (per day) | challenges per 24 hours over the period, oldest first, and the period before's total | `challenge_interactions` of the page's aliases since `now() - 2 × days`, bucketed by `floor((now() - published_at) / 1 day)` |
| State counts | rows per state under the other filters, and rows with an unqueried challenge | one `count(*) FILTER (…)` over the same filtered rows, sent as `X-State-Counts` |
| Last sign-in | the person's latest sign-in to the customer console | new column `users.last_signed_in_at`, written by `createSession` |
| Last change | the person's latest recorded change | `max(audit_entries.occurred_at)` where `actor_subject = users.subject` |

`period` is `days` ∈ {7, 30, 90}, default 30; anything else is a 400. "Last use" deliberately
ignores the period, so a domain with zero challenges in 30 days still says *when* it was last used.

**Worked example.** A certbot renewal of `demo.example.com` and `*.demo.example.com` publishes two
TXT values at the one alias within a second, Let's Encrypt queries each from several vantage points,
and certbot withdraws both. That is two `challenge_interactions` rows with, say, `query_count` 4
and 3. The Domains row says **2 challenges**, **7 queries**, **0 unqueried**, last use *today*.
If certbot then crashes before withdrawing a third value and nobody queries it, the sweep closes
it with `abandoned = true`; the row then says 3 challenges and **1 unqueried**, shown as a warning
pill, which is the first thing worth asking a customer about.

**Why challenge attempts and not "renewals".** `internal/reporting.GroupIssuances` merges
overlapping publications into one *issuance attempt*, which would show 1 instead of 2 above and is
closer to "one certificate". But it is computed in Go over the rows, so a list sorted by use across
every alias would have to load every row of the period. Challenge attempts are exact, sortable in
SQL, and named so (`usage-reporting`: "Reported quantities are challenge and issuance attempts,
never certificates"). The column header says "Challenges", not "Renewals".

**Why nothing comes from `project_daily_stats`.** That table holds one row per project per day with
`domain_count` and `alias_count`: how *big* a project was, written by the daily snapshot so trends
survive after interaction rows age out. It says nothing about *use*, and today's size is exact in
the live tables. A trend line per account is a reasonable later addition; it is not part of
"which domains are used, how often".

**Why "Added by" comes from `audit_entries` and not a new `domains.created_by` column.** The audit
row already exists for every domain created since the audit trail was introduced, is append-only,
and records the CLI and the service as actors too; a new column would be null for every existing
domain. The lookup is one indexed probe per row on the page
(`audit_entries_object_idx (object_type, object_id)`).

**Retention caveat.** `challenge.interaction_retention` defaults to 0 (keep forever). An operator
who sets it, say to 180 days, also bounds "Last use": an alias unused for longer than the retention
shows "—". The 90-day period stays within any sensible retention.

**One row per alias, not per domain.** A domain and its wildcard counterpart share one alias, so
they share one state, one CNAME and one interaction history. Listing them as two rows would show
the same numbers twice and make totals lie. The row carries all its names; the first is shown in
full and the rest as a `+1` pill with the names in a tooltip. Filters match any of the names.
`X-Total-Count` counts rows (aliases).

**Why `users.last_signed_in_at` is a new column.** `sessions` rows are deleted when they expire
(`store.DeleteExpiredSessions`), so the latest session's `created_at` forgets a person after eight
hours. One nullable timestamp written at each customer sign-in is the smallest fact that answers
"is this person still around?". Before the migration it is null for everybody and reads "—".

### D8. Every staff read is recorded in `staff_reads`, before it is served

```sql
CREATE TABLE staff_reads (
  id                uuid        PRIMARY KEY DEFAULT uuidv7(),
  occurred_at       timestamptz NOT NULL DEFAULT now(),
  actor_subject     text        NOT NULL,
  actor_name        text        NOT NULL,
  actor_groups      text[]      NOT NULL,
  view              text        NOT NULL,  -- 'domains','accounts','account','account-members',
                                           -- 'users','user','user-accounts','changes','reads'
  params            jsonb       NOT NULL,  -- filters, sort, period, limit, offset as received
  target_account_id uuid        NULL,      -- set when the read is about one account
  target_user_id    uuid        NULL,      -- set when the read is about one person
  result_count      integer     NOT NULL,  -- rows returned on this page
  request_id        text        NULL
);
-- append-only, exactly like audit_entries: a statement trigger refuses UPDATE, DELETE, TRUNCATE
```

No row-level security: it is not tenant data, and no `/api/v1` route reads it. No client IP: the
staff member is identified by subject, and storing their address adds personal data that answers
nothing the subject does not.

Each staff data handler runs its query and the insert in **one `CrossAccount` transaction**. If the
insert fails, the transaction fails and the client gets a 500 with no data. That mirrors
`audit-trail`'s "Failed entry fails the change": a read nobody can be shown to have made is not
served. `/me` and `auth/*` record nothing (they return only the caller's own identity).

Paging through the Domains list four pages deep writes four rows. That is intended: each page is
something somebody looked at. With a handful of staff, this is hundreds of rows a month.

**Rejected: rows in `audit_entries`.** That table answers "what changed in an account", is read by
account members through a filter on `account_id`, and is sized for changes. Staff reads have no
single account (the Domains list spans all), are not changes, and would bury the changes the trail
exists to find. `staff-plane` S6 reached the same conclusion.

**Rejected: log lines.** Not queryable from the staff console, rotated away, and not append-only.

**Rejected: one summary row per staff session.** "Admin looked at things on Tuesday" loses which
account or person was looked at, which is the only part anybody will ever ask about.

**Rejected: showing these reads to the accounts concerned, now.** In a self-hosted deployment the
staff are the organisation's own administrators and the members are colleagues; whether "an
administrator viewed this account" belongs in their audit trail is a policy choice for the owner
(open question 1 — decided: not shown), and adding it later needs only a read of this table.

### D9. What staff never see, and why the controls stop there

| Never returned by `/api/admin/**` | Why |
| --- | --- |
| challenge values (`challenges.value`) | a live secret for the duration of a validation |
| API keys, their identifiers, networks, notes | credentials and customer-written free text; "which key published" is not asked |
| node addresses (`lb_nodes.ipv4/ipv6`) | infrastructure detail, not activity |
| `challenge_interactions.client_ip`, `audit_entries.client_ip` | personal data; no screen needs it |
| `audit_entries.before` / `after` | full object state; the action and label answer "who did what" |
| session ids, logout hints, invitation tokens | credentials |

The handlers build response structs field by field from an allowlist; a test serializes every
staff response from a seeded database and fails if any of the columns above appear.

**Proportionate, not maximal.** `staff-plane` adds friction — a stated reason, an expiry — before
anyone sees inside an account. That is right for its contents (keys, nodes, verification), and it
was designed for strangers' data on a commercial host. This slice shows metadata about the
organisation's own users and domains to the organisation's own administrators, with every look
recorded and visible to every other administrator. Asking for a reason before each list would be
friction nobody reads.

### D10. The endpoint shapes

Common to every list: `limit` (default 25, max 200, over max is a 400 as in `readPage`), `offset`,
`q` (free text, below), `sort` and `dir` (`asc`|`desc`; each sort key has a default direction),
`X-Total-Count`. Every sort ends with the row id as a tie-breaker, so pages are stable.

**`q` semantics** (from `staff-plane` S17, which reasoned it through): split on whitespace; every
part must be a case-insensitive substring of at least one of the view's fields; parts are ANDed, so
typing more never returns more.

`GET /api/admin/me`

```json
{ "subject": "4f1c…", "displayName": "Admin Example",
  "groups": ["acme-admin", "acmealias-admins", "picoidp Admins"],
  "staff": true, "adminGroups": ["acmealias-admins"],
  "signedInAt": "2026-12-09T09:12:00Z", "expiresAt": "2026-12-09T17:12:00Z" }
```

`adminGroups` is sent to non-staff staff-plane sessions too, so the refusal screen can say what is
needed; only somebody admitted by the identity provider to the staff application ever reaches it.

`GET /api/admin/domains` — `q` fields: domain names, account name, account slug, project slug,
owner email, adder name. Filters: `days`, `state` (`active`|`waiting`|`not-resolving`),
`account` (id), `addedBy` (user id). `sort`: `use` (desc, default), `last` (desc), `name` (asc),
`added` (desc).

```json
[{
  "id": "0190…",                        // alias id
  "names": ["demo.example.com", "*.demo.example.com"],
  "state": "active",
  "createdAt": "2026-11-02T10:00:00Z",
  "account": { "id": "0190…", "name": "Admin Example", "kind": "personal", "suspended": false },
  "project": { "id": "0190…", "slug": "demo", "name": "Demo Project" },
  "owner":   { "id": "0190…", "displayName": "Admin Example", "email": "admin@example.com" },
  "addedBy": { "source": "cli", "userId": null, "displayName": null },
  "use": { "days": 30, "challenges": 12, "unqueried": 0, "queries": 41,
           "lastPublishedAt": "2026-12-09T08:01:12Z" }
}]
```

`GET /api/admin/accounts` — `q` fields: name, slug, id, owner email, owner name. `sort`: `use`
(default), `last`, `name`, `created`, `domains`, `members`. Row: `id, name, slug, kind, suspended, createdAt, owner{…},
members, projects, domains, use{days, challenges, lastPublishedAt}`.

`GET /api/admin/accounts/:id` — the same fields for one account. `…/members`: paged rows of
`user{id, displayName, email}, role (name or null), owner (bool), joinedAt, lastSignedInAt`.

`GET /api/admin/users` — `q` fields: name, email, subject. `sort`: `signin` (desc, default),
`name`, `domains`, `change`. Row: `id, displayName, email, createdAt, lastSignedInAt,
lastChangeAt, accounts (count), owns (count), domainsAdded`.

`GET /api/admin/users/:id` — the same for one person. `…/accounts`: paged rows of
`account{id, name, kind, suspended}, role, owner, joinedAt`.

`GET /api/admin/changes` — filters `account` (id) and `user` (id, resolved to its subject); no
`q`; newest first, no `sort`. Row: `id, occurredAt, actor{source, subject, displayName}, action,
objectType, objectLabel, account{id, name} | null, projectId`.

`GET /api/admin/reads` — filter `actor` (subject); newest first. Row: `id, occurredAt,
actor{subject, displayName}, view, params, targetAccount{id, name} | null,
targetUser{id, displayName} | null, resultCount`.

A detail endpoint addressed by an unknown id answers 404, and a malformed id 400, as the customer
routes do.

### D11. The staff console's screens

Built on the shared shell and kit (`redesign-ui-idp-kit`): sidebar navigation, page head with its
four fixed rows, `table.kit-table`, `OffsetPaging<T>` and `app-pager`, `kit-pill` with the
`--tone-*` colours. New components go in `frontend/projects/shared` unless only the staff console
could use them (`staff-plane` S16): the domains table is one component, `app-staff-domains-table`,
used by the Domains screen, the account's Domains tab and the person's Domains tab.

Sidebar: **Domains** (start screen), **Accounts**, **People**, **Staff log**.

**Domains**

```
Staff › Domains
Domains                                                     page head, rows never empty
1 in use · last 30 days
[ Filter…                         ] [ All states ▾ ] [ 7d | 30d | 90d ]
┌────────────────────────┬──────────────────────┬──────────────┬────────────┬──────────┬────────────┐
│ Domain                 │ Account              │ Added by     │ Challenges▾│ Last use │ State      │
├────────────────────────┼──────────────────────┼──────────────┼────────────┼──────────┼────────────┤
│ demo.example.com [+1]  │ Admin Example [pers.]│ command line │   12  · 41q│ 2 h ago  │ ● active   │
│ demo · Demo Project    │ admin@example.com    │ 2 Nov 2026   │            │          │            │
└────────────────────────┴──────────────────────┴──────────────┴────────────┴──────────┴────────────┘
                                                         25 per page ▾   ‹ 1 ›
```

- Six fixed columns. Each cell is two lines at most: a primary line in the ordinary ink and a
  secondary line muted — domain over project, account over owner email, adder over date. That is
  the "combined column": two facts that are read together share one column instead of two.
- Pills carry state, never sentences: account kind (`personal`/`team`, neutral), `suspended`
  (bad tone), domain state (ok / info / warn tones as the customer console), `n unqueried` (warn,
  only when non-zero), `+1` for the counterpart name.
- Numbers right-aligned in tabular figures. Relative times with the absolute time in a tooltip.
- Column headers that sort are buttons with an arrow; clicking toggles direction; only one sort.
- The account name links to the account screen, the owner and adder names to the person screen.
- No primary action: it is a read-only screen. The filter field is the one control that leads.

**Tables never jump.** `table-layout: fixed` with a `<colgroup>` of fixed widths, so column widths
do not depend on content; while a new page or filter loads, the previous rows stay in place,
dimmed, with `aria-busy="true"`, instead of the table emptying and refilling; the pager's row is
reserved even with one page; an empty result keeps the header row and shows the kit's empty state
inside the table body, so the filter bar does not move. Long names truncate with an ellipsis and a
tooltip.

**Accounts**: columns Account (name + kind/suspended pills, slug muted), Owner (name, email muted),
People (members), Domains, Challenges, Last use. **Account** (drill-down): page head
`Accounts › Acme Web`, headline the account name with its pills, subheadline
`team · owner Ada Lovelace · since 3 Mar 2026`; tabs **Domains** (the shared table, filtered),
**People** (person, role pill, `owner` pill, joined, last sign-in), **Changes** (time, person,
action as a pill-like code `domain.create`, object label).

**People**: columns Person (name, email muted), Accounts (count, `owns n` muted), Domains added,
Last sign-in, Last change. **Person** (drill-down): page head `People › Ada Lovelace`, subheadline
the email; tabs **Accounts** (account with pills, role, `owner`), **Domains** (shared table,
`addedBy` filter), **Changes**.

**Staff log**: columns When, Staff member, View (pill), About (account or person name, or the
filter text), Rows. Filter by staff member.

**Refusal screen** (signed in, not staff): no sidebar, the shell's bar only.

```
            ⛨
     Not a staff account
     Admin Example · signed in with  [acme-admin] [picoidp Admins]
     Needs  [acmealias-admins]
                  [ Sign out ]
```

One headline, one line of pills for what was sent, one for what is needed, one button. It is the
complete diagnosis of a wrong groups claim, without a paragraph.

The existing Overview screen and its "No staff endpoints yet" info box are deleted.

### D12. The development identity provider

In `development/picoidp/blueprints/picoalias.yaml`:

- a new `picoidp_core.group` entry `acmealias-admins` (id `group-staff`);
- `admin@example.com`'s `groups` gains `!KeyOf group-staff`;
- the `app-admin` policy binding's group changes from `acme-admin` to `acmealias-admins`, and its
  comment says why: the identity provider's gate and `staff.admin_groups` name the same group.

`acme-admin` stays (the acceptance suite's `admin-user` still carries it as a label); its comment
loses the sentence "This is the ONE thing acme-admin still does". `user@example.com` stays outside
the group, so the identity provider keeps refusing it the staff application. Demonstrating the
service's own refusal screen in development therefore means setting
`PICOALIAS_STAFF_ADMIN_GROUPS` to a group admin@example.com is not in; the Go tests cover it with a
fake session.

`examples/internal-idp/picoidp/blueprints/picoalias.yaml` gets the group and the binding change
(it seeds no users). The groups claim mapping (`picoalias-groups`, bare group names) is already
the right shape and does not change.

**Rejected: renaming `acme-admin` to `acmealias-admins`.** A rename in a blueprint is a new
group plus an orphan in every existing development database, and the acceptance users reference
the old name.

## Risks / Trade-offs

- [Somebody joins `acmealias-admins` who should not] → the identity provider is the control, as it
  is for signing in at all; every read they make is in the staff log, visible to the other staff.
- [A removed staff member keeps access until their session ends] → bounded by
  `staff.session_max_lifetime` (2 h by default, open question 3); the operator can delete that person's `sessions` rows, or restart
  with a changed `PICOALIAS_STAFF_ADMIN_GROUPS`.
- [`staff_reads` grows without bound] → a few hundred rows a month at self-hosted scale; no
  retention in this slice, like `audit_entries`. If it ever matters, a retention setting is the
  same shape as `challenge.interaction_retention`.
- [Sorting by use scans every interaction in the period] → served by the new index
  `(alias_id, published_at DESC)`; at the scale of one organisation's domains this is milliseconds.
  If it is not, a materialized per-alias daily count is the upgrade path.
- [`q` uses `ILIKE '%…%'`, which no ordinary index serves] → correct at an organisation's worth of
  accounts; a trigram index is the upgrade, not a different interface (`staff-plane` S17).
- [The staff log reveals what one staff member looked at to the others] → intended: mutual
  visibility is the control.
- [The staff console's first visit needs a second sign-in] → usually invisible, because picoidp's
  own session from the customer console sign-in answers without a password prompt.
- [`plane` breaks an existing console session] → the column defaults to `console`, so every
  existing session stays valid.

## Migration Plan

1. One migration, numbered after whatever `remove-payment-self-host` lands as: add
   `sessions.plane`, `users.last_signed_in_at`, `staff_reads` with its trigger, and the
   `challenge_interactions (alias_id, published_at DESC)` index. Down migration drops them.
2. Ship the backend: config, staff sign-in, staff tree, `/me` fields. With no change to the
   identity provider, nobody is in `acmealias-admins`, so nobody sees a link and the staff console
   refuses everybody — a safe intermediate state.
3. Change the identity-provider blueprints (development, examples) and put the operators into
   `acmealias-admins`.
4. Ship the frontend: shared session base, console menu items, staff screens.

**Rollback**: remove the staff routes and the `/me` fields; the schema additions are additive and
can stay. The blueprint binding can be pointed back at `acme-admin`.

## Open Questions

All three were answered by the owner while the backend was being built (2026-12-09). They are kept
here with their answers, because the reasoning a later reader needs is in the question.

1. **Should an account's members see that staff looked at it?** — **No.** Staff reads are recorded
   in `staff_reads` and shown only on the staff log (`GET /api/admin/reads`), to staff. Nothing about
   a staff read appears in any account's audit trail or anywhere under `/api/v1`. The test
   `TestStaffReadsAreInvisibleToAccounts` holds both halves: an account's trail does not grow when
   staff look at it, and no file of the customer API but `staff.go` touches the staff log.
   `staff-plane`'s "Support looked, with a reason" stays its own decision, for access *into* an
   account; it is not implied by this slice.
2. **Production identity provider.** — **Switch it in this change.** The development, example and
   production blueprints (`production/picoidp/blueprints/picoalias.yaml` does live in the
   repository) all create `acmealias-admins` and bind the staff application to it. Because a policy
   binding's group is one of its *identifiers*, pointing the binding at a new group creates a second
   binding and leaves the old `acme-admin` one in place — which would go on admitting every
   `acme-admin` member. So each blueprint also carries a `state: absent` entry for the old binding,
   and re-applying it leaves exactly one binding (verified on the development stack:
   `[('acmealias-admins', 0, True)]`). The blueprint does not move anybody, so existing deployments
   must put their operators into `acmealias-admins`; `docs/installation.md` (Upgrades) and
   `docs/troubleshooting.md` say so. The example and production blueprints no longer create
   `acme-admin`; an installation that has it keeps it, inert. The development blueprint keeps it as
   a label on the acceptance users (D12).
3. **Should a staff session live shorter than a customer session?** — **Yes, 2 hours by default.**
   New setting `staff.session_max_lifetime` / `PICOALIAS_STAFF_SESSION_MAX_LIFETIME`, default `2h`, sets
   the staff session's absolute lifetime (the console's `oidc.session_max_lifetime` stays 8 h). The
   idle timeout is shared (`oidc.session_idle_timeout`, 1 h): a separate idle setting would be a
   second knob with no case for it yet. This also tightens D2's bound: a person removed from
   `acmealias-admins` keeps staff access for at most two hours, not eight. Rejected: deriving it from
   the console lifetime (say, a quarter of it) — an operator reading `config.yaml` should see the
   number, not compute it.

## Implementation notes (backend)

Where the backend as built differs from, or settles something left open by, the decisions above:

- **The staff client has its own issuer (`PICOALIAS_STAFF_OIDC_ISSUER`).** D3 assumed "the same issuer".
  picoidp does not work that way: every application has its own issuer URL, ending in its slug —
  the console's is `http://auth.localhost/application/o/picoalias-console/`, the staff
  application's `…/application/o/picoalias-admin/`. A staff token therefore carries the staff
  `iss`, and verifying it against the console's provider fails with "id token issued by a
  different provider" (the acceptance test found this; the unit tests' stub provider has one
  issuer and could not). So `staff.oidc.issuer`, which already existed in the schema and was read
  by nothing, is now bound to `PICOALIAS_STAFF_OIDC_ISSUER`. Empty means the console's issuer, which is
  right for providers with one issuer per realm (Keycloak); with picoidp it must be set. The
  development `.env` and the internal-idp example set it; the external-idp example passes
  `STAFF_OIDC_ISSUER` through. The staff provider is discovered separately and logout goes to the
  staff application's own end-session endpoint. Rejected: deriving the staff issuer from the
  console's by swapping the slug — that is picoidp's URL scheme, not OIDC, and would break the
  first provider that names things differently.
- **Migration number.** `000012_staff_activity` — this change landed before
  `remove-payment-self-host`, which therefore took the next free number
  (`000013_drop_account_credits`).
- **Customer sign-in time.** `createSession` stamps `users.last_signed_in_at` in its own statement
  right after the personal account is ensured, not in one transaction with it: the existing
  sign-in path is a sequence of idempotent statements, not a transaction, and a failure still fails
  the sign-in.
- **The effective configuration** (`GET /api/v1/accounts/:id/config`, readable by account members)
  renders `staff_admin_groups` and `staff_session_max_lifetime` but deliberately not the staff host
  or the staff redirect URL: that would tell every customer where the staff console is, which D4
  refuses.
- **Audit labels of API keys are withheld.** An `api_key` audit entry's `object_label` is the key's
  identifier, which D9 never returns; `GET /api/admin/changes` returns an empty label for those rows
  (action and object type still say what happened). Found by the allowlist test.
- **Unqueried** counts publications that were withdrawn *or abandoned* with `query_count = 0`
  (the `staff-console` spec's wording; D7's table said only `withdrawn_at is not null`).
- **"Added by"** on a row is the creator of the alias's *first* domain; the `addedBy` filter
  matches a row if the person created *any* domain on it, so a wildcard added later by somebody
  else still finds its row under that person.
- **Refused reads are not recorded.** A request answered 400 or 404 served nothing, so it writes
  no `staff_reads` row; only reads that return data are logged.
- **Staff logout** ends only a staff-plane session and sends the browser to the provider's
  end-session endpoint with the staff `client_id`; a console session id presented in the staff
  cookie is ignored rather than revoked.
- **Invitation tokens** cannot appear in a staff response because only their hash is stored; the
  allowlist test covers challenge values, key secrets/identifiers/notes, node addresses, client
  addresses, audit before/after and session ids.

## Implementation notes (console, after its first review)

The first review of the running console (round 4) asked one question of every screen: *does it
answer "what domains are used, by whom, how often" at a glance, or does it make the reader work?*
The changes below are the answers, with what was tried or considered and turned down.

### One unit: a "domain" is a challenge name

Before, the Domains list had one row per challenge name (an *alias*: the `_acme-challenge` CNAME
target that a domain and its wildcard counterpart share), while the Accounts list counted `domains`
rows. The seed's Internal account therefore showed **12** rows on its Domains tab and **15** in the
Accounts list's Domains column — three of its names are `*.` counterparts riding on another row's
alias. Both numbers were "right", and together they were wrong: a reader cannot tell which to
believe. Now every staff count of domains counts challenge names (`count(DISTINCT alias_id)`), and a
second name on the same alias is the `+1` pill on its row, as it already was. Internal says 12 in
both places; ada, who added `demo.example.com` with its wildcard, has added **1** domain, not 2.

*Rejected: one row per domain name.* It would make the counts agree the other way, but D7's reason
for one row per alias still holds — the two names share one state and one interaction history, so
two rows would print the same numbers twice and every total would double-count use.

The Domains subtitle dropped "in use": five of the seed's thirteen rows are `waiting` (their
delegation has never been seen), and calling them "in use" was a claim the list itself contradicted.
It now reads `13 domains · last 30 days`.

### Making the unusual visible

**Zero is not data.** A column of `0 / 0 queries` reads like thirteen measurements; it is thirteen
absences. A row without challenges in the period now shows a muted `—` and no queries line, so the
two rows that *were* used are the only ones with figures, and the eye goes to them.

**State counts are the state filter.** The old `All states ▾` select hid the distribution until
opened. Above the table there is now a row of pills — `8 active · 5 waiting · 0 not resolving ·
0 unqueried` — each a toggle button that filters to its state (pressing the pressed one clears it).
A zero pill is drawn faded. `unqueried` is not an activation state but the rows with at least one
challenge the CA never asked for in the period (D7's "first thing worth asking a customer about"),
so `state=unqueried` filters `unqueried > 0`.

The counts come from the same request as the page, in a response header:

```
X-Total-Count: 13
X-State-Counts: active=8,waiting=5,not-resolving=0,unqueried=0
```

They are computed with every filter *except* the state, so filtering to `waiting` still shows that
eight are active — the pills stay a map of the whole, not of the current selection.

*Rejected: a separate `GET /api/admin/domains/summary`.* Every staff data request is a recorded
read (D8); a summary endpoint would write a second `staff_reads` row for every look at the list, and
the two rows would always appear together in the staff log, saying nothing the first does not. A
header costs one aggregate query in the same transaction and keeps "one look, one record". *Rejected:
an object body `{ items, states }`.* Every staff list, and `ApiService.rootList`, reads a plain array
plus `X-Total-Count`; changing one list's shape for one extra fact would fork the paging code.

### How often, over time

Each row now carries `use.daily`: the challenges in each 24-hour window of the period, oldest
first, and `use.previous`, the challenges in the period before. Worked example with a 7-day period
at 12:00 on 9 Dec: publications at 11:00 and 10:59 today, one at 10:00 on 7 Dec (50 h ago), one on
30 Nov (9 days ago) and one on 19 Nov give

```
daily    = [0, 0, 0, 0, 1, 0, 3]     (sums to challenges = 4; the open one at 11:59 is among the 3)
previous = 1                          (30 Nov is in [now − 14 d, now − 7 d))
```

The windows are counted back from `now()`, not calendar days, so `sum(daily)` is exactly the
period's `challenges` (which already uses `published_at >= now() - days`). Calendar days would leave
a partial day at each end and a series that does not add up to the number beside it.

The series is read in a second query **for the page's aliases only** (`WHERE alias_id IN (…)`),
after the page is chosen, inside the same transaction and the same staff read. Computing it in the
list's base query would build a 90-element array for every alias in the deployment before paging
discards all but 25.

The console draws it with a new kit component, `<app-sparkline>` (`kit/sparkline.ts`): one bar per
day, oldest left, in the primary token, on a faint baseline; a zero day draws nothing, a non-zero
day at least 2 units tall so 1 is visibly not 0. It has a fixed size (72 × 20 px) so the How often
column never changes width or height with the data. Beside it: the count, and the change against
the previous period (`+2`, `−3`) in muted type, with the exact comparison in the tooltip.

*Rejected: a line.* The series is mostly zeros with spikes (a renewal every 60 days); a line through
zeros draws slopes between days on which nothing happened. *Rejected: issuance attempts instead of
challenges.* Same reason as D7: they are grouped in Go and cannot be sorted in SQL.

### A domain's own screen

Clicking a row (the domain name is the row's link, `.kit-row-link`) opens `/domains/:id`, the id
being the alias id:

- page head: the first name, its state pill and `+1`, subtitle `Internal · demo`;
- a card with the period's figures (challenges, queries, unqueried, last use, change against the
  previous period), the period control, a full-width sparkline with one tooltip per day
  ("3 Dec · 2"), and where it lives (account, project, who added it and when);
- tabs **Publications** (when, for which names, outcome `queried` / `unqueried` / `open`, queries,
  closed or `abandoned`) and **Changes** (the shared changes table, scoped to the domain).

Endpoints: `GET /api/admin/domains/:id?days=` (the list row plus series; 404 unknown, 400 malformed)
and `GET /api/admin/domains/:id/publications` (paged, newest first). A publication row selects
`published_at, domain_names, withdrawn_at, abandoned, query_count, first_queried_at` and nothing
else — not `value_digest`, `challenge_fqdn`, `key_id` or `client_ip`. The allowlist test now also
fails on the seeded digest, `_acme-challenge`, `"keyId"` and `"valueDigest"`, and walks the two new
routes with the others.

`GET /api/admin/changes?domain=<alias id>` returns the alias's own entries (`object_type = 'alias'`),
those of its live domains by id, and those of a deleted domain by its label within the alias's
account — a deleted domain's id is gone but its `domain.delete` entry still names it.

**Recording.** `staff_reads` has columns for a target account and a target person, not a domain. A
domain read records `"domain": "<alias id>"` among its params and its account as the target account,
so "who looked at Internal" still finds it and the staff log can name the domain (it looks the name
up from the alias at read time). *Rejected: a `target_alias_id` column* — a migration for a value
the params already carry, and the log is about accounts and people first.

### Changes read as sentences, not codes

The Changes table had Action (`lb_node.create` in code type) and Object (`ux-f3-node lb_node`). It
now has one **What** column: a verb pill toned by what it does — `created`/`added` ok, `deleted`/
`removed` bad, `rotated`/`revoked` warn, anything else neutral — then the object's label, then its
type in words (`node`, `API key`, `challenge name`). The row reads "deleted ux-f3-node node".

The actor links to the person (`actor.userId`, a join of the console actor's subject to `users`).
The command line records the operating-system user and host as its actor name —
`unknown@3ff25b3bcb27` in the seed — which reads like a person nobody knows; it is now shown as
**Command line** (the recorded name in the tooltip), and the service as **Service**.

### Drill-downs do not repeat their subject

On an account's screen the Domains tab has no Account column, and the Changes tab no Account column;
on a person's screen the Domains tab has no Added by column, and the Changes tab no Person column (it
keeps Account, because a person's changes span accounts). The `<col>` goes with its `<th>`, so the
remaining widths are still fixed by the colgroup and the table's minimum width shrinks by the
dropped column's width.

### Narrow screens

Stacked below 37.5rem, a table's header row is only read out — and with it went every sort button.
A select (`<app-staff-sort-select>`) now appears in the toolbar in stacked mode only, offering the
list's sorts in words ("Most used", "Recently used", "Name A–Z", "Newest"); it drives the same
`SortState`, arriving at the chosen key and direction through a single `toggle`, so it reloads once
and writes one staff read.

A Domains row was nine labelled lines at 360 px. Stacked, it is now a three-line card:

```
demo.example.com  +1                active
Internal · demo
2 challenges · 1 h ago
```

The table's other cells are hidden in stacked mode; the card lines are part of the first cell and
hidden on wide screens, so each layout shows its own and a screen reader meets only the visible one.

The pager (`kit/pager.ts`, shared with the customer console, same API) keeps `‹ Page n of m ›` as one
unit that never wraps apart; at narrow widths the range and that unit share the first line and the
page size takes its own. Paging with the card's top scrolled away brings the card's top back into
view, so the next page starts at its first row. With no rows at all it hides its controls but keeps
its space (the foot band does not change height when rows arrive) — the staff-console spec's
"keeps the pager's space" and the review's "no pager when there is nothing to page" together.

### The staff log reads as what happened

Paging a list four deep, or switching its period twice, wrote one row per request — correct for the
record (D8) and noise to read: a log of 25 rows was mostly `domains · domains · domains`. The service
now returns a **run** of consecutive identical reads as one entry, with `times` and `firstAt`; the
View column shows `×4` and the When tooltip spans the run. Identical means the same staff member,
view, target account, target person, domain, filter text and state filter; paging, sort and period
are deliberately not part of it. Runs are formed after the filters (gaps and islands: a run starts
where the key differs from the previous row's, newest first), and paging is over runs, so
`X-Total-Count` counts entries and a run is never split across pages.

*Rejected: grouping in the browser, per page.* Simpler, but a run straddling a page boundary would
show as two entries, and the total would count rows nobody sees.

Filters: the staff member (as before), **Targeted only** (`targeted=true`: reads that concerned one
domain, account or person — leaving out the lists), and the target account or person
(`account=`, `user=`). An account's and a person's screen carry an eye icon in the page head that
opens the log filtered to them — *who looked at this one* — shown in the toolbar as a removable pill.

### Smaller fixes

- The period radios bound `[name]`, which `ngModel` consumes as its own input, so the DOM radios had
  no name and the browser did not treat them as one group. The 7/30/90 control is now one shared
  component (`<app-staff-period>`) with `[attr.name]`, a name per instance, `[checked]` and
  `(change)` — no ngModel.
- Empty tables say which empty they are: "No domain matches." when a filter is set, "Added no
  domains." on a person's Domains tab, "No domains." on an account's, "No domains yet." otherwise.
- Tab count pills are on every tab that has a count, zero included: an account's Domains and People,
  a person's Accounts and Domains. Changes has no count, so it has no pill.
- The Accounts list lost its Owner column: the owner is the account cell's second line ("Ada
  Lovelace · ada@example.com"), and a personal account — named after its owner — shows only the
  address, never its generated slug `personal-01a2…`. People and Domains are sortable
  (`sort=members`, `sort=domains`).
- The account's subtitle puts the count first (`5 projects · owner …`) so that at 360 px it clips at
  the owner's name, not in the middle of "5 pr…".

### Not changed here

- **The customer console's "Staff console" menu entries** should carry a small external-link icon
  (they open a new tab). That template belongs to the customer console (`app.component.html`,
  `account-switcher.component.ts`) and is left to its own change.
- **picoidp refuses a non-staff person before the refusal screen.** In development and in the
  example stacks the identity provider's staff application is bound to `acmealias-admins` (D12), so
  `user@example.com` is stopped by picoidp's own "Permission denied" page at sign-in and never
  reaches `admin.localhost`'s refusal screen (D11). That is the intended layering — the identity
  provider is the first gate, the service's group check the second — and it means the refusal screen
  is seen only when the two disagree: an identity provider that admits more people than
  `staff.admin_groups` names, or a configuration where the binding was not changed. To see it in
  development, set `PICOALIAS_STAFF_ADMIN_GROUPS` to a group admin@example.com is not in (D12).

## Implementation notes (console, after its second review)

The second review of the running console (round 5) found that the first round had fixed the Domains
list and left the screens around it behind: the other lists still flattened to label/value grids on a
phone, only Domains showed what was unusual, Back lost everything a reader had set, and the staff log
still said one thing four times. What changed, with what was turned down:

### Back returns to the list as it was left

Before, every list kept its filter text, state, period, sort and page in component signals only. A
reader filtering Domains to `waiting` over 7 days, sorted by name, on page 2, who opened a domain and
pressed Back got a fresh list: 30 days, most used, page 1, no filter. Now each list writes that state
into the query string as it changes:

```
/domains?state=waiting&days=7&sort=name&dir=asc&page=2
/accounts?q=acme&sort=domains
/log?targeted=true&actor=4f1c…
/accounts/0190…?q=shop                (the account's Domains tab, with its own filter)
/accounts/0190…?tab=people&page=2     (its People tab)
```

and reads it back when the screen opens, before its first request, so the restored list costs one
read, not a default read followed by the right one. A value at its default is left out (`days=30`,
`sort=use&dir=desc` and `page=1` never appear), so an untouched list keeps a bare address.

The writes use `replaceUrl`. *Rejected: a history entry per change.* Typing "acme" would then leave
four entries, and Back would step through the reader's own keystrokes before it left the list —
Back should leave the list, and arrive back at it as it was.

One helper does this for every list, `bindListToUrl` (`shared/src/lib/staff/staff-url-state.ts`), with
`listFields(paging, sort, defaults)` for the `page`, `size`, `sort` and `dir` every list has. It merges
only its own keys, so the drill-down's `?tab=` and the open tab's list share one address. A tab link
sets only `tab`, which drops the previous tab's list state: each tab opens as itself, and Back from the
People tab returns to the Domains tab with its filter. A list on a tab of a screen that outlives the
tab (the account's People list, the person's Accounts list, the domain's Publications list) binds with
a condition, "my tab is open", and reads the address only when its tab opens — otherwise the People
list, constructed with the account screen, would read the Domains table's `page=3` as its own, and
write `page` away again while the Domains tab is showing.

*Rejected: a store of list states in memory, keyed by route.* It survives Back within one tab but not a
reload or a shared link, and would be a second place that knows each list's defaults.

### Every list is a card on a phone

At 360 px a stacked table showed one labelled line per column: a staff log of 25 entries was 4,573 px
tall, an account's Changes tab three lines per entry with WHEN / PERSON / WHAT labels down the side.
Only Domains had been given a compact card. Now every staff table uses the same pattern, defined once
(`shared/src/lib/staff/staff-card.ts` explains it; the classes are global in `_staff-cards.scss`, loaded
by the staff console's styles): the row's first cell carries both layouts — the wide cell's content
marked `.wide-only`, and a `.m-only .stack-card` of two or three lines — and every other cell is
`.wide-only`. Each layout shows only its own, so a screen reader meets one. The lines, per list:

| List | Line 1 | Line 2 | Line 3 |
| --- | --- | --- | --- |
| Domains | `demo.example.com +1` … `active` | `Internal · demo` (on an account's tab: `demo · Demo Project`) | `2 challenges · 1 h ago` |
| Accounts | `Internal team` … `2 not resolving` | owner | `12 domains · 3 challenges · 1 h ago` |
| People | name | address | `3 accounts · 1 domain · active 2 min ago` |
| Staff log | `just now  Admin Example` | `account +3 ×24 → Internal` … `13 rows` | |
| Changes | `deleted ux-r5-node node` | `Admin Example · 22 min ago` (a person's: `· Internal`) | |
| Account people | name … `owner Admin` | address | `joined 9 Dec 2026 · signed in 25 min ago` |
| Person accounts | `Internal team` | `owner · joined 9 Dec 2026` | |
| Publications | `2 h ago` … `queried` | the names | `12 queries · closed 2 h ago` |

The words come from three small helpers in the same file — `count(12, 'domain')`, `dots(…)` joining
the parts that are there, `trendOf(n, previous)` — so "1 domain" and "12 domains" are spelled the same
way on every card. The staff log at 360 px went from 4,573 px to about 2,100 px for 25 entries (and
there are fewer entries, below).

On a phone the account's Domains tab no longer repeats the account on every card's second line; it
says the project instead (`demo · Demo Project`), as the wide table already drops its Account column
there.

The drill-down tabs clipped the last one at 360 px ("Chan…"): three tabs with icons and count pills
are wider than the screen. Below 37.5rem the page header now hides tab icons and closes the tabs'
padding (`page-header.component.ts`, shared with the customer console). The customer console's project
tabs already did the same locally and have no icons, so they are unchanged (checked: Overview, DNS,
Keys, Activity fit at 360 px without scrolling).

### Accounts and People flag the unusual too

Only the Domains list drew a sparkline or a warn pill; one level up, an account with a domain that
stopped resolving looked like every other account. The Accounts list's Challenges cell is now the
Domains list's: a bar per day, the count, the change against the period before, and under it a warn
pill per kind of trouble — `2 not resolving`, `1 unqueried`. On a phone the card's first line ends
with the first of them.

The figures are new fields of `GET /api/admin/accounts` (and `…/accounts/:id`):

```json
"use": { "days": 30, "challenges": 3, "lastPublishedAt": "…", "daily": [0, …, 0, 3], "previous": 0 },
"domainStates": { "notResolving": 0, "unqueried": 0 }
```

`daily` and `previous` are the domain series summed over the account's aliases (same 24-hour windows
counted back from now, so `daily` sums to `challenges`). `domainStates` counts the account's challenge
names — the Domains list's unit — that are not resolving now (the same `last_checked_at >
last_success_at` rule), and those with a withdrawn or abandoned, never-queried publication in the
period. Both are read for the page's accounts only, after the page is chosen, in two set-based
queries (`store.StaffAccountsExtras`: one series query grouped by account, one state query grouped by
account), so a page of 25 or 200 accounts costs the same two queries. *Rejected: columns in the
accounts base query.* Like the domains series (first review), that would compute a 90-element series
and a per-alias state for every account in the deployment before paging threw all but 25 away.
*Rejected: one query per account* (N+1).

For People the cheap honest measure is the person's own **changes**: audit entries with their
subject, counted in the period with the same per-day series (`activity: {days, changes, daily,
previous}`, `store.StaffUsersSeries` for the page). The People list gained the period control and a
Changes column with the sparkline treatment. *Rejected: challenges across the person's accounts.*
Every member of Internal would show Internal's challenges — the same bar on every row, attributing to
each person what the account's machines did.

The two "last seen" columns, Last sign-in and Last change, became one, **Last active**: the later of
the two (`lastActiveAt`, `greatest()` in SQL, which ignores a null), with both times in its tooltip.
It is the default sort (`sort=active`), and `sort=changes` sorts by the new column; `signin` and
`change` still sort. Fewer columns, and the one question they answered — is this person still around —
in one cell.

### One name for the measure: Challenges

The Domains table's header said "How often", the Accounts table's "Challenges", the domain screen
"challenges": three words for one count. Every place now says **Challenges**; a cell's "2 +1" with "24
queries" under it reads right once the header names the unit.

### Smaller fixes on the drill-downs

- The domain screen's tabs sat in the page head, above the summary card, so they switched a table two
  boxes further down. They now sit between the card and the table they switch. The subtitle
  (`Internal · demo`) repeated the card's Account and Project rows, and is gone (its row stays
  reserved, as the page head's four rows always are). The `team` pill beside the account name had no
  gap — Angular drops the whitespace between two elements — and the row is now a flex line with one.
- The account's subtitle names the owner as a link to the owner's screen (the page head gained a
  `[pageSubtitle]` slot for a subtitle with a link; a plain `subtitle` still works as before).
- A change's label links to the domain when the change is about a domain or challenge name that still
  exists: `GET /api/admin/changes` rows carry `aliasId`, the challenge name's id, or null for a deleted
  domain (whose id is gone, so there is nothing to open).
- A domain's Changes tab (`changes?domain=`) is now recorded like the domain's other reads, with the
  domain and its account as the target, so it joins the domain's look in the staff log (below), and an
  unknown domain is a 404 rather than an empty list.

### "N of M" while filtered

A filter that matched nothing said "0 accounts" — which reads as "there are no accounts". The Domains,
Accounts and People subtitles now say `0 of 13 accounts` while free text or a state narrows the list,
and `13 accounts` otherwise. The total without the filter arrives as a header beside `X-Total-Count`:

```
X-Total-Count: 0
X-Unfiltered-Count: 13
```

For Domains it is computed in the state counts' one aggregate: the text filter moved from that
query's WHERE into each state count's FILTER clause, so `count(*)` of the same rows is the unfiltered
total (still under a drill-down's fixed account or person — "0 of 12 domains" on Internal's tab means
12 of Internal's). For Accounts and People it is a plain `count(*)`. *Rejected: a second request for
the total* — every staff request is a recorded read (D8), and a second row in the staff log for every
look would say nothing.

### One look at an account is one entry in the staff log

"Who looked at Internal" listed, for one visit, `account`, `domains`, `account people`, `changes` —
four entries, one per tab, because the first round grouped only *identical consecutive* reads. Now the
service forms entries by two rules (`store.staffReadsBase`):

- **A read about one thing** — a target account, person or domain — joins the previous entry of the
  same staff member about the same target if it came at most **five minutes** after that entry's last
  read; other reads in between, by anybody, do not split it. The entry carries `views`, the views it
  took in, oldest first, each once.
- **A read of a list** about nobody in particular keeps the first round's rule: consecutive identical
  reads (same staff member, view, filter text, state) are one entry.

Worked example, Ada and Bob, minutes after 10:00:

```
10:00.0  ada  account          Internal
10:00.1  ada  domains          Internal     ┐
10:01    bob  domains          (list)       │ Bob's list read does not split Ada's look
10:02    ada  account-members  Internal     │
10:06.5  ada  changes          Internal     ┘ 4.5 min after the previous: still the same look
10:12    ada  account          Internal       5.5 min later: a new look
10:13    bob  domains          (list)       ┐ paging one list: one run
10:13.5  bob  domains offset=25(list)       ┘
```

is listed as

```
10:13.5  bob  domains ×2
10:12    ada  account                                → Internal
10:06.5  ada  account · domains · people · changes   → Internal   (since 10:00)
10:01    bob  domains
```

The gap is measured between consecutive reads of the look, not from its first read, so a staff member
working through an account for twenty minutes without a five-minute pause is one entry — that is one
look. The console shows the views as pills (on a phone the first and `+3`, all of them in the
tooltip), `×N` only when the entry stands for more reads than it names views (paging, reopening a
tab), and no row count for a look through several views, which has no one count. The `staff_reads`
rows themselves are untouched — every request is still recorded (D8); only the reading is grouped,
after the filters, and paged over entries.

*Rejected: a fixed five-minute window from the first read.* Gaps and islands with a cap needs a
recursive query, and a look that crossed a boundary would split arbitrarily. *Rejected: merging list
reads by time too.* A list read is about nobody; merging Domains, Accounts and People reads made in
one minute would say "looked at lists", which is not something anybody asks.
