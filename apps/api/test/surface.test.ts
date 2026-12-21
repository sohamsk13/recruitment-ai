import { afterAll, describe, expect, it } from "vitest";

/** Nothing public may describe the database.
 *
 * GET /api/status was unauthenticated and returned the connection string with
 * the password masked but the user, host and database name readable, which is a
 * map of the deployment for anyone who asks. It is gone, and this keeps it gone.
 */

process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "surface-test-secret-0123456789abcdef";

const { buildApp } = await import("../src/app.js");
const { pool } = await import("../src/db.js");
const app = await buildApp();

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("public surface", () => {
  it("no longer serves a status route", async () => {
    const response = await app.inject({ url: "/api/status" });
    expect(response.statusCode).toBe(404);
  });

  it("health says what is up without describing the deployment", async () => {
    const response = await app.inject({ url: "/api/health" });
    expect(response.statusCode).toBe(200);
    const body = response.body ?? "";
    for (const secret of ["postgres://", "postgresql://", "neon.tech", "DATABASE_URL", "@ep-"]) {
      expect(body.includes(secret)).toBe(false);
    }
    const parsed = response.json() as Record<string, unknown>;
    expect(parsed.database).toBe("up");
    expect(typeof parsed.commit).toBe("string");
  });
});
