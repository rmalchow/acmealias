## Context

The proposal explains why picoalias's two consoles leave ng-zorro and take on the look and build
approach of the owner's identity provider, `../idp`. This document explains how. It is written for
someone who knows neither codebase, so every term is explained where it first appears, and each
decision records what was turned down as well as what was chosen.

### The two codebases, side by side

| | picoalias today | idp (the reference) |
| --- | --- | --- |
| Angular | 19.2, with zone.js | 22.3, zoneless |
| Components | ng-zorro-antd 19.3 | own kit, `frontend/projects/kit/src`, ~1,300 lines |
| Styles | Less, compiled from Ant's sources + `globals.css` | SCSS partials: `_tokens`, `_base`, `_forms`, `_tabs` |
| Theme | dark only, neon `#00ffb0` | light + dark, blue `#0b5cad`, follows the system |
| Font | Barlow / Barlow Condensed, bundled by `@fontsource` | Roboto Condensed, served by the Go backend |
| Icons | `nz-icon`, registered with `provideNzIcons` | `lucide` data, `<idp-icon name="…">` |
| Tests | Karma + Jasmine in headless Chrome | Vitest in jsdom |
| Forms | template-driven `[(ngModel)]` in 21 files | native inputs bound to signals, no forms module |
| Dialogs | `NzModalService.create({nzContent: …})`, 14 openers | none: inline confirm swap, popovers |
| Lists | `nz-table` with server paging, 4 screens | `<ul class="rows">`, cursor-paged |

Two terms recur below:

- **Zone.js / zoneless.** Angular has to know when to re-render. Zone.js does this by patching every
  browser API that can be asynchronous (timers, events, `fetch`) and re-rendering after each one.
  "Zoneless" drops the patching and re-renders only when a **signal** that a template reads changes.
  A signal is a value holder that tells its readers when it changes (`count = signal(0)`, read as
  `count()`). picoalias's newer components already keep their state in signals. The older ones and
  several specs (`fakeAsync`/`tick`, which control zone.js's notion of time) still rely on zone.js.
- **Server paging.** A list screen asks the API for one page (`GET /api/v1/projects?limit=25&offset=50&q=web`)
  and reads the total from the `X-Total-Count` header. The spec requires this ("Every list in the
  console is filtered and paged by the service"). Today `nz-table` emits a `(nzQueryParams)` event
  `{pageIndex, pageSize, sort, filter}` that each screen converts into `limit`/`offset`.

### Constraints carried over unchanged

From `openspec/specs/admin-console/spec.md`, none of which this change relaxes:

- Every screen opens with the same header block: breadcrumb, headline and subheadline, with space
  reserved for all three.
- Creation happens in a modal dialog. A failed submission keeps the dialog open with the typed
  values and the service's reason, shown verbatim next to the field it names. A success with
  warnings stays open until dismissed.
- Destructive actions are confirmed in a dialog that names the object, and never in `window.confirm`,
  which a browser lets a user switch off for the site.
- Row-level destructive actions are icons with a tooltip and an accessible label.
- Nothing is fetched from another host at runtime.

## Goals / Non-Goals

**Goals:**

- The customer console and the staff console look like the idp's apps and are built the same way:
  tokens, a small owned kit, native elements, signals, Lucide.
- No ng-zorro, no `@angular/cdk`, no Less. The design tokens become the only source of colour,
  spacing and type.
- Every behaviour the specs describe survives, screen for screen. The port is a re-implementation,
  not a redesign of flows.
- The new spec requirements hold: light and dark themes, a contrast floor, keyboard operation, and a
  usable layout at 360 px.
- The staff console stays visibly different from the customer console.

**Non-Goals:**

- **Changing flows, wording or information architecture.** The routes, the screens, which modal
  opens from where and what each says all stay. Where the new frame forces a placement (navigation
  moving from a row under the bar into a sidebar), only the placement changes.
- **The marketing site (`site/`) and the picoidp sign-in page.** They go the same calm way, but
  in their own change, `calm-outward-surfaces` (see `docs/proposals/redesign-ui/changes.html`). Both
  are hand-written CSS with no ng-zorro and nothing in common with this port's code. They only need
  this change's token values (D8), so they are reviewed and archived separately.
- **Sharing code with the idp at build time.** See D1.
- **Replacing template-driven forms with signal-bound native inputs**, as the idp does. See D6.
- **Search in the top bar.** The idp's live search exists because its directory is one big object
  space. picoalias's lists each have their own filter, and nothing asks for a global one.

## Decisions

### D1. The kit is copied into `frontend/projects/shared/src/kit/` and adapted, not shared with the idp

The idp's kit is the starting point, file by file: the tokens, base and form stylesheets, and
`Icon`, `Toggle`, `Theme`, `Dismiss`, `UserMenu` and `TopBar`. It is copied, renamed from the `idp`
prefix to picoalias's `app` prefix, and then owned here. It sits under the existing `shared` project
and is imported through the existing `@picoalias/shared` path alias, so a screen writes:

```ts
import { Icon, Dialogs, Pager, Field } from '@picoalias/shared';
```

and an app's `styles.scss` writes:

```scss
@use 'tokens'; @use 'base'; @use 'forms'; @use 'table'; @use 'shell';
```

with `stylePreprocessorOptions.includePaths: ["projects/shared/src/kit/styles"]` in `angular.json`, as
the idp does.

The idp's kit hard-codes idp specifics, and the copy fixes them on the way in:

| idp kit | picoalias kit |
| --- | --- |
| `Footer` says "PicoIDP" and links GitHub | no footer: picoalias has none today and the spec asks for none |
| `UserMenu` items: Administration, My profile, theme, Sign out (link to `/logout`) | display name and the roles held in the selected account (as the current dropdown shows), the theme item, and Sign out calling `session.signOut()` |
| `http.ts` sends a 401 to `/login?return=…` | dropped: picoalias's `auth.interceptor.ts` and the session-expired dialog already handle a 401 |
| `Theme` stores under `idp.theme` and passes `?theme=` between hosts | stores under `acme.theme` and does not pass the theme between hosts (the customer and staff consoles are separate products for separate people) |
| `Brand` falls back to the PicoIDP mark | `BrandMark`: the picoalias mark from `public/brand/logo.svg`, inlined (see D9) |

**Rejected: publish the idp's kit as an npm package, or pull it in as a git submodule.** That
would keep the two in step for free. But the two products would then share a release cycle: a kit
change made for the idp's directory screens would land on picoalias's next `npm update`, and a fix
needed here would wait for an idp release. Two personal projects with one maintainer do not need
that coupling. Copying 1,300 lines once is cheaper than versioning them forever. If the copies drift
far enough to matter, extracting a package later is still possible, and by then the shared part will
be known rather than guessed.

**Rejected: import the idp's kit by relative path** (`../../idp/frontend/projects/kit`). It breaks
the Docker build, which sees only this repository, and it makes picoalias unbuildable for anyone
without a second checkout next to it.

### D2. Upgrade Angular to 22 first, under ng-zorro. Then port. Go zoneless last.

The upgrade is a phase of its own, before any screen changes:

1. `ng update @angular/core@20 @angular/cli@20 ng-zorro-antd@20`, then 21, then 22. Each step runs
   Angular's own migrations: control flow, `inject()`, the `application` builder from
   `@angular/build`, which the idp uses. ng-zorro publishes a release for each Angular major
   (`ng-zorro-antd@22.2.1` declares `@angular/core ^22.0.0`), so the console keeps working at every
   step and can be checked in the browser between steps.
2. Swap Karma for Vitest (`@angular/build:unit-test` with `runnerConfig`, as in the idp's
   `vitest-base.config.mts`). The existing specs move from Jasmine to Vitest syntax (`spyOn` →
   `vi.spyOn`, `jasmine.createSpyObj` → objects of `vi.fn()`), still against ng-zorro, and must pass.
   zone.js stays for now, because `fakeAsync` needs it.
3. The port (D3–D10) happens on Angular 22.
4. Last, remove zone.js: drop `provideZoneChangeDetection` and the `zone.js` polyfill, and replace
   the remaining `fakeAsync`/`tick` with `vi.useFakeTimers()`/`vi.advanceTimersByTimeAsync()`. By then
   every component is OnPush and signal-driven, because the port wrote them that way.

Why this order: the upgrade is mechanical and has tooling. Done first, it is a small diff that can be
reviewed and reverted on its own, and it is checked against a console whose look has not changed, so
any breakage is the upgrade's and nothing else's. The port then uses the same Angular APIs as the
idp's kit (`linkedSignal`, `afterNextRender`, signal `input()`/`model()`, all stable by 22), so the
copied code needs no back-porting.

**Rejected: port on Angular 19, upgrade afterwards.** No library would hold back the upgrade, but
the kit would have to be back-ported to 19's APIs and forward-ported again, and Karma specs written
during the port would be rewritten for Vitest afterwards. Every spec would be touched twice.

**Rejected: go zoneless during the upgrade.** ng-zorro's overlay components were written for
zone.js. Turning zone.js off while they are still in place means debugging the library's change
detection, for components about to be deleted.

### D3. Dialogs are the native `<dialog>` element, opened through a `Dialogs` service that keeps today's opener shape

A `<dialog>` opened with `showModal()` is the browser's own modal. It is drawn in the **top layer**
(above everything, with no z-index fights). It makes the rest of the page **inert**, so it cannot be
clicked or tabbed into. It closes on Escape unless that is prevented, and its `::backdrop`
pseudo-element dims the page. None of this can be switched off by the user the way
`window.confirm` can, which is what the spec's "a dialog the browser cannot suppress" asks for.

The kit adds a `Dialogs` service whose call shape mirrors `NzModalService.create`, so the 14 opener
functions change their insides and their callers barely change at all. Before, in
`node-create.modal.ts`:

```ts
export function openNodeCreateModal(modal: NzModalService, data: NodeCreateData) {
  return modal.create<NodeCreateModalComponent, NodeCreateData, Node>({
    nzTitle: 'Add node', nzContent: NodeCreateModalComponent, nzData: data, nzFooter: null, nzWidth: 480,
  });
}
// inside the component
private ref = inject(NzModalRef);  private data = inject(NZ_MODAL_DATA);   … this.ref.close(node);
```

After:

```ts
export function openNodeCreateModal(dialogs: Dialogs, data: NodeCreateData) {
  return dialogs.open<NodeCreateModalComponent, NodeCreateData, Node>(NodeCreateModalComponent, {
    title: 'Add node', data, width: '30rem',
  });
}
// inside the component
private ref = inject(DialogRef<Node>);  private data = inject(DIALOG_DATA);  … this.ref.close(node);
```

`Dialogs.open` creates a `<dialog class="kit-dialog">` on `document.body` and renders the title bar
and close button. It creates the content component inside with `createComponent`, providing
`DialogRef` and `DIALOG_DATA` through an element injector, attaches it to the `ApplicationRef`, and
calls `showModal()`. It remembers `document.activeElement` and gives focus back to it on close (the
spec's "focus returns after a dialog"). `DialogRef` exposes `close(result?)` and `closed: Promise<R |
undefined>`. Options: `dismissible` (default true; false ignores Escape by cancelling the `cancel`
event, ignores backdrop clicks and hides the ×), `width`.

**Confirm** is a `confirm(dialogs, {title, message, okText, danger})` function on top of it that
resolves to `boolean`. It has the same signature `confirmAction` has today, so its six call sites
change only the first argument.

**The session-expired dialog** becomes a component in `app.component.html` that owns a `<dialog>`
and calls `showModal()` from an `effect()` on `session.expired()`, with `dismissible: false`
behaviour: there is nothing to go back to, so Escape does nothing.

**Rejected: the idp's inline confirm** (`idp-confirm`, where the button turns into "Delete bob?
[Confirm] [Cancel]" in place). It is lighter, but the spec requires a dialog that names the object
and states the consequence. "Deleting example.org also removes its 4 DNS records and stops
certificate observation" does not fit in a table row's action cell on `project-detail`, which
already holds three icons. The spec would have to be weakened to allow it, and nothing in this
change wants that.

**Rejected: `@angular/cdk/dialog`.** It works and is well-tested, but it is the one thing that
would keep `@angular/cdk` in `package.json`, for features (portals, scroll strategies, overlay
positioning) that the native element now provides. The idp ships without the CDK, and so can this.

### D4. Popovers, menus and tooltips use the Popover API, positioned by one small function

ng-zorro provides `nz-dropdown` (the user menu), `nz-popover` (`help-hint`), `nz-tooltip` (27 uses,
mostly row icons) and `nz-select`'s dropdown. The browser's **Popover API**, the `popover` attribute
with `showPopover()`/`hidePopover()`, gives the hard parts. The element goes into the top layer, so it
is never clipped by a table's `overflow: auto`. `popover="auto"` closes on outside click and Escape
(**light dismiss**), and only one auto popover is open at a time.

What the API does not do is place the popover next to its trigger. The kit has one function,
`place(anchor, pop, side)`, which reads `getBoundingClientRect()` of both elements, puts the popover
below, above or beside the anchor, flips it if it would leave the viewport, and re-runs on scroll and
resize while open. About 40 lines.

Three things are built on it:

- **`[appTooltip]`** directive: shows a short text on hover and on keyboard focus, after a 300 ms
  delay. It is `popover="manual"`, so it does not steal light dismiss from a menu. The directive also
  sets `aria-describedby`, so a screen reader announces the text. A row's delete icon carries both:

  ```html
  <button class="icon-btn" appTooltip="Delete example.org" aria-label="Delete example.org"
          (click)="remove(d)"><app-icon name="delete" /></button>
  ```

- **`app-menu`**: a trigger button plus a `role="menu"` list with arrow-key, Home/End and Escape
  handling, taken from the idp's `UserMenu`. It is used for the user menu and the account switcher.
- **`app-help-hint`** (existing component, re-implemented): a `?` button that opens a popover with
  a heading and paragraphs.

**Rejected: CSS anchor positioning** (`anchor-name`/`position-anchor`). It would make `place()`
unnecessary, but it is far newer than the Popover API and its support across browsers is less settled,
and the owner's own browser is not the only one an operator might use. Once it is safe everywhere, deleting `place()` is a small follow-up.

**Rejected: the `title` attribute for tooltips.** It is not shown on keyboard focus or on touch,
and the spec's "an icon action is still announced… when hovered" is about everyone who hovers, not
only mouse users.

### D5. Lists stay tables. A `Pager` and an offset `Paging` replace `nz-table`'s paging.

The idp draws its lists as `<ul class="rows">` that turn into a CSS grid on wide screens. picoalias's
lists are tabular: an audit entry has a time, an actor, an action, a project and a detail. A DNS record
has a type, a name, a value and a state, and the reader scans down a column to compare. A native
`<table>` with `<th scope="col">` gives screen readers the column header for each cell for free. So
the kit adds `_table.scss` (`table.kit-table`: dense rows, a sticky header, row hover,
`.row-actions` that show on row hover or focus-within and always on touch, as in the idp's rows) and
wraps every table in `.kit-table-scroll`, which scrolls sideways below 48rem (the spec's
narrow-screen requirement).

Paging moves out of the table into a class, adapted from the idp's `Paging<T>` (`paging.ts`). The idp
pages with a **cursor**, an opaque "continue after this item" token. picoalias's API pages with
**offset**: "skip 50, take 25", which allows jumping to page 4 directly. So the kit's `OffsetPaging<T>`
keeps signals `items`, `total`, `page`, `size`, `loading` and `error`, builds `limit`/`offset` and
reads `X-Total-Count`. Like the idp's, it drops a response that arrives after a newer request was
sent (a sequence counter), so typing quickly in the filter cannot show the results for "we" after the
results for "web". `app-pager` renders the page-size select, previous/next, and page numbers.

The four specs that drove `onQueryParams({pageIndex, pageSize, sort, filter})` are rewritten to
drive the screen's own `paging.goTo(3)` / `paging.resize(50)` / filter input, and keep asserting what
they assert today: the `limit`/`offset` sent, the total shown, the return to page 1 when the filter
changes, and the debounce.

**Rejected: the idp's `ul.rows` lists.** They suit the idp's chips (avatar + name + path) and
collapse well on phones, but they give up column headers, which is a real loss for the audit trail
and the DNS records. A table that scrolls within its section is the better trade for this content.

### D6. Forms keep `[(ngModel)]`. The kit styles native controls and adds a `Field` wrapper.

picoalias's forms are **template-driven**: inputs bound with `[(ngModel)]` from `FormsModule`, 68
bindings in 21 files, with validators such as `wildcard.validator.ts` written as `ngModel`
directives. `ngModel` works on any native `<input>`, `<select>` or `<textarea>`, so removing
`nz-input` from an input changes nothing about its binding.

What `nz-form-item`/`nz-form-label`/`nz-form-control` did (label, control, error under it, red
border when invalid) becomes one wrapper:

```html
<app-field label="Slug" [error]="fieldError('slug')" hint="Lower-case letters, digits and dashes.">
  <input name="slug" [(ngModel)]="slug" required />
</app-field>
```

`app-field` links the label to the control (it gives the projected control an `id` if it has none),
sets `aria-invalid` and `aria-describedby` on it, and shows the hint or the error below it. The
error is the service's own message, unaltered, as the spec requires. The idp's `_forms.scss` styles
the control itself. Its rules are wrapped in `:where()`, so they have zero specificity and any
component rule beats them.

Other form controls:

| ng-zorro | kit |
| --- | --- |
| `nz-switch` (8) | `app-toggle`, the idp's: a native checkbox with `role="switch"`. It supports `ngModel` through a small `ControlValueAccessor` (the interface Angular forms use to bind a custom control) added in the copy. |
| `nz-checkbox` (6) | native `<input type="checkbox">` inside a `<label>` |
| `nz-radio-group` + `nz-radio-button` (4) | `.kit-seg`, a segmented control: native radios in a `role="radiogroup"`, styled as joined buttons |
| `nz-select` (16) | native `<select>`, except the account switcher (D7) |
| `nz-range-picker` (2: audit, usage) | two native `<input type="date">`, labelled From and To |
| `nz-input-group` with a search icon (6) | `.kit-search`, the idp's pill search field |
| `nz-collapse` (audit's filter panel) | `<details>`/`<summary>` |

**Rejected: rewrite the forms to the idp's style** (no forms module, `[value]`/`(input)` bound to
signals). It would match the idp more closely, but it would turn a restyling of 21 forms into a
rewrite of their validation and dirty-tracking, in the same diff as the visual port. If it is ever
wanted, it is its own change, and much easier once the markup is plain.

**Native date inputs and locale.** `usage-locale.spec.ts` exists because ng-zorro's range picker
followed the library's locale setting (`NzI18nService`), which had to be pinned to English. A native
`<input type="date">` is drawn in the browser's language instead, and the value it gives the code is
always `YYYY-MM-DD`. The spec is rewritten to check that the From and To labels are present and that
the query is built from that format. The locale pinning (`provideNzI18n`) is deleted.

### D7. The shell: top bar, sidebar, page head, and the staff console's difference

`shared/src/lib/ui/shell.component.ts` is rebuilt on the idp admin app's frame, keeping its inputs
(`home`, `nav`, `badge`, `tone`) and its content slots (`[shellIdentity]`, `[shellBanner]`):

```
┌────────────────────────────────────────────────────────────────────────────┐
│ ☰  ◆ PicoAlias  [Staff]          [ ▣ acme-corp ▾ ]            (AL) Ada ▾  │  3.25rem
├──────────────┬─────────────────────────────────────────────────────────────┤
│ banner slot: "You are a member of acme-corp and have no role yet…"         │
├──────────────┼─────────────────────────────────────────────────────────────┤
│ ▤ Projects   │  Projects › web-prod                         (page head)    │
│ ⟲ Audit      │  web-prod                                                   │
│ ⚙ Settings   │  3 domains · 2 nodes                                        │
│              │  ┌ card ────────────────────────────────────────────────┐  │
└──────────────┴─────────────────────────────────────────────────────────────┘
```

- **Navigation** moves from the row under the bar into a left sidebar (`--sidebar-width: 15rem`),
  with an icon per item, as in the idp. Below 48rem the sidebar becomes an off-canvas drawer with a
  scrim, opened by the ☰ button and closed on navigation, scrim click or Escape. `NavItem` gains an
  `icon` field. The customer nav keeps its account-kind logic (`app.component.ts`'s `nav()`).
- **The account switcher** stays in the bar and always renders (design C12 of the accounts change:
  the bar keeps its shape on the day a second account is bought). It becomes an `app-menu` whose
  items are the accounts, with a filter field at the top from five accounts up, which is today's
  `nzShowSearch` threshold. The "+" for a new team account stays an item at the bottom.
- **The page head** (`app-page-header`) is rebuilt on the idp's `page-head` grid: four rows of fixed
  height (breadcrumb 1.5rem, headline 2.5rem, subheadline 1.5rem, tabs 2.5rem). Content therefore
  starts at the same height on every screen even when a row is empty, which is exactly the spec's
  "Every screen opens with the same header block". The breadcrumb is a plain `<nav
  aria-label="Breadcrumb"><ol>`, replacing `nz-breadcrumb`.
- **The staff console** sets a different accent through the same hook the idp uses for its themed
  brand. The idp's tokens read `--accent`, `--accent-text`, `--accent-text-dark`, `--accent-on` and
  `--accent-hover` when present and fall back to blue otherwise. `projects/admin/src/styles.scss`
  sets them to a **violet**: `#6b3fc4` as the fill and as text on light surfaces (6.7:1 on white,
  white text on it at the same ratio), `#5a32a8` on hover, `#f3effc` as its subtle tint; on dark
  surfaces `#b9a0ff` (7.9:1 on `#161a20`, with `#0e1116` text on it at 8.6:1) and `#251d3d` as the
  tint. A "Staff" badge in that colour sits next to the mark on every screen. It carries the intent of
  today's gold `#faad14`, which exists so that nobody acting on another tenant's data forgets that
  they are, without borrowing a status colour to do it. Sketch:
  `docs/proposals/redesign-ui/staff-accent.html`, option B.

  If the badge proves too faint on read-only screens, which have few buttons and so little accent,
  the first remedy is a 2–3 px violet rule under the top bar, before anything heavier.

**Rejected: amber** (`#8a5a00` / `#f0b45a`), continuing today's gold. It is the warn tone (D8), so in
the staff console a warning looks like chrome and the chrome looks like a warning: the "Suspended"
pill, the "no administrator" notice and the selected nav item become the same colour. These are
exactly the screens staff spend their time on.

**Rejected: a dark top bar with the blue accent kept.** It is the calmest in the light theme and adds
no hue. But in the dark theme the bar is barely lighter than the page, so the signal falls back on
the badge alone, and it would be the one place picoalias's frame differs from the idp's light bar.

**Rejected: keep the horizontal nav row under the bar.** It is what picoalias has, and the customer
nav has only three items. But the staff plane (`openspec/changes/staff-plane`) will add accounts,
users, the served zone and audit to the staff console. A row of eight items wraps on a laptop, while
a sidebar with group labels ("Tenants", "Platform") absorbs them. Both consoles share one shell, so
they share its layout.

### D8. Tokens: the idp's palette, plus three status tones picoalias needs

`_tokens.scss` is the idp's (semantic `--color-*`, `--tone-*`, the spacing, radius and type scales,
and the light and dark mixins), with additions for picoalias's **status vocabulary**. Today
`domain-status.ts` and the templates colour state with ng-zorro's tag presets, and the distinction
between them carries meaning (`brand.less` keeps preset blue apart from green for exactly this
reason):

| state, e.g. | ng-zorro today | kit tone | light text / background | dark text / background |
| --- | --- | --- | --- | --- |
| record published, certificate valid | `green` | `--tone-ok` | `#1e7d3a` / `#ecf7ef` | `#5cc47a` / `#15301f` |
| challenge live, domain not yet published | `blue` | `--tone-info` | `#0b5cad` / `#eaf2fb` | `#7ab4ff` / `#16243a` |
| expiring, CAA too open | `gold` / `orange` | `--tone-warn` | `#8a5a00` / `#fdf3e1` | `#f0b45a` / `#33260f` |
| record wrong, certificate expired | `red` | `--tone-bad` | `#c22f2f` / `#fdeeee` | `#f07070` / `#3a1c1c` |
| unchecked, disabled | `default` | `--tone-neutral` (new) | `--color-text-muted` / `--color-surface-sunken` | same tokens |

These are the idp's own values (the neutral tone is the only new one). They appear as `.kit-pill.ok`
and so on, and as the 8 px status dots on `certificate.modal`, `dns-records-panel` and
`project-detail`, which today hard-code Ant's `#52c41a`, `#fa8c16`, `#f5222d`, `#d9d9d9`. Each dot gets
its state as text or as `aria-label`, because the new contrast requirement forbids colour as the only
carrier.

`domain-status.ts` changes its colour field from ng-zorro preset names to tone names (`'green'` →
`'ok'` and so on). Its 218-line spec, which is pure logic, changes only those expected values.

The `--ac-*` custom properties (`--ac-muted`, `--ac-line`, `--ac-warn`, …) and the `.ac-*` classes
(`ac-hint` is used 56 times) are mapped onto the kit's names during the port and then deleted. There
is one vocabulary afterwards, not two.

### D9. The logo keeps its mint, on a black plate in the light theme

The neon leaves the interface but stays in the mark. The mark's fill is mint `#55ffdd`, which is
13.9:1 on the dark top bar and **1.25:1 on white**. On a white bar it would all but vanish, and
graphics need 3:1. So in the light theme the mark sits on a small black plate (`--mark-plate:
#0e1116`, the dark theme's page colour), and in the dark theme the plate is transparent. It is the
same mint drawing in both themes. This is the idp's own device: its top bar puts an uploaded logo on a
plate (`--logo-plate`) when the theme does not suit it. The SVG is inlined as an `app-brand-mark`
component, so its fill and plate come from tokens. `public/brand/logo.svg` stays as it is for the
favicon. See `docs/proposals/redesign-ui/palette.html`.

**Rejected: a deep-teal mark (`#0f766e`, 5.47:1 on white) in the light theme.** It passes contrast,
but it is a second drawing of the logo, and the brand would then have two colours depending on where
it is seen.

**Rejected: an `<img src="brand/logo.svg">` with a CSS filter in light mode.** Filters cannot hit a
specific target colour, and the mark would come out a slightly different colour on every browser.

### D10. Fonts are bundled by the build, as today, but Roboto Condensed

The idp serves its fonts from the Go backend (`/static/fonts/fonts.css`, generated by
`scripts/fonts.mjs`). It does that because its themes can switch the lead font and because it ships
Hebrew and Chinese scripts. picoalias needs neither. It keeps today's mechanism: a `@fontsource`
package imported from the global stylesheet, so Angular's build copies the `woff2` files into `dist/`
with hashed names and the Go binary embeds them with everything else. The package changes from
`@fontsource/barlow*` to `@fontsource-variable/roboto-condensed` (latin and latin-ext only). One
variable file per subset replaces six static weights.

**Rejected: the idp's backend-served fonts.** That approach would need a generator script, a
committed font directory under `backend/`, and a route, all to solve problems picoalias does not
have.

### D11. Icons: Lucide, through the idp's `Icon` component

`app-icon` is the idp's `idp-icon`: it reads an entry from `icons.ts`, a map of our names to Lucide
icon data (`import { Trash2, Pencil, … } from 'lucide'`), and renders the SVG. `IconName` is the
map's key type, so `<app-icon name="delet" />` is a **compile error**, which is the new form of the
spec's "an unknown icon is a build error". Only imported icons are bundled.

The current 22 registered ng-zorro icons map one to one (delete → `Trash2`, edit → `Pencil`, sync →
`RefreshCw`, safety-certificate → `ShieldCheck`, team → `Users`, wallet → `Wallet`, and so on). The
sidebar adds `FolderKanban` (Projects), `History` (Audit) and `Settings`. `provideNzIcons` and its two
hand-maintained lists are deleted.

### D12. The audit log reads as sentences; the roster edits a role on purpose

Two screens came out of review with the same fault: they showed what the database holds instead of
what a person needs to read.

**The audit row.** An entry for a revoked key used to read `Key revoked  k_3afa06e6` — the key's
identifier, which nobody remembers. The entry's own `before`/`after` state already carries the note
the person typed (`"note": "gateway renewals"`), its `kind` and, for a project key, its `projectId`.
The row now reads `Key revoked  gateway renewals  k_3afa06e6 [system]` — the note in the text
colour, the identifier muted and monospace after it, a neutral `system` pill for an account-wide key
or `in shop-prod` for a project key. When the state has no note (the command line writes some keys
without one) the identifier stays, muted. A challenge record (the API calls it an *alias*: the random
`w2scjeztvq` label we answer `_acme-challenge` for) is likewise shown muted and monospace, and the
word "alias" left the filter: "Challenge record created".

Every row is one line high at 1440px and two at 360px, whatever it carries. Before, an actor with a
recorded role took two lines (61px) and one without took one (49px), so a page of fifty entries had
no fixed height and paging moved the pager. The role now follows the name on the same line, muted,
after a `·`. At 360px the table used the kit's stacked layout with a `WHEN` and an `ACTOR` label on
every card, which put the event — the thing being looked for — last and made fifty entries 7,374px
tall; the stacked card is now the event as its title and `Dec 9, 07:27 · Admin Example` as one muted
line under it (3,780px).

The expanded row shows values in words: `2026-12-09T06:10:04.325568Z` becomes `Dec 9, 06:10` (the
When column's format), `[]` becomes `none`, and `roleId` is dropped beside `roleName` (both said
"Role"). The service's bookkeeping — `displayPrefix`, `kind`, `lastUsedAt`, `identifier`, any other
`…Id`, and the request id — waits behind an "All fields" toggle, unless it is what changed. The footer
keeps only the client address; the raw action code (`apikey.revoke`) is in the event's tooltip.

The filters are in the address (`/audit?action=apikey.revoke&project=…`), so a filtered view can be
reloaded and linked. A change *replaces* the history entry (Router `replaceUrl`): rejected was a new
entry per change, which would make Back step through every filter somebody tried before leaving.

**The roster.** Every row had a live role `<select>`, including the owner's (which cannot change)
and the reader's own (disabled). A select is one stray scroll-wheel away from a pending change. The
role is now text with a pencil; the pencil opens the select with Save and Cancel in the same place
and at the same width, so the row and the column do not move, and only Save sends the `PUT
/members/{id}/role`. The owner's row and the reader's own show a lock with the reason instead of a
pencil. Moving the last administrator out of the unrestricted role asks first, as a danger; the
service refuses it regardless, and its refusal is shown in that row. Rejected: keeping the disabled
select on the reader's own row (it read as a broken control) and confirming every role change (one
click too many for the common, reversible case).

## Risks / Trade-offs

- **[The port is large: every screen at once.]** About 11,400 lines sit in files that import
  ng-zorro. → The port runs screen by screen while ng-zorro is still installed. The kit and the new
  shell land first, then each feature folder is converted and checked in the browser, in both themes
  and at 360 px. ng-zorro and its stylesheet leave in the last step, when `grep -r 'ng-zorro'
  frontend/projects` is empty. Until then the two coexist. During that window the Less theme is
  still loaded, and its global rules (body background, `a` colour, `::selection`) are overridden by
  the kit's, which load later.
- **[Mixed look while porting.]** A half-ported console shows Ant-styled and kit-styled controls next
  to each other. → It is never released that way. The port happens on one branch, merged once the
  last screen is done.
- **[Native `<dialog>` and `createComponent` lose some of what ng-zorro's modal did implicitly]**:
  scroll locking, stacking a confirm over a dialog, animation. → `showModal()` stacks natively (a
  second modal opens above the first in the top layer). Body scroll is locked with `overflow: hidden`
  on `<html>` while any dialog is open. Animation is left out, as in the idp.
- **[Native date inputs look different in each browser]**, and Safari's is the weakest. → Two
  screens use them (audit and usage), both for filtering, where a plain field is acceptable. A custom
  calendar is not worth its weight here.
- **[The Popover API's placement is ours to maintain.]** → `place()` is one function with its own
  spec, and it is deleted when CSS anchor positioning can replace it.
- **[A light theme is new surface to keep correct.]** Every component has to look right twice. →
  Components read only semantic tokens (`--color-surface`, never `#fff`). A check added to `scripts/test.sh` greps
  the component styles for hex colours outside `_tokens.scss` and fails if it finds any.
- **[Specs lose some coverage while they are rewritten.]** → Each rewritten spec keeps its original
  assertions about behaviour (limit/offset sent, dialog stays open on error, confirm before delete),
  and only the way it finds elements changes. The tasks list them one by one.
- **[Sign-in page and console do not match until `calm-outward-surfaces` lands]** (neon picoidp
  page, calm console). → Accepted for the gap between the two changes. If the gap is long,
  `calm-outward-surfaces` can land first: it needs only the token values, not this port.
- **[Bundle size goes down, but that is not proven yet.]** → The task list records the initial
  bundle before and after. The target is under 500 kB, the idp's warning budget, and the budgets in
  `angular.json` are lowered to whatever is measured.

## Migration Plan

There is no data or API migration. The console is embedded in the binary, so a release carries the
old or the new console and nothing in between.

1. Land `remove-payment-self-host` first (or rebase onto it), so the checkout modal, the upgrade
   screen and the low-balance strip are deleted rather than ported.
2. Angular 19 → 22 and Karma → Vitest, as one reviewable step (D2, steps 1–2). Release-ready on its own.
3. The kit and the shell, then the screens, then the removal of ng-zorro, on one branch.
4. Zoneless (D2, step 4).

Rollback is a revert of the merge. The backend does not change, so an older image is a complete
rollback.

## Open Questions

- **Resolved 2026-12-09:** the staff console's accent is violet (D7), chosen over amber and a dark top
  bar after comparing all three in `docs/proposals/redesign-ui/staff-accent.html`.
- **Resolved 2026-12-09:** the calm direction is the end state for every surface, not a step on the
  way. The site and the sign-in page follow in `calm-outward-surfaces`.
