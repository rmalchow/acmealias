## 1. Spec and test

- [x] 1.1 Rewrite `TestBothSendersShareOneIdentity` as `TestBothSendersPresentOneIdentity` in `backend/acceptance/mail_test.go`: same display name, same footer, same `From` domain, no no-reply address on either side; update its comments
- [x] 1.2 Update the test name where it is cited (`development/`, `production/` and `examples/internal-idp/` `picoidp/templates/README.md`)
- [x] 1.3 Confirm the acceptance package still compiles (`go vet -tags acceptance ./acceptance/...`)

## 2. Defaults and development stack

- [x] 2.1 Change the default `mail.from` to `support@picoalias.com` in `config.yaml` and `backend/internal/config/schema.go`, and the comments that say both senders share one address (`config.yaml`, `schema.go`, `config.go`, `internal/mail/mail.go`)
- [x] 2.2 Set `PICOIDP_EMAIL__FROM: PicoAlias <accounts@picoalias.com>` in `development/compose.yaml` and rewrite its comment
- [x] 2.3 Run the backend unit tests touching mail and configuration

## 3. Production and examples

- [x] 3.1 Rewrite the comment above `PICOALIAS_MAIL_FROM` in `production/docker-compose.yml` (Stalwart, aliases, split rationale; no IONOS)
- [x] 3.2 Rewrite the mail section of `production/env.example`, with `PicoAlias <accounts@picoalias.com>` as the documented `PICOIDP_EMAIL__FROM`
- [x] 3.3 Add optional `MAIL_ACCOUNTS_FROM` to `examples/internal-idp/compose.yaml` and `env.example`, defaulting to `MAIL_FROM`; verify with `docker compose config`

## 4. Documentation

- [x] 4.1 Update the `mail` section and table in `docs/installation.md`
- [x] 4.2 Update step 2 of "Mail that is sent but never arrives" in `docs/troubleshooting.md`
- [x] 4.3 `openspec validate split-sender-addresses --strict`
