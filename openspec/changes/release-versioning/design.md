## Revision: the VERSION file is the source

The owner decided that the release number lives in a `VERSION` file at the repository root, plain text
with a newline, for every repo. Read it with `tr -d '[:space:]' < VERSION`. This supersedes the
source default described in D1, D2 and D4 below, which named `backend/internal/version` as the place
the number is written:

- The file, not the Go source, is the one place the release number is written.
- `backend/internal/version` stays as the ldflags target, but its default is `dev`, so an unstamped
  build is visibly not a release.
- CI stamps `<VERSION>+<sha8>` on main and checks the image reports it.
- The release job requires the tag, without `v`, to equal the VERSION file at the tagged commit, and
  reruns the tests on that commit before it retags (no commit-status check).

Where D1–D5 below say "the default in source", read "the VERSION file".

## Context

The release mechanics are picogit's (`/home/rm/Git/git.rand0m.me/share/picogit`, commit `f6098df`).
That repository already runs the same shape: a `version` package with a `var Version` default, a
`VERSION` build argument, a CI check that the image reports its own version, and tag-based
retagging. This change applies that pattern to acmealias. Where the two differ, the difference is
listed under Decisions.

Terms used below (explained in proposal.md): SemVer, build metadata, `-ldflags -X`, retagging.

## Goals / Non-Goals

**Goals**

- The binary reports `acmeservice <version>` and the image's tags and its reported version agree.
- A tag cannot publish a version that the image does not report.

**Non-Goals**

- Versioning `acmesite`, the frontend bundle, or the API paths.
- Automatic release notes.

## Decisions

### D1. The default lives in a package, not in `main`

`backend/internal/version/version.go` declares `var Version = "0.1.0"`. The `main` package used to
declare `var version = "dev"`; that moves here.

Why a package: `-ldflags -X` needs the full import path of the variable, and a package-level variable
in `main` has an import path that changes if the command is moved. A leaf package with no imports
gives the path a fixed home. The import path in the build flag is
`gitlab-mcww-admin.versioncontrol.io/tools/acmeservice/internal/version.Version`, which is what
`go.mod` says the module is called.

Why `0.1.0` and not `dev`: a binary that reports `dev` cannot be told apart from a local build. The
default is now the number of the next release, so a binary built without stamping still says what it
is meant to be, and the release check in D5 catches any build that was not stamped.

### D2. The build argument is optional

`Dockerfile` declares `ARG VERSION` and uses `${VERSION:+-X …=$VERSION}` in the `-ldflags` string.
When the argument is empty, the flag is omitted and the default is linked in. A local
`docker build .` therefore still works and reports `0.1.0`.

Why optional, not required: a required argument breaks every local build and every build by anyone
who has not read the CI file. The check that matters is in CI (D4, D5), where the value is known.

### D3. `acmeservice version` is a subcommand that needs no configuration

`cli.go` dispatches `version` next to `serve`, `migrate` and `adminctl`. It prints one line and exits
0 before `config.Load()` runs.

Why a subcommand and not a flag: the other subcommands are already words, the image's entrypoint is
the binary, and CI runs `docker run --rm IMAGE version`. A flag would need a parser before the
dispatch. Why before config: `serve` refuses to start without a database and an identity provider,
and `version` must work on a machine that has neither.

Output is exactly `acmeservice <version>`, with one space and no trailing text. CI compares strings,
so the format is part of the contract.

### D4. Main builds stamp `<default>+<sha8>` and check it before pushing

The `image` job in `.forgejo/workflows/ci.yml` reads the default with
`sed -n 's/^var Version = "\(.*\)"$/\1/p'`, so the file's line format is part of the contract too.
It builds with `--build-arg VERSION=<default>+<sha8>`, runs the image with `version`, and pushes only
when the output is `acmeservice <default>+<sha8>`.

Worked example: the default is `0.1.0` and the commit is `b585e5b4…`. The build argument is
`0.1.0+b585e5b4`. The image reports `acmeservice 0.1.0+b585e5b4`. A build that reports
`acmeservice 0.1.0` (because the argument was dropped) fails before the push.

`acmesite` stays in the matrix without a stamp; the `if` in the job skips the version steps for it.

### D5. Release tags check the commit's image and retag it

The `release` job requires the tag to match `v[0-9]+.[0-9]+.[0-9]+`. It then pulls
`git.rand0m.me/share/acmealias:<sha8>` for the tagged commit, runs `version`, and requires
`acmeservice <X.Y.Z>+<sha8>`. Only after that does it run the existing `imagetools create`, which
gives the same bytes the names `:X.Y.Z`, `:<sha8>` and `:latest` in Harbor.

Why check on the tag and not trust main: main's build stamped whatever the default was at that
commit. If someone tags `v0.2.0` on a commit whose default is still `0.1.0`, the image says
`0.1.0`, and publishing it as `0.2.0` would be a lie that stays in the registry. The check makes the
tag and the default agree, or the release does not happen.

Why retag and not rebuild: a rebuild on the tag would produce a different image (base layers move,
the runner differs) from the one main tested. Retagging publishes exactly the bytes that main built
and checked.

### D6. The changelog is hand-written

`CHANGELOG.md` follows Keep a Changelog. Nothing generates it. The `[Unreleased]` section is written
in the change that introduces a user-visible behaviour; before a tag, `[Unreleased]` becomes
`[X.Y.Z] - date`.

Why by hand: generated changelogs from commit messages would need commit messages that describe
releases, and this repository's messages describe changes to the code. A person reading the file is
the reader it is for.

## Rejected

- **`git describe` in the build.** It needs tags and history in the build context, which the
  `.dockerignore` and the Forgejo checkout do not give. The same commit could also be described
  differently by different clones.
- **Stamping from the CI run number.** It is unique but says nothing about release order or meaning.
- **A `version` file read at run time.** The binary would then depend on a file beside it, and
  distroless has no shell to check it.
- **Rebuilding on tag.** See D5.

## Risks

- **The sed line in CI is a contract with `version.go`.** A reformatting of that file (for example
  `Version = "0.1.0"` in a `const` block) breaks the default extraction. The job then fails with
  "no default Version", which is loud and early. Acceptable.
- **The release job now pulls an image.** It needs the same registry login as before; no new
  credentials.
- **Not run end to end yet.** The workflow was checked by reading and by running the Go half
  locally (see tasks.md). The first real main build and the first tag will be the test of the CI
  half; if either fails, the tag is moved, not the image.
