/** Per-organisation write limits.
 *
 * A limit that silently drops a request is worse than one that refuses it: the
 * caller cannot tell the difference between "done" and "discarded". This counts
 * writes per organisation in a fixed window and answers 429 with Retry-After
 * when the window is full, so a caller that is over its limit knows.
 *
 * The counter is in-process. One instance is the honest assumption on a free
 * plan; a second instance would need the count in Postgres or Redis, and that is
 * a change to make when there is a second instance.
 */

export type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function limitPerMinute(): number {
  const configured = Number(process.env.ATTEST_WRITE_LIMIT_PER_MINUTE ?? "");
  return Number.isFinite(configured) && configured > 0 ? configured : 120;
}

export type LimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export function take(key: string, now = Date.now()): LimitResult {
  const limit = limitPerMinute();
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + 60_000 });
    return { allowed: true };
  }
  if (existing.count < limit) {
    existing.count += 1;
    return { allowed: true };
  }
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
}

/** Test seam: forget every counter. */
export function resetLimits(): void {
  buckets.clear();
}
