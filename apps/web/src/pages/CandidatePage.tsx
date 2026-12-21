import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, Check, Quote, Share2, Sparkles, TriangleAlert, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import Donut from "../components/Donut";
import PageHeader from "../components/PageHeader";
import { useSession } from "../lib/session";
import { Highlighted, Pill } from "../components/ui";
import { api, extended } from "../lib/api";

function Bar({ value, colour = "#7C8BFF" }: { value: number; colour?: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-ink-800">
      <div className="h-1.5 rounded-full" style={{ width: `${Math.max(2, value * 100)}%`, background: colour }} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <span className="text-2xs text-mist-600">{label}</span>
      <span className="text-right text-2xs text-mist-400">{value}</span>
    </div>
  );
}

export default function CandidatePage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const urlJobId = params.get("job_id") ?? "";
  const queryClient = useQueryClient();
  const [active, setActive] = useState<string | null>(null);

  const { data: bundle } = useQuery({ queryKey: ["bundle", urlJobId, id], queryFn: () => api.bundle(id, urlJobId) });
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  // A link may arrive without a requisition. The bundle resolves the one this
  // candidate was actually scored against, and every link and decision follows it.
  const jobId = urlJobId || bundle?.job_id || "";
  const job = jobs?.find((row) => row.id === jobId);
  const { data: similar } = useQuery({ queryKey: ["similar", id], queryFn: () => extended.similar(id) });
  // Opening a candidate from the whole pool means there is no requisition yet;
  // asking for /jobs//ranked with an empty id answered 500, so the query waits
  // until a requisition is known (the bundle resolves the one it was scored
  // against when the link does not carry one).
  const { data: ranked } = useQuery({
    queryKey: ["ranked", jobId],
    queryFn: () => api.ranked(jobId),
    enabled: Boolean(jobId),
  });
  const { canWrite, session } = useSession();

  const decide = useMutation({
    mutationFn: (decision: "shortlist" | "hold" | "reject") =>
      api.decide(jobId, { candidate_id: id, decision, reason_code: "strong_evidence" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bundle", jobId, id] });
      queryClient.invalidateQueries({ queryKey: ["ranked", jobId] });
    },
  });
  // Erasing is offered to the account that uploaded this document and to an
  // admin, because the erase endpoint refuses everyone else. A second tap is
  // required: this removes the document, its claims and its scores for good.
  const [confirmErase, setConfirmErase] = useState(false);
  const erase = useMutation({
    mutationFn: () => extended.deleteCandidate(id),
    onSuccess: () => {
      window.location.href = `/jobs/${jobId}/triage`;
    },
  });

  const spans = useMemo(() => {
    if (!bundle) return [];
    const rows = bundle.competencies.flatMap((competency) =>
      competency.evidence.map((row) => ({ id: row.id, start: row.start_offset, end: row.end_offset })),
    );
    for (const flag of bundle.flags) {
      if (flag.start_offset !== null && flag.end_offset !== null) {
        rows.push({ id: `flag-${flag.id}`, start: flag.start_offset, end: flag.end_offset });
      }
    }
    return rows;
  }, [bundle]);

  if (!bundle) return <div className="p-8 text-xs text-mist-500">Loading candidate…</div>;
  const { candidate, score, competencies, documents, flags, stage, notes, interviews, decisions } = bundle;
  const viewer = session?.user ?? null;
  const canErase =
    viewer !== null &&
    !session?.read_only &&
    (viewer.role === "admin" ||
      (candidate.uploaded_by_user_id !== null && candidate.uploaded_by_user_id === viewer.id) ||
      (candidate.uploaded_by_email ?? "").toLowerCase() === viewer.email.toLowerCase());
  const initials = candidate.full_name
    .split(" ")
    .map((part: string) => part[0])
    .slice(0, 2)
    .join("");
  const total = ranked?.length ?? 0;
  const rank = score?.rank ?? 0;
  const topPercent = rank && total ? Math.max(1, Math.round((rank / total) * 100)) : null;
  const strong = bundle.competencies.filter((competency) => {
    const coverage = score?.coverage.find((item) => item.slug === competency.slug);
    return coverage && coverage.coverage >= 0.85;
  });
  const gaps = score?.gaps ?? [];

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Candidates", to: `/jobs/${jobId}/triage` }, { label: candidate.full_name }]}
        title="Semantic match"
        subtitle={
          <>
            <Pill tone="accent">{score ? (stage ?? "screened") : "not screened"}</Pill>
            <span className="text-2xs text-mist-600">
              {score && job ? `against ${job.title}` : "no requisition"} ·{" "}
              {bundle.competencies.length} competencies · {documents[0]?.filename}
            </span>
          </>
        }
        actions={
          <>
            <Link className="btn" to={`/jobs/${jobId}/triage`}>
              <ArrowLeft size={12} /> Back to shortlist
            </Link>
            <Link className="btn" to={`/jobs/${jobId}/compare?ids=${id}`}>
              <Share2 size={12} /> Compare
            </Link>
            {canErase ? (
              <button
                className={clsx("btn", confirmErase && "border-rose-400/50 text-rose-400")}
                onClick={() => {
                  if (!confirmErase) {
                    setConfirmErase(true);
                    return;
                  }
                  erase.mutate();
                }}
                disabled={erase.isPending}
              >
                <Trash2 size={12} /> {confirmErase ? "Confirm erase" : "Erase"}
              </button>
            ) : null}
          </>
        }
      />

      {erase.error ? (
        <div className="mx-4 mt-3 rounded-control border border-rose-400/40 bg-rose-400/10 px-3 py-2 text-2xs text-rose-400 sm:mx-6">
          {(erase.error as Error).message}
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 px-4 py-4 lg:grid-cols-[288px_1fr] xl:grid-cols-[288px_1fr_312px] sm:px-6">
        <div className="flex flex-col gap-3">
          <section className="panel p-3.5">
            <div className="flex items-center gap-2.5">
              <div className="grid h-10 w-10 place-items-center rounded-full bg-iris-500 text-xs font-semibold text-white">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-mist-100">{candidate.full_name}</div>
                <div className="truncate text-2xs text-mist-500">
                  {candidate.headline} ·{" "}
                  {/* A CV with no dated roles parses to zero years, which is not
                      the same thing as a candidate with no experience: say so
                      rather than printing "0.0 yrs". */}
                  {Number(candidate.years_experience ?? 0) > 0
                    ? `${Number(candidate.years_experience).toFixed(1)} yrs`
                    : "years not stated"}
                </div>
              </div>
              <Pill tone="strong" className="ml-auto">AI parsed</Pill>
            </div>
            <div className="mt-2 space-y-0.5 text-2xs text-mist-500">
              <div>{candidate.location}</div>
              <div className="truncate">{candidate.email}</div>
              {candidate.phone ? <div>{candidate.phone}</div> : null}
            </div>
            <button className="btn mt-2 w-full justify-center">View full profile →</button>
          </section>

          <section className="panel p-3.5">
            <h2 className="text-2xs font-medium uppercase tracking-wide text-mist-600">Key requirements</h2>
            {competencies.length === 0 ? (
              <p className="mt-1.5 text-2xs text-mist-500">
                No requisition attached, so there is no competency graph to check against.
              </p>
            ) : null}
            <ul className="mt-1.5 space-y-1">
              {competencies
                .filter((competency) => competency.requirement === "must")
                .slice(0, 7)
                .map((competency) => (
                  <li key={competency.id} className="flex items-center gap-1.5 text-2xs text-mist-400">
                    <span className="h-1 w-1 rounded-full bg-iris-500" />
                    <span className="flex-1 truncate">{competency.name}</span>
                    <span className="text-mist-600">w {Number(competency.weight).toFixed(1)}</span>
                  </li>
                ))}
            </ul>
          </section>

          <section className="panel p-3.5">
            <h2 className="text-2xs font-medium uppercase tracking-wide text-mist-600">Matching details</h2>
            <div className="mt-1 divide-y divide-ink-800">
              <Row label="Matched on" value={new Date(score?.computed_at ?? Date.now()).toLocaleDateString("en-IN")} />
              <Row
                label="Engine"
                value={
                  score?.engine && score.engine !== "deterministic"
                    ? `${score.engine} + citations`
                    : "deterministic + citations"
                }
              />
              <Row label="Embeddings" value="bge-small-en-v1.5 · 384d" />
              <Row label="Vector search" value="pgvector · cosine" />
              <Row label="Citation guard" value="enforced in Postgres" />
              <Row label="Match id" value={<span className="font-mono">{id.slice(0, 8)}</span>} />
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-3">
          <section className="panel p-4">
            {!score ? (
              <div>
                <h2 className="text-[15px] font-medium text-mist-100">No match score yet</h2>
                <p className="mt-1.5 max-w-[560px] text-2xs leading-relaxed text-mist-500">
                  {job
                    ? `${candidate.full_name} has not been screened against ${job.title}. The resume is parsed and its claims are cited below; a score appears once the requisition runs over this candidate.`
                    : `${candidate.full_name} has not been screened against any requisition. The resume is parsed and its claims are cited below.`}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  {jobId ? (
                    <Link className="btn btn-primary" to={`/jobs/${jobId}`}>
                      Open {job ? job.title : "requisition"}
                    </Link>
                  ) : null}
                  <span className="text-2xs text-mist-600">
                    Zero would mean screened and found lacking. This is "not screened".
                  </span>
                </div>
              </div>
            ) : null}
            <div className={score ? "flex items-start justify-between" : "hidden"}>
              <div>
                <h2 className="text-[15px] font-medium text-mist-100">Overall match score</h2>
                <div className="mt-1 flex items-center gap-3">
                  <Donut
                    value={Number(score?.score ?? 0)}
                    label={Number(score?.score ?? 0) >= 75 ? "excellent" : Number(score?.score ?? 0) >= 55 ? "good" : "weak"}
                  />
                  <div className="space-y-2">
                    {topPercent ? (
                      <Pill tone="strong">Top {topPercent}% of {total} candidates</Pill>
                    ) : null}
                    <div className="text-2xs text-mist-500">
                      must-have coverage {Math.round(Number(score?.must_coverage ?? 0) * 100)}% ·{" "}
                      {score?.evidence_count ?? 0} citations
                    </div>
                    {flags.length ? (
                      <div className="inline-flex items-center gap-1 text-2xs text-amber-400">
                        <TriangleAlert size={10} /> {flags.length} claims flagged
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
              <div className="w-[240px] space-y-2">
                <div className="text-2xs font-medium text-mist-500">Score breakdown</div>
                {[
                  { label: "Must-have coverage", value: Number(score?.must_coverage ?? 0) },
                  {
                    label: "Evidence strength",
                    value: score ? Math.min(1, score.evidence_count / 20) : 0,
                  },
                  {
                    label: "Breadth",
                    value: score
                      ? score.coverage.filter((item) => item.coverage >= 0.5).length / Math.max(1, score.coverage.length)
                      : 0,
                  },
                ].map((item) => (
                  <div key={item.label}>
                    <div className="flex justify-between text-2xs text-mist-500">
                      <span>{item.label}</span>
                      <span className="mono-num">{Math.round(item.value * 100)}%</span>
                    </div>
                    <div className="mt-0.5">
                      <Bar value={item.value} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-3 rounded-lg border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-2xs text-mist-500">
              {score?.summary}
            </p>
          </section>

          <section className="panel overflow-hidden">
            <div className="border-b border-ink-700 px-4 py-2">
              <h2 className="text-[15px] font-medium text-mist-100">Detailed score breakdown</h2>
            </div>
            <table className="w-full text-2xs">
              <thead className="bg-ink-850 text-left text-mist-600">
                <tr>
                  <th className="px-3 py-1.5 font-medium">What we look for</th>
                  <th className="px-3 py-1.5 font-medium">Candidate strength</th>
                  <th className="px-3 py-1.5 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-800">
                {competencies.length === 0 ? (
                  <tr>
                    <td className="px-3 py-3 text-mist-500" colSpan={3}>
                      No competencies to score against, because no requisition is attached to this candidate.
                    </td>
                  </tr>
                ) : null}
                {competencies.map((competency) => {
                  const coverage = score?.coverage.find((item) => item.slug === competency.slug);
                  return (
                    <tr key={competency.id} className="align-top">
                      <td className="px-3 py-1.5">
                        <div className="text-mist-200">{competency.name}</div>
                        <div className="text-mist-600">{competency.category} · weight {Number(competency.weight).toFixed(2)}</div>
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex flex-wrap gap-1">
                          {competency.evidence.length ? (
                            competency.evidence.slice(0, 3).map((row) => (
                              <button
                                key={row.id}
                                onClick={() => {
                                  setActive(row.id);
                                  // The source sits below the whole competency
                                  // table, which on a phone is several screens
                                  // down: without this the tap highlighted text
                                  // the reader could not see.
                                  document
                                    .getElementById("source-document")
                                    ?.scrollIntoView({ block: "start", behavior: "smooth" });
                                }}
                                className="chip border border-ink-700 bg-ink-850 text-mist-400 hover:border-iris-500"
                                title={row.quote}
                              >
                                {row.strength}
                              </button>
                            ))
                          ) : (
                            <span className="text-mist-600">no citation</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <div className="mono-num text-mist-300">{Math.round((coverage?.coverage ?? 0) * 100)}%</div>
                        <Pill tone={(coverage?.status ?? "missing") as never}>{coverage?.status ?? "missing"}</Pill>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section id="source-document" className="panel scroll-mt-16 p-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-mist-100">Resume</h2>
              <span className="text-2xs text-mist-600">click a strength chip to locate it</span>
            </div>
            <div className="mt-2 max-h-[280px] overflow-y-auto rounded-lg border border-ink-700 bg-ink-850 p-3">
              {documents[0] ? <Highlighted text={documents[0].text} spans={spans} activeId={active} /> : null}
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-3">
          <section className="panel p-3.5">
            <h2 className="text-[15px] font-medium text-mist-100">Why this candidate matches</h2>
            {strong.length === 0 && gaps.length === 0 ? (
              <p className="mt-1.5 text-2xs text-mist-500">
                Nothing to compare yet: this candidate has no score against a requisition.
              </p>
            ) : null}
            <ul className="mt-1.5 space-y-1">
              {strong.slice(0, 5).map((competency) => (
                <li key={competency.id} className="flex items-start gap-1.5 text-2xs text-mist-400">
                  <Check size={11} className="mt-[2px] shrink-0 text-jade-400" />
                  {competency.name} evidenced in {competency.evidence[0]?.section ?? "the resume"}
                </li>
              ))}
              {gaps.slice(0, 3).map((gap) => (
                <li key={gap.slug} className="flex items-start gap-1.5 text-2xs text-mist-500">
                  <X size={11} className="mt-[2px] shrink-0 text-rose-400" />
                  {gap.name} — {gap.status === "transferable" ? "adjacent evidence only" : `no evidence (${gap.status})`}
                </li>
              ))}
            </ul>
          </section>

          <section className="panel p-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-mist-100">Skills overlap</h2>
              <div className="flex items-center gap-2 text-[10px] text-mist-600">
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-iris-500" /> matched
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-ink-600" /> missing
                </span>
              </div>
            </div>
            {score?.coverage.length ? null : (
              <p className="mt-1.5 text-2xs text-mist-500">No requisition graph to overlap against.</p>
            )}
            <div className="mt-2 space-y-1.5">
              {score?.coverage.map((item) => (
                <div key={item.slug}>
                  <div className="flex justify-between text-2xs text-mist-500">
                    <span>{item.name}</span>
                    <span className="mono-num">{Math.round(item.coverage * 100)}%</span>
                  </div>
                  <div className="mt-0.5">
                    <Bar value={item.coverage} colour={item.coverage >= 0.5 ? "#7C8BFF" : "#6E7992"} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel p-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-mist-100">Notes & interviews</h2>
              <span className="text-2xs text-mist-600">{notes.length} notes · {interviews.length} interviews</span>
            </div>
            <div className="mt-1.5 space-y-1">
              {notes.slice(0, 2).map((entry) => (
                <div key={entry.id} className="rounded-md border border-ink-700 bg-ink-850 px-2 py-1 text-2xs text-mist-400">
                  {entry.body}
                </div>
              ))}
              {interviews.slice(0, 2).map((interview) => (
                <div key={interview.id} className="flex items-center gap-1.5 text-2xs text-mist-500">
                  <Pill tone={interview.status === "completed" ? "strong" : "neutral"}>{interview.status}</Pill>
                  {new Date(interview.scheduled_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  <span className="text-mist-600">· {interview.interviewer}</span>
                </div>
              ))}
              {decisions.slice(0, 1).map((decision, index) => (
                <div key={index} className="flex items-center gap-1.5 text-2xs text-mist-500">
                  <Pill tone={decision.decision as never}>{decision.decision}</Pill>
                  {decision.reason_code?.replace(/_/g, " ")}
                </div>
              ))}
            </div>
          </section>

          <section className="panel p-3.5">
            <h2 className="text-[15px] font-medium text-mist-100">Similar candidates</h2>
            <div className="mt-1.5 space-y-1">
              {similar?.candidates.slice(0, 4).map((match) => (
                <a
                  key={match.candidate_id}
                  href={`/candidates/${match.candidate_id}?job_id=${jobId}`}
                  className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-ink-850"
                >
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-iris-500/15 text-[9px] font-semibold text-iris-500">
                    {match.full_name.split(" ").map((part: string) => part[0]).slice(0, 2).join("")}
                  </span>
                  <span className="flex-1 truncate text-2xs text-mist-300">{match.full_name}</span>
                  <span className="mono-num text-2xs text-mist-500">{Math.round(Number(match.similarity) * 100)}%</span>
                </a>
              ))}
            </div>
          </section>
        </div>
      </div>

      <div className="sticky bottom-0 border-t border-ink-700 bg-ink-900/95 px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Sparkles size={14} className="shrink-0 text-iris-500" />
          <div className="order-first min-w-0 flex-1 basis-full sm:order-none sm:basis-0">
            <div className="text-2xs font-medium text-mist-100">AI recommendation</div>
            <div className="truncate text-2xs text-mist-500">
              {score?.summary ?? "No recommendation until this candidate is screened against a requisition."}
            </div>
          </div>
          <button
            className="btn border-iris-500 bg-iris-500 text-white hover:bg-iris-600 hover:text-white"
            onClick={() => decide.mutate("shortlist")}
            disabled={!canWrite || decide.isPending}
            title={canWrite ? undefined : "Sign in to move a candidate"}
          >
            Add to shortlist
          </button>
          <button
            className="btn"
            onClick={() => decide.mutate("hold")}
            disabled={!canWrite || decide.isPending}
            title={canWrite ? undefined : "Sign in to move a candidate"}
          >
            Move to review
          </button>
          <button className="btn" onClick={() => decide.mutate("reject")}>
            Not a fit
          </button>
        </div>
      </div>
    </>
  );
}
