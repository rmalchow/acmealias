## Context

### Who sends what

Two programs send mail to the same person about the same account, and they cannot share code:

| Sender | What it sends | Rendered by | Configured in |
| --- | --- | --- | --- |
| picoidp (the identity provider) | address confirmation on registration, password reset, enrolment | Django templates, Python, in picoidp's *worker* container | `PICOIDP_EMAIL__FROM` (an environment variable picoidp reads) plus the mounted templates in `development/picoidp/templates/` |
| the service (`picoalias`) | invitations, "your account is about to stop working", "your delegation never appeared" | Go templates in `backend/internal/mail` | `mail.from`, `mail.sender`, `mail.reply_to`, `mail.footer` in `config.yaml`, overridable as `PICOALIAS_MAIL_FROM`, `PICOALIAS_MAIL_SENDER`, `PICOALIAS_MAIL_REPLY_TO`, `PICOALIAS_MAIL_FOOTER` |

The archived change `2026-08-28-transactional-email` settled how they agree. Its decisions are
numbered T1–T6; the ones that matter here:

- **T1 — one identity.** Same `From` address, same display name. Two reasons: mail clients
  *thread by sender* (group messages into one conversation per correspondent), so `no-reply@` vs
  `noreply@` shows up as two correspondents; and every sending host must *align* with the visible
  domain (explained below).
- **T2 — asserted by test.** Because the two implementations cannot share code, a test in
  `backend/acceptance/mail_test.go` provokes a real message from each sender in the development
  stack, reads both out of mailpit (the stack's mail sink — a fake SMTP server with a readable
  HTTP API at `http://mail.localhost`), and compares them.
- **T3 — answerable.** The service's `Reply-To` (the header a mail client uses as the destination
  when you press Reply) must reach a person. T3 itself still allowed `From` to be a no-reply
  address.
- **T5 — one footer.** The §5 DDG identification (German law: who is sending, a postal address,
  a contact address) beneath a `-- ` signature separator, the same text from both senders.

### Alignment, concretely

A receiver like Gmail runs three checks on an incoming message:

- **SPF** — is the connecting host listed in the TXT record of the *envelope* sender's domain?
- **DKIM** — does the message carry a signature that verifies against a public key published at
  `<selector>._domainkey.<domain>`? The signature names its domain in `d=`.
- **DMARC** — did at least one of those pass **for the same domain the reader sees in `From`**?
  That last clause is *alignment*. A message from `support@picoalias.com` that carries a valid
  DKIM signature `d=ionos.de` passes DKIM and fails DMARC.

Alignment compares **domains**, never local parts. `accounts@picoalias.com` and
`support@picoalias.com` both align with a DKIM signature `d=picoalias.com`. That single fact is
why this change is possible at all.

### Why one address was right under IONOS and is not required under Stalwart

Under IONOS, production used one IONOS mailbox, `support@picoalias.com`, for both programs'
SMTP logins. IONOS refuses to relay a message whose `From` is not the logged-in mailbox, so
`accounts@` would have been rejected at submission; and a workaround via a second relay would
have put a different signing domain in front of the reader. The comments in
`production/docker-compose.yml` and `production/env.example` said exactly that.

Production mail now goes through the owner's Stalwart server at `mail.rand0m.me`. In Stalwart,
`support@picoalias.com` and `accounts@picoalias.com` are both aliases of one mailbox: one login,
one inbox, two addresses it may send as. Stalwart DKIM-signs outbound mail for `picoalias.com`
with a key published under that domain. So:

- submission with `From: accounts@picoalias.com` while logged in as the mailbox is accepted;
- the DKIM signature is `d=picoalias.com`, which aligns with either address;
- a reply to `accounts@` lands in the same monitored inbox as a reply to `support@`.

### What the development stack does today

- `development/compose.yaml`: `PICOIDP_EMAIL__FROM: PicoAlias <no-reply@picoalias.com>`.
- The service reads `../config.yaml`, where `mail.from` defaults to `no-reply@picoalias.com`
  (and the same default is baked into `backend/internal/config/schema.go`), `mail.sender` to
  `PicoAlias`, `mail.reply_to` to `support@picoalias.com`.

So development has been sending *both* senders as `no-reply@` — consistent with T1 and T3 as
written, but not with production (`support@`) and not with the decision below.

## Goals / Non-Goals

**Goals:**

- Allow picoidp to send as `accounts@picoalias.com` while the service sends as
  `support@picoalias.com`, with display name `PicoAlias` and the footer unchanged for both.
- Keep the invariant that actually protects deliverability: same domain for both, so both align.
- Forbid a no-reply `From` on either side — picoidp sets no `Reply-To`, so its `From` *is* the
  reply address.
- Make the development stack exercise the same shape as production, so the acceptance test
  checks the configuration that ships.
- Remove the IONOS-specific justifications that no longer describe production.

**Non-Goals:**

- Making the two addresses configurable inside the service. The service has exactly one `From`;
  picoidp's is picoidp's own setting. Nothing in Go learns about `accounts@`.
- Adding a `Reply-To` to picoidp's mail. picoidp's email stage offers no per-message
  `Reply-To`, and since `accounts@` is read, none is needed.
- Enforcing "not no-reply" in `mail.Identity.Validate()` at start-up. The rule is held by the
  acceptance test and by the defaults; adding a heuristic refusal (string-matching `no-reply`) to
  the start-up path of a DNS server is out of proportion.
- The DNS and Stalwart work itself (SPF listing `mail.rand0m.me`, the DKIM selector, DMARC). It is
  operations, recorded below under Migration.

## Decisions

### D1. Same display name, same domain, same footer; the address may differ

The requirement keeps the parts of T1 that carry weight and drops the part that was only forced
by the relay:

| Property | Before | After | Why |
| --- | --- | --- | --- |
| Display name | identical | identical (`PicoAlias`) | It is what most clients show in the list; two names read as two companies. |
| `From` domain | identical (implied by identical address) | identical (`picoalias.com`) | DMARC alignment is per domain. A second domain is a second set of SPF/DKIM/DMARC records and a second reputation. |
| `From` address | identical | may differ | Nothing technical requires it any more; the owner wants account mail recognisable. |
| Footer | identical | identical | The §5 identification is about the company, not the program. |
| No-reply `From` | allowed (T3 covered `Reply-To` only) | forbidden on both | picoidp sends no `Reply-To`, so its `From` is where a reply goes. |

Worked example, as mailpit's API returns it for the two messages the test provokes:

```
before                                          after
service   From: {Name: PicoAlias,               From: {Name: PicoAlias,
                 Address: no-reply@picoalias.com}      Address: support@picoalias.com}
picoidp From: {Name: PicoAlias,               From: {Name: PicoAlias,
                 Address: no-reply@picoalias.com}      Address: accounts@picoalias.com}
test      addresses equal → pass                addresses differ, domains equal,
                                                neither no-reply → pass
```

**Rejected: keep one shared `support@picoalias.com`.** It still satisfies every technical rule, and
it is what production ran until now. Rejected because it is the thing the owner decided against:
a password-reset link threaded into the same "support@" conversation as a human exchange about a
delegation is easy to overlook, and a customer filtering "mail from support" gets account
mechanics mixed in. It stays *permitted* — the new requirement is a relaxation — so a deployment
like `examples/internal-idp` that sets one `MAIL_FROM` keeps working.

**Rejected: `no-reply@picoalias.com` for picoidp.** It is what the development stack used, and
it is the reflex for automated account mail. Rejected under T3: picoidp's mail carries no
`Reply-To`, so pressing Reply on a password reset ("I didn't ask for this") would go to an
address that discards it, and teaches the recipient that writing to us does not work. Since
`accounts@` is an alias of the monitored mailbox, there is no cost to making it answerable.

**Rejected: a separate subdomain for account mail (`accounts@id.picoalias.com`).** It would
make the split visible in the domain too, but it is a second DMARC domain: its own SPF, its own
DKIM key, its own reputation starting from zero, and under relaxed alignment a subdomain only
aligns if the organisational domain policy allows it. All cost, and the local part already does
the distinguishing.

**Rejected: a different display name for picoidp ("PicoAlias Accounts").** Clients that show
only the name would then show two senders, which is the threading problem T1 exists to prevent.
The owner kept the name identical.

### D2. The test asserts shape, not equality

`TestBothSendersShareOneIdentity` becomes `TestBothSendersPresentOneIdentity`. It still provokes a
real message from each sender (an enrolment for picoidp, an invitation for the service) and
reads both from mailpit. It now asserts:

1. `svc.From.Name == idp.From.Name` (unchanged);
2. the part after `@` of each `From.Address` is equal, case-insensitively;
3. neither `From.Address` has a local part of `no-reply` / `noreply` (or the `do-not-reply` /
   `donotreply` spellings);
4. the footers beneath `-- ` are equal and non-empty (unchanged).

It deliberately does **not** pin `accounts@` and `support@`. The test guards the invariant, not
one deployment's choice of local parts; pinning them would fail `examples/internal-idp` style
setups that legitimately use one address.

**Rejected: comparing configurations instead of delivered messages.** That is what the test did
before `self-service-signup` made an picoidp message provokable, and its comment explains why
it was abandoned: a configuration comparison cannot see a template that loses the footer or a
library that rewrites the display name.

### D3. The development stack mirrors production

- `development/compose.yaml`: `PICOIDP_EMAIL__FROM: PicoAlias <accounts@picoalias.com>`.
- `config.yaml` and `schema.go`: the default `mail.from` becomes `support@picoalias.com`. The
  development stack does not set `PICOALIAS_MAIL_FROM`, so the default is what the service sends as
  there; leaving it at `no-reply@` would make the new test fail on the service side, and correctly
  so.

**Rejected: setting `PICOALIAS_MAIL_FROM` only in `development/compose.yaml` and leaving the default.**
The built-in default is also what any deployment gets that configures no identity. A no-reply
default contradicts the requirement for everyone who did not override it; `support@` matches the
`reply_to` default already in place, so a deployment that sets nothing has a coherent, answerable
sender.

### D4. `examples/internal-idp` gets an optional second address

`PICOIDP_EMAIL__FROM` there is `${MAIL_SENDER} <${MAIL_ACCOUNTS_FROM:-${MAIL_FROM}}>`. An operator
who sets only `MAIL_FROM=support@example.com` gets the old single-address behaviour; one who adds
`MAIL_ACCOUNTS_FROM=accounts@example.com` gets the split. `env.example` explains that the two
must share a domain and both must be read. `examples/external-idp` has no picoidp and therefore
only one sender; it is untouched.

## Risks / Trade-offs

- **Two correspondents in some clients.** Clients that group by address (not name) will now show
  `accounts@` and `support@` separately — exactly the effect T1 warned about. → This is the
  intended effect of the decision: account mail is meant to be distinguishable. Display name and
  domain stay identical, so a search for "PicoAlias" or "picoalias.com" still finds both.
- **An operator on a relay like IONOS copies the new example.** Setting `accounts@` for picoidp
  while logged in as a mailbox that cannot send as it gets the message refused (or rewritten).
  → `production/env.example` states the precondition: the relay must accept both addresses for
  the login, i.e. they are aliases of the authenticated mailbox; otherwise use one address.
- **`accounts@` stops being read.** If someone later points the alias at a black hole, the test
  does not notice (it cannot know whether a mailbox is read). → The spec scenario "A reply reaches
  somebody" stands, and the production comment says both addresses are aliases of the monitored
  mailbox.
- **Changed default `mail.from`.** A deployment that relied on the implicit `no-reply@picoalias.com`
  now sends as `support@picoalias.com`. → Any real deployment sets `PICOALIAS_MAIL_FROM` (production
  and both examples do); the old default named a domain only this project owns.

## Migration Plan

1. Stalwart: `support@picoalias.com` and `accounts@picoalias.com` as aliases of one monitored
   mailbox; the SMTP login(s) used by the service and picoidp may send as both.
2. DNS for `picoalias.com`: SPF includes `mail.rand0m.me`; Stalwart's DKIM selector published;
   DMARC unchanged in policy. Verify with one real message per sender and read
   `Authentication-Results` (`docs/troubleshooting.md`, step 3).
3. Production `.env`: relay variables point at `mail.rand0m.me`;
   `PICOIDP_EMAIL__FROM=PicoAlias <accounts@picoalias.com>`. `PICOALIAS_MAIL_FROM` stays
   `support@picoalias.com` in `docker-compose.yml`.
4. Rollback: set `PICOIDP_EMAIL__FROM` back to `PicoAlias <support@picoalias.com>`; one address
   in one domain still satisfies the relaxed requirement, so no spec or code rollback is needed.

## Open Questions

- None blocking. Whether picoidp's templates should mention `accounts@` in their body ("questions?
  write to …") is left alone: the footer is shared verbatim and names `info@` as the §5 contact.
