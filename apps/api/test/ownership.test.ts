import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { hashPassword, signSession } from "../src/auth.js";
import { pool, row, rows } from "../src/db.js";

/** Uploaded documents belong to the account that uploaded them.
 *
 * Reads on a shared instance are open, so the erase endpoint is the only way a
 * mis-uploaded CV comes back out. These tests pin who may call it: the uploader
 * and an admin, and nobody else. */

const PASSWORD = "correct-horse-battery-staple";
const stamp = Date.now();
const UPLOADER = `uploader-${stamp}@northwind.example`;
const OTHER = `other-${stamp}@northwind.example`;
const ADMIN = `admin-${stamp}@northwind.example`;

let orgId = "";
const userIds: string[] = [];
const candidateIds: string[] = [];
const app = await buildApp();

async function makeUser(email: string, role: string): Promise<string> {
  const created = await row<{ id: string }>(
    `insert into users (org_id, email, name, role, password_hash)
     values ($1, $2, $3, $4, $5) returning id`,
    [orgId, email, email, role, hashPassword(PASSWORD)],
  );
  userIds.push(created!.id);
  return created!.id;
}

function as(userId: string): { authorization: string } {
  return { authorization: `Bearer ${signSession(userId)}` };
}

function resume(email: string): string {
  return [
    `${email}`,
    "Senior Backend Engineer",
    "Pune, India | 6 years",
    "",
    "Experience",
    "- Built payment services in Java 17 and Spring Boot for 4 years",
    "- Owned PostgreSQL schemas and query performance across three services",
    "- Ran Kafka event flows on Docker and Kubernetes in AWS",
  ].join("\n");
}

async function upload(email: string, headers: Record<string, string>): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/candidates",
    headers,
    payload: { text: resume(email), filename: `${email}.txt`, email },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as { candidate_id: string };
  candidateIds.push(body.candidate_id);
  return body.candidate_id;
}

beforeAll(async () => {
  const org = await row<{ id: string }>("select id from organizations order by created_at limit 1");
  orgId = org!.id;
  await makeUser(UPLOADER, "recruiter");
  await makeUser(OTHER, "recruiter");
  await makeUser(ADMIN, "admin");
});

afterAll(async () => {
  if (candidateIds.length) {
    await rows("delete from candidates where id = any($1::uuid[])", [candidateIds]);
  }
  if (userIds.length) await rows("delete from users where id = any($1::uuid[])", [userIds]);
  await app.close();
  await pool.end();
});

describe("uploaded documents", () => {
  it("records the account that uploaded a candidate", async () => {
    const [uploader] = userIds;
    const candidateId = await upload(UPLOADER, as(uploader));
    const stored = await row<{ uploaded_by_user_id: string; uploaded_by_email: string }>(
      "select uploaded_by_user_id, uploaded_by_email from candidates where id = $1",
      [candidateId],
    );
    expect(stored!.uploaded_by_user_id).toBe(uploader);
    expect(stored!.uploaded_by_email).toBe(UPLOADER);
  });

  it("refuses the erase from a different account", async () => {
    const [uploader, other] = userIds;
    const candidateId = await upload(UPLOADER, as(uploader));
    const response = await app.inject({
      method: "DELETE",
      url: `/api/candidates/${candidateId}`,
      headers: as(other),
    });
    expect(response.statusCode).toBe(403);
    expect(String(response.json().error)).toContain("uploader or an admin");
    const still = await row("select id from candidates where id = $1", [candidateId]);
    expect(still).not.toBeNull();
  });

  it("lets the uploader take it back out", async () => {
    const [uploader] = userIds;
    const candidateId = await upload(UPLOADER, as(uploader));
    const response = await app.inject({
      method: "DELETE",
      url: `/api/candidates/${candidateId}`,
      headers: as(uploader),
    });
    expect(response.statusCode).toBe(204);
    const gone = await row("select id from candidates where id = $1", [candidateId]);
    expect(gone).toBeNull();
    // A link to the erased candidate answers 404, not a server error.
    const bundle = await app.inject({ url: `/api/candidates/${candidateId}` });
    expect(bundle.statusCode).toBe(404);
  });

  it("lets an admin erase what someone else uploaded", async () => {
    const [uploader, , admin] = userIds;
    const candidateId = await upload(UPLOADER, as(uploader));
    const response = await app.inject({
      method: "DELETE",
      url: `/api/candidates/${candidateId}`,
      headers: as(admin),
    });
    expect(response.statusCode).toBe(204);
  });

  it("keeps the seeded pool with the operator, not with an ordinary account", async () => {
    const [, other] = userIds;
    const seeded = await row<{ id: string }>(
      "select id from candidates where uploaded_by_user_id is null order by created_at limit 1",
    );
    expect(seeded).not.toBeNull();
    const response = await app.inject({
      method: "DELETE",
      url: `/api/candidates/${seeded!.id}`,
      headers: as(other),
    });
    expect(response.statusCode).toBe(403);
  });
});
