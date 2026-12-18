# Deploying Attest on free tiers

The pieces, where each one goes, and what the free tier actually costs you. This
path was run end to end on 17 Dec 2026: Neon Free for the database, two Render
free web services, and the cockpit as a Render static site. The live demo is
read-only on both services and serves the synthetic pool.

## Four pieces, not three

| Piece | What it is | Where it goes | Free? |
| --- | --- | --- | --- |
| Cockpit | static Vite build (`apps/web`) | Render static site (free) | yes |
| Node API | Fastify read models, decisions, SSE (`apps/api`) | Render free web service, Docker | yes |
| Agents | FastAPI: JD analysis, extraction, scoring, embeddings (`services/agents`) | Render free web service, Docker | yes |
| Database | Postgres 16 + pgvector | Neon Free, or Supabase Free | yes |

The Node API and the Python service are separate runtimes, so the deployment has
two services rather than one. Folding them into a single service is a refactor,
not a config change.

## What the free tiers give you (checked 2026-12-17)

- **Render free web service**: 0.1 CPU, 512 MB RAM, spins down after 15 minutes
  without traffic and takes about a minute to wake. Not for production use.
- **Neon Free**: 1 GB storage per project, 100 projects, 100 CU-hours and 5 GB
  egress per month. `pgvector` is available on every plan:
  `create extension if not exists vector`.
- **Supabase Free**: 500 MB database, 2 active projects, and a project that sees
  little activity for a week is paused until you restore it. `pgvector` is
  included.
- **Render static site**: free for the cockpit's build, 100 GB of bandwidth a
  month. Deep links need a rewrite rule (section 5); without one every client
  route except `/` is a 404.
- **Not free any more**: Hugging Face Docker Spaces (a paid plan is required to
  create one). **Cloud Run** works out cheap but needs a Google Cloud billing
  account with a card on file, so it is not a no-card free tier.

## Order of work

### 1. Database

Neon: create a project, copy the connection string, keep `?sslmode=require` on
the end of it.

Supabase: create a project, then in the SQL editor:

```sql
create extension if not exists vector;
```

### 2. Migrations and seed, from your laptop

Run these against the hosted database rather than on the free container: the
seed embeds 166 chunks, and 0.1 CPU makes that unpleasant.

```bash
export REMOTE_DB='postgresql://...neon.tech/attest?sslmode=require'
for f in db/migrations/*.sql; do psql "$REMOTE_DB" -v ON_ERROR_STOP=1 -f "$f"; done
DATABASE_URL="$REMOTE_DB" PYTHONPATH=services/agents:. python3 -m seed.seed --reset
```

The seed is idempotent and prints its own integrity check: 525 claims, 0
mismatched citations.

### 3. Agents service on Render

New > Web Service > connect this repository.

| Setting | Value |
| --- | --- |
| Language | Docker |
| Dockerfile path | `services/agents/Dockerfile` |
| Docker build context | `.` (repository root) |
| Instance type | Free |
| Health check path | `/health` |

Environment:

```
DATABASE_URL=postgresql://...neon.tech/attest?sslmode=require
ATTEST_ORG_SLUG=northwind
ATTEST_LLM=groq
GROQ_API_KEY=<from the provider dashboard>
ATTEST_READ_ONLY=0
ATTEST_SERVICE_TOKEN=<the same value as the API's>
```

With `ATTEST_LLM=groq` the model proposes candidate claims and extra JD
competencies, and everything it proposes still has to pass the citation gate.
Without a key the service runs deterministically, which is a supported mode: the
cockpit reports which engine produced a result.

It is read-only too. This service also writes (ingest, screening runs, JD
analysis) and a Render web service has a public URL, so it refuses every write
whenever it looks hosted: Render sets `RENDER=true`, and the blueprint sets
`ATTEST_READ_ONLY=1` as well. `/health` reports `read_only: true`.

The image reads `PORT` and falls back to 8001, because hosted platforms inject
their own port and health-check it. A hardcoded port fails that check while the
app itself looks healthy, which is a confusing way to lose an afternoon.

Memory: the service measured 197 MB resident with the embedding model loaded and
no requests in flight. 512 MB holds it; 0.1 CPU is what makes the first semantic
search after a cold start slow.

`render.yaml` in the repository root is a blueprint for all three services,
including the cockpit and its rewrite. The two web services were created from it;
the static site in the live deployment was created by hand first, so treat the
blueprint's static entry as the reproducible form of that setup rather than a
description of how the live one was made.

### 4. Node API on Render

Same repository, second web service.

| Setting | Value |
| --- | --- |
| Dockerfile path | `apps/api/Dockerfile` |
| Docker build context | `.` (repository root) |
| Health check path | `/api/health` |

Environment:

```
DATABASE_URL=postgresql://...neon.tech/attest?sslmode=require
AGENTS_URL=https://<the agents service>.onrender.com
ATTEST_ORG_SLUG=northwind
ATTEST_READ_ONLY=0
AUTH_SECRET=<openssl rand -hex 32>
ATTEST_SERVICE_TOKEN=<openssl rand -hex 24>
WEB_ORIGIN=https://<the static site>.onrender.com
```

`WEB_ORIGIN` matters: the cockpit sends a cookie, so the API has to name its
origins rather than reflect any caller.

Reads are public so a shared link works for a visitor. Every write needs a
session: `POST /api/auth/login` sets an HttpOnly cookie signed with
`AUTH_SECRET`, and an anonymous write answers 401. `AUTH_SECRET` must be at least
32 characters; in production the API refuses to start without it rather than fall
back to a value that is in this repository, which would let anyone forge a
session for any user id. `ATTEST_READ_ONLY=1` closes every write instead, signed
in or not, for a pure demo instance.

`/api/health` reports `read_only` and `auth_required`, which is the quickest way
to confirm a deployment. The agent service has no accounts of its own: it takes
writes only from the API, carrying `ATTEST_SERVICE_TOKEN`, so its public hostname
is not a way around the sign-in.

The API reflects the caller's origin (`origin: true` in `@fastify/cors`), so the
cockpit needs no allow-list, and a preflight from the cockpit's origin answers
204 with that origin echoed back. That is fine for a demo and wrong for anything
real; tighten it to the cockpit's exact origin before it holds real data.

Render appends a suffix to a name that is already taken, so the API's host is
not necessarily `attest-api.onrender.com`. Read the real host off the service
page before you set `VITE_API_URL`.

### 5. Cockpit as a Render static site

New > Static Site, same repository:

| Setting | Value |
| --- | --- |
| Root directory | `apps/web` |
| Build command | `npm install && npm run build` |
| Publish directory | `dist` |
| Environment variable | `VITE_API_URL=https://<the api service>.onrender.com/api` |

`VITE_API_URL` is read at build time, so set it before the first build. Changing
it needs a rebuild with the cache cleared, not just a restart.

The cockpit is a single-page app, so add one rewrite under Settings > Redirects
and Rewrites, or the API equivalent:

```bash
curl -X PUT "https://api.render.com/v1/services/$STATIC_SITE_ID/routes" \
  -H "Authorization: Bearer $RENDER_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '[{"type":"rewrite","source":"/*","destination":"/index.html"}]'
```

Without it `/`, `/candidates` and every `/candidates/:id` link answer 200 with
the host's own "Not Found" page, because the host looks for a file at that path
and the router never gets to run. Check a deep link, not just the home page.

In development the variable stays unset and the Vite proxy sends `/api` to
`127.0.0.1:8000`.

## What will feel bad, and what is not free

- **Cold starts.** Both services sleep after 15 minutes idle. The first page load
  can sit for about a minute, and a screening run's SSE stream can fail while a
  container is still booting. Reload once the service is awake.
- **0.1 CPU.** Semantic search and screening runs are slow. A 24-candidate pool
  is fine; a bulk upload is not.
- **Supabase pausing.** A free project with a week of low activity is paused and
  has to be restored by hand. Neon suspends compute too, but wakes on the next
  query.
- **No authentication.** Anyone with the URL can ingest resumes, move candidates
  and erase records. Deploy it as a demo over the synthetic pool, or add auth
  before it sees a real candidate.
- **No free always-on instance.** If cold starts are unacceptable, Render's paid
  starter plan (0.5 CPU, 512 MB) removes the sleep; check current pricing before
  committing to it. Nothing here needs a paid database: the demo is about 20 MB
  of a 1 GB Neon project.

## Sources

- Render free plan limits: <https://render.com/docs/free>, <https://render.com/docs/compute-plans>
- Neon plans and pgvector: <https://neon.com/docs/introduction/plans>, <https://neon.com/docs/extensions/pgvector>
- Supabase pricing and pausing: <https://supabase.com/pricing>, <https://supabase.com/docs/guides/platform/free-project-pausing>
- Vercel plans: <https://vercel.com/pricing>
- Hugging Face Spaces compute requirement: <https://huggingface.co/docs/hub/spaces-overview>
