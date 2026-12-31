> Land `remove-payment-self-host` first, or rebase onto it before section 6 (design, Migration Plan
> step 1). Paths are under `frontend/projects/` unless they say otherwise. "Checked in the browser"
> means: `development/dev` stack up, the screen exercised in the light and the dark theme, and at
> 360 px wide.

## 1. Baseline

- [x] 1.1 Record the current production bundle sizes of console and admin (`ng build`, initial total and styles) in this file under section 11, to compare against at the end
- [x] 1.2 Fix `scripts/build.sh`: it says "building console" and builds only `admin`; build both
- [x] 1.3 Delete `console/src/app/features/domains/acmedns-credentials.modal.ts` (nothing opens it) and the `KeyOutline` registration kept for it

## 2. Angular 22 and Vitest (design D2, steps 1–2; releasable on its own)

- [x] 2.1 `ng update` Angular, CLI and ng-zorro-antd to 20, run the migrations, build both apps, run the tests, check the console in the browser
- [x] 2.2 Same for 21
- [x] 2.3 Same for 22 (ng-zorro-antd 22.x); move the builder to `@angular/build:application` if the migrations have not
- [x] 2.4 Replace Karma with `@angular/build:unit-test` + Vitest + jsdom: add `vitest-base.config.mts` (as in `../idp/frontend`), set `types: ["vitest/globals"]` in the spec tsconfigs, and remove karma and jasmine from `package.json`
- [x] 2.5 Convert all 20 spec files from Jasmine to Vitest syntax, still against ng-zorro, keeping zone.js and `fakeAsync`; all pass
- [x] 2.6 `scripts/test.sh`: run `ng test --watch=false` for each project with Vitest and drop the ChromeHeadless check

> Notes from section 2 (2026-12-09). The browser checks in 2.1–2.3 were not run: the picoalias dev
> stack shares Traefik with another stack that was up. Builds and tests stood in; the browser pass
> happens in 5.10 against a mock API. Departures from the plan: (a) `@angular/animations` is now an
> explicit dependency, because ng-zorro 21+ no longer pulls it in; it leaves with ng-zorro in 9.4.
> (b) `nz-input-group` was removed in ng-zorro 22, so the three filter fields moved to
> `nz-input-wrapper`. (c) TypeScript 6 deprecates `baseUrl`; the `@picoalias/shared` path is now
> `./`-relative instead. (d) TestBed is zoneless from Angular 21 onwards and Vitest has no
> ProxyZone, so `fakeAsync`/`tick` became Vitest fake timers here (task 10.1 is therefore done
> early), and the project-detail spec answers the key and interaction panels, which now render on
> their own. (e) The staff console had no specs and Vitest refuses an empty target, so it got
> `admin/src/app/app.component.spec.ts`. (f) `ng lint` reports 17 components that opt out of
> OnPush, which Angular 22 makes the default; the port rewrites them.

## 3. The kit: styles and tokens (D1, D8, D10)

- [x] 3.1 Create `shared/src/kit/styles/`: `_tokens.scss` (the idp's, plus `--tone-neutral`, `--color-brand-mark`, `--mark-plate` and the `--sidebar-width`/`--page-max` layout tokens), `_base.scss`, `_forms.scss`, all with the `kit-` class prefix kept
- [x] 3.2 Add `_table.scss` (`table.kit-table`, `.kit-table-scroll`, `.row-actions` shown on hover/focus-within and always on `hover: none`), `.kit-pill` with tones, `.kit-seg`, `.kit-dot` status dot, `.kit-tabs`, `.icon-btn`, `.kit-empty`
- [x] 3.3 Add `stylePreprocessorOptions.includePaths` and switch both apps' `styles` in `angular.json` to a new `styles.scss` each (leave `theme.less` loaded before it until section 9)
- [x] 3.4 Replace `@fontsource/barlow*` with `@fontsource-variable/roboto-condensed` (latin, latin-ext) imported from the kit's base; check that `dist/` contains the woff2 files and that no request leaves the origin
- [x] 3.5 `admin/src/styles.scss`: set the staff accent `--accent*` variables to the violet in design D7 (`#6b3fc4`, hover `#5a32a8`, tint `#f3effc`; dark `#b9a0ff`, tint `#251d3d`)

## 4. The kit: components (D1, D3, D4, D5, D6, D11)

- [x] 4.1 `Icon` + `icons.ts` on `lucide`, with the names mapped from the 22 registered ng-zorro icons plus the sidebar's; spec: renders an SVG, `aria-hidden` without a label, `role="img"` with one
- [x] 4.2 `Theme` service (`acme.theme`, follows `prefers-color-scheme` live until a choice is made); spec covers system-follow, live change, and a stored choice surviving a new instance
- [x] 4.3 `Dismiss` directive and `place(anchor, pop, side)` with flip; spec for `place()` against stubbed rects
- [x] 4.4 `[appTooltip]` directive (manual popover, 300 ms delay, shows on focus, sets `aria-describedby`); spec
- [x] 4.5 `app-menu` (trigger + `role="menu"`, arrow keys, Home/End, Escape, outside click, focus back to the trigger); spec
- [x] 4.6 `Dialogs` service, `DialogRef`, `DIALOG_DATA`, `.kit-dialog` styles: `showModal()`, title bar and ×, `dismissible`, `width`, focus restored on close, `<html>` scroll lock while open, stacking; spec covers close with a result, Escape vs non-dismissible, focus return
- [x] 4.7 `confirm(dialogs, {title, message, okText, danger})` → `Promise<boolean>`; rewrite `confirm-action.spec.ts` against it (same assertions: true on OK, false on Cancel and on Escape)
- [x] 4.8 `Notices` service + toast region (success only, 5 s, cleared on navigation), as in the idp
- [x] 4.9 `app-field` (label linked to the projected control, `aria-invalid`, `aria-describedby`, hint/error); spec
- [x] 4.10 `app-toggle` with a `ControlValueAccessor` so `[(ngModel)]` works; spec
- [x] 4.11 `OffsetPaging<T>` (limit/offset, `X-Total-Count`, stale-response guard, `goTo`, `resize`, back to page 1 on `reset()`) and `app-pager`; spec
- [x] 4.12 `app-brand-mark` (inlined `logo.svg`, fill `var(--color-brand-mark)`, on `var(--mark-plate)`: black in light, transparent in dark)
- [x] 4.13 Export everything through `shared/src/public-api.ts`

> Notes from section 4. The kit's specs are in `shared/src/kit/*.spec.ts` (shared: 46 → 74 tests).
> `confirm-action.spec.ts` stays on the old `confirmAction` while screens still call it; the same
> assertions for `confirm` are in `kit/confirm.spec.ts`, and the old spec goes with `confirmAction`
> in 9.2. `DialogRef.closed` is a Promise, so openers change `.afterClose.subscribe(fn)` to
> `.closed.then(fn)`. The confirm puts the focus on Cancel when `danger` is set (Angular's lint
> forbids `autofocus`, so it is done after render).

## 5. The shell and the shared screens (D7)

- [x] 5.1 Rebuild `shared/src/lib/ui/shell.component.ts`: top bar (☰, mark, wordmark, badge, `[shellIdentity]`), `[shellBanner]`, sidebar with icons, drawer + scrim below 48rem closing on navigation/scrim/Escape, `<main>` at `--page-max`; `NavItem` gains `icon`
- [x] 5.2 Rebuild `page-header.component.ts` on the four fixed rows; breadcrumb as `<nav aria-label="Breadcrumb"><ol>`; check that content starts at the same height on every screen
- [x] 5.3 Rebuild `info-box.component.ts` on `.kit-msg` with its collapsible heading and localStorage state; keep `info-box.component.spec.ts`'s assertions, changing only selectors
- [x] 5.4 Rebuild `help-hint.component.ts` on the popover
- [x] 5.5 Rebuild `name-slug.modal.ts` on `Dialogs` + `app-field`; `name-slug.modal.spec.ts` keeps its assertions (derived slug, service error on the field, dialog stays open)
- [x] 5.6 Rebuild `signed-out.component.ts`
- [x] 5.7 Console `app.component.{ts,html,css}`: user menu as `app-menu` (name, roles in this account, theme item, Sign out), banners on `.kit-msg` tones, session-expired dialog non-dismissible; `app.component.spec.ts` updated, keeping nav-per-account-kind, the brand link and session-expired assertions
- [x] 5.8 `account-switcher.component.ts` as `app-menu` with a filter from five accounts up and the "+" item; `account-switcher.component.spec.ts` asserts the filter field's absence and presence instead of `.ant-select-show-search`
- [x] 5.9 Staff `admin/src/app/app.component.ts`: shell with `badge="Staff"` and the staff accent, logout in the user menu; check both consoles side by side
- [x] 5.10 Checked in the browser: navigation, drawer at 360 px, theme switch, Escape and focus return on every menu — *done in review rounds 1–5: Playwright at 1440 and 360 px, light and dark*

## 6. Screens: accounts, invitations, settings, roles

- [x] 6.1 `features/accounts/select-account.component.ts`, `suspended.component.ts` (and `team-account.component.ts` if `remove-payment-self-host` has landed)
- [x] 6.2 `features/invitations/accept-invitation.component.ts`
- [x] 6.3 `features/settings/settings.component.ts`
- [x] 6.4 `features/roles/roles.component.ts`: tables, selects, `NzMessageService` success → `Notices`, error → inline `.kit-msg.bad` next to the action that failed
- [x] 6.5 `features/roles/grant-composer.component.ts` and `role-editor.modal.ts` (its `*nzModalFooter` becomes the dialog's own actions row)
- [x] 6.6 Checked in the browser, including a role edit refused by the service — *done in review rounds 1–5: Playwright at 1440 and 360 px, light and dark*

## 7. Screens: projects and domains

- [x] 7.1 `project-list.component.ts` on `kit-table` + `OffsetPaging` + `.kit-search`; rewrite `project-list.component.spec.ts` to drive the filter and pager, same limit/offset/total/debounce assertions
- [x] 7.2 `project-detail.component.ts`: four tables, 12 tooltips, the openers on `Dialogs`, three confirms on `confirm()`, status dots with text or `aria-label`; `project-detail.component.spec.ts` keeps its DNS-check, chip, delete-confirm and delegation-help assertions
- [x] 7.3 `dns-records-panel.component.ts` (and its spec), `interactions-panel.component.ts` (and its spec, rewritten like 7.1), `domain-status.ts` colour field → tone names (and its spec's expected values)
- [x] 7.4 Modals: `node-create`, `node-edit`, `certificate`, `caa-help`, `delegation-help`
- [x] 7.5 `features/domains/domain-editor.component.ts` and `domain-settings.modal.ts`, and their specs (`input[nz-input]` → the field's input)
- [x] 7.6 Checked in the browser: create project, add node, add domain with a taken name (dialog stays open, service reason on the field), delete a domain (confirm names it), certificate modal, DNS check — *done in review rounds 1–5: Playwright at 1440 and 360 px, light and dark*

## 8. Screens: keys, audit, challenges, usage

- [x] 8.1 `features/apikeys/apikeys-panel.component.ts`, `system-keys-panel.component.ts`, `apikey-create.modal.ts`, `apikey-reveal.modal.ts` (the secret shown once; the "I have copied it" checkbox gates closing)
- [x] 8.2 `features/audit/audit.component.ts`: filters in `<details>`, two date inputs, selects, `kit-table` + `OffsetPaging`; rewrite `audit.component.spec.ts` like 7.1, plus the date range in the query
- [x] 8.3 `features/challenges/challenges.component.ts` and its spec, like 7.1
- [x] 8.4 `features/reporting/project-usage-panel.component.ts`: date inputs, chart colours from tokens; rewrite `usage-locale.spec.ts` per design D6 (labels present, `YYYY-MM-DD` in the query) and delete the `NzI18n` locale pinning
- [x] 8.5 Checked in the browser: create and reveal a key, revoke it, page through audit with a date range, challenges filter — *done in review rounds 1–5: Playwright at 1440 and 360 px, light and dark*

## 9. Remove ng-zorro and the old theme

- [x] 9.1 `grep -rn "ng-zorro\|nz-\|Nz[A-Z]\|\.ant-" frontend/projects` is empty
- [x] 9.2 Remove `provideNzIcons`, `NzModalModule`/`NzMessageModule` providers and `provideNzI18n` from both `app.config.ts`
- [x] 9.3 Delete `shared/src/theme/brand.less`, `globals.css`, both `theme.less`; replace remaining `--ac-*` variables and `.ac-*` classes with kit tokens and classes, then check `grep -rn -- "--ac-\|\"ac-\| ac-" frontend/projects` is empty
- [x] 9.4 Remove `ng-zorro-antd`, `@angular/cdk` and `@fontsource/barlow*` from `package.json`; `npm install`; both apps build
- [x] 9.5 Add a check to `scripts/test.sh` that fails on a hex colour in any component style or `styles.scss` outside `shared/src/kit/styles/_tokens.scss` and the staff accent block — *as built: perl in `scripts/test.sh` scans `*.scss`/`*.css` and the `styles:` literals and `style="…"` attributes in `*.ts` under `frontend/projects`, declaration values only, comments skipped; the one exemption is `_tokens.scss`. The staff accent block was its only hit, so the violet moved into `_tokens.scss` as `--violet-50/300/600/700/950` and `admin/src/styles.scss` maps them onto `--accent*`. The brand SVGs in `public/brand/` are not scanned and keep their fills (drawn outside the page); `kit/brand-mark.ts` reads `--color-brand-mark` and needs no exemption*
- [x] 9.6 Lower the `angular.json` budgets to the measured sizes plus a margin, and record the after-sizes under section 11 — *initial budgets: console warning 600 kB / error 720 kB (measured 496 kB), admin 550 kB / 660 kB (measured 459 kB); `anyComponentStyle` stays at 8 kB / 16 kB*

> Sections 5–9 (2026-12-09): ported by five parallel porters on disjoint file groups, then ng-zorro, `@angular/animations`, `@angular/cdk`, `less`, the Barlow packages, the bridge theme, `brand.less`, `globals.css` and both `theme.less`/`styles.css` removed. Owner rules added on the way and applied everywhere: tables never jump (`table-layout: fixed`, a `<colgroup>` per table, `.kit-clip`, one button label, before-state shaped like after-state, expanded details as a full-width row); related values share a column (name + muted second line). New kit pieces: avatar, copy-button, api-key-cells, tone, empty-state, date-range. The browser checks (5.10, 6.6, 7.6, 8.5) stay open for the second user round.

## 10. Zoneless (D2, step 4)

- [x] 10.1 Replace remaining `fakeAsync`/`tick` with Vitest fake timers (done in 2.5)
- [ ] 10.2 Remove `provideZoneChangeDetection` and the `zone.js` polyfill from both apps and tests; remove `zone.js` from `package.json` — *deferred to a follow-up change; not in this release*
- [ ] 10.3 All tests pass; both consoles checked in the browser end to end (sections 5.10, 6.6, 7.6, 8.5 again) — *deferred to a follow-up change; not in this release*

## 11. Docs, specs and wrap-up

- [x] 11.1 Bundle sizes before (1.1) and after (9.6). Before (Angular 19, ng-zorro, 2026-12-09): console initial 1.61 MB raw / 297 kB transfer, of which styles 625 kB; admin initial 1.25 MB / 221 kB. Tests: console 99, shared 46, admin 0, all passing. After (Angular 22, kit, 2026-12-09): console initial 496 kB raw / 128 kB transfer, of which styles 32 kB; admin initial 459 kB / 120 kB, of which styles 34 kB. Tests: console 138, shared 108, admin 19, all passing.
- [x] 11.2 `docs/console-guide.md`: theme choice, wording that names colours or ng-zorro controls — *theme item in the avatar menu, pills and dots in the kit's tones, CAA optional with the account-URL help behind its ?, screen map from `app.routes.ts` and the project tabs, Check DNS, Settings tabs*
- [x] 11.3 `frontend/README.md`: the kit, where it came from (`../idp/frontend/projects/kit`) and that it is a copy owned here — *rewritten: the three projects, the kit and its rules, test/lint/build commands*
- [ ] 11.4 `npx openspec validate redesign-ui-idp-kit --strict` passes; `npm run lint`, `scripts/test.sh` and `go test ./...` pass
