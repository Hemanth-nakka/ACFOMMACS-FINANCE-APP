#!/usr/bin/env bash
# Runs every migration plus supabase/tests/*.test.sql against a throwaway
# local Postgres (16+). Usage: scripts/test-db.sh   (needs initdb/pg_ctl on PATH
# or PG_BIN set, e.g. PG_BIN=/usr/lib/postgresql/16/bin).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb 2>/dev/null || echo /usr/lib/postgresql/16/bin/initdb)")}"
DATA="$(mktemp -d)"
PORT="${PGPORT_TEST:-55432}"
cleanup() { "$PG_BIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT

"$PG_BIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
"$PG_BIN/pg_ctl" -D "$DATA" -o "-p $PORT -k $DATA -c listen_addresses=''" -w start >/dev/null
export PGOPTIONS="-c client_min_messages=warning"
PSQL=(psql -h "$DATA" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X)

"${PSQL[@]}" -f "$ROOT/supabase/tests/auth_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "migrate: $(basename "$f")"
  "${PSQL[@]}" -1 -f "$f"
done
for t in "$ROOT"/supabase/tests/*.test.sql; do
  echo "test:    $(basename "$t")"
  "${PSQL[@]}" -o /dev/null -f "$t"
done
echo "All database tests passed."
