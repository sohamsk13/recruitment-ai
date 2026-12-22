/** Reading and writing ATS connections, and remembering every push.
 *
 * The rule this file enforces: a push is identified by a key, and the key is
 * written before the provider is called. A retry with the same key replays the
 * recorded outcome rather than pushing again, and the same key with a different
 * request is refused, because that is a caller bug and not a retry.
 */

import { createHash } from "node:crypto";

import { row, rows } from "../db.js";
import { open, seal } from "./crypto.js";
import type { AtsProviderName, PushOutcome } from "./provider.js";

export type ConnectionRow = {
  id: string;
  org_id: string;
  provider: AtsProviderName;
  label: string;
  credentials_ciphertext: string;
  credentials_iv: string;
  credentials_tag: string;
  data_centre: string;
  account_domain: string | null;
  status: "connected" | "error" | "revoked";
  last_error: string | null;
  connected_by: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
};

export type StoredCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

/** What a route may return: no credential, no ciphertext, no iv, no tag. */
export type PublicConnection = {
  id: string;
  provider: AtsProviderName;
  label: string;
  data_centre: string;
  account_domain: string | null;
  status: ConnectionRow["status"];
  last_error: string | null;
  connected_at: string;
  last_checked_at: string | null;
};

export function publicConnection(connection: ConnectionRow): PublicConnection {
  return {
    id: connection.id,
    provider: connection.provider,
    label: connection.label,
    data_centre: connection.data_centre,
    account_domain: connection.account_domain,
    status: connection.status,
    last_error: connection.last_error,
    connected_at: connection.created_at,
    last_checked_at: connection.last_checked_at,
  };
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function saveConnection(input: {
  orgId: string;
  userId: string | null;
  provider: AtsProviderName;
  label: string;
  dataCentre: string;
  accountDomain: string | null;
  credentials: StoredCredentials;
}): Promise<ConnectionRow> {
  const sealed = seal(input.credentials);
  const saved = await row<ConnectionRow>(
    `insert into ats_connections
       (org_id, provider, label, credentials_ciphertext, credentials_iv, credentials_tag,
        data_centre, account_domain, status, connected_by, last_checked_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'connected', $9, now())
     on conflict (org_id, provider) do update set
       label = excluded.label,
       credentials_ciphertext = excluded.credentials_ciphertext,
       credentials_iv = excluded.credentials_iv,
       credentials_tag = excluded.credentials_tag,
       data_centre = excluded.data_centre,
       account_domain = excluded.account_domain,
       status = 'connected',
       last_error = null,
       connected_by = excluded.connected_by,
       updated_at = now()
     returning *`,
    [
      input.orgId, input.provider, input.label, sealed.ciphertext, sealed.iv, sealed.tag,
      input.dataCentre, input.accountDomain, input.userId,
    ],
  );
  return saved!;
}

export async function loadConnection(orgId: string, id: string): Promise<ConnectionRow | null> {
  return row<ConnectionRow>(
    "select * from ats_connections where id = $1 and org_id = $2",
    [id, orgId],
  );
}

export async function loadByProvider(orgId: string, provider: AtsProviderName): Promise<ConnectionRow | null> {
  return row<ConnectionRow>(
    "select * from ats_connections where org_id = $1 and provider = $2",
    [orgId, provider],
  );
}

export function credentialsOf(connection: ConnectionRow): StoredCredentials {
  return open<StoredCredentials>({
    ciphertext: connection.credentials_ciphertext,
    iv: connection.credentials_iv,
    tag: connection.credentials_tag,
  });
}

export async function replaceCredentials(
  connectionId: string,
  credentials: StoredCredentials,
): Promise<void> {
  // Zoho rotates a refresh token on refresh. Losing the new one would break the
  // connection at the next hour, so it is written back immediately.
  const sealed = seal(credentials);
  await rows(
    `update ats_connections
        set credentials_ciphertext = $2, credentials_iv = $3, credentials_tag = $4, updated_at = now()
      where id = $1`,
    [connectionId, sealed.ciphertext, sealed.iv, sealed.tag],
  );
}

export async function markStatus(
  connectionId: string,
  status: ConnectionRow["status"],
  error: string | null,
): Promise<void> {
  await rows(
    "update ats_connections set status = $2, last_error = $3, last_checked_at = now(), updated_at = now() where id = $1",
    [connectionId, status, error],
  );
}

export async function forgetConnection(connectionId: string): Promise<void> {
  // Revoked, not deleted: the audit trail of a push that happened is still the
  // tenant's record, and the credentials are gone with the row's ciphertext.
  await rows(
    `update ats_connections
        set status = 'revoked', credentials_ciphertext = '', credentials_iv = '',
            credentials_tag = '', updated_at = now()
      where id = $1`,
    [connectionId],
  );
}

export async function linkJob(input: {
  orgId: string;
  connectionId: string;
  jobId: string;
  providerJobId: string;
  providerTitle: string;
}): Promise<void> {
  await rows(
    `insert into ats_links (org_id, connection_id, job_id, provider_job_id, provider_title)
     values ($1, $2, $3, $4, $5)
     on conflict (connection_id, job_id) do update set
       provider_job_id = excluded.provider_job_id,
       provider_title = excluded.provider_title,
       synced_at = now()`,
    [input.orgId, input.connectionId, input.jobId, input.providerJobId, input.providerTitle],
  );
}

export async function linkForJob(connectionId: string, jobId: string): Promise<{ provider_job_id: string } | null> {
  return row<{ provider_job_id: string }>(
    "select provider_job_id from ats_links where connection_id = $1 and job_id = $2",
    [connectionId, jobId],
  );
}

export type PushRecord = {
  id: string;
  status: "pending" | "succeeded" | "failed";
  fingerprint: string;
  response: { outcomes?: PushOutcome[] } | null;
  error: string | null;
  attempts: number;
};

export type BeginPushResult =
  | { kind: "replay"; record: PushRecord }
  | { kind: "proceed"; record: PushRecord }
  | { kind: "conflict"; record: PushRecord };

/** Claim a push. A succeeded key is replayed, a pending one is retried, and a
 * key reused for different content is refused. */
export async function beginPush(input: {
  orgId: string;
  connectionId: string;
  kind: "shortlist" | "decision";
  key: string;
  fingerprint: string;
}): Promise<BeginPushResult> {
  const existing = await row<PushRecord>(
    "select id, status, fingerprint, response, error, attempts from ats_pushes where connection_id = $1 and idempotency_key = $2",
    [input.connectionId, input.key],
  );
  if (existing) {
    if (existing.fingerprint !== input.fingerprint) return { kind: "conflict", record: existing };
    if (existing.status === "succeeded") return { kind: "replay", record: existing };
    await rows(
      "update ats_pushes set attempts = attempts + 1, updated_at = now() where id = $1",
      [existing.id],
    );
    return { kind: "proceed", record: { ...existing, attempts: existing.attempts + 1 } };
  }
  const created = await row<PushRecord>(
    `insert into ats_pushes (org_id, connection_id, kind, idempotency_key, fingerprint, status, attempts)
     values ($1, $2, $3, $4, $5, 'pending', 1)
     returning id, status, fingerprint, response, error, attempts`,
    [input.orgId, input.connectionId, input.kind, input.key, input.fingerprint],
  );
  return { kind: "proceed", record: created! };
}

export async function finishPush(
  id: string,
  outcome: { ok: true; outcomes: PushOutcome[] } | { ok: false; error: string },
): Promise<void> {
  if (outcome.ok) {
    await rows(
      "update ats_pushes set status = 'succeeded', response = $2::jsonb, error = null, updated_at = now() where id = $1",
      [id, JSON.stringify({ outcomes: outcome.outcomes })],
    );
    return;
  }
  await rows(
    "update ats_pushes set status = 'failed', error = $2, updated_at = now() where id = $1",
    [id, outcome.error],
  );
}

export async function pushHistory(connectionId: string, limit = 25): Promise<Record<string, unknown>[]> {
  return rows(
    `select id, kind, idempotency_key, status, attempts, response, error, created_at, updated_at
       from ats_pushes where connection_id = $1 order by created_at desc limit $2`,
    [connectionId, Math.min(limit, 100)],
  );
}
