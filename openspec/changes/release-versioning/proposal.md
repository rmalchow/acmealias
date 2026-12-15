## Why

acmealias has no version. Nothing in the binary says what release it is, the container image in
git.rand0m.me is only identified by the eight characters of its commit, and nothing records what a
release was. When an operator asks "which acmeservice is running on that host?", the honest answer
today is "the image built from commit `b585e5b4`", which tells nobody whether it is the release
they expect.

The variable is already there, but it does nothing. `backend/cmd/acmeservice/main.go` declares

```go
var version = "dev"
```

with a comment saying it is "set at build time via -ldflags". Nothing sets it. The Dockerfile does
not pass `-ldflags`, and CI does not either, so every image logs `version=dev` at start. The log line
is the only reader.

### Terms, with the values this repository uses

- **Semantic version (SemVer).** A version written `MAJOR.MINOR.PATCH`, such as `0.1.0`. The rules
  for when each number moves are at semver.org; this change only needs the shape.
- **Build metadata.** The part after `+` in a SemVer string, such as `0.1.0+b585e5b4`. SemVer says
  it does not change which release a version is, so `0.1.0+b585e5b4` and `0.1.0` name the same
  release, built from different commits. We use it to say which commit a build came from.
- **`-ldflags -X`.** A Go linker option that overwrites the value of a package-level string variable
  at build time. `-X gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/version.Version=0.1.0+b585e5b4`
  replaces the default in that package. It works only on a `var`, not a `const`, and only with the
  full import path.
- **Retagging.** A container registry lets one image have several names (tags). Giving an existing
  image a second name copies only the name; no bytes are rebuilt or re-uploaded. Harbor and
  Forgejo's registry both support this through `docker buildx imagetools create`.

### What we want to be true

A reader of the registry, the logs or the command line should be able to tell three things apart
without asking anyone:

| Question | Where the answer lives after this change |
| --- | --- |
| Which release is this? | `acmeservice version` prints `acmeservice 0.1.0`, and the image is tagged `:0.1.0` in Harbor |
| Which commit was it built from? | `acmeservice version` prints `acmeservice 0.1.0+b585e5b4`, and the image is tagged `:b585e5b4` |
| Is this the newest build of main, or a release? | `:main` is the newest build of main; `:latest` is the newest release |

### Worked example

Ruben's next release is 0.1.0, after the commits already on main.

1. He edits one line, `var Version = "0.1.0"`, in `backend/internal/version/version.go`, and commits it.
   That commit is `b585e5b4…`, so its eight-character short name is `b585e5b4`.
2. The push to main makes CI build the image with `--build-arg VERSION=0.1.0+b585e5b4`. CI then
   runs the new image with `version`, and the push is refused unless the output is exactly
   `acmeservice 0.1.0+b585e5b4`. The image goes to `git.rand0m.me/share/acmealias:b585e5b4`
   and `:main`.
3. He tags the same commit `v0.1.0` and pushes the tag. CI pulls `:b585e5b4`, runs it, and
   requires `acmeservice 0.1.0+b585e5b4`. It then retags the same bytes as
   `harbor.rand0m.me/public/acmealias:0.1.0`, `:b585e5b4` and `:latest`.

If someone tags `v0.2.0` while `Version` still says `0.1.0`, step 3 refuses: the image reports
`0.1.0+…`, not `0.2.0+…`, and the error message names the file to change. The tag can then be
moved to a commit that carries the right default. Nothing is published under the wrong number.

### What this change does not do

- **It does not version the frontend or the marketing site.** `acmesite` is in the same CI matrix,
  built from `docker/Dockerfile.site`, and it does not get a version stamp. It has no `version`
  command, and nobody has asked for one.
- **It does not write release notes automatically.** `CHANGELOG.md` is written by hand, in the
  Keep a Changelog form, before the tag is pushed.
- **It does not add a version to the public API.** `/api/v1/**` is versioned by path (its own spec
  says so), and that is unchanged.

### Rejected alternatives

- **Read the version from `git describe` at build time.** This would need the full git history and
  tags inside the Docker build context, which `.dockerignore` and the Forgejo checkout do not
  provide by default. It would also make the version depend on which clone built the image, so the
  same commit could get two answers. A variable in the source is one line that a reviewer can see
  in the diff.
- **Use the commit SHA alone, with no release number.** That is what the registry already does
  with `:b585e5b4`, and it is the reason this change exists: it does not say which release a
  deployment is.
- **Stamp `acmesite` too, now.** It would double the surface of this change for a binary whose
  version nobody reads. It can follow the same pattern later at the cost of about ten lines.
- **Leave the `var version = "dev"` default and keep the stamp optional.** That is the state we
  have now. A binary that says `dev` in production is indistinguishable from a local build, so the
  default is no longer `dev`; it is the next release's number.
