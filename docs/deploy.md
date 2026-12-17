# Deploying Attest on free tiers

The pieces, where each one goes, and what the free tier actually costs you. The
commands here were not run against the hosts (no accounts exist for this
project); the local clone-and-run path in the README is the one exercised end to
end.

## Four pieces, not three

| Piece | What it is | Where it goes | Free? |
| --- | --- | --- | --- |
| Cockpit | static Vite build (`apps/web`) | Vercel Hobby | yes |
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
- **Vercel Hobby**: free static hosting with usage caps. Vercel's terms say what
  a Hobby account may host; read them before pointing a work project at it.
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
ATTEST_LLM=none
# optional, only for the model layer:
# OPENAI_API_KEY=...
```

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

`render.yaml` in the repository root is a blueprint for both services. It has
not been run.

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
ATTEST_READ_ONLY=1
```

The API is read-only whenever `NODE_ENV=production`, which the image sets, so
the hosted service answers 403 to every write (ingest, triage, stage moves,
erase) and serves reads only. `ATTEST_READ_ONLY=1` is set here as well to make
the intent visible in the dashboard; `ATTEST_READ_ONLY=0` is ignored in
production, and only unlocks writes locally. `/api/health` reports
`read_only: true`, which is the quickest way to confirm a deployment.

The API reflects the caller's origin (`origin: true` in `@fastify/cors`), so the
Vercel domain needs no allow-list. That is fine for a demo and wrong for
anything real; tighten it to the cockpit's origin before it holds real data.

### 5. Cockpit on Vercel

Import the repository, then:

| Setting | Value |
| --- | --- |
| Root directory | `apps/web` |
| Framework | Vite (already in `apps/web/vercel.json`) |
| Build command | `npm run build` |
| Output directory | `dist` |
| Environment variable | `VITE_API_URL=https://<the api service>.onrender.com/api` |

`VITE_API_URL` is read at build time, so set it before the first deploy.
Client-side routes fall back to `index.html` through the rewrite in
`apps/web/vercel.json`. In development the variable stays unset and the Vite
proxy sends `/api` to `127.0.0.1:8000`.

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
