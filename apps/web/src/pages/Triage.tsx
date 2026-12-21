import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, Keyboard, Medal, Quote, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { CoverageBar, Highlighted, Pill, ScoreBar, Spinner } from "../components/ui";
import { api, type RankedCandidate } from "../lib/api";

const REASONS = [
  { value: "strong_evidence", label: "Strong cited evidence" },
  { value: "insufficient_evidence", label: "Thin or missing evidence" },
  { value: "years_band", label: "Outside the experience band" },
  { value: "stack_mismatch", label: "Stack mismatch" },
  { value: "transferable_only", label: "Only adjacent experience" },
  { value: "location", label: "Location or work mode" },
  { value: "compensation", label: "Compensation expectations" },
];

function DecisionPill({ decision }: { decision: RankedCandidate["decision"] }) {
  if (!decision) return <span className="chip border border-ink-700 text-mist-600">new</span>;
  return <Pill tone={decision}>{decision}</Pill>;
}

export default function Triage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { data: ranked, isLoading } = useQuery({ queryKey: ["ranked", id], queryFn: () => api.ranked(id) });
  const { data: job } = useQuery({ queryKey: ["job", id], queryFn: () => api.job(id) });
  const [index, setIndex] = useState(0);
  const [reason, setReason] = useState(REASONS[0].value);
  const [activeEvidence, setActiveEvidence] = useState<string | null>(null);
  const [showMedalists, setShowMedalists] = useState(false);

  const current = ranked?.[index];
  const { data: bundle, isFetching } = useQuery({
    queryKey: ["bundle", id, current?.candidate_id],
    queryFn: () => api.bundle(current!.candidate_id, id),
    enabled: Boolean(current?.candidate_id),
  });

  const medalists = useQuery({
    queryKey: ["rediscover", id],
    queryFn: () => api.rediscover(id),
    enabled: showMedalists,
  });

  const decide = useMutation({
    mutationFn: (decision: "shortlist" | "hold" | "reject") =>
      api.decide(id, { candidate_id: current!.candidate_id, decision, reason_code: reason }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ranked", id] }),
  });

  useEffect(() => setActiveEvidence(null), [current?.candidate_id]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (!ranked?.length) return;
      if (event.key === "j") setIndex((value) => Math.min(value + 1, ranked.length - 1));
      if (event.key === "k") setIndex((value) => Math.max(value - 1, 0));
      if (event.key === "s") decide.mutate("shortlist");
      if (event.key === "h") decide.mutate("hold");
      if (event.key === "x") decide.mutate("reject");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [ranked, decide]);

  const spans = useMemo(() => {
    if (!bundle) return [];
    return bundle.competencies.flatMap((competency) =>
      competency.evidence.map((row) => ({ id: row.id, start: row.start_offset, end: row.end_offset })),
    );
  }, [bundle]);

  if (isLoading || !ranked) return <div className="p-8 text-xs text-mist-500">Loading…</div>;

  const counts = {
    shortlisted: ranked.filter((row) => row.decision === "shortlist").length,
    rejected: ranked.filter((row) => row.decision === "reject").length,
    review: ranked.filter((row) => row.blocked).length,
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-ink-700 px-6 py-3">
        <div className="flex items-center gap-3">
          <Link to={`/jobs/${id}`} className="text-mist-600 hover:text-mist-300">
            <ArrowLeft size={15} />
          </Link>
          <div>
            <h1 className="text-sm font-semibold text-mist-100">{job?.job.title ?? "Shortlist"}</h1>
            <div className="text-2xs text-mist-600">
              {ranked.length} screened · {counts.shortlisted} shortlisted · {counts.rejected} rejected ·{" "}
              {counts.review} flagged for review
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn" onClick={() => setShowMedalists((value) => !value)}>
            <Medal size={12} /> Silver medallists
          </button>
          <div className="hidden items-center gap-1.5 text-2xs text-mist-600 sm:flex">
            <Keyboard size={12} />
            <span className="kbd">j</span>
            <span className="kbd">k</span> move
            <span className="kbd">s</span> shortlist
            <span className="kbd">h</span> hold
            <span className="kbd">x</span> reject
          </div>
        </div>
      </header>

      {showMedalists ? (
        <div className="border-b border-ink-700 bg-ink-900/60 px-6 py-3">
          <div className="flex items-center gap-2 text-2xs text-mist-500">
            <Sparkles size={11} className="text-iris-400" />
            Candidates this team already rejected on another requisition, re-ranked against this one.
            {medalists.data ? ` ${medalists.data.considered} considered.` : null}
          </div>
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {medalists.isLoading ? <Spinner /> : null}
            {medalists.data?.candidates.slice(0, 6).map((candidate) => (
              <div key={candidate.candidate_id} className="min-w-[210px] rounded-lg border border-ink-700 bg-ink-850 p-2">
                <div className="flex items-center justify-between">
                  <span className="truncate text-xs text-mist-100">{candidate.full_name}</span>
                  <span className="mono-num text-2xs text-mist-500">{candidate.score.toFixed(1)}</span>
                </div>
                <div className="mt-1 line-clamp-2 text-2xs text-mist-600">{candidate.summary}</div>
              </div>
            ))}
            {medalists.data && medalists.data.candidates.length === 0 ? (
              <span className="text-2xs text-mist-600">No rejected candidates yet.</span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[360px_1fr]">
        <div className="min-h-0 overflow-y-auto border-ink-700 lg:border-r">
          {ranked.map((row, rowIndex) => {
            const active = rowIndex === index;
            const mustGaps = row.gaps.filter((gap) => gap.requirement === "must");
            return (
              <button
                key={row.candidate_id}
                onClick={() => setIndex(rowIndex)}
                className={clsx(
                  "flex w-full flex-col gap-1.5 border-b border-ink-800 px-4 py-3 text-left transition",
                  active ? "bg-ink-850" : "hover:bg-ink-900",
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="mono-num w-5 text-2xs text-mist-600">#{row.rank}</span>
                  <Link
                    to={`/candidates/${row.candidate_id}?job_id=${id}`}
                    onClick={(event) => event.stopPropagation()}
                    className="truncate text-xs font-medium text-mist-100 hover:text-iris-500"
                  >
                    {row.full_name}
                  </Link>
                  <span className="ml-auto">
                    <DecisionPill decision={row.decision} />
                  </span>
                </div>
                <div className="flex items-center gap-2 pl-7">
                  <ScoreBar score={Number(row.score)} width={70} />
                  <span className="text-2xs text-mist-600">
                    {row.years_experience ? `${Number(row.years_experience).toFixed(1)} yrs` : "—"}
                  </span>
                  {row.blocked ? (
                    <span className="inline-flex items-center gap-0.5 text-2xs text-amber-400">
                      <TriangleAlert size={10} /> review
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1 pl-7">
                  {mustGaps.slice(0, 3).map((gap) => (
                    <span
                      key={gap.slug}
                      className={clsx(
                        "chip border",
                        gap.status === "missing"
                          ? "border-rose-400/25 bg-rose-400/10 text-rose-400"
                          : "border-ink-600 bg-ink-800 text-mist-500",
                      )}
                    >
                      {gap.name}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>

        <div className="min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {!current ? null : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-mist-100">{current.full_name}</h2>
                    <Link className="btn" to={`/candidates/${current.candidate_id}?job_id=${id}`}>
                      Candidate workspace
                    </Link>
                    <Link className="btn" to={`/jobs/${id}/compare?ids=${current.candidate_id}`}>
                      Compare
                    </Link>
                  </div>
                  <div className="mt-0.5 text-2xs text-mist-500">
                    {current.headline}
                    {current.location ? ` · ${current.location}` : ""}
                    {current.years_experience ? ` · ${Number(current.years_experience).toFixed(1)} years` : ""}
                  </div>
                </div>
                <div className="text-right">
                  <div className="mono-num text-2xl font-semibold text-mist-100">
                    {Number(current.score).toFixed(1)}
                  </div>
                  <div className="text-2xs text-mist-600">
                    must-have coverage {(Number(current.must_coverage) * 100).toFixed(0)}% ·{" "}
                    {current.evidence_count} citations
                  </div>
                </div>
              </div>

              <p className="mt-3 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-xs leading-relaxed text-mist-300">
                {current.summary}
              </p>

              {current.counterfactuals.length ? (
                <div className="mt-2 rounded-lg border border-iris-600/30 bg-iris-600/[0.07] px-3 py-2 text-2xs text-iris-400">
                  Would score {current.counterfactuals[0].projected_score} if{" "}
                  <span className="font-medium">{current.counterfactuals[0].name}</span> were evidenced
                  {current.counterfactuals[0].would_take_rank === 1 ? " — that would put them first." : "."}
                </div>
              ) : null}

              <div className="mt-4 flex items-center justify-between">
                <h3 className="text-[15px] font-medium text-mist-100">Evidence by competency</h3>
                {isFetching ? <Spinner /> : null}
              </div>

              <div className="mt-2 space-y-2">
                {bundle?.competencies.map((competency) => {
                  const coverage = current.coverage.find((item) => item.slug === competency.slug);
                  const status = coverage?.status ?? "missing";
                  return (
                    <div key={competency.id} className="rounded-lg border border-ink-700 bg-ink-900 px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-mist-100">{competency.name}</span>
                        <Pill tone={competency.requirement}>{competency.requirement}</Pill>
                        <Pill tone={status as never}>{status}</Pill>
                        <span className="ml-auto text-2xs text-mist-600">
                          weight {Number(competency.weight).toFixed(2)}
                        </span>
                        <span className="mono-num w-10 text-right text-2xs text-mist-500">
                          {Math.round((coverage?.coverage ?? 0) * 100)}%
                        </span>
                      </div>
                      <div className="mt-1.5">
                        <CoverageBar value={coverage?.coverage ?? 0} />
                      </div>
                      {coverage?.transferable_from ? (
                        <div className="mt-1 text-2xs text-mist-600">
                          No direct evidence. Partial credit from adjacent evidence only.
                        </div>
                      ) : null}
                      {competency.evidence.length ? (
                        <ul className="mt-1.5 space-y-1">
                          {competency.evidence.slice(0, 3).map((row) => (
                            <li key={row.id}>
                              <button
                                onClick={() => setActiveEvidence(row.id)}
                                className={clsx(
                                  "flex w-full items-start gap-1.5 rounded-md px-1.5 py-1 text-left text-2xs transition",
                                  activeEvidence === row.id
                                    ? "bg-iris-600/15 text-mist-100"
                                    : "text-mist-400 hover:bg-ink-850",
                                )}
                              >
                                <Quote size={10} className="mt-[3px] shrink-0 text-iris-400" />
                                <span className="min-w-0 flex-1">{row.quote}</span>
                                <span className="shrink-0 text-mist-600">
                                  {row.section} · {row.strength} · {Number(row.confidence).toFixed(2)}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="mt-1 text-2xs text-mist-600">No citation found in the documents.</div>
                      )}
                    </div>
                  );
                })}
              </div>

              {bundle?.documents[0] ? (
                <div className="mt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-medium text-mist-100">
                      Source document
                      <span className="ml-2 text-2xs font-normal text-mist-600">
                        {bundle.documents[0].filename}
                      </span>
                    </h3>
                    <span className="text-2xs text-mist-600">click a quote above to locate it</span>
                  </div>
                  <div className="panel mt-2 max-h-[300px] overflow-y-auto px-3 py-2">
                    <Highlighted text={bundle.documents[0].text} spans={spans} activeId={activeEvidence} />
                  </div>
                </div>
              ) : null}

              {/* At 360px the reason select plus three buttons overflowed the
                  row and Reject was clipped to a single letter, and the sticky
                  bar sat on top of the last cards with nothing to clear it. */}
              <div className="sticky bottom-0 mt-5 -mx-6 border-t border-ink-700 bg-ink-950/95 px-3 py-3 backdrop-blur sm:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    className="w-full rounded-lg border border-ink-600 bg-ink-850 px-2 py-1.5 text-2xs text-mist-300 outline-none sm:w-auto"
                  >
                    {REASONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn border-jade-500/40 bg-jade-500/15 text-jade-400 hover:bg-jade-500/25"
                    onClick={() => decide.mutate("shortlist")}
                  >
                    Shortlist
                  </button>
                  <button className="btn" onClick={() => decide.mutate("hold")}>
                    Hold
                  </button>
                  <button
                    className="btn border-rose-400/30 bg-rose-400/10 text-rose-400 hover:bg-rose-400/20"
                    onClick={() => decide.mutate("reject")}
                  >
                    Reject
                  </button>
                  <span className="ml-auto text-2xs text-mist-600">
                    Decisions are logged with the reason code and the recruiter who made them.
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
