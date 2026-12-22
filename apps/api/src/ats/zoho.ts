/** The Zoho Recruit adapter.
 *
 * Written against Zoho's documented v2 API:
 * - OAuth: POST https://accounts.zoho.{dc}/oauth/v2/token with grant_type
 *   refresh_token. Access tokens last an hour; the refresh token lasts until it
 *   is revoked.
 * - Records: https://recruit.zoho.{dc}/recruit/v2/{Module}, bearer header
 *   "Zoho-oauthtoken {token}".
 * - Job openings: GET /JobOpenings, GET /JobOpenings/{id}.
 * - Candidates: GET /Candidates/search?email=..., POST /Candidates (duplicates
 *   are checked by Zoho on insert), PUT /Candidates/actions/associate with
 *   {data:[{jobids, ids, comments}]}.
 * - 401 AUTHORIZATION ERROR / INVALID_TOKEN: the access token expired.
 * - 429 TOO MANY REQUESTS: the 24-hour credit budget or the concurrency limit.
 *
 * The two things that make a retry safe are here rather than in the caller:
 * a shortlist entry is looked up by email before it is created, and an
 * "already associated" answer is a success. A push that dies halfway can be run
 * again without putting the same person in the customer's ATS twice.
 */

import {
  AtsAuthError,
  AtsRateLimitError,
  AtsRequestError,
  type AtsProvider,
  type AtsProviderName,
  type DecisionRequest,
  type PushOutcome,
  type PushRequest,
  type RemoteRequisition,
  type RemoteRequisitionDetail,
  type ShortlistEntry,
} from "./provider.js";

export type ZohoCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Data centre: com, in, eu, com.au, jp, ca. Zoho's hosts differ per centre,
   * and a token minted in one is not valid in another. */
  dc?: string;
};

export type ZohoOptions = {
  accountsBase?: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxRetries?: number;
  /** Zoho may rotate the refresh token. When it does, the store needs to keep
   * the new one, or the connection dies at the next refresh. */
  onRotatedRefreshToken?: (token: string) => Promise<void>;
};

const DEFAULT_DC = "com";
const TOKEN_SAFETY_MS = 60_000;
const MAX_WAIT_MS = 60_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ZohoRecruitProvider implements AtsProvider {
  readonly name: AtsProviderName = "zoho_recruit";
  private readonly credentials: ZohoCredentials;
  private readonly options: Required<Pick<ZohoOptions, "fetchImpl" | "sleep" | "now" | "maxRetries">> &
    ZohoOptions;
  private accessToken: string | null = null;
  private expiresAt = 0;

  constructor(credentials: ZohoCredentials, options: ZohoOptions = {}) {
    this.credentials = credentials;
    this.options = {
      ...options,
      fetchImpl: options.fetchImpl ?? fetch,
      sleep: options.sleep ?? defaultSleep,
      now: options.now ?? Date.now,
      maxRetries: options.maxRetries ?? 3,
    };
  }

  private get accountsBase(): string {
    return this.options.accountsBase ?? `https://accounts.zoho.${this.credentials.dc ?? DEFAULT_DC}`;
  }

  private get apiBase(): string {
    return this.options.apiBase ?? `https://recruit.zoho.${this.credentials.dc ?? DEFAULT_DC}/recruit/v2`;
  }

  // ------------------------------------------------------------------ tokens
  private async mint(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.credentials.clientId,
      client_secret: this.credentials.clientSecret,
      refresh_token: this.credentials.refreshToken,
    });
    const response = await this.options.fetchImpl(`${this.accountsBase}/oauth/v2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      error?: string;
    };
    if (!response.ok || !payload.access_token) {
      // A revoked or wrong refresh token is the customer's credential problem,
      // not ours: say so plainly instead of retrying it.
      throw new AtsAuthError(
        `Zoho refused the stored credentials${payload.error ? ` (${payload.error})` : ""}; ` +
          "reconnect the ATS in settings",
      );
    }
    if (payload.refresh_token && payload.refresh_token !== this.credentials.refreshToken) {
      this.credentials.refreshToken = payload.refresh_token;
      await this.options.onRotatedRefreshToken?.(payload.refresh_token);
    }
    const lifetime = (payload.expires_in ?? 3600) * 1000;
    this.accessToken = payload.access_token;
    this.expiresAt = this.options.now() + Math.max(0, lifetime - TOKEN_SAFETY_MS);
    return this.accessToken;
  }

  private async token(force = false): Promise<string> {
    if (!force && this.accessToken && this.options.now() < this.expiresAt) return this.accessToken;
    return this.mint();
  }

  // ----------------------------------------------------------------- requests
  private retryDelay(response: Response, attempt: number): number {
    const header = response.headers.get("retry-after");
    if (header) {
      const seconds = Number(header);
      if (Number.isFinite(seconds) && seconds > 0) return Math.min(MAX_WAIT_MS, seconds * 1000);
    }
    // Zoho documents the credit window rather than a per-call wait, so when it
    // sends no hint, back off and try again a bounded number of times.
    return Math.min(MAX_WAIT_MS, 500 * 2 ** attempt);
  }

  /** The codes Zoho can put in a 200 body that mean the write did what we asked.
   * A second associate is the one that matters: Zoho answers code FAILURE,
   * message "invalid data", with the real reason nested in details.error[].code
   * as ALREADY_ASSOCIATED. Reading only the top-level code turns a harmless
   * retry into a failed push. */
  private static codesIn(payload: {
    code?: string;
    data?: { code?: string; details?: Record<string, unknown> }[];
  }): string[] {
    const codes: string[] = [];
    if (payload.code) codes.push(payload.code);
    for (const item of payload.data ?? []) {
      if (item.code) codes.push(item.code);
      const nested = item.details?.error;
      if (Array.isArray(nested)) {
        for (const entry of nested as { code?: string }[]) {
          if (entry?.code) codes.push(entry.code);
        }
      }
    }
    return codes;
  }

  private async send<T>(path: string, init: RequestInit = {}, attempt = 0): Promise<T> {
    const token = await this.token();
    const response = await this.options.fetchImpl(`${this.apiBase}${path}`, {
      ...init,
      headers: {
        authorization: `Zoho-oauthtoken ${token}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });

    if (response.status === 401 || response.status === 403) {
      if (attempt === 0) {
        await this.token(true);
        return this.send<T>(path, init, attempt + 1);
      }
      throw new AtsAuthError("Zoho rejected the access token even after a refresh; reconnect the ATS");
    }
    if (response.status === 429) {
      const wait = this.retryDelay(response, attempt);
      if (attempt >= this.options.maxRetries || wait >= MAX_WAIT_MS) {
        throw new AtsRateLimitError(
          "Zoho is rate limiting this connection; the push can be retried when the window resets",
          Math.ceil(wait / 1000),
        );
      }
      await this.options.sleep(wait);
      return this.send<T>(path, init, attempt + 1);
    }

    const payload = (await response.json().catch(() => ({}))) as T & {
      code?: string;
      message?: string;
      data?: { code?: string; message?: string; details?: Record<string, unknown> }[];
    };

    // An expired token can also arrive as a 400 with INVALID_TOKEN in the body.
    const code = payload.data?.[0]?.code ?? payload.code;
    if (code === "INVALID_TOKEN" && attempt === 0) {
      await this.token(true);
      return this.send<T>(path, init, attempt + 1);
    }
    const codes = ZohoRecruitProvider.codesIn(payload);
    const acceptable = codes.length === 0 || codes.includes("SUCCESS") || codes.includes("ALREADY_ASSOCIATED");
    if (!response.ok || !acceptable) {
      throw new AtsRequestError(
        `Zoho answered ${response.status}${code ? ` ${code}` : ""}: ${
          payload.data?.[0]?.message ?? payload.message ?? "no message"
        }`,
        response.status,
      );
    }
    return payload;
  }

  // ------------------------------------------------------------- requisitions
  async listRequisitions(): Promise<RemoteRequisition[]> {
    const payload = await this.send<{ data?: Record<string, unknown>[] }>(
      "/JobOpenings?fields=Posting_Title,Job_Opening_Status,Department_Name,Number_of_Positions&per_page=100",
    );
    return (payload.data ?? []).map((record) => this.requisition(record));
  }

  async getRequisition(id: string): Promise<RemoteRequisitionDetail> {
    const payload = await this.send<{ data?: Record<string, unknown>[] }>(
      `/JobOpenings/${encodeURIComponent(id)}?fields=Posting_Title,Job_Description,Job_Opening_Status,Department_Name,Number_of_Positions`,
    );
    const record = payload.data?.[0];
    if (!record) throw new AtsRequestError(`Zoho has no job opening ${id}`, 404);
    return {
      ...this.requisition(record),
      description: String(record.Job_Description ?? "").trim(),
    };
  }

  private requisition(record: Record<string, unknown>): RemoteRequisition {
    return {
      id: String(record.id ?? ""),
      title: String(record.Posting_Title ?? "Untitled opening"),
      status: record.Job_Opening_Status ? String(record.Job_Opening_Status) : null,
      department: record.Department_Name ? String(record.Department_Name) : null,
      positions: record.Number_of_Positions ? Number(record.Number_of_Positions) : null,
    };
  }

  // -------------------------------------------------------------- candidates
  /** Zoho's own duplicate rule is the authority; this asks before it writes.
   *
   * The search is the documented one: a `criteria` clause, not a bare
   * `?email=` parameter, which Zoho ignores (so the old shape always answered
   * "nothing found" and every push tried to create a duplicate).
   */
  private async findCandidate(email: string): Promise<string | null> {
    const criteria = encodeURIComponent(`Email:equals:${email}`);
    const payload = await this.send<{ data?: { id?: string }[] }>(
      `/Candidates/search?criteria=${criteria}&per_page=1`,
    );
    const found = payload.data?.[0]?.id;
    return found ? String(found) : null;
  }

  /** Zoho refused a create because it already holds this address. The record is
   * there even if our search just missed it (their index lags a write), so ask
   * again once and use it rather than failing the push. */
  private static refusedAsDuplicate(error: unknown): boolean {
    return error instanceof Error && error.message.includes("DUPLICATE_DATA");
  }

  private async existingAfterDuplicate(email: string, error: unknown): Promise<string | null> {
    if (!ZohoRecruitProvider.refusedAsDuplicate(error)) return null;
    const found = await this.findCandidate(email);
    return found;
  }

  private async createCandidate(entry: ShortlistEntry): Promise<string> {
    const [firstName, ...rest] = entry.fullName.trim().split(/\s+/);
    const lastName = rest.join(" ") || firstName;
    const note = [
      `Shortlisted by Attest with a cited score of ${entry.score.toFixed(1)}.`,
      entry.summary,
      ...entry.citations.slice(0, 5).map(
        (claim) => `- "${claim.quote}" (${claim.strength})`,
      ),
    ].join("\n");

    const payload = await this.send<{ data?: { details?: { id?: string } }[] }>("/Candidates", {
      method: "POST",
      body: JSON.stringify({
        data: [
          {
            First_Name: rest.length ? firstName : "",
            Last_Name: lastName,
            Email: entry.email,
            Description: note,
          },
        ],
      }),
    });
    const id = payload.data?.[0]?.details?.id;
    if (!id) throw new AtsRequestError("Zoho accepted the candidate but returned no id", 502);
    return String(id);
  }

  private async associate(candidateId: string, requisitionId: string, comment: string): Promise<boolean> {
    const payload = await this.send<{ data?: { code?: string; message?: string }[] }>(
      "/Candidates/actions/associate",
      {
        method: "PUT",
        body: JSON.stringify({
          data: [{ jobids: [requisitionId], ids: [candidateId], comments: comment }],
        }),
      },
    );
    // ALREADY_ASSOCIATED is the answer a retry gets, and it is the outcome we
    // wanted: the person is on the requisition exactly once.
    const codes = ZohoRecruitProvider.codesIn(payload);
    return codes.includes("SUCCESS") || codes.includes("ALREADY_ASSOCIATED");
  }

  async pushShortlist(request: PushRequest & { entries: ShortlistEntry[] }): Promise<PushOutcome[]> {
    const outcomes: PushOutcome[] = [];
    for (const entry of request.entries) {
      const existing = await this.findCandidate(entry.email);
      let providerId = existing;
      let created = false;
      if (!providerId) {
        try {
          providerId = await this.createCandidate(entry);
          created = true;
        } catch (error) {
          const found = await this.existingAfterDuplicate(entry.email, error);
          if (!found) throw error;
          providerId = found;
        }
      }
      const associated = await this.associate(
        providerId,
        request.requisitionId,
        `Attest shortlist ${request.idempotencyKey}: score ${entry.score.toFixed(1)}. ${entry.summary}`,
      );
      outcomes.push({
        email: entry.email,
        providerId,
        created,
        associated,
        note: associated ? null : "Zoho did not confirm the association",
      });
    }
    return outcomes;
  }

  async pushDecision(request: DecisionRequest): Promise<PushOutcome> {
    const existing = await this.findCandidate(request.candidate.email);
    let providerId = existing;
    let created = false;
    if (!providerId) {
      try {
        providerId = await this.createCandidate({
          email: request.candidate.email,
          fullName: request.candidate.fullName,
          score: request.score ?? 0,
          summary: `Decision: ${request.decision}${request.reason ? ` (${request.reason})` : ""}`,
          citations: [],
        });
        created = true;
      } catch (error) {
        const found = await this.existingAfterDuplicate(request.candidate.email, error);
        if (!found) throw error;
        providerId = found;
      }
    }
    const comment = [
      `Attest decision: ${request.decision}`,
      request.reason ? `reason: ${request.reason}` : null,
      request.score === null ? null : `score: ${request.score.toFixed(1)}`,
      `reference: ${request.idempotencyKey}`,
    ]
      .filter(Boolean)
      .join("; ");
    const associated = await this.associate(providerId, request.requisitionId, comment);
    return {
      email: request.candidate.email,
      providerId,
      created,
      associated,
      note: associated ? null : "Zoho did not confirm the association",
    };
  }

  // ------------------------------------------------------------------ revoke
  async revoke(): Promise<void> {
    const body = new URLSearchParams({ token: this.credentials.refreshToken });
    await this.options.fetchImpl(`${this.accountsBase}/oauth/v2/token/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    this.accessToken = null;
    this.expiresAt = 0;
  }
}
