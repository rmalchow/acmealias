#!/bin/sh
# Offline tests for stage.sh and promote.sh: curl and docker are stubbed, git runs for real in a throwaway repo.
#   sh scripts/release/test.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
stubs="$work/stubs"; mkdir -p "$stubs"

# curl stub: logs its arguments; any GET fails, so nothing is read from a registry.
cat > "$stubs/curl" <<'STUB'
#!/bin/sh
echo "curl $*" >> "$WORK/curl.log"
case "$*" in
  *"-X PUT"*) exit 0 ;;
  *) exit 22 ;;
esac
STUB
# docker stub: imagetools inspect returns a fixed digest.
cat > "$stubs/docker" <<'STUB'
#!/bin/sh
echo "docker $*" >> "$WORK/docker.log"
echo '"sha256:feedface"'
STUB
chmod +x "$stubs"/*
export WORK="$work" PATH="$stubs:$PATH"
export GITHUB_SHA=2a054eb6f00d1234567890abcdef1234567890ab REG_USER=bot REG_TOKEN=t RELEASE_TOKEN=r

fail() { echo "FAIL: $*" >&2; exit 1; }

# 1. stage.sh writes a manifest with the file checksums and image digests, and uploads it last.
dist="$work/dist"; mkdir "$dist"
printf 'alpha' > "$dist/picoalias-linux-amd64.tar.gz"
printf 'beta'  > "$dist/SHA256SUMS"
sh "$here/stage.sh" picoalias "$dist" harbor.rand0m.me/public/picoalias:2a054eb6 > "$work/stage.out"
m="$dist/manifest.json"
[ "$(jq -r .sha "$m")" = "$GITHUB_SHA" ] || fail "manifest sha"
[ "$(jq -r '.images[0].name' "$m")" = harbor.rand0m.me/public/picoalias ] || fail "image name"
[ "$(jq -r '.images[0].digest' "$m")" = sha256:feedface ] || fail "image digest"
[ "$(jq -r '.files | length' "$m")" = 2 ] || fail "two files"
[ "$(jq -r '.files[] | select(.name=="picoalias-linux-amd64.tar.gz") | .sha256' "$m")" = \
  "$(printf alpha | sha256sum | cut -d' ' -f1)" ] || fail "file checksum"
tail -1 "$work/curl.log" | grep -q 'generic/picoalias/2a054eb6/manifest.json' || fail "manifest uploaded last under sha8"
echo "ok  stage writes the manifest, manifest last"

# 2. promote.sh refuses a pre-release tag before touching the network.
: > "$work/curl.log"
if sh "$here/promote.sh" picoalias v0.36.0-rc1 > "$work/p1.out" 2>&1; then fail "rc tag accepted"; fi
grep -q 'not promoted' "$work/p1.out" || fail "rc message"
[ ! -s "$work/curl.log" ] || fail "rc tag reached the network"
echo "ok  pre-release tag refused, no network"

# 3. promote.sh refuses a tag whose commit is not on main.
repo="$work/repo"; mkdir "$repo"; cd "$repo"
git init -q -b main; git -c user.name=t -c user.email=t@t commit -q --allow-empty -m base
git remote add origin "$repo"
git checkout -q -b side; git -c user.name=t -c user.email=t@t commit -q --allow-empty -m side
git tag -a v9.9.9 -m v9.9.9
git checkout -q main
if sh "$here/promote.sh" picoalias v9.9.9 > "$work/p2.out" 2>&1; then fail "off-main tag accepted"; fi
grep -q 'not on main' "$work/p2.out" || fail "off-main message: $(cat "$work/p2.out")"
echo "ok  tag off main refused"
echo "all offline checks passed"
