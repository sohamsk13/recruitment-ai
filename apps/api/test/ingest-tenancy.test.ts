import { afterAll, describe, expect, it } from "vitest";

/** The same person may exist in two organisations.
 *
 * candidates.email was unique across the whole database, so a second
 * organisation uploading someone who was already in another organisation's pool
 * got a 201 naming that other organisation's candidate, and its own pool stayed
 * empty. These tests are the two cases that fix has to hold: the same address in
 * two organisations makes two candidates, and the same address twice inside one
 * organisation is refused with a 409 rather than merged.
 */

const stamp = Date.now();
process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "ingest-tenancy-secret-0123456789abcdef";
process.env.AGENTS_URL = process.env.AGENTS_URL ?? "http://127.0.0.1:8001";

const { buildApp } = await import("../src/app.js");
const { pool, row, rows } = await import("../src/db.js");
const app = await buildApp();

const created: { orgs: string[]; emails: string[] } = { orgs: [], emails: [] };

function resume(email: string, name = "Priya Nair", years = 5) {
  return [
    name,
    "Backend Engineer | Pune, India",
    `${email} | +91 98765 43210`,
    "",
    "SUMMARY",
    `Backend engineer with ${years} years building payment systems in Java.`,
    "",
    "EXPERIENCE",
    "Senior Software Engineer, Razorpay (Jun 2022 - Present)",
    "- Designed and shipped a ledger service in Java 17 and Spring Boot handling 4k TPS.",
    "- Led migration from RabbitMQ to Kafka for settlement events, cutting latency 40%.",
    "- Owned PostgreSQL schema design and query tuning for the ledger.",
    "- Ran services on Docker and Kubernetes in AWS.",
  ].join("\n");
}

async function signup(label: string) {
  const email = `${label}-${stamp}@example.test`;
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: { company: `${label} ${stamp}`, name: `${label} Admin`, email, password: "a-long-enough-password" },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as { token: string; organisation: { id: string } };
  created.orgs.push(body.organisation.id);
  created.emails.push(email);
  return { token: body.token, orgId: body.organisation.id };
}

afterAll(async () => {
  if (created.orgs.length) await rows("delete from organizations where id = any($1::uuid[])", [created.orgs]);
  await rows("delete from users where lower(email) = any($1::text[])", [
    created.emails.map((email) => email.toLowerCase()),
  ]);
  await rows("delete from login_attempts where ip = '127.0.0.1'");
  await app.close();
  await pool.end();
});

describe("ingesting the same person into two organisations", () => {
  it("creates one candidate in each, not one candidate shared between them", async () => {
    const alpha = await signup("ingest-alpha");
    const beta = await signup("ingest-beta");
    const email = `shared-${stamp}@example.test`;

    const first = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text: resume(email), filename: "priya.txt" },
    });
    expect(first.statusCode).toBe(201);
    const firstId = (first.json() as { candidate_id: string }).candidate_id;

    const second = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${beta.token}` },
      payload: { text: resume(email, "Priya Nair Rao"), filename: "priya.txt" },
    });
    expect(second.statusCode).toBe(201);
    const secondId = (second.json() as { candidate_id: string }).candidate_id;

    expect(secondId).not.toBe(firstId);
    const firstOwner = await row<{ org_id: string }>("select org_id from candidates where id = $1", [firstId]);
    const secondOwner = await row<{ org_id: string }>("select org_id from candidates where id = $1", [secondId]);
    expect(firstOwner!.org_id).toBe(alpha.orgId);
    expect(secondOwner!.org_id).toBe(beta.orgId);
  });

  it("refuses a second upload of the same address inside one organisation", async () => {
    const alpha = await signup("ingest-duplicate");
    const email = `duplicate-${stamp}@example.test`;

    const first = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text: resume(email), filename: "priya.txt" },
    });
    expect(first.statusCode).toBe(201);

    const again = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text: resume(email, "Priya Nair", 6), filename: "priya-2026.txt" },
    });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { error: string }).error).toContain(email);

    const count = await row<{ n: number }>(
      "select count(*)::int as n from candidates where org_id = $1 and lower(email) = lower($2)",
      [alpha.orgId, email],
    );
    expect(count!.n).toBe(1);
  });

  it("still treats the very same document as a no-op rather than a conflict", async () => {
    const alpha = await signup("ingest-repeat");
    const email = `repeat-${stamp}@example.test`;
    const text = resume(email);

    const first = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text, filename: "priya.txt" },
    });
    expect(first.statusCode).toBe(201);
    const firstId = (first.json() as { candidate_id: string }).candidate_id;

    const again = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text, filename: "priya.txt" },
    });
    expect(again.statusCode).toBe(201);
    const body = again.json() as { candidate_id: string; duplicate: boolean };
    expect(body.duplicate).toBe(true);
    expect(body.candidate_id).toBe(firstId);
  });
});
