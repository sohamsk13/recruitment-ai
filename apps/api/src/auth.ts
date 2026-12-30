/** Accounts and sessions.
 *
 * No auth library: a password hash and a signed cookie are about forty lines of
 * node:crypto, and every dependency this project adds has to be justified. The
 * password is scrypt with a per-user salt; the session is a JSON payload signed
 * with HMAC-SHA256 and carried in an HttpOnly cookie, so a script on the page
 * cannot read it.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

import { row } from "./db.js";

export const SESSION_COOKIE = "attest_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  org_id: string;
};

const MIN_SECRET_LENGTH = 32;
const DEV_SECRET = "attest-development-secret-do-not-use-in-production";

/** Refuse to serve writes without a real secret.
 *
 * The fallback below is in a public repository, so a hosted instance that ran on
 * it could have a session cookie forged for any user id. A warning on stderr is
 * not a defence: this throws at startup instead, and every signing call throws
 * too, so there is no path where a production process signs with the literal. */
export function assertAuthConfigured(): void {
  const configured = process.env.AUTH_SECRET ?? "";
  if (configured.length >= MIN_SECRET_LENGTH) return;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `AUTH_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters in production; ` +
        "refusing to start rather than sign sessions with a value that is in the repository",
    );
  }
}

function secret(): string {
  const configured = process.env.AUTH_SECRET ?? "";
  if (configured.length >= MIN_SECRET_LENGTH) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET is not configured");
  }
  return DEV_SECRET;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return [
    "scrypt",
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, salt, digest] = parts;
  const expected = Buffer.from(digest, "base64url");
  const derived = scryptSync(password, Buffer.from(salt, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function b64(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

export function signSession(userId: string, now = Date.now()): string {
  const payload = b64(
    JSON.stringify({ sub: userId, exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS }),
  );
  const mac = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function readSession(token: string | undefined, now = Date.now()): string | null {
  if (!token || !token.includes(".")) return null;
  const [payload, mac] = token.split(".");
  const expected = createHmac("sha256", secret()).update(payload).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp) return null;
    if (parsed.exp * 1000 < now) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

/** The session may arrive two ways. The cookie is what a same-site deployment
 * uses. The bearer token is what survives a browser that withholds a third-party
 * cookie on a preflighted request, which is what the live cockpit hit: its GETs
 * carried the cookie and its POSTs did not. */
export function tokenFrom(request: {
  headers: { cookie?: string; authorization?: string };
}): string | undefined {
  const header = request.headers.authorization ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return cookieValue(request.headers.cookie, SESSION_COOKIE);
}

export function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** The cockpit and the API are two hostnames, and on a host like onrender.com
 * they are two *sites*: the browser will not attach a SameSite=Lax cookie to the
 * cockpit's own fetch calls, so the session has to be SameSite=None there. That
 * is only allowed over HTTPS, which is why it is tied to the same flag that sets
 * Secure. Locally, Lax keeps the cookie off cross-site requests. */
export function sessionCookie(token: string, secure: boolean): string {
  const flags = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${secure ? "None" : "Lax"}`,
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

/** The clear must carry the same SameSite and Secure as the cookie it replaces.
 * On the hosted instance the session cookie is SameSite=None; Secure, and a
 * browser refuses a Lax clear arriving from another site, which is exactly the
 * cockpit-to-API hop: the session would survive the sign out. */
export function clearedCookie(secure: boolean): string {
  return [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    `SameSite=${secure ? "None" : "Lax"}`,
    "Max-Age=0",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export async function userForToken(token: string | undefined): Promise<SessionUser | null> {
  const userId = readSession(token);
  if (!userId) return null;
  return row<SessionUser>(
    "select id, email, name, role, org_id from users where id = $1 and disabled_at is null",
    [userId],
  );
}
