#!/bin/sh
# Shared helpers for the release scripts (main-build.sh, stage.sh, promote.sh). Sourced, not run.
# Config comes from the environment (set by the calling workflow):
#   FORGEJO    base URL, default https://git.rand0m.me
#   OWNER      owner of the repos and packages, default share
#   REG_USER / REG_TOKEN   package and image write credentials
set -eu

FORGEJO=${FORGEJO:-https://git.rand0m.me}
OWNER=${OWNER:-share}

# step "1/6 title" prints a readable heading; the Forgejo log shows it as a group.
step() { printf '\n== %s\n' "$*"; }
info() { printf '   %s\n' "$*"; }
die()  { printf 'FAILED: %s\n' "$*" >&2; exit 1; }

# pkg_url <project> <version> <file>: a generic-package file on the registry.
pkg_url() { printf '%s/api/packages/%s/generic/%s/%s/%s' "$FORGEJO" "$OWNER" "$1" "$2" "$3"; }

# pkg_put <project> <version> <file>: upload a local file as a package file.
pkg_put() {
  curl -fsS -u "$REG_USER:$REG_TOKEN" -X PUT --upload-file "$3" "$(pkg_url "$1" "$2" "$(basename "$3")")" >/dev/null
}

# image_digest <ref>: the content digest of a pushed image (sha256:...).
image_digest() {
  if command -v crane >/dev/null 2>&1; then crane digest "$1"
  else docker buildx imagetools inspect "$1" --format '{{json .Manifest.Digest}}' | tr -d '"'; fi
}

# login_all: images live in Harbor only. (Packages use REG_USER/REG_TOKEN over HTTP, not docker login.)
login_all() {
  step "log in to Harbor"
  : "${HARBOR_PASSWORD:?HARBOR_PASSWORD is not set}" "${HARBOR_USER:?HARBOR_USER is not set}"
  if command -v docker >/dev/null 2>&1; then
    echo "$HARBOR_PASSWORD" | docker login harbor.rand0m.me -u "$HARBOR_USER" --password-stdin >/dev/null
  fi
  # crane (no daemon) reads the same credentials for digests and copies
  if command -v crane >/dev/null 2>&1; then
    crane auth login harbor.rand0m.me -u "$HARBOR_USER" -p "$HARBOR_PASSWORD" >/dev/null
  fi
}

# packages FOLDER [npm's arguments]: installs them where there are none. Installed ones stay, because a running
# `ng serve` may read them.
packages() {
  at=$1; shift
  if [ ! -e "$at/node_modules/.package-lock.json" ]; then
    (cd "$at" && npm ci --no-audit --no-fund "$@")
  elif [ "$at/package-lock.json" -nt "$at/node_modules/.package-lock.json" ]; then
    die "$at/package-lock.json is newer than the installed packages. Run npm install in $at/."
  fi
}
