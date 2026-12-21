-- Organisations as tenants, accounts with roles, and password resets.
--
-- Every candidate, requisition, decision and audit row already carries an
-- org_id. What was missing was a reason for it to ever be anything other than
-- the seeded demo organisation: there was one tenant and one way in. This adds
-- the tenancy the rest of the product hangs off, marks the seeded organisation
-- as the public demo, and gives accounts the three roles a hiring team actually
-- has.

alter table organizations add column if not exists is_demo boolean not null default false;
alter table organizations add column if not exists retention_days integer;
update organizations set is_demo = true where slug = 'northwind';

-- Roles are a closed set now. Existing rows are 'admin' or 'recruiter'.
update users set role = 'recruiter' where role not in ('admin', 'recruiter', 'hiring_manager');
alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check
  check (role in ('admin', 'recruiter', 'hiring_manager'));

create index if not exists users_org_idx on users (org_id);

-- A reset is a single-use token, stored hashed: a copy of this table is not a
-- set of working reset links.
create table if not exists password_resets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists password_resets_token_key on password_resets (token_hash);
create index if not exists password_resets_user_idx on password_resets (user_id, created_at desc);
