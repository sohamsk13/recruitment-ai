-- Workflow, verification, notes and interviews. Still citation-first: a flag
-- points at the span that raised it.

create table if not exists candidate_stages (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  stage        text not null check (stage in
               ('applied','screening','shortlisted','interview','offer','hired','archived')),
  moved_by     text not null default 'recruiter',
  created_at   timestamptz not null default now()
);
create index if not exists candidate_stages_idx on candidate_stages (job_id, candidate_id, created_at desc);

create or replace view v_current_stage as
select distinct on (job_id, candidate_id)
       job_id, candidate_id, stage, moved_by, created_at
from candidate_stages
order by job_id, candidate_id, created_at desc;

-- Verification agent output. `kind` is the class of concern, never a verdict
-- about the person; each row points at the text that raised it.
create table if not exists candidate_flags (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  job_id       uuid references jobs(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  kind         text not null check (kind in
               ('declared_only','years_mismatch','overlapping_roles','undated_experience')),
  severity     text not null default 'low' check (severity in ('low','medium','high')),
  summary      text not null,
  document_id  uuid references documents(id) on delete cascade,
  evidence_id  uuid references evidence(id) on delete set null,
  start_offset int,
  end_offset   int,
  created_at   timestamptz not null default now(),
  unique (candidate_id, job_id, kind, start_offset)
);
create index if not exists candidate_flags_idx on candidate_flags (job_id, candidate_id);

create table if not exists candidate_notes (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  job_id       uuid references jobs(id) on delete cascade,
  author       text not null,
  body         text not null,
  created_at   timestamptz not null default now()
);
create index if not exists candidate_notes_idx on candidate_notes (candidate_id, created_at desc);

create table if not exists interviews (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  scheduled_at timestamptz not null,
  duration_min int not null default 45,
  mode         text not null default 'video' check (mode in ('video','phone','onsite')),
  interviewer  text not null,
  status       text not null default 'scheduled' check (status in ('scheduled','completed','cancelled')),
  focus        text[] not null default '{}',
  feedback     jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists interviews_job_idx on interviews (job_id, scheduled_at);
create index if not exists interviews_candidate_idx on interviews (candidate_id, scheduled_at desc);

drop view if exists v_ranked_candidates;
create view v_ranked_candidates as
select s.job_id, s.candidate_id, c.full_name, c.headline, c.location,
       c.years_experience, c.current_company,
       s.score, s.rank, s.blocked, s.must_coverage, s.evidence_count, s.summary,
       s.coverage, s.gaps, s.counterfactuals, s.computed_at,
       d.decision, st.stage,
       (select count(*) from candidate_flags f where f.job_id = s.job_id and f.candidate_id = s.candidate_id)::int as flag_count
from candidate_scores s
join candidates c on c.id = s.candidate_id
left join v_latest_decisions d on d.job_id = s.job_id and d.candidate_id = s.candidate_id
left join v_current_stage st on st.job_id = s.job_id and st.candidate_id = s.candidate_id;
