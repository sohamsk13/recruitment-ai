import { afterAll, describe, expect, it } from "vitest";

/** Data lifecycle belongs to the organisation.
 *
 * The 24-hour sweep was an instance-wide setting: the moment a second tenant
 * existed, a customer's uploads would have been deleted on the demo's schedule.
 * These tests pin the window to the organisation, prove the demo keeps its own,
 * and prove the export and the erase cannot reach across tenants.
 */

const stamp = Date.now();
process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "lifecycle-test-secret-0123456789abcdef";

const { buildApp } = await import("../src/app.js");
const { pool, row, rows } = await import("../src/db.js");
const { sweepExpiredUploads } = await import("../src/uploads.js");
const app = await buildApp();

const created = { orgs: [] as string[], emails: [] as string[] };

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
  return { token: body.token, orgId: body.organisation.id, email };
}

function resume(email: string) {
  return [
    email,
    "Senior Backend Engineer",
    "Pune, India | 6 years",
    "",
    "Experience",
    "- Built payment services in Java 17 and Spring Boot for four years",
    "- Owned PostgreSQL schemas and query performance across three services",
    "- Ran Kafka event flows on Docker and Kubernetes in AWS",
  ].join("\n");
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

describe("retention is per organisation", () => {
  it("keeps an organisation's uploads when it has no window, and sweeps one that does", async () => {
    const keeper = await signup("keeper");
    const sweeper = await signup("sweeper");

    const keepUpload = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${keeper.token}` },
      payload: { text: resume(`keep-${stamp}@example.test`), filename: "keep.txt" },
    });
    expect(keepUpload.statusCode).toBe(201);
    const keepId = (keepUpload.json() as { candidate_id: string }).candidate_id;

    const sweepUpload = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${sweeper.token}` },
      payload: { text: resume(`sweep-${stamp}@example.test`), filename: "sweep.txt" },
    });
    expect(sweepUpload.statusCode).toBe(201);
    const sweepId = (sweepUpload.json() as { candidate_id: string }).candidate_id;

    // The sweeper keeps uploads for a day; the keeper has no window at all.
    await rows("update organizations set retention_days = 1 where id = $1", [sweeper.orgId]);
    await rows("update candidates set created_at = now() - interval '3 days' where id = any($1::uuid[])", [
      [keepId, sweepId],
    ]);

    const erased = await sweepExpiredUploads();
    const erasedIds = erased.map((item) => item.candidate_id);
    expect(erasedIds).toContain(sweepId);
    expect(erasedIds).not.toContain(keepId);
    expect(await row("select id from candidates where id = $1", [sweepId])).toBeNull();
    expect(await row("select id from candidates where id = $1", [keepId])).not.toBeNull();

    const auditRow = await row<{ actor: string; payload: { retention_hours: number } }>(
      `select actor, payload from audit_log
        where entity_id = $1 and action = 'candidate.retention_erase'`,
      [sweepId],
    );
    expect(auditRow!.actor).toBe("system:retention");
    expect(auditRow!.payload.retention_hours).toBe(24);
  });

  it("tells the cockpit the organisation's own window", async () => {
    const keeper = await signup("window");
    const withoutWindow = await app.inject({
      url: "/api/auth/session",
      headers: { authorization: `Bearer ${keeper.token}` },
    });
    expect((withoutWindow.json() as { upload_retention_hours: number | null }).upload_retention_hours).toBeNull();

    await rows("update organizations set retention_days = 30 where id = $1", [keeper.orgId]);
    const withWindow = await app.inject({
      url: "/api/auth/session",
      headers: { authorization: `Bearer ${keeper.token}` },
    });
    expect((withWindow.json() as { upload_retention_hours: number | null }).upload_retention_hours).toBe(720);
  });
});

describe("export and erase", () => {
  it("exports only the caller's organisation", async () => {
    const alpha = await signup("export-a");
    const beta = await signup("export-b");
    const upload = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text: resume(`export-${stamp}@example.test`), filename: "export.txt" },
    });
    expect(upload.statusCode).toBe(201);
    const candidateId = (upload.json() as { candidate_id: string }).candidate_id;

    const alphaExport = await app.inject({
      url: "/api/export",
      headers: { authorization: `Bearer ${alpha.token}` },
    });
    expect(alphaExport.statusCode).toBe(200);
    const where = await row<{ org_id: string }>("select org_id from candidates where id = $1", [candidateId]);
    expect(where!.org_id).toBe(alpha.orgId);
    const alphaBody = alphaExport.json() as { candidates: { id: string }[] };
    expect(alphaBody.candidates.map((candidate) => candidate.id)).toContain(candidateId);

    const betaExport = await app.inject({
      url: "/api/export",
      headers: { authorization: `Bearer ${beta.token}` },
    });
    const betaBody = betaExport.json() as { candidates: { id: string }[] };
    expect(betaBody.candidates.map((candidate) => candidate.id)).not.toContain(candidateId);
  });

  it("refuses an erase from another organisation even for an admin there", async () => {
    const alpha = await signup("erase-a");
    const beta = await signup("erase-b");
    const upload = await app.inject({
      method: "POST",
      url: "/api/candidates",
      headers: { authorization: `Bearer ${alpha.token}` },
      payload: { text: resume(`erase-${stamp}@example.test`), filename: "erase.txt" },
    });
    const candidateId = (upload.json() as { candidate_id: string }).candidate_id;

    const refused = await app.inject({
      method: "DELETE",
      url: `/api/candidates/${candidateId}`,
      headers: { authorization: `Bearer ${beta.token}` },
    });
    expect(refused.statusCode).toBe(404);
    expect(await row("select id from candidates where id = $1", [candidateId])).not.toBeNull();
  });
});
