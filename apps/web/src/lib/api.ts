export type DirectoryRow = {
  id: string;
  full_name: string;
  headline: string | null;
  location: string | null;
  years_experience: string | null;
  score: string | null;
  rank: number | null;
  decision: string | null;
  stage: string | null;
  flag_count: number;
  evidence_count: number;
  must_coverage: string | null;
  notes: number;
  interviews: number;
  stage_since: string | null;
};

export type GraphData = {
  competencies: { id: string; name: string; requirement: string; weight: string }[];
  candidates: {
    id: string;
    full_name: string;
    score: string | null;
    years_experience: string | null;
    headline: string | null;
  }[];
  edges: { candidate_id: string; competency_id: string; n: number }[];
};

export type Job = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  work_mode: string | null;
  seniority: string | null;
  status: string;
  min_years: string | null;
  max_years: string | null;
  salary_min_lpa: string | null;
  salary_max_lpa: string | null;
  raw_jd: string;
  created_at: string;
  analyzed_at: string | null;
  competencies?: number;
  musts?: number;
  scored?: number;
  shortlisted?: number;
  rejected?: number;
  avg_score?: string | null;
  pool_claims?: number;
};

export type Competency = {
  id: string;
  slug: string;
  name: string;
  category: string;
  requirement: "must" | "nice";
  weight: string;
  rationale: string | null;
  jd_quote: string | null;
  jd_start: number | null;
  jd_end: number | null;
};

export type Evidence = {
  id: string;
  slug: string;
  quote: string;
  start_offset: number;
  end_offset: number;
  section: string | null;
  strength: "production" | "project" | "academic" | "mention";
  confidence: string;
  document_id: string;
};

export type Coverage = {
  slug: string;
  name: string;
  requirement: "must" | "nice";
  weight: number;
  coverage: number;
  status: "strong" | "partial" | "weak" | "missing" | "transferable";
  strength: string | null;
  evidence_ids: string[];
  transferable_from: string | null;
  points: number;
};

export type Gap = {
  slug: string;
  name: string;
  requirement: "must" | "nice";
  status: string;
  weight: number;
  transferable_from: string | null;
};

export type Counterfactual = {
  slug: string;
  name: string;
  projected_score: number;
  from_status: string;
  would_take_rank?: number;
};

export type RankedCandidate = {
  candidate_id: string;
  full_name: string;
  headline: string | null;
  location: string | null;
  years_experience: string | null;
  current_company: string | null;
  score: string;
  rank: number | null;
  blocked: boolean;
  must_coverage: string;
  evidence_count: number;
  summary: string;
  coverage: Coverage[];
  gaps: Gap[];
  counterfactuals: Counterfactual[];
  decision: "shortlist" | "hold" | "reject" | null;
  computed_at: string;
};

export type Step = {
  node: string;
  status: "succeeded" | "failed";
  attempts: number;
  ms: number;
  note: string;
};

export type Run = {
  id: string;
  job_id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "paused";
  node: string | null;
  engine: string;
  steps: Step[];
  candidates_total: number;
  candidates_done: number;
  tokens: number;
  cost_usd: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

export type Bundle = {
  job_id: string | null;
  candidate: {
    id: string;
    full_name: string;
    email: string;
    phone: string | null;
    location: string | null;
    headline: string | null;
    years_experience: string | null;
    current_company: string | null;
    /** The account that ingested this document, when one did. Reads are open on
     * a shared instance, so the uploader is also who can erase it again. */
    uploaded_by_user_id: string | null;
    uploaded_by_email: string | null;
  };
  documents: { id: string; filename: string | null; text: string }[];
  competencies: (Competency & { evidence: Evidence[] })[];
  other_evidence: { slug: string; evidence: Evidence[] }[];
  /** candidate_scores carries the engine that produced the score, so the
   * cockpit can say whether a model or the deterministic path scored it. */
  score: (RankedCandidate & { engine?: string }) | null;
  flags: {
    id: string;
    kind: string;
    severity: "low" | "medium" | "high";
    summary: string;
    document_id: string | null;
    evidence_id: string | null;
    start_offset: number | null;
    end_offset: number | null;
  }[];
  notes: { id: string; author: string; body: string; created_at: string }[];
  interviews: {
    id: string;
    scheduled_at: string;
    duration_min: number;
    mode: string;
    interviewer: string;
    status: string;
    focus: string[];
    feedback: { recommendation: string; notes: string; competencies: string[] } | null;
  }[];
  stage: string | null;
  decisions: { decision: string; reason_code: string | null; note: string | null; created_at: string }[];
};

export type SearchHit = {
  id: number;
  candidate_id: string;
  full_name: string;
  headline: string | null;
  location: string | null;
  document_id: string;
  section: string | null;
  content: string;
  start_offset: number;
  end_offset: number;
  score: number;
  vector_score: string;
  keyword_score: string;
};

// Where the Node API lives. In dev the Vite proxy forwards /api to :8000; on
// Vercel the cockpit is a static bundle with no proxy, so VITE_API_URL points at
// the deployed API instead (see docs/deploy.md).
const API_BASE = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export class ApiError extends Error {
  status: number;
  mode?: "demo" | "auth_required" | "service_token";

  constructor(message: string, status: number, mode?: ApiError["mode"]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.mode = mode;
  }
}

/** True when a write was refused because nobody is signed in. The cockpit uses
 * this to offer the sign-in screen instead of an error nobody can act on. */
export function isSignInRequired(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

// The API's hostname is a different site from the cockpit's, and a browser may
// withhold the session cookie from a preflighted request. The login response
// hands back the same session as a token; it is kept here and sent as a bearer
// header, so a write does not depend on third-party cookie behaviour.
const TOKEN_KEY = "attest.session";

export function setSessionToken(token: string | null): void {
  if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
  else window.sessionStorage.removeItem(TOKEN_KEY);
}

function sessionToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = sessionToken();
  // Only claim a JSON body when there is one: Fastify answers 400 "Body cannot be
  // empty when content-type is set to application/json", which is what happened
  // to every analyze call from the cockpit and left the competency graph empty.
  const headers: Record<string, string> = {
    ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  const response = await fetch(apiUrl(path), {
    ...init,
    credentials: "include",
    headers,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      mode?: ApiError["mode"];
    };
    throw new ApiError(
      body.error ?? `request failed: ${response.status}`,
      response.status,
      body.mode,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export type Session = {
  user: { id: string; email: string; name: string; role: string } | null;
  read_only: boolean;
  requires_auth: boolean;
  /** Hours an uploaded candidate survives before the retention sweep erases it.
   * The demo notices state this number rather than a hardcoded one. */
  upload_retention_hours?: number | null;
};

// ------------------------------------------------------- accuracy and fairness
// The report a recruiter can hand to a committee: what the ranking got right,
// who it missed, and how each group was treated. Every figure carries whether
// the sample can support it.
export type EvaluationRankRow = {
  candidate_id: string;
  full_name: string | null;
  rank: number;
  score: number;
  must_coverage: number;
  evidence_count: number;
  outcome: "hired" | "shortlisted" | "rejected" | null;
  group_label: string | null;
  in_top_k: boolean;
};

export type EvaluationGroupRow = {
  group: string;
  n_ranked: number;
  selected: number;
  selection_rate: number | null;
  selection_rate_ci: [number, number] | null;
  n_labelled: number;
  positives: number;
  positive_rate: number | null;
  positive_rate_ci: [number, number] | null;
  supported: boolean;
};

export type EvaluationImpact = {
  assessable: boolean;
  ratio: number | null;
  ratio_ci: [number, number] | null;
  four_fifths_met: boolean | null;
  lowest: { group: string; rate: number; n: number } | null;
  highest: { group: string; rate: number; n: number } | null;
  reason: string | null;
};

export type EvaluationReport = {
  k: number;
  k_effective: number;
  sample: {
    labelled: number;
    positives: number;
    negatives: number;
    ranked: number;
    labelled_in_top_k: number;
    unlabelled_in_top_k: number;
    labels_unmatched: string[];
    unlabelled_ranked: number;
  };
  minimums: { labelled: number; positives: number; group: number; four_fifths: number };
  precision: {
    k: number;
    hits: number;
    hit_ids: string[];
    precision_at_k: number | null;
    recall_at_k: number | null;
    precision_ci: [number, number] | null;
    supported: boolean;
  };
  misses: { candidate_id: string; full_name: string | null; rank: number; score: number; outcome: string }[];
  surprises: { candidate_id: string; full_name: string | null; rank: number; score: number; outcome: string }[];
  groups: EvaluationGroupRow[];
  fairness: { assessed: boolean; supported: boolean; impact: EvaluationImpact | null; label_impact: EvaluationImpact | null };
  needs: {
    labelled: { have: number; need: number; short_by: number };
    positives: { have: number; need: number; short_by: number };
    per_group: { group: string; have: number; need: number; short_by: number }[];
  };
  verdict: "insufficient" | "partial" | "supported";
  summary: string;
  ranking: EvaluationRankRow[];
};

export type EvaluationSet = {
  id: string;
  job_id: string;
  job_title: string;
  name: string;
  k: number;
  provenance: string;
  created_at: string;
  labels: number;
  positives: number;
  latest_run_id: string | null;
  latest_verdict: "insufficient" | "partial" | "supported" | null;
  latest_sample_size: number | null;
  latest_run_at: string | null;
};

export type EvaluationRun = {
  id: string;
  set_id: string;
  job_id: string;
  k: number;
  input_hash: string;
  result_hash: string;
  sample_size: number;
  verdict: "insufficient" | "partial" | "supported";
  created_at: string;
  set_name?: string;
  job_title?: string;
  result: EvaluationReport;
};

export type EvaluationDetail = {
  set: { id: string; job_id: string; job_title: string; name: string; k: number; provenance: string; created_at: string };
  labels: { id: string; candidate_id: string; full_name: string; email: string; outcome: string; group_label: string | null }[];
  run: EvaluationRun | null;
};

export type EvaluationImport = {
  set_id: string;
  job_id: string;
  name: string;
  k: number;
  labels: number;
  unmatched: string[];
  replaced: boolean;
};

/** The export is a file, not JSON, so it cannot go through request(). */
export async function evaluationCsv(runId: string): Promise<string> {
  const token = sessionToken();
  const response = await fetch(apiUrl(`/evaluations/runs/${runId}/export`), {
    credentials: "include",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new ApiError(`export failed: ${response.status}`, response.status);
  return response.text();
}

// ------------------------------------------------------------------- ATS
// A connection never carries a credential in either direction: the API answers
// with the provider, the label, the status and the last error.
export type AtsConnection = {
  id: string;
  provider: "zoho_recruit";
  label: string;
  data_centre: string;
  account_domain: string | null;
  status: "connected" | "error" | "revoked";
  last_error: string | null;
  connected_at: string;
  last_checked_at: string | null;
};

export type AtsOverview = {
  secrets_configured: boolean;
  providers: { name: string; label: string; data_centres: string[]; fields: string[] }[];
  connections: AtsConnection[];
};

export type AtsRequisition = {
  id: string;
  title: string;
  status: string | null;
  department: string | null;
  positions: number | null;
};

export type AtsOutcome = {
  email: string;
  providerId: string | null;
  created: boolean;
  associated: boolean;
  note: string | null;
};

export type AtsPushResult = { replayed: boolean; push_id: string; outcomes: AtsOutcome[] };

export type AtsLink = {
  job_id: string;
  provider_job_id: string;
  provider_title: string | null;
  title: string;
  synced_at: string;
};

export type AtsPush = {
  id: string;
  kind: "shortlist" | "decision";
  status: "pending" | "succeeded" | "failed";
  attempts: number;
  error: string | null;
  created_at: string;
};

export const api = {
  session: () => request<Session>("/auth/session"),
  login: (email: string, password: string) =>
    request<{ user: NonNullable<Session["user"]>; token: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  jobs: () => request<Job[]>("/jobs"),
  createJob: (body: { title: string; raw_jd: string; location?: string; company?: string }) =>
    request<{ id: string }>("/jobs", { method: "POST", body: JSON.stringify(body) }),
  health: () =>
    request<{
      api: string;
      database: string;
      intelligence: string;
      read_only: boolean;
      auth_required: boolean;
      version: string;
    }>("/health"),
  graph: (jobId: string) => request<GraphData>(`/graph?job_id=${jobId}`),
  directory: (jobId: string) => request<DirectoryRow[]>(`/candidates${jobId ? `?job_id=${jobId}` : ""}`),
  job: (id: string) => request<{ job: Job; competencies: Competency[]; runs: Run[] }>(`/jobs/${id}`),
  ranked: (id: string) => request<RankedCandidate[]>(`/jobs/${id}/ranked`),
  analyze: (id: string) =>
    request<{ competencies: Competency[]; warnings: string[]; llm: Record<string, unknown> }>(
      `/jobs/${id}/analyze`,
      { method: "POST" },
    ),
  updateCompetency: (id: string, body: { weight?: number; requirement?: "must" | "nice" }) =>
    request<Competency>(`/competencies/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  removeCompetency: (id: string) => request<void>(`/competencies/${id}`, { method: "DELETE" }),
  screen: (id: string) =>
    request<{ run_id: string; status: string }>(`/jobs/${id}/screen`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  run: (id: string) => request<Run>(`/runs/${id}`),
  resumeRun: (id: string) => request<Run>(`/runs/${id}/resume`, { method: "POST" }),
  bundle: (candidateId: string, jobId: string) =>
    request<Bundle>(`/candidates/${candidateId}?job_id=${jobId}`),
  decide: (jobId: string, body: { candidate_id: string; decision: string; reason_code?: string; note?: string }) =>
    request<{ id: string }>(`/jobs/${jobId}/decisions`, { method: "POST", body: JSON.stringify(body) }),
  decisions: (jobId: string) =>
    request<{ id: string; decision: string; reason_code: string; note: string; created_at: string; full_name: string; recruiter: string }[]>(
      `/jobs/${jobId}/decisions`,
    ),
  search: (q: string) =>
    request<{ query: string; backend: string; results: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}&k=10`),
  rediscover: (jobId: string) =>
    request<{ candidates: { candidate_id: string; full_name: string; score: number; summary: string; gaps: Gap[] }[]; considered: number }>(
      `/jobs/${jobId}/rediscover`,
    ),
  audit: () =>
    request<{ id: number; actor: string; action: string; entity_type: string; entity_id: string; payload: Record<string, unknown>; created_at: string; job_title: string | null }[]>(
      "/audit?limit=80",
    ),
  stats: () =>
    request<{
      candidates: number;
      claims: number;
      documents: number;
      chunks: number;
      mismatched_citations: number;
      runs: number;
      tokens: number;
      by_strength: { strength: string; n: number }[];
    }>("/stats"),
  me: () => request<{ id: string; name: string; email: string; role: string; organization: { id: string; name: string } }>("/me"),
};

export type BoardCard = RankedCandidate & {
  stage: string;
  flag_count: number;
  note_count: number;
  stage_since: string;
  coverage: Coverage[];
  gaps: Gap[];
};

export type Flag = {
  id: string;
  candidate_id: string;
  full_name: string;
  kind: string;
  severity: "low" | "medium" | "high";
  summary: string;
  document_id: string;
  start_offset: number;
  end_offset: number;
  quote: string | null;
};

export const extended = {
  dashboard: () =>
    request<{
      summary: {
        open_jobs: number;
        candidates: number;
        claims: number;
        flags: number;
        shortlisted: number;
        interviews: number;
        runs: number;
        mismatched: number;
      };
      funnel: { stage: string; n: number }[];
      skills: { slug: string; candidates: number; production: number }[];
      activity: { action: string; actor: string; entity_type: string; entity_id: string; created_at: string }[];
      flags: { kind: string; n: number }[];
    }>("/dashboard"),
  pipeline: (jobId: string) =>
    request<{ stages: string[]; board: BoardCard[] }>(`/jobs/${jobId}/pipeline`),
  moveStage: (jobId: string, candidateId: string, stage: string) =>
    request<{ ok: boolean }>(`/jobs/${jobId}/stage`, {
      method: "POST",
      body: JSON.stringify({ candidate_id: candidateId, stage }),
    }),
  addNote: (jobId: string, candidateId: string, body: string) =>
    request<{ id: string }>(`/jobs/${jobId}/notes`, {
      method: "POST",
      body: JSON.stringify({ candidate_id: candidateId, body }),
    }),
  scheduleInterview: (jobId: string, body: Record<string, unknown>) =>
    request<{ id: string }>(`/jobs/${jobId}/interviews`, { method: "POST", body: JSON.stringify(body) }),
  interviews: (jobId: string) =>
    request<
      {
        id: string;
        scheduled_at: string;
        mode: string;
        interviewer: string;
        status: string;
        focus: string[];
        feedback: { recommendation: string; notes: string; competencies: string[] } | null;
        candidate_id: string;
        full_name: string;
      }[]
    >(`/jobs/${jobId}/interviews`),
  interviewFeedback: (id: string, body: Record<string, unknown>) =>
    request<{ id: string }>(`/interviews/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  analytics: (jobId?: string) =>
    request<{
      funnel: { stage: string; n: number }[];
      reasons: { reason: string; decision: string; n: number }[];
      flags: { kind: string; severity: string; n: number }[];
      skills: { slug: string; candidates: number; production: number }[];
      scores: { bucket: number; n: number }[];
      activity: { actor_kind: string; n: number }[];
    }>(`/analytics${jobId ? `?job_id=${jobId}` : ""}`),
  flags: (jobId: string) => request<Flag[]>(`/jobs/${jobId}/flags`),
  verify: (jobId: string) => request<Record<string, unknown>>(`/jobs/${jobId}/verify`, { method: "POST" }),
  similar: (candidateId: string) =>
    request<{ candidates: { candidate_id: string; full_name: string; headline: string; content: string; similarity: number }[] }>(
      `/candidates/${candidateId}/similar`,
    ),
  copilot: (q: string, jobId: string) =>
    request<{
      tool: string;
      answer: string;
      args: Record<string, unknown>;
      engine: string;
      rows: Record<string, unknown>[];
      citations: { candidate_id: string; full_name: string; quote: string; document_id: string; start_offset: number; end_offset: number }[];
    }>(`/copilot?q=${encodeURIComponent(q)}&job_id=${jobId}`),
  bulk: (items: { text: string; filename?: string }[]) =>
    request<{ ingested: number; results: { filename: string; ok: boolean; name?: string; claims?: number; duplicate?: boolean; error?: string }[] }>(
      "/candidates/bulk",
      { method: "POST", body: JSON.stringify({ items }) },
    ),
  deleteCandidate: (id: string) => request<void>(`/candidates/${id}`, { method: "DELETE" }),
  ats: () => request<AtsOverview>("/ats"),
  atsConnect: (body: {
    client_id: string;
    client_secret: string;
    refresh_token: string;
    data_centre: string;
    label?: string;
  }) => request<{ connection: AtsConnection; visible_requisitions: number }>("/ats/zoho/connect", {
    method: "POST",
    body: JSON.stringify(body),
  }),
  atsDisconnect: (id: string) =>
    request<{ disconnected: boolean; revoked_at_provider: boolean }>(`/ats/${id}/disconnect`, { method: "POST" }),
  atsRequisitions: (id: string) => request<{ requisitions: AtsRequisition[] }>(`/ats/${id}/requisitions`),
  atsImport: (id: string, body: { provider_job_id: string; title?: string }) =>
    request<{ job_id: string; imported: boolean }>(`/ats/${id}/import`, { method: "POST", body: JSON.stringify(body) }),
  atsShortlist: (id: string, body: { job_id: string; limit?: number }) =>
    request<AtsPushResult>(`/ats/${id}/shortlist`, { method: "POST", body: JSON.stringify(body) }),
  atsDecision: (
    id: string,
    body: { job_id: string; candidate_id: string; decision: "shortlist" | "hold" | "reject"; reason?: string },
  ) => request<AtsPushResult>(`/ats/${id}/decision`, { method: "POST", body: JSON.stringify(body) }),
  atsPushes: (id: string) => request<{ pushes: AtsPush[] }>(`/ats/${id}/pushes`),
  atsLinks: (id: string) => request<{ links: AtsLink[] }>(`/ats/${id}/links`),
  evaluations: (jobId?: string) =>
    request<EvaluationSet[]>(`/evaluations${jobId ? `?job_id=${jobId}` : ""}`),
  evaluation: (setId: string) => request<EvaluationDetail>(`/evaluations/${setId}`),
  importEvaluation: (body: {
    job_id: string;
    name: string;
    k: number;
    provenance?: string;
    replace?: boolean;
    labels: { email: string; outcome: string; group?: string }[];
  }) => request<EvaluationImport>("/evaluations", { method: "POST", body: JSON.stringify(body) }),
  runEvaluation: (setId: string) =>
    request<EvaluationRun>(`/evaluations/${setId}/run`, { method: "POST" }),
  reproduceEvaluation: (runId: string) =>
    request<{
      run_id: string;
      matches: boolean;
      recorded_input_hash: string;
      recomputed_input_hash: string;
      recorded_result_hash: string;
      recomputed_result_hash: string;
      checked_at: string;
    }>(`/evaluations/runs/${runId}/reproduce`, { method: "POST" }),
};
