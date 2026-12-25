// Package version identifies this acmeservice build. Image builds stamp the commit's short hash into
// Version with -ldflags "-X …/version.Version=…", passed on as the build argument VERSION. The release
// version is the tag, set on the registry images by promote.sh; the binary reports the commit.
// A plain `go build` reports "dev". The `acmeservice version` subcommand prints it, and the server logs
// it at start. A leaf: nothing here imports the rest of the module.
package version

// Version is this build's commit stamp. It stays "dev" in source so that a build without the stamp is
// visibly not a build from main; CI stamps it with the short hash.
var Version = "dev"
