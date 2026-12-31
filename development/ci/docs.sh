#!/bin/sh
# The tests of the documentation's website. That all its links and pictures are right is found by its build, which
# development/ci/program.sh starts. The website takes colours and font from the console's packages; those two are enough of them.
set -eu
cd "$(dirname -- "$0")/../.."

[ -d frontend/node_modules/@pico/pico-uikit ] || (cd frontend && npm ci --ignore-scripts --no-audit --no-fund)
cd docs/site
export ASTRO_TELEMETRY_DISABLED=1 # Astro would report to its makers that it was used
npm ci --ignore-scripts --no-audit --no-fund
npm test
