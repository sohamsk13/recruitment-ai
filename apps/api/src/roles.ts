/** Roles a hiring team actually has: admin, recruiter, hiring_manager. */

export type Actor = { sessionUser: { role: string } | null };

/** Throws 403 unless the signed-in account holds one of these roles.
 * No account at all is the local-development case: the hosted write guard has
 * already refused it, so this check is only about which signed-in role may. */
export function requireRole(...roles: string[]) {
  return (request: Actor): void => {
    if (!request.sessionUser) return;
    if (!roles.includes(request.sessionUser.role)) {
      throw Object.assign(new Error(`this needs one of: ${roles.join(", ")}`), {
        statusCode: 403,
      });
    }
  };
}
