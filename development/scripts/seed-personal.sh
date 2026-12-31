#!/usr/bin/env bash
# Applies fixtures/personal-account.txt to one personal account through the console API.
#
#   scripts/seed-personal.sh <cookie-jar> <account-id>
#
# The cookie jar must hold a signed-in session (the console's picoalias_session cookie and
# the XSRF-TOKEN cookie). This script never signs in and never sees a password.
# Re-running it fails on the records that already exist; that is expected.
set -eu
JAR="${1:?usage: seed-personal.sh <cookie-jar> <account-id>}"
ACC="${2:?usage: seed-personal.sh <cookie-jar> <account-id>}"
HOST="${PICOALIAS_DEV_URL:-https://acme.test.acmealias.org}"
FIXTURE="$(dirname "${BASH_SOURCE[0]}")/../fixtures/personal-account.txt"

xsrf="$(awk '$6=="XSRF-TOKEN"{print $7}' "$JAR")"
[ -n "$xsrf" ] || { echo "no XSRF-TOKEN cookie in $JAR" >&2; exit 1; }

api() { # api METHOD PATH JSON -> prints HTTP status and body
  curl -sk -b "$JAR" -c "$JAR" -H "Origin: $HOST" -H "X-XSRF-TOKEN: $xsrf" \
    -H "Content-Type: application/json" -X "$1" "$HOST/api/v1/$2" -d "$3" \
    -w ' [%{http_code}]\n'
}

api POST "accounts/$ACC/select" '{}'

declare -A project_id
while IFS='|' read -r kind a b c d; do
  case "$kind" in
    ''|\#*) continue ;;
    project)
      out="$(api POST "accounts/$ACC/projects" "{\"slug\":\"$a\",\"name\":\"$b\"}")"
      project_id["$a"]="$(printf '%s' "$out" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')"
      echo "project $a: $out" ;;
    node)
      pid="${project_id[$a]:?node before its project: $a}"
      echo "node $a/$b: $(api POST "accounts/$ACC/projects/$pid/nodes" "{\"label\":\"$b\",\"ipv4\":\"$c\"}")" ;;
    domain)
      pid="${project_id[$a]:?domain before its project: $a}"
      wc=false; [ "$d" = yes ] && wc=true
      echo "domain $b: $(api POST "accounts/$ACC/projects/$pid/domains" "{\"name\":\"$b\",\"includeWildcard\":$wc}")" ;;
    *) echo "unknown record: $kind" >&2; exit 1 ;;
  esac
done < "$FIXTURE"
