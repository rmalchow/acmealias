## 1. The version in the code

- [x] 1.1 `backend/internal/version/version.go`: `var Version = "0.1.0"` with a comment on how it is stamped and read (D1)
- [x] 1.2 `backend/internal/version/version_test.go`: `Version` is not empty
- [x] 1.3 `backend/cmd/acmeservice/main.go`: remove `var version = "dev"`; the start-up log line reads `version.Version`

## 2. The binary reports it

- [x] 2.1 `backend/cmd/acmeservice/cli.go`: `version` subcommand prints `acmeservice <version>` and exits 0 before config is loaded (D3); listed in `usage`
- [x] 2.2 Check, locally: `go build -ldflags "-X …/internal/version.Version=0.1.0+testsha1"` prints `acmeservice 0.1.0+testsha1`; an unstamped build prints `acmeservice 0.1.0`

## 3. The image is stamped

- [x] 3.1 `Dockerfile`: `ARG VERSION` in the backend stage; `-ldflags` adds `-X` only when it is set (D2)
- [ ] 3.2 `docker build --build-arg VERSION=0.1.0+test -f Dockerfile .` then `docker run --rm IMAGE version` prints `acmeservice 0.1.0+test`. Not run here: no Docker daemon in this session.

## 4. CI builds and checks

- [x] 4.1 `.forgejo/workflows/ci.yml` `image` job: default read from `version.go`; `VERSION=<default>+<sha8>` passed to the acmealias build only; the image must report it before push (D4)
- [x] 4.2 `release` job: tag must be `vX.Y.Z`; the commit's `acmealias:<sha8>` must report `acmeservice X.Y.Z+<sha8>`; then the existing retag (D5)
- [ ] 4.3 First real run: a push to main produces `acmealias:<sha8>` reporting its version. Waiting for the next push to main.
- [ ] 4.4 First real release: after 0.1.0 is wanted, tag its commit `v0.1.0`; the job retags it. Do not tag until the CHANGELOG entry is finished (5.2).

## 5. Changelog

- [x] 5.1 `CHANGELOG.md` created with `[Unreleased]` describing the version and the stamped images (D6)
- [ ] 5.2 Before tagging `v0.1.0`: move `[Unreleased]` to `[0.1.0] - <date>` and list what the release contains

## 6. Not in this change

- `acmesite` is not stamped (see proposal, "What this change does not do")
