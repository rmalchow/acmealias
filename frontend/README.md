# Frontend

Two Angular apps and the code they share, in one Angular workspace (`angular.json`).

| Project | What it is | Served at (dev stack) |
| --- | --- | --- |
| `projects/console` | the customer console | `console.localhost` |
| `projects/admin` | the staff console (read-only, across accounts) | `admin.localhost` |
| `projects/shared` | the kit, the shell, the session, models and the staff tables, imported as `@picoalias/shared` | — |

## The kit

The kit is the published package `@pico/pico-uikit` (pinned in `package.json`; the `@pico` scope comes from
the Forgejo registry through `.npmrc`). Its stylesheet is listed in `angular.json` before each app's own, and
its guide is `node_modules/@pico/pico-uikit/` (USAGE.md in the kit's source). The shell, the top bar, the search,
the menus and the theme are the kit's.

What the kit does not provide stays in `projects/shared/src/lib`, as the app's own: `lib/ui` (the dialog
service, confirm, field, pager and paging, toggle, tooltip, sort, notices and the rest), `lib/i18n` (the
generated texts; see `i18n/README.md`), and `lib/styles/app-kit.css` (the kit classes the app still uses that
the package does not have). The app's own mark is `lib/ui/pico-alias-mark`.

Rules:

- **Tokens only.** Colours, spacing and type come from the kit's CSS custom properties (`--color-surface`,
  `--space-4`, `--font-size-m`, …). No hex colours in component styles or `styles.css`; `scripts/test.sh` fails on one.
- **Icons are the kit's.** `<kit-icon name="…">` with the names of the package's `IconName`.
- **Tables use `kit-table` with a `<colgroup>`.** Fixed column widths, so a table does not jump when
  its rows change.

## Commands

From `frontend/`:

```bash
npx ng test console --watch=false   # also: shared, admin (Vitest in jsdom, no browser)
npx eslint projects
npx ng build console                # also: admin
```

The build output goes to `../backend/internal/webui/dist/console` and `…/dist/admin`, which the Go
binary embeds. `scripts/test.sh` at the repository root runs the Go tests and all three frontend
test projects.
