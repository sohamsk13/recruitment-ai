/** The ATS routes: connect, read requisitions, push a shortlist, push a decision.
 *
 * The routes know nothing about Zoho beyond choosing an adapter. Everything they
 * do goes through the AtsProvider interface, so a second provider is a new
 * adapter and a line in the factory.
 *
 * Two rules hold here. No route returns a credential: the connection is answered
 * as publicConnection(), which carries the provider, label, status and last
 * error, and nothing else. And no push reaches the provider without first
 * claiming an idempotency key, so a retry replays the recorded outcome instead
 * of writing to the customer's ATS twice.
 */

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { agents } from "../agents.js";
import { audit, row, rows } from "../db.js";
import { actorFor } from "../ownership.js";
import { missingOrg, type OrgContext } from "../request-org.js";
import { requireRole } from "../roles.js";
import { SecretKeyMissing, secretsConfigured } from "./crypto.js";
import { AtsAuthError, AtsRateLimitError, type AtsProvider, type ShortlistEntry } from "./provider.js";
import {
  beginPush,
  credentialsOf,
  finishPush,
  forgetConnection,
  linkForJob,
  linkJob,
  loadConnection,
  loadByProvider,
  markStatus,
  publicConnection,
  pushHistory,
  replaceCredentials,
  saveConnection,
  fingerprint,
  type ConnectionRow,
} from "./store.js";
import { ZohoRecruitProvider } from "./zoho.js";

const DEMO_ACTOR = process.env.ATTEST_RECRUITER_EMAIL ?? "asha.rao@northwind.example";

function org(request: { org: OrgContext | null }): { id: string; slug: string } {
  if (!request.org) throw missingOrg();
  return { id: request.org.id, slug: request.org.slug };
}

function notFound(what: string): Error {
  return Object.assign(new Error(`${what} not found`), { statusCode: 404 });
}

function unauthorised(): Error {
  return Object.assign(
    new Error("sign in to manage an ATS connection"),
    { statusCode: 401 },
  );
}

/** A connection is a settings feature: it is never part of the public demo. */
function requireSession(request: FastifyRequest): void {
  if (!request.sessionUser) throw unauthorised();
}

function providerFor(connection: ConnectionRow): AtsProvider {
  if (connection.provider !== "zoho_recruit") {
    throw Object.assign(new Error(`no adapter for ${connection.provider}`), { statusCode: 501 });
  }
  const credentials = credentialsOf(connection);
  return new ZohoRecruitProvider(
    { ...credentials, dc: connection.data_centre },
    {
      // The store is the seam tests point at a mock; production leaves these unset.
      accountsBase: process.env.ZOHO_ACCOUNTS_BASE,
      apiBase: process.env.ZOHO_API_BASE,
      onRotatedRefreshToken: async (token) => {
        await replaceCredentials(connection.id, { ...credentials, refreshToken: token });
      },
    },
  );
}

/** Turn a provider failure into the answer the caller should see, and record it
 * on the connection so settings can show why it stopped working. */
async function guard<T>(connection: ConnectionRow, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    return result;
  } catch (error) {
    if (error instanceof AtsAuthError) {
      await markStatus(connection.id, "error", error.message);
      throw error;
    }
    if (error instanceof AtsRateLimitError) {
      throw error;
    }
    throw error;
  }
}

export async function registerAts(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------- the catalogue
  app.get("/api/ats", async (request) => {
    requireSession(request);
    const organisation = org(request);
    const connections = await rows<ConnectionRow>(
      "select * from ats_connections where org_id = $1 and status <> 'revoked' order by created_at",
      [organisation.id],
    );
    return {
      secrets_configured: secretsConfigured(),
      providers: [
        {
          name: "zoho_recruit",
          label: "Zoho Recruit",
          data_centres: ["com", "in", "eu", "com.au", "jp", "ca"],
          fields: ["client_id", "client_secret", "refresh_token", "data_centre"],
        },
      ],
      connections: connections.map(publicConnection),
    };
  });

  // ----------------------------------------------------------------- connect
  const connectBody = z.object({
    client_id: z.string().trim().min(10).max(400),
    client_secret: z.string().trim().min(10).max(400),
    refresh_token: z.string().trim().min(10).max(2000),
    data_centre: z.enum(["com", "in", "eu", "com.au", "jp", "ca"]).default("com"),
    label: z.string().trim().max(80).default("Zoho Recruit"),
  });

  app.post("/api/ats/zoho/connect", async (request, reply) => {
    requireSession(request);
    requireRole("admin")(request);
    if (!secretsConfigured()) throw new SecretKeyMissing();
    const organisation = org(request);
    const body = connectBody.parse(request.body ?? {});

    // Prove the credentials work before storing them: a connection that cannot
    // mint a token is a typo the recruiter can fix now, not an error later.
    const probe = new ZohoRecruitProvider(
      {
        clientId: body.client_id,
        clientSecret: body.client_secret,
        refreshToken: body.refresh_token,
        dc: body.data_centre,
      },
      { accountsBase: process.env.ZOHO_ACCOUNTS_BASE, apiBase: process.env.ZOHO_API_BASE },
    );
    const openings = await probe.listRequisitions();

    const saved = await saveConnection({
      orgId: organisation.id,
      userId: request.sessionUser?.id ?? null,
      provider: "zoho_recruit",
      label: body.label,
      dataCentre: body.data_centre,
      accountDomain: null,
      credentials: {
        clientId: body.client_id,
        clientSecret: body.client_secret,
        refreshToken: body.refresh_token,
      },
    });
    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "ats.connect",
      "ats_connection", saved.id, { provider: saved.provider, data_centre: saved.data_centre });
    reply.status(201);
    return { connection: publicConnection(saved), visible_requisitions: openings.length };
  });

  // -------------------------------------------------------------- disconnect
  app.post("/api/ats/:id/disconnect", async (request) => {
    requireSession(request);
    requireRole("admin")(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    let revoked = false;
    try {
      await providerFor(connection).revoke();
      revoked = true;
    } catch {
      // A provider that will not revoke is not a reason to keep the credential:
      // forgetting it locally is the part that is in our control.
      revoked = false;
    }
    await forgetConnection(connection.id);
    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "ats.disconnect",
      "ats_connection", connection.id, { revoked_at_provider: revoked });
    return { disconnected: true, revoked_at_provider: revoked };
  });

  // ---------------------------------------------------------- requisitions
  app.get("/api/ats/:id/requisitions", async (request) => {
    requireSession(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    const openings = await guard(connection, () => providerFor(connection).listRequisitions());
    await markStatus(connection.id, "connected", null);
    return { requisitions: openings };
  });

  // ---------------------------------------------------------------- import
  const importBody = z.object({
    provider_job_id: z.string().trim().min(1).max(200),
    title: z.string().trim().min(3).max(200).optional(),
    company: z.string().trim().min(1).max(200).optional(),
  });

  app.post("/api/ats/:id/import", async (request, reply) => {
    requireSession(request);
    requireRole("admin", "recruiter")(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    const body = importBody.parse(request.body ?? {});

    // Importing the same opening twice must not create a second requisition.
    const existing = await row<{ job_id: string }>(
      "select job_id from ats_links where connection_id = $1 and provider_job_id = $2",
      [connection.id, body.provider_job_id],
    );
    if (existing) {
      return { job_id: existing.job_id, imported: false };
    }

    const detail = await guard(connection, () => providerFor(connection).getRequisition(body.provider_job_id));
    if (!detail.description || detail.description.length < 80) {
      throw Object.assign(
        new Error(
          "that opening has no usable description in Zoho, so its requirements cannot be analysed; " +
            "paste the job description on the requisition instead",
        ),
        { statusCode: 422 },
      );
    }

    const job = await row<{ id: string }>(
      `insert into jobs (org_id, created_by, title, company, raw_jd, status)
       values ($1, null, $2, $3, $4, 'open') returning id`,
      [
        organisation.id,
        body.title ?? detail.title,
        body.company ?? connection.label,
        detail.description,
      ],
    );
    await linkJob({
      orgId: organisation.id,
      connectionId: connection.id,
      jobId: job!.id,
      providerJobId: detail.id,
      providerTitle: detail.title,
    });
    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "ats.import",
      "job", job!.id, { connection_id: connection.id, provider_job_id: detail.id });

    // Analyse it now, so the requisition is usable the moment it lands.
    try {
      await agents.analyzeJob(job!.id);
    } catch {
      // The import stands even if the intelligence service is cold; the
      // requisition can be analysed from its own page.
    }
    reply.status(201);
    return { job_id: job!.id, imported: true, title: body.title ?? detail.title };
  });

  // ------------------------------------------------------------- shortlist
  const shortlistBody = z.object({
    job_id: z.string().uuid(),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  });

  async function shortlistEntries(orgId: string, jobId: string, limit: number): Promise<ShortlistEntry[]> {
    const ranked = await rows<{
      candidate_id: string;
      full_name: string;
      email: string;
      score: number;
      summary: string;
    }>(
      `select s.candidate_id, c.full_name, c.email, s.score::float8 as score, coalesce(s.summary, '') as summary
         from candidate_scores s
         join candidates c on c.id = s.candidate_id
        where s.job_id = $1 and s.org_id = $2
        order by s.rank nulls last, s.score desc
        limit $3`,
      [jobId, orgId, limit],
    );
    const entries: ShortlistEntry[] = [];
    for (const candidate of ranked) {
      const citations = await rows<{
        quote: string;
        strength: string;
        document_id: string;
        start_offset: number;
        end_offset: number;
      }>(
        `select quote, strength, document_id, start_offset, end_offset
           from evidence where candidate_id = $1
          order by (strength = 'production') desc, confidence desc, start_offset asc, document_id asc limit 3`,
        [candidate.candidate_id],
      );
      entries.push({
        email: candidate.email,
        fullName: candidate.full_name,
        score: candidate.score,
        summary: candidate.summary,
        citations: citations.map((claim) => ({
          quote: claim.quote,
          strength: claim.strength,
          documentId: claim.document_id,
          start: claim.start_offset,
          end: claim.end_offset,
        })),
      });
    }
    return entries;
  }

  app.post("/api/ats/:id/shortlist", async (request) => {
    requireSession(request);
    requireRole("admin", "recruiter")(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    const body = shortlistBody.parse(request.body ?? {});

    const link = await linkForJob(connection.id, body.job_id);
    if (!link) {
      throw Object.assign(
        new Error("this requisition is not linked to an opening in the connected ATS; import it first"),
        { statusCode: 422 },
      );
    }
    const entries = await shortlistEntries(organisation.id, body.job_id, body.limit);
    if (entries.length === 0) {
      throw Object.assign(new Error("no candidate has been scored on this requisition yet"), { statusCode: 422 });
    }

    // The key is derived from who is being pushed and their scores, so pressing
    // the button twice is the same push and a changed shortlist is a new one.
    // The conflict check fingerprints the same fields: a quote that comes back
    // differently ordered is not a different shortlist, and calling it one turns
    // a retry into an error after the customer's ATS already has the push.
    const entriesFingerprint = fingerprint(entries.map((entry) => [entry.email, entry.score]));
    const key = `shortlist:${body.job_id}:${entriesFingerprint.slice(0, 16)}`;
    const claimed = await beginPush({
      orgId: organisation.id,
      connectionId: connection.id,
      kind: "shortlist",
      key,
      fingerprint: entriesFingerprint,
    });
    if (claimed.kind === "conflict") {
      throw Object.assign(
        new Error("this push key was already used for a different shortlist"),
        { statusCode: 409 },
      );
    }
    if (claimed.kind === "replay") {
      return { replayed: true, push_id: claimed.record.id, outcomes: claimed.record.response?.outcomes ?? [] };
    }

    try {
      const outcomes = await guard(connection, () =>
        providerFor(connection).pushShortlist({
          requisitionId: link.provider_job_id,
          idempotencyKey: claimed.record.id,
          entries,
        }),
      );
      await finishPush(claimed.record.id, { ok: true, outcomes });
      await markStatus(connection.id, "connected", null);
      await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "ats.shortlist",
        "ats_push", claimed.record.id, { job_id: body.job_id, candidates: outcomes.length });
      return { replayed: false, push_id: claimed.record.id, outcomes };
    } catch (error) {
      await finishPush(claimed.record.id, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });

  // -------------------------------------------------------------- decision
  const decisionBody = z.object({
    job_id: z.string().uuid(),
    candidate_id: z.string().uuid(),
    decision: z.enum(["shortlist", "hold", "reject"]),
    reason: z.string().trim().max(400).optional(),
  });

  app.post("/api/ats/:id/decision", async (request) => {
    requireSession(request);
    requireRole("admin", "recruiter")(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    const body = decisionBody.parse(request.body ?? {});

    const link = await linkForJob(connection.id, body.job_id);
    if (!link) {
      throw Object.assign(
        new Error("this requisition is not linked to an opening in the connected ATS; import it first"),
        { statusCode: 422 },
      );
    }
    const candidate = await row<{ full_name: string; email: string; score: number | null }>(
      `select c.full_name, c.email, s.score::float8 as score
         from candidates c
         left join candidate_scores s on s.candidate_id = c.id and s.job_id = $2
        where c.id = $1 and c.org_id = $3`,
      [body.candidate_id, body.job_id, organisation.id],
    );
    if (!candidate) throw notFound("candidate");

    const key = `decision:${body.job_id}:${body.candidate_id}:${body.decision}`;
    const claimed = await beginPush({
      orgId: organisation.id,
      connectionId: connection.id,
      kind: "decision",
      key,
      fingerprint: fingerprint({ requisitionId: link.provider_job_id, candidate: candidate.email, decision: body.decision }),
    });
    if (claimed.kind === "conflict") {
      throw Object.assign(new Error("this decision key was already used for a different decision"), { statusCode: 409 });
    }
    if (claimed.kind === "replay") {
      return { replayed: true, push_id: claimed.record.id, outcomes: claimed.record.response?.outcomes ?? [] };
    }

    try {
      const outcome = await guard(connection, () =>
        providerFor(connection).pushDecision({
          requisitionId: link.provider_job_id,
          idempotencyKey: claimed.record.id,
          candidate: { email: candidate.email, fullName: candidate.full_name },
          decision: body.decision,
          reason: body.reason ?? null,
          score: candidate.score,
        }),
      );
      await finishPush(claimed.record.id, { ok: true, outcomes: [outcome] });
      await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "ats.decision",
        "ats_push", claimed.record.id, { job_id: body.job_id, decision: body.decision });
      return { replayed: false, push_id: claimed.record.id, outcomes: [outcome] };
    } catch (error) {
      await finishPush(claimed.record.id, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });

  // ----------------------------------------------------------------- history
  app.get("/api/ats/:id/pushes", async (request) => {
    requireSession(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    return { pushes: await pushHistory(connection.id) };
  });

  // Which local requisitions are linked to this connection, for the settings view.
  app.get("/api/ats/:id/links", async (request) => {
    requireSession(request);
    const { id } = request.params as { id: string };
    const organisation = org(request);
    const connection = await loadConnection(organisation.id, id);
    if (!connection) throw notFound("ATS connection");
    return {
      links: await rows(
        `select l.job_id, l.provider_job_id, l.provider_title, l.synced_at, j.title
           from ats_links l join jobs j on j.id = l.job_id
          where l.connection_id = $1 and l.org_id = $2 order by l.synced_at desc`,
        [connection.id, organisation.id],
      ),
    };
  });
}
