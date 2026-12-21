/** Thin client for the FastAPI intelligence service. Node never reimplements
 * extraction or scoring; it owns the recruiter-facing API and the read models. */

const AGENTS_URL = process.env.AGENTS_URL ?? "http://127.0.0.1:8001";

/** The intelligence service has no accounts; it trusts this token instead, so a
 * caller who finds its hostname still cannot write to it directly. */
const SERVICE_TOKEN = process.env.ATTEST_SERVICE_TOKEN ?? "";

/** Correlation for the hop to the intelligence service: the same request id the
 * API logged, and the tenant, so one report can be followed across both
 * processes. */
export type CallContext = { requestId: string; orgSlug: string | null };

async function call<T>(path: string, init: RequestInit = {}, context?: CallContext): Promise<T> {
  const response = await fetch(`${AGENTS_URL}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(SERVICE_TOKEN ? { "x-attest-service": SERVICE_TOKEN } : {}),
      ...(context ? { "x-request-id": context.requestId } : {}),
      ...(context?.orgSlug ? { "x-attest-org": context.orgSlug } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `agent service ${response.status}`;
    const error = new Error(detail) as Error & { statusCode?: number };
    // A missing candidate or requisition is the caller's answer, not a server
    // fault: pass the service's 404 through so a stale link does not read as 500.
    // 409 is the same kind of answer: the caller already has this candidate.
    if ([404, 409, 422].includes(response.status)) error.statusCode = response.status;
    throw error;
  }
  return body as T;
}

export const agents = {
  health: () => call<Record<string, unknown>>("/health"),
  analyzeJob: (jobId: string) => call<Record<string, unknown>>(`/jobs/${jobId}/analyze`, { method: "POST" }),
  ingest: (payload: Record<string, unknown>, context?: CallContext) =>
    call<Record<string, unknown>>("/ingest", { method: "POST", body: JSON.stringify(payload) }, context),
  screen: (jobId: string, candidateIds?: string[], orgId?: string, context?: CallContext) =>
    call<{ run_id: string; status: string }>(
      `/screen${orgId ? `?org_id=${orgId}` : ""}`,
      { method: "POST", body: JSON.stringify({ job_id: jobId, candidate_ids: candidateIds }) },
      context,
    ),
  resumeRun: (runId: string) =>
    call<Record<string, unknown>>(`/runs/${runId}/resume`, { method: "POST" }),
  candidate: (candidateId: string, jobId?: string, orgId?: string, context?: CallContext) =>
    call<Record<string, unknown>>(
      `/candidates/${candidateId}?${jobId ? `job_id=${jobId}&` : ""}${orgId ? `org_id=${orgId}` : ""}`,
      {},
      context,
    ),
  search: (query: string, k = 8, orgId?: string, context?: CallContext) =>
    call<Record<string, unknown>>(
      `/search?q=${encodeURIComponent(query)}&k=${k}${orgId ? `&org_id=${orgId}` : ""}`,
      {},
      context,
    ),
  similar: (candidateId: string, orgId?: string, context?: CallContext) =>
    call<Record<string, unknown>>(
      `/candidates/${candidateId}/similar${orgId ? `?org_id=${orgId}` : ""}`,
      {},
      context,
    ),
  copilot: (query: string, jobId: string, orgId?: string, context?: CallContext) =>
    call<Record<string, unknown>>(
      `/copilot?q=${encodeURIComponent(query)}&job_id=${jobId}${orgId ? `&org_id=${orgId}` : ""}`,
      {},
      context,
    ),
  verify: (jobId: string) =>
    call<Record<string, unknown>>(`/jobs/${jobId}/verify`, { method: "POST" }),
  /** The accuracy and fairness report. Pure computation over rows the API sends,
   * so the result depends only on what was snapshotted, not on current state. */
  evaluate: (payload: Record<string, unknown>, context?: CallContext) =>
    call<Record<string, unknown>>("/evaluate", { method: "POST", body: JSON.stringify(payload) }, context),
  rediscover: (jobId: string) =>
    call<Record<string, unknown>>("/rediscover", {
      method: "POST",
      body: JSON.stringify({ job_id: jobId }),
    }),
};
