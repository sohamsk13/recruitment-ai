-- A customer's applicant tracking system, connected.
--
-- The refresh token is a standing key to someone else's recruiting database, so
-- it is stored encrypted with a key that lives only in the API's environment
-- (ATTEST_SECRET_KEY) and is never returned by any route. What a route may see
-- is the provider, the label, the status and the last error.
--
-- Every write to the provider is recorded with an idempotency key before it is
-- attempted, so a retry after a timeout replays the recorded outcome instead of
-- pushing the same person into the customer's ATS a second time.

create table if not exists ats_connections (
  id                     uuid primary key default gen_random_uuid(),
  org_id                 uuid not null references organizations(id) on delete cascade,
  provider               text not null check (provider in ('zoho_recruit')),
  label                  text not null default '',
  credentials_ciphertext text not null,
  credentials_iv         text not null,
  credentials_tag        text not null,
  -- Which data centre the tokens belong to: a token minted in one is not valid
  -- in another, and Zoho's hosts differ per centre.
  data_centre            text not null default 'com',
  account_domain         text,
  status                 text not null default 'connected'
                         check (status in ('connected', 'error', 'revoked')),
  last_error             text,
  connected_by           uuid references users(id) on delete set null,
  last_checked_at        timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (org_id, provider)
);
create index if not exists ats_connections_org_idx on ats_connections (org_id);

-- One local requisition maps to one remote opening, and the mapping is what
-- makes a push idempotent across days as well as across retries.
create table if not exists ats_links (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references organizations(id) on delete cascade,
  connection_id    uuid not null references ats_connections(id) on delete cascade,
  job_id           uuid not null references jobs(id) on delete cascade,
  provider_job_id  text not null,
  provider_title   text,
  synced_at        timestamptz not null default now(),
  unique (connection_id, job_id),
  unique (connection_id, provider_job_id)
);

create table if not exists ats_pushes (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references organizations(id) on delete cascade,
  connection_id   uuid not null references ats_connections(id) on delete cascade,
  kind            text not null check (kind in ('shortlist', 'decision')),
  idempotency_key text not null,
  -- The hash of what was asked for. The same key with a different request is a
  -- mistake by the caller, not a retry, and is refused rather than replayed.
  fingerprint     text not null,
  status          text not null default 'pending'
                  check (status in ('pending', 'succeeded', 'failed')),
  attempts        int not null default 0,
  response        jsonb,
  error           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (connection_id, idempotency_key)
);
create index if not exists ats_pushes_connection_idx on ats_pushes (connection_id, created_at desc);
