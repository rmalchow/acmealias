## 1. Configuration

- [x] 1.1 Remove `Monetized` from `internal/config/config.go`, `schema.go` (the field, `toConfig`, the `PICOALIAS_MONETIZED` env binding) and the `ChallengeOptions.Monetized` wiring in `cmd/picoalias/main.go` — done: field, schema field, `toConfig` line and env binding gone; `ChallengeOptions.Monetized` removed from `httpapi` and `main.go`
- [x] 1.2 Remove `ProjectsPerPersonalAccount` / `PICOALIAS_PROJECT_QUOTA` from `config.go`, `schema.go` (default 5, env binding), `config.yaml` (the `projects_per_personal_account` key and its pricing comment) and `config/equivalence_test.go` — done: also the `projects_per_personal_account` default in `limitsBlock.Defaults()`; equivalence-test allowance removed
- [x] 1.3 Check whether the loader refuses an unknown key in a mounted config file; if it does, record in the installation upgrade note (task 8.2) that `limits.monetized` and `limits.projects_per_personal_account` must be deleted from such files — checked: `koanf` unmarshals without `ErrorUnused`, so unknown file keys are ignored, not refused; the upgrade note says so

## 2. Store and schema

- [x] 2.1 Add `000013_drop_account_credits.{up,down}.sql`. Up drops `accounts_credits_non_negative`, `accounts_personal_has_no_balance` and `credits`. Down re-adds `credits bigint not null default 0` with `accounts_credits_non_negative` (design D2) — done as `000013_drop_account_credits` (`000012` is `000012_staff_activity`)
- [x] 2.2 Remove `model.Account.Credits`; reword the `Kind`, `StaffSuspended` and `AccountKindTeam` comments in `model.go` — done
- [x] 2.3 Change `store.Usable` to `Usable(acc) bool` = personal OR NOT staff_suspended, rewrite its doc comment, and reduce `SuspensionReason` to the one operator-suspension sentence (design D3) — done
- [x] 2.4 Delete `ErrAmountNotOffered`, `CheckoutAmounts`, `IsOfferedAmount`, `AccountOwnedBy` and `Credit` from `store/account.go`, and their entries in `isolation_test.go`'s allowlist — done; `CountProjects` deleted too (only the quota used it)
- [x] 2.5 Change `CreateAccountWithOwner` to `(ctx, db, slug, name, userID)` and update every caller and test fixture (`authz/audit_test.go`, `certobserve/worker_test.go`, `httpapi/admin_test.go`, `httpapi/challenge_test.go`, `inventory/inventory_test.go`, `store/account_test.go`, `store/testdb_test.go`, `sweeper/sweeper_test.go`) — done; every fixture in the listed test files updated
- [x] 2.6 Reword the checkout/credit comments in `store/scope.go` (`ScopeForAccount`, `AccountForSelection`), `store/subject.go` and `createPersonalAccount` — done
- [x] 2.7 Move `TestIntegrationPersonalAccountIsMaterializedOnce` and `TestIntegrationConcurrentMaterializationProducesOneAccount` out of `store/funding_test.go` into `store/account_test.go`, rewrite `TestUsableIsTheWholeRule` there as a staff-suspension table, then delete `store/funding_test.go`; delete `TestIntegrationPersonalAccountHasNoBalance` — done; `TestUsableIsTheWholeRule` is now a staff-suspension table
- [x] 2.8 Regenerate `store/schema.sql` and update the comment in `schema_golden_test.go` — done with `UPDATE_GOLDEN=1`; the diff is the three `credits` lines and two constraints
- [x] 2.9 Change `store/role.go`'s "is billed for" error to "owns" (design D7) — done; the store comments about "billed"/"card is charged" reworded too

## 3. Inventory quota and history gate

- [x] 3.1 Delete `inventory.ErrNoRoom`, `Limits.ProjectsPerPersonalAccount` and `checkProjectQuota`; remove the `Limits` parameter wherever it then carries nothing (`httpapi/admin.go` `limits()`, `admin_inventory.go`, `cmd/picoalias/cli.go` `limitsFrom`, `adminctl/inventory.go` `ProjectCreate`) — done; `CreateProject` and `adminctl.ProjectCreate` lose the `Limits` parameter
- [x] 3.2 Delete `errTeamAccountFeature` and `requireTeamAccountFeature` from `httpapi/admin_certificate.go`, and the 418 and `ErrNoRoom` arms of `httpapi/errors.go` — done
- [x] 3.3 Delete or rewrite the tests for both: `httpapi/personal_account_test.go` (quota test, history-gate test), `admin_test.go:628`, `acceptance/personal_test.go` (418 assertion and the out-of-room test); in their place, assert that history is readable on a personal account — done: quota tests replaced by `TestIntegrationAPersonalAccountHasNoProjectLimit`; history tests now expect 200 (httpapi and acceptance)

## 4. HTTP API

- [x] 4.1 Delete the `/checkout/amounts` and `/accounts/:accountId/checkout` routes, `checkoutOffer`, `checkout`, `checkoutAmountsView` and the comments about checkout in `admin.go`; reword `mutateAs`'s comment (it is kept for invitations) — done (routes in `admin.go`, handlers in `admin_accounts.go`); `mutateAs` comment now names its invitation callers
- [x] 4.2 Rewrite `createAccount` to take `{slug, name}`, write one `account.create` audit entry without `credits`, and drop the `account.checkout` entry — done
- [x] 4.3 Remove `Credits` from `accountView`, and the `monetized` parameter from `toAccount` / `toAccountListed`; keep `Suspended` and `SuspendedReason` — done
- [x] 4.4 Remove the owner exception from `selectAccount`, so a suspended account is refused for every member; simplify the suspended-selection tolerance in `/me` to what the picker needs; remove `meView.Monetized` — done; `/me` keeps an empty-authority answer for a selection suspended mid-session
- [x] 4.5 Map `store.ErrAccountSuspended` to 403 in `errors.go`; update `scope.go`'s check to the new `Usable` — done
- [x] 4.6 In `challenge.go`, replace `errUnfunded` (402) with a 403 that keeps "The API key is valid and permitted" and says the operator suspended the account; update the resolve check and the status-table comment — done as `errSuspended`
- [x] 4.7 Update `openapi.yaml`: delete the `CheckoutAmounts` schema and both checkout paths; remove `credits` from `Account` and reword its description; `POST /accounts` becomes "Create a team account" with no `amount` and no 400 for amounts; the select 402 becomes 403; delete the quota text on `POST /projects` and the 418 response — done; `POST /projects` now refers to the shared `NoAccountSelected` 409
- [x] 4.8 Remove `ActionAccountCheckout` from `authz/vocab.go` and `actionClasses`; reword the "billing entity" comment — done
- [x] 4.9 Delete `httpapi/funding_test.go` after turning `TestIntegrationPayingDoesNotLiftAStaffSuspension` and `TestIntegrationChallengeIsRefusedWithPaymentRequired` into staff-suspension tests (403, every member refused, the key still valid); delete `TestIntegrationCheckoutRefusesAnAmountNobodyOffered` and `TestIntegrationCheckoutIsNotAnExistenceOracle` — done: `suspension_test.go` holds `TestIntegrationStaffSuspensionRefusesEveryMember` and `TestIntegrationChallengeIsRefusedForASuspendedAccount`; `newMonetizedAdminEnv`/`newMonetizedEnv` deleted
- [x] 4.10 Adjust the remaining tests: `accounts_test.go` (no `amount`, no credit assertion), `reachability_test.go` (replace `setBalance` with setting `staff_suspended`), `admin_test.go` (checkout rows, `amount` in the body), `personal_account_test.go` (credit assertion) — done; the existence-oracle checkout test in `reachability_test.go` deleted with the route

## 5. CLI

- [x] 5.1 Remove `--credits` from `account create` and delete the `account credit` verb in `cmd/picoalias/cli.go`, including both usage lines — done
- [x] 5.2 Change `adminctl.AccountCreate` to drop `credits` and `monetized`, the offered-amount check, the checkout audit entry and "with %d EUR of credit"; delete `AccountCredit`; rewrite `adminctl/doc.go`'s description of account creation and the repair verbs — done
- [x] 5.3 Remove `--credits` from `development/scripts/seed.sh` — done

## 6. Console

- [x] 6.1 Delete `checkout.modal.ts`; remove `offer`, `buy` and `checkout` from `accounts.service.ts` and add `create(slug, name)` — done; the shared `name-slug.modal.ts` gained an optional `create(slug, name)` callback for the root `/accounts` POST
- [x] 6.2 Keep `new-team-account.component.ts` at `/accounts/new` (the redesign's name for `upgrade.component.ts`): explain what a team account is for, with no price, credit or project-limit rows, and a "Create team account" button that opens the shared `name-slug.modal.ts` (design D6); point `teamAccountGuard`, `PERSONAL_NAV` (label "Team accounts"), the switcher "+" and the picker's "Add a team account" at it — adapted: the redesign already has `new-team-account.component.ts` at `/accounts/new` (and `/upgrade` redirects there); it now shows the three rows and opens the shared dialog. No `/team-account` route and no nav entry: both kinds share one sidebar after the redesign, and the switcher, picker and personal Settings already point at `/accounts/new`
- [x] 6.3 Rewrite `suspended.component.ts` as a plain notice that the operator suspended the account, with no balance and no button — done: pill, name, one line, link back to the picker
- [x] 6.4 Remove the Credits panel, `.balance`, `monetized`, `low()`, `NOT_THE_OWNER` and `addCredit()` from `settings.component.ts` — done
- [x] 6.5 Remove the low-balance strip from `app.component.{ts,html,css}`, and `LOW_BALANCE`, `MARKETING_SITE` (if now unused) and `Account.credits` from `shared/models.ts`; remove `Me.monetized` from `session.service.ts` — done
- [x] 6.6 Remove credit and suspended-owner text from `select-account.component.ts` and `account-switcher.component.ts`, including "free, five projects"; a suspended account is listed and not selectable — done; suspended accounts are disabled in the picker and the switcher
- [x] 6.7 Reword `roles.component.ts` / `roles.models.ts` ("billed to them" → "owns it"), and delete the billing sentence in `project-usage-panel.component.ts` — done; the usage-panel billing sentence was already gone after the redesign
- [x] 6.8 Make `certificate.modal.ts` stop keying on "part of a team account" and always show history — done
- [x] 6.9 Remove the payment-only kit icons (`wallet`, `shopping-cart`) if unreferenced, and update the routes and comments in `app.routes.ts` — adapted: no ng-zorro icon registration exists any more; `wallet` and `shopping-cart` removed from `shared/src/kit/icons.ts` (unreferenced); routes and comments updated
- [x] 6.10 Update the specs: `app.component.spec.ts` (fixture, `signedIn(monetized)`, Upgrade-nav and balance tests), `account-switcher.component.spec.ts`, `role.guard.spec.ts`, `auth.interceptor.spec.ts`; `npm test` and `ng build` both pass — done, plus `audit.component.spec.ts` (the `account.checkout` label is gone); console, shared and admin tests and both builds pass

## 7. Acceptance suite

- [x] 7.1 `accounts_test.go`: delete `setCredits`, `accountView.Credits` and the 402 comment — done; `trySelect` deleted too (no caller left)
- [x] 7.2 `team_test.go`: create the team account by name, delete the monetized/credit assertions, steps 4-7 (lapse, recharge, two checkout audit entries) and the history-is-a-team-feature comment — done: the arc now has the invited member publish with their own key, and asserts one `account.create` entry
- [x] 7.3 `identity_test.go` (`me.Monetized`, personal credit assertion), `mail_test.go` (`amount` body and message), `personal_test.go` (402 wording), `enrollment_test.go` comment — done; personal arc reads the history; `TestThePersonalAccountRunsOutOfRoom…` deleted; `go vet -tags acceptance ./acceptance/...` passes

## 8. Documentation, site and deployment files

- [x] 8.1 README: rewrite the goal section (design D8), delete the "path to strangers signing up" and "ready to deploy commercially" paragraphs and the `SEQUENCE.md` link, reword the account-kinds paragraph near line 228, and remove `--credits 25` — done
- [x] 8.2 `docs/installation.md`: remove `--credits`, the funding/suspension/purchase paragraph, "nothing on an invoice" and the `PICOALIAS_PROJECT_QUOTA` row; add an upgrade note naming `PICOALIAS_MONETIZED` and `PICOALIAS_PROJECT_QUOTA` as removed (with task 1.3's finding) and migration `000013` as automatic — done; upgrade note names migration `000013`
- [x] 8.3 `docs/console-guide.md` (observation "costs nothing", "billing account"), `docs/troubleshooting.md` (402 row, credit warnings) — done
- [x] 8.4 Site: delete `site/disabled/pricing.html` (and `site/disabled/` if empty) and the pricing comment and section in `site/src/index.html`; rewrite the about page's headline and its Payment / "if you were about to pay" / "takes money" passages around running it yourself; delete the `.pricing`, `.compare`, `.row-price` and `.table-scroll` styles after checking with grep that nothing else uses them — done; the section class became `.join`, and the unused `.sub`/`.signup-text` styles went too
- [x] 8.5 Remove `PICOALIAS_MONETIZED` from `production/docker-compose.yml` and both `examples/*/compose.yaml`, and rewrite the `PICOALIAS_ALLOW_ACCOUNT_CREATION` comments without buying, customers or payment — done
- [x] 8.6 Reword `development/picoidp/blueprints/picoalias.yaml` ("per-domain billing"), the `metering-and-credits` / credit-warning comments in `mail.go` and `main.go`, and `backend/cmd/picoalias/dist/index.html` if it is a tracked copy of the site — done; `development/.env` comment too. `picoalias/dist/index.html` is a placeholder whose only hit is "clean checkout" (git)

## 9. OpenSpec housekeeping

- [x] 9.1 Delete `openspec/changes/metering-and-credits/` — done
- [x] 9.2 Edit `openspec/changes/staff-plane/` per design D9: remove the Billing operations row, `account.credit.grant`, S15 and its task and staff-console requirement, and the 402/403 contrast; reword the "paying customer" examples — done; S15 kept as a one-line "Withdrawn" marker
- [x] 9.3 Edit `openspec/changes/move-projects-between-accounts/` per design D9: remove the quota motivation and task 2.4, and replace the upgrade.component references — done (now `new-team-account.component.ts`); its `specs/inventory/spec.md` destination-quota requirement removed too
- [x] 9.4 `openspec validate --all --strict` passes — 24 passed, 0 failed

## 10. Verification

- [ ] 10.1 `scripts/lint.sh`, `go test ./...` (with the test database) and the frontend tests pass — `go test ./...` with the test database, `go vet` (incl. `-tags acceptance`), console/shared/admin tests, eslint, both builds and `scripts/test.sh` pass. `scripts/lint.sh` could not run here: golangci-lint is not installed
- [ ] 10.2 The acceptance suite passes against `./scripts/dev.sh up` — needs the dev stack; run before release
- [x] 10.3 Excluding `openspec/changes/archive/`, `openspec/changes/remove-payment-self-host/`, lockfiles and vendored JS, `git grep -i -E 'monetiz|credits?\b|checkout|billing|billed|invoice|pricing|\bprice|payment|paying|\bpaid\b|\bsaas\b|commercial|EUR\b'` returns only hits that are justified (for example DNS "credited" in the interactions code); list each remaining hit in the commit message — done; remaining hits: git "checkout", "paid for"/"price"/"paying for itself" meaning cost-in-effort, DNS "credits" in the interactions code, the applied `000001`/`000003` migrations, the §5 DDG "commercial message" note in `config.yaml`, the upgrade note in `docs/installation.md`, cross-references to this change in other changes, and `openspec/specs/` (rewritten by this change's delta specs at archive)
