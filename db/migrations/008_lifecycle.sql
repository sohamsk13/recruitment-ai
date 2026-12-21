-- Retention belongs to the organisation, not to the instance.
--
-- The 24-hour sweep was an instance-wide setting, which meant a customer's
-- uploads would have been deleted on the demo's schedule the moment a second
-- organisation existed. Each organisation now carries its own window: the demo
-- keeps one day because its pool is synthetic and public, and an organisation
-- with no window keeps its data until someone deletes it.
update organizations set retention_days = 1 where slug = 'northwind' and retention_days is null;

-- Re-runnable: migrations run again on every deploy and on an empty database.
alter table organizations drop constraint if exists organizations_retention_days_check;
alter table organizations
  add constraint organizations_retention_days_check
  check (retention_days is null or retention_days between 1 and 3650);
