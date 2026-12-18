-- Who uploaded a candidate's documents.
--
-- Reads on a shared instance are open: anyone holding the link can open a
-- candidate and read the document text and every quoted claim. That makes a CV
-- uploaded by mistake urgent to remove, and the person who can remove it fastest
-- is the account that put it there, without waiting for the operator. Seeded
-- candidates keep a null uploader, which no ordinary account can claim.
alter table candidates
  add column if not exists uploaded_by_user_id uuid references users(id) on delete set null;
alter table candidates add column if not exists uploaded_by_email text;

create index if not exists candidates_uploaded_by_idx on candidates (uploaded_by_user_id);
