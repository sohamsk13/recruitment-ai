/** Which organisation this request belongs to.
 *
 * Every query that touches candidate, requisition or decision data is already
 * filtered by org_id; what it was filtered *by* was one environment variable, so
 * every caller was the demo organisation. The organisation now comes from the
 * signed-in account, and only an anonymous read falls back to the public demo.
 *
 * The context is held per request rather than passed down, because there are
 * nineteen call sites and threading a parameter through them is how a missed one
 * becomes a cross-tenant read.
 */

import { AsyncLocalStorage } from "node:async_hooks";

export type OrgContext = {
  id: string;
  name: string;
  is_demo: boolean;
};

export type UserContext = {
  id: string;
  email: string;
  name: string;
  role: string;
  org_id: string;
};

type Context = { org: OrgContext; user: UserContext | null };

const storage = new AsyncLocalStorage<Context>();

export function runInOrg<T>(context: OrgContext, user: UserContext | null, fn: () => T): T {
  return storage.run({ org: context, user }, fn);
}

export function currentOrg(): OrgContext | null {
  return storage.getStore()?.org ?? null;
}

export function currentUser(): UserContext | null {
  return storage.getStore()?.user ?? null;
}
