import { createHash, randomBytes, randomUUID } from "node:crypto";

import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";

import { agents } from "./agents.js";
import {
  assertAuthConfigured,
  clearedCookie,
  hashPassword,
  sessionCookie,
  signSession,
  tokenFrom,
  userForToken,
  verifyPassword,
  type SessionUser,
} from "./auth.js";
import { audit, DATABASE_URL, pool, row, rows } from "./db.js";
import { registerAts } from "./ats/routes.js";
import { registerEvaluation } from "./evaluation.js";
import { registerExtended } from "./extended.js";
import { actorFor, recordUploader } from "./ownership.js";
import { deliverReset, resetDeliveryConfigured } from "./mail.js";
import { missingOrg, type OrgContext } from "./request-org.js";
import { take as takeRateLimit } from "./rate-limit.js";
import { requireRole } from "./roles.js";
import { assertPlainText, retentionHours } from "./uploads.js";

declare module "fastify" {
  interface FastifyRequest {
    sessionUser: SessionUser | null;
    org: OrgContext | null;
  }
}

const DEFAULT_ORG = process.env.ATTEST_ORG_SLUG ?? "northwind";
const DEMO_ACTOR = process.env.ATTEST_RECRUITER_EMAIL ?? "asha.rao@northwind.example";

type Org = { id: string; name: string; slug: string };

/** The organisation this request belongs to, resolved before the handler ran and
 * attached to the request. A handler that has none is a plumbing bug and says so
 * rather than quietly answering as the demo organisation. */
function org(request: { org: OrgContext | null }): Org {
  if (!request.org) throw missingOrg();
  return { id: request.org.id, name: request.org.name, slug: request.org.slug };
}

export async function orgForRequest(
  user: { org_id: string } | null,
): Promise<OrgContext> {
  const found = user
    ? await row<OrgContext>(
        "select id, name, slug, is_demo, retention_days from organizations where id = $1",
        [user.org_id],
      )
    : await row<OrgContext>(
        "select id, name, slug, is_demo, retention_days from organizations where slug = $1",
        [DEFAULT_ORG],
      );
  if (!found) throw new Error("organisation not found for this request");
  return found;
}

async function recruiter(
  request: { sessionUser: SessionUser | null },
): Promise<{ id: string; name: string; email: string; role: string }> {
  // The signed-in account is the recruiter of record; anonymous writes do not
  // reach here, so the fallback is the seeded demo recruiter.
  const user = request.sessionUser;
  if (user) {
    const existing = await row<{ id: string; name: string; email: string; role: string }>(
      "select id, name, email, role from recruiters where lower(email) = lower($1) and org_id = $2",
      [user.email, user.org_id],
    );
    if (existing) return existing;
    const created = await row<{ id: string; name: string; email: string; role: string }>(
      `insert into recruiters (org_id, name, email, role) values ($1, $2, $3, $4)
       returning id, name, email, role`,
      [user.org_id, user.name, user.email, user.role],
    );
    return created!;
  }
  const found = await row<{ id: string; name: string; email: string; role: string }>(
    "select id, name, email, role from recruiters where email = $1",
    [DEMO_ACTOR],
  );
  if (!found) throw new Error(`recruiter ${DEMO_ACTOR} is not seeded`);
  return found;
}

const JOB_COLUMNS = `j.id, j.title, j.company, j.location, j.work_mode, j.seniority,
  j.status, j.min_years, j.max_years, j.salary_min_lpa, j.salary_max_lpa,
  j.raw_jd, j.created_at, j.analyzed_at`;

export async function buildApp(): Promise<FastifyInstance> {
  // Fails before the first request rather than at the first sign-in.
  assertAuthConfigured();
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "warn" },
    // One id per request, carried in the log line, echoed to the caller and
    // forwarded to the agents service, so a request can be followed across both
    // processes and back out to whoever reported the problem.
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      return typeof incoming === "string" && incoming.length <= 100 ? incoming : randomUUID();
    },
  });

  // The cockpit is served from another origin, so it sends a cookie: the API has
  // to name its origins rather than reflect any caller. WEB_ORIGIN is a
  // comma-separated list; localhost is always allowed so `npm run dev` works.
  const allowedOrigins = (process.env.WEB_ORIGIN ?? "")
    .split(",")
    .map((value) => value.trim().replace(/\/$/, ""))
    .filter(Boolean);
  // One allowlist, used by the CORS plugin and by the event stream, which writes
  // its own headers and so never sees the plugin's.
  const originAllowed = (origin: string | undefined): boolean => {
    if (!origin) return true;
    if (allowedOrigins.length === 0) return true;
    if (allowedOrigins.includes(origin.replace(/\/$/, ""))) return true;
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  };
  await app.register(cors, {
    credentials: true,
    origin: (origin, callback) => callback(null, originAllowed(origin)),
  });

  app.decorateRequest("sessionUser", null);

  // Reads are public: the demo link has to work for anyone. Writes need a
  // session, except in the explicit demo mode where nothing may write at all.
  const hosted = process.env.NODE_ENV === "production";
  const demoFlag = (process.env.ATTEST_READ_ONLY ?? "").toLowerCase();
  const demoOnly = /^(1|true|yes)$/.test(demoFlag);
  if (hosted && allowedOrigins.length === 0) {
    app.log.warn("WEB_ORIGIN is not set: any origin may call this API with credentials");
  }

  // Resolve the account first, then the organisation it belongs to, and run the
  // rest of the request inside that organisation. done() is called inside the
  // scope, so every handler and query below sees the same tenant.
  app.addHook("onRequest", async (request) => {
    request.sessionUser = await userForToken(tokenFrom(request)).catch(() => null);
  });

  // Resolved once, attached to the request, read by every handler. An account
  // always gets its own organisation; an anonymous visitor gets the public demo,
  // and only for a read, because reading the demo is all the link is for.
  app.addHook("preHandler", async (request, reply) => {
    reply.header("x-request-id", request.id);
    if (request.sessionUser) {
      request.org = await orgForRequest(request.sessionUser);
      // Which tenant answered is worth being able to see from outside: it is
      // what the isolation test asserts on, and what an operator checks when a
      // request comes back with the wrong data.
      reply.header("x-attest-org", request.org.slug);
      return;
    }
    // A hosted instance never lets an anonymous write reach the demo tenant;
    // a laptop run does, which is how the local stack and the tests work.
    const isRead = ["GET", "HEAD", "OPTIONS"].includes(request.method);
    request.org = isRead || !hosted ? await orgForRequest(null) : null;
  });

  // Logs carry the request id and the tenant; writes are counted per tenant.
  app.addHook("preHandler", async (request, reply) => {
    const isWrite = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (!isWrite) return;
    if (request.url.startsWith("/api/auth/")) return;
    const key = request.org ? `org:${request.org.id}` : `ip:${request.ip}`;
    const result = takeRateLimit(key);
    if (!result.allowed) {
      reply.header("retry-after", String(result.retryAfterSeconds));
      return reply.status(429).send({
        error: "too many writes for this workspace; try again shortly",
        retry_after_seconds: result.retryAfterSeconds,
      });
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
    if (request.url.startsWith("/api/auth/")) return;
    if (demoOnly) {
      return reply.status(403).send({
        error:
          "this instance is a read-only demo over synthetic candidates; writes are disabled",
        mode: "demo",
      });
    }
    if (request.sessionUser) return;
    if (!hosted) return; // local development writes without an account, as before
    return reply.status(401).send({
      error: "sign in to make changes on this instance",
      mode: "auth_required",
    });
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.status(400).send({ error: "invalid request", issues: error.issues });
    }
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) {
      // One structured line per failure, carrying the id the caller was given, so
      // a report can be traced to this exact request. Forwarded to an error sink
      // when one is configured; the log line is always there.
      const entry = {
        level: "error",
        request_id: request.id,
        method: request.method,
        route: request.url,
        org: request.org?.slug ?? null,
        user: request.sessionUser?.email ?? null,
        message: error.message,
        stack: error.stack?.split("\n").slice(0, 6).join("\n") ?? null,
      };
      request.log.error(entry, "request failed");
      const sink = process.env.ERROR_WEBHOOK_URL;
      if (sink) {
        void fetch(sink, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(entry),
        }).catch(() => undefined);
      }
    }
    reply.status(status).send({ error: error.message, request_id: request.id });
  });

  // ------------------------------------------------------------------ auth
  const credentials = z.object({
    email: z.string().trim().min(3).max(200),
    password: z.string().min(1).max(400),
  });

  const publicUser = (user: SessionUser) => ({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });

  app.post("/api/auth/login", async (request, reply) => {
    const body = credentials.parse(request.body ?? {});
    const failures = await row<{ n: number }>(
      `select count(*)::int as n from login_attempts
       where lower(email) = lower($1) and ok = false
         and created_at > now() - interval '15 minutes'`,
      [body.email],
    );
    if ((failures?.n ?? 0) >= 8) {
      return reply
        .status(429)
        .send({ error: "too many attempts for this address; wait a few minutes" });
    }
    const found = await row<SessionUser & { password_hash: string }>(
      `select id, email, name, role, org_id, password_hash from users
       where lower(email) = lower($1) and disabled_at is null`,
      [body.email],
    );
    // Hash even when the address is unknown, so a wrong address and a wrong
    // password take the same time to answer.
    const ok = verifyPassword(body.password, found?.password_hash ?? hashPassword("no-such-user"));
    await rows("insert into login_attempts (email, ip, ok) values ($1, $2, $3)", [
      body.email,
      request.ip,
      Boolean(ok && found),
    ]);
    if (!found || !ok) {
      return reply.status(401).send({ error: "email or password is wrong" });
    }
    await rows("update users set last_login_at = now() where id = $1", [found.id]);
    const token = signSession(found.id);
    reply.header("set-cookie", sessionCookie(token, hosted));
    // Also handed back in the body: the cockpit keeps it and sends it as a
    // bearer token, which does not depend on the browser accepting a
    // third-party cookie for the API's hostname.
    return { user: publicUser(found), token };
  });

  // ------------------------------------------------------------- sign-up
  const signupBody = z.object({
    company: z.string().trim().min(2).max(120),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(200),
    password: z.string().min(10).max(400),
  });

  function slugify(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "workspace";
  }

  app.post("/api/auth/signup", async (request, reply) => {
    const body = signupBody.parse(request.body ?? {});
    const taken = await row<{ id: string }>(
      "select id from users where lower(email) = lower($1)",
      [body.email],
    );
    if (taken) {
      throw Object.assign(new Error("that email already has an account"), { statusCode: 409 });
    }
    // A slug is a public name for a tenant, so two companies called the same
    // thing get distinct ones rather than sharing a workspace.
    const base = slugify(body.company);
    let slug = base;
    for (let attempt = 1; attempt < 50; attempt += 1) {
      const clash = await row<{ id: string }>("select id from organizations where slug = $1", [slug]);
      if (!clash) break;
      slug = `${base}-${attempt + 1}`;
    }
    const organisation = await row<{ id: string; name: string }>(
      "insert into organizations (name, slug) values ($1, $2) returning id, name",
      [body.company, slug],
    );
    const created = await row<{ id: string; email: string; name: string; role: string; org_id: string }>(
      `insert into users (org_id, email, name, role, password_hash)
       values ($1, $2, $3, 'admin', $4)
       returning id, email, name, role, org_id`,
      [organisation!.id, body.email, body.name, hashPassword(body.password)],
    );
    const token = signSession(created!.id);
    reply.header("set-cookie", sessionCookie(token, hosted));
    reply.status(201);
    return {
      user: { id: created!.id, email: created!.email, name: created!.name, role: created!.role },
      organisation: { id: organisation!.id, name: organisation!.name, slug },
      token,
    };
  });

  // ------------------------------------------------------- password reset
  // A reset request answers the same way whether or not the address exists, so
  // the endpoint cannot be used to find out who has an account here.
  app.post("/api/auth/reset/request", async (request, reply) => {
    const body = z.object({ email: z.string().trim().email().max(200) }).parse(request.body ?? {});
    if (!resetDeliveryConfigured()) {
      throw Object.assign(
        new Error("password reset is not configured on this instance"),
        { statusCode: 503 },
      );
    }
    const user = await row<{ id: string; email: string }>(
      "select id, email from users where lower(email) = lower($1) and disabled_at is null",
      [body.email],
    );
    if (user) {
      const token = randomBytes(32).toString("base64url");
      const hash = createHash("sha256").update(token).digest("hex");
      await rows(
        `insert into password_resets (user_id, token_hash, expires_at)
         values ($1, $2, now() + interval '1 hour')`,
        [user.id, hash],
      );
      const link = `${process.env.WEB_ORIGIN?.split(",")[0] ?? "http://localhost:5173"}/login?reset=${token}`;
      await deliverReset({
        to: user.email,
        subject: "Reset your Attest password",
        text: `Someone asked to reset the password for this account. If it was you, open ${link} within the hour. If not, ignore this message.`,
      });
    }
    reply.status(202);
    return { accepted: true };
  });

  app.post("/api/auth/reset/confirm", async (request) => {
    const body = z
      .object({
        token: z.string().min(20).max(200),
        password: z.string().min(10).max(400),
      })
      .parse(request.body ?? {});
    const hash = createHash("sha256").update(body.token).digest("hex");
    const reset = await row<{ id: string; user_id: string }>(
      `select id, user_id from password_resets
        where token_hash = $1 and used_at is null and expires_at > now()`,
      [hash],
    );
    if (!reset) {
      throw Object.assign(new Error("that reset link is not valid or has expired"), {
        statusCode: 400,
      });
    }
    await rows("update users set password_hash = $1, updated_at = now() where id = $2", [
      hashPassword(body.password),
      reset.user_id,
    ]);
    await rows("update password_resets set used_at = now() where id = $1", [reset.id]);
    return { reset: true };
  });

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.header("set-cookie", clearedCookie(hosted));
    return { ok: true };
  });

  app.get("/api/auth/session", async (request) => {
    return {
      user: request.sessionUser ? publicUser(request.sessionUser) : null,
      read_only: demoOnly,
      requires_auth: !demoOnly,
      // The cockpit states the retention window from this number, so the notice
      // cannot drift from what the sweep actually does. Null means this
      // organisation keeps what it uploads.
      upload_retention_hours: retentionHours(request.org?.retention_days ?? null),
    };
  });

  // Liveness: is this process answering? It says nothing about dependencies, so
  // a platform restart check cannot take a healthy process out of service
  // because the database is briefly unreachable.
  app.get("/api/health", async () => {
    const database = await row<{ ok: number }>("select 1 as ok").then(() => "up").catch(() => "down");
    let intelligence = "down";
    try {
      intelligence = (await agents.health()).status as string;
    } catch {
      intelligence = "down";
    }
    return {
      api: "up",
      database,
      intelligence,
      version: "1.0.0",
      // Render exports the deployed commit; without it a deploy can only be
      // inferred from a restart, which is not the same thing.
      commit: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT ?? "unknown",
      read_only: demoOnly,
      auth_required: !demoOnly,
    };
  });

  // Readiness: can this instance actually serve a request? 503 when a dependency
  // it needs is down, so a load balancer stops sending traffic here without the
  // process being restarted.
  app.get("/api/ready", async (_request, reply) => {
    const database = await row<{ ok: number }>("select 1 as ok").then(() => "up").catch(() => "down");
    let intelligence = "down";
    try {
      intelligence = ((await agents.health()) as { status?: string }).status ?? "down";
    } catch {
      intelligence = "down";
    }
    const ready = database === "up" && intelligence === "ok";
    reply.status(ready ? 200 : 503);
    return { ready, database, intelligence, commit: process.env.RENDER_GIT_COMMIT ?? "unknown" };
  });

  app.get("/api/me", async (request) => {
    const organisation = org(request);
    const person = await recruiter(request);
    return { ...person, organization: organisation };
  });

  // ---------------------------------------------------------------- jobs
  app.get("/api/jobs", async (request) => {
    const organisation = await org(request);
    return rows(
      `select ${JOB_COLUMNS},
         (select count(*) from competencies c where c.job_id = j.id)::int as competencies,
         (select count(*) from competencies c where c.job_id = j.id and c.requirement = 'must')::int as musts,
         (select count(*) from candidate_scores s where s.job_id = j.id)::int as scored,
         (select count(*) from v_current_stage st
            where st.job_id = j.id and st.stage = 'shortlisted')::int as shortlisted,
         (select count(*) from v_latest_decisions d where d.job_id = j.id and d.decision = 'reject')::int as rejected,
         (select round(avg(s.score), 1) from candidate_scores s where s.job_id = j.id) as avg_score,
         (select count(*) from evidence e where e.org_id = j.org_id)::int as pool_claims
       from jobs j where j.org_id = $1 order by j.created_at desc`,
      [organisation.id],
    );
  });

  const jobInput = z.object({
    title: z.string().min(3),
    company: z.string().min(1).default("Northwind Labs"),
    location: z.string().optional(),
    work_mode: z.enum(["onsite", "hybrid", "remote"]).optional(),
    salary_min_lpa: z.number().optional(),
    salary_max_lpa: z.number().optional(),
    raw_jd: z.string().min(80),
  });

  app.post("/api/jobs", async (request, reply) => {
    const input = jobInput.parse(request.body);
    const organisation = org(request);
    const person = await recruiter(request);
    const created = await row<{ id: string }>(
      `insert into jobs (org_id, created_by, title, company, location, work_mode,
                         salary_min_lpa, salary_max_lpa, raw_jd)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [organisation.id, person.id, input.title, input.company, input.location ?? null,
       input.work_mode ?? null, input.salary_min_lpa ?? null, input.salary_max_lpa ?? null,
       input.raw_jd],
    );
    await audit(organisation.id, `recruiter:${person.email}`, "job.create", "job",
      created!.id, { title: input.title });
    reply.status(201);
    return { id: created!.id };
  });

  app.get("/api/jobs/:id", async (request) => {
    const { id } = request.params as { id: string };
    const organisation = await org(request);
    const job = await row(`select ${JOB_COLUMNS} from jobs j where j.id = $1 and j.org_id = $2`, [
      id,
      organisation.id,
    ]);
    if (!job) throw Object.assign(new Error("job not found"), { statusCode: 404 });
    const competencies = await rows(
      `select id, slug, name, category, requirement, weight, rationale, jd_quote,
              jd_start, jd_end
       from competencies where job_id = $1
       order by (requirement = 'must') desc, weight desc, name`,
      [id],
    );
    const runs = await rows(
      `select id, status, node, engine, steps, candidates_total, candidates_done,
              tokens, cost_usd, error, started_at, finished_at, created_at
       from agent_runs where job_id = $1 order by created_at desc limit 5`,
      [id],
    );
    return { job, competencies, runs };
  });

  app.post("/api/jobs/:id/analyze", async (request) => {
    const { id } = request.params as { id: string };
    const organisation = await org(request);
    const result = await agents.analyzeJob(id);
    await audit(organisation.id, "agent:jd-analysis", "job.analyze", "job", id,
      { competencies: (result.competencies as unknown[]).length });
    return result;
  });

  app.patch("/api/competencies/:id", async (request) => {
    requireRole("admin", "recruiter")(request);
    const { id } = request.params as { id: string };
    const input = z
      .object({
        weight: z.number().min(0.1).max(10).optional(),
        requirement: z.enum(["must", "nice"]).optional(),
      })
      .refine((value) => value.weight !== undefined || value.requirement !== undefined, {
        message: "nothing to update",
      })
      .parse(request.body);
    const organisation = await org(request);
    const updated = await row(
      `update competencies set
         weight = coalesce($2, weight),
         requirement = coalesce($3, requirement)
       where id = $1
       returning id, job_id, slug, name, requirement, weight`,
      [id, input.weight ?? null, input.requirement ?? null],
    );
    if (!updated) throw Object.assign(new Error("competency not found"), { statusCode: 404 });
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, "competency.update", "competency",
      id, input);
    return updated;
  });

  app.post("/api/competencies", async (request, reply) => {
    requireRole("admin", "recruiter")(request);
    const input = z
      .object({
        job_id: z.string().uuid(),
        name: z.string().min(1),
        slug: z.string().min(1),
        category: z.string().default("other"),
        requirement: z.enum(["must", "nice"]).default("must"),
        weight: z.number().min(0.1).max(10).default(1),
      })
      .parse(request.body);
    const organisation = await org(request);
    const created = await row(
      `insert into competencies (job_id, name, slug, category, requirement, weight, rationale)
       values ($1, $2, $3, $4, $5, $6, 'Added by the recruiter')
       on conflict (job_id, slug) do update set weight = excluded.weight,
         requirement = excluded.requirement
       returning id, job_id, slug, name, requirement, weight`,
      [input.job_id, input.name, input.slug, input.category, input.requirement, input.weight],
    );
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, "competency.create", "competency",
      (created as { id: string }).id, input);
    reply.status(201);
    return created;
  });

  app.delete("/api/competencies/:id", async (request, reply) => {
    requireRole("admin", "recruiter")(request);
    const { id } = request.params as { id: string };
    const organisation = await org(request);
    await rows("delete from competencies where id = $1", [id]);
    await audit(organisation.id, `recruiter:${DEMO_ACTOR}`, "competency.delete", "competency", id);
    reply.status(204);
    return null;
  });

  // ---------------------------------------------------------------- screening
  app.get("/api/jobs/:id/ranked", async (request) => {
    const { id } = request.params as { id: string };
    // An empty or malformed id used to reach Postgres and come back as a 500.
    if (!z.string().uuid().safeParse(id).success) {
      throw Object.assign(new Error("invalid requisition id"), { statusCode: 400 });
    }
    const organisation = org(request);
    const owned = await row("select id from jobs where id = $1 and org_id = $2", [
      id,
      organisation.id,
    ]);
    if (!owned) throw Object.assign(new Error("job not found"), { statusCode: 404 });
    return rows(
      `select candidate_id, full_name, headline, location, years_experience, current_company,
              score, rank, blocked, must_coverage, evidence_count, summary, coverage, gaps,
              counterfactuals, decision, computed_at
       from v_ranked_candidates where job_id = $1 order by rank nulls last`,
      [id],
    );
  });

  app.post("/api/jobs/:id/screen", async (request) => {
    const { id } = request.params as { id: string };
    const input = z.object({ candidate_ids: z.array(z.string().uuid()).optional() }).parse(request.body ?? {});
    const organisation = await org(request);
    const run = await agents.screen(id, input.candidate_ids, organisation.id,
      { requestId: request.id, orgSlug: organisation.slug });
    await audit(organisation.id, "agent:screening", "run.create", "job", id,
      { run_id: run.run_id });
    return run;
  });

  app.get("/api/jobs/:id/rediscover", async (request) => {
    const { id } = request.params as { id: string };
    return agents.rediscover(id);
  });

  app.get("/api/runs/:id", async (request) => {
    const { id } = request.params as { id: string };
    const run = await row(
      `select id, job_id, kind, status, node, engine, steps, checkpoint, candidates_total,
              candidates_done, tokens, cost_usd, error, started_at, finished_at, created_at
       from agent_runs where id = $1`,
      [id],
    );
    if (!run) throw Object.assign(new Error("run not found"), { statusCode: 404 });
    return run;
  });

  app.post("/api/runs/:id/resume", async (request) => {
    const { id } = request.params as { id: string };
    return agents.resumeRun(id);
  });

  app.get("/api/runs/:id/stream", async (request, reply) => {
    const { id } = request.params as { id: string };
    // This route writes raw headers, so the CORS plugin never touches it. Without
    // these the browser blocked the stream outright and a running screening
    // showed no progress until the page was reloaded.
    const origin = request.headers.origin;
    const cors: Record<string, string> =
      origin && originAllowed(origin)
        ? {
            "access-control-allow-origin": origin,
            "access-control-allow-credentials": "true",
            vary: "origin",
          }
        : {};
    reply.raw.writeHead(200, {
      ...cors,
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    let lastSteps = -1;
    let lastDone = -1;
    let closed = false;
    const finish = () => {
      if (!closed) {
        closed = true;
        clearInterval(timer);
        reply.raw.end();
      }
    };
    const timer = setInterval(async () => {
      try {
        const run = await row<Record<string, unknown>>(
          `select id, status, node, steps, candidates_total, candidates_done, tokens,
                  cost_usd, error, started_at, finished_at
           from agent_runs where id = $1`,
          [id],
        );
        if (!run) {
          reply.raw.write(`event: error\ndata: {"error":"run not found"}\n\n`);
          finish();
          return;
        }
        const steps = (run.steps as unknown[]) ?? [];
        const done = Number(run.candidates_done ?? 0);
        if (steps.length !== lastSteps || done !== lastDone) {
          lastSteps = steps.length;
          lastDone = done;
          reply.raw.write(`data: ${JSON.stringify({ type: "run", ...run })}\n\n`);
        }
        if (["succeeded", "failed", "paused"].includes(String(run.status))) finish();
      } catch (error) {
        reply.raw.write(`event: error\ndata: ${JSON.stringify({ error: String(error) })}\n\n`);
        finish();
      }
    }, 400);
    request.raw.on("close", () => {
      closed = true;
      clearInterval(timer);
    });
    return reply;
  });

  // ---------------------------------------------------------------- candidates
  app.get("/api/candidates/:id", async (request) => {
    const { id } = request.params as { id: string };
    const { job_id: jobId } = request.query as { job_id?: string };
    const organisation = org(request);
    return agents.candidate(id, jobId, organisation.id,
      { requestId: request.id, orgSlug: organisation.slug });
  });

  app.post("/api/candidates", async (request, reply) => {
    const input = z
      .object({
        text: z.string().min(80),
        filename: z.string().optional(),
        mime_type: z.string().optional(),
        full_name: z.string().optional(),
        email: z.string().email().optional(),
      })
      .parse(request.body);
    // The ingest path reads plain text and nothing else, so a PDF or an image is
    // refused here rather than stored as mojibake.
    assertPlainText(input);
    const organisation = await org(request);
    const result = await agents.ingest({ ...input, org_slug: organisation.slug },
      { requestId: request.id, orgSlug: organisation.slug });
    // The account that uploaded it is the account that can take it back out.
    await recordUploader(String(result.candidate_id), request.sessionUser, Boolean(result.duplicate));
    await audit(organisation.id, actorFor(request.sessionUser, DEMO_ACTOR), "candidate.ingest", "candidate",
      String(result.candidate_id), { evidence: result.evidence_count });
    reply.status(201);
    return result;
  });

  app.get("/api/search", async (request) => {
    const { q, k } = request.query as { q?: string; k?: string };
    if (!q || !q.trim()) throw Object.assign(new Error("query is required"), { statusCode: 422 });
    const organisation = org(request);
    return agents.search(q, Number(k ?? 8), organisation.id,
      { requestId: request.id, orgSlug: organisation.slug });
  });

  // ---------------------------------------------------------------- decisions
  app.post("/api/jobs/:id/decisions", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = z
      .object({
        candidate_id: z.string().uuid(),
        decision: z.enum(["shortlist", "hold", "reject"]),
        reason_code: z.string().max(60).optional(),
        note: z.string().max(2000).optional(),
      })
      .parse(request.body);
    const organisation = org(request);
    const person = await recruiter(request);
    const created = await row<{ id: string }>(
      `insert into triage_decisions (org_id, job_id, candidate_id, recruiter_id, decision,
                                     reason_code, note)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [organisation.id, id, input.candidate_id, person.id, input.decision,
       input.reason_code ?? null, input.note ?? null],
    );
    await audit(organisation.id, `recruiter:${person.email}`, `decision.${input.decision}`,
      "candidate", input.candidate_id, { job_id: id, reason_code: input.reason_code ?? null });
    reply.status(201);
    return created;
  });

  app.get("/api/jobs/:id/decisions", async (request) => {
    const { id } = request.params as { id: string };
    return rows(
      `select d.id, d.decision, d.reason_code, d.note, d.created_at,
              c.full_name, r.name as recruiter
       from triage_decisions d
       join candidates c on c.id = d.candidate_id
       left join recruiters r on r.id = d.recruiter_id
       where d.job_id = $1 order by d.created_at desc limit 50`,
      [id],
    );
  });

  app.get("/api/audit", async (request) => {
    const organisation = await org(request);
    const { limit } = request.query as { limit?: string };
    return rows(
      `select a.id, a.actor, a.action, a.entity_type, a.entity_id, a.payload, a.created_at,
              j.title as job_title
       from audit_log a
       left join jobs j on j.id = a.entity_id and a.entity_type = 'job'
       where a.org_id = $1 order by a.created_at desc limit $2`,
      [organisation.id, Math.min(Number(limit ?? 60), 200)],
    );
  });

  app.get("/api/stats", async (request) => {
    const organisation = await org(request);
    const summary = await row(
      `select
         (select count(*) from candidates where org_id = $1)::int as candidates,
         (select count(*) from evidence where org_id = $1)::int as claims,
         (select count(*) from documents d join candidates c on c.id = d.candidate_id
            where c.org_id = $1)::int as documents,
         (select count(*) from document_chunks ch join candidates c on c.id = ch.candidate_id
            where c.org_id = $1)::int as chunks,
         (select count(*) from v_evidence_integrity)::int as mismatched_citations,
         (select count(*) from agent_runs where org_id = $1)::int as runs,
         (select coalesce(sum(tokens), 0) from agent_runs where org_id = $1)::int as tokens`,
      [organisation.id],
    );
    const byStrength = await rows(
      `select strength, count(*)::int as n from evidence where org_id = $1 group by strength
       order by n desc`,
      [organisation.id],
    );
    return { ...summary, by_strength: byStrength };
  });

  await registerExtended(app);
  await registerEvaluation(app);
  await registerAts(app);

  return app;
}
