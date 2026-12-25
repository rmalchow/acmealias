# Changelog

All notable changes to acmealias are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
