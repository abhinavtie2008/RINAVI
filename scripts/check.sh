#!/usr/bin/env bash
# The local gate for bash, macOS and Linux.
#
# Mirrors the backend, backend-postgres, web and bot jobs in .github/workflows/ci.yml.
# The step list lives in scripts/check.py, which scripts/check.ps1 also calls,
# so the two shells cannot drift from CI or from each other.
set -euo pipefail
cd "$(dirname "$0")/.."

if command -v python3 >/dev/null 2>&1; then
  exec python3 scripts/check.py "$@"
fi
exec python scripts/check.py "$@"
