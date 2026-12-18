# Recruitment AI

Live demo: https://recruitment-ai-web-5umy.onrender.com
Reading needs no account; writing needs one (sign in at /login). Free instances sleep after 15 minutes idle, so the first load can take about a minute.

**Agentic recruiting where every claim is cited.** (The code, the images and the
internal names still say Attest; that was the working name.)

Most screening tools give a recruiter a number and a paragraph. Neither can be
defended to a hiring manager, and neither survives a candidate asking "why?".
Attest works the other way round: a job description becomes an editable
competency graph, every candidate claim is stored as an exact quote plus the
character span it came from, and the score is nothing but weighted coverage of
those quotes. A citation that does not match its source is rejected by the
database, not just by convention.

![The dashboard](docs/screenshots/ui/01-dashboard.png)

![The candidate workspace](docs/screenshots/ui/07-candidate.png)

Every number on that screen opens its source span. The same view for a candidate with
gaps says which must-have is missing and why:

![Gap analysis for a weaker candidate](docs/screenshots/ui/07b-candidate-gaps.png)

![The shortlist cockpit](docs/screenshots/ui/04-triage.png)

The screen inventory came from product screenshots shared as inspiration
(HireAI's semantic match view, Juicebox/PeopleGPT, CQAR's compare overlay,
Recruitee's pipeline, a hiring analytics dashboard). Those images are other
products' work, so they are not in this repository; what they produced is: a
three-column candidate view with a donut score, score breakdown, skills overlap
and a recommendation bar; a compare view with a top-pick callout and
per-candidate coloured bars; a workflow canvas with a node card per agent step.

The visual language was then rebuilt against one reference, "Ai Analytics
Dashboard" by Yana Ivchak on Dribbble:
deep navy surfaces (`#162232` canvas, `#1B2434` cards, `#263049` hairlines), a
28px page title under a 10.5px uppercase breadcrumb, 16px card radii with a
hairline border and a soft inset highlight, a floating inset sidebar, metric
tiles pairing a 30px number with a tinted icon tile, and one accent
(iris `#7C8BFF`) for the product's own voice. Colour is kept for state: mint
`#82E4A9` marks a cited claim, amber a thin one, rose a gap or a failed guard.
`docs/design-reference.md` records the sampled palette, the type scale and the
places where the reference and this product disagreed. Every screen is
screenshotted in `docs/screenshots/ui`; the earlier light-theme sets are in
`docs/screenshots/archive`.

## The loop

1. **Paste a JD.** It is analysed into competencies with must/nice verdicts,
   weights and, for each one, the JD sentence it came from. The recruiter edits
   weights before anything is scored. Unrealistic requirements are flagged
   (a wish list of ten must-haves, a "junior" role asking for eight years).
2. **Ingest resumes.** Text or upload. Section-aware parsing pulls out profile,
   experience, projects, education and a claim per skill mention.
3. **Screen.** An agent graph extracts claims, scores the pool against the
   graph, and publishes a shortlist with per-candidate gap analysis.
4. **Triage.** A keyboard-driven cockpit: ranked list on the left, evidence on
   the right, one click from a claim to the highlighted line in the resume.
   Shortlist / hold / reject, each with a reason code, each written to the audit
   trail.

![The requisition workspace and workflow canvas](docs/screenshots/ui/03-workspace.png)

![The pipeline board](docs/screenshots/ui/05-pipeline.png)

![Candidate comparison](docs/screenshots/ui/08-compare.png)

![Analytics](docs/screenshots/ui/13-analytics.png)

## The citation guarantee

`evidence` rows store a `quote` and a `[start_offset, end_offset)` span into the
document. A Postgres trigger checks, on insert and on update, that the quote is
exactly the text at that span:

```sql
create or replace function evidence_guard() returns trigger language plpgsql as $$
declare doc text;
begin
  select d.text into doc from documents d where d.id = new.document_id;
  if not attest_span_ok(doc, new.quote, new.start_offset) then
    raise exception 'evidence citation mismatch in document % at offset %',
      new.document_id, new.start_offset;
  end if;
  return new;
end $$;
```

`v_evidence_integrity` lists any row that no longer matches its document; the
seed prints that count (currently **525 claims, 0 mismatched**) and a test
asserts it stays empty. Fabricating a claim fails the insert.

## How the score is computed

For each competency, coverage is the best cited claim scaled by how strong the
claim is:

| claim lives in | weight |
| --- | --- |
| experience section | 1.00 |
| projects section | 0.80 |
| education / certifications | 0.65 |
| skills list only | 0.40 |

Coverage is multiplied by confidence (cue words like *led*, *designed*,
*shipped* raise it; *familiar with*, *coursework*, *contributed to a project*
lower it), and a small bonus rewards several independent claims.

```
score = 100 × Σ(weightᵢ × coverageᵢ) / Σ weightᵢ
```

Three things sit on top of that formula:

- **Transferable credit, labelled.** If Kafka is unevidenced but RabbitMQ is not,
  the candidate gets partial credit for Kafka marked `transferable` and shown as
  "only adjacent evidence" in the UI. It is never presented as Kafka experience.
- **A review flag, not a silent reject.** If fewer than half the must-haves are
  evidenced, the candidate is flagged `blocked` and shown for human review. The
  score is not capped and nobody is auto-rejected on a model output.
- **Counterfactuals.** For each must-have gap: "would score 86.4 if Event-driven
  architecture were evidenced". This is the line that makes a ranking arguable
  instead of mysterious.

## Architecture

```
React cockpit (Vite + TS + Tailwind)
        │  /api  (REST + server-sent events)
        ▼
Node API (Fastify + TypeScript)          recruiter API, read models,
        │                                 decisions, audit, SSE run stream
        │  internal HTTP
        ▼
FastAPI service (Python)                  JD analysis, claim extraction,
        │                                 scoring, embeddings, agent graph
        ▼
Postgres 16 + pgvector                    documents, evidence, chunks,
                                          scores, runs, decisions, audit
```

Why two backends: the intelligence is Python (embeddings, extraction, scoring,
the graph runner) and the recruiter-facing API is Node, which is where the SSE
stream, the read models and the write path for decisions live. Node never
reimplements scoring; FastAPI never serves the UI.

**Embeddings** come from a local sentence transformer (`bge-small-en-v1.5`,
384 dimensions) so search works with no API key. Retrieval is hybrid: cosine
similarity from pgvector blended 75/25 with Postgres full-text rank.

**The agent graph** (`services/agents/app/orchestrator.py`) is a small durable
state machine, not a framework: nodes `plan → load_candidates → extract → score
→ explain → finalize`, a checkpoint written after every node, an append-only
step log with timings and attempt counts, retries with backoff, and a resume
path that continues from the last completed node. `ATTEST_PAUSE_AFTER=extract`
stops a run cleanly so the resume path can be demonstrated (and tested) for
real.

## Optional LLM layer

No model key is required. When one is configured (`ATTEST_LLM=openai`), the
model may propose extra competencies from the JD and write short rationales over
the evidence bundle. Both outputs pass a gate: a proposed competency is dropped
unless its quote exists verbatim in the JD, and the rationale prompt is given
only cited evidence. `tests/test_llm_gate.py` proves the gate drops uncited
output. The platform's claims do not depend on a model being right.

## Running it

Needs Node 22, Python 3.10+ and Postgres 16 with pgvector. The local path below
was exercised end to end from a fresh clone against an empty database:
migrations, seed, all three services, 43 tests, the evaluation script.

### Local, no docker

```bash
git clone <this repo> attest && cd attest
cp .env.example .env          # set DATABASE_URL to your Postgres
createdb attest               # or point DATABASE_URL at an existing database
psql "$DATABASE_URL" -c 'create extension if not exists vector'

python3 -m venv .venv && . .venv/bin/activate
make install                  # python requirements + both npm installs
make migrate                  # applies db/migrations in order, safe to re-run
make seed-local               # 24 candidates, 2 requisitions, prints the integrity check
make dev                      # agents :8001, api :8000, web :5173
```

Then open <http://localhost:5173>. The first seed loads the embedding model
(about 130 MB) once; after that it takes about twelve seconds. `make seed-check`
asserts the demo data still matches its expected counts.

`.env` is the only place configuration lives; `make` and `scripts/dev.sh` both
read it.

### With docker

```bash
cp .env.example .env          # DATABASE_URL already points at the db service
docker compose up --build -d
docker compose run --rm agents python -m seed.seed --reset
open http://localhost:5173
```

Migrations run from `db/migrations` when the volume is first created. This path
is pinned by the three Dockerfiles but was **not executed** in the environment
this was built in, which has no docker daemon. The local path above is the one
that is verified.

## Deploying it

`docs/deploy.md` has the exact steps: the cockpit on Vercel, both services on
Render free instances, Postgres with pgvector on Neon or Supabase. Free tier
throughout, including what each free tier actually costs in cold starts, memory
and storage.

### Who can write

Reading is open: anyone with the link can browse the pool, the requisitions and
the evidence, which is what makes the demo worth sharing. Writing needs an
account. `POST /api/auth/login` sets an HttpOnly session cookie (scrypt password
hashes, HMAC-signed sessions, eight failed attempts from one address locks that
address for fifteen minutes), and every write answers 401 without it. The
intelligence service has no accounts of its own, so it accepts writes only from
the API, carrying a shared `ATTEST_SERVICE_TOKEN`; its public hostname is not a
way around the API's sign-in.

`ATTEST_READ_ONLY=1` still exists for a pure demo instance: it closes every write
on both services whoever asks. Both `/api/health` and `/health` report
`read_only` and `auth_required`, which is the quickest way to check a deployment.

### What an upload exposes

Reading is open, so a document uploaded to a shared instance is readable by
anyone holding the link the moment it lands. That boundary is stated in the
product rather than only here: on the sign-in screen, on the resume upload
panel, and in the candidates empty state.

An account can always take back what it uploaded. Ingest records the uploading
account on the candidate, and `DELETE /api/candidates/:id` removes the
candidate with its documents, chunks, claims, scores and flags. That endpoint
answers 403 to any ordinary account that did not upload the candidate, and an
admin may erase anything. The seeded pool has no uploader, so it stays with the
operator rather than with whoever signs in first.

Uploads are temporary. The API erases every candidate an account uploaded once it
is older than `ATTEST_UPLOAD_RETENTION_HOURS` (24 by default), writing one audit
row per removal (`candidate.retention_erase`, naming the candidate and the
uploading account) so a deletion is a record rather than a gap. The sweep runs at
startup and then every `ATTEST_RETENTION_SWEEP_MINUTES` (15 by default), which
also catches up on whatever expired while a free instance was asleep. The
cockpit reads the window from `/api/auth/session` and states it in the notices,
so the promise on the page and the deletion in the service cannot drift apart.

The ingest path is plain text only. A `.pdf`, `.docx` or `.png` filename, a
non-`text/*` mime type, or a payload containing NUL bytes is refused with 415 at
the API, and with 422 at the intelligence service, which has no parser for those
formats and would otherwise store mojibake and cite nonsense from it.

With the 24-hour bound in place, the shared demo credential is deliberate rather
than an oversight: the erase rule is "the account that uploaded it", and on this
instance that account is the one everyone signs in with, so anyone holding the
password can erase an upload, while only an admin can erase the seeded pool.
That is a demo boundary, not a per-person one. The retention window is what keeps
a mistake from being permanent; the notice is what keeps it from happening.

Point any instance at synthetic candidates only: the demo pool is fabricated, and
nothing here is sized for a real recruitment pipeline.

## Tests and evaluation

```bash
make test       # 56 pytest tests + 23 API tests, against a real Postgres
make eval       # precision@5 against hand-labelled shortlists
make e2e        # the three demo flows in a browser
```

The API tests call the agents service over HTTP on `:8001`, so run them with
the stack up (`make dev` in another terminal).

```
requisition                                         p@5  rank  top five
Senior Backend Engineer - Payments Platform        0.80    24  Priya Nair, Lakshmi Narayanan, Divya Raghavan, Aishwarya Patil, Aditya Rane
AI Engineer - Applied GenAI                        1.00    24  Siddharth Menon, Ananya Rao, Pooja Shetty, Ritika Bose, Rohan Kulkarni
```

The 24-candidate pool is synthetic and generated by `seed/candidates.py`; the
golden labels are hand-written, not derived from the scores, so the number can
actually go down when the ranking gets worse.

## What is not built, and why

| Deferred | Why |
| --- | --- |
| AI interviewer and coding assessment | Excluded by the brief. Building the rest of the loop properly was worth more than a half-working interview simulator. |
| Offers, calendar-synced scheduling | The board, notes, interview feedback and interview memory are built; offer letters and calendar sync are not. |
| Model-driven copilot chat | The copilot's tools are built and the routing is deterministic; handing the same tools to a model needs a key. |
| Kafka, Neo4j, Redis, S3, Keycloak | A modular monolith is the right shape at this size; adding brokers before there is a consumer would be decoration. |
| RBAC beyond two roles | There is a login: scrypt passwords, signed session cookies, a lockout after repeated failures, and admin and recruiter roles. Per-requisition permissions and SSO are not built, and the audit trail still names the seeded recruiter rather than the signed-in account. |

## Repository map

```
db/migrations/        schema, citation guards, views
services/agents/      FastAPI: jd.py, extract.py, rank.py, embed.py, verify.py,
                      copilot.py, orchestrator.py, pipeline.py, llm.py + 43 tests
apps/api/             Fastify: recruiter API, SSE run stream, audit writes
apps/web/             React cockpit: requisitions, workspace, triage, search, audit
seed/                 24 synthetic candidates, two requisitions, golden labels
scripts/              eval.py, dev.sh
docs/features.md      the full feature list this was scoped from
```

## Licence

MIT, see `LICENSE`.
