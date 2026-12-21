/** Which organisation a request belongs to.
 *
 * This is deliberately explicit rather than ambient: the organisation is resolved
 * once in a preHandler and attached to the request, and every query reads it from
 * there. An earlier version kept it in async-local storage, which silently fell
 * back to the demo organisation whenever the store was missing, and a plumbing
 * bug then wrote one tenant's data into another's. A missing organisation is now
 * an error, not a default.
 */

export type OrgContext = {
  id: string;
  name: string;
  slug: string;
  is_demo: boolean;
  retention_days: number | null;
};

export type UserContext = {
  id: string;
  email: string;
  name: string;
  role: string;
  org_id: string;
};

export function missingOrg(): Error {
  return Object.assign(
    new Error("this request has no organisation: the tenant was not resolved before the handler ran"),
    { statusCode: 500 },
  );
}
