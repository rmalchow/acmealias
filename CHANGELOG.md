# Changelog

All notable changes to acmealias are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- A version variable in `backend/internal/version`, the next release's number (`0.1.0`). Image builds stamp
  it as `<version>+<8-char sha>`; `acmeservice version` prints it, and the server logs it at start.
- Images on git.rand0m.me: every commit on main as `:<8-char sha>`, checked to report its stamped version
  before the push. A release tag `vX.Y.Z` checks that the tagged commit's image reports `X.Y.Z+<sha>` and
  copies it to Harbor as `:X.Y.Z`, `:<sha>` and `:latest`, without rebuilding.
