## Why

`picoalias` was built to become a **commercial, hosted offering**: one company runs one big
deployment and sells access to it, often called "SaaS" (software as a service: you pay for an
account on someone else's server rather than installing anything). Everything about payment in this
repository follows from that plan. A team account had to be *bought*, it held a credit balance, it
stopped working when the balance reached zero, and personal accounts were deliberately kept small
so that buying a team account was worth it.

That is no longer the plan. The product is now **software an organisation self-hosts**: it runs the
service on its own infrastructure, for its own people and the domains they look after, and nobody
pays anybody through the service. Under that model the payment machinery does nothing useful and
costs a lot:

- **It is dead weight that still has to be correct.** The `PICOALIAS_MONETIZED` switch is off in every
  deployment and was never meant to be turned on in one we don't run. But the code behind it still
  ships. That means a checkout endpoint, a credit column with two database constraints, a
  suspended-for-non-payment state, two console screens and a modal, CLI flags, and around a hundred
  test assertions. Every one of those can break, and every reader has to understand them before
  touching accounts.
- **The documentation misleads the people it is for.** Someone evaluating whether to run this
  themselves reads in the README that it is "ready to deploy as a commercial offering … sold to and
  run for paying customers", finds 25/50/100 EUR top-ups on a parked pricing page, and a
  `--credits 25` flag in the installation guide. None of that applies to them.
- **The limits that existed to sell team accounts would no longer limit anything.** Today a personal
  account (one person, free) has a project quota and cannot read certificate-observation history,
  and a team account has neither restriction *because it was paid for*. Once a team account costs
  nothing, anyone who hits a personal limit just creates a team account. Keeping the limits would
  mean keeping friction that has no purpose left.

The switch was added as "off, not removed" (commit `1454eba`) so that the decision could be
reversed cheaply. This change removes it for good, because the decision has been made.

## What Changes

- **BREAKING (configuration):** `PICOALIAS_MONETIZED` (`limits.monetized`) and `PICOALIAS_PROJECT_QUOTA`
  (`limits.projects_per_personal_account`) are removed. An `PICOALIAS_*` variable the service does not
  know is ignored, so a deployment that still sets either one starts normally and simply gets the
  behaviour it would have chosen anyway.
- **BREAKING (database):** a new migration drops `accounts.credits` and its two constraints
  (`accounts_credits_non_negative`, `accounts_personal_has_no_balance`). Its down migration adds the
  column back with every balance at zero. The balances themselves are not restored, because they
  were never real money.
- **BREAKING (API):** the checkout / credit endpoints and every `credits`, `balance`,
  `monetized` or `funded` field in API responses are removed from `/api/v1` and `openapi.yaml`.
  The `402 Payment Required` refusal goes away. The only remaining reason for an account to be
  unusable is that staff have suspended it, and that is answered with `403 Forbidden`. The
  `418` that withheld certificate-observation history from personal accounts goes too, and so
  does the `409` for a full personal account.
- A team account is created **directly**, with a name and nothing else, and no amount or payment
  step. The "first credit in the same transaction" rule goes away.
- **Personal accounts lose both of their limits**: the configurable project quota is removed, and
  certificate-observation history becomes readable on every account. Personal and team accounts
  now differ in one way only. A personal account has exactly one member, its owner, and cannot be
  transferred. A team account can have members and can be transferred.
- **Staff suspension stays exactly as it is.** It is an operator tool, not a payment tool.
- The console loses the checkout modal, the upgrade screen, the suspended-for-non-payment screen
  and the credits section of Settings. "Create team account" becomes an ordinary create modal.
- `adminctl account create --credits` and any other credit flag is removed.
- The in-flight change `metering-and-credits` is **deleted**, because it plans nothing but billing.
  The in-flight changes `staff-plane` and `move-projects-between-accounts` lose their references
  to credits, funding and billing, and keep everything else.
- README, `docs/`, the marketing site (`site/`), the example and production compose files, and the
  live specs are reworded around self-hosting. `site/disabled/pricing.html` and the `.pricing`
  styles are deleted.
- Archived changes under `openspec/changes/archive/` are **left untouched**. They record what was
  decided at the time, including the decisions this change reverses.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `accounts-and-tenancy`: team accounts are created without funding; the project quota, the
  checkout and the funded/suspended-for-non-payment requirements are removed; staff suspension
  becomes the only thing that makes an account unusable.
- `acme-challenge-api`: the "not usable" refusal is about staff suspension only. There is no
  payment-required status and no funding scenario.
- `admin-console`: the price/no-price requirement is removed. Settings administers members and
  roles but has no credits section.
- `certificate-observation`: history is readable on every account kind, and the "not metered"
  requirement goes, because there is no meter for it to be exempt from.
- `acceptance-harness`: the team arc creates a team account directly instead of buying it, and drops
  the balance-to-zero steps. The quota scenario goes.
- `account-invitations`: resolving a token discloses no inventory or member information; the word
  "billing" goes, because there is no billing information to disclose.

## Impact

- **Backend:** `internal/config` (switch and schema), `internal/store` (account creation,
  `Usable`, funding, a new migration and the `schema.sql` golden file), `internal/inventory`
  (the project quota), `internal/httpapi` (account routes, checkout, the history gate, errors,
  `openapi.yaml`), `internal/adminctl`, `internal/authz` (the
  `account.checkout` audit action), `cmd/picoalias`, and tests including `funding_test.go` in two packages and the
  acceptance suite.
- **Frontend:** `console` account features, routes, guards and Settings; `shared` models and session.
- **Operators:** remove `PICOALIAS_MONETIZED` from their environment if they set it, and run the
  migration, which is automatic on startup. Accounts that existed before the change behave exactly
  as they did with the switch off, and personal accounts gain the two capabilities they lacked.
- **Documentation and site:** README, `docs/installation.md`, `docs/console-guide.md`,
  `docs/troubleshooting.md`, `site/src`, `site/disabled/pricing.html`.
