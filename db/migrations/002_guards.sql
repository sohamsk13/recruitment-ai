-- Storage-level guarantee behind the product's whole claim: a row in
-- `evidence` is only valid if its quote is the literal text of the span it
-- cites. Application code cannot skip this check.

create or replace function attest_span_ok(doc text, quote text, s int)
returns boolean language sql immutable as $$
  select doc is not null and quote is not null and s >= 0
         and substr(doc, s + 1, char_length(quote)) = quote
$$;

create or replace function evidence_guard() returns trigger language plpgsql as $$
declare doc text;
begin
  select d.text into doc from documents d where d.id = new.document_id;
  if doc is null then
    raise exception 'evidence cites missing document %', new.document_id;
  end if;
  if new.end_offset - new.start_offset <> char_length(new.quote) then
    raise exception 'offsets [%,%) do not match quote length %',
      new.start_offset, new.end_offset, char_length(new.quote);
  end if;
  if not attest_span_ok(doc, new.quote, new.start_offset) then
    raise exception 'evidence citation mismatch in document % at offset %',
      new.document_id, new.start_offset
      using hint = 'quote must be the literal document text of the cited span';
  end if;
  return new;
end $$;

drop trigger if exists evidence_guard_ins on evidence;
create trigger evidence_guard_ins
  before insert or update of quote, start_offset, end_offset, document_id
  on evidence for each row execute function evidence_guard();

-- Same idea for competency citations into the JD.
create or replace function competency_guard() returns trigger language plpgsql as $$
declare jd text;
begin
  if new.jd_quote is null then
    return new;   -- manually added competencies may carry no citation
  end if;
  select raw_jd into jd from jobs where id = new.job_id;
  if new.jd_start is null or new.jd_end is null
     or new.jd_end - new.jd_start <> char_length(new.jd_quote) then
    raise exception 'competency % citation offsets do not match its quote', new.slug;
  end if;
  if not attest_span_ok(jd, new.jd_quote, new.jd_start) then
    raise exception 'competency % citation does not match the JD text', new.slug;
  end if;
  return new;
end $$;

drop trigger if exists competency_guard_ins on competencies;
create trigger competency_guard_ins
  before insert or update of jd_quote, jd_start, jd_end
  on competencies for each row execute function competency_guard();

-- Rows here are citations that no longer match their document. Should always
-- be empty; the integrity test asserts it.
create or replace view v_evidence_integrity as
select e.id, e.candidate_id, e.slug, e.start_offset, e.end_offset, e.quote
from evidence e
join documents d on d.id = e.document_id
where substr(d.text, e.start_offset + 1, char_length(e.quote)) is distinct from e.quote;
