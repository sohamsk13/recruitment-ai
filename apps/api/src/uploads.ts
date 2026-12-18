/** What may come in, and how long it stays.
 *
 * The ingest path is plain text: there is no parser for a PDF or an image, and a
 * public demo link should not be a place a real CV can land by accident. So a
 * non-text upload is refused at the door rather than accepted and hoped over.
 *
 * Anything that does come in through the API is temporary. A candidate uploaded
 * by an account is erased by the retention sweep once it is older than
 * RETENTION_HOURS, with an audit row naming the candidate and the account, so
 * the promise in the product ("erased automatically after 24 hours") is what the
 * code does rather than what the copy hopes.
 */

import { audit, row, rows } from "./db.js";

const DEFAULT_RETENTION_HOURS = 24;

export function retentionHours(): number {
  const configured = Number(process.env.ATTEST_UPLOAD_RETENTION_HOURS ?? "");
  if (Number.isFinite(configured) && configured > 0) return configured;
  return DEFAULT_RETENTION_HOURS;
}

/** Extensions the ingest path can actually read. Anything else is a binary
 * format we have no parser for, and accepting its bytes as text would store
 * mojibake and cite nonsense from it. */
const TEXT_EXTENSIONS = new Set([".txt", ".text", ".md", ".markdown", ".csv", ""]);

export class UnsupportedUpload extends Error {
  statusCode = 415;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot).toLowerCase();
}

/** Refuse a payload the ingest path cannot read. Throws UnsupportedUpload. */
export function assertPlainText(input: {
  text: string;
  filename?: string | null;
  mime_type?: string | null;
}): void {
  if (input.text.includes("\u0000")) {
    throw new UnsupportedUpload(
      "that looks like a binary file; this demo accepts pasted plain text only, not a PDF or an image",
    );
  }
  const filename = (input.filename ?? "").trim();
  if (filename && !TEXT_EXTENSIONS.has(extensionOf(filename))) {
    throw new UnsupportedUpload(
      `cannot read ${extensionOf(filename)} files; this demo accepts pasted plain text only`,
    );
  }
  const mime = (input.mime_type ?? "").trim().toLowerCase();
  if (mime && !mime.startsWith("text/")) {
    throw new UnsupportedUpload(
      `cannot read ${mime}; this demo accepts pasted plain text only`,
    );
  }
}

export type RetentionErase = {
  candidate_id: string;
  uploaded_by_email: string | null;
  full_name: string;
};

/** Erase every candidate an account uploaded more than retentionHours ago.
 * Each removal writes its own audit row, so a deletion is a record rather than a
 * gap. Returns what it erased so a caller (or a test) can see it happened. */
export async function sweepExpiredUploads(now = new Date()): Promise<RetentionErase[]> {
  const hours = retentionHours();
  const cutoff = new Date(now.getTime() - hours * 60 * 60 * 1000);
  const expired = await rows<{ id: string; org_id: string; full_name: string; uploaded_by_email: string | null }>(
    `select id, org_id, full_name, uploaded_by_email
       from candidates
      where uploaded_by_user_id is not null
        and created_at < $1
      order by created_at`,
    [cutoff],
  );
  const erased: RetentionErase[] = [];
  for (const candidate of expired) {
    await rows("delete from candidates where id = $1", [candidate.id]);
    await audit(candidate.org_id, "system:retention", "candidate.retention_erase", "candidate",
      candidate.id, {
        full_name: candidate.full_name,
        uploaded_by_email: candidate.uploaded_by_email,
        retention_hours: hours,
      });
    erased.push({
      candidate_id: candidate.id,
      uploaded_by_email: candidate.uploaded_by_email,
      full_name: candidate.full_name,
    });
  }
  return erased;
}

/** The operator's view: how many uploaded candidates are past retention now. */
export async function expiredUploadCount(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionHours() * 60 * 60 * 1000);
  const counted = await row<{ n: number }>(
    `select count(*)::int as n from candidates
      where uploaded_by_user_id is not null and created_at < $1`,
    [cutoff],
  );
  return counted?.n ?? 0;
}
