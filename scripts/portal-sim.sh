#!/usr/bin/env bash
set -eo pipefail
mkdir -p "$(dirname "$0")/../dist/portal"
cd "$(dirname "$0")/../apps/portal/simulator"
node ../../../scripts/portal-sprites.mjs
cmake -S . -B out
cmake --build out --target portal-sim --parallel 8
exec ./out/portal-sim "$@"
