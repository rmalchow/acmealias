## Context

### What is there today

The payment machinery was built in `personal-and-team-accounts` and `public-edition`, and then
switched off in `monetization-switch-and-membership` (both are archived under
`openspec/changes/archive/`). "Switched off" is literal: one boolean, `config.Config.Monetized`
(environment variable `PICOALIAS_MONETIZED`, default `false`), decides whether any of it has an effect.
All the code still ships and still runs. Here is what that machinery consists of, using the names
it has in the code:

- **A balance.** `accounts.credits` is a `bigint` column, a whole number of euros. It has two
  database constraints: `accounts_credits_non_negative` (`credits >= 0`) and
  `accounts_personal_has_no_balance` (`kind = 'team' or credits = 0`). The Go model carries it as
  `model.Account.Credits`.
- **A checkout.** "Checkout" is the shop term for the step where you pay. Here it is
  `POST /api/v1/accounts/{accountId}/checkout`, which adds one of the amounts in
  `store.CheckoutAmounts = {25, 50, 100}` to the balance. A companion endpoint,
  `GET /api/v1/checkout/amounts`, lists those amounts. No card is ever charged; the credit is simply
  written. Every checkout is recorded in the audit trail as action `account.checkout`.
- **Buying a team account.** `POST /api/v1/accounts` takes `{slug, name, amount}`. With
  the switch on, the amount must be one of the offered ones and becomes the opening balance. With
  it off, the amount is forced to 0. The CLI equivalent is
  `picoalias adminctl account create --credits N`, and `adminctl account credit` adds more.
- **Usability.** `store.Usable(acc, monetized)` is the single function that answers "does this
  account work":

  ```
  usable = kind == personal  OR  NOT monetized  OR  (credits > 0 AND NOT staff_suspended)
  ```

  It is enforced in three places: every account-scoped management route (`httpapi/scope.go`),
  selecting an account (`selectAccount`), and the challenge path (`/present` and `/cleanup`, in
  `httpapi/challenge.go`). An unusable account gets HTTP `402 Payment Required`. The account's
  *owner* is let through selection anyway, so that they can reach the checkout and pay.
- **Two limits on personal accounts that exist to make a team account worth buying.** A personal
  account may hold at most `PICOALIAS_PROJECT_QUOTA` projects (default 5), and over that it gets a `409`
  with "use a team account, which has no project limit". It also cannot read certificate-observation
  history: `GET …/certificate/history` answers `418` with "this is part of a team account".
- **Console screens.** `/upgrade` sells a team account. `/suspended` asks the owner to add credit.
  `checkout.modal.ts` takes the amount. Settings has a Credits panel. A low-balance strip warns
  below `LOW_BALANCE = 25` EUR. All of them read `me.monetized` and hide prices when it is off.

Two findings from the survey matter for the decisions below:

1. **Staff suspension has no way to be set.** `accounts.staff_suspended` exists, and `Usable` reads
   it, but no route, CLI verb or screen writes it; only a test does. The in-flight change
   `staff-plane` is the one that will add `account.suspend`. Because `Usable` short-circuits on
   `NOT monetized`, a staff suspension also has no effect today.
2. **The 402 tests are probably red.** `httpapi/funding_test.go` and parts of
   `reachability_test.go` expect 402 for a zero balance. The test configuration never sets
   `Monetized`, so `Usable` answers true and they cannot pass. They will be deleted, so this matters
   only as evidence that the machinery is not being exercised at all.

### What "self-hosted" changes

Under the old plan there was one operator, us, and many customers paying us. Under the new one,
every deployment is run by the organisation that uses it. The same people install it, configure it
and own the domains in it. Accounts still matter, because a self-hosting organisation still has
teams that should not see each other's inventory, and individuals who want a private sandbox. But
nobody inside a deployment is a customer of anybody else, so nothing should cost money and nothing
should be held back to make something else worth buying.

## Goals / Non-Goals

**Goals:**

- No code path, API field, configuration key, CLI flag, console string or live document refers to
  payment, credit, a balance, a price, billing, an invoice or a commercial or SaaS offering.
- Behaviour for an existing deployment is exactly what it is today with `PICOALIAS_MONETIZED=false`,
  plus the two personal-account limits lifted.
- The README and the site describe a product an organisation runs on its own infrastructure.

**Non-Goals:**

- Rewriting archived changes. They are a record of what was decided and why, including the
  decisions this change reverses. Editing them would make the history say something that never
  happened.
- Deciding what staff suspension means for a personal account, or adding a way to set it. Both
  belong to `staff-plane`.
- Removing account kinds. Personal and team accounts remain; they now differ only in membership
  (see D5).
- Changing `PICOALIAS_ALLOW_ACCOUNT_CREATION`. It decides whether signed-in users may create team
  accounts at all. That is an operator choice in a self-hosted deployment too, and it has nothing
  to do with money.

## Decisions

### D1. Delete, rather than leave switched off

The switch was introduced so that charging could be turned on later by changing one variable. In a
self-hosted product, "later" never comes: an organisation is not going to charge its own teams
through this service. Leaving the code switched off would keep its whole cost and none of its
benefit. That cost includes two code paths through every account check, a `monetized` parameter
threaded through four call sites, about a hundred test assertions, and documents that have to
explain why a pricing page exists.

*Rejected: keep the switch and only reword the docs.* The handover from the previous session put it
well: the documentation currently describes the code accurately. Stripping only the words would
leave a `--credits` flag, a checkout endpoint and `credits` in every account response that the
documentation no longer explains.

*Rejected: keep the data model "in case".* A column whose only purpose is a feature that has been
deleted is a trap. The next person to see `credits bigint not null` will reasonably assume
something reads it.

### D2. Drop `accounts.credits` in a new migration, `000013`

Number `000012` was the first free one when this was written; `000012_staff_activity` has since
taken it, so this is `000013`. The new migration `000013_drop_account_credits.up.sql` drops the column, and with it the two
constraints that mention it. The down migration adds the column back as
`credits bigint not null default 0` with `accounts_credits_non_negative`. It does not re-add
`accounts_personal_has_no_balance`, because every row will be zero and so the constraint would be
redundant. Re-adding it anyway would be harmless; leaving it out keeps the down migration honest
about what it restores, which is the shape and not the data. `backend/internal/store/schema.sql`,
the golden copy of the schema that `schema_golden_test.go` compares against, is regenerated.

*Rejected: edit `000001_baseline.up.sql` to never create the column.* Every existing database has
already applied migration 1, and the migration runner tracks versions, not contents. A rewritten
baseline would make a fresh database and an upgraded one differ, and the golden test would only
ever see the fresh one.

*Rejected: keep the column and stop reading it.* See D1.

The balances are not preserved anywhere. They were never money. In every deployment with the
switch off, which is every deployment, each one is 0. Where a test or a hand-run `adminctl`
wrote something else, it is a number nobody paid.

### D3. Staff suspension stays, becomes the only reason an account is unusable, and answers 403

`Usable` becomes:

```
usable = kind == personal  OR  NOT staff_suspended
```

with the signature `Usable(acc *model.Account) bool`. `SuspensionReason` returns one sentence for
the one case: "the account has been suspended by the operator of this service".

Three things change around it:

- **The status is `403 Forbidden`, not `402 Payment Required`.** A 402 tells the caller that paying
  fixes it, and nothing can be paid any more. `staff-plane` had already reached the same answer
  for a different reason: "a staff suspension is `403`, because nothing the customer can do fixes
  it". The refusal must still not be mistaken for a bad API key. The challenge API keeps the
  existing wording, "The API key is valid and permitted", and changes only the remedy, from "add
  credit" to "contact the operator of this service".
- **The owner exception goes.** The owner was let into an unusable account only so they could pay.
  With nothing to pay, a suspended team account cannot be selected by anybody. It stays in the
  picker, marked as suspended, so that it does not seem to have vanished.
- **The personal-account exemption stays.** A staff suspension still does not stop a personal
  account, exactly as today. The comment on `Usable` already names this as the one line
  `staff-plane` will edit when it decides; this change does not pre-empt that decision.

To make the effect concrete: today, with the switch off, a team account row with
`staff_suspended = true` is usable. After this change it is not. Nothing in the product can produce
such a row, so no deployment will notice. It is still a behaviour change in the formula, and it is
the correct one: "suspended but works anyway" only made sense while suspension was tied to money.

*Rejected: delete staff suspension too, since nothing sets it.* `staff-plane` is designed around it
(it calls suspension "one flag, and the existing chokepoint does the rest"). Deleting the column,
the clause and the three enforcement points now, only for `staff-plane` to put them back, would be
churn. The column is not payment machinery; it only lived next to it.

### D4. A team account is created with a name and a slug, and nothing else

`POST /api/v1/accounts` takes `{slug, name}`. A slug is the short, URL-safe identifier, for example
`platform-team` for the name "Platform Team". It still requires `PICOALIAS_ALLOW_ACCOUNT_CREATION`, still
creates the caller as owner, and still selects the new account. The audit trail records one
`account.create` entry, whose `after` no longer carries `credits`. The second `account.checkout`
entry is not written.

`store.CreateAccountWithOwner(ctx, db, slug, name, userID)` loses its `credits` and `monetized`
parameters. That touches two production callers (`createAccount`, `adminctl.AccountCreate`) and
about fifteen test fixtures, all of which currently pass `25, true`.

The audit action `account.checkout` is removed from `authz/vocab.go`. Rows that a deployment already
has with that action **stay in the audit trail**, because an audit trail that a migration edits is
no longer an audit trail. They still display, since the audit listing shows any action string. They
are simply no longer counted in the "credential" class filter, because `ActionClass` returns `""`
for an action it does not know. That trade is acceptable: those rows record credit that was never
money.

*Rejected: keep `ActionAccountCheckout` in the vocabulary for old rows.* It would be the one
payment-named identifier left in the code, kept for rows that are, by D2's argument, meaningless.

### D5. Personal accounts lose both of their limits

| Limit | Today | After |
| --- | --- | --- |
| Project quota | `PICOALIAS_PROJECT_QUOTA`, default 5; the sixth project is a `409` saying "use a team account" | none; `inventory.ErrNoRoom`, `checkProjectQuota` and the config key are deleted |
| Observation history | `418` "this is part of a team account" | readable on every account; `requireTeamAccountFeature` and `errTeamAccountFeature` are deleted |

Both limits existed so that a paid team account offered something a free personal account did not.
Once team accounts are free, anyone who hits a limit creates a team account, so the limits would
stop nobody and only cost a detour.

What remains different between the kinds is **membership**. A personal account has exactly one
member, its owner, and can never be transferred. A team account can have members, roles and an
audit view, and can be transferred. That difference is real, because it is about who can see what.
It still drives the console navigation: a personal account has no Members or Roles screens, and the
navigation offers one way to create a team account. So the admin-console requirement "Navigation
follows the selected account" stands unchanged.

*Rejected: keep the quota as an operator knob.* An operator who wants to limit projects wants it
for every account, not only for the kind a user can trivially avoid. If that need appears, it
should be specified as its own limit, not inherited from a pricing tier.

The status code 418 ("I'm a teapot") was used only by the history gate. It disappears from the
service entirely.

### D6. The console: one create modal, one plain suspended screen, no prices

| Today | After |
| --- | --- |
| `/accounts/new` (`NewTeamAccountComponent`, reached from the old `/upgrade` by a redirect): three rows about people, roles and projects, a credits row behind the switch, and a "Buy now" button behind the switch | `/accounts/new`, the same component: the three rows and a **Create team account** button, nothing behind a switch |
| `checkout.modal.ts`: name, slug and amount | deleted; the button opens the existing shared `name-slug.modal.ts`, which already has the name-to-slug derivation |
| `/suspended`: balance, "Add credit" button | `/suspended`: a "Suspended" pill, the account's name, "Suspended by the operator of this service." and a link back to the picker. No button. |
| Settings → Credits panel; low-balance strip; `LOW_BALANCE` | deleted |
| `teamAccountGuard` → `/accounts/new?from=…` | unchanged |
| `Me.monetized`, `Account.credits` | deleted; `Account.suspended` and `suspendedReason` stay |

This table was rewritten after the console redesign (`redesign-ui-idp-kit`) landed on the same
branch. The redesign had already renamed `upgrade.component.ts` to `new-team-account.component.ts`
at `/accounts/new`, kept `/upgrade` only as a redirect for old links, and given both kinds of
account the same sidebar (Projects, Audit, Settings), moving "add a team account" into the account
switcher, the picker and a personal account's Settings. So there is no `/team-account` route and no
`PERSONAL_NAV` entry to rename; the route this change keeps is `/accounts/new`. ng-zorro is gone,
so there is no icon registration in `app.config.ts` to undo.

The shared `name-slug.modal.ts` posts to a path *inside the selected account*, and a team account is
created at the root `POST /api/v1/accounts` and changes the session's selection on the way. Rather
than a second dialog, the shared one gains an optional `create(slug, name)` callback; the
team-account screen passes `AccountsService.create`, which posts, selects and reloads the session.

The account switcher's "+" button and the picker's "Add a team account" button keep their
behaviour and keep pointing at `/accounts/new`. In the switcher and the picker a suspended account
is listed with its pill and is disabled, since the service refuses to select it for anybody. The kit icons used only for payment (`wallet`,
`shopping-cart` in `shared/src/kit/icons.ts`) are removed, since nothing references them.

*Rejected: drop the explanatory page and open the modal straight from the nav.* The navigation
requirement wants one affordance "naming what would unlock" the missing screens. A modal that only
asks for a name does not say why someone would want one.

### D7. Wording sweep beyond the obvious

The following look like ordinary text but come from the billing model, and are reworded:

- `store/role.go`: "%s is billed for %q and must be able to administer it" becomes "%s owns %q and
  must be able to administer it". The console mirror in `roles.component.ts` changes the same way.
- `project-usage-panel.component.ts`: "Attempts are also what a team account is billed on" is
  deleted.
- `memberView.Owner` comment, `model.go` comments, `mail.go` and `main.go` comments naming
  `metering-and-credits` or a credit warning.
- `development/picoidp/blueprints/picoalias.yaml`: "per-domain billing on a team one".
- `production/docker-compose.yml` and both example compose files lose `PICOALIAS_MONETIZED`. The
  `PICOALIAS_ALLOW_ACCOUNT_CREATION` comment is rewritten. It currently speaks of buying, customers and
  a stand-in payment processor; it will say that it lets signed-in people create team accounts.

The following are **not** changed, because they are not about money: "hosted DNS-01 responder" on
the site (a technical term for a DNS answering service), "hosted URL" in the picoidp templates,
`.gitlab-ci.yml`'s "the cost being paid", and `admin_plan.go`. "Plan" there means the DNS
verification plan, and the proposal's first draft listed it by mistake. The legal-imprint notes
(`§5 DDG`, `§5 TMG`) are reworded only where they say "once this site takes money".

The word **customer** stays where it means "the person whose domain this is". That is a
relationship that exists in a self-hosted deployment too, for example a hosting team serving its
organisation's product teams. It goes where it means "someone who pays us".

### D8. README and site

The README's goal section becomes, in substance:

> **To be software an organisation can run on its own infrastructure** — for its own teams and the
> domains they look after — with the separation between those teams built in rather than bolted on.

The four bullets that follow (accounts own every row, permissions are data, membership is written
by the service, everything privileged is audited) are unchanged. They are exactly as true of a
self-hosted multi-team deployment, and they are the reason the architecture is heavier than the
feature set. The paragraphs about the "path to strangers signing up" and "ready to deploy
commercially" are deleted, together with the link to `openspec/changes/SEQUENCE.md`, which does not
exist.

The site loses `site/disabled/pricing.html`, the parked-pricing comment in `index.html`, the
`.pricing`, `.compare`, `.row-price` and `.table-scroll` styles (if nothing else uses them; this
needs checking), and the "Payment" and "Wait, if you were about to pay" passages in
`about/index.html`. The about page's headline "Being built in the open, and not yet taking money"
becomes one about running it yourself.

### D9. In-flight changes

- `metering-and-credits` is **deleted**. Everything in it is billing: rating, a ledger and deducting
  from the balance.
- `staff-plane` keeps its shape. It loses the "Billing operations" row, the `account.credit.grant`
  permission, decision S15 ("credit status is shown"), the staff-console scenario about an exhausted
  balance, and the 402/403 contrast. That contrast becomes a plain statement that suspension is 403.
  Its examples about "a paying customer" become "a legitimate account".
- `move-projects-between-accounts` loses its "five-project quota makes it inevitable" motivation and
  task 2.4, the destination-quota check, because the quota is gone. Its remaining motivation still
  stands: a person who started in their personal account and later formed a team has no way to
  bring their projects along. References to `upgrade.component.ts` become `new-team-account.component.ts`.

## Risks / Trade-offs

- **[A deployment sets `PICOALIAS_MONETIZED` or `PICOALIAS_PROJECT_QUOTA` and expects it to matter]** → An
  `PICOALIAS_*` variable the schema does not know is ignored by the loader (`envMapper` returns `""`), so
  startup succeeds. That is the right outcome, since both now describe the behaviour the deployment
  gets anyway, but it is silent. The upgrade note in `docs/installation.md` names both variables as
  removed. A mounted config file that still has `limits.monetized` or
  `limits.projects_per_personal_account` must be checked during implementation (task 1.3) to see
  whether the loader refuses unknown file keys. If it does, the upgrade note says so.
- **[An API client sends `amount` or reads `credits`]** → `amount` is ignored as an unknown JSON
  field, and `credits` is simply absent. The only known clients are this repository's console and
  acceptance suite, and both change in the same commit.
- **[Old audit rows named `account.checkout`]** → kept, readable, unclassed; see D4.
- **[The down migration cannot restore balances]** → deliberate; see D2. Rolling back the binary
  without rolling back the migration fails at startup in the usual way, because the old binary
  selects a column that no longer exists. Rollback is: down-migrate to 12, then deploy the old
  image.
- **[Staff suspension now bites, where before it did not]** → no row can currently be suspended;
  see D3.

## Migration Plan

1. Ship the binary with migration `000013`. `PICOALIAS_MIGRATE_ON_START` (default true) applies it on
   startup; otherwise run `picoalias migrate up` first.
2. Operators may remove `PICOALIAS_MONETIZED` and `PICOALIAS_PROJECT_QUOTA` from their environment. Leaving
   them in place has no effect.
3. Rollback: `picoalias migrate down 1`, then deploy the previous image. Every team account comes
   back with a balance of 0. That is what it had before, in every deployment that never turned the
   switch on.

## Open Questions

- Whether `move-projects-between-accounts` is still worth doing without the quota pressure. This
  change only removes its billing references; whether to keep, re-scope or drop it is a separate
  call.
