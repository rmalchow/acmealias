#!/usr/bin/env bash
# Production build: the Angular bundle first, because the Go build embeds it.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

need go; need npx

say "building the consoles"
( cd frontend && npx ng build console && npx ng build admin )

# The documentation for people (docs/public), built by Astro into backend/internal/docs/dist/site, which the Go build embeds.
say "building the documentation"
need npm
( cd docs/site && { [ -d node_modules ] || npm ci --ignore-scripts; } && ASTRO_TELEMETRY_DISABLED=1 npm run build )
[ -s backend/internal/docs/dist/site/index.html ] || die "no documentation in backend/internal/docs/dist/site (the docs build wrote nothing)"

say "building binary"
( cd backend && go build ./... )

say "built"
