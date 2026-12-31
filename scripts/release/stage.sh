#!/bin/sh
# Stage one build of one commit (the main path). Uploads every file in a directory to the package
# registry under <project>/<sha8>/, then writes manifest.json last: its presence means the build is complete.
#
#   stage.sh <project> <dist-dir> <image-ref>...
#
# <image-ref> is an image pushed with the short hash as its tag, e.g. harbor.rand0m.me/public/picoalias:2a054eb6.
# Env: GITHUB_SHA (full commit), REG_USER, REG_TOKEN, plus the lib.sh settings.
. "$(dirname "$0")/lib.sh"

[ $# -ge 2 ] || die "usage: stage.sh <project> <dist-dir> <image-ref>..."
project=$1; dist=$2; shift 2
sha=${GITHUB_SHA:?GITHUB_SHA is not set}
sha8=$(printf '%s' "$sha" | cut -c1-8)
[ -d "$dist" ] || die "no directory $dist"

step "1/3 files: upload $project/$sha8"
files='[]'
for f in "$dist"/*; do
  name=$(basename "$f")
  [ "$name" = manifest.json ] && continue
  pkg_put "$project" "$sha8" "$f"
  sum=$(sha256sum "$f" | cut -d' ' -f1)
  info "$name  $sum"
  files=$(printf '%s' "$files" | jq -c --arg n "$name" --arg s "$sum" '. + [{name:$n, sha256:$s}]')
done

step "2/3 images: record their digests"
images='[]'
for ref in "$@"; do
  name=${ref%:*}
  digest=$(image_digest "$ref") || die "cannot read $ref"
  info "$name  $digest"
  images=$(printf '%s' "$images" | jq -c --arg n "$name" --arg d "$digest" '. + [{name:$n, digest:$d}]')
done

step "3/3 manifest: written last"
jq -n --arg p "$project" --arg s "$sha" --argjson i "$images" --argjson f "$files" \
  '{project:$p, sha:$s, images:$i, files:$f}' > "$dist/manifest.json"
pkg_put "$project" "$sha8" "$dist/manifest.json"
info "$(pkg_url "$project" "$sha8" manifest.json)"
