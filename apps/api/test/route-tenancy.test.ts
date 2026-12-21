import { afterAll, describe, expect, it } from "vitest";

/** Every route an account can reach must answer as that account's organisation.
 *
 * The mechanism this replaces kept the tenant in async-local storage and fell
 * back to the demo organisation when the store was missing, which turned a
 * plumbing bug into a cross-tenant write. The route table is the thing to test,
 * not one route: each response carries the slug of the organisation that
 * answered, and none of them may be the demo for a signed-in customer.
 */

const stamp = Date.now();
process.env.NODE_ENV = "test";
process.env.AUTH_SECRET = "route-tenancy-secret-0123456789abcdef";

const { buildApp } = await import("../src/app.js");
const { pool, row, rows } = await import("../src/db.js");
const app = await buildApp();

const signupEmail = `route-tenant-${stamp}@example.test`;
let orgId = "";
let token = "";

afterAll(async () => {
  if (orgId) await rows("delete from organizations where id = $1", [orgId]);
  await rows("delete from users where lower(email) = lower($1)", [signupEmail]);
  await app.close();
  await pool.end();
});

/** GET routes the walk calls, with params replaced by a demo id so a handler
 * that forgot to scope returns the demo's data rather than a 404. */
function getRoutes(): string[] {
  const tree = app.printRoutes({ commonPrefix: false });
  const routes: string[] = [];
  for (const line of tree.split("\n")) {
    if (!line.includes("(GET")) continue;
    const url = line.replace(/[│├└─\s]+/g, " ").trim().split(" ")[0];
    if (!url.startsWith("/")) continue;
    if (url.includes("/stream")) continue; // an open event stream never returns
    routes.push(url);
  }
  return routes;
}

describe("route tenancy", () => {
  it("resolves every authenticated route to the caller's organisation", async () => {
    const signup = await app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: {
        company: `Route Tenancy ${stamp}`,
        name: "Route Admin",
        email: signupEmail,
        password: "a-long-enough-password",
      },
    });
    expect(signup.statusCode).toBe(201);
    const body = signup.json() as { token: string; organisation: { id: string; slug: string } };
    token = body.token;
    orgId = body.organisation.id;
    const slug = body.organisation.slug;

    const demo = await row<{ slug: string }>(
      "select slug from organizations where is_demo = true limit 1",
    );
    expect(demo).not.toBeNull();

    const demoCandidate = await row<{ id: string }>(
      "select id from candidates order by created_at limit 1",
    );
    const demoJob = await row<{ id: string }>("select id from jobs order by created_at limit 1");

    const routes = getRoutes();
    expect(routes.length).toBeGreaterThan(10);

    const wrong: string[] = [];
    const leaked: string[] = [];
    for (const route of routes) {
      if (route.startsWith("/api/auth/")) continue;
      const url = route
        .replace(/:[A-Za-z_]+/g, demoCandidate?.id ?? "00000000-0000-4000-8000-000000000000");
      const response = await app.inject({
        url,
        headers: { authorization: `Bearer ${token}` },
      });
      const answeredAs = response.headers["x-attest-org"];
      if (answeredAs !== slug) wrong.push(`${route} -> ${String(answeredAs)}`);
      // A route that answers 404 has returned nothing to leak; the ones that
      // answer must carry the caller's organisation and none of the demo's ids.
      if (response.statusCode !== 200) continue;
      const payload = response.body ?? "";
      if (demoCandidate && payload.includes(demoCandidate.id)) {
        leaked.push(`${route} (${response.statusCode}) leaked a demo candidate`);
      }
      if (demoJob && payload.includes(demoJob.id)) {
        leaked.push(`${route} (${response.statusCode}) leaked a demo requisition`);
      }
    }

    expect(wrong).toEqual([]);
    expect(leaked).toEqual([]);
  });
});
