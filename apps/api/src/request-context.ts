/** Correlation for logs and outbound calls: a request id, and the tenant.
 *
 * This is context for observability only. Authorisation never reads it: the
 * organisation that governs a query is attached to the request itself, so a
 * missing value here costs a log line, not a tenant boundary.
 */

import { AsyncLocalStorage } from "node:async_hooks";

export type RequestContext = { requestId: string; orgSlug: string | null };

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function requestId(): string | null {
  return storage.getStore()?.requestId ?? null;
}

export function orgSlug(): string | null {
  return storage.getStore()?.orgSlug ?? null;
}
