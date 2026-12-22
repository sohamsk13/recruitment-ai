/** Storing a customer's ATS credentials.
 *
 * A refresh token is a standing key to someone else's recruiting database. It is
 * encrypted at rest with a key that lives only in the environment, so a copy of
 * the database is not a set of working tokens, and it is never returned by any
 * route: the API answers with the connection's provider, label and status, never
 * with a credential or its ciphertext.
 *
 * AES-256-GCM rather than CBC, because it authenticates: a tampered ciphertext
 * fails to decrypt instead of producing plausible garbage that would be sent to
 * the provider as a token.
 */

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const SALT = "attest-ats-credentials-v1";

export class SecretKeyMissing extends Error {
  statusCode = 503;
  constructor() {
    super(
      "ATTEST_SECRET_KEY is not configured, so ATS credentials cannot be stored safely; " +
        "set it on the API service before connecting an ATS",
    );
    this.name = "SecretKeyMissing";
  }
}

/** The key, from ATTEST_SECRET_KEY. A 32-byte base64 value is used as-is;
 * anything else is stretched with scrypt, so a passphrase works without being
 * weaker than one. */
function key(): Buffer {
  const configured = (process.env.ATTEST_SECRET_KEY ?? "").trim();
  if (!configured) throw new SecretKeyMissing();
  const raw = Buffer.from(configured, "base64");
  if (raw.length === 32) return raw;
  return scryptSync(configured, SALT, 32);
}

export type Sealed = { ciphertext: string; iv: string; tag: string };

export function seal(value: unknown): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function open<T>(sealed: Sealed): T {
  const decipher = createDecipheriv(ALGORITHM, key(), Buffer.from(sealed.iv, "base64"));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(sealed.ciphertext, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString("utf8")) as T;
}

/** True when a key is configured, so a route can refuse before it half-connects. */
export function secretsConfigured(): boolean {
  return Boolean((process.env.ATTEST_SECRET_KEY ?? "").trim());
}
