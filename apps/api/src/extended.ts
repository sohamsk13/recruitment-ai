/** Workflow, collaboration, analytics and copilot routes. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { agents } from "./agents.js";
import { audit, row, rows } from "./db.js";
import { missingOrg, type OrgContext } from "./request-org.js";
import { requireRole } from "./roles.js";
import { actorFor, mayErase, recordUploader, type UploadedCandidate } from "./ownership.js";
import { assertPlainText } from "./uploads.js";

const STAGES = ["applied", "screening", "shortlisted", "interview", "offer", "hired", "archived"] as const;
const DEFAULT_ORG = process.env.ATTEST_ORG_SLUG ?? "northwind";
const DEMO_ACTOR = process.env.ATTEST_RECRUITER_EMAIL ?? "asha.rao@northwind.example";

function org(request: { org: OrgContext | null }): { id: string; slug: string } {
  if (!request.org) throw missingOrg();
  return { id: request.org.id, slug: request.org.slug };
}

export async function registerExtended(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------- dashboard
  app.get("/api/dashboard", async (request) => {
    const organisation = org(request);
    // row() can return null; the dashboard always answers with a body, so an
    // empty object is the fallback rather than a 500.
    const summary: Record<string, number> =
      (await row<Record<string, number>>(
      `select
         (select count(*) from jobs where org_id = $1 and status = 'open')::int as open_jobs,
         (select count(*) from candidates where org_id = $1)::int as candidates,
         (select count(*) from evidence where org_id = $1)::int as claims,
         (select count(*) from candidate_flags where org_id = $1)::int as flags,
         (select count(*) from v_latest_decisions d join jobs j on j.id = d.job_id
            where j.org_id = $1 and d.decision = 'shortlist')::int as shortlisted,
         (select count(*) from interviews where org_id = $1 and status = 'scheduled')::int as interviews,
         (select count(*) from agent_runs where org_id = $1)::int as runs,
         (select count(*) from v_evidence_integrity)::int as mismatched`,
        [organisation.id],
      )) ?? {};
    const funnel = await rows<{ stage: string; n: number }>(
      `select case
                 when st.stage in ('shortlisted','interview','offer','hired','archived') then st.stage
                 when d.decision = 'shortlist' then 'shortlisted'
                 when d.decision = 'reject' then 'archived'
                 when st.stage = 'applied' then 'applied'
                 else 'screening' end as stage,
              count(*)::int as n
       from candidate_scores s
       left join v_current_stage st on st.candidate_id = s.candidate_id and st.job_id = s.job_id
       left join v_latest_decisions d on d.candidate_id = s.candidate_id and d.job_id = s.job_id
       join jobs j on j.id = s.job_id
       where j.org_id = $1 group by 1`,
      [organisation.id],
    );
    summary.shortlisted = funnel.find((row) => row.stage === "shortlisted")?.n ?? 0;
    const skills = await rows(
      `select slug, count(distinct candidate_id)::int as candidates,
              count(*) filter (where strength = 'production')::int as production
       from evidence where org_id = $1 group by slug
       order by production desc, candidates desc limit 8`,
      [organisation.id],
    );
    const activity = await rows(
      `select action, actor, entity_type, entity_id, created_at from audit_log
       where org_id = $1 order by created_at desc limit 8`,
      [organisation.id],
    );
    const flagKinds = await rows(
      `select kind, count(*)::int as n from candidate_flags where org_id = $1 group by 1 order by n desc`,
      [organisation.id],
    );
    return { summary, funnel, skills, activity, flags: flagKinds };
  });

  // ------------------------------------------------------------- directory
  app.get("/api/candidates", async (request) => {
    const organisation = org(request);
    const { job_id: jobId } = request.query as { job_id?: string };
    if (jobId) {
      return rows(
        `select r.candidate_id as id, r.full_name, r.headline, r.location, r.years_experience,
                r.score, r.rank, r.decision, r.stage, r.flag_count, r.evidence_count,
                r.must_coverage,
                (select count(*) from candidate_notes n where n.candidate_id = r.candidate_id)::int as notes,
                (select count(*) from interviews i where i.candidate_id = r.candidate_id)::int as interviews,
                coalesce(
                  (select max(st.created_at) from candidate_stages st
                    where st.candidate_id = r.candidate_id and st.job_id = r.job_id
                      and st.stage = r.stage),
                  (select max(d.created_at) from v_latest_decisions d
                    where d.candidate_id = r.candidate_id and d.job_id = r.job_id),
                  r.computed_at) as stage_since
         from v_ranked_candidates r where r.job_id = $1 order by r.rank nulls last`,
        [jobId],
      );
    }
    return rows(
      `select c.id, c.full_name, c.headline, c.location, c.years_experience,
              null::numeric as score, null::int as rank, null::text as decision,
              null::text as stage, 0 as flag_count, 0 as evidence_count,
              null::numeric as must_coverage,
              (select count(*) from candidate_notes n where n.candidate_id = c.id)::int as notes,
              (select count(*) from interviews i where i.candidate_id = c.id)::int as interviews,
              c.created_at as stage_since
       from candidates c where c.org_id = $1 order by c.full_name`,
      [organisation.id],
    );
  });

  // ------------------------------------------------------------- graph
  app.get("/api/graph", async (request) => {
    const { job_id: jobId } = request.query as { job_id?: string };
    if (!jobId) throw new Error("job_id is required");
    const competencies = await rows<{ id: string; name: string; requirement: string; weight: string }>(
      `select id, name, requirement, weight from competencies where job_id = $1 order by weight desc`,
      [jobId],
    );
    const candidates = await rows<{
      id: string;
      full_name: string;
      score: string | null;
      years_experience: string | null;
      headline: string | null;
    }>(
      `select candidate_id as id, full_name, score, years_experience, headline
       from v_ranked_candidates where job_id = $1 order by score desc nulls last`,
      [jobId],
    );
    const edges = await rows<{ candidate_id: string; competency_id: string; n: number }>(
      `select e.candidate_id, c.id as competency_id, count(*)::int as n
       from evidence e join competencies c on c.slug = e.slug
       where c.job_id = $1 group by 1, 2`,
      [jobId],
    );
    return { competencies, candidates, edges };
  });

  // ------------------------------------------------------------- pipeline
  app.get("/api/jobs/:id/pipeline", async (request) => {
    const { id } = request.params as { id: string };
    const board = await rows(
      `select candidate_id, full_name, headline, location, years_experience, score, rank,
              blocked, must_coverage, evidence_count, summary, gaps, decision,
              (select count(*) from candidate_flags f where f.job_id = $1
                 and f.candidate_id = v_ranked_candidates.candidate_id
                 and f.severity <> 'low')::int as flag_count,
              (select count(*) from candidate_notes n
                 where n.candidate_id = v_ranked_candidates.candidate_id)::int as note_count,
              coalesce(
                (select max(st.created_at) from candidate_stages st
                  where st.candidate_id = v_ranked_candidates.candidate_id
                    and st.job_id = $1 and st.stage = v_ranked_candidates.stage),
                (select max(d.created_at) from v_latest_decisions d
                  where d.candidate_id = v_ranked_candidates.candidate_id and d.job_id = $1),
                v_ranked_candidates.computed_at) as stage_since,
              case
                when stage in ('shortlisted','interview','offer','hired','archived') then stage
                when decision = 'shortlist' then 'shortlisted'
                when decision = 'reject' then 'archived'
                else 'screening' end as stage
       from v_ranked_candidates where job_id = $1 order by rank nulls last`,
      [id],
    );
    return { stages: STAGES, board };
  });

  app.post("/api/jobs/:id/stage", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = z
      .object({ candidate_id: z.string().uuid(), stage: z.enum(STAGES) })
      .parse(request.body);
    const organisation = org(request);
    await rows(
      `insert into candidate_stages (org_id, job_id, candidate_id, stage, moved_by)
       values ($1, $2, $3, $4, $5)`,
      [organisation.id, id, input.candidate_id, input.stage, `recruiter:${DEMO_ACTOR}`],
    );
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, `stage.${input.stage}`, "candidate",
      input.candidate_id, { job_id: id });
    reply.status(201);
    return { ok: true };
  });

  // ------------------------------------------------------------- notes
  app.post("/api/jobs/:id/notes", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = z
      .object({ candidate_id: z.string().uuid(), body: z.string().min(1).max(4000) })
      .parse(request.body);
    const organisation = org(request);
    const created = await row(
      `insert into candidate_notes (org_id, candidate_id, job_id, author, body)
       values ($1, $2, $3, $4, $5) returning id, body, author, created_at`,
      [organisation.id, input.candidate_id, id, DEMO_ACTOR, input.body],
    );
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, "note.create", "candidate",
      input.candidate_id, { job_id: id });
    reply.status(201);
    return created;
  });

  // ------------------------------------------------------------- interviews
  app.post("/api/jobs/:id/interviews", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = z
      .object({
        candidate_id: z.string().uuid(),
        scheduled_at: z.string(),
        interviewer: z.string().min(2),
        mode: z.enum(["video", "phone", "onsite"]).default("video"),
        duration_min: z.number().int().min(15).max(180).default(45),
        focus: z.array(z.string()).default([]),
      })
      .parse(request.body);
    const organisation = org(request);
    const created = await row(
      `insert into interviews (org_id, job_id, candidate_id, scheduled_at, duration_min,
                               mode, interviewer, focus)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [organisation.id, id, input.candidate_id, input.scheduled_at, input.duration_min,
       input.mode, input.interviewer, input.focus],
    );
    await rows(
      `insert into candidate_stages (org_id, job_id, candidate_id, stage, moved_by)
       values ($1, $2, $3, 'interview', $4)`,
      [organisation.id, id, input.candidate_id, `recruiter:${DEMO_ACTOR}`],
    );
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, "interview.schedule", "candidate",
      input.candidate_id, { job_id: id, at: input.scheduled_at });
    reply.status(201);
    return created;
  });

  app.patch("/api/interviews/:id", async (request) => {
    const { id } = request.params as { id: string };
    const input = z
      .object({
        status: z.enum(["scheduled", "completed", "cancelled"]).optional(),
        feedback: z
          .object({
            recommendation: z.enum(["strong_yes", "yes", "no", "strong_no"]),
            notes: z.string().max(4000),
            competencies: z.array(z.string()).default([]),
          })
          .optional(),
      })
      .parse(request.body);
    const organisation = org(request);
    const updated = await row(
      `update interviews set
         status = coalesce($2, status),
         feedback = coalesce($3::jsonb, feedback)
       where id = $1 returning id, status, feedback`,
      [id, input.status ?? null, input.feedback ? JSON.stringify(input.feedback) : null],
    );
    if (!updated) throw Object.assign(new Error("interview not found"), { statusCode: 404 });
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, "interview.feedback", "interview", id,
      { status: input.status ?? null });
    return updated;
  });

  app.get("/api/jobs/:id/interviews", async (request) => {
    const { id } = request.params as { id: string };
    return rows(
      `select i.id, i.scheduled_at, i.mode, i.interviewer, i.status, i.focus, i.feedback,
              i.candidate_id, c.full_name
       from interviews i join candidates c on c.id = i.candidate_id
       where i.job_id = $1 order by i.scheduled_at desc`,
      [id],
    );
  });

  // ------------------------------------------------------------- analytics
  app.get("/api/analytics", async (request) => {
    const organisation = org(request);
    const { job_id: jobId } = request.query as { job_id?: string };
    const scope = jobId ? "j.org_id = $1 and s.job_id = $2" : "j.org_id = $1";
    const params = jobId ? [organisation.id, jobId] : [organisation.id];
    const scoped = (column: string) => (jobId ? `and ${column} = $2` : "");
    const scopedParams = jobId ? [organisation.id, jobId] : [organisation.id];
    const funnel = await rows(
      `select case
                 when st.stage in ('shortlisted','interview','offer','hired','archived') then st.stage
                 when d.decision = 'shortlist' then 'shortlisted'
                 when d.decision = 'reject' then 'archived'
                 else 'screening' end as stage, count(*)::int as n
       from candidate_scores s
       join jobs j on j.id = s.job_id
       left join v_current_stage st on st.candidate_id = s.candidate_id and st.job_id = s.job_id
       left join v_latest_decisions d on d.candidate_id = s.candidate_id and d.job_id = s.job_id
       where ${scope} group by 1`,
      params,
    );
    const reasons = await rows(
      `select coalesce(d.reason_code, 'none') as reason, d.decision, count(*)::int as n
       from triage_decisions d join jobs j on j.id = d.job_id
       where j.org_id = $1 ${scoped("d.job_id")} group by 1, 2 order by n desc limit 12`,
      scopedParams,
    );
    const flags = await rows(
      `select kind, severity, count(*)::int as n from candidate_flags
       where org_id = $1 ${scoped("job_id")} group by 1, 2 order by n desc`,
      scopedParams,
    );
    const skills = await rows(
      `select e.slug, count(distinct e.candidate_id)::int as candidates,
              count(*) filter (where e.strength = 'production')::int as production
       from evidence e where e.org_id = $1
         ${jobId ? "and e.candidate_id in (select candidate_id from candidate_scores where job_id = $2)" : ""}
       group by e.slug order by production desc limit 12`,
      scopedParams,
    );
    const scores = await rows(
      `select width_bucket(score, 0, 100, 10) as bucket, count(*)::int as n
       from candidate_scores s join jobs j on j.id = s.job_id
       where ${scope} group by 1 order by 1`,
      params,
    );
    const activity = await rows(
      `select split_part(actor, ':', 1) as actor_kind, count(*)::int as n
       from audit_log where org_id = $1 group by 1 order by n desc`,
      [organisation.id],
    );
    if (jobId) {
      // Scoped views must agree with the board, so the funnel is rebuilt from the
      // stage rows of that requisition alone.
      const scopedFunnel = await rows(
        `select case when st.stage in ('shortlisted','interview','offer','hired','archived') then st.stage
                     when d.decision = 'reject' then 'archived'
                     else 'screening' end as stage, count(*)::int as n
         from candidate_scores s
         join jobs j on j.id = s.job_id
         left join v_current_stage st on st.candidate_id = s.candidate_id and st.job_id = s.job_id
         left join v_latest_decisions d on d.candidate_id = s.candidate_id and d.job_id = s.job_id
         where j.org_id = $1 and s.job_id = $2 group by 1`,
        [organisation.id, jobId],
      );
      return { funnel: scopedFunnel, reasons, flags, skills, scores, activity };
    }
    return { funnel, reasons, flags, skills, scores, activity };
  });

  // ------------------------------------------------------------- bulk + delete
  app.post("/api/candidates/bulk", async (request) => {
    const input = z
      .object({
        items: z
          .array(z.object({ text: z.string().min(80), filename: z.string().optional() }))
          .min(1)
          .max(40),
      })
      .parse(request.body);
    const organisation = org(request);
    const results: Record<string, unknown>[] = [];
    for (const item of input.items) {
      try {
        assertPlainText(item);
        const result = await agents.ingest({ ...item, org_slug: organisation.slug },
          { requestId: request.id, orgSlug: organisation.slug });
        await recordUploader(String(result.candidate_id), request.sessionUser, Boolean(result.duplicate));
        results.push({
          filename: item.filename ?? "pasted",
          ok: true,
          candidate_id: result.candidate_id,
          name: (result.profile as Record<string, unknown>)?.full_name,
          claims: result.evidence_count,
          duplicate: Boolean(result.duplicate),
        });
      } catch (error) {
        results.push({
          filename: item.filename ?? "pasted",
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "candidate.bulk_ingest",
      "candidate", null, { count: input.items.length });
    return { results, ingested: results.filter((item) => item.ok).length };
  });

  // Erasing a candidate takes its documents, chunks, claims, scores and flags with
  // it. Anyone with the link can read those, so the account that uploaded a
  // document can always remove it again; an admin can remove anything.
  app.delete("/api/candidates/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const found = await row<{ id: string; full_name: string } & UploadedCandidate>(
      `select id, full_name, uploaded_by_user_id, uploaded_by_email
         from candidates where id = $1 and org_id = $2`,
      [id, organisation.id],
    );
    if (!found) throw Object.assign(new Error("candidate not found"), { statusCode: 404 });
    // On a hosted instance the hook above has already refused anyone signed out;
    // a local run without accounts keeps the unauthenticated erase it always had.
    const user = request.sessionUser;
    if (user && !mayErase(found, user)) {
      throw Object.assign(
        new Error(
          "this candidate was uploaded by another account; only its uploader or an admin can erase it",
        ),
        { statusCode: 403 },
      );
    }
    await rows("delete from candidates where id = $1", [id]);
    await audit(organisation.id, actorFor(user, DEMO_ACTOR), "candidate.erase", "candidate", id,
      { full_name: found.full_name, basis: "candidate deletion request" });
    reply.status(204);
    return null;
  });

  app.get("/api/candidates/:id/similar", async (request) => {
    const { id } = request.params as { id: string };
    return agents.similar(id, org(request).id,
      { requestId: request.id, orgSlug: org(request).slug });
  });

  // ---------------------------------------------------------------- export
  // A customer's own data, in one file: candidates, their claims, and the
  // decisions recorded about them. Admin only, and scoped to the caller's
  // organisation by construction rather than by a parameter.
  app.get("/api/export", async (request, reply) => {
    requireRole("admin")(request);
    const organisation = org(request);
    const candidates = await rows<Record<string, unknown>>(
      `select c.id, c.full_name, c.email, c.location, c.headline, c.years_experience,
              c.created_at, c.uploaded_by_email,
              (select count(*) from evidence e where e.candidate_id = c.id)::int as claims,
              (select count(*) from documents d where d.candidate_id = c.id)::int as documents
         from candidates c where c.org_id = $1 order by c.created_at`,
      [organisation.id],
    );
    const decisions = await rows<Record<string, unknown>>(
      `select id, candidate_id, job_id, decision, reason_code, note, created_at
         from triage_decisions where org_id = $1 order by created_at`,
      [organisation.id],
    );
    const jobs = await rows<Record<string, unknown>>(
      `select id, title, status, created_at from jobs where org_id = $1 order by created_at`,
      [organisation.id],
    );
    // The accuracy and fairness work is the tenant's data too: the labelled sets
    // they imported, the group labels they supplied, and the runs they made. An
    // export that left it behind would strand the one artifact a customer needs
    // to answer a regulator.
    const evaluations = await rows<Record<string, unknown>>(
      `select s.id, s.job_id, s.name, s.k, s.provenance, s.created_at,
              (select coalesce(json_agg(json_build_object(
                        'candidate_id', l.candidate_id, 'outcome', l.outcome,
                        'group_label', l.group_label) order by l.created_at)
                      , '[]'::json) from evaluation_labels l where l.set_id = s.id) as labels,
              (select coalesce(json_agg(json_build_object(
                        'id', r.id, 'k', r.k, 'verdict', r.verdict,
                        'sample_size', r.sample_size, 'input_hash', r.input_hash,
                        'result_hash', r.result_hash, 'created_at', r.created_at)
                        order by r.created_at)
                      , '[]'::json) from evaluation_runs r where r.set_id = s.id) as runs
         from evaluation_sets s where s.org_id = $1 order by s.created_at`,
      [organisation.id],
    );
    reply.header("content-disposition", `attachment; filename="attest-export-${organisation.slug}.json"`);
    return {
      exported_at: new Date().toISOString(),
      organisation: { id: organisation.id, slug: organisation.slug },
      candidates,
      jobs,
      decisions,
      evaluations,
    };
  });

  // ------------------------------------------------------------- copilot + verify
  app.get("/api/copilot", async (request) => {
    const { q, job_id: jobId } = request.query as { q?: string; job_id?: string };
    if (!q || !q.trim()) throw Object.assign(new Error("question is required"), { statusCode: 422 });
    if (!jobId) throw Object.assign(new Error("job_id is required"), { statusCode: 422 });
    return agents.copilot(q, jobId, org(request).id,
      { requestId: request.id, orgSlug: org(request).slug });
  });

  app.post("/api/jobs/:id/verify", async (request) => {
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const result = await agents.verify(id);
    await audit(organisation.id, "agent:verification", "job.verify", "job", id, result as Record<string, unknown>);
    return result;
  });

  app.get("/api/jobs/:id/flags", async (request) => {
    const { id } = request.params as { id: string };
    return rows(
      `select f.id, f.candidate_id, c.full_name, f.kind, f.severity, f.summary,
              f.document_id, f.start_offset, f.end_offset,
              (select e.quote from evidence e where e.id = f.evidence_id) as quote
       from candidate_flags f join candidates c on c.id = f.candidate_id
       where f.job_id = $1
       order by case f.severity when 'high' then 0 when 'medium' then 1 else 2 end, c.full_name`,
      [id],
    );
  });
}
