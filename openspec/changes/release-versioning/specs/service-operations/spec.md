## ADDED Requirements

### Requirement: The binary reports its version

The service binary SHALL report its version through the `version` subcommand, printing exactly
`acmeservice <version>` on one line and exiting 0, without reading configuration or opening any
connection. The version SHALL be the value of `Version` in the internal version package, which
image builds set with the `VERSION` build argument and which otherwise carries the next release's
number.

#### Scenario: Stamped build

- **WHEN** the binary is built with `VERSION=0.1.0+b585e5b4` and run with `version`
- **THEN** it prints `acmeservice 0.1.0+b585e5b4` and exits 0

#### Scenario: Unstamped build

- **WHEN** the binary is built without `VERSION` and run with `version`
- **THEN** it prints `acmeservice dev`, the default in the version package

#### Scenario: No configuration is needed

- **WHEN** `version` runs in an environment with no database and no identity provider configured
- **THEN** it still prints the version and exits 0

### Requirement: A main build is checked against its own commit before it is pushed

For each commit on main, CI SHALL build the service image with `VERSION` set to the default version
followed by `+` and the eight-character commit SHA. It SHALL run the image with `version` and SHALL
push only when the output is exactly `acmeservice <default>+<sha8>`.

#### Scenario: The default is not stamped

- **WHEN** a main build runs and the image reports a version without the commit's SHA
- **THEN** the job fails before anything is pushed

### Requirement: A release tag publishes only the image its version names

A tag matching `vX.Y.Z` SHALL publish the service image of the tagged commit under the names
`X.Y.Z`, the commit SHA and `latest`, without rebuilding it. The tag SHALL be refused unless that
image reports exactly `acmeservice X.Y.Z+<sha8>`. A tag that is not of that form SHALL be refused.

#### Scenario: Tag matches the default

- **WHEN** `v0.1.0` is pushed for a commit whose image reports `acmeservice 0.1.0+<sha8>`
- **THEN** the image is published as `0.1.0`, `<sha8>` and `latest`

#### Scenario: Tag does not match the default

- **WHEN** `v0.2.0` is pushed for a commit whose image reports `acmeservice 0.1.0+<sha8>`
- **THEN** nothing is published, and the job names the file to change before tagging

#### Scenario: Tag is not a version

- **WHEN** `release-candidate` is pushed as a tag
- **THEN** the release job refuses it before it touches the registry
