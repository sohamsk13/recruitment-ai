#!/usr/bin/env bash
# Bring the stack up, create a throwaway account, and run the three demo flows.
# Needs a Postgres with the migrations and the seed applied.
set -euo pipefail

BASE=${BASE:-http://127.0.0.1:4173}
API=${API:-http://127.0.0.1:8000/api}
export E2E_EMAIL="e2e-$(date +%s)@northwind.example"
export E2E_PASSWORD="$(python3 -c 'import secrets;print(secrets.token_urlsafe(16))')"

HASH=$(python3 - "$E2E_PASSWORD" <<'PY'
import base64, hashlib, secrets, sys
password = sys.argv[1]
salt = secrets.token_bytes(16)
derived = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=64)
b64 = lambda b: base64.urlsafe_b64encode(b).decode().rstrip("=")
print(f"scrypt$16384$8$1${b64(salt)}${b64(derived)}")
PY
)

ORG=$(psql "$DATABASE_URL" -t -A -c "select id from organizations where slug = 'northwind'")
psql "$DATABASE_URL" -q -c "insert into users (org_id, email, name, role, password_hash)
  values ('$ORG', '$E2E_EMAIL', 'E2E Recruiter', 'recruiter', '$HASH')"

/tmp/pwvenv/bin/python scripts/e2e.py --base "$BASE" --api "$API"
