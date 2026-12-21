import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Operational surface: correlation, limits, readiness, failure reporting. */

const stamp = Date.now();
process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "ops-test-secret-0123456789abcdefgh";
process.env.ATTEST_WRITE_LIMIT_PER_MINUTE = "3";

const { buildApp } = await import("../src/app.js");
const { pool, rows } = await import("../src/db.js");
const { resetLimits } = await import("../src/rate-limit.js");
const app = await buildApp();

const emails: string[] = [];
const orgs: string[] = [];

async function signup(label: string) {
  const email = `${label}-${stamp}@example.test`;
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: { company: `${label} ${stamp}`, name: `${label} Admin`, email, password: "a-long-enough-password" },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as { token: string; organisation: { id: string } };
  emails.push(email);
  orgs.push(body.organisation.id);
  return { token: body.token, orgId: body.organisation.id };
}

beforeAll(() => resetLimits());

afterAll(async () => {
  if (orgs.length) await rows("delete from organizations where id = any($1::uuid[])", [orgs]);
  await rows("delete from users where lower(email) = any($1::text[])", [emails.map((e) => e.toLowerCase())]);
  await rows("delete from login_attempts where ip = '127.0.0.1'");
  await app.close();
  await pool.end();
});

describe("correlation", () => {
  it("echoes the caller's request id, and invents one when none is given", async () => {
    const withId = await app.inject({ url: "/api/jobs", headers: { "x-request-id": "trace-abc-123" } });
    expect(withId.headers["x-request-id"]).toBe("trace-abc-123");

    const withoutId = await app.inject({ url: "/api/jobs" });
    expect(String(withoutId.headers["x-request-id"]).length).toBeGreaterThan(8);
  });

  it("puts the request id in the body of a failure, so a report can be traced", async () => {
    const response = await app.inject({
      url: "/api/candidates/00000000-0000-4000-8000-000000000000",
      headers: { "x-request-id": "trace-failure-1" },
    });
    expect(response.statusCode).toBe(404);
    expect((response.json() as { request_id: string }).request_id).toBe("trace-failure-1");
  });
});

describe("write limits", () => {
  it("refuses the write over the limit instead of dropping it", async () => {
    resetLimits();
    const org = await signup("limited");
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/api/jobs",
        headers: { authorization: `Bearer ${org.token}` },
        payload: {
          title: `Limited ${attempt} ${stamp}`,
          company: "Limited",
          raw_jd: "Senior Backend Engineer, Payments Platform. Pune, hybrid, 3-6 years. Design and ship Java 17 and Spring Boot services, own PostgreSQL schemas and query performance, build Kafka event flows, run services on Docker and Kubernetes in AWS.",
        },
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0);
    expect(statuses[0]).toBe(201);

    const refused = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: { authorization: `Bearer ${org.token}` },
      payload: {
        title: `Limited extra ${stamp}`,
        company: "Limited",
        raw_jd: "Senior Backend Engineer, Payments Platform. Pune, hybrid, 3-6 years. Design and ship Java 17 and Spring Boot services, own PostgreSQL schemas and query performance, build Kafka event flows, run services on Docker and Kubernetes in AWS.",
      },
    });
    expect(refused.statusCode).toBe(429);
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect((refused.json() as { retry_after_seconds: number }).retry_after_seconds).toBeGreaterThan(0);
  });

  it("counts per organisation, so one tenant cannot exhaust another's budget", async () => {
    resetLimits();
    const first = await signup("budget-a");
    const second = await signup("budget-b");
    const payload = {
      company: "Budget",
      raw_jd: "Senior Backend Engineer, Payments Platform. Pune, hybrid, 3-6 years. Design and ship Java 17 and Spring Boot services, own PostgreSQL schemas and query performance, build Kafka event flows, run services on Docker and Kubernetes in AWS.",
    };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await app.inject({
        method: "POST",
        url: "/api/jobs",
        headers: { authorization: `Bearer ${first.token}` },
        payload: { ...payload, title: `Budget A ${attempt} ${stamp}` },
      });
    }
    const other = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: { authorization: `Bearer ${second.token}` },
      payload: { ...payload, title: `Budget B ${stamp}` },
    });
    expect(other.statusCode).toBe(201);
  });
});

describe("readiness", () => {
  it("answers separately from liveness", async () => {
    const ready = await app.inject({ url: "/api/ready" });
    expect([200, 503]).toContain(ready.statusCode);
    const body = ready.json() as { ready: boolean; database: string; intelligence: string };
    expect(body.database).toBe("up");
    expect(typeof body.ready).toBe("boolean");

    const health = await app.inject({ url: "/api/health" });
    expect(health.statusCode).toBe(200);
    expect((health.json() as { api: string }).api).toBe("up");
  });
});
