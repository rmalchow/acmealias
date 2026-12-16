# Proposal: add `GET /api/me` in the shared account contract shape

## What this change is about

Every app in this family has a shell: the bar across the top of each page, with the
product name, the signed-in person's name in the corner, and the colour of the
buttons. The shell needs to know two things on every page load: **who is signed in**,
and **how the app is branded**. A shared contract (the rules in
`/home/rm/Git/git.rand0m.me/share/picorules/api-account.md`, owned outside this repo)
fixes one JSON shape for both, and picoidp is the reference implementation.

acmealias already answers the first question at `GET /api/v1/me`, but with its own
shape: `subject`, `displayName`, `groups`, `roles`, `permissions`, and the selected
account. Those names are not the contract's names (`id`, `username`, `display_name`,
`brand` and so on), and the path carries an API version prefix the contract drops.
Today's frontend, the CLI and the acceptance tests all depend on `/api/v1/me` exactly as
it is, so it cannot be renamed.

This change **adds** `GET /api/me` beside it, answering the contract shape. Nothing
that exists today changes its behaviour.

### Terms used here

- **Contract shape**: the JSON object with ten fixed top-level keys and a `brand`
  object of four keys, defined in `picorules/api-account.md`, section 1 and 2.
- **Shell**: the frame of the page (top bar, identity corner), which every app renders
  the same way. It does not own any data; it asks the API.
- **Brand**: the look of an app that the shell reads: its wordmark (the name shown in
  the bar), its accent colour (the colour the shared CSS derives shades from), and
  optional logo and background images.
- **Default**: a value the contract requires where acmealias holds nothing real. For
  example `given_name` is `""` because acmealias never stores a given name.
- **Session**: the server-side record created at sign-in that ties a browser cookie to
  a person. `Session.Subject` is the identifier the identity provider (authentik here)
  gave that person.

## Worked example

Alice signs in to acmealias at `https://console.acmealias.example`. Her session row
holds `Subject = "a8f3…"` (authentik's `sub`), and her `users` row holds
`display_name = "Alice Example"` and `email = "alice@example.org"`.

Today the shell calls `GET /api/v1/me` and receives:

```json
{"selectedAccountId": "…", "subject": "a8f3…", "displayName": "Alice Example",
 "groups": ["acme-admins"], "roles": ["ADMIN"], "permissions": ["…"], "staff": false, …}
```

After this change, the shell can call `GET /api/me` and receive the contract shape:

```json
{
  "id": "4f0c2a7e-6b1d-4c1e-9a8e-2d7b3f1a9c10",
  "username": "a8f3…",
  "email": "alice@example.org",
  "email_verified": false,
  "display_name": "Alice Example",
  "given_name": "",
  "family_name": "",
  "avatar_url": null,
  "language": "en",
  "brand": {
    "wordmark": "AcmeAlias",
    "logo_url": null,
    "accent": "#b5672e",
    "background_url": null
  }
}
```

A signed-out browser calling `GET /api/me` receives `401 Unauthorized`, the same as
`/api/v1/me` does today. A `PATCH /api/me` receives `405 Method Not Allowed` with
`Allow: GET`.

`id` is `users.id`, the UUID that every other record in acmealias already points at. The
other fields are either read from a stored column or set to a documented default.

## Where each field comes from

| Field | Source | Real or default |
|---|---|---|
| `id` | `users.id` | real |
| `username` | `Session.Subject`, the provider's `sub` | real, but a stand-in (see below) |
| `email` | `users.email`, written at sign-in from the `email` claim | real, `""` when none was given |
| `email_verified` | authentik's `email_verified` claim | default `false` (see below) |
| `display_name` | `users.display_name` | real |
| `given_name`, `family_name` | nothing stored | default `""` |
| `avatar_url` | nothing stored | default `null` |
| `language` | nothing stored; `i18n/config.json` `defaultLanguage` | default `en` |
| `brand.wordmark` | constant `AcmeAlias`, the shell's own product name | default (fixed) |
| `brand.accent` | constant `#b5672e`, from `frontend/projects/shared/src/kit/styles/acme-tokens.css`; if an app sets none, the built-in blue `#0b5cad` | real (acmealias sets one); fallback `#0b5cad` never empty |
| `brand.logo_url`, `brand.background_url` | nothing configured | default `null` |

Three of these need a note.

**`username` is a stand-in.** The contract defines it as "the sign-in name". acmealias
does not store the provider's `preferred_username` claim; it stores only the subject.
Storing a new column would be a schema change and is not needed to answer the contract.
So `username` carries the subject, which is stable and unique. When a change stores
`preferred_username`, this field should switch to it.

**`email_verified` is `false`, even though acmealias trusts the address.** The
`emailClaim` function in `backend/internal/oidcauth/flow.go` explains that authentik's
email scope mapping always says `false`, and that acmealias trusts the address anyway
because authentik's enrolment flow confirms it. The contract says "as the identity
source says, `false` if unknown". The source says `false`, so the answer is `false`. A
shell that wants to show a verified badge would be wrong to trust this field; the
enrolment is the proof, not the claim.

**`brand` is constants, not a theme editor.** acmealias has no theme table and no
logo or background upload. The accent is a copy of the token the frontend already
uses, and the backend and the CSS must be changed together if the brand colour moves.
A test pins the value to the token. The rule for accents across the family is: the built-in blue `#0b5cad` when the app or the user sets none, never an empty string. acmealias sets its own accent, so `#b5672e` is what it sends; `brandAccent` in `account.go` applies the blue fallback if that constant is ever cleared. The contract's section 2 allows an app without a
theme editor to set the four fields from its configuration, and this is that case.

## What is not in this change

- **`PATCH /api/me`.** The contract's accepted fields are `display_name`,
  `given_name`, `family_name` and `language`. acmealias lets a user change none of them
  through the API today (`users.display_name` is written only when the row is created at
  sign-in), so the contract's rule
  "an app that lets the user change nothing does not offer PATCH" applies. The route is
  registered only to answer `405`, so that a client sees a clear refusal rather than a
  `404` from the `/api/*` catch-all.
- **Removing `/api/v1/me`.** The contract says old paths stay for their own clients
  until a later change removes them. The acceptance tests (`backend/acceptance/`) and the
  frontend (`frontend/projects/shared/src/lib/core/session.service.ts`) depend on it.
- **Adding the new route to the OpenAPI document.** The published document describes
  `/api/v1/**` only, and a test checks that every `/api/v1` route is documented in it. The
  contract path is outside that prefix, and the shell is not a public API client.
- **Storing given and family names, avatars, languages, logos.** Each is a feature with
  its own user-facing behaviour. This change answers the contract with defaults and
  leaves the features for their own changes.

## What was rejected

- **Renaming `/api/v1/me` to `/api/me`.** It would break the clients listed above in the
  same release, and the contract explicitly says the new path is added first.
- **Making `/api/me` a second view of the same handler with a `?shape=contract`
  parameter.** Two shapes behind one URL would make every client check which it got.
- **Returning `brand` from its own endpoint.** The shell needs brand on every page, and
  a second request would cost a round trip on every load (the contract's reason too).
- **Adding a `preferred_username` column now.** It would make `username` real, but
  needs a migration, a sign-in change and a backfill, none of which the shell needs.
  The subject works now and is explained above.
- **Answering `email_verified: true` because acmealias trusts the address.** The field
  reports what the identity source says. Reporting acmealias's own trust decision would
  mean the field stops meaning what its name says.
- **Reading the wordmark and accent from `config.yaml`.** The brand is not a deployment
  setting in this repository: it is the same token file the frontend builds from, and
  `config.yaml` has no brand keys. Adding them would create a second place to keep in
  step.

## Verification plan

- Go tests in `backend/internal/httpapi/account_test.go`: the blue fallback for an unset accent; the full shape for a signed-in
  person with a stored address; empty email when none was given; `401` when signed out;
  `405` with `Allow: GET` for `PATCH`; and `GET /api/v1/me` still answering its own
  fields and no contract fields.
- The existing `GET /api/v1/me` tests in `admin_test.go` and `invitations_test.go`
  continue to pass unchanged.
- The `openspec validate` check for the change.
