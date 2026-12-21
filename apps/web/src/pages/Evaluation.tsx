import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  FileCheck2,
  Play,
  RefreshCw,
  Scale,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { MetricCard, Pill, Spinner } from "../components/ui";
import { api, evaluationCsv, extended, type EvaluationReport } from "../lib/api";

/** Accuracy and fairness.
 *
 * The page exists to answer one question a recruiter gets asked: can you defend
 * this shortlist? It runs the ranking over a pool whose right answers are known
 * and reports what it found, who it missed and how each group was treated.
 *
 * The honesty rule is in the layout, not only the copy: when the sample is below
 * the floor, the verdict banner says so above every figure, and each number is
 * labelled with whether it can carry the claim.
 */

const pct = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined ? "—" : `${(value * 100).toFixed(digits)}%`;

const interval = (ci: [number, number] | null | undefined) =>
  ci ? `${pct(ci[0])} to ${pct(ci[1])}` : "no interval";

const VERDICT_COPY: Record<EvaluationReport["verdict"], { title: string; tone: string; chip: string }> = {
  insufficient: {
    title: "Not enough labelled data to conclude anything",
    tone: "border-amber-400/40 bg-amber-400/10",
    chip: "partial",
  },
  partial: {
    title: "Partially supported",
    tone: "border-amber-400/40 bg-amber-400/10",
    chip: "hold",
  },
  supported: {
    title: "Supported at this sample",
    tone: "border-mint/35 bg-mint/10",
    chip: "strong",
  },
};

export default function Evaluation() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [reproduced, setReproduced] = useState<{ matches: boolean; hash: string } | null>(null);

  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  const jobId = params.get("job_id") ?? "";
  const { data: sets } = useQuery({
    queryKey: ["evaluations", jobId],
    queryFn: () => extended.evaluations(jobId || undefined),
  });
  const selected = params.get("set") ?? sets?.[0]?.id ?? "";
  // A set belongs to one requisition, so when the page opens without a
  // requisition in the URL the requisition follows the set that is showing.
  // Without this the two controls disagreed with the report underneath them.
  const effectiveJob = jobId || sets?.find((set) => set.id === selected)?.job_id || "";
  const { data: detail } = useQuery({
    queryKey: ["evaluation", selected],
    queryFn: () => extended.evaluation(selected),
    enabled: Boolean(selected),
  });

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "job_id") next.delete("set");
    setParams(next);
    setReproduced(null);
  };

  const run = useMutation({
    mutationFn: () => extended.runEvaluation(selected),
    onSuccess: () => {
      setReproduced(null);
      void queryClient.invalidateQueries({ queryKey: ["evaluation", selected] });
      void queryClient.invalidateQueries({ queryKey: ["evaluations", jobId] });
    },
  });

  const reproduce = useMutation({
    mutationFn: (runId: string) => extended.reproduceEvaluation(runId),
    onSuccess: (result) => setReproduced({ matches: result.matches, hash: result.recomputed_result_hash }),
  });

  const importFile = useMutation({
    mutationFn: async (file: File) => {
      const parsed = JSON.parse(await file.text()) as {
        name?: string;
        k?: number;
        provenance?: string;
        labels?: { email: string; outcome: string; group?: string }[];
      };
      if (!Array.isArray(parsed.labels) || parsed.labels.length === 0) {
        throw new Error("that file has no labels array; expected { name, k, labels: [{ email, outcome, group }] }");
      }
      return extended.importEvaluation({
        job_id: effectiveJob,
        name: parsed.name ?? file.name.replace(/\.json$/i, ""),
        k: parsed.k ?? 10,
        provenance: parsed.provenance ?? `imported from ${file.name}`,
        labels: parsed.labels,
      });
    },
    onSuccess: (result) => {
      setImportError(null);
      setImportNote(
        `Imported ${result.labels} labels` +
          (result.unmatched.length ? `; ${result.unmatched.length} email(s) are not in this pool: ${result.unmatched.join(", ")}` : "."),
      );
      setParam("set", result.set_id);
      void queryClient.invalidateQueries({ queryKey: ["evaluations", jobId] });
      void queryClient.invalidateQueries({ queryKey: ["evaluation", result.set_id] });
    },
    onError: (error: unknown) => {
      setImportNote(null);
      setImportError(error instanceof Error ? error.message : String(error));
    },
  });

  const report = detail?.run?.result ?? null;
  const verdict = report ? VERDICT_COPY[report.verdict] : null;
  const impact = report?.fairness.impact ?? null;

  async function downloadCsv() {
    if (!detail?.run) return;
    const text = await evaluationCsv(detail.run.id);
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `attest-evaluation-${detail.run.id.slice(0, 8)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Governance" }]}
        title="Accuracy & fairness"
        subtitle={
          <span className="text-2xs text-mist-500">
            does the ranking find the people a recruiter would have found?
          </span>
        }
        actions={
          <>
            <select
              value={effectiveJob}
              onChange={(event) => setParam("job_id", event.target.value)}
              className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-2xs text-mist-300"
              aria-label="Requisition"
            >
              <option value="">All requisitions</option>
              {jobs?.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </select>
            <select
              value={selected}
              onChange={(event) => setParam("set", event.target.value)}
              className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-2xs text-mist-300"
              aria-label="Labelled set"
            >
              {!sets?.length ? <option value="">No labelled set</option> : null}
              {sets?.map((set) => (
                <option key={set.id} value={set.id}>
                  {set.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn px-2.5 py-1.5 text-2xs"
              onClick={() => void downloadCsv()}
              disabled={!detail?.run}
            >
              <Download size={13} aria-hidden />
              Export
            </button>
            <button
              type="button"
              className="btn btn-primary px-2.5 py-1.5 text-2xs"
              onClick={() => run.mutate()}
              disabled={!selected || run.isPending}
            >
              {run.isPending ? <Spinner /> : <Play size={13} aria-hidden />}
              Run the report
            </button>
          </>
        }
      />

      <div className="flex flex-col gap-3 p-3 sm:p-5">
        {run.isError ? (
          <div className="panel border-rose-400/40 px-4 py-3 text-xs text-rose-400">
            {(run.error as Error).message}
          </div>
        ) : null}

        {!sets?.length ? (
          <div className="panel px-4 py-5">
            <div className="flex items-center gap-2 text-[13px] font-medium text-mist-200">
              <Upload size={15} className="text-iris-400" aria-hidden />
              Import a labelled set
            </div>
            <p className="mt-1 max-w-2xl text-xs text-mist-500">
              A JSON file of candidates whose real outcome is known. Labels are matched to this
              requisition&apos;s pool by email; anyone not in the pool is reported, never created.
            </p>
            {!effectiveJob ? (
              <p className="mt-1 text-2xs text-amber-400">
                Pick a requisition first: a labelled set belongs to one requisition, because
                precision at k is only meaningful against a specific shortlist.
              </p>
            ) : null}
            <pre className="mt-3 overflow-x-auto rounded-control border border-ink-700 bg-ink-900 p-3 text-2xs text-mist-400">
{`{
  "name": "Payments round, November",
  "k": 8,
  "provenance": "hand-labelled from the resume before the ranking ran",
  "labels": [
    { "email": "priya.nair@example.com", "outcome": "shortlisted", "group": "A" },
    { "email": "meera.iyer@example.com", "outcome": "rejected", "group": "B" }
  ]
}`}
            </pre>
            <div className="mt-3 flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) importFile.mutate(file);
                }}
              />
              <button
                type="button"
                className="btn px-2.5 py-1.5 text-2xs"
                onClick={() => fileRef.current?.click()}
                disabled={importFile.isPending || !effectiveJob}
              >
                {importFile.isPending ? <Spinner /> : <Upload size={13} aria-hidden />}
                Choose a file
              </button>
              <span className="text-2xs text-mist-600">
                group is optional; it is stored on the set only and never read by the scorer
              </span>
            </div>
            {importError ? <div className="mt-2 text-2xs text-rose-400">{importError}</div> : null}
          </div>
        ) : null}

        {importNote ? (
          <div className="panel border-mint/30 px-4 py-2.5 text-2xs text-mint">{importNote}</div>
        ) : null}

        {report && verdict ? (
          <>
            <div className={`panel ${verdict.tone} px-4 py-3.5`}>
              <div className="flex flex-wrap items-center gap-2">
                {report.verdict === "supported" ? (
                  <CheckCircle2 size={16} className="text-mint" aria-hidden />
                ) : (
                  <TriangleAlert size={16} className="text-amber-400" aria-hidden />
                )}
                <span className="text-[14px] font-medium text-mist-100">{verdict.title}</span>
                <Pill tone={verdict.chip}>{report.verdict}</Pill>
                <span className="ml-auto text-2xs text-mist-500">
                  {report.sample.labelled} labelled of {report.sample.ranked} scored, k = {report.k_effective}
                </span>
              </div>
              <p className="mt-1.5 max-w-3xl text-xs text-mist-400">{report.summary}</p>
              {report.verdict !== "supported" ? (
                <p className="mt-1 text-2xs text-mist-500">
                  To support a conclusion this set needs{" "}
                  {report.needs.labelled.short_by > 0
                    ? `${report.needs.labelled.short_by} more labelled candidate${report.needs.labelled.short_by === 1 ? "" : "s"}`
                    : "no more labels"}
                  {report.needs.per_group.length
                    ? `, and ${report.needs.per_group
                        .map((group) => `${group.short_by} more in group ${group.group}`)
                        .join(", ")}`
                    : ""}
                  . Until then every figure below describes this pool and nothing wider.
                </p>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard
                label={`Precision at ${report.precision.k}`}
                value={pct(report.precision.precision_at_k)}
                hint={`${report.precision.hits} of ${report.precision.k} in the cut are known positives · ${interval(report.precision.precision_ci)} · ${
                  report.precision.supported ? "sample supports this" : "sample too small to support this"
                }`}
                icon={Scale}
              />
              <MetricCard
                label={`Recall at ${report.precision.k}`}
                value={pct(report.precision.recall_at_k)}
                hint={`${report.precision.hits} of ${report.sample.positives} known positives found`}
                icon={FileCheck2}
              />
              <MetricCard
                label="Missed below the cut"
                value={report.misses.length}
                hint="known positives the ranking placed below k"
                icon={TriangleAlert}
              />
              <MetricCard
                label="Impact ratio"
                value={impact?.ratio === null || impact?.ratio === undefined ? "—" : impact.ratio.toFixed(2)}
                hint={
                  impact
                    ? impact.assessable
                      ? `four-fifths ${impact.four_fifths_met ? "met" : "not met"} · ${interval(impact.ratio_ci)}`
                      : "not assessable at this sample"
                    : "no group labels in this set"
                }
                icon={Scale}
              />
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              <div className="panel overflow-hidden">
                <div className="flex items-center justify-between border-b border-ink-700 px-4 py-2.5">
                  <span className="text-[13px] font-medium text-mist-200">Who the ranking missed</span>
                  <span className="text-2xs text-mist-600">known positives below k = {report.k_effective}</span>
                </div>
                {report.misses.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-mist-500">
                    Every known positive is inside the cut.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="text-2xs uppercase tracking-wide text-mist-600">
                      <tr>
                        <th className="px-4 py-1.5 font-normal">Candidate</th>
                        <th className="px-2 py-1.5 font-normal">Outcome</th>
                        <th className="px-2 py-1.5 text-right font-normal">Rank</th>
                        <th className="px-4 py-1.5 text-right font-normal">Score</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.misses.map((miss) => (
                        <tr key={miss.candidate_id} className="border-t border-ink-800">
                          <td className="px-4 py-1.5 text-mist-200">{miss.full_name ?? "removed"}</td>
                          <td className="px-2 py-1.5">
                            <Pill tone={miss.outcome === "hired" ? "strong" : "partial"}>{miss.outcome}</Pill>
                          </td>
                          <td className="mono-num px-2 py-1.5 text-right text-mist-400">#{miss.rank}</td>
                          <td className="mono-num px-4 py-1.5 text-right text-mist-400">{miss.score.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {report.surprises.length ? (
                  <div className="border-t border-ink-700 px-4 py-2.5 text-2xs text-mist-500">
                    {report.surprises.length} labelled rejection
                    {report.surprises.length === 1 ? "" : "s"} sit inside the cut:{" "}
                    {report.surprises
                      .map((row) => `${row.full_name ?? "removed"} (#${row.rank})`)
                      .join(", ")}
                    .
                  </div>
                ) : null}
              </div>

              <div className="panel overflow-hidden">
                <div className="flex items-center justify-between border-b border-ink-700 px-4 py-2.5">
                  <span className="text-[13px] font-medium text-mist-200">Selection rate by group</span>
                  <span className="text-2xs text-mist-600">share of each group inside the cut</span>
                </div>
                {!report.fairness.assessed ? (
                  <div className="px-4 py-4 text-xs text-mist-500">
                    This set has no group labels, so no group comparison is possible. Group labels are
                    optional and are stored on the set only.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="text-2xs uppercase tracking-wide text-mist-600">
                      <tr>
                        <th className="px-4 py-1.5 font-normal">Group</th>
                        <th className="px-2 py-1.5 text-right font-normal">In pool</th>
                        <th className="px-2 py-1.5 text-right font-normal">Selected</th>
                        <th className="px-2 py-1.5 text-right font-normal">Rate</th>
                        <th className="px-4 py-1.5 font-normal">95% interval</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.groups.map((group) => (
                        <tr key={group.group} className="border-t border-ink-800">
                          <td className="px-4 py-1.5 text-mist-200">{group.group}</td>
                          <td className="mono-num px-2 py-1.5 text-right text-mist-400">{group.n_ranked}</td>
                          <td className="mono-num px-2 py-1.5 text-right text-mist-400">{group.selected}</td>
                          <td className="mono-num px-2 py-1.5 text-right text-mist-100">
                            {pct(group.selection_rate)}
                          </td>
                          <td className="mono-num px-4 py-1.5 text-mist-500">{interval(group.selection_rate_ci)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {impact ? (
                  <div className="border-t border-ink-700 px-4 py-2.5 text-2xs text-mist-500">
                    Impact ratio {impact.ratio === null ? "not defined" : impact.ratio.toFixed(2)}
                    {impact.lowest && impact.highest
                      ? impact.lowest.group === impact.highest.group
                        ? ` (every group at ${pct(impact.lowest.rate)})`
                        : ` (group ${impact.lowest.group} ${pct(impact.lowest.rate)} against group ${impact.highest.group} ${pct(impact.highest.rate)})`
                      : ""}
                    .{" "}
                    {impact.assessable
                      ? `Four-fifths rule ${impact.four_fifths_met ? "met" : "not met"}; interval ${interval(impact.ratio_ci)}.`
                      : impact.reason ?? ""}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="panel px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-2xs text-mist-500">
                <span className="uppercase tracking-wide text-mist-600">Run</span>
                <code className="mono-num rounded bg-ink-850 px-1.5 py-0.5 text-[11px] text-mist-300">
                  {detail?.run?.id}
                </code>
                <span>
                  input {detail?.run?.input_hash.slice(0, 12)}… result{" "}
                  {detail?.run?.result_hash.slice(0, 12)}…
                </span>
                <button
                  type="button"
                  className="btn ml-auto px-2 py-1 text-2xs"
                  onClick={() => detail?.run && reproduce.mutate(detail.run.id)}
                  disabled={reproduce.isPending}
                >
                  {reproduce.isPending ? <Spinner /> : <RefreshCw size={12} aria-hidden />}
                  Reproduce
                </button>
              </div>
              {reproduced ? (
                <div
                  className={`mt-1.5 text-2xs ${reproduced.matches ? "text-mint" : "text-rose-400"}`}
                >
                  {reproduced.matches
                    ? `Recomputed from the stored inputs: identical result (${reproduced.hash.slice(0, 16)}…).`
                    : `Recomputation produced a different result (${reproduced.hash.slice(0, 16)}…). That is a defect, not a rounding difference.`}
                </div>
              ) : null}
              <div className="mt-1.5 text-2xs text-mist-600">
                {detail?.set.provenance
                  ? `Labels: ${detail.set.provenance}`
                  : "No provenance recorded for these labels."}
              </div>
            </div>
          </>
        ) : null}

        {selected && !detail?.run ? (
          <div className="panel px-4 py-4 text-xs text-mist-400">
            This set has no run yet. Running the report scores the current ranking against its{" "}
            {detail?.labels.length ?? 0} labels and stores the result under a run id you can reproduce.
          </div>
        ) : null}
      </div>
    </>
  );
}
