import { createServer, type Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Tenancy: an account sees its own organisation and nothing else.
 *
 * Reads are public on the demo, which is the point of a shareable link, so the
 * isolation that matters is between *accounts*: a signed-in recruiter from one
 * organisation must not see another organisation's requisitions through any
 * route, and the demo pool stays what an anonymous visitor sees.
 */

const stamp = Date.now();
const delivered: { to: string; text: string }[] = [];
let mail: Server;

process.env.RESET_DELIVERY_URL = "http://127.0.0.1:8931/reset";
process.env.WEB_ORIGIN = "https://recruitment-ai-web-5umy.onrender.com";
process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "tenancy-test-secret-0123456789abcdefgh";

const { buildApp } = await import("../src/app.js");
const { pool, row, rows } = await import("../src/db.js");
const app = await buildApp();

type Signup = {
  user: { id: string; email: string; role: string };
  organisation: { id: string; name: string; slug: string };
  token: string;
};

const created: { orgIds: string[]; emails: string[] } = { orgIds: [], emails: [] };

async function signup(company: string, email: string, password = "a-long-enough-password"): Promise<Signup> {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: { company, name: `${company} Admin`, email, password },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as Signup;
  created.orgIds.push(body.organisation.id);
  created.emails.push(email);
  return body;
}

beforeAll(async () => {
  mail = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      try {
        delivered.push(JSON.parse(raw) as { to: string; text: string });
      } catch {
        delivered.push({ to: "", text: "" });
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise<void>((resolve) => mail.listen(8931, "127.0.0.1", resolve));
});

afterAll(async () => {
  if (created.orgIds.length) {
    await rows("delete from organizations where id = any($1::uuid[])", [created.orgIds]);
  }
  if (created.emails.length) {
    await rows("delete from users where lower(email) = any($1::text[])", [
      created.emails.map((email) => email.toLowerCase()),
    ]);
  }
  // The sign-in attempts this file makes are failures by design (an old
  // password, a wrong one); leaving them would trip the per-address lock in
  // whichever test file runs next.
  await rows("delete from login_attempts where lower(email) like '%@example.test'");
  await new Promise<void>((resolve) => mail.close(() => resolve()));
  await app.close();
  await pool.end();
});

describe("sign-up", () => {
  it("creates an organisation and its first admin", async () => {
    const result = await signup(`Northwind Copy ${stamp}`, `owner-${stamp}@example.test`);
    expect(result.user.role).toBe("admin");
    expect(result.organisation.slug.startsWith("northwind-copy")).toBe(true);
    const stored = await row<{ org_id: string; role: string }>(
      "select org_id, role from users where id = $1",
      [result.user.id],
    );
    expect(stored).toEqual({ org_id: result.organisation.id, role: "admin" });
  });

  it("refuses an email that already has an account", async () => {
    const email = `dupe-${stamp}@example.test`;
    await signup(`Dupe Co ${stamp}`, email);
    const again = await app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { company: "Another", name: "Someone", email, password: "a-long-enough-password" },
    });
    expect(again.statusCode).toBe(409);
  });

  it("gives two companies with the same name separate workspaces", async () => {
    const first = await signup(`Shared Name ${stamp}`, `a-${stamp}@example.test`);
    const second = await signup(`Shared Name ${stamp}`, `b-${stamp}@example.test`);
    expect(first.organisation.id).not.toBe(second.organisation.id);
    expect(first.organisation.slug).not.toBe(second.organisation.slug);
  });
});

describe("tenant isolation", () => {
  it("shows a requisition only to the organisation that made it", async () => {
    const alpha = await signup(`Alpha ${stamp}`, `alpha-${stamp}@example.test`);
    const beta = await signup(`Beta ${stamp}`, `beta-${stamp}@example.test`);

    const createdJob = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { title: `Alpha Only ${stamp}`, company: "Alpha", raw_jd: "Senior Backend Engineer, Payments Platform. Pune, hybrid, 3-6 years. Design and ship Java 17 and Spring Boot services, own PostgreSQL schemas and query performance, build Kafka event flows, run services on Docker and Kubernetes in AWS. Strong REST API design required.", location: "Pune" },
    });
    expect(createdJob.statusCode).toBe(201);
    const jobId = (createdJob.json() as { id: string }).id;

    const alphaJobs = (await app.inject({
      url: "/api/jobs",
      headers: { authorization: `Bearer ${alpha.token}` },
    })).json() as { id: string }[];
    expect(alphaJobs.map((job) => job.id)).toContain(jobId);

    const betaJobs = (await app.inject({
      url: "/api/jobs",
      headers: { authorization: `Bearer ${beta.token}` },
    })).json() as { id: string }[];
    expect(betaJobs.map((job) => job.id)).not.toContain(jobId);

    // Anonymous visitors get the public demo organisation, never a customer's,
    // and still see the demo's own pool.
    const anonymous = (await app.inject({ url: "/api/jobs" })).json() as { id: string }[];
    expect(anonymous.map((job) => job.id)).not.toContain(jobId);
    expect(anonymous.length).toBeGreaterThan(0);
  });

  it("does not leak another organisation's requisition through its id", async () => {
    const alpha = await signup(`Gamma ${stamp}`, `gamma-${stamp}@example.test`);
    const beta = await signup(`Delta ${stamp}`, `delta-${stamp}@example.test`);
    const createdJob = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { title: `Gamma Only ${stamp}`, company: "Gamma", raw_jd: "Senior Backend Engineer, Payments Platform. Pune, hybrid, 3-6 years. Design and ship Java 17 and Spring Boot services, own PostgreSQL schemas and query performance, build Kafka event flows, run services on Docker and Kubernetes in AWS. Strong REST API design required.", location: "Pune" },
    });
    const jobId = (createdJob.json() as { id: string }).id;
    const leaked = await app.inject({
      url: `/api/jobs/${jobId}`,
      headers: { authorization: `Bearer ${beta.token}` },
    });
    expect(leaked.statusCode).toBe(404);
  });
});

describe("roles", () => {
  it("stops a hiring manager editing the competency graph", async () => {
    const org = await signup(`Roles ${stamp}`, `admin-${stamp}@example.test`);
    const createdJob = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: { authorization: `Bearer ${org.token}` },
      payload: { title: `Role Check ${stamp}`, company: "Roles", raw_jd: "Senior Backend Engineer, Payments Platform. Pune, hybrid, 3-6 years. Design and ship Java 17 and Spring Boot services, own PostgreSQL schemas and query performance, build Kafka event flows, run services on Docker and Kubernetes in AWS. Strong REST API design required.", location: "Pune" },
    });
    const jobId = (createdJob.json() as { id: string }).id;
    const analyzed = await app.inject({
      method: "POST",
      url: `/api/jobs/${jobId}/analyze`,
      headers: { authorization: `Bearer ${org.token}` },
    });
    expect(analyzed.statusCode).toBe(200);

    const managerEmail = `manager-${stamp}@example.test`;
    const manager = await row<{ id: string }>(
      `insert into users (org_id, email, name, role, password_hash)
       values ($1, $2, 'Hiring Manager', 'hiring_manager', 'scrypt$16384$8$1$AA$BB') returning id`,
      [org.organisation.id, managerEmail],
    );
    created.emails.push(managerEmail);
    const { signSession } = await import("../src/auth.js");
    const managerToken = signSession(manager!.id);

    const refused = await app.inject({
      method: "POST",
      url: "/api/competencies",
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { job_id: jobId, name: "Invented requirement", slug: "invented-requirement", category: "language", weight: 2 },
    });
    expect(refused.statusCode).toBe(403);

    const allowed = await app.inject({
      method: "POST",
      url: "/api/competencies",
      headers: { authorization: `Bearer ${org.token}` },
      payload: { job_id: jobId, name: "Real requirement", slug: "real-requirement", category: "language", weight: 2 },
    });
    expect([200, 201], allowed.body).toContain(allowed.statusCode);
  });
});

describe("password reset", () => {
  it("delivers a single-use link that changes the password once", async () => {
    const email = `reset-${stamp}@example.test`;
    await signup(`Reset Co ${stamp}`, email, "original-password-1");
    delivered.length = 0;

    const requested = await app.inject({
      method: "POST",
      url: "/api/auth/reset/request",
      payload: { email },
    });
    expect(requested.statusCode).toBe(202);
    expect(delivered.length).toBe(1);
    expect(delivered[0].to).toBe(email);
    const token = delivered[0].text.match(/reset=([A-Za-z0-9_-]+)/)?.[1] ?? "";
    expect(token.length).toBeGreaterThan(20);

    const confirmed = await app.inject({
      method: "POST",
      url: "/api/auth/reset/confirm",
      payload: { token, password: "a-brand-new-password" },
    });
    expect(confirmed.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password: "original-password-1" },
    });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password: "a-brand-new-password" },
    });
    expect(newLogin.statusCode).toBe(200);

    const replay = await app.inject({
      method: "POST",
      url: "/api/auth/reset/confirm",
      payload: { token, password: "another-password-here" },
    });
    expect(replay.statusCode).toBe(400);
  });

  it("answers the same way for an address with no account", async () => {
    delivered.length = 0;
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/reset/request",
      payload: { email: `nobody-${stamp}@example.test` },
    });
    expect(response.statusCode).toBe(202);
    expect(delivered.length).toBe(0);
  });
});
