## Why

### Two products by the same owner, built two different ways

Sitting next to this repository is `../idp`, the owner's identity provider. Its two Angular apps, the
admin console and the self-service profile, are built on a **kit**: a small folder of shared
components and stylesheets (`../idp/frontend/projects/kit/src`, about 1,300 lines). It has no
component library. A button is a plain `<button class="primary">`, a card is a
`<section class="kit-section">`, and a dialog is a few lines of code the project owns. Colours,
spacing and type sizes are **design tokens**: CSS custom properties such as `--color-surface`,
`--space-4` or `--font-size-m`, declared once in `_tokens.scss` and read by every component. The
result looks like this (`../idp/docs/screenshots/admin-user.webp`):

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ▣ Administration   [ 🔍 Search users, groups, clients…        / ]   EA E2E ▾ │  top bar
├────────────────┬─────────────────────────────────────────────────────────────┤
│ ▦ Overview     │  Directory › staff › engineering › bob                      │  breadcrumb
│                │  (BB) bob  [No 2FA] [Unverified]                        ⋯  │  headline
│ DIRECTORY      │  Attributes   Access   Audit                                │  tabs
│ ● Users        │  ┌───────────────────────────────────────────────────────┐ │
│   Groups       │  │ User                                         [✎ Edit] │ │  card section
│   Clients      │  │ Username [bob            ]  Email [bob@example.org  ] │ │
│   Folders      │  └───────────────────────────────────────────────────────┘ │
│ ADMINISTRATION │                                                             │
│   Audit log    │                                                             │
└────────────────┴─────────────────────────────────────────────────────────────┘
```

It has a light and a dark theme, follows the operating system's preference unless the user picks one,
sets everything in Roboto Condensed, and draws its icons with Lucide (an open-source SVG icon set,
used as plain imported data with no icon font).

picoalias's two consoles look and are built like nothing else the owner maintains:

- **The customer console** (`frontend/projects/console`, served at `console.localhost`) and **the
  staff console** (`frontend/projects/admin`) are built on **ng-zorro-antd**. That is the Angular port
  of Ant Design, a large component library that brings its own tables, modals, forms, selects, date
  pickers, tooltips and message service. It runs through almost every screen: about 76 `nz-button`,
  62 `nz-form-item`, 27 `nz-table`, 18 `nz-alert` and 14 modals opened through `NzModalService`.
- **The look** is ng-zorro's dark theme, compiled from Ant's Less sources
  (`frontend/projects/shared/src/theme/brand.less`, 396 lines) with a neon accent, `#00ffb0`, on a
  near-black ground, `#05070a`. Making that work took about 30 overrides of Ant's Less variables
  and about 15 hand-written `.ant-*` rules. The neon is too bright to carry white text (1.32:1),
  so Ant's white-on-primary had to be found and reversed component by component.
  `brand.less` says why the override approach lost: *"it only reaches components somebody has
  already looked at"*.
- **The theme is dark only.** The spec says so: *"The console SHALL present a single dark theme"*
  (`openspec/specs/admin-console/spec.md`, "The console presents one theme").

### What the library costs, concretely

- **Upgrades are build risks.** `brand.less` names ~30 of Ant's internal Less variables, so a renamed
  variable in an ng-zorro release is a compile error. Angular and ng-zorro also have to move in
  lockstep: the console is on Angular 19 while the idp is on 22.
- **Icons are fetched unless registered.** ng-zorro resolves an icon it has not been told about by
  fetching it from a CDN. The console runs where no such request can succeed, so the spec carries a
  requirement that exists only because of the library: *"every such asset SHALL be registered ahead of
  use"*. Both `app.config.ts` files keep a hand-maintained `provideNzIcons([...])` list that has already
  drifted. `KeyOutline` is registered and never used, and `question-circle` is used and never registered
  (it works only because ng-zorro happens to pre-register it).
- **Size.** The customer console's initial bundle is 1.59 MB against a 1.6 MB warning budget, and
  most of that is the library's stylesheet (623 kB minified).
- **Tests know the library's insides.** `confirm-action.spec.ts` clicks
  `.ant-modal-confirm-btns .ant-btn-dangerous`, `account-switcher.component.spec.ts` asserts
  `.ant-select-show-search`, and four list specs drive `onQueryParams({pageIndex, pageSize, sort,
  filter})`, which is ng-zorro's table-event shape. They test the library as much as the console.

### Why now

The owner has decided the two products should look like one family and be built one way. The idp's
kit is already written, small and proven. Porting picoalias onto the same approach, rather than
restyling ng-zorro to look like the idp, is a deliberate choice: a re-skin would keep every cost
listed above and add a second override layer on top of the first one.

## What Changes

- **BREAKING (look):** both consoles get the idp's look. That means its palette (neutral greys, a blue
  primary `#0b5cad`, muted status tones), its type (Roboto Condensed, a 15 px body), its card sections,
  and its frame: a top bar, a left sidebar with grouped navigation, and the page head. The neon
  `#00ffb0` leaves the interface and stays only in the logo mark, which sits on a black plate in
  the light theme.
- **BREAKING (spec):** a light theme is added next to the dark one. The console follows the system's
  `prefers-color-scheme` until the user picks a theme in the user menu, and the pick is remembered in
  that browser. This replaces "The console presents one theme".
- **ng-zorro-antd is removed** from `package.json`, along with `brand.less`, the Less build, the
  `@fontsource/barlow*` packages and every `nz-*` element and `Nz*` import. `@angular/cdk` goes too,
  since only ng-zorro needed it.
- **A kit is added at `frontend/projects/shared/src/kit/`**, adapted from the idp's kit, not depended
  on (design D1). It holds the tokens and base, form and table stylesheets, plus components for what the
  idp's kit lacks and picoalias needs: a modal dialog on the native `<dialog>` element, a confirm dialog,
  success toasts, a popover/menu/tooltip primitive on the browser's Popover API, a pager for offset-paged
  lists, a switch, a segmented control, a field wrapper and an icon component on Lucide.
- **The shared shell is rebuilt** (`shared/src/lib/ui/shell.component.ts`): a top bar (mark, account
  switcher, user menu with the theme choice and sign-out), a sidebar that becomes an off-canvas drawer
  below 48rem, and the page head. The staff console keeps a visible difference from the customer one, an
  violet accent and a "Staff" badge, so nobody mistakes which plane they are acting on.
- **Angular is upgraded from 19 to 22** before the port, and the unit tests move from Karma to Vitest,
  as in the idp. Zone.js is removed at the end, once no test relies on `fakeAsync` (design D2).
- **Every screen and modal is rewritten against the kit** without changing what it does. Behaviour
  stays the same: the same routes, the same API calls, server-side filtering and paging, dialogs that
  stay open on failure and show the service's reason verbatim, and destructive actions confirmed in a
  dialog.
- **The specs that test ng-zorro internals are rewritten** to test the console's own markup.
- Dead code found during the survey is removed: `acmedns-credentials.modal.ts` (nothing opens it),
  and `scripts/build.sh` is fixed to build the console as well as the staff console.

## Capabilities

### New Capabilities

None. The kit is how the console is built, not something the service offers. What an operator can
rely on from it (themes, keyboard use, contrast, small screens) is written into `admin-console`.

### Modified Capabilities

- `admin-console`:
  - "The console presents one theme" becomes a light and a dark theme that follow the system until
    the user chooses.
  - "The console loads nothing from the network at runtime" loses its clause about registering icons
    with the component library, because there is no component library. The requirement that nothing
    leaves the origin stays.
  - New requirements: the console is usable at narrow widths, everything in it is reachable and
    operable with the keyboard, text meets a contrast floor in both themes, and the staff console is
    told apart from the customer one at a glance.

## Impact

- **Code:** all of `frontend/projects/{console,admin,shared}`: about 12,600 lines; the files that
  import ng-zorro hold about 11,400 of them (specs included). `frontend/angular.json`, `package.json`,
  `package-lock.json`, `tsconfig*.json`, `eslint.config.js`.
- **Build:** `Dockerfile` (stage 1 runs `ng build`; no change in shape), `development/compose.yaml`
  (`web-console` and `web-admin` run `ng serve` and stay the same), `scripts/test.sh` (Karma with
  ChromeHeadless becomes Vitest with jsdom, so the Chrome check goes), `scripts/build.sh`.
- **Backend:** none. `backend/internal/webui` embeds `dist/` exactly as before, and the API is not
  touched.
- **Other changes in flight:** `remove-payment-self-host` deletes `checkout.modal.ts`,
  `upgrade.component.ts`, the low-balance strip and the Credits panel. It should land **first**, so
  this change does not port about 600 lines that are about to be deleted. `staff-plane` will add
  screens to `frontend/projects/admin`; once this change lands it builds them on the kit.
- **Not in this change, but the same direction:** the marketing site (`site/`) and the picoidp
  sign-in brand (`development/picoidp/branding/custom.css`) go calm in a sibling change,
  `calm-outward-surfaces`. The shaping proposal with sketches of every surface is
  `docs/proposals/redesign-ui/`.
- **Docs:** `docs/console-guide.md`, wherever it names a colour, a control by its ng-zorro look, or
  the dark theme.
