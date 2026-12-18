/** Who uploaded a candidate, and who may take it back out.
 *
 * The shared instance is readable by anyone with the link, so a document
 * uploaded by mistake is public the moment it lands. The rule here is the
 * smallest one that makes that recoverable: an account can erase what it
 * uploaded, an admin can erase anything, and a signed-out visitor can erase
 * nothing. The demo pool has no uploader, so it stays with the operator.
 */

import type { SessionUser } from "./auth.js";
import { rows } from "./db.js";

export type UploadedCandidate = {
  uploaded_by_user_id: string | null;
  uploaded_by_email: string | null;
};

/** Remember the account that ingested this candidate. A re-upload of the same
 * bytes lands on the existing candidate, so the first uploader keeps it rather
 * than whoever replayed it. */
export async function recordUploader(
  candidateId: string,
  user: SessionUser | null,
  duplicate: boolean,
): Promise<void> {
  if (!user || duplicate) return;
  await rows(
    "update candidates set uploaded_by_user_id = $1, uploaded_by_email = $2 where id = $3",
    [user.id, user.email, candidateId],
  );
}

export function mayErase(candidate: UploadedCandidate, user: SessionUser | null): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (candidate.uploaded_by_user_id && candidate.uploaded_by_user_id === user.id) return true;
  const uploader = (candidate.uploaded_by_email ?? "").toLowerCase();
  return uploader.length > 0 && uploader === user.email.toLowerCase();
}

/** The audit trail names the human who acted, and the seeded demo recruiter
 * when the instance runs without accounts (local development). */
export function actorFor(user: SessionUser | null, fallback: string): string {
  return `recruiter:${user?.email ?? fallback}`;
}
