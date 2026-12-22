import { createServer, type Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** The ATS routes, end to end through the API, against a mocked Zoho.
 *
 * The provider is real code; only Zoho's servers are replaced. What this proves:
 * a connection can be made without the credential ever coming back out, a
 * requisition can be imported once, a shortlist pushes with citations and
 * replays instead of duplicating, and none of it crosses a tenant boundary.
 */

process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "ats-routes-secret-0123456789abcdefgh";
process.env.ATTEST_SECRET_KEY = "ats-routes-encryption-key-0123456789";

type Mock = {
  tokenCalls: number;
  candidateCalls: number;
  candidates: Map<string, string>;
  revokeCalls: number;
};

const mock: Mock = { tokenCalls: 0, candidateCalls: 0, candidates: new Map(), revokeCalls: 0 };
let server: Server;
let base = "";

function send(response: import("node:http").ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      if (url.pathname === "/oauth/v2/token") {
        mock.tokenCalls += 1;
        return send(response, 200, { access_token: `t-${mock.tokenCalls}`, expires_in: 3600 });
      }
      if (url.pathname === "/oauth/v2/token/revoke") {
        mock.revokeCalls += 1;
        return send(response, 200, { status: "success" });
      }
      if (url.pathname === "/recruit/v2/JobOpenings") {
        return send(response, 200, {
          data: [{ id: "4001", Posting_Title: "Senior Backend Engineer", Job_Opening_Status: "Open", Department_Name: "Payments", Number_of_Positions: "2" }],
        });
      }
      if (url.pathname.startsWith("/recruit/v2/JobOpenings/")) {
        return send(response, 200, {
          data: [{
            id: "4001",
            Posting_Title: "Senior Backend Engineer",
            Job_Description:
              "Own the services that move money across the marketplace: payouts, refunds and reconciliation. " +
              "Java 17 and Spring Boot, PostgreSQL, Kafka, Kubernetes on AWS.",
            Job_Opening_Status: "Open",
          }],
        });
      }
      if (url.pathname === "/recruit/v2/Candidates/search") {
        const id = mock.candidates.get(url.searchParams.get("email") ?? "");
        return send(response, 200, id ? { data: [{ id }] } : { data: [] });
      }
      if (url.pathname === "/recruit/v2/Candidates" && request.method === "POST") {
        mock.candidateCalls += 1;
        const body = JSON.parse(raw || "{}") as { data?: { Email?: string }[] };
        const email = body.data?.[0]?.Email ?? "";
        const id = `90${mock.candidateCalls}`;
        mock.candidates.set(email, id);
        return send(response, 201, { data: [{ code: "SUCCESS", details: { id } }] });
      }
      if (url.pathname === "/recruit/v2/Candidates/actions/associate") {
        return send(response, 200, { data: [{ code: "SUCCESS", message: "associated" }] });
      }
      return send(response, 404, { code: "NOT FOUND" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address === "object" && address) base = `http://127.0.0.1:${address.port}`;
  process.env.ZOHO_ACCOUNTS_BASE = base;
  process.env.ZOHO_API_BASE = `${base}/recruit/v2`;
});

const { buildApp } = await import("../src/app.js");
const { pool, row, rows } = await import("../src/db.js");
const { signSession } = await import("../src/auth.js");
const app = await buildApp();

const stamp = Date.now();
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
  return { token: body.token, orgId: body.organisation.id };
}

afterAll(async () => {
  if (created.orgs.length) await rows("delete from organizations where id = any($1::uuid[])", [created.orgs]);
  await rows("delete from users where lower(email) = any($1::text[])", [
    created.emails.map((email) => email.toLowerCase()),
  ]);
  await rows("delete from login_attempts where ip = '127.0.0.1'");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await app.close();
  await pool.end();
});

const credentials = {
  client_id: "1000.ZOHOCLIENTIDFORTEST",
  client_secret: "client-secret-for-the-test",
  refresh_token: "1000.refresh-token-for-the-test",
  data_centre: "in",
  label: "Zoho Recruit (test)",
};

async function connect(token: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/ats/zoho/connect",
    headers: { authorization: `Bearer ${token}` },
    payload: credentials,
  });
  return response;
}

describe("connecting", () => {
  it("stores the credential and never gives it back", async () => {
    const admin = await signup("ats-connect");
    const response = await connect(admin.token);
    expect(response.statusCode).toBe(201);
    const body = response.json() as { connection: Record<string, unknown>; visible_requisitions: number };
    expect(body.visible_requisitions).toBe(1);
    expect(body.connection.status).toBe("connected");
    expect(JSON.stringify(body)).not.toContain(credentials.refresh_token);
    expect(JSON.stringify(body)).not.toContain(credentials.client_secret);

    const listed = await app.inject({
      url: "/api/ats",
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.body).not.toContain(credentials.refresh_token);
    expect((listed.json() as { connections: unknown[] }).connections).toHaveLength(1);
  });

  it("refuses an anonymous caller and a role that may not connect", async () => {
    const admin = await signup("ats-roles");
    const anonymous = await app.inject({ url: "/api/ats" });
    expect(anonymous.statusCode).toBe(401);

    const managerEmail = `ats-manager-${stamp}@example.test`;
    const manager = await row<{ id: string }>(
      `insert into users (org_id, email, name, role, password_hash)
       values ($1, $2, 'ATS Manager', 'hiring_manager', 'x') returning id`,
      [admin.orgId, managerEmail],
    );
    created.emails.push(managerEmail);
    const refused = await connect(signSession(manager!.id));
    expect(refused.statusCode).toBe(403);
  });
});

describe("importing a requisition", () => {
  it("imports an opening once and links it to the local requisition", async () => {
    const admin = await signup("ats-import");
    const connection = (await connect(admin.token)).json() as { connection: { id: string } };

    const first = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/import`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { provider_job_id: "4001" },
    });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as { job_id: string; imported: boolean };
    expect(firstBody.imported).toBe(true);

    const job = await row<{ title: string; raw_jd: string; org_id: string }>(
      "select title, raw_jd, org_id from jobs where id = $1", [firstBody.job_id]);
    expect(job!.title).toBe("Senior Backend Engineer");
    expect(job!.raw_jd).toContain("Java 17");
    expect(job!.org_id).toBe(admin.orgId);

    const again = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/import`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { provider_job_id: "4001" },
    });
    expect(again.statusCode).toBe(200);
    const secondBody = again.json() as { job_id: string; imported: boolean };
    expect(secondBody.imported).toBe(false);
    expect(secondBody.job_id).toBe(firstBody.job_id);
  });
});

describe("pushing a shortlist", () => {
  it("pushes cited candidates, and a second press replays instead of duplicating", async () => {
    const admin = await signup("ats-push");
    const connection = (await connect(admin.token)).json() as { connection: { id: string } };
    const imported = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/import`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { provider_job_id: "4001" },
    });
    const jobId = (imported.json() as { job_id: string }).job_id;

    // A scored pool on the imported requisition, with one cited claim each.
    for (const [index, name] of ["Asha Rao", "Bilal Khan"].entries()) {
      const candidate = await row<{ id: string }>(
        "insert into candidates (org_id, full_name, email) values ($1, $2, $3) returning id",
        [admin.orgId, name, `${name.split(" ")[0].toLowerCase()}-${stamp}@example.test`],
      );
      const document = await row<{ id: string }>(
        "insert into documents (candidate_id, filename, mime_type, text) values ($1, 'cv.txt', 'text/plain', $2) returning id",
        [candidate!.id, "Java and Spring Boot in production."],
      );
      await rows(
        `insert into evidence (org_id, candidate_id, document_id, slug, quote, start_offset, end_offset, strength, confidence)
         values ($1, $2, $3, 'java', 'Java', 0, 4, 'production', 0.9)`,
        [admin.orgId, candidate!.id, document!.id],
      );
      await rows(
        `insert into candidate_scores (org_id, job_id, candidate_id, score, rank, summary, evidence_count)
         values ($1, $2, $3, $4, $5, $6, 1)`,
        [admin.orgId, jobId, candidate!.id, 90 - index * 5, index + 1, "Evidences 9 of 10 must-haves."],
      );
    }

    const first = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/shortlist`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { job_id: jobId, limit: 2 },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { replayed: boolean; outcomes: { email: string; created: boolean; associated: boolean }[] };
    expect(firstBody.replayed).toBe(false);
    expect(firstBody.outcomes).toHaveLength(2);
    expect(firstBody.outcomes.every((outcome) => outcome.created && outcome.associated)).toBe(true);
    const createdCount = mock.candidateCalls;

    const second = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/shortlist`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { job_id: jobId, limit: 2 },
    });
    expect(second.statusCode).toBe(200);
    expect((second.json() as { replayed: boolean }).replayed).toBe(true);
    expect(mock.candidateCalls).toBe(createdCount);

    const history = await app.inject({
      url: `/api/ats/${connection.connection.id}/pushes`,
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect((history.json() as { pushes: unknown[] }).pushes.length).toBe(1);
  });

  it("replays the same shortlist when only the citations around it changed", async () => {
    // The key is derived from who is on the shortlist and their scores. A quote
    // that comes back in a different order, or a re-quoted span, must not turn a
    // retry into a conflict: the push already reached the customer's ATS.
    const admin = await signup("ats-replay-quotes");
    const connection = (await connect(admin.token)).json() as { connection: { id: string } };
    const imported = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/import`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { provider_job_id: "4001" },
    });
    const jobId = (imported.json() as { job_id: string }).job_id;

    const candidate = await row<{ id: string }>(
      "insert into candidates (org_id, full_name, email) values ($1, $2, $3) returning id",
      [admin.orgId, "Meera Joshi", `meera-${stamp}@example.test`],
    );
    const document = await row<{ id: string }>(
      "insert into documents (candidate_id, filename, mime_type, text) values ($1, 'cv.txt', 'text/plain', $2) returning id",
      [candidate!.id, "Java and Spring Boot in production."],
    );
    await rows(
      `insert into evidence (org_id, candidate_id, document_id, slug, quote, start_offset, end_offset, strength, confidence)
       values ($1, $2, $3, 'java', 'Java', 0, 4, 'production', 0.9)`,
      [admin.orgId, candidate!.id, document!.id],
    );
    await rows(
      `insert into candidate_scores (org_id, job_id, candidate_id, score, rank, summary, evidence_count)
       values ($1, $2, $3, 90, 1, 'Evidences 9 of 10 must-haves.', 1)`,
      [admin.orgId, jobId, candidate!.id],
    );

    const first = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/shortlist`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { job_id: jobId, limit: 1 },
    });
    expect(first.statusCode).toBe(200);
    const createdCount = mock.candidateCalls;

    // The same person, the same score, a different (still verbatim) span.
    await rows("update evidence set quote = $2, start_offset = 9, end_offset = 20 where candidate_id = $1", [
      candidate!.id,
      "Spring Boot",
    ]);

    const second = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/shortlist`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { job_id: jobId, limit: 1 },
    });
    expect(second.statusCode).toBe(200);
    expect((second.json() as { replayed: boolean }).replayed).toBe(true);
    expect(mock.candidateCalls).toBe(createdCount);
  });

  it("refuses a requisition that is not linked to the ATS", async () => {
    const admin = await signup("ats-unlinked");
    const connection = (await connect(admin.token)).json() as { connection: { id: string } };
    const job = await row<{ id: string }>(
      "insert into jobs (org_id, title, company, raw_jd) values ($1, 'Local only', 'Test', $2) returning id",
      [admin.orgId, "A description long enough to be a requisition, with Java and Kafka in it."],
    );
    const response = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/shortlist`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { job_id: job!.id },
    });
    expect(response.statusCode).toBe(422);
    expect((response.json() as { error: string }).error).toContain("import it first");
  });
});

describe("tenancy and disconnecting", () => {
  it("keeps a connection inside its organisation", async () => {
    const alpha = await signup("ats-alpha");
    const beta = await signup("ats-beta");
    const connection = (await connect(alpha.token)).json() as { connection: { id: string } };

    for (const url of [
      `/api/ats/${connection.connection.id}/requisitions`,
      `/api/ats/${connection.connection.id}/pushes`,
      `/api/ats/${connection.connection.id}/links`,
    ]) {
      const response = await app.inject({ url, headers: { authorization: `Bearer ${beta.token}` } });
      expect(response.statusCode).toBe(404);
    }
  });

  it("revokes at the provider and forgets the credential", async () => {
    const admin = await signup("ats-disconnect");
    const connection = (await connect(admin.token)).json() as { connection: { id: string } };
    const before = mock.revokeCalls;

    const response = await app.inject({
      method: "POST",
      url: `/api/ats/${connection.connection.id}/disconnect`,
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { revoked_at_provider: boolean }).revoked_at_provider).toBe(true);
    expect(mock.revokeCalls).toBe(before + 1);

    const stored = await row<{ status: string; credentials_ciphertext: string }>(
      "select status, credentials_ciphertext from ats_connections where id = $1",
      [connection.connection.id],
    );
    expect(stored!.status).toBe("revoked");
    expect(stored!.credentials_ciphertext).toBe("");

    const listed = await app.inject({ url: "/api/ats", headers: { authorization: `Bearer ${admin.token}` } });
    expect((listed.json() as { connections: unknown[] }).connections).toHaveLength(0);
  });
});
