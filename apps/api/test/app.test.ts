import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";

const app = await buildApp();
let jobId = "";

beforeAll(async () => {
  const response = await app.inject({ method: "GET", url: "/api/jobs" });
  const jobs = response.json() as { id: string; title: string }[];
  jobId = jobs.find((job) => job.title.startsWith("Senior Backend"))!.id;
});

afterAll(async () => {
  await app.close();
});

describe("attest api", () => {
  it("reports the health of both services", async () => {
    const body = (await app.inject({ url: "/api/health" })).json();
    expect(body.database).toBe("up");
    expect(body.intelligence).toBe("ok");
  });

  it("lists requisitions with pipeline counts", async () => {
    const jobs = (await app.inject({ url: "/api/jobs" })).json() as Record<string, unknown>[];
    expect(jobs.length).toBeGreaterThan(0);
    const payments = jobs.find((job) => String(job.title).startsWith("Senior Backend"))!;
    expect(Number(payments.competencies)).toBeGreaterThan(5);
    expect(Number(payments.scored)).toBeGreaterThan(0);
  });

  it("keeps analytics, dashboard and pipeline agreeing on the shortlist count", async () => {
    const analytics = (await app.inject({ url: "/api/analytics" })).json() as {
      funnel: { stage: string; n: number }[];
    };
    const dashboard = (await app.inject({ url: "/api/dashboard" })).json() as {
      summary: { shortlisted: number };
    };
    const pipeline = (await app.inject({ url: `/api/jobs/${jobId}/pipeline` })).json() as {
      board: { stage: string }[];
    };
    const fromFunnel = analytics.funnel.find((row) => row.stage === "shortlisted")?.n ?? 0;
    const fromBoard = pipeline.board.filter((card) => card.stage === "shortlisted").length;
    expect(fromFunnel).toBeGreaterThan(0);
    const jobs = (await app.inject({ url: "/api/jobs" })).json() as { id: string; shortlisted: number }[];
    expect(dashboard.summary.shortlisted).toBe(fromFunnel);
    expect(fromBoard).toBe(fromFunnel);
    expect(jobs.find((job) => job.id === jobId)!.shortlisted).toBe(fromBoard);
  });

  it("returns the shortlist in rank order", async () => {
    const rows = (await app.inject({ url: `/api/jobs/${jobId}/ranked` })).json() as { rank: number; score: string }[];
    expect(rows.length).toBeGreaterThan(5);
    const ranks = rows.map((row) => row.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(Number(rows[0].score)).toBeGreaterThanOrEqual(Number(rows[1].score));
  });

  it("serves an evidence bundle whose quotes are real spans", async () => {
    const rows = (await app.inject({ url: `/api/jobs/${jobId}/ranked` })).json() as { candidate_id: string }[];
    const bundle = (await app.inject({ url: `/api/candidates/${rows[0].candidate_id}?job_id=${jobId}` })).json();
    const text = bundle.documents[0].text as string;
    const claims = bundle.competencies.flatMap((competency: { evidence: { quote: string; start_offset: number; end_offset: number }[] }) => competency.evidence);
    expect(claims.length).toBeGreaterThan(3);
    for (const claim of claims) {
      expect(text.slice(claim.start_offset, claim.end_offset)).toBe(claim.quote);
    }
  });

  it("refuses a malformed requisition id instead of failing the query", async () => {
    const empty = await app.inject({ url: "/api/jobs//ranked" });
    const nonsense = await app.inject({ url: "/api/jobs/not-a-uuid/ranked" });
    expect([empty.statusCode, nonsense.statusCode]).toEqual([400, 400]);
  });

  it("refuses a weight outside the allowed range", async () => {
    const job = (await app.inject({ url: `/api/jobs/${jobId}` })).json();
    const competencyId = job.competencies[0].id;
    const response = await app.inject({
      method: "PATCH",
      url: `/api/competencies/${competencyId}`,
      payload: { weight: 42 },
    });
    expect(response.statusCode).toBe(400);
  });

  it("records a decision and writes it to the audit trail", async () => {
    const rows = (await app.inject({ url: `/api/jobs/${jobId}/ranked` })).json() as { candidate_id: string; full_name: string }[];
    const response = await app.inject({
      method: "POST",
      url: `/api/jobs/${jobId}/decisions`,
      payload: { candidate_id: rows[1].candidate_id, decision: "hold", reason_code: "years_band" },
    });
    expect(response.statusCode).toBe(201);
    const audit = (await app.inject({ url: "/api/audit" })).json() as { action: string }[];
    expect(audit.some((entry) => entry.action === "decision.hold")).toBe(true);
  });

  it("returns cited chunks for a semantic query", async () => {
    const body = (await app.inject({ url: "/api/search?q=kafka%20event%20streaming&k=5" })).json();
    expect(body.results.length).toBeGreaterThan(0);
    expect(body.results[0].content.length).toBeGreaterThan(20);
    expect(body.results[0].document_id).toBeTruthy();
  });

  it("rejects an empty search", async () => {
    const response = await app.inject({ url: "/api/search?q=" });
    expect(response.statusCode).toBe(422);
  });
});

describe("read-only demo", () => {
  it("refuses every write when ATTEST_READ_ONLY is set, and still serves reads", async () => {
    const previous = process.env.ATTEST_READ_ONLY;
    process.env.ATTEST_READ_ONLY = "1";
    const demo = await buildApp();
    try {
      const blocked = await demo.inject({
        method: "POST",
        url: "/api/jobs",
        payload: { title: "should never be created" },
      });
      expect(blocked.statusCode).toBe(403);
      expect(String((blocked.json() as { error: string }).error)).toContain("read-only");

      const readable = await demo.inject({ url: "/api/jobs" });
      expect(readable.statusCode).toBe(200);
      expect((readable.json() as unknown[]).length).toBeGreaterThan(0);
    } finally {
      await demo.close();
      if (previous === undefined) delete process.env.ATTEST_READ_ONLY;
      else process.env.ATTEST_READ_ONLY = previous;
    }
  });
});

async function withEnv<T>(overrides: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}


describe("hosted mode", () => {
  it("needs a session for every write, and keeps reads open", async () => {
    await withEnv(
      { NODE_ENV: "production", ATTEST_READ_ONLY: undefined, AUTH_SECRET: "x".repeat(40) },
      async () => {
        const hosted = await buildApp();
        try {
          const health = (await hosted.inject({ url: "/api/health" })).json() as {
            read_only: boolean;
            auth_required: boolean;
          };
          expect(health.read_only).toBe(false);
          expect(health.auth_required).toBe(true);

          const write = await hosted.inject({
            method: "POST",
            url: "/api/jobs",
            payload: { title: "should never be created" },
          });
          expect(write.statusCode).toBe(401);
          expect((write.json() as { mode: string }).mode).toBe("auth_required");

          // reads stay open, so the demo link still works for a visitor
          expect((await hosted.inject({ url: "/api/jobs" })).statusCode).toBe(200);
        } finally {
          await hosted.close();
        }
      },
    );
  });

  it("closes every write when the demo flag is set", async () => {
    await withEnv(
      { NODE_ENV: "production", ATTEST_READ_ONLY: "1", AUTH_SECRET: "x".repeat(40) },
      async () => {
        const hosted = await buildApp();
        try {
          const decision = await hosted.inject({
            method: "POST",
            url: "/api/jobs/00000000-0000-0000-0000-000000000000/decisions",
            payload: { candidate_id: "00000000-0000-0000-0000-000000000000", decision: "hold" },
          });
          expect(decision.statusCode).toBe(403);
          expect((decision.json() as { mode: string }).mode).toBe("demo");
          const health = (await hosted.inject({ url: "/api/health" })).json() as {
            read_only: boolean;
          };
          expect(health.read_only).toBe(true);
        } finally {
          await hosted.close();
        }
      },
    );
  });

  it("stays writable locally, where there is nobody to sign in", async () => {
    await withEnv({ NODE_ENV: "development", ATTEST_READ_ONLY: undefined }, async () => {
      const local = await buildApp();
      try {
        const health = (await local.inject({ url: "/api/health" })).json() as {
          read_only: boolean;
          auth_required: boolean;
        };
        expect(health.read_only).toBe(false);
        expect(health.auth_required).toBe(true);
      } finally {
        await local.close();
      }
    });
  });
});
