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

# i18n catalogue check: the kit's generator, pico-uikit-i18n, in check mode (frontend/package.json "i18n:check").
say "frontend: i18n catalogue check"
( cd frontend && npm run -s i18n:check ) || die "i18n check failed"

# Vitest in jsdom: no browser needed (redesign-ui-idp-kit, design D2).
say "frontend tests"
( cd frontend && npx ng test console --watch=false && npx ng test shared --watch=false && npx ng test admin --watch=false )
