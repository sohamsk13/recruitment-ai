-- An accuracy and fairness report is a claim about the ranker, so it has to be
-- reproducible and it has to be able to say "not enough data".
--
-- A labelled set is the customer's own ground truth: candidates whose real
-- outcome is known (hired, shortlisted, rejected), optionally with a group
-- label they choose to supply. The group label lives only here. It is never a
-- column on the candidate, never read by the scorer and never shown on a
-- candidate page, because an attribute collected to audit a ranking must not
-- become an input to it.
--
-- A run stores the exact inputs it was computed from, so its id reproduces the
-- result after the pool, the scores or the labels have moved on.

create table if not exists evaluation_sets (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  job_id      uuid not null references jobs(id) on delete cascade,
  name        text not null,
  k           int not null default 10 check (k between 1 and 100),
  -- Where the labels came from, in the customer's words. A shortlist that was
  -- drawn from the ranking itself is not ground truth, and this is where that
  -- gets written down.
  provenance  text not null default '',
  created_at  timestamptz not null default now(),
  unique (job_id, name)
);
create index if not exists evaluation_sets_org_idx on evaluation_sets (org_id, created_at desc);

create table if not exists evaluation_labels (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  set_id       uuid not null references evaluation_sets(id) on delete cascade,
  candidate_id uuid not null references candidates(id) on delete cascade,
  outcome      text not null check (outcome in ('hired', 'shortlisted', 'rejected')),
  group_label  text check (group_label is null or length(group_label) between 1 and 40),
  created_at   timestamptz not null default now(),
  unique (set_id, candidate_id)
);
create index if not exists evaluation_labels_set_idx on evaluation_labels (set_id);
create index if not exists evaluation_labels_candidate_idx on evaluation_labels (candidate_id);

create table if not exists evaluation_runs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  set_id      uuid not null references evaluation_sets(id) on delete cascade,
  job_id      uuid not null references jobs(id) on delete cascade,
  k           int not null,
  engine      text not null default 'deterministic',
  -- The snapshot, not a pointer to current state: this is what makes the run id
  -- reproduce the exact result rather than approximately the same one.
  inputs      jsonb not null,
  input_hash  text not null,
  result      jsonb not null,
  result_hash text not null,
  sample_size int not null default 0,
  verdict     text not null check (verdict in ('insufficient', 'partial', 'supported')),
  created_at  timestamptz not null default now()
);
create index if not exists evaluation_runs_set_idx on evaluation_runs (set_id, created_at desc);
create index if not exists evaluation_runs_org_idx on evaluation_runs (org_id, created_at desc);
