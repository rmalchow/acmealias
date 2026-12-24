# Texts and languages (acmealias)

Every text a person reads in the admin and console apps lives in this folder, keyed by name. English is the source.
The rule is picorules `ci-ux.md` section 5 (and `i18n.md` for the reasoning). This file records what acmealias
does with it.

## Layout

```
i18n/
  languages.json     ["en"]: the offered tags, English first. Add a tag here and a folder beside en/.
  config.json        which area is generated where; the default language; the first parts allowed for kit.json.
  allow.txt          literal text allowed in templates (brand and product names only), one per line.
  en/                the source language, always complete
    kit.json         shared words: states, pager, API errors, common actions  -> frontend/projects/shared/src/lib/i18n/messages.generated.ts
    app/shared.json  texts of the shared screens (frontend/projects/shared/src/lib)  -> frontend/projects/shared/src/lib/messages.generated.ts
    app/admin.json   the staff admin app  -> frontend/projects/admin/src/app/messages.generated.ts
    app/console.json the customer console  -> frontend/projects/console/src/app/messages.generated.ts
```

The generated files are committed. They say "Generated ... Edit the source, not this file" on their first line. Do not
edit them by hand. `languages.generated.ts` (language names, computed by `Intl.DisplayNames`) is written to
`frontend/projects/shared/src/lib/i18n/`.

A language other than English is a folder `de/` (and so on) with the same files as `en/`, and the same keys.

## Keys (5.2)

- A key is a dotted, lower snake case name: `admin.accounts.title`, `common.back`, `api_error.not_found`.
- The first part is the file's area: every key in `app/admin.json` starts with `admin.`. `kit.json` may use the
  first parts listed in `config.json` (`api_error`, `api`, `state`, `pager`, `common`).
- A key is a literal in the code: `t('admin.accounts.title')` or `{{ 'admin.accounts.title' | t }}`. A key built at run
  time (`` `admin.kind.${k}` ``) fails the check. Use a typed map that names each key instead.
- Words for one thing are one key, reused (`common.back`).
- A value is plain text. No HTML, no entity. Placeholders are `{name}`, filled by the code. Numbers, dates and times are
  formatted by the code (`Intl`), never typed.
- A counted entry is an object with one text per plural category of the language: `{ "one": "{n} entry", "other": "{n} entries" }`.
  `{n}` is the count. The categories come from `Intl.PluralRules`.
- A message with a link has one `{link}` in the text. The code cuts the text there (`aroundLink`). Keys named
  `*_link`, `*_before` or `*_after` (sentence fragments around a link) are refused.

## Languages (5.6)

`provideLocale(...)` in each app's `app.config.ts` chooses the language once, before the first screen:
1. an explicit pick, stored in `localStorage` under `acme.lang` (no switcher writes it yet);
2. the person's saved locale (not wired: no profile locale exists in these apps yet; see D10);
3. the request's `ui_locales` (sign-in only; not used by these apps);
4. the browser's list (`navigator.languages`), matched to an offered tag, a region dropped when only the language is offered;
5. the default in `config.json` (`en`).

It sets `LOCALE_ID` (dates and numbers through Angular follow it) and `<html lang>`. `dir` stays `ltr` until a right-to-left
language is offered (D12).

## The generator (5.3)

`frontend/scripts/i18n.mjs` is vendored: Node built-ins only, no dependencies. The canonical copy named by 5.3.1
(`picorules/i18n/generate.mjs`) does not exist yet, so the checksum on its first line is `none`, and the vendored compare (C16)
is open.

```
node frontend/scripts/i18n.mjs           # check, then write the generated files; writes nothing when a check fails
node frontend/scripts/i18n.mjs --check   # check only, and fail when a committed generated file differs from the output
npm --prefix frontend run i18n:check     # the same, through package.json
```

It fails on: a language missing a file or a key; a key in a language but not in English; a key used in code but not in the
catalogue; a key in the catalogue that nothing uses; a key with the wrong area prefix; a placeholder that differs from English
or is not `{letters_and_underscores}`; a `{link}` that is not exactly once; markup or an entity in a value; a counted entry
whose forms differ from the language's plural categories; a computed key; a generated file that differs from the output
(`--check`); and literal text in a template: text between tags, or the value of `aria-label`, `aria-description`,
`aria-placeholder`, `aria-roledescription`, `title`, `placeholder` or `alt` (C12). Templates are the `.html` files and the
inline `template:` strings of components. Strings in `.ts` code are not scanned by C12.

## Licence page (D11)

acmealias has no licence or attributions page in its frontend (searched: no `attribution` or `licence` text under
`frontend/projects`). Nothing is exempt. If one is added, it stays English, and the reason goes here.

## Open

- D10, profile language: the owner has not decided. The order above is the provisional default of 5.6 (the saved locale
  before the browser, in signed-in apps). Step 2 is not wired, because no profile locale exists yet.
- Mail: the authentik templates in `development/authentik/templates/acmealias/` (and the production and examples copies)
  are English only. They are not in this catalogue and were not touched (D10/D11, section 8.3 item 13).
- Server text: the Go backend's own texts (`server.json` in 5.1) are not in this catalogue yet.
- Phase 2: the template text of the admin, console and shared screens still holds English literals; the generator fails
  until they are keys (or allowed brand names in `allow.txt`).
