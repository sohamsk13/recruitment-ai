import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** The run stream writes its own headers, so the CORS plugin never sees it.
 *
 * Without an access-control-allow-origin the browser blocked the stream from the
 * cockpit's origin and a screening in progress showed nothing until reload.
 */

const WEB = "https://recruitment-ai-web-5umy.onrender.com";
process.env.WEB_ORIGIN = WEB;
process.env.NODE_ENV = "production";
process.env.AUTH_SECRET = "stream-cors-test-secret-0123456789abcdef";
process.env.ATTEST_READ_ONLY = "0";

const { buildApp } = await import("../src/app.js");
const app = await buildApp();

beforeAll(() => undefined);
afterAll(async () => {
  await app.close();
});

describe("event stream", () => {
  it("names the cockpit's origin on the stream response", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/runs/00000000-0000-4000-8000-000000000000/stream",
      headers: { origin: WEB },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(WEB);
    expect(response.headers["content-type"]).toContain("text/event-stream");
  });

  it("does not name an origin that is not allowed", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/runs/00000000-0000-4000-8000-000000000000/stream",
      headers: { origin: "https://evil.example" },
    });
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("reports the deployed commit", async () => {
    const body = (await app.inject({ url: "/api/health" })).json() as { commit?: string };
    expect(typeof body.commit).toBe("string");
    expect(body.commit).not.toBe("");
  });
});
