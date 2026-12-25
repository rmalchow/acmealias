#!/bin/sh
# Promote the staged build of a tagged commit to a release. Never builds anything.
#
#   promote.sh <project> <tag>        e.g. promote.sh acmealias v0.2.0
#
# Run from a checkout of the project at the tag, with full history (fetch-depth 0).
# The tag is the release version: the images get it as a tag (and latest), the Helm chart is packaged at that version and
# pushed to Harbor, and the release carries the binary tarballs and the chart.
# The tag must equal VERSION at the tagged commit, which main-build.sh stamped into the staged build.
# Env: REG_USER, REG_TOKEN (package + image write), RELEASE_TOKEN (repo write: releases),
#      HARBOR_USER, HARBOR_PASSWORD (Harbor: the images and the chart), plus the lib.sh settings.
. "$(dirname "$0")/lib.sh"

[ $# -eq 2 ] || die "usage: promote.sh <project> <tag>"
project=$1; tag=$2
api="$FORGEJO/api/v1/repos/$OWNER/$project"
auth_api="Authorization: token ${RELEASE_TOKEN:?RELEASE_TOKEN is not set}"
ver=${tag#v}

step "1/6 tag: plain vX.Y.Z only"
printf '%s' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' \
  || die "$tag is not vX.Y.Z; pre-releases are not promoted"
info "$tag"

step "2/6 commit: built on main, and VERSION says the tag"
commit=$(git rev-parse "$tag^{commit}")
sha8=$(printf '%s' "$commit" | cut -c1-8)
git fetch --quiet origin main
git merge-base --is-ancestor "$commit" origin/main \
  || die "$tag points at $sha8, which is not on main"
file=$(git show "$commit:VERSION" | tr -d '[:space:]') || die "no VERSION file at $sha8"
[ "$file" = "$ver" ] || die "$tag but VERSION at $sha8 says '$file': set VERSION on main, then tag that commit"
info "$tag -> $sha8 (on main, VERSION $file)"
tmp=$(mktemp -d)
curl -fsS -u "$REG_USER:$REG_TOKEN" -o "$tmp/manifest.json" "$(pkg_url "$project" "$sha8" manifest.json)" \
  || die "no staging build for $sha8: it was not built on main, or it has expired. Push a commit to main and tag that."
info "manifest found: $(jq -r '.files | length' "$tmp/manifest.json") files, $(jq -r '.images | length' "$tmp/manifest.json") images"

step "3/6 status: main's checks passed for this commit"
# Only the CI contexts count: this job's own status (release / ...) is pending while it runs and
# failed on an earlier attempt, so the combined state would never be success.
statuses=$(curl -fsS -H "$auth_api" "$api/commits/$commit/status" | jq -c '[.statuses[] | select(.context | startswith("release /") | not)]')
ci_total=$(printf '%s' "$statuses" | jq 'length')
ci_bad=$(printf '%s' "$statuses" | jq '[.[] | select(.status != "success")] | length')
[ "$ci_total" -gt 0 ] && [ "$ci_bad" -eq 0 ] || die "CI statuses for $commit: $ci_total checks, $ci_bad not success"
info "CI: $ci_total checks, all success"

login_all

step "4/6 verify: every file and image in the manifest is there and matches"
jq -r '.files[] | "\(.name) \(.sha256)"' "$tmp/manifest.json" | while read -r name want; do
  curl -fsS -u "$REG_USER:$REG_TOKEN" -o "$tmp/$name" "$(pkg_url "$project" "$sha8" "$name")" \
    || { info "MISSING file $name"; exit 1; }
  got=$(sha256sum "$tmp/$name" | cut -d' ' -f1)
  [ "$got" = "$want" ] || { info "CHECKSUM differs: $name"; exit 1; }
  info "ok  $name"
done || die "file check failed"
jq -r '.images[] | "\(.name) \(.digest)"' "$tmp/manifest.json" | while read -r name want; do
  got=$(image_digest "$name:$sha8") || { info "MISSING image $name:$sha8"; exit 1; }
  [ "$got" = "$want" ] || { info "DIGEST differs: $name:$sha8"; exit 1; }
  info "ok  $name:$sha8"
done || die "image check failed"

step "5/6 release: $tag does not exist yet"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "$auth_api" "$api/releases/tags/$tag")
[ "$code" = 404 ] || die "release $tag already exists (HTTP $code); versions are never overwritten"
info "free"

step "6/6 promote: images (version tag and latest), the chart, the files and checksums, then the release last"
jq -r '.images[].name' "$tmp/manifest.json" | while read -r name; do
  crane tag "$name:$sha8" "$tag"   # copies the manifest list (both architectures), no daemon
  crane tag "$name:$sha8" latest   # latest follows the newest release
  info "image $name:$tag (and latest)"
done
# The chart is packaged from the tagged checkout, at the tag's version. Its image defaults to appVersion, the tag.
helm package "$PWD/deploy/helm/$project" --version "$ver" --app-version "$tag" -d "$tmp" >/dev/null
chart="$project-$ver.tgz"
echo "$HARBOR_PASSWORD" | helm registry login harbor.rand0m.me -u "$HARBOR_USER" --password-stdin >/dev/null
helm push "$tmp/$chart" oci://harbor.rand0m.me/public/charts
info "chart oci://harbor.rand0m.me/public/charts/$project:$ver"
(cd "$tmp" && sha256sum $(jq -r '.files[].name' manifest.json) "$chart" > SHA256SUMS)
for name in $(jq -r '.files[].name' "$tmp/manifest.json") "$chart" SHA256SUMS; do
  pkg_put "$project" "$tag" "$tmp/$name"
  info "package $project/$tag/$name"
done

prev=$(git tag --list 'v*' --sort=-v:refname | grep -vx "$tag" | head -1 || true)
if [ -n "$prev" ]; then log=$(git log --no-merges --format='- %s' "$prev..$tag")
else log=$(git log --no-merges --format='- %s' "$tag"); fi
body=$(jq -n --arg tag "$tag" --arg name "$project $tag" --arg sha "$sha8" --arg log "$log" \
  '{tag_name:$tag, name:$name, body:("## " + $tag + "\n\nBuilt from commit " + $sha + " (main).\n\nChanges:\n" + $log + "\n\nVerify with SHA256SUMS."), draft:false, prerelease:false}')
resp=$(curl -fsS -X POST -H "$auth_api" -H 'Content-Type: application/json' -d "$body" "$api/releases")
id=$(printf '%s' "$resp" | jq -er .id)
for name in $(jq -r '.files[].name' "$tmp/manifest.json") "$chart" SHA256SUMS; do
  curl -fsS -H "$auth_api" -F "attachment=@$tmp/$name" "$api/releases/$id/assets?name=$name" >/dev/null
  info "attached $name"
done
info "release $tag created: $FORGEJO/$OWNER/$project/releases/tag/$tag"
rm -rf "$tmp"
