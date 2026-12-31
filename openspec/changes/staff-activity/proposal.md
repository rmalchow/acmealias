## Why

### The owner's request

> "dont forget to start working on the admin site as well. members of the admin group get a link
> (from project selector or avatar menu), and they can see activity of the other users (i.e. check
> what domains are used, by who, how often)"

and earlier:

> "we have no admin site yet - access and visibility for this would come from a groups claim
> (`admin-groups: acmealias-admins`)"

The words need unpacking for a reader new to this repository, because "admin" means three
different things here:

- **The customer console** is the Angular application in `frontend/projects/console`, served at
  `http://console.localhost` in development. Every signed-in person uses it to manage the projects,
  domains and API keys of the *accounts* they belong to. An **account** is the unit that owns
  things: every project, domain and key belongs to exactly one account, and a person sees only the
  accounts they are a *member* of (a row in `account_members`). Each person also has a *personal*
  account of their own; a *team* account is a separate place to work with other people, with roles.
- **The staff console** is a second Angular application, `frontend/projects/admin`, served at
  `http://admin.localhost`. Its source directory is called `admin` for historical reasons; this
  change calls it the staff console throughout. Today it is a shell with one screen that prints
  the signed-in session's identity-provider groups, and a violet accent plus a "Staff" badge so it
  is never mistaken for the customer console (`redesign-ui-idp-kit` design D7).
- **"The admin group"** in the owner's sentence is a group at the *identity provider* — the
  separate service (picoidp, in development) that people sign in through. When somebody signs
  in, the identity provider hands the service a signed *identity token* listing facts about the
  person; one of those facts, the **groups claim**, is the list of group names the person belongs
  to, for example `["acme-admin", "picoidp Admins"]`. The owner wants one configured list of group
  names, `admin-groups`, defaulting to `acmealias-admins`: anybody whose groups claim contains one
  of them is **staff**.

So the request is: people in the `acmealias-admins` group get a link to the staff console, and the
staff console shows them, across every account, which domains are in use, which account and which
person they belong to, and how much they are used.

### What stands in the way today

Three things, each verified in the code rather than assumed:

1. **Nothing decides who is staff.** `internal/authz` used to turn group names into four global
   roles via settings such as `PICOALIAS_ADMIN_GROUP`. That mapping was removed (design C10 of the
   accounts change, see the comment in `backend/internal/config/config.go` above
   `SessionIdleTimeout`): "nothing an identity provider says grants authority any more". The groups
   claim is still read (`backend/internal/oidcauth/groups.go`) and still stored on every session
   (`sessions.groups`) and every audit entry (`audit_entries.actor_groups`), but no code decides
   anything from it.
2. **Nobody can actually sign in to the staff console.** The staff surface has its own OIDC
   *client* (the registration at the identity provider an application signs people in through):
   `picoalias-admin`, with `PICOALIAS_STAFF_OIDC_CLIENT_ID`, `PICOALIAS_STAFF_OIDC_CLIENT_SECRET` and
   `PICOALIAS_STAFF_OIDC_REDIRECT_URL=http://admin.localhost/api/admin/auth/callback` configured in
   `development/.env`, the example stacks and production. But no Go code reads those three values —
   `backend/internal/config/schema.go` says so itself ("The other three exist on staff.oidc and are
   read by nothing") — and `/api/admin/auth/callback` falls into the catch-all in
   `backend/internal/httpapi/admin.go` that answers every `/api/admin/*` path with 404. The staff
   console's sign-in button goes to `/api/v1/auth/login`, which starts the *customer* client's flow
   with a redirect back to `console.localhost`, so the browser never comes back to
   `admin.localhost` with a session (session cookies are host-only).
3. **There is no cross-account read anywhere a person can reach.** Every management query is
   confined to one account by a `store.Scope` value and, underneath it, by PostgreSQL *row-level
   security* — a database rule on each tenant table (`projects`, `domains`, `aliases`, …) that hides
   every row whose `account_id` is not the one named for the current transaction. The only way past
   it is `store.CrossAccount`, which sets `app.cross_account = on` for one transaction and is used
   today only by machinery (challenge resolution, API-key lookup, the daily usage snapshot).

### Why now

The customer console has just been ported onto the new UI kit (`redesign-ui-idp-kit`), and the
staff console shares its shell. The owner asked for the staff console to start now, and the
smallest version that is genuinely useful is a read-only window onto activity. It needs exactly the
three foundations above — who is staff, a working staff sign-in, and an audited cross-account read
— which every later staff feature (suspension, support access, blocklists in `staff-plane`) also
needs. Building them under a small, read-only feature is the cheapest place to get them right.

## What Changes

### 1. One setting decides who is staff

- New setting **`staff.admin_groups`** in the configuration file, **`PICOALIAS_STAFF_ADMIN_GROUPS`** as
  an environment variable (comma-separated), default **`acmealias-admins`**. The owner wrote
  `admin-groups`; every key in `config.yaml` is snake_case and lives in a block, so it is
  `admin_groups` in the existing `staff:` block, next to `staff.host` and `staff.oidc`.
- A session is **staff** when its recorded groups claim (after `PICOALIAS_OIDC_GROUP_PREFIX` is stripped,
  as for every group today) contains at least one listed name. Exact, case-sensitive comparison.
  An empty list means nobody is staff.
- There is **one tier**: staff can see everything this change offers; there is no per-permission
  mapping (no `support.access.open`, `account.suspend` and so on in this slice).
- `GET /api/v1/me` (what the customer console asks at start-up) gains `staff` (boolean) and
  `staffConsoleUrl` (the staff console's address, or `null` when the caller is not staff or the
  deployment has no staff surface).

### 2. The staff console gets a working sign-in

- `/api/admin/auth/login`, `/api/admin/auth/callback` and `/api/admin/auth/logout` are implemented
  with the staff OIDC client, and answer only on the staff hostname (`PICOALIAS_STAFF_HOST`,
  `admin.localhost` in development).
- A session records which surface minted it (new column `sessions.plane`, `console` or `staff`).
  A staff session is not accepted by `/api/v1/**`, and a customer session is not accepted by
  `/api/admin/**`. A staff sign-in creates no user row and no personal account: it is not a
  customer arriving.
- The staff console reads `GET /api/admin/me` instead of `/api/v1/me`. A signed-in person who is not
  staff sees one clear refusal screen naming who they are signed in as, the groups the identity
  provider sent, and the group that is needed — with sign-out as its single action.

### 3. Entry points in the customer console

- A staff member sees **"Staff console"** in the avatar (user) menu and in the account switcher
  menu. It opens the staff console in a new tab. Everyone else sees nothing — no disabled item, no
  hint that a staff surface exists.

### 4. Activity views, read-only, across every account

All under `/api/admin/`, all `GET`, all requiring a staff session, all paged with `limit`/`offset`
and the `X-Total-Count` header exactly like the customer console's lists:

| Endpoint | Answers |
| --- | --- |
| `GET /api/admin/domains` | Every domain in use: which account and project, who added it, how many challenges in the chosen period, when last used, its state |
| `GET /api/admin/accounts`, `…/accounts/:id`, `…/accounts/:id/members` | Every account with its owner, size and use; one account's facts and members |
| `GET /api/admin/users`, `…/users/:id`, `…/users/:id/accounts` | Every person with their accounts, domains added, last sign-in and last change; one person's memberships |
| `GET /api/admin/changes` | The audit trail across accounts, filtered by account or by person, without before/after state |
| `GET /api/admin/reads` | The staff log: which staff member looked at what |

The staff console gets four list screens (Domains, Accounts, People, Staff log) and two drill-down
screens (one account, one person), built from the shared kit's tables. Where each number comes
from is stated in `design.md` (D7): challenge counts from `challenge_interactions`, "who added it"
and "last change" from `audit_entries`, sizes from the live inventory tables, last sign-in from a
new `users.last_signed_in_at`. Nothing in this slice reads `project_daily_stats`.

### 5. Every staff read is itself recorded

- New append-only table **`staff_reads`**: one row per staff data request — who (subject, name,
  groups), which view, the filters and paging used, which account or person it was about, how many
  rows came back, when. Written in the same transaction as the read; if the row cannot be written,
  the read is not served.
- It is *not* written into `audit_entries` (the customers' trail of changes), and it is not shown
  to the accounts that were looked at in this slice. Every staff member can read the whole staff
  log, so staff see each other.

### 6. Read-only, and deliberately narrow about what is shown

- The staff tree registers no state-changing route except sign-out. Nothing on any staff screen
  changes anything.
- Never returned: challenge values (the TXT strings), API keys or their identifiers, node
  addresses, client IP addresses (from `challenge_interactions.client_ip` or
  `audit_entries.client_ip`), audit before/after state, session identifiers, invitation tokens.
- No money, credit, plan, price or quota wording anywhere, in line with
  `remove-payment-self-host`. An account shows its kind (`personal`, `team`) and, when set, the one
  state that stops it (`suspended`, from `accounts.staff_suspended`).

### 7. Development identity provider

- The development picoidp blueprint gains the group `acmealias-admins`, with
  `admin@example.com` in it, and the staff application's access policy moves from `acme-admin` to
  `acmealias-admins`, so the identity provider's gate and the service's gate name the same group.
  The example stack's blueprint is changed the same way.

### How `staff-plane` must later be adjusted (not edited by this change)

`openspec/changes/staff-plane` is a large plan for support access, enforcement and blocklists,
written when the product was meant to be a commercial hosted service. This slice ships first and
takes some of its ground. When `staff-plane` is next worked on:

1. **Authorization.** Its decision S1 keeps `internal/authz`'s group-to-role `Mapping` and repoints
   the `PICOALIAS_*_GROUP` settings at seven named staff permissions. That mapping no longer exists
   (removed by C10), and the owner has decided on one list, `staff.admin_groups`, with one tier.
   `staff-plane` must build on `staff.admin_groups` and the staff guard introduced here. If finer
   permissions are ever wanted, they become an *addition* on top of "is staff" (for example a
   second list for suspension), not a replacement for it.
2. **Domain enumeration.** Its `staff-console` spec says "A domain SHALL be reachable only by
   supplying one. The staff surface SHALL NOT offer a listing of all domains" (decision S13: "a list
   of our customers' domains is a map of theirs"). The owner explicitly wants that listing: in a
   self-hosted deployment the domains belong to the organisation running the service, and its own
   administrators are the staff. That requirement and its scenario "Domains cannot be enumerated"
   must be removed from `staff-plane`.
3. **"Search returns no contents."** S13 forbids returning audit entries from a search. This slice
   returns audit metadata (time, actor, action, object label) cross-account, because "by who" is
   the question. `staff-plane` should narrow "contents" to the list this change also refuses
   (challenge values, keys, node addresses, client addresses, before/after state).
4. **Staff read recording.** S6 and S14 call for staff reads to be recorded apart from
   `audit_entries`, possibly summarised per access grant, and leave "where does it live" open. This
   change answers it: `staff_reads`. `staff-plane`'s per-grant summaries should be written there or
   derived from it, not into a second store.
5. **Credit status.** S15 and the "whether it is paid for" requirement are void after
   `remove-payment-self-host`; the account view here shows only kind and suspension.
6. **Capability names.** This change creates the capabilities `staff-authorization` and
   `staff-console`. `staff-plane`'s spec files of the same names must become delta specs against
   them (its remaining requirements stay ADDED; the domain-enumeration one is dropped).
7. **Staff sign-in** is implemented here; `staff-plane` may assume it.

What `staff-plane` keeps unchanged: access grants and `ScopeForStaffAccess`, suspension and its
collateral report, blocklists, presented identities in the customer audit trail, the break-glass
CLI. None of those is contradicted here; they are simply not built yet.

## Capabilities

### New Capabilities

- `staff-authorization`: who is staff (`staff.admin_groups` against the session's groups claim),
  staff sign-in through the staff OIDC client on the staff hostname, separation of staff and
  customer sessions, the read-only staff API tree, and the staff read log.
- `staff-console`: the staff console's screens — the refusal screen, the domains, accounts, people
  and staff-log lists, the account and person drill-downs — what each shows, its paging and
  sorting, and what it never shows.

### Modified Capabilities

- `admin-console`: the customer console shows a staff member a way to the staff console in the user
  menu and the account switcher, and shows everybody else nothing.
- `identity-and-roles`: the time of a person's last sign-in is recorded.
- `accounts-and-tenancy`: staff activity reads join the short list of components allowed to read
  across accounts.
- `audit-trail`: the "confined to the account that reads it" rule is stated for reads made in an
  account; staff reads span accounts and omit before/after state and client addresses.

## Impact

- **Configuration**: `staff.admin_groups` / `PICOALIAS_STAFF_ADMIN_GROUPS` in
  `backend/internal/config/schema.go`, `config.go`, `config.yaml`, the redacted effective
  configuration, and the example `env.example` files.
- **Schema**: one migration (the next free number after `000011`, coordinating with
  `remove-payment-self-host`'s migration): `sessions.plane`, `users.last_signed_in_at`, table
  `staff_reads` with an append-only trigger, index `challenge_interactions (alias_id,
  published_at DESC)`. `backend/internal/store/schema.sql` regenerated.
- **Backend**: `internal/oidcauth` (a second client, plane-aware sessions and cookies),
  `internal/authz` (an `IsStaff` predicate and a staff guard), `internal/httpapi` (staff routes
  replacing the `/api/admin/*` 404 catch-all on the staff host, `/api/v1/me` fields),
  `internal/store` (cross-account staff queries, `staff_reads` insert). The `openapi.yaml` contract
  is unchanged apart from the two `/me` fields: `/api/admin/**` stays undocumented by design.
- **Frontend**: `projects/shared` (API base for the session service, the table and pill pieces the
  staff screens use), `projects/console` (two menu items), `projects/admin` (routes, sidebar
  navigation, six screens, the refusal screen).
- **Identity provider**: `development/picoidp/blueprints/picoalias.yaml` and
  `examples/internal-idp/picoidp/blueprints/picoalias.yaml` (group and policy binding).
  `production/picoidp/blueprints/picoalias.yaml` is listed as an open question.
- **Docs** (`docs/`, non-normative): installation (the setting), troubleshooting (the refusal
  screen), console guide (the staff console).
- **Nothing on the DNS or challenge path** changes: `internal/dnsserver`, `internal/zoneview` and
  the ACME challenge API are untouched.
