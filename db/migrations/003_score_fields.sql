-- Must-have coverage travels with the score so the API and the cockpit can
-- show why a candidate is flagged for review without recomputing anything.
alter table candidate_scores
  add column if not exists must_coverage numeric(4,3) not null default 0
  check (must_coverage between 0 and 1);

drop view if exists v_ranked_candidates;
create view v_ranked_candidates as
select s.job_id, s.candidate_id, c.full_name, c.headline, c.location,
       c.years_experience, c.current_company,
       s.score, s.rank, s.blocked, s.must_coverage, s.evidence_count, s.summary,
       s.coverage, s.gaps, s.counterfactuals, s.computed_at,
       d.decision
from candidate_scores s
join candidates c on c.id = s.candidate_id
left join v_latest_decisions d
       on d.job_id = s.job_id and d.candidate_id = s.candidate_id;
