/** What an ATS connection is, independent of which ATS it is.
 *
 * The product needs three things from a customer's applicant tracking system:
 * read the requisitions they already have, push a shortlist with the evidence
 * behind each person, and push a decision. Everything provider-specific lives
 * behind this interface, so a second ATS is a new adapter rather than a rewrite
 * of the routes, the store or the cockpit.
 */

export type RemoteRequisition = {
  /** The provider's own id. Opaque here, and stored as text for that reason. */
  id: string;
  title: string;
  status: string | null;
  department: string | null;
  positions: number | null;
};

export type RemoteRequisitionDetail = RemoteRequisition & {
  /** The requisition's requirements, as plain text, ready to be analysed the
   * same way a pasted job description is. */
  description: string;
};

export type CitedClaim = {
  quote: string;
  strength: string;
  documentId: string;
  start: number;
  end: number;
};

export type ShortlistEntry = {
  email: string;
  fullName: string;
  score: number;
  summary: string;
  /** The spans behind the score. A shortlist pushed without them would be the
   * same unaccountable list every other tool sends. */
  citations: CitedClaim[];
};

export type Decision = "shortlist" | "hold" | "reject";

export type PushOutcome = {
  email: string;
  providerId: string | null;
  created: boolean;
  associated: boolean;
  /** Set when the provider answered something that is a success for us but not
   * for it, such as a candidate who was already associated with the opening. */
  note: string | null;
};

export type PushRequest = {
  requisitionId: string;
  idempotencyKey: string;
};

export type DecisionRequest = PushRequest & {
  candidate: { email: string; fullName: string };
  decision: Decision;
  reason: string | null;
  score: number | null;
};

export interface AtsProvider {
  readonly name: AtsProviderName;
  listRequisitions(): Promise<RemoteRequisition[]>;
  getRequisition(id: string): Promise<RemoteRequisitionDetail>;
  /** Idempotent by construction: each entry is looked up by email first, so a
   * retry after a partial failure cannot create a second candidate. */
  pushShortlist(request: PushRequest & { entries: ShortlistEntry[] }): Promise<PushOutcome[]>;
  pushDecision(request: DecisionRequest): Promise<PushOutcome>;
  /** Give up the tokens at the provider, not only in our database. */
  revoke(): Promise<void>;
}

export type AtsProviderName = "zoho_recruit";

/** Raised when the provider will not accept the credentials any more. The route
 * turns it into a 409 telling the recruiter to reconnect. */
export class AtsAuthError extends Error {
  statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = "AtsAuthError";
  }
}

/** Raised when the provider is throttling us and the retries ran out. */
export class AtsRateLimitError extends Error {
  statusCode = 429;
  retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = "AtsRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Any other refusal from the provider: a 502, because the fault is upstream. */
export class AtsRequestError extends Error {
  statusCode = 502;
  providerStatus: number;
  constructor(message: string, providerStatus: number) {
    super(message);
    this.name = "AtsRequestError";
    this.providerStatus = providerStatus;
  }
}
