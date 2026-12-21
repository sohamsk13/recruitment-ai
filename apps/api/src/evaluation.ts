/** The accuracy and fairness report.
 *
 * The product's pitch is that a recruiter can defend a shortlist. That is a
 * claim about the ranker, so it needs a way to check the ranker: run it over a
 * pool whose right answers are known, count what it found, what it missed, and
 * what selection rate each group got.
 *
 * Two things here are deliberate.
 *
 * A labelled set is imported, never derived from this job's own decisions. The
 * demo's stages were assigned in rank order, so scoring the ranker against them
 * would be scoring it against itself: a perfect precision that means nothing.
 *
 * A run stores the exact inputs it was computed from and the hash of its result.
 * That is what makes a run id reproduce the result after the pool, the scores or
 * the labels have moved on, and it is checkable from outside by asking for a
 * reproduction and comparing the two hashes.
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { agents } from "./agents.js";
import { audit, row, rows } from "./db.js";
import { actorFor } from "./ownership.js";
import { missingOrg, type OrgContext } from "./request-org.js";
import { requireRole } from "./roles.js";

const DEMO_ACTOR = process.env.ATTEST_RECRUITER_EMAIL ?? "asha.rao@northwind.example";

function org(request: { org: OrgContext | null }): { id: string; slug: string } {
  if (!request.org) throw missingOrg();
  return { id: request.org.id, slug: request.org.slug };
}

function notFound(what: string): Error {
  return Object.assign(new Error(`${what} not found`), { statusCode: 404 });
}

function badRequest(message: string, statusCode = 422): Error {
  return Object.assign(new Error(message), { statusCode });
}

type GroupRow = {
  group: string;
  n_ranked: number;
  selected: number;
  selection_rate: number | null;
  selection_rate_ci: [number, number] | null;
  n_labelled: number;
  positives: number;
  positive_rate: number | null;
  positive_rate_ci: [number, number] | null;
  supported: boolean;
};

type RankRow = {
  candidate_id: string;
  rank: number;
  score: number;
  must_coverage: number;
  evidence_count: number;
  outcome: string | null;
  group_label: string | null;
  in_top_k: boolean;
  full_name?: string | null;
};

type Report = {
  k: number;
  k_effective: number;
  sample: {
    labelled: number;
    positives: number;
    negatives: number;
    ranked: number;
    labelled_in_top_k: number;
    unlabelled_in_top_k: number;
    labels_unmatched: string[];
    unlabelled_ranked: number;
  };
  minimums: { labelled: number; positives: number; group: number; four_fifths: number };
  precision: {
    k: number;
    hits: number;
    hit_ids: string[];
    precision_at_k: number | null;
    recall_at_k: number | null;
    precision_ci: [number, number] | null;
    supported: boolean;
  };
  misses: { candidate_id: string; rank: number; score: number; outcome: string; full_name?: string | null }[];
  surprises: { candidate_id: string; rank: number; score: number; outcome: string; full_name?: string | null }[];
  groups: GroupRow[];
  fairness: {
    assessed: boolean;
    supported: boolean;
    impact: {
      assessable: boolean;
      ratio: number | null;
      ratio_ci: [number, number] | null;
      four_fifths_met: boolean | null;
      lowest: { group: string; rate: number; n: number } | null;
      highest: { group: string; rate: number; n: number } | null;
      reason: string | null;
    } | null;
    label_impact: Report["fairness"]["impact"];
  };
  needs: {
    labelled: { have: number; need: number; short_by: number };
    positives: { have: number; need: number; short_by: number };
    per_group: { group: string; have: number; need: number; short_by: number }[];
  };
  verdict: "insufficient" | "partial" | "supported";
  summary: string;
  ranking: RankRow[];
};

type RunRow = {
  id: string;
  set_id: string;
  job_id: string;
  k: number;
  engine: string;
  inputs: Record<string, unknown>;
  input_hash: string;
  result: Report;
  result_hash: string;
  sample_size: number;
  verdict: Report["verdict"];
  created_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Names for a set of candidate ids, inside one organisation only. A candidate
 * the retention sweep has erased keeps its id in an old run and is shown as
 * removed rather than as a blank row. */
async function namesFor(orgId: string, ids: string[]): Promise<Map<string, string>> {
  const usable = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (usable.length === 0) return new Map();
  const found = await rows<{ id: string; full_name: string }>(
    "select id, full_name from candidates where org_id = $1 and id = any($2::uuid[])",
    [orgId, usable],
  );
  return new Map(found.map((candidate) => [candidate.id, candidate.full_name]));
}

/** The stored result, with names attached for reading. The stored artifact keeps
 * ids only, so a report stays reproducible after a candidate is renamed. */
async function decorate(orgId: string, report: Report): Promise<Report> {
  const ids = [
    ...report.ranking.map((entry) => entry.candidate_id),
    ...report.misses.map((entry) => entry.candidate_id),
    ...report.surprises.map((entry) => entry.candidate_id),
    ...report.precision.hit_ids,
  ];
  const names = await namesFor(orgId, ids);
  const named = (id: string) => names.get(id) ?? null;
  return {
    ...report,
    ranking: report.ranking.map((entry) => ({ ...entry, full_name: named(entry.candidate_id) })),
    misses: report.misses.map((entry) => ({ ...entry, full_name: named(entry.candidate_id) })),
    surprises: report.surprises.map((entry) => ({ ...entry, full_name: named(entry.candidate_id) })),
  };
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function rowOf(values: unknown[]): string {
  return values.map(cell).join(",");
}

/** One file a recruiter can hand to a hiring committee. Sections rather than one
 * flat table, because precision, the ranking and the group rates are three
 * different shapes and flattening them loses the labels that make them readable. */
function toCsv(header: {
  runId: string;
  organisation: string;
  jobTitle: string;
  setName: string;
  provenance: string;
  generatedAt: string;
}, report: Report): string {
  const lines: string[] = [];
  lines.push("# Attest accuracy and fairness report");
  lines.push("# Three sections follow, each with its own header row: summary, ranking, groups.");
  lines.push(
    `# Sample: ${report.sample.labelled} labelled candidates ` +
      `(${report.sample.positives} known positives) out of ${report.sample.ranked} scored. ` +
      `Verdict: ${report.verdict}.`,
  );
  lines.push("#");
  lines.push("summary,value,detail");
  lines.push(rowOf(["run_id", header.runId, "reproduces this exact result"]));
  lines.push(rowOf(["generated_at", header.generatedAt, ""]));
  lines.push(rowOf(["organisation", header.organisation, ""]));
  lines.push(rowOf(["requisition", header.jobTitle, ""]));
  lines.push(rowOf(["set", header.setName, header.provenance]));
  lines.push(rowOf(["k", report.k, `k applied: ${report.k_effective}`]));
  lines.push(rowOf(["verdict", report.verdict, report.summary]));
  lines.push(rowOf(["sample_size", report.sample.labelled,
    `positives ${report.sample.positives}, ranked ${report.sample.ranked}, ` +
    `unlabelled in top k ${report.sample.unlabelled_in_top_k}`]));
  lines.push(rowOf(["precision_at_k", report.precision.precision_at_k ?? "n/a",
    `${report.precision.hits} of ${report.precision.k} in the top k are known positives; ` +
    `supported by this sample: ${report.precision.supported ? "yes" : "no"}`]));
  lines.push(rowOf(["recall_at_k", report.precision.recall_at_k ?? "n/a",
    `of ${report.sample.positives} known positives`]));
  lines.push(rowOf(["precision_ci95", report.precision.precision_ci
    ? report.precision.precision_ci.join(" to ") : "n/a", "Wilson interval"]));
  lines.push(rowOf(["misses_below_k", report.misses.length,
    "known positives the ranking placed below k"]));
  lines.push(rowOf(["rejected_in_top_k", report.surprises.length,
    "labelled rejections the ranking placed inside k"]));
  const impact = report.fairness.impact;
  lines.push(rowOf(["impact_ratio", impact?.ratio ?? "not assessable",
    impact ? (impact.assessable
      ? `four-fifths ${impact.four_fifths_met ? "met" : "not met"}`
      : impact.reason ?? "") : "no group comparison"]));
  lines.push(rowOf(["minimums", `labelled ${report.minimums.labelled}, positives ${report.minimums.positives}, group ${report.minimums.group}`,
    "below these, a figure describes this pool and nothing more"]));
  lines.push("");
  lines.push("ranking,rank,candidate_id,candidate_name,score,must_coverage,evidence_count,outcome,group,in_top_k");
  for (const entry of report.ranking) {
    lines.push(rowOf(["ranking", entry.rank, entry.candidate_id, entry.full_name ?? "removed",
      entry.score, entry.must_coverage, entry.evidence_count, entry.outcome ?? "unlabelled",
      entry.group_label ?? "", entry.in_top_k]));
  }
  lines.push("");
  lines.push("groups,group,n_ranked,selected,selection_rate,rate_ci_low,rate_ci_high,n_labelled,positives,positive_rate,supported");
  for (const group of report.groups) {
    lines.push(rowOf(["groups", group.group, group.n_ranked, group.selected,
      group.selection_rate ?? "", group.selection_rate_ci?.[0] ?? "",
      group.selection_rate_ci?.[1] ?? "", group.n_labelled, group.positives,
      group.positive_rate ?? "", group.supported ? "yes" : "no"]));
  }
  return lines.join("\n") + "\n";
}

export async function registerEvaluation(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------------ import
  // The import path for a labelled set. Emails rather than ids, because a
  // customer's file comes out of their own ATS and a customer does not know our
  // ids; a candidate who is not in this organisation is reported as unmatched,
  // never created.
  const importSchema = z.object({
    job_id: z.string().uuid(),
    name: z.string().trim().min(3).max(120),
    k: z.coerce.number().int().min(1).max(100).default(10),
    provenance: z.string().trim().max(600).default(""),
    replace: z.boolean().default(false),
    labels: z
      .array(
        z.object({
          email: z.string().trim().min(3).max(320),
          outcome: z.enum(["hired", "shortlisted", "rejected"]),
          group: z.string().trim().min(1).max(40).optional(),
        }),
      )
      .min(1)
      .max(5000),
  });

  app.post("/api/evaluations", async (request, reply) => {
    requireRole("admin", "recruiter")(request);
    const organisation = org(request);
    const input = importSchema.parse(request.body ?? {});

    const job = await row<{ id: string; title: string }>(
      "select id, title from jobs where id = $1 and org_id = $2",
      [input.job_id, organisation.id],
    );
    if (!job) throw notFound("requisition");

    const seen = new Set<string>();
    for (const label of input.labels) {
      const email = label.email.trim().toLowerCase();
      if (seen.has(email)) throw badRequest(`${email} appears twice in this file`, 400);
      seen.add(email);
    }

    const matched = await rows<{ id: string; email: string }>(
      "select id, email from candidates where org_id = $1 and lower(email) = any($2::text[])",
      [organisation.id, [...seen]],
    );
    const byEmail = new Map(matched.map((candidate) => [candidate.email.toLowerCase(), candidate.id]));
    const unmatched = [...seen].filter((email) => !byEmail.has(email));
    if (matched.length === 0) {
      throw badRequest(
        "none of the emails in this file belong to a candidate in this organisation; " +
          "a labelled set can only score people who are already in the pool",
      );
    }

    const existing = await row<{ id: string }>(
      "select id from evaluation_sets where job_id = $1 and name = $2",
      [job.id, input.name],
    );
    if (existing && !input.replace) {
      throw badRequest(
        `a labelled set called "${input.name}" already exists on this requisition; ` +
          'send replace: true to overwrite it',
        409,
      );
    }

    const set = existing
      ? await row<{ id: string }>(
          "update evaluation_sets set k = $2, provenance = $3 where id = $1 returning id",
          [existing.id, input.k, input.provenance],
        )
      : await row<{ id: string }>(
          `insert into evaluation_sets (org_id, job_id, name, k, provenance)
           values ($1, $2, $3, $4, $5) returning id`,
          [organisation.id, job.id, input.name, input.k, input.provenance],
        );
    const setId = set!.id;

    // Replace rather than merge: a labelled set is a snapshot of one round, and a
    // half-old half-new set would score the ranker against two different truths.
    await rows("delete from evaluation_labels where set_id = $1", [setId]);
    const rowsToInsert = input.labels.filter((label) => byEmail.has(label.email.trim().toLowerCase()));
    if (rowsToInsert.length) {
      await rows(
        `insert into evaluation_labels (org_id, set_id, candidate_id, outcome, group_label)
         select $1, $2, unnest($3::uuid[]), unnest($4::text[]), unnest($5::text[])
         on conflict (set_id, candidate_id) do update
           set outcome = excluded.outcome, group_label = excluded.group_label`,
        [
          organisation.id,
          setId,
          rowsToInsert.map((label) => byEmail.get(label.email.trim().toLowerCase())!),
          rowsToInsert.map((label) => label.outcome),
          rowsToInsert.map((label) => label.group ?? null),
        ],
      );
    }

    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "evaluation.import",
      "evaluation_set", setId, {
        name: input.name, job_id: job.id, k: input.k,
        labels: rowsToInsert.length, unmatched: unmatched.length, replaced: Boolean(existing),
      });

    reply.status(existing ? 200 : 201);
    return {
      set_id: setId,
      job_id: job.id,
      name: input.name,
      k: input.k,
      labels: rowsToInsert.length,
      unmatched,
      replaced: Boolean(existing),
    };
  });

  // -------------------------------------------------------------------- list
  app.get("/api/evaluations", async (request) => {
    const organisation = org(request);
    const { job_id: jobId } = request.query as { job_id?: string };
    const sets = await rows<Record<string, unknown>>(
      `select s.id, s.job_id, j.title as job_title, s.name, s.k, s.provenance, s.created_at,
              (select count(*) from evaluation_labels l where l.set_id = s.id)::int as labels,
              (select count(*) from evaluation_labels l where l.set_id = s.id
                 and l.outcome in ('hired','shortlisted'))::int as positives,
              r.id as latest_run_id, r.verdict as latest_verdict,
              r.sample_size as latest_sample_size, r.created_at as latest_run_at
         from evaluation_sets s
         join jobs j on j.id = s.job_id
         left join lateral (
           select id, verdict, sample_size, created_at from evaluation_runs
            where set_id = s.id order by created_at desc limit 1
         ) r on true
        where s.org_id = $1 ${jobId ? "and s.job_id = $2" : ""}
        order by s.created_at desc`,
      jobId ? [organisation.id, jobId] : [organisation.id],
    );
    return sets;
  });

  // --------------------------------------------------------------------- one
  app.get("/api/evaluations/:id", async (request) => {
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const set = await row<Record<string, unknown>>(
      `select s.id, s.job_id, j.title as job_title, s.name, s.k, s.provenance, s.created_at
         from evaluation_sets s join jobs j on j.id = s.job_id
        where s.id = $1 and s.org_id = $2`,
      [id, organisation.id],
    );
    if (!set) throw notFound("labelled set");
    const labels = await rows<Record<string, unknown>>(
      `select l.id, l.candidate_id, c.full_name, c.email, l.outcome, l.group_label
         from evaluation_labels l join candidates c on c.id = l.candidate_id
        where l.set_id = $1 and l.org_id = $2 order by c.full_name`,
      [id, organisation.id],
    );
    const latest = await row<RunRow>(
      "select * from evaluation_runs where set_id = $1 and org_id = $2 order by created_at desc limit 1",
      [id, organisation.id],
    );
    return {
      set,
      labels,
      run: latest
        ? { ...latest, result: await decorate(organisation.id, latest.result) }
        : null,
    };
  });

  // --------------------------------------------------------------------- run
  app.post("/api/evaluations/:id/run", async (request) => {
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const set = await row<{ id: string; job_id: string; name: string; k: number }>(
      "select id, job_id, name, k from evaluation_sets where id = $1 and org_id = $2",
      [id, organisation.id],
    );
    if (!set) throw notFound("labelled set");

    const scored = await rows<{
      candidate_id: string;
      score: number;
      must_coverage: number;
      evidence_count: number;
      coverage: unknown[];
    }>(
      `select candidate_id, score::float8 as score, must_coverage::float8 as must_coverage,
              evidence_count, coverage
         from candidate_scores where job_id = $1 and org_id = $2`,
      [set.job_id, organisation.id],
    );
    if (scored.length === 0) {
      throw badRequest("no candidates have been scored on this requisition yet; run a screening pass first");
    }
    const labels = await rows<{ candidate_id: string; outcome: string; group_label: string | null }>(
      "select candidate_id, outcome, group_label from evaluation_labels where set_id = $1 and org_id = $2",
      [set.id, organisation.id],
    );

    const outcome = (await agents.evaluate(
      { k: set.k, candidates: scored, labels },
      { requestId: request.id, orgSlug: organisation.slug },
    )) as {
      inputs: Record<string, unknown>;
      input_hash: string;
      result_hash: string;
      report: Report;
    };

    const saved = await row<RunRow>(
      `insert into evaluation_runs
         (org_id, set_id, job_id, k, engine, inputs, input_hash, result, result_hash, sample_size, verdict)
       values ($1, $2, $3, $4, 'deterministic', $5::jsonb, $6, $7::jsonb, $8, $9, $10)
       returning *`,
      [
        organisation.id, set.id, set.job_id, set.k,
        JSON.stringify(outcome.inputs), outcome.input_hash,
        JSON.stringify(outcome.report), outcome.result_hash,
        outcome.report.sample.labelled, outcome.report.verdict,
      ],
    );

    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "evaluation.run",
      "evaluation_run", saved!.id, {
        set_id: set.id, job_id: set.job_id, k: set.k,
        sample: outcome.report.sample.labelled, verdict: outcome.report.verdict,
        precision_at_k: outcome.report.precision.precision_at_k,
      });

    return { ...saved, result: await decorate(organisation.id, saved!.result) };
  });

  // ------------------------------------------------------------------ a run
  app.get("/api/evaluations/runs/:runId", async (request) => {
    const { runId } = request.params as { runId: string };
    const organisation = org(request);
    const found = await row<RunRow & { set_name: string; job_title: string }>(
      `select r.*, s.name as set_name, s.provenance, j.title as job_title
         from evaluation_runs r
         join evaluation_sets s on s.id = r.set_id
         join jobs j on j.id = r.job_id
        where r.id = $1 and r.org_id = $2`,
      [runId, organisation.id],
    );
    if (!found) throw notFound("evaluation run");
    return { ...found, result: await decorate(organisation.id, found.result) };
  });

  // ------------------------------------------------------------- reproduce
  // The point of a run id: hand it to anyone and they get the same answer. This
  // recomputes from the stored snapshot rather than from current state, and
  // compares the hash of the result it just produced with the hash recorded at
  // the time, so "reproducible" is a check rather than a promise.
  app.post("/api/evaluations/runs/:runId/reproduce", async (request) => {
    const { runId } = request.params as { runId: string };
    const organisation = org(request);
    const found = await row<RunRow>(
      "select * from evaluation_runs where id = $1 and org_id = $2",
      [runId, organisation.id],
    );
    if (!found) throw notFound("evaluation run");
    const outcome = (await agents.evaluate(found.inputs, {
      requestId: request.id,
      orgSlug: organisation.slug,
    })) as { input_hash: string; result_hash: string; report: Report };
    const matches = outcome.result_hash === found.result_hash && outcome.input_hash === found.input_hash;
    if (!matches) {
      request.log.error({
        level: "error", request_id: request.id, run_id: runId,
        recorded: found.result_hash, recomputed: outcome.result_hash,
      }, "evaluation run did not reproduce");
    }
    return {
      run_id: found.id,
      matches,
      recorded_input_hash: found.input_hash,
      recomputed_input_hash: outcome.input_hash,
      recorded_result_hash: found.result_hash,
      recomputed_result_hash: outcome.result_hash,
      checked_at: new Date().toISOString(),
    };
  });

  // ------------------------------------------------------------------ export
  app.get("/api/evaluations/runs/:runId/export", async (request, reply) => {
    const { runId } = request.params as { runId: string };
    const organisation = org(request);
    const { format } = request.query as { format?: string };
    const found = await row<RunRow & { set_name: string; provenance: string; job_title: string }>(
      `select r.*, s.name as set_name, s.provenance, j.title as job_title
         from evaluation_runs r
         join evaluation_sets s on s.id = r.set_id
         join jobs j on j.id = r.job_id
        where r.id = $1 and r.org_id = $2`,
      [runId, organisation.id],
    );
    if (!found) throw notFound("evaluation run");
    const report = await decorate(organisation.id, found.result);

    if (format === "json") {
      reply.header(
        "content-disposition",
        `attachment; filename="attest-evaluation-${found.id.slice(0, 8)}.json"`,
      );
      return {
        run_id: found.id,
        organisation: organisation.slug,
        requisition: found.job_title,
        set: { name: found.set_name, provenance: found.provenance, k: found.k },
        input_hash: found.input_hash,
        result_hash: found.result_hash,
        generated_at: found.created_at,
        report,
      };
    }

    const csv = toCsv({
      runId: found.id,
      organisation: organisation.slug,
      jobTitle: found.job_title,
      setName: found.set_name,
      provenance: found.provenance,
      generatedAt: found.created_at,
    }, report);
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header(
      "content-disposition",
      `attachment; filename="attest-evaluation-${found.id.slice(0, 8)}.csv"`,
    );
    return reply.send(csv);
  });
}
