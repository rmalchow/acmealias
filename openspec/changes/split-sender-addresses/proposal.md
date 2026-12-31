## Why

This deployment sends mail from two programs. **picoidp** is the identity provider: the
separate program that owns sign-in, so it sends the address-confirmation link when somebody
registers, the password-reset link, and the enrolment mail behind an invitation. Call that
*account mail*. **The service** (`picoalias`, the Go binary in `backend/`) sends everything about
the product: the invitation itself, a warning that an account is about to stop working, a notice
that a delegation never appeared. Each program renders its own templates and talks to the mail
relay on its own.

Today the spec (`service-operations`, "Every message the deployment sends comes from one identity")
requires both programs to put **the same address** in the `From` header, the line a mail client
shows as "who this is from". In production that address is `support@picoalias.com` for both, so
an inbox looks like this:

```
PicoAlias <support@picoalias.com>   Confirm your address for PicoAlias        (picoidp)
PicoAlias <support@picoalias.com>   You have been invited to Example Corp     (service)
PicoAlias <support@picoalias.com>   Re: delegation for _acme-challenge.shop…  (a person, answering)
```

The rule was a good one when it was made, and part of the reason was IONOS, the mail provider
production used: IONOS's relay refuses to send with a `From` other than the mailbox the session
logged in as, and a `From` whose domain differs from the authenticated one fails **DMARC
alignment** — the receiver's check that the domain that passed SPF/DKIM is the same domain the
reader sees in `From`. A message that fails it is not bounced; it is filed as spam, silently.

Two things changed on 2026-12-01:

1. **Production mail moves off IONOS to the owner's own Stalwart server** (`mail.rand0m.me`).
   There, `support@picoalias.com` and `accounts@picoalias.com` are both *aliases* — extra
   addresses that deliver into one and the same mailbox — and Stalwart DKIM-signs everything it
   sends for `picoalias.com` with a key published in that domain. So the relay accepts either
   `From`, and both align, because alignment is about the **domain** (`picoalias.com`), not the
   local part before the `@`. The constraints that forced one address are gone.
2. **The owner decided** that account mail should be distinguishable at a glance from the support
   conversation. A password reset sitting in the same "support@" thread as an argument about a
   delegation is easy to miss and easy to mistake for a reply.

The inbox above becomes:

```
PicoAlias <accounts@picoalias.com>  Confirm your address for PicoAlias        (picoidp)
PicoAlias <support@picoalias.com>   You have been invited to Example Corp     (service)
PicoAlias <support@picoalias.com>   Re: delegation for _acme-challenge.shop…  (a person, answering)
```

Same name, same domain, same footer; a different address for the mail that is about the account
rather than about the product.

## What Changes

- **Relaxed requirement.** Both senders SHALL use the same display name (`PicoAlias`) and a
  `From` address **in the same domain**, but the addresses may differ. Neither may be a
  *no-reply* address (one whose mail is discarded, conventionally `no-reply@` / `noreply@`).
  Every host still has to be authorised by SPF, sign with DKIM and align with the visible domain —
  that part is unchanged.
- **The asserting test changes with it.** `TestBothSendersShareOneIdentity` in
  `backend/acceptance/mail_test.go` (which provokes a real message from each sender in the
  development stack and reads both back out of mailpit, the stack's fake mail server) is renamed
  `TestBothSendersPresentOneIdentity` and asserts: same display name, same
  footer, same `From` domain, and no no-reply address on either side. It no longer requires the
  addresses to be equal.
- **Configuration and its comments.**
  - Production (`production/docker-compose.yml`, `production/env.example`): the service keeps
    `From: support@picoalias.com`, `Reply-To: support@picoalias.com`; picoidp's example value
    becomes `PicoAlias <accounts@picoalias.com>`. The IONOS justifications in the comments are
    replaced by the Stalwart reality.
  - Development (`development/compose.yaml`, `config.yaml`, `backend/internal/config/schema.go`):
    picoidp moves from `no-reply@picoalias.com` to `accounts@picoalias.com`, and the service's
    built-in default `From` moves from `no-reply@picoalias.com` to `support@picoalias.com`, so the
    development stack satisfies the new rule exactly as production does.
  - `examples/internal-idp/`: gains an optional `MAIL_ACCOUNTS_FROM` for picoidp, defaulting to
    `MAIL_FROM`, so one address still works and a split is one line in `.env`.
- **Documentation**: `docs/installation.md` (the `mail` table) and `docs/troubleshooting.md`
  (step 2 of "Mail that is sent but never arrives") stop saying "the same address" and say "the
  same name and domain".
- Not breaking for any API. Operators who copied the old production `.env` keep working (one
  address in one domain still satisfies the rule); a deployment that relied on the old default
  `From` of `no-reply@picoalias.com` without setting `PICOALIAS_MAIL_FROM` now sends as
  `support@picoalias.com`.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `service-operations`: "Every message the deployment sends comes from one identity" now requires
  one display name and one domain rather than one address, and forbids a no-reply sender address;
  "The agreement between senders is asserted, not assumed" now asserts that shape.

## Impact

- `openspec/specs/service-operations/spec.md` (via the delta).
- `backend/acceptance/mail_test.go` — test rewritten (acceptance build tag; needs the dev stack).
- `backend/internal/config/schema.go`, `config.yaml` — default `mail.from`.
- Comments only: `backend/internal/config/config.go`, `backend/internal/mail/mail.go`,
  `development/picoidp/templates/README.md`, `production/picoidp/templates/README.md`,
  `examples/internal-idp/picoidp/templates/README.md` (they name the test).
- `development/compose.yaml`, `production/docker-compose.yml`, `production/env.example`,
  `examples/internal-idp/compose.yaml`, `examples/internal-idp/env.example`.
- `docs/installation.md`, `docs/troubleshooting.md`.
- Operations (outside the repo): the production `.env` sets
  `PICOIDP_EMAIL__FROM=PicoAlias <accounts@picoalias.com>`, the relay settings point at
  `mail.rand0m.me`, and the `picoalias.com` SPF/DKIM/DMARC records name Stalwart.
