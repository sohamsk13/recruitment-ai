#!/usr/bin/env bash
# Local development without docker: postgres (pgvector), the FastAPI service,
# the Node API and the Vite dev server.
set -euo pipefail
cd "$(dirname "$0")/.."

# .env is the single source of truth for DATABASE_URL and friends.
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

: "${DATABASE_URL:=postgresql://postgres@127.0.0.1:5432/attest}"
export DATABASE_URL
export PYTHONPATH="services/agents:."

echo "== migrations"
for file in db/migrations/*.sql; do
  psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$file"
done

echo "== agents on :8001"
(cd services/agents && python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8001 &)

echo "== api on :8000"
(cd apps/api && npm run dev &)

echo "== web on :5173"
(cd apps/web && npm run dev &)

wait
