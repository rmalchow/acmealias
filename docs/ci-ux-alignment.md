# CI/UX alignment: acmealias

Branch `ci-ux-align` (from `37e549f`). Guideline: `picorules/ci-ux.md`. Nothing here touches picorules, picogit or picoidp.

## Status

Partly done. Builds, unit tests, lint, the i18n check and the Go tests pass. The token check (`frontend/scripts/check-tokens.mjs`) still fails on naming (C4, C5) and is not demoted to make the gate pass.

## What was applied

- **CSS format (section 2):** SCSS removed from the kit and both apps. Kit styles are plain CSS in `frontend/projects/shared/src/kit/styles/` (`tokens.css`, `acme-tokens.css`, `base.css`, `components.css`, `forms.css`, `overlays.css`, `table.css`, `tabs.css`, `fonts.css`). Component styles are co-located `.css` files with `styleUrl`. The `::ng-deep` rules in app and kit code are gone; three remain only in comments. `!important` remains only in the reduced-motion block.
- **Tokens (section 3):** one token file with the section 3.2 names. Added `--shadow-topbar`, `--color-topbar-text`, `--color-scrim`, `--z-*`, `--dialog-width-sm/md/lg`. The app-only staff accent is `--acme-staff` in `acme-tokens.css`.
- **Brand mark:** the brand SVG is the source of truth. The tile uses `--accent` (`#b5672e`) in both themes, and the mark is filled with `--accent-on` (`#fff`). `--color-brand-mark`, `--mark-plate`, the mint value and the dark black plate were removed.
- **Scrim, sizes, breakpoints:** one scrim token. The 11 modal widths are now the three dialog sizes. Media queries use only the approved values (48rem, 37.5rem), since custom properties cannot be used in `@media`. Literal z-index values are tokens, except one `z-index: 1` in `table.css` and one in `accounts.component.css`.
- **Contrast (section 6):** the sign-in `.where` line uses a muted colour instead of opacity (about 6.4:1). The placeholder is 6.87:1. Control borders stay at 3.27:1 and are noted.
- **Components:** `api-key-table` and `api-key-cells` moved from the kit to `console/src/app/features/apikeys/`. Kit classes renamed to the canonical names (`kit-card`, `kit-notice`, `kit-field-error`, `kit-btn` with modifiers). Consumers updated.
- **Theme (section 12):** light and dark both render. Pre-paint script `frontend/public/theme.js` (external, no inline script, since no CSP exists in the repo). `?theme=light|dark` is read once and removed from the URL. README updated.
- **i18n (section 5):** catalogue in `i18n/` (`en` only, 912 keys in `en/kit.json`, `en/app/{shared,admin,console}.json`). Generator `frontend/scripts/i18n.mjs` (dependency-free). `provideLocale` wires `LOCALE_ID` and `<html lang>`. `ago()` is `Intl.RelativeTimeFormat`; dates use `Intl.DateTimeFormat`. The `extract-i18n` configuration is removed.
- **Checks:** `frontend/scripts/check-tokens.mjs` and the i18n check are called from `scripts/test.sh`. The old perl hex scan is replaced.

## Decisions applied from section 10

| Decision | Default used |
|---|---|
| D1 token names | picoidp names |
| D2 radii | picoidp values |
| D3 person chip | text only |
| D4 gone state | muted text with "(removed)" |
| D5 row menu slot | kept |
| D6 link colour | `--color-primary`, with `--color-link` as an alias |
| D7 narrow wrap | time kept on line 1 |
| D8 browser floor | `light-dark()` only, no fallback block (the owner has not confirmed the floor) |
| D9 shared kit | copied file in this repo; no drift check against picorules (see open) |
| D10 profile language | section 5.6 order; the saved-profile step is not wired (no profile locale exists yet) |
| D11 licence page | no licence page in this app; nothing exempted. Mail templates open |
| D12 right-to-left | logical properties now; RTL code deferred |
| D13 success notice | persistent (`kit-notice`) |
| D14 brand families | separate. Staff violet kept as `--acme-staff`. Mint dropped. Marketing palettes out of scope |
| D15 selector prefix | `kit-` for kit components, app prefix for app components (the C4 renames are not finished) |

## Decision changed from the brief

- Storage key kept as `acme.theme` (guideline 2.4.3 names it). The brief said `acmealias.theme`. One-line change in `theme.ts` and `theme.js` if the owner prefers the other name.
- Account accent: the customer console keeps the kit's default blue. The guideline's `#b5672e` accent gives white text on the fill 4.25:1, below 4.5:1. Owner call.

## Behaviour and copy changes to review

- Relative times: "just now" is now "now", "2 h ago" is now "2h ago".
- Expiry dates use `day()`, so the format changed (e.g. "2 Nov 2026").
- "1 rows" and "1 queries" are now "1 row" and "1 query" (plural forms).
- Project delete hint reads "Delete its 1 domain first" (the generator requires the same placeholders in every plural form, so the one-domain wording with `{n}` is kept).
- The `count()` helper takes a unit (`account`, `challenge`, `change`, `domain`), not a noun.
- Visual, by reading only: align flip on the account switcher menu, the 30rem to 37.5rem breakpoint change in project-detail, the topbar shadow, the table column classes.

## Open

1. **Token check C4 (537 hits) and C5 (156 hits):** the names of app-only classes (`.who`, `.side`, `.identity`, ...) need an app prefix, and duplicate definitions across components need merging. Not done (about 700 edits, too much risk for a blind pass). The gate fails until this is done.
2. **C1 drift check against picorules:** not implemented. It would need a shared file, which the owner ruled out.
3. **Not implemented:** C7 contrast computed from the token file, C8 target sizes, C9 page check, C10 kit reference page, C11 stylelint (no new dependencies allowed).
4. **Authentik mail templates** (`development/authentik/templates/acmealias/`): English only, not touched (D10/D11, section 8.3 item 13).
5. **Server text** (Go backend) is not catalogued.
6. **Profile language (D10):** the saved-locale step of section 5.6 is not wired.
7. **Outgoing `?theme=`** (passing the pick to another app) not implemented; no such link exists in this app.
8. **Generator integrity:** the vendored-compare checksum (C16) has no canonical copy to compare with; the generator header says so.
9. **Browser checks not run:** no paint or flash test in a real browser. Verified only by jsdom specs and the build.
10. **Lint scope:** `ng lint` passes; stylelint is not present.

## Verification

Run from the worktree `frontend/` directory on this branch:

- `npx ng build console` and `npx ng build admin`: exit 0.
- `npx ng test shared --watch=false`: 22 files, 126 tests passed.
- `npx ng test console --watch=false`: 14 files, 137 tests passed.
- `npx ng test admin --watch=false`: 3 files, 19 tests passed.
- `npx ng lint`: all files pass.
- `node frontend/scripts/i18n.mjs --check`: ok, 912 keys, 5 generated files match.
- `node frontend/scripts/check-tokens.mjs`: exit 1, 694 violations `[C21=1 C4=537 C5=156]`. Open item 1.
- `go test ./...` in `backend/`: exit 0.

The worktree `frontend/node_modules` is a symlink to the main checkout's `node_modules` (read only use; gitignored).
