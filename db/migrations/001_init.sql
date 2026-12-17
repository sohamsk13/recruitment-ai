-- Attest: agentic recruiting where every claim is cited.
-- Schema for Postgres 16 + pgvector.

create extension if not exists vector;

-- ---------------------------------------------------------------- tenancy
create table if not exists organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists recruiters (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  name       text not null,
  email      text not null unique,
  role       text not null default 'recruiter'
             check (role in ('recruiter','hiring_manager','admin')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- jobs
create table if not exists jobs (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references organizations(id) on delete cascade,
  created_by     uuid references recruiters(id) on delete set null,
  title          text not null,
  company        text not null,
  location       text,
  work_mode      text check (work_mode in ('onsite','hybrid','remote')),
  seniority      text,
  min_years      numeric(4,1),
  max_years      numeric(4,1),
  salary_min_lpa numeric(5,1),
  salary_max_lpa numeric(5,1),
  raw_jd         text not null,
  status         text not null default 'open' check (status in ('draft','open','closed')),
  analyzed_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- The competency graph: recruiter-editable weights, each with a citation
-- back into the JD text it was derived from.
create table if not exists competencies (
  id          uuid primary key default gen_random_uuid(),
  job_id      uuid not null references jobs(id) on delete cascade,
  name        text not null,
  slug        text not null,
  category    text not null default 'other'
              check (category in ('language','framework','data','cloud','systems','ai','practice','other')),
  requirement text not null default 'must' check (requirement in ('must','nice')),
  weight      numeric(5,2) not null check (weight between 0.1 and 10),
  rationale   text,
  jd_quote    text,
  jd_start    int,
  jd_end      int,
  created_at  timestamptz not null default now(),
  unique (job_id, slug)
);
create index if not exists competencies_job_idx on competencies (job_id);

-- ---------------------------------------------------------------- candidates
create table if not exists candidates (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references organizations(id) on delete cascade,
  full_name         text not null,
  email             text not null unique,
  phone             text,
  location          text,
  headline          text,
  years_experience  numeric(4,1),
  current_company   text,
  current_title     text,
  expected_ctc_lpa  numeric(5,1),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists documents (
  id           uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id) on delete cascade,
  kind         text not null default 'resume' check (kind in ('resume','portfolio','github','note')),
  filename     text,
  mime_type    text,
  text         text not null,
  sha256       text,
  fts          tsvector generated always as (to_tsvector('english', text)) stored,
  created_at   timestamptz not null default now()
);
create index if not exists documents_candidate_idx on documents (candidate_id);
create index if not exists documents_fts_idx on documents using gin (fts);

-- Chunked, embedded resume text for hybrid (vector + keyword) retrieval.
create table if not exists document_chunks (
  id           bigserial primary key,
  document_id  uuid not null references documents(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  chunk_index  int not null,
  section      text,
  content      text not null,
  start_offset int not null,
  end_offset   int not null,
  embedding    vector(384),
  created_at   timestamptz not null default now()
);
create index if not exists document_chunks_candidate_idx on document_chunks (candidate_id);
-- HNSW where the extension supports it (>= 0.5), ivfflat on older builds.
do $$
begin
  begin
    execute 'create index if not exists document_chunks_embedding_hnsw
             on document_chunks using hnsw (embedding vector_cosine_ops)';
  exception when others then
    execute 'create index if not exists document_chunks_embedding_ivfflat
             on document_chunks using ivfflat (embedding vector_cosine_ops) with (lists = 100)';
  end;
end $$;

-- ---------------------------------------------------------------- evidence
-- One row per claim. `quote` must be the literal text at [start_offset,
-- end_offset) of the cited document; a trigger enforces it (002_guards.sql).
create table if not exists evidence (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  candidate_id  uuid not null references candidates(id) on delete cascade,
  document_id   uuid not null references documents(id) on delete cascade,
  slug          text not null,
  quote         text not null check (length(quote) > 0),
  start_offset  int not null check (start_offset >= 0),
  end_offset    int not null check (end_offset > 0),
  section       text,
  strength      text not null default 'mention'
                check (strength in ('production','project','academic','mention')),
  confidence    numeric(3,2) not null default 0.50 check (confidence between 0 and 1),
  extractor     text not null default 'deterministic',
  created_at    timestamptz not null default now()
);
-- Evidence is a property of the candidate, not of any one requisition:
-- that is what makes re-ranking a rejected pool against a new JD cheap.
create unique index if not exists evidence_span_uniq on evidence (document_id, slug, start_offset);
create index if not exists evidence_candidate_idx on evidence (candidate_id);
create index if not exists evidence_slug_idx on evidence (slug);

-- ---------------------------------------------------------------- agent runs
create table if not exists agent_runs (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references organizations(id) on delete cascade,
  job_id           uuid references jobs(id) on delete cascade,
  kind             text not null default 'screen' check (kind in ('screen','analyze_jd','ingest')),
  status           text not null default 'queued'
                   check (status in ('queued','running','succeeded','failed','paused')),
  engine           text not null default 'deterministic',
  checkpoint       jsonb not null default '{}'::jsonb,   -- durable graph state
  steps            jsonb not null default '[]'::jsonb,   -- append-only node log
  node             text,
  candidates_total int not null default 0,
  candidates_done  int not null default 0,
  tokens           int not null default 0,
  cost_usd         numeric(8,4) not null default 0,
  error            text,
  started_at       timestamptz,
  finished_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists agent_runs_job_idx on agent_runs (job_id, created_at desc);

create table if not exists candidate_scores (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references organizations(id) on delete cascade,
  job_id          uuid not null references jobs(id) on delete cascade,
  candidate_id    uuid not null references candidates(id) on delete cascade,
  run_id          uuid references agent_runs(id) on delete set null,
  score           numeric(5,2) not null check (score between 0 and 100),
  rank            int,
  coverage        jsonb not null default '[]'::jsonb,
  gaps            jsonb not null default '[]'::jsonb,
  counterfactuals jsonb not null default '[]'::jsonb,
  summary         text,
  evidence_count  int not null default 0,
  blocked         boolean not null default false,
  engine          text not null default 'deterministic',
  computed_at     timestamptz not null default now(),
  unique (job_id, candidate_id)
);
create index if not exists candidate_scores_rank_idx on candidate_scores (job_id, score desc);

create table if not exists triage_decisions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  recruiter_id uuid references recruiters(id) on delete set null,
  decision     text not null check (decision in ('shortlist','hold','reject')),
  reason_code  text,
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists triage_decisions_job_idx on triage_decisions (job_id, created_at desc);

create table if not exists audit_log (
  id          bigserial primary key,
  org_id      uuid not null references organizations(id) on delete cascade,
  actor       text not null,
  action      text not null,
  entity_type text not null,
  entity_id   uuid,
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_log_created_idx on audit_log (created_at desc);

-- ---------------------------------------------------------------- views
create or replace view v_latest_decisions as
select distinct on (job_id, candidate_id)
       job_id, candidate_id, decision, reason_code, note, recruiter_id, created_at
from triage_decisions
order by job_id, candidate_id, created_at desc;

-- Dropped rather than replaced: later migrations widen this view, and a
-- `create or replace` cannot drop columns, so re-running the migrations in
-- order has to start from a clean definition here.
drop view if exists v_ranked_candidates;
create view v_ranked_candidates as
select s.job_id, s.candidate_id, c.full_name, c.headline, c.location,
       c.years_experience, c.current_company,
       s.score, s.rank, s.blocked, s.evidence_count, s.summary,
       s.coverage, s.gaps, s.counterfactuals, s.computed_at,
       d.decision
from candidate_scores s
join candidates c on c.id = s.candidate_id
left join v_latest_decisions d
       on d.job_id = s.job_id and d.candidate_id = s.candidate_id;
