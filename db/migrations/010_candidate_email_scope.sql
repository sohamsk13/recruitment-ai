-- A candidate belongs to an organisation, and so does their email address.
--
-- candidates.email was unique across the whole database. That meant a second
-- organisation could not hold the same person: the ingest's upsert matched the
-- first organisation's row, answered with its id, and left the caller's pool
-- empty, so their screening run scored nobody and nothing reported an error.
-- Two customers holding the same candidate is ordinary in recruiting, so the
-- address is unique inside an organisation instead.
--
-- Existing rows are all in one organisation, so nothing can conflict today, and
-- both statements are safe to run again.

alter table candidates drop constraint if exists candidates_email_key;

-- Case-insensitive, because an address is the same address whatever its case,
-- and scoped to the organisation, because two tenants may hold the same person.
create unique index if not exists candidates_org_email_key
  on candidates (org_id, lower(email));
