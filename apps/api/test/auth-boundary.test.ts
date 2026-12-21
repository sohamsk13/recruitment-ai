import { afterAll, describe, expect, it } from "vitest";

/** Every write route must refuse a signed-out caller on a hosted instance.
 *
 * The guard is one global hook, so this test is about the routes rather than the
 * hook: it reads the route table the app actually registered and calls each
 * write. A route added without the guard, or registered on an instance that
 * skips it, shows up here instead of in production.
 */

process.env.NODE_ENV = "production";
process.env.AUTH_SECRET = "auth-boundary-test-secret-0123456789abcdef";
process.env.ATTEST_READ_ONLY = "0";

const { buildApp } = await import("../src/app.js");
const app = await buildApp();

afterAll(async () => {
  await app.close();
});

/** Paths Fastify registered with a method other than GET/HEAD. */
function writeRoutes(): { method: string; url: string }[] {
  const tree = app.printRoutes({ commonPrefix: false });
  const found: { method: string; url: string }[] = [];
  for (const line of tree.split("\n")) {
    const methods = line.match(/\(([A-Z, ]+)\)\s*$/);
    if (!methods) continue;
    const url = line.replace(/[│├└─\s]+/g, " ").trim().split(" ")[0];
    if (!url.startsWith("/")) continue;
    for (const method of methods[1].split(",").map((value) => value.trim())) {
      if (method === "GET" || method === "HEAD" || method === "OPTIONS") continue;
      found.push({ method, url: url.replace(/\/$/, "") });
    }
  }
  return found;
}

describe("auth boundary", () => {
  it("registers write routes at all, so the check below is not vacuous", () => {
    const routes = writeRoutes();
    expect(routes.length).toBeGreaterThan(10);
    expect(routes.some((route) => route.url.includes("/candidates"))).toBe(true);
  });

  it("answers 401 to every write route when no session is presented", async () => {
    const routes = writeRoutes().filter((route) => !route.url.startsWith("/api/auth/"));
    const open: string[] = [];
    for (const route of routes) {
      const url = route.url.replace(/:[A-Za-z_]+/g, "00000000-0000-4000-8000-000000000000");
      const response = await app.inject({
        method: route.method as "POST",
        url,
        payload: {},
      });
      if (response.statusCode !== 401) open.push(`${route.method} ${route.url} -> ${response.statusCode}`);
    }
    expect(open).toEqual([]);
  });

  it("still serves reads without a session", async () => {
    const response = await app.inject({ method: "GET", url: "/api/jobs" });
    expect(response.statusCode).toBe(200);
  });
});
