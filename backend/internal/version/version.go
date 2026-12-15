// Package version is the version of this acmeservice build. The release number lives in the VERSION
// file at the repository root, the one place it is written. Image builds pass it on as the build
// argument VERSION (<VERSION>+<sha8>), which the linker stamps into Version with -ldflags "-X …/version.Version=…".
// A plain `go build` reports "dev". The `acmeservice version` subcommand prints it, and the server logs
// it at start. A leaf: nothing here imports the rest of the module.
package version

// Version is this build's version. It stays "dev" in source so that a build without the stamp is
// visibly not a release; CI stamps it from the VERSION file.
var Version = "dev"
