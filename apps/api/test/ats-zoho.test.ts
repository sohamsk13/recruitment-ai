import { createServer, type Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** The Zoho Recruit adapter, against a mock that behaves like the documented API.
 *
 * Nothing here has touched a real Zoho account: these tests prove the shape of
 * the calls, the token refresh, the rate-limit handling and the retry that must
 * not duplicate. A real account can still differ in field names and scopes, and
 * that is what connecting one would find out.
 */

process.env.NODE_ENV = "test";
process.env.ATTEST_SECRET_KEY = "ats-test-key-that-is-long-enough-0123456789";

const { ZohoRecruitProvider } = await import("../src/ats/zoho.js");
const { AtsAuthError, AtsRateLimitError } = await import("../src/ats/provider.js");
const store = await import("../src/ats/store.js");
const { pool, rows } = await import("../src/db.js");

type MockState = {
  tokenCalls: number;
  candidateCalls: number;
  associateCalls: number;
  revokeCalls: number;
  expiredOnce: boolean;
  rateLimitedTimes: number;
  associateFailures: number;
  candidates: Map<string, string>;
  associations: Set<string>;
  /** Zoho's search index can lag a create it has just accepted; these make the
   * next search answer "nothing found" even though the record exists. */
  searchMisses: number;
};

const state: MockState = {
  tokenCalls: 0,
  candidateCalls: 0,
  associateCalls: 0,
  revokeCalls: 0,
  expiredOnce: false,
  rateLimitedTimes: 0,
  associateFailures: 0,
  candidates: new Map(),
  associations: new Set(),
  searchMisses: 0,
};

let server: Server;
let base = "";

function json(response: import("node:http").ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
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
      // ---- token endpoint
      if (url.pathname === "/oauth/v2/token") {
        state.tokenCalls += 1;
        return json(response, 200, { access_token: `token-${state.tokenCalls}`, expires_in: 3600 });
      }
      if (url.pathname === "/oauth/v2/token/revoke") {
        state.revokeCalls += 1;
        return json(response, 200, { status: "success" });
      }

      // ---- an access token that has expired
      if (state.expiredOnce) {
        state.expiredOnce = false;
        return json(response, 401, { code: "AUTHORIZATION ERROR", message: "invalid oauth token" });
      }
      // ---- throttling
      if (state.rateLimitedTimes > 0) {
        state.rateLimitedTimes -= 1;
        return json(response, 429, { code: "TOO MANY REQUESTS" }, { "retry-after": "1" });
      }

      if (url.pathname === "/recruit/v2/JobOpenings") {
        return json(response, 200, {
          data: [
            { id: "4001", Posting_Title: "Senior Backend Engineer", Job_Opening_Status: "Open", Department_Name: "Payments", Number_of_Positions: "2" },
            { id: "4002", Posting_Title: "Applied AI Engineer", Job_Opening_Status: "Open", Department_Name: "AI", Number_of_Positions: "1" },
          ],
        });
      }
      if (url.pathname.startsWith("/recruit/v2/JobOpenings/")) {
        const id = url.pathname.split("/").pop();
        return json(response, 200, {
          data: [{
            id,
            Posting_Title: "Senior Backend Engineer",
            Job_Description: "Own the services that move money. Java 17, Spring Boot, PostgreSQL, Kafka.",
            Job_Opening_Status: "Open",
            Department_Name: "Payments",
            Number_of_Positions: "2",
          }],
        });
      }
      // The documented search is criteria=Email:equals:<address>; a bare
      // ?email= parameter is ignored by Zoho, so this mock ignores it too.
      if (url.pathname === "/recruit/v2/Candidates/search") {
        const criteria = url.searchParams.get("criteria") ?? "";
        const match = /^Email:equals:(.+)$/.exec(criteria);
        if (!match) return json(response, 400, { code: "INVALID_QUERY", message: "invalid criteria" });
        if (state.searchMisses > 0) {
          state.searchMisses -= 1;
          return json(response, 200, { data: [] });
        }
        const id = state.candidates.get(match[1]);
        return json(response, 200, id ? { data: [{ id }] } : { data: [] });
      }
      if (url.pathname === "/recruit/v2/Candidates" && request.method === "POST") {
        state.candidateCalls += 1;
        const body = JSON.parse(raw || "{}") as { data?: { Email?: string }[] };
        const email = body.data?.[0]?.Email ?? "";
        // Zoho refuses a second candidate with an address it already holds.
        if (state.candidates.has(email)) {
          return json(response, 202, {
            data: [{ code: "DUPLICATE_DATA", message: "An existing record with the same Email has been found.", status: "error" }],
          });
        }
        const id = `900${state.candidateCalls}`;
        state.candidates.set(email, id);
        return json(response, 201, { data: [{ code: "SUCCESS", details: { id } }] });
      }
      if (url.pathname === "/recruit/v2/Candidates/actions/associate") {
        state.associateCalls += 1;
        if (state.associateFailures > 0) {
          state.associateFailures -= 1;
          return json(response, 500, { code: "INTERNAL_ERROR", message: "try again" });
        }
        const body = JSON.parse(raw || "{}") as { data?: { jobids?: string[]; ids?: string[] }[] };
        const key = `${body.data?.[0]?.ids?.[0]}:${body.data?.[0]?.jobids?.[0]}`;
        const already = state.associations.has(key);
        state.associations.add(key);
        // Zoho's real answer to a second associate: code FAILURE, message
        // "invalid data", with ALREADY_ASSOCIATED nested in details.error.
        if (already) {
          return json(response, 200, {
            data: [{
              code: "FAILURE",
              details: { jobid: body.data?.[0]?.jobids?.[0], ids: "[]", error: [{ code: "ALREADY_ASSOCIATED", details: { id: body.data?.[0]?.ids?.[0] }, message: "candidate already associated this job", status: "error" }] },
              message: "invalid data",
              status: "error",
            }],
          });
        }
        return json(response, 200, { data: [{ code: "SUCCESS", message: "associated" }] });
      }
      return json(response, 404, { code: "NOT FOUND" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address === "object" && address) base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

function provider(options: { sleeps?: number[] } = {}) {
  return new ZohoRecruitProvider(
    { clientId: "client", clientSecret: "secret", refreshToken: "refresh", dc: "com" },
    {
      accountsBase: base,
      apiBase: `${base}/recruit/v2`,
      sleep: async (ms) => {
        options.sleeps?.push(ms);
      },
    },
  );
}

function reset() {
  state.tokenCalls = 0;
  state.candidateCalls = 0;
  state.associateCalls = 0;
  state.revokeCalls = 0;
  state.expiredOnce = false;
  state.rateLimitedTimes = 0;
  state.associateFailures = 0;
  state.candidates.clear();
  state.associations.clear();
  state.searchMisses = 0;
}

describe("reading requisitions", () => {
  it("lists openings and pulls one requisition's requirements", async () => {
    reset();
    const zoho = provider();
    const openings = await zoho.listRequisitions();
    expect(openings.map((opening) => opening.id)).toEqual(["4001", "4002"]);
    expect(openings[0].title).toBe("Senior Backend Engineer");
    expect(openings[0].department).toBe("Payments");

    const detail = await zoho.getRequisition("4001");
    expect(detail.description).toContain("Java 17");
    expect(detail.positions).toBe(2);
  });
});

describe("pushing a shortlist", () => {
  it("creates each candidate once and associates them with the opening", async () => {
    reset();
    const zoho = provider();
    const entries = [
      { email: "a@example.test", fullName: "Asha Rao", score: 91.5, summary: "Evidences 9 of 10 must-haves.", citations: [{ quote: "Java 17", strength: "production", documentId: "d1", start: 0, end: 7 }] },
      { email: "b@example.test", fullName: "Bilal Khan", score: 84.2, summary: "Evidences 8 of 10 must-haves.", citations: [] },
    ];
    const outcomes = await zoho.pushShortlist({ requisitionId: "4001", idempotencyKey: "k1", entries });
    expect(outcomes).toHaveLength(2);
    expect(outcomes.every((outcome) => outcome.created && outcome.associated)).toBe(true);
    expect(state.candidateCalls).toBe(2);
    expect(state.associateCalls).toBe(2);
  });

  it("does not create a second candidate when the same shortlist is pushed again", async () => {
    reset();
    const zoho = provider();
    const entries = [
      { email: "a@example.test", fullName: "Asha Rao", score: 91.5, summary: "cited", citations: [] },
    ];
    await zoho.pushShortlist({ requisitionId: "4001", idempotencyKey: "k1", entries });
    const second = await zoho.pushShortlist({ requisitionId: "4001", idempotencyKey: "k1", entries });
    expect(state.candidateCalls).toBe(1);
    expect(second[0].created).toBe(false);
    // ALREADY_ASSOCIATED is the answer a retry gets, and it is the outcome we
    // wanted, so it is not reported as a failure.
    expect(second[0].associated).toBe(true);
  });

  it("a retry after a failed association does not create the candidate twice", async () => {
    reset();
    const zoho = provider();
    const entries = [
      { email: "c@example.test", fullName: "Chitra Iyer", score: 77, summary: "cited", citations: [] },
    ];
    state.associateFailures = 1;
    await expect(
      zoho.pushShortlist({ requisitionId: "4001", idempotencyKey: "k2", entries }),
    ).rejects.toThrow();
    expect(state.candidateCalls).toBe(1);

    const retried = await zoho.pushShortlist({ requisitionId: "4001", idempotencyKey: "k2", entries });
    expect(state.candidateCalls).toBe(1); // found by email, not created again
    expect(retried[0].created).toBe(false);
    expect(retried[0].associated).toBe(true);
  });

  it("finds the candidate Zoho already holds through its documented search", async () => {
    reset();
    const zoho = provider();
    const entries = [
      { email: "d@example.test", fullName: "Devika Menon", score: 88, summary: "cited", citations: [] },
    ];
    // Someone added this person in Zoho before we ever pushed: a push must
    // attach to that record, not fail on Zoho's duplicate rule.
    state.candidates.set("d@example.test", "5001");
    const outcomes = await zoho.pushShortlist({ requisitionId: "4001", idempotencyKey: "k3", entries });
    expect(state.candidateCalls).toBe(0);
    expect(outcomes[0].providerId).toBe("5001");
    expect(outcomes[0].created).toBe(false);
    expect(outcomes[0].associated).toBe(true);
  });
});

describe("pushing a decision", () => {
  const candidate = { email: "e@example.test", fullName: "Eshan Patel" };

  it("reuses the candidate the shortlist already created", async () => {
    reset();
    const zoho = provider();
    state.candidates.set("e@example.test", "6001");
    const outcome = await zoho.pushDecision({
      requisitionId: "4001", idempotencyKey: "d1", candidate,
      decision: "shortlist", reason: "strong backend evidence", score: 88,
    });
    expect(state.candidateCalls).toBe(0);
    expect(outcome.providerId).toBe("6001");
    expect(outcome.created).toBe(false);
    expect(outcome.associated).toBe(true);
  });

  it("uses the record Zoho points at when it refuses a duplicate", async () => {
    reset();
    const zoho = provider();
    // The candidate exists, but the search misses it the way a lagging index
    // does, so our create runs and Zoho answers DUPLICATE_DATA.
    state.candidates.set("e@example.test", "6002");
    state.searchMisses = 1;
    const outcome = await zoho.pushDecision({
      requisitionId: "4001", idempotencyKey: "d2", candidate,
      decision: "hold", reason: null, score: null,
    });
    expect(state.candidateCalls).toBe(1);
    expect(outcome.providerId).toBe("6002");
    expect(outcome.created).toBe(false);
    expect(outcome.associated).toBe(true);
  });
});

describe("tokens and limits", () => {
  it("refreshes an expired access token once and carries on", async () => {
    reset();
    const zoho = provider();
    state.expiredOnce = true;
    const openings = await zoho.listRequisitions();
    expect(openings).toHaveLength(2);
    expect(state.tokenCalls).toBe(2);
  });

  it("waits for the retry window when Zoho says it is throttling", async () => {
    reset();
    const sleeps: number[] = [];
    const zoho = provider({ sleeps });
    state.rateLimitedTimes = 1;
    const openings = await zoho.listRequisitions();
    expect(openings).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
  });

  it("gives up with a retry hint when the throttling does not clear", async () => {
    reset();
    const zoho = provider({ sleeps: [] });
    state.rateLimitedTimes = 99;
    await expect(zoho.listRequisitions()).rejects.toBeInstanceOf(AtsRateLimitError);
  });

  it("reports a refused refresh token as something to reconnect", async () => {
    reset();
    const zoho = new ZohoRecruitProvider(
      { clientId: "client", clientSecret: "secret", refreshToken: "revoked", dc: "com" },
      {
        accountsBase: base,
        apiBase: `${base}/recruit/v2`,
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).endsWith("/oauth/v2/token")) {
            return new Response(JSON.stringify({ error: "invalid_code" }), { status: 400 });
          }
          return fetch(input as never, init as never);
        }) as typeof fetch,
      },
    );
    await expect(zoho.listRequisitions()).rejects.toBeInstanceOf(AtsAuthError);
  });

  it("revokes the refresh token at Zoho, not only locally", async () => {
    reset();
    const zoho = provider();
    await zoho.revoke();
    expect(state.revokeCalls).toBe(1);
  });
});

describe("storing a connection", () => {
  const orgs: string[] = [];

  afterAll(async () => {
    if (orgs.length) await rows("delete from organizations where id = any($1::uuid[])", [orgs]);
  });

  it("keeps the credential encrypted and never returns it", async () => {
    const org = await rows<{ id: string }>(
      "insert into organizations (name, slug) values ('ATS Test', $1) returning id",
      [`ats-${Date.now()}`],
    );
    orgs.push(org[0].id);

    const saved = await store.saveConnection({
      orgId: org[0].id,
      userId: null,
      provider: "zoho_recruit",
      label: "Zoho Recruit",
      dataCentre: "in",
      accountDomain: null,
      credentials: { clientId: "cid", clientSecret: "csecret", refreshToken: "rtoken-123" },
    });

    const publicView = store.publicConnection(saved);
    expect(JSON.stringify(publicView)).not.toContain("rtoken-123");
    expect(JSON.stringify(publicView)).not.toContain(saved.credentials_ciphertext);

    const loaded = await store.loadConnection(org[0].id, saved.id);
    expect(store.credentialsOf(loaded!).refreshToken).toBe("rtoken-123");

    // A rotated refresh token is written back, or the connection dies at the
    // next refresh.
    await store.replaceCredentials(saved.id, { clientId: "cid", clientSecret: "csecret", refreshToken: "rtoken-456" });
    const again = await store.loadConnection(org[0].id, saved.id);
    expect(store.credentialsOf(again!).refreshToken).toBe("rtoken-456");
  });

  it("replays a succeeded push and refuses a reused key with different content", async () => {
    const org = await rows<{ id: string }>(
      "insert into organizations (name, slug) values ('ATS Push', $1) returning id",
      [`ats-push-${Date.now()}`],
    );
    orgs.push(org[0].id);
    const connection = await store.saveConnection({
      orgId: org[0].id,
      userId: null,
      provider: "zoho_recruit",
      label: "Zoho Recruit",
      dataCentre: "com",
      accountDomain: null,
      credentials: { clientId: "cid", clientSecret: "csecret", refreshToken: "rt" },
    });

    const first = await store.beginPush({
      orgId: org[0].id, connectionId: connection.id, kind: "shortlist", key: "push-1",
      fingerprint: store.fingerprint({ requisitionId: "4001", entries: ["a@example.test"] }),
    });
    expect(first.kind).toBe("proceed");

    await store.finishPush(first.record.id, {
      ok: true,
      outcomes: [{ email: "a@example.test", providerId: "9001", created: true, associated: true, note: null }],
    });

    const replay = await store.beginPush({
      orgId: org[0].id, connectionId: connection.id, kind: "shortlist", key: "push-1",
      fingerprint: store.fingerprint({ requisitionId: "4001", entries: ["a@example.test"] }),
    });
    expect(replay.kind).toBe("replay");
    expect(replay.record.response?.outcomes?.[0].providerId).toBe("9001");

    const conflict = await store.beginPush({
      orgId: org[0].id, connectionId: connection.id, kind: "shortlist", key: "push-1",
      fingerprint: store.fingerprint({ requisitionId: "4002", entries: ["a@example.test"] }),
    });
    expect(conflict.kind).toBe("conflict");
  });
});
