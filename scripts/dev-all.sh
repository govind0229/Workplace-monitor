#!/usr/bin/env bash
# Starts every Workplace-monitor service for local development and stops them
# together on Ctrl-C.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

AGENT_PORT="${AGENT_PORT:-3000}"
API_PORT="${API_PORT:-3001}"
WEB_PORT="${WEB_PORT:-3002}"

PIDS=()

cleanup() {
  trap - INT TERM EXIT
  echo ""
  echo "Stopping services..."
  for pid in "${PIDS[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  echo "All services stopped."
}
trap cleanup INT TERM EXIT

start() {
  local name="$1"
  shift
  echo "Starting $name..."
  "$@" &
  PIDS+=("$!")
}

start "api  (http://localhost:${API_PORT})" \
  env PORT="$API_PORT" npm --prefix apps/api run dev

start "web  (http://localhost:${WEB_PORT})" \
  env PORT="$WEB_PORT" NEXT_PUBLIC_API_URL="http://localhost:${API_PORT}" npm --prefix apps/web run dev

start "agent (http://127.0.0.1:${AGENT_PORT})" \
  env PORT="$AGENT_PORT" npm --prefix apps/agent start

wait
