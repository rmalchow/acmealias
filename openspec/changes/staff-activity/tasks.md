## 1. Configuration and the staff predicate

- [x] 1.1 `backend/internal/config/schema.go`: add `AdminGroups []string \`koanf:"admin_groups"\`` to `staffBlock`, default `["acmealias-admins"]`; add `{"PICOALIAS_STAFF_ADMIN_GROUPS", "staff.admin_groups", kindList}` to the env table; map it to a new `Config.StaffAdminGroups` in `toConfig` (design D1)
- [x] 1.2 `backend/internal/config/config.go`: document `StaffAdminGroups` beside `StaffHost`; replace the "There is deliberately no role-group mapping here" comment's last paragraph with one sentence pointing at `StaffAdminGroups` as the one thing groups decide
- [x] 1.3 Config validation: when `StaffHost` is set, refuse a `StaffOIDCRedirectURL` whose host differs from it; log one warning when `StaffHost` is set and `StaffAdminGroups` is empty (D1, D4)
- [x] 1.4 Render `staff_admin_groups` in the redacted effective configuration (`internal/config/redact.go`) and update `equivalence_test.go`
- [x] 1.5 `config.yaml`: add `admin_groups: '${PICOALIAS_STAFF_ADMIN_GROUPS:acmealias-admins}'` under `staff:` with a two-line comment; add `STAFF_ADMIN_GROUPS` passthrough to `examples/internal-idp` and `examples/external-idp` compose and `env.example`
- [x] 1.6 `internal/authz`: add `IsStaff(groups, adminGroups []string) bool` (exact, case-sensitive, blanks ignored) with table tests: listed group, none, empty list, duplicates, case mismatch

## 2. Schema

- [x] 2.1 Migration (next free number after `000011` and after `remove-payment-self-host`'s): `sessions.plane text not null default 'console' check (plane in ('console','staff'))`; `users.last_signed_in_at timestamptz null`; table `staff_reads` as in design D8 with a statement trigger refusing UPDATE, DELETE and TRUNCATE (copy `audit_entries_append_only`); index `challenge_interactions (alias_id, published_at DESC)`; matching down migration
- [x] 2.2 `internal/model`: `Session.Plane`, `User.LastSignedInAt`, new `StaffRead` model; regenerate `internal/store/schema.sql` (`UPDATE_GOLDEN=1`) and keep `model_drift_test.go` green
- [x] 2.3 Test that the application cannot update or delete a `staff_reads` row

## 3. Staff sign-in and plane-aware sessions

- [x] 3.1 `internal/oidcauth`: build a second `oauth2.Config` from `StaffOIDCClientID`/`Secret`/`RedirectURL` on the same issuer; verify staff identity tokens with the staff client id as audience (D3) — *as built: picoidp issues per application, so the staff client may name its own issuer, `PICOALIAS_STAFF_OIDC_ISSUER` (empty = the console's); see design, Implementation notes*
- [x] 3.2 Staff `Login`/`Callback`/`Logout`: flow cookie and session cookie named for the staff plane (`picoalias_staff_session`); the callback writes `plane = 'staff'`, records groups and the logout hint, creates no user row and no personal account, and redirects to `/`
- [x] 3.3 Customer `createSession`: write `plane = 'console'` and stamp `users.last_signed_in_at = now()` in the same transaction as the personal-account materialization — *as built: its own statement right after it; the sign-in path was never one transaction*
- [x] 3.4 `Authenticate` takes the expected plane, reads that plane's cookie, and refuses a row of the other plane; `authz.Guard.Authenticated()` asks for `console`; new `Guard.StaffSession()` asks for `staff`
- [x] 3.5 New `Guard.Staff(adminGroups func() []string)` middleware: 403 with a JSON error unless `IsStaff(session.Groups, adminGroups())`; it calls nothing from the tenant evaluator
- [x] 3.6 Tests: customer token refused at the staff callback; staff session refused by `/api/v1/me` (401); customer session refused by `/api/admin/me` (401); non-staff staff session gets 200 from `/api/admin/me` and 403 from `/api/admin/domains`; staff sign-in leaves `users` and `accounts` unchanged; customer sign-in updates `last_signed_in_at`, staff sign-in does not

## 4. The staff API tree

- [x] 4.1 `internal/httpapi/staff.go`: mount `/api/admin` behind a host check against `PICOALIAS_STAFF_HOST` (404 otherwise, and everywhere when unset), CSRF, the auth routes, `StaffSession()` for `/me`, and `Staff()` for every data route, exactly as in design D6; keep a JSON 404 catch-all for unknown staff paths; remove the old unconditional `/api/admin/*` 404 from `admin.go`
- [x] 4.2 `GET /api/admin/me`: subject, display name, groups, `staff`, `adminGroups`, signed-in and expiry times (D10)
- [x] 4.3 `GET /api/v1/me`: add `staff` and `staffConsoleUrl` (origin of the staff redirect URL, only when staff and a staff host is set); add both to `openapi.yaml` and its test (D4)
- [x] 4.4 A route-table test: every `/api/admin/` route except `POST /api/admin/auth/logout` is GET, and every data route sits behind `Staff()`

## 5. Cross-account staff queries

- [x] 5.1 `internal/store/staff.go`: a shared free-text helper (split on whitespace, each part `ILIKE` against any listed column, ANDed), a sort whitelist per view with a default direction and an `id` tie-breaker, and the `days` ∈ {7, 30, 90} check — every function wrapped in `CrossAccount` and prefixed `Staff`
- [x] 5.2 `StaffDomains`: one row per alias with `array_agg(domains.name)`, state from `last_success_at`/`last_checked_at`, account, project, owner, `addedBy` from the `domain.create` audit row (`audit_entries_object_idx`), use counts from `challenge_interactions` in the period, `max(published_at)` unbounded; filters `q`, `state`, `account`, `addedBy`; sorts `use`, `last`, `name`, `added` (design D7)
- [x] 5.3 `StaffAccounts` and `StaffAccount`: owner, member/project/domain counts, use and latest use; `StaffAccountMembers` with role name, owner flag, joined time, `last_signed_in_at`
- [x] 5.4 `StaffUsers` and `StaffUser`: account and owned counts, domains added that still exist, `last_signed_in_at`, latest `audit_entries.occurred_at` by subject; `StaffUserAccounts`
- [x] 5.5 `StaffChanges`: audit entries across accounts, filtered by account or by a user's subject, newest first, selecting no `before`, `after` or `client_ip`
- [x] 5.6 `StaffReads`: the staff log, newest first, filter by actor subject, joined to account and user names

## 6. Recording staff reads

- [x] 6.1 One helper used by every staff data handler: run the query and insert the `staff_reads` row (subject, name, groups, view, params as received, target account or user, result count, request id) in one `CrossAccount` transaction; on insert failure return 500 and no body (design D8)
- [x] 6.2 Handlers for the nine data routes in `internal/httpapi/staff.go`, each building its response from an explicit field list, using `readPage` (default 25, max 200) and `setTotal`
- [x] 6.3 Tests: one row per request with the right view, params and target; an injected insert failure returns 500 and no data; `/me` and `auth/*` write nothing; no `/api/v1` route reads `staff_reads`; a member reading their account's audit trail sees nothing about staff reads

## 7. Customer console entry points

- [x] 7.1 `projects/shared`: add `staff` and `staffConsoleUrl` to the `Me` model; add a `shield` icon to `kit/icons.ts`
- [x] 7.2 `projects/console/src/app/app.component.html`: a "Staff console" `<a role="menuitem" target="_blank" rel="noopener">` between the identity block and the theme toggle, rendered only when `me.staffConsoleUrl` (design D5)
- [x] 7.3 `features/accounts/account-switcher.component.ts`: the same item after "Add a team account", behind a separator, only when `staffConsoleUrl`
- [x] 7.4 Specs: both items present with the right `href` and `target` for a staff `/me`; absent (not disabled) for `staff: false`

## 8. Staff console

- [x] 8.1 `projects/shared`: let `SessionService`, `LOGIN_URL` and `LOGOUT_URL` take their API root from an injection token, default `/api/v1`; `projects/admin/src/app/app.config.ts` provides `/api/admin` (the provider list stays a separate copy per app) — *as built: `API_ROOT` token in `shared/src/lib/core/api-root.ts`; `ApiService` reads it too and gains `rootList` for the staff lists; `LOGIN_URL`/`LOGOUT_URL` stay as the customer's constants*
- [x] 8.2 Staff shell: sidebar items Domains, Accounts, People, Staff log; delete `overview.component.ts`; routes `/domains` (default), `/accounts`, `/accounts/:id`, `/people`, `/people/:id`, `/log` — *as built: tabs of the two drill-downs are `?tab=` query parameters, so only the open tab asks for data*
- [x] 8.3 Refusal screen: when `/api/admin/me` says `staff: false`, render only the shell bar and the screen in design D11 (name, groups as pills, required groups as pills, Sign out); request no data
- [x] 8.4 `projects/shared`: `app-staff-domains-table` — six fixed columns via `<colgroup>` and `table-layout: fixed`, two-line combined cells, state/kind/suspended/unqueried/`+n` pills, right-aligned tabular numbers, relative times with absolute tooltips, header sort buttons, account and person links; takes fixed filters (`account`, `addedBy`) as inputs — *as built: `shared/src/lib/staff/staff-domains-table.ts` is the whole card (toolbar with filter, state and 7/30/90, table, pager); header sorting is a new kit piece, `SortState` + `<app-sort>` (`kit/sort.ts`), relative times `ago`/`exactTime`/`day` in `kit/when.ts`*
- [x] 8.5 Make the "tables never jump" behaviour part of the shared table/paging kit: keep previous rows dimmed with `aria-busy` while loading, keep the header and pager space when empty, truncate with tooltip (design D11); add a kit spec for it — *as built: `_table.scss` dims `tbody` under `aria-busy` (after 0.2 s, so fast answers do not flicker) and lets pills and two-line `.cell`s sit right in `.kit-table-stack`; spec `kit/table-shape.spec.ts`*
- [x] 8.6 Domains screen: page head with total and period, filter field, state select, 7/30/90 segmented control, the shared table, pager; filter or sort change returns to page 1
- [x] 8.7 Accounts screen and Account screen (page head with pills and subheadline; tabs Domains, People, Changes) — *as built: Accounts has a seventh column, Since, which is the `created` sort; `page-header` gained a `[pageBadges]` slot for the kind/suspended pills*
- [x] 8.8 People screen and Person screen (tabs Accounts, Domains, Changes)
- [x] 8.9 Staff log screen with a staff-member filter
- [x] 8.10 Check every staff screen's copy for amounts, credit, plan, price or quota wording, and for sentences where a pill or column would do
- [x] 8.11 Specs: refusal screen renders without data requests; each list sends `limit`/`offset`/`sort`/`dir`/`q` and shows `X-Total-Count`; sort toggle; return to page 1; column widths unchanged across pages

## 9. Development identity provider

- [x] 9.1 `development/picoidp/blueprints/picoalias.yaml`: add group `acmealias-admins` (`id: group-staff`), add it to `admin@example.com`, point the `app-admin` policy binding at it, and update the comments on `acme-admin` and the binding (design D12)
- [x] 9.2 `examples/internal-idp/picoidp/blueprints/picoalias.yaml`: the same group and binding change
- [x] 9.3 `development/scripts/reset.sh`, then confirm by hand — *done without a reset (blueprint re-applied with `ak apply_blueprint`); confirmed in the browser: a fresh admin@example.com console session has "Staff console" in both menus (→ `http://admin.localhost`, new tab), the staff console signs in through `/api/admin/auth/login` and shows the seed's `demo.example.com` row; user@example.com sees neither item. A console session from before the blueprint change keeps its old groups (`staff: false`) until signed in again*: admin@example.com sees "Staff console" in both menus, signs in at `admin.localhost`, sees the seed's `demo.example.com` row; user@example.com sees no item

## 10. Acceptance and cross-cutting tests

- [x] 10.1 Seeded integration test across two accounts: the domains list returns both accounts' rows with correct names, owner, adder (console and CLI), challenge, unqueried and query counts for a 30-day period, and latest use outside it
- [x] 10.2 Allowlist test: serialize every staff data response against a database with challenges, keys, nodes, client IPs and audit before/after, and fail on any of those values (design D9)
- [x] 10.3 Paging tests per list: total header, stable tie-break across pages, limit over 200 refused, `q` parts ANDed and case-insensitive
- [x] 10.4 Acceptance (`backend/acceptance`): admin@example.com completes the staff sign-in through picoidp and reads `/api/admin/domains`; user@example.com is refused the staff application by picoidp

## 11. Documentation

- [x] 11.1 `docs/installation.md`: `PICOALIAS_STAFF_ADMIN_GROUPS`, its default, the prefix interplay, and that the identity provider's staff application should be restricted to the same group
- [x] 11.2 `docs/troubleshooting.md`: the refusal screen — compare the groups it shows with the required ones; check the groups claim and `PICOALIAS_OIDC_GROUP_PREFIX`
- [x] 11.3 `docs/console-guide.md`: a short staff console section (where the link is, the four screens, that every look is in the staff log) — *section "Staff console": the link, the four screens and three drill-downs, the staff log and its five-minute merge, what it never shows*

## 12. After the console's first review

- [x] 12.1 One unit: accounts' and people's domain counts count challenge names (`count(DISTINCT alias_id)`); Domains subtitle `N domains · last D days`
- [x] 12.2 State counts in `X-State-Counts` (one aggregate, all filters but the state) and `state=unqueried`; state pills replace the state select; zero use shown as a muted `—`
- [x] 12.3 Per-day series (`use.daily`, `use.previous`) for the page's aliases; kit `<app-sparkline>` (`kit/sparkline.ts`) in the How often column with the change against the previous period
- [x] 12.4 Domain drill-down: `GET /api/admin/domains/:id`, `…/publications`, `changes?domain=`; read recorded with the domain in its params and its account as target; route `/domains/:id`; allowlist test walks both routes and refuses the value digest
- [x] 12.5 Changes: one What column (toned verb, label, type in words), actor linked (`actor.userId`), command line and service by name
- [x] 12.6 Drill-downs omit the column naming their subject (Account on an account, Added by / Person on a person)
- [x] 12.7 Narrow screens: `<app-staff-sort-select>` in stacked mode on Domains, Accounts, People; Domains rows as three-line cards
- [x] 12.8 Staff log: runs of identical reads as one entry (`times`, `firstAt`), `targeted`, `account`, `user` filters; eye link from the account and person screens
- [x] 12.9 Pager: ‹ page › one unit, page size on its own row when narrow, reveals the card top on paging, hidden (space kept) when empty
- [x] 12.10 Period control `<app-staff-period>` with `[attr.name]`; empty-state wording by filter; tab counts on every tab with one; Accounts: owner as second line, no personal slug, sort by `domains`/`members`
- [x] 12.11 Tests: Go (state counts, series, drill-down, publications, domain changes, log runs and filters, account sorts, allowlist); specs (sparkline, pager, domains table, changes, domain screen, staff log, accounts)

## 13. After the console's second review

- [x] 13.1 `bindListToUrl`/`listFields` (`lib/staff/staff-url-state.ts`): q, state, days, sort/dir, page, size in the query string with `replaceUrl`, read before the first load — Domains table, Accounts, People, Staff log (actor, targeted; account/user already), Changes, and the drill-down tabs' lists (bound only while their tab is open)
- [x] 13.2 Narrow-screen cards for every staff table (`lib/staff/staff-card.ts`, global `_staff-cards.scss`; `count`, `dots`, `trendOf`): Accounts, People, Staff log, Changes, account People, person Accounts, Publications
- [x] 13.3 Accounts: `use.daily`, `use.previous`, `domainStates` from two set-based queries for the page (`StaffAccountsExtras`); `<app-staff-use-cell>` with warn pills; People: `activity` (changes in the period, per day, `StaffUsersSeries`), period control, Changes column, Last active (`lastActiveAt`, `sort=active` default, `sort=changes`)
- [x] 13.4 "Challenges" as the one name of the measure (Domains table header)
- [x] 13.5 Account's Domains tab card: project instead of the account
- [x] 13.6 Page header below 37.5rem: tab icons hidden, tighter tabs; console project tabs checked
- [x] 13.7 Domain screen: tabs between the summary card and the table, no subtitle, gap before the kind pill
- [x] 13.8 Account subtitle owner linked (`[pageSubtitle]` slot); change labels link to `/domains/:aliasId` (`aliasId` on change rows); a domain's changes read recorded with the domain and its account (404 for an unknown domain)
- [x] 13.9 Staff log: reads by one staff member about one target merged while no gap exceeds five minutes, `views` listed; list reads keep the consecutive-run rule
- [x] 13.10 `X-Unfiltered-Count` on domains (in the state-count aggregate), accounts, users; subtitles "N of M" while filtered
- [x] 13.11 Tests: Go (`TestStaffAccountsAndPeopleShowTheUnusual`, `TestIntegrationStaffReadsMergeReadsAboutOneTarget`, domain changes recording); specs (address round-trip, accounts flags, log looks, change links, domain tab order, scoped domain card, "0 of 13")
