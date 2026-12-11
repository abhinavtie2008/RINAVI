#!/usr/bin/env bash
# Runs the API (with reload) and the web dev server together.
#
# If either one stops, the other is stopped too and this script exits with the
# status of the one that stopped, so a crashed server is not reported as a
# clean run (a bare `wait` returned 0 whatever the children did). Ctrl-C and
# SIGTERM stop both and exit 130 / 143.
set -euo pipefail
cd "$(dirname "$0")/.."

pids=()
(
  cd backend
  # shellcheck source=scripts/venv.sh
  source ../scripts/venv.sh
  activate_backend_venv .venv
  RINAVI_ENVIRONMENT=development RINAVI_DEV_SIGNIN_ENABLED=true \
    exec python -m uvicorn app.main:app --reload --port 8000
) &
pids+=($!)
(cd apps/web && exec npm run dev) &
pids+=($!)

# Signals a process and everything it started (uvicorn --reload and npm both
# spawn their own children). Only the processes started here are touched, not
# the whole process group, which would also hit the shell or tool that ran us.
kill_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill "$1" 2>/dev/null || true
}

stop_children() {
  trap '' TERM INT HUP
  local pid
  for pid in "${pids[@]}"; do
    kill_tree "$pid"
  done
  wait 2>/dev/null || true
}
trap stop_children EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Not `wait -n`: macOS ships bash 3.2, which does not have it.
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      status=0
      wait "$pid" || status=$?
      echo "dev: a server (pid $pid) stopped with status $status; stopping the other" >&2
      exit "$status"
    fi
  done
  sleep 1
done
