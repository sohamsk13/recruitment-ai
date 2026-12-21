import { afterAll, describe, expect, it } from "vitest";

/** The accuracy and fairness report.
 *
 * What this has to prove: a customer can import a labelled set, run the ranker
 * over it, get precision at k with the people it missed, get selection rates per
 * group, and get a run id that reproduces the exact result. And that none of it
 * crosses a tenant boundary.
 *
 * The numbers are checked on a pool built here rather than on the seeded demo,
 * because the point of the slice is that it works on imported data.
 */

process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "evaluation-test-secret-0123456789abcdef";
process.env.AGENTS_URL = process.env.AGENTS_URL ?? "http://127.0.0.1:8001";

const stamp = Date.now();
const { buildApp } = await import("../src/app.js");
const { pool, row, rows } = await import("../src/db.js");
const { signSession } = await import("../src/auth.js");
const app = await buildApp();

const JD = `Senior Backend Engineer - Payments Platform

You will own the services that move money: payouts, refunds and reconciliation.

What you will do
- Design and ship services in Java 17 and Spring Boot
- Own PostgreSQL schemas and the queries that run against them
- Build event-driven flows on Kafka between the payments and ledger services
- Run what you build on Docker and Kubernetes in AWS

What we need
- 3-6 years of backend experience, most of it in Java
- Strong Spring Boot and REST API design
`;

type Fixture = {
  token: string;
  orgId: string;
  jobId: string;
  candidates: { id: string; email: string }[];
  labelFile: { job_id: string; name: string; k: number; provenance: string; labels: { email: string; outcome: string; group?: string }[] };
};

const created: { orgIds: string[]; emails: string[] } = { orgIds: [], emails: [] };

/** A requisition with a scored pool, built directly: the report reads stored
 * scores, and the screening pipeline is covered by its own tests. */
async function setup(prefix: string, size = 14): Promise<Fixture> {
  const email = `${prefix}-${stamp}@example.test`;
  const signup = await app.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: { company: `${prefix} ${stamp}`, name: "Eval Admin", email, password: "a-long-enough-password" },
  });
  expect(signup.statusCode).toBe(201);
  const body = signup.json() as { token: string; organisation: { id: string } };
  created.orgIds.push(body.organisation.id);
  created.emails.push(email);

  const job = await app.inject({
    method: "POST",
    url: "/api/jobs",
    headers: { authorization: `Bearer ${body.token}` },
    payload: { title: `${prefix} backend`, company: `${prefix} ${stamp}`, raw_jd: JD },
  });
  expect(job.statusCode).toBe(201);
  const jobId = (job.json() as { id: string }).id;

  const candidates: { id: string; email: string }[] = [];
  for (let index = 0; index < size; index += 1) {
    const candidateEmail = `${prefix}-candidate-${index}-${stamp}@example.test`;
    const inserted = await row<{ id: string }>(
      "insert into candidates (org_id, full_name, email) values ($1, $2, $3) returning id",
      [body.organisation.id, `Candidate ${prefix} ${index}`, candidateEmail],
    );
    candidates.push({ id: inserted!.id, email: candidateEmail });
    // Descending score, so the ranking is the insertion order.
    await rows(
      `insert into candidate_scores
         (org_id, job_id, candidate_id, score, must_coverage, evidence_count, coverage, summary)
       values ($1, $2, $3, $4, $5, $6, '[]'::jsonb, $7)`,
      [body.organisation.id, jobId, inserted!.id, 95 - index * 3, 1 - index * 0.05, 8 - (index % 4),
       "test score"],
    );
  }

  const labelFile = {
    job_id: jobId,
    name: `${prefix} round`,
    k: 5,
    provenance: "hand-labelled from the resume text before the ranking was run",
    labels: candidates.map((candidate, index) => ({
      email: candidate.email,
      outcome: index === 0 ? "hired" : index < 4 ? "shortlisted" : "rejected",
      group: index % 2 === 0 ? "A" : "B",
    })),
  };
  return { token: body.token, orgId: body.organisation.id, jobId, candidates, labelFile };
}

afterAll(async () => {
  for (const orgId of created.orgIds) await rows("delete from organizations where id = $1", [orgId]);
  for (const email of created.emails) await rows("delete from users where lower(email) = lower($1)", [email]);
  await app.close();
  await pool.end();
});

describe("importing a labelled set", () => {
  it("matches candidates by email inside the caller's organisation", async () => {
    const fixture = await setup("eval-import");
    const response = await app.inject({
      method: "POST",
      url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` },
      payload: fixture.labelFile,
    });
    expect(response.statusCode).toBe(201);
    const body = response.json() as { set_id: string; labels: number; unmatched: string[] };
    expect(body.labels).toBe(14);
    expect(body.unmatched).toEqual([]);
    const stored = await row<{ org_id: string }>(
      "select org_id from evaluation_sets where id = $1", [body.set_id]);
    expect(stored!.org_id).toBe(fixture.orgId);
  });

  it("reports an email it cannot match instead of inventing a candidate", async () => {
    const fixture = await setup("eval-unmatched");
    const response = await app.inject({
      method: "POST",
      url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` },
      payload: {
        ...fixture.labelFile,
        name: "partly unknown",
        labels: [
          ...fixture.labelFile.labels.slice(0, 3),
          { email: `stranger-${stamp}@example.test`, outcome: "rejected" },
        ],
      },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json() as { labels: number; unmatched: string[] };
    expect(body.labels).toBe(3);
    expect(body.unmatched).toEqual([`stranger-${stamp}@example.test`]);
  });

  it("will not match a candidate who belongs to another organisation", async () => {
    const alpha = await setup("eval-alpha");
    const beta = await setup("eval-beta");
    const stolen = alpha.candidates[0].email;
    const response = await app.inject({
      method: "POST",
      url: "/api/evaluations",
      headers: { authorization: `Bearer ${beta.token}` },
      payload: {
        job_id: beta.jobId,
        name: "someone else's pool",
        k: 5,
        labels: [{ email: stolen, outcome: "hired" }],
      },
    });
    // Nothing matched, so there is no set to score: the other tenant's candidate
    // is not addressable from here, by email or by id.
    expect(response.statusCode).toBe(422);
    expect((response.json() as { error: string }).error).toContain("none of the emails");
  });

  it("refuses to overwrite an existing set without being asked", async () => {
    const fixture = await setup("eval-replace");
    const first = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    expect(first.statusCode).toBe(201);
    const again = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    expect(again.statusCode).toBe(409);
    const replaced = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` },
      payload: {
        ...fixture.labelFile,
        replace: true,
        labels: fixture.labelFile.labels.slice(0, 2),
      },
    });
    expect(replaced.statusCode).toBe(200);
    const setId = (replaced.json() as { set_id: string }).set_id;
    const count = await row<{ n: number }>(
      "select count(*)::int as n from evaluation_labels where set_id = $1", [setId]);
    expect(count!.n).toBe(2);
  });

  it("keeps a hiring manager from importing, but lets them run and read", async () => {
    const fixture = await setup("eval-roles");
    const managerEmail = `manager-${stamp}@example.test`;
    const manager = await row<{ id: string }>(
      `insert into users (org_id, email, name, role, password_hash)
       values ($1, $2, 'Hiring Manager', 'hiring_manager', 'x') returning id`,
      [fixture.orgId, managerEmail],
    );
    created.emails.push(managerEmail);
    const token = signSession(manager!.id);

    const refused = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${token}` }, payload: fixture.labelFile,
    });
    expect(refused.statusCode).toBe(403);

    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(run.statusCode).toBe(200);
    const read = await app.inject({
      url: `/api/evaluations/${setId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(read.statusCode).toBe(200);
  });
});

describe("running the report", () => {
  it("scores the ranking against the labels and names the people it missed", async () => {
    const fixture = await setup("eval-run");
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    expect(run.statusCode).toBe(200);
    const body = run.json() as {
      id: string;
      input_hash: string;
      result_hash: string;
      sample_size: number;
      verdict: string;
      result: {
        k: number;
        sample: { labelled: number; positives: number; ranked: number };
        precision: { hits: number; precision_at_k: number; recall_at_k: number; supported: boolean };
        misses: { candidate_id: string; rank: number; full_name: string | null }[];
        groups: { group: string; n_ranked: number; selected: number; selection_rate: number }[];
        fairness: { impact: { ratio: number | null; assessable: boolean } };
        summary: string;
        ranking: { rank: number; full_name: string | null; outcome: string | null }[];
      };
    };
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.sample_size).toBe(14);
    expect(body.result.sample.ranked).toBe(14);
    expect(body.result.sample.positives).toBe(4);
    // k=5 with 4 known positives: at most 4 hits, and everyone above the cut.
    expect(body.result.precision.hits).toBe(4);
    expect(body.result.precision.precision_at_k).toBe(0.8);
    expect(body.result.precision.recall_at_k).toBe(1);
    expect(body.result.precision.supported).toBe(false);
    expect(body.verdict).toBe("insufficient");
    expect(body.result.summary).toContain("Not enough labelled candidates");
    // The ranking is the product's: highest score first, with names attached.
    expect(body.result.ranking[0].rank).toBe(1);
    expect(body.result.ranking[0].outcome).toBe("hired");
    expect(body.result.ranking[0].full_name).toContain("Candidate eval-run 0");
    // Group A holds the even indices, so it takes more of the top 5.
    const groups = Object.fromEntries(body.result.groups.map((row) => [row.group, row]));
    expect(groups.A.selected + groups.B.selected).toBe(5);
    expect(body.result.fairness.impact.assessable).toBe(false);
  });

  it("puts a known positive below k in the miss list", async () => {
    const fixture = await setup("eval-miss");
    // One labelled positive scores worst in the pool: a person a recruiter would
    // have shortlisted, buried by the ranking.
    const buried = fixture.candidates[fixture.candidates.length - 1];
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` },
      payload: {
        ...fixture.labelFile,
        name: "with a buried positive",
        labels: fixture.labelFile.labels.map((label) =>
          label.email === buried.email ? { ...label, outcome: "shortlisted" } : label,
        ),
      },
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    const result = (run.json() as {
      result: { misses: { candidate_id: string; rank: number }[]; precision: { hits: number; recall_at_k: number } };
    }).result;
    expect(result.misses.map((miss) => miss.candidate_id)).toContain(buried.id);
    expect(result.misses[0].rank).toBeGreaterThan(5);
    expect(result.precision.hits).toBe(4);
    expect(result.precision.recall_at_k).toBe(0.8);
  });

  it("refuses to score a requisition with no screened candidates", async () => {
    const fixture = await setup("eval-empty", 4);
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    // Scores disappear (a screening pass was erased, or never ran on this req).
    // A report of zeros would read as "the ranker found nobody", which is a
    // different and false claim, so the run is refused instead.
    await rows("delete from candidate_scores where job_id = $1", [fixture.jobId]);
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    expect(run.statusCode).toBe(422);
    expect((run.json() as { error: string }).error).toContain("no candidates have been scored");
  });

  it("reproduces the exact result from the run id", async () => {
    const fixture = await setup("eval-reproduce");
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    const body = run.json() as { id: string; input_hash: string; result_hash: string };

    const reproduced = await app.inject({
      method: "POST", url: `/api/evaluations/runs/${body.id}/reproduce`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    expect(reproduced.statusCode).toBe(200);
    const check = reproduced.json() as {
      matches: boolean;
      recorded_result_hash: string;
      recomputed_result_hash: string;
      recorded_input_hash: string;
      recomputed_input_hash: string;
    };
    expect(check.matches).toBe(true);
    expect(check.recorded_result_hash).toBe(check.recomputed_result_hash);
    expect(check.recorded_input_hash).toBe(body.input_hash);
    expect(check.recorded_result_hash).toBe(body.result_hash);
  });

  it("still reproduces after the pool and the scores change", async () => {
    const fixture = await setup("eval-drift");
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    const body = run.json() as { id: string; result_hash: string };

    // Move the top candidate to the bottom and relabel the set. The stored run
    // must still reproduce what it reported, because it snapshotted its inputs.
    await rows(
      "update candidate_scores set score = 1 where candidate_id = $1", [fixture.candidates[0].id]);
    await rows("delete from evaluation_labels where set_id = $1", [setId]);

    const reproduced = await app.inject({
      method: "POST", url: `/api/evaluations/runs/${body.id}/reproduce`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    expect((reproduced.json() as { matches: boolean; recorded_result_hash: string }).matches).toBe(true);
    expect((reproduced.json() as { recorded_result_hash: string }).recorded_result_hash).toBe(body.result_hash);
  });
});

describe("tenancy", () => {
  it("keeps a run, its report and its export inside the organisation that made it", async () => {
    const alpha = await setup("eval-alpha-run");
    const beta = await setup("eval-beta-run");
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${alpha.token}` }, payload: alpha.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${alpha.token}` },
    });
    const runId = (run.json() as { id: string }).id;

    for (const url of [
      `/api/evaluations/${setId}`,
      `/api/evaluations/runs/${runId}`,
      `/api/evaluations/runs/${runId}/export`,
    ]) {
      const response = await app.inject({ url, headers: { authorization: `Bearer ${beta.token}` } });
      expect(response.statusCode).toBe(404);
    }
    const reproduce = await app.inject({
      method: "POST", url: `/api/evaluations/runs/${runId}/reproduce`,
      headers: { authorization: `Bearer ${beta.token}` },
    });
    expect(reproduce.statusCode).toBe(404);

    const listed = await app.inject({
      url: "/api/evaluations", headers: { authorization: `Bearer ${beta.token}` },
    });
    expect(listed.json()).toEqual([]);
  });
});

describe("export", () => {
  it("hands back a CSV a committee can read", async () => {
    const fixture = await setup("eval-export");
    const imported = await app.inject({
      method: "POST", url: "/api/evaluations",
      headers: { authorization: `Bearer ${fixture.token}` }, payload: fixture.labelFile,
    });
    const setId = (imported.json() as { set_id: string }).set_id;
    const run = await app.inject({
      method: "POST", url: `/api/evaluations/${setId}/run`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    const runId = (run.json() as { id: string }).id;

    const csv = await app.inject({
      url: `/api/evaluations/runs/${runId}/export`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(String(csv.headers["content-disposition"])).toContain("attachment");
    const text = csv.body;
    expect(text).toContain("Attest accuracy and fairness report");
    expect(text).toContain(runId);
    expect(text).toContain("precision_at_k");
    expect(text).toContain("insufficient");
    expect(text).toContain("ranking,rank,candidate_id");
    expect(text).toContain("groups,group,n_ranked");
    // 14 candidates in the ranking section, plus headers and summary rows.
    expect(text.split("\n").filter((line) => line.startsWith("ranking,1,")).length).toBe(1);
    expect(text.split("\n").filter((line) => /^ranking,\d+,/.test(line)).length).toBe(14);

    const json = await app.inject({
      url: `/api/evaluations/runs/${runId}/export?format=json`,
      headers: { authorization: `Bearer ${fixture.token}` },
    });
    expect(json.statusCode).toBe(200);
    const body = json.json() as { run_id: string; result_hash: string; report: { verdict: string } };
    expect(body.run_id).toBe(runId);
    expect(body.report.verdict).toBe("insufficient");
  });
});
