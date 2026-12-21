/** Thin client for the FastAPI intelligence service. Node never reimplements
 * extraction or scoring; it owns the recruiter-facing API and the read models. */

const AGENTS_URL = process.env.AGENTS_URL ?? "http://127.0.0.1:8001";

/** The intelligence service has no accounts; it trusts this token instead, so a
 * caller who finds its hostname still cannot write to it directly. */
const SERVICE_TOKEN = process.env.ATTEST_SERVICE_TOKEN ?? "";

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${AGENTS_URL}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(SERVICE_TOKEN ? { "x-attest-service": SERVICE_TOKEN } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `agent service ${response.status}`;
    const error = new Error(detail) as Error & { statusCode?: number };
    // A missing candidate or requisition is the caller's answer, not a server
    // fault: pass the service's 404 through so a stale link does not read as 500.
    if (response.status === 404 || response.status === 422) error.statusCode = response.status;
    throw error;
  }
  return body as T;
}

export const agents = {
  health: () => call<Record<string, unknown>>("/health"),
  analyzeJob: (jobId: string) => call<Record<string, unknown>>(`/jobs/${jobId}/analyze`, { method: "POST" }),
  ingest: (payload: Record<string, unknown>) =>
    call<Record<string, unknown>>("/ingest", { method: "POST", body: JSON.stringify(payload) }),
  screen: (jobId: string, candidateIds?: string[], orgId?: string) =>
    call<{ run_id: string; status: string }>(`/screen${orgId ? `?org_id=${orgId}` : ""}`, {
      method: "POST",
      body: JSON.stringify({ job_id: jobId, candidate_ids: candidateIds }),
    }),
  resumeRun: (runId: string) =>
    call<Record<string, unknown>>(`/runs/${runId}/resume`, { method: "POST" }),
  candidate: (candidateId: string, jobId?: string, orgId?: string) =>
    call<Record<string, unknown>>(
      `/candidates/${candidateId}?${jobId ? `job_id=${jobId}&` : ""}${orgId ? `org_id=${orgId}` : ""}`,
    ),
  search: (query: string, k = 8, orgId?: string) =>
    call<Record<string, unknown>>(
      `/search?q=${encodeURIComponent(query)}&k=${k}${orgId ? `&org_id=${orgId}` : ""}`,
    ),
  similar: (candidateId: string, orgId?: string) =>
    call<Record<string, unknown>>(
      `/candidates/${candidateId}/similar${orgId ? `?org_id=${orgId}` : ""}`,
    ),
  copilot: (query: string, jobId: string, orgId?: string) =>
    call<Record<string, unknown>>(
      `/copilot?q=${encodeURIComponent(query)}&job_id=${jobId}${orgId ? `&org_id=${orgId}` : ""}`,
    ),
  verify: (jobId: string) =>
    call<Record<string, unknown>>(`/jobs/${jobId}/verify`, { method: "POST" }),
  rediscover: (jobId: string) =>
    call<Record<string, unknown>>("/rediscover", {
      method: "POST",
      body: JSON.stringify({ job_id: jobId }),
    }),
};
