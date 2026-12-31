#!/bin/sh
# The main build of one commit, run by ci.yml on main after every check passed: the two images (pushed under the
# short hash, to Harbor), the release files (the Linux picoalias tarballs), then stage.sh uploads them with manifest.json.
#
# Runs in the ci-go image with no docker daemon: buildah builds the images (rootless, vfs storage, chroot isolation),
# crane and the buildah login read the registry credentials. linux/amd64 and linux/arm64.
#
# The stamp is the short hash of the commit, e.g. 2a054eb6. It is stamped into picoalias here, and the amd64 binary is
# asked for it before anything is pushed. The release version is the tag: a tag promotes this build (promote.sh).
#
# Env: GITHUB_SHA, REG_USER, REG_TOKEN, HARBOR_USER, HARBOR_PASSWORD.
. "$(dirname "$0")/lib.sh"

sha=${GITHUB_SHA:?GITHUB_SHA is not set}
sha8=$(printf '%s' "$sha" | cut -c1-8)
root=$PWD
: "${HARBOR_USER:?HARBOR_USER is not set}" "${HARBOR_PASSWORD:?HARBOR_PASSWORD is not set}"
build_date=$(date -u +%Y-%m-%d)

version=$sha8

login_all

step "frontend: the two consoles, embedded by the Go build (backend/internal/webui/dist)"
( cd frontend && npx ng build console && npx ng build admin )

step "documentation: docs/public built by Astro into backend/internal/docs/dist/site, embedded by the Go build"
( cd docs/site && { [ -d node_modules ] || npm ci --ignore-scripts; } && ASTRO_TELEMETRY_DISABLED=1 npm run build )
[ -s backend/internal/docs/dist/site/index.html ] || die "no documentation in backend/internal/docs/dist/site (the docs build wrote nothing)"

step "binaries: picoalias for linux/amd64 and linux/arm64, stamped $version"
rm -rf bin && mkdir bin
module=git.rand0m.me/share/picoalias/backend
for arch in amd64 arm64; do
  (cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=$arch \
    go build -trimpath -ldflags="-s -w -X $module/internal/version.Version=$version" -o "../bin/picoalias-linux-$arch" ./cmd/picoalias)
  info "bin/picoalias-linux-$arch"
done
got=$(bin/picoalias-linux-amd64 version)
[ "$got" = "picoalias $version" ] || die "binary reports '$got', want 'picoalias $version'"
info "reports: $got"

# build_push <dockerfile> <context> <name> [build args...]: one multi-arch image (linux/amd64 and linux/arm64)
# built with buildah, pushed to Harbor as a manifest list under the short hash and main.
build_push() {
  df=$1; ctx=$2; name=$3; shift 3
  list="list-$name"
  step "image harbor.rand0m.me/public/$name:$sha8 (linux/amd64, linux/arm64)"
  buildah --storage-driver vfs manifest rm "$list" >/dev/null 2>&1 || true
  buildah --storage-driver vfs manifest create "$list" >/dev/null
  for arch in amd64 arm64; do
    buildah --storage-driver vfs bud --isolation chroot --network host --arch "$arch" \
      --build-arg "TARGETARCH=$arch" \
      --label org.opencontainers.image.source="https://git.rand0m.me/share/picoalias" \
      --label org.opencontainers.image.revision="$sha" \
      --manifest "$list" -f "$df" "$@" "$ctx"
  done
  for tag in "$sha8" main; do
    buildah --storage-driver vfs manifest push --all --creds "$HARBOR_USER:$HARBOR_PASSWORD" \
      "$list" "docker://harbor.rand0m.me/public/$name:$tag" >/dev/null
  done
}
build_push Dockerfile . picoalias

step "release files: the binary tarballs"
dist="$root/dist"
rm -rf "$dist" && mkdir "$dist"
for b in bin/picoalias-linux-*; do
  arch=${b#bin/picoalias-linux-}
  t=$(mktemp -d); cp "$b" "$t/picoalias"; chmod 755 "$t/picoalias"
  tar -C "$t" -czf "$dist/picoalias-linux-$arch.tar.gz" picoalias; rm -rf "$t"
  info "dist/picoalias-linux-$arch.tar.gz"
done

step "stage the build: files, digests, manifest.json"
sh "$root/scripts/release/stage.sh" picoalias "$dist" \
  "harbor.rand0m.me/public/picoalias:$sha8"
