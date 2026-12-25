#!/bin/sh
# The main build of one commit, run by ci.yml on main after every check passed: the two images (pushed under the
# short hash, to Harbor), the release files (the Linux acmeservice tarballs), then stage.sh uploads them with manifest.json.
#
# Runs in the ci-go image with no docker daemon: buildah builds the images (rootless, vfs storage, chroot isolation),
# crane and the buildah login read the registry credentials. linux/amd64 and linux/arm64.
#
# The stamp is the short hash of the commit, e.g. 2a054eb6. It is stamped into acmeservice here, and the amd64 binary is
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

step "site: site/build.sh, embedded by the acmesite build (backend/cmd/acmesite/dist)"
bash site/build.sh
rm -rf backend/cmd/acmesite/dist && cp -r site/dist backend/cmd/acmesite/dist

step "binaries: acmeservice for linux/amd64 and linux/arm64, stamped $version"
rm -rf bin && mkdir bin
module=gitlab-mcww-admin.versioncontrol.io/tools/acmeservice
for arch in amd64 arm64; do
  (cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=$arch \
    go build -trimpath -ldflags="-s -w -X $module/internal/version.Version=$version" -o "../bin/acmeservice-linux-$arch" ./cmd/acmeservice)
  info "bin/acmeservice-linux-$arch"
  (cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=$arch \
    go build -trimpath -ldflags="-s -w" -o "../bin/acmesite-linux-$arch" ./cmd/acmesite)
  info "bin/acmesite-linux-$arch"
done
got=$(bin/acmeservice-linux-amd64 version)
[ "$got" = "acmeservice $version" ] || die "binary reports '$got', want 'acmeservice $version'"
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
      --label org.opencontainers.image.source="https://git.rand0m.me/share/acmealias" \
      --label org.opencontainers.image.revision="$sha" \
      --manifest "$list" -f "$df" "$@" "$ctx"
  done
  for tag in "$sha8" main; do
    buildah --storage-driver vfs manifest push --all --creds "$HARBOR_USER:$HARBOR_PASSWORD" \
      "$list" "docker://harbor.rand0m.me/public/$name:$tag" >/dev/null
  done
}
build_push Dockerfile . acmealias
build_push docker/Dockerfile.site . acmesite

step "release files: the binary tarballs"
dist="$root/dist"
rm -rf "$dist" && mkdir "$dist"
for b in bin/acmeservice-linux-*; do
  arch=${b#bin/acmeservice-linux-}
  t=$(mktemp -d); cp "$b" "$t/acmeservice"; chmod 755 "$t/acmeservice"
  tar -C "$t" -czf "$dist/acmeservice-linux-$arch.tar.gz" acmeservice; rm -rf "$t"
  info "dist/acmeservice-linux-$arch.tar.gz"
done

step "stage the build: files, digests, manifest.json"
sh "$root/scripts/release/stage.sh" acmealias "$dist" \
  "harbor.rand0m.me/public/acmealias:$sha8" "harbor.rand0m.me/public/acmesite:$sha8"
