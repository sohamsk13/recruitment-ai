import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { clearedCookie, hashPassword, readSession, sessionCookie, signSession, verifyPassword } from "../src/auth.js";
import { pool, row, rows } from "../src/db.js";

const PASSWORD = "correct-horse-battery-staple";
const EMAIL = `auth-test-${Date.now()}@northwind.example`;

let orgId = "";
let userId = "";

beforeAll(async () => {
  // The suite makes deliberate failed sign-ins; a leftover lock from an earlier
  // file would turn the 401 this file expects into a 429.
  await rows("delete from login_attempts where ip = '127.0.0.1'");
  const org = await row<{ id: string }>("select id from organizations order by created_at limit 1");
  orgId = org!.id;
  const created = await row<{ id: string }>(
    `insert into users (org_id, email, name, role, password_hash)
     values ($1, $2, 'Auth Test', 'recruiter', $3) returning id`,
    [orgId, EMAIL, hashPassword(PASSWORD)],
  );
  userId = created!.id;
});

afterAll(async () => {
  await rows("delete from login_attempts where lower(email) = lower($1)", [EMAIL]);
  await rows("delete from users where id = $1", [userId]);
  await pool.end();
});

describe("password hashing", () => {
  it("round-trips the right password and rejects the wrong one", () => {
    const stored = hashPassword("hunter2");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("hunter2", stored)).toBe(true);
    expect(verifyPassword("hunter3", stored)).toBe(false);
  });

  it("salts each hash, so the same password hashes differently", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });

  it("refuses a malformed stored hash instead of throwing", () => {
    expect(verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(verifyPassword("anything", "scrypt$1$2$3")).toBe(false);
  });
});

describe("cookie flags", () => {
  // A browser matches a clearing cookie to the one it replaces by name, domain
  // and path, but it will only store the clear when the attributes let that
  // response set a cookie at all. On the hosted instance the session cookie is
  // SameSite=None; Secure, so a Lax clear from the API's own hostname is
  // refused and the session survives a sign out. The two must agree.
  it("clears with the same SameSite and Secure as the cookie it replaces", () => {
    for (const secure of [true, false]) {
      const set = sessionCookie("token", secure);
      const clear = clearedCookie(secure);
      const attribute = (cookie: string) => cookie.split(";").map((part) => part.trim())
        .filter((part) => part.startsWith("SameSite=") || part === "Secure");
      expect(attribute(clear)).toEqual(attribute(set));
      expect(clear).toContain("Max-Age=0");
      expect(clear).toContain("Path=/");
      expect(clear).toContain("HttpOnly");
    }
  });

  it("uses SameSite=None with Secure on a hosted instance, Lax locally", () => {
    const hosted = sessionCookie("token", true);
    expect(hosted).toContain("SameSite=None");
    expect(hosted).toContain("Secure");
    const local = sessionCookie("token", false);
    expect(local).toContain("SameSite=Lax");
    expect(local).not.toContain("Secure");
  });
});

describe("sessions", () => {
  it("signs a token that verifies, and rejects a tampered one", () => {
    const token = signSession(userId);
    expect(readSession(token)).toBe(userId);
    const [payload, mac] = token.split(".");
    expect(readSession(`${payload}.${mac.slice(0, -2)}xx`)).toBeNull();
    expect(readSession("nonsense")).toBeNull();
  });

  it("expires an old token", () => {
    const token = signSession(userId, Date.now() - 1000 * 60 * 60 * 24 * 8);
    expect(readSession(token)).toBeNull();
  });
});

describe("sign-in", () => {
  it("sets an HttpOnly cookie for the right password", async () => {
    const app = await buildApp();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: EMAIL, password: PASSWORD },
      });
      expect(response.statusCode).toBe(200);
      const cookie = String(response.headers["set-cookie"]);
      expect(cookie).toContain("attest_session=");
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Lax");
      expect((response.json() as { user: { email: string } }).user.email).toBe(EMAIL);
    } finally {
      await app.close();
    }
  });

  it("says no to a wrong password without saying which part was wrong", async () => {
    const app = await buildApp();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: EMAIL, password: "wrong" },
      });
      expect(response.statusCode).toBe(401);
      expect((response.json() as { error: string }).error).toBe("email or password is wrong");
    } finally {
      await app.close();
    }
  });

  it("answers the same way for an address that does not exist", async () => {
    const app = await buildApp();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: "nobody@example.com", password: "whatever" },
      });
      expect(response.statusCode).toBe(401);
      expect((response.json() as { error: string }).error).toBe("email or password is wrong");
    } finally {
      await app.close();
    }
  });

  it("locks an address out after repeated failures", async () => {
    const app = await buildApp();
    const email = `lockout-${Date.now()}@northwind.example`;
    try {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { email, password: "wrong" },
        });
        expect(response.statusCode).toBe(401);
      }
      const blocked = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email, password: "wrong" },
      });
      expect(blocked.statusCode).toBe(429);
      await rows("delete from login_attempts where lower(email) = lower($1)", [email]);
    } finally {
      await app.close();
    }
  });
});

describe("the session as a bearer token", () => {
  it("accepts the token from the login response, without a cookie", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? "b".repeat(40);
    const app = await buildApp();
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: EMAIL, password: PASSWORD },
      });
      const token = (login.json() as { token: string }).token;
      expect(token).toBeTruthy();

      const session = await app.inject({
        url: "/api/auth/session",
        headers: { authorization: `Bearer ${token}` },
      });
      expect((session.json() as { user: { email: string } }).user.email).toBe(EMAIL);

      const created = await app.inject({
        method: "POST",
        url: "/api/jobs",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          title: "a requisition written with a bearer token",
          company: "Northwind Labs",
          raw_jd:
            "Senior platform engineer with strong Postgres, Kafka and Python, and five years of backend experience on high volume systems.",
        },
      });
      expect(created.statusCode).toBe(201);
      const id = (created.json() as { id?: string }).id;
      if (id) await rows("delete from jobs where id = $1", [id]);

      const forged = await app.inject({
        method: "POST",
        url: "/api/jobs",
        headers: { authorization: "Bearer not-a-real-token" },
        payload: { title: "nope", company: "x", raw_jd: "y".repeat(90) },
      });
      expect(forged.statusCode).toBe(401);
    } finally {
      process.env.NODE_ENV = previous;
      await app.close();
    }
  });
});

describe("the write gate", () => {
  it("lets a signed-in recruiter write and refuses an anonymous one", async () => {
    const previous = process.env.NODE_ENV;
    const previousSecret = process.env.AUTH_SECRET;
    process.env.NODE_ENV = "production";
    process.env.AUTH_SECRET = "t".repeat(40);
    const app = await buildApp();
    try {
      const anonymous = await app.inject({
        method: "POST",
        url: "/api/auth/logout",
      });
      expect(anonymous.statusCode).toBe(200); // logout is always allowed

      const write = await app.inject({
        method: "POST",
        url: "/api/jobs",
        payload: { title: "blocked" },
      });
      expect(write.statusCode).toBe(401);

      const login = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: EMAIL, password: PASSWORD },
      });
      const cookie = String(login.headers["set-cookie"]).split(";")[0];

      const session = await app.inject({
        url: "/api/auth/session",
        headers: { cookie },
      });
      expect((session.json() as { user: { email: string } }).user.email).toBe(EMAIL);

      const created = await app.inject({
        method: "POST",
        url: "/api/jobs",
        headers: { cookie },
        payload: {
          title: "a requisition from a signed-in recruiter",
          company: "Northwind Labs",
          raw_jd:
            "Senior backend engineer for the payments platform. Requirements: strong Postgres, Kafka and Java 17, plus experience running services on Kubernetes. You will own the reconciliation service end to end.",
        },
      });
      expect(created.statusCode).toBeLessThan(400);
      const jobId = (created.json() as { id?: string }).id;
      if (jobId) await rows("delete from jobs where id = $1", [jobId]);
    } finally {
      process.env.NODE_ENV = previous;
      if (previousSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = previousSecret;
      await app.close();
    }
  });

  it("refuses to start in production without a real secret", async () => {
    const previous = process.env.NODE_ENV;
    const previousSecret = process.env.AUTH_SECRET;
    process.env.NODE_ENV = "production";
    delete process.env.AUTH_SECRET;
    try {
      await expect(buildApp()).rejects.toThrow(/AUTH_SECRET/);
      process.env.AUTH_SECRET = "too-short";
      await expect(buildApp()).rejects.toThrow(/AUTH_SECRET/);
    } finally {
      process.env.NODE_ENV = previous;
      if (previousSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = previousSecret;
    }
  });
});
