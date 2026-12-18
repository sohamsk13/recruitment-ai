-- Accounts. One row per person who may write; reads stay open so the demo link
-- keeps working for anyone who only wants to look.
create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  email         text not null,
  name          text not null,
  role          text not null default 'recruiter',
  password_hash text not null,
  disabled_at   timestamptz,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists users_email_key on users (lower(email));

-- Sign-in attempts, so a password cannot be ground down from one address.
create table if not exists login_attempts (
  id         bigserial primary key,
  email      text not null,
  ip         text,
  ok         boolean not null,
  created_at timestamptz not null default now()
);

create index if not exists login_attempts_email_idx on login_attempts (lower(email), created_at desc);

-- The audit trail names a human now, so keep the user id when there is one.
alter table audit_log add column if not exists actor_user_id uuid references users(id);
