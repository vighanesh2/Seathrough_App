#!/usr/bin/env bash
# Run a TS entry against a disposable PostgreSQL with the job migration applied.
#   scripts/jobs/run-with-db.sh <entry.ts> [args...]
# Exposes JOBS_TEST_DATABASE_URL, JOBS_TEST_REDIS_DIR, JOBS_TEST_CHILD_BUNDLE to the entry
# (the entry starts its own broker Redis so it can restart it).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
ENTRY="$1"; shift

PG_BIN="${PG_BIN:-}"
if [[ -z "$PG_BIN" ]]; then
  for d in /opt/homebrew/opt/postgresql@16/bin /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/16/bin; do
    [[ -x "$d/initdb" ]] && PG_BIN="$d" && break
  done
  [[ -z "$PG_BIN" ]] && command -v pg_config >/dev/null && PG_BIN="$(pg_config --bindir)"
fi
[[ -x "${PG_BIN:-}/initdb" ]] || { echo "PostgreSQL binaries not found; set PG_BIN" >&2; exit 2; }
command -v redis-server >/dev/null || { echo "redis-server not found" >&2; exit 2; }

PG_PORT="${JOBS_TEST_PG_PORT:-54329}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/seethrough-jobs.XXXXXX")"
mkdir -p "$WORK/redis"
cleanup() {
  "$PG_BIN/pg_ctl" -D "$WORK/pg" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

"$PG_BIN/initdb" -D "$WORK/pg" -U postgres -A trust >/dev/null
"$PG_BIN/pg_ctl" -D "$WORK/pg" -o "-p $PG_PORT -k $WORK -c max_connections=200" -l "$WORK/pg.log" -w start >/dev/null
"$PG_BIN/createdb" -h 127.0.0.1 -p "$PG_PORT" -U postgres jobs_test
PSQL=("$PG_BIN/psql" -h 127.0.0.1 -p "$PG_PORT" -U postgres -d jobs_test -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -f scripts/jobs/test-db-shim.sql
"${PSQL[@]}" -f docs/supabase/012_async_jobs.sql 2>/dev/null
# The migration must be safe to re-run.
"${PSQL[@]}" -f docs/supabase/012_async_jobs.sql 2>/dev/null
echo "migration applied twice OK"

ESB=(npx --yes esbuild --bundle --platform=node --packages=external --log-level=warning)
"${ESB[@]}" "$ENTRY" --outfile="$WORK/entry.js"
"${ESB[@]}" scripts/jobs/childWorker.ts --outfile="$WORK/child.js"

set +e
JOBS_TEST_DATABASE_URL="postgres://postgres@127.0.0.1:$PG_PORT/jobs_test" \
JOBS_TEST_REDIS_DIR="$WORK/redis" \
JOBS_TEST_CHILD_BUNDLE="$WORK/child.js" \
NODE_PATH="$ROOT/node_modules" \
  node --env-file-if-exists=.env "$WORK/entry.js" "$@" 2>&1 | grep -v '^\[jobs\] {\|^\[lesson-cache\] {'
code="${PIPESTATUS[0]}"
exit "$code"
