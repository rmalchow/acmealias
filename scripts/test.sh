#!/usr/bin/env bash
# Unit tests, both halves. Database-backed tests skip unless TEST_DATABASE_URL
# is set — run scripts/test-integration.sh for those.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

need go

say "go tests"
( cd backend && go test ./... "$@" )

if [ "${SKIP_FRONTEND:-}" = "1" ]; then
  warn "frontend tests skipped (SKIP_FRONTEND=1)"
  exit 0
fi

# CSS token and construct rules (picorules ci-ux.md, sections 2.5, 2.6, 2.2, 2.8, 3.6 and check
# C2 to C6, C21). One source of truth: frontend/scripts/check-tokens.mjs. It replaces the older
# hex-only perl scan. The token file is kit/tokens.css (or _tokens.scss until it is converted).
# Every colour is a token, and the brand SVGs in frontend/public/brand/ are not scanned.
need node
say "frontend: CSS token and construct checks"
node frontend/scripts/check-tokens.mjs || die "CSS checks failed (see the file:line list above)"

# i18n catalogue and generator check (ci-ux section 5.3). A missing generator is a failure.
say "frontend: i18n generator check"
[ -f frontend/scripts/i18n.mjs ] || die "frontend/scripts/i18n.mjs is missing (the i18n generator must be present, ci-ux section 5.3)"
node frontend/scripts/i18n.mjs --check || die "i18n check failed"

# Vitest in jsdom: no browser needed (redesign-ui-idp-kit, design D2).
say "frontend tests"
( cd frontend && npx ng test console --watch=false && npx ng test shared --watch=false && npx ng test admin --watch=false )
