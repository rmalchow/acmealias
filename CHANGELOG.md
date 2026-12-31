# Changelog

All notable changes to PicoAlias are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- The product is renamed to PicoAlias (from AcmeAlias): the binary, the Go module, the Helm chart, the container
  images, the frontend scope (`@picoalias/shared`) and every name a person reads. The environment prefix is now
  `PICOALIAS_`; a deployment still setting `ACME_<NAME>` keeps working, with a deprecation warning at start-up.
  Protocol names (ACME, DNS-01), the staff group `acmealias-admins`, the database names and role, and the
  infrastructure domains keep their names. The identity provider is picoidp everywhere; Authentik is no longer
  supported (see the upgrade notes).
- The default wordmark is `PicoAlias`, and the mark is a single-colour `53`, aligned with PicoIDP and PicoGit.
- CI is `.forgejo/workflows/ci.yml`: one `ci` job (build, test, and stage the build on `main`), run on merge requests and `main` only. Releases are `.forgejo/workflows/release.yml`: one `promote` job, run on `vX.Y.Z` tags only.
  Merge requests build and test only.

### Upgrade notes

- **Environment variables: `ACME_` becomes `PICOALIAS_`.** The old prefix is still read and logs a deprecation
  warning per variable, but move it now. The new name wins when both are set; a variable set under both names
  is taken from `PICOALIAS_` and the `ACME_` one is ignored, with a warning.
  `ACME_TRUSTED_PROXY_CIDRS=172.29.53.0/24` becomes `PICOALIAS_TRUSTED_PROXY_CIDRS=172.29.53.0/24`.
- **Helm: the Secret keys are `PICOALIAS_*`.** Every key of `secret.values` (or of the Secret named by
  `secret.existingSecret`) becomes an environment variable, so a key named `ACME_OIDC_CLIENT_SECRET` still works
  through the fallback above. Re-create the Secret with `PICOALIAS_OIDC_CLIENT_SECRET`, and
  `PICOALIAS_STAFF_OIDC_CLIENT_SECRET`, `PICOALIAS_MAIL_SMTP_USER` and `PICOALIAS_MAIL_SMTP_PASSWORD`.
- **Everyone is signed out once.** The session cookies are renamed: `acme_session` becomes `picoalias_session`,
  and `acme_staff_session` becomes `picoalias_staff_session`. A browser holding the old cookie is not signed in,
  and signs in again through the identity provider. Nothing else needs to change for that.
- **Prometheus metrics are renamed.** Every `acmeservice_*` metric is now `picoalias_*`, for example
  `acmeservice_http_requests_total` becomes `picoalias_http_requests_total`. Dashboards, recording rules and alerts
  that name them must be updated, or they go silent without an error.
- **OIDC client IDs are renamed.** `acmeservice-console` becomes `picoalias-console`, and `acmeservice-admin`
  becomes `picoalias-admin`. The identity provider's client registrations must be renamed or re-created with the
  new IDs, and the redirect URIs kept. The service's `PICOALIAS_OIDC_CLIENT_ID` and
  `PICOALIAS_STAFF_OIDC_CLIENT_ID` must match. The development seed (`development/idp/seed.py`) already does.
  The example issuer `https://auth.example.com/application/o/acmeservice-console/` becomes `https://auth.example.com`,
  because picoidp serves one issuer for both clients.
- **Authentik is no longer supported.** The Authentik blueprints, templates and compose services under
  `production/`, `examples/internal-idp/` and `development/` are removed. picoidp is the identity provider:
  set up its clients as described in `docs/public/installation.md`, and replace the `AUTHENTIK_*` variables in your
  `.env` with the `PICOIDP_*` ones from `production/env.example`. A deployment on Authentik must move to picoidp
  before it upgrades; this release does not sign in against Authentik.

### Removed

- The marketing site (`site/`, `backend/cmd/acmesite`, its Dockerfile and its Helm templates). The console's
  sign-out address is still set with `PICOALIAS_POST_LOGOUT_REDIRECT_URL`; the `hosts.www` and `site.*` Helm values
  are gone.

## [0.2.0] - 2026-12-25

### Added

- The build stamp: the binary and the images report the commit's short hash. `acmeservice version` prints it, and
  the server logs it at start. The release version is the git tag.
- A Helm chart at `deploy/helm/acmealias`, for the service and the marketing site, with a CloudNativePG database.
  It follows picoidp's cluster shape; see the chart's README.
- An instance-wide theme: a logo, a wordmark and an accent colour, set on the staff console's Theme page. Every
  console and the sign-in screen use it. The factory default is the AcmeAlias mark, the wordmark `AcmeAlias` and
  the mint accent `#55ffdd`.
- Seven interface languages (English, German, French, Spanish, Chinese, Japanese, Korean) with a language menu in
  the top bar.

### Changed

- Both consoles are built on the pico-uikit kit (0.11.3): the shell, top bar, lists, cards, toggles and pagers.
  The copied kit is removed.
- CI runs on Forgejo Actions. Every push runs the tests and the Helm lint. A push to `main` builds the images and
  stages them under `<sha8>`. A tag `vX.Y.Z` promotes the staged build of the tagged commit to Harbor and creates
  the release, numbered by the tag.
- Domains & DNS: the zone file is a closed form section, and its records are top-aligned.
- The account picker: the headline and the account list sit in a centred 720px column, the list on a card.

### Removed

- The obsolete GitLab pipeline file.
- The console's top-bar search. Its providers returned nothing, so no search was behind it.

### Fixed

- Logout goes to the console when the marketing site is off.
- The logos share one size: the factory mark fills its box, and uploads scale to the same height.
