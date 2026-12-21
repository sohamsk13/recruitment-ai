import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, ArrowRight, Play, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import RunPanel from "../components/RunPanel";
import { Highlighted, NodeCard, Pill, Spinner } from "../components/ui";
import { api, extended, type Competency, type Run } from "../lib/api";

const NODE_META: { key: string; label: string; kind: string; colour: "green" | "blue" | "violet" | "amber" }[] = [
  { key: "plan", label: "Plan run", kind: "Orchestrator", colour: "green" },
  { key: "load_candidates", label: "Load pool", kind: "Sourcing", colour: "blue" },
  { key: "extract", label: "Extract claims", kind: "Resume intelligence", colour: "blue" },
  { key: "score", label: "Score & rank", kind: "Matching", colour: "violet" },
  { key: "verify", label: "Verify claims", kind: "Verification", colour: "amber" },
  { key: "explain", label: "Explain", kind: "Evaluation", colour: "violet" },
  { key: "finalize", label: "Publish", kind: "Orchestrator", colour: "green" },
];

function WorkflowCanvas({ run }: { run: Run | null }) {
  const byNode = new Map((run?.steps ?? []).map((step) => [step.node, step]));
  return (
    <section className="panel overflow-hidden">
      {/* On a phone this header was one row: the title wrapped to two lines, the
          pill sat on top of the subtitle, and the subtitle itself broke mid-word.
          It wraps properly below sm now, subtitle on its own line. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-ink-700 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[15px] font-medium text-mist-100">Screening workflow</h2>
          <Pill>{run ? run.status : "not run"}</Pill>
        </div>
        <span className="w-full text-2xs text-mist-600 sm:w-auto sm:flex-1 sm:text-right">
          {run?.engine === "deterministic" ? "deterministic engine" : run?.engine} · checkpoints after every node
        </span>
      </div>
      <div className="canvas-grid overflow-x-auto px-2 py-3 sm:px-4 sm:py-4">
        <div className="flex flex-wrap items-stretch gap-2">
          {NODE_META.map((node, index) => {
            const step = byNode.get(node.key);
            const status = !run
              ? "idle"
              : step
                ? step.status === "failed"
                  ? "failed"
                  : "done"
                : run.status === "running" && run.node === node.key
                  ? "running"
                  : "idle";
            return (
              <div key={node.key} className="flex items-center gap-2">
                <NodeCard
                  label={node.label}
                  kind={node.kind}
                  status={status}
                  colour={node.colour}
                  detail={step ? `${step.ms}ms` : undefined}
                />
                {index < NODE_META.length - 1 ? (
                  <ArrowRight size={12} className={clsx(step ? "text-iris-500" : "text-ink-600")} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function CompetencyRow({
  competency,
  onUpdate,
  onRemove,
}: {
  competency: Competency;
  onUpdate: (body: { weight?: number; requirement?: "must" | "nice" }) => void;
  onRemove: () => void;
}) {
  const [weight, setWeight] = useState(Number(competency.weight));
  return (
    <div className="group grid grid-cols-[1fr_auto] items-center gap-3 border-b border-ink-800 py-2 last:border-0">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs text-mist-100">{competency.name}</span>
          <span className="text-2xs text-mist-600">{competency.category}</span>
        </div>
        <div className="mt-0.5 truncate text-2xs text-mist-600" title={competency.jd_quote ?? ""}>
          {competency.jd_quote ? `“${competency.jd_quote.trim().slice(0, 72)}…”` : "added by recruiter"}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          className={clsx(
            "chip border",
            competency.requirement === "must"
              ? "border-iris-500/30 bg-iris-500/10 text-iris-500"
              : "border-ink-700 bg-ink-800 text-mist-500",
          )}
          onClick={() => onUpdate({ requirement: competency.requirement === "must" ? "nice" : "must" })}
        >
          {competency.requirement}
        </button>
        <input
          type="number"
          step="0.05"
          min="0.1"
          max="10"
          value={weight}
          onChange={(event) => setWeight(Number(event.target.value))}
          onBlur={() => weight !== Number(competency.weight) && onUpdate({ weight })}
          className="mono-num w-14 rounded-md border border-ink-700 bg-ink-900 px-1.5 py-1 text-2xs text-mist-200 outline-none focus:border-iris-500"
        />
        <button
          className="rounded-md p-1 text-mist-600 opacity-0 transition hover:text-rose-400 group-hover:opacity-100"
          onClick={onRemove}
          title="Remove competency"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}

function PipelineProgress({ jobId }: { jobId: string }) {
  const { data } = useQuery({ queryKey: ["pipeline", jobId], queryFn: () => extended.pipeline(jobId) });
  const stages = ["applied", "screening", "shortlisted", "interview", "offer", "hired"];
  const counts = stages.map((stage) => ({
    stage,
    n: (data?.board ?? []).filter((card) => (card.stage ?? "screening") === stage).length,
  }));
  const total = Math.max(1, counts.reduce((sum, row) => sum + row.n, 0));
  return (
    <section className="panel px-4 py-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-medium text-mist-100">Pipeline progress</h2>
        <span className="text-2xs text-mist-600">{total} in pipeline</span>
      </div>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-ink-800">
        {counts.map((row, index) => (
          <div
            key={row.stage}
            style={{ width: `${(row.n / total) * 100}%` }}
            className={["bg-[#8A94AB]", "bg-[#7C8BFF]", "bg-[#82E4A9]", "bg-[#4C8DFF]", "bg-[#F2B75E]", "bg-[#5BD394]"][index]}
          />
        ))}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {counts.map((row) => (
          <div key={row.stage} className="rounded-md bg-ink-850 px-2 py-1.5">
            <div className="text-[10px] capitalize text-mist-600">{row.stage}</div>
            <div className="mono-num text-xs text-mist-100">
              {row.n}
              <span className="ml-1 text-[10px] text-mist-600">{Math.round((row.n / total) * 100)}%</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function JobWorkspace() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["job", id], queryFn: () => api.job(id) });
  const [runId, setRunId] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const analyze = useMutation({
    mutationFn: () => api.analyze(id),
    onSuccess: (result) => {
      setWarnings(result.warnings ?? []);
      queryClient.invalidateQueries({ queryKey: ["job", id] });
    },
  });
  const update = useMutation({
    mutationFn: ({ competencyId, body }: { competencyId: string; body: { weight?: number; requirement?: "must" | "nice" } }) =>
      api.updateCompetency(competencyId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["job", id] }),
  });
  const remove = useMutation({
    mutationFn: (competencyId: string) => api.removeCompetency(competencyId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["job", id] }),
  });
  const screen = useMutation({
    mutationFn: () => api.screen(id),
    onSuccess: (result) => setRunId(result.run_id),
  });
  const verify = useMutation({
    mutationFn: () => extended.verify(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["job", id] }),
  });

  const spans = useMemo(
    () =>
      (data?.competencies ?? [])
        .filter((competency) => competency.jd_start !== null)
        .map((competency) => ({
          id: competency.id,
          start: competency.jd_start as number,
          end: competency.jd_end as number,
        })),
    [data],
  );

  if (isLoading || !data) return <div className="p-8 text-xs text-mist-500">Loading…</div>;
  const { job, competencies, runs } = data;
  const latestRun = runId ? runs.find((run) => run.id === runId) ?? runs[0] : runs[0] ?? null;
  const musts = competencies.filter((competency) => competency.requirement === "must").length;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Requisitions", to: "/requisitions" }]}
        title={job.title}
        subtitle={
          <>
            <Pill>{job.location}</Pill>
            <Pill>{job.work_mode}</Pill>
            <span className="text-2xs text-mist-600">
              {competencies.length} competencies · {musts} must-have
            </span>
          </>
        }
        tabs={[
          { label: "Overview", to: `/jobs/${id}`, active: true },
          { label: "Pipeline", to: `/jobs/${id}/pipeline`, active: false },
          { label: "Shortlist", to: `/jobs/${id}/triage`, active: false },
          { label: "Interviews", to: `/jobs/${id}/interviews`, active: false },
        ]}
        actions={
          <>
            <button className="btn" disabled={analyze.isPending} onClick={() => analyze.mutate()}>
              {analyze.isPending ? <Spinner /> : <RefreshCw size={12} />} Re-analyse
            </button>
            <button className="btn" disabled={verify.isPending} onClick={() => verify.mutate()}>
              {verify.isPending ? <Spinner /> : <ShieldCheck size={12} />} Verify claims
            </button>
            <button className="btn btn-primary" disabled={screen.isPending} onClick={() => screen.mutate()}>
              {screen.isPending ? <Spinner /> : <Play size={12} />} Run screening
            </button>
          </>
        }
      />

      <div className="px-6 py-4">
        {warnings.length ? (
          <div className="mb-3 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2">
            {warnings.map((warning) => (
              <div key={warning} className="flex items-start gap-1.5 text-2xs text-amber-400">
                <AlertTriangle size={11} className="mt-[2px] shrink-0" /> {warning}
              </div>
            ))}
          </div>
        ) : null}

        <WorkflowCanvas run={latestRun} />

        <div className="mt-4 grid grid-cols-1 items-start gap-4 xl:grid-cols-[1fr_430px]">
          <section className="panel overflow-hidden">
            <div className="flex items-center justify-between border-b border-ink-700 px-4 py-2.5">
              <h2 className="text-[15px] font-medium text-mist-100">Job description</h2>
              <span className="text-2xs text-mist-600">highlighted text is the citation behind each competency</span>
            </div>
            <div className="max-h-[460px] overflow-y-auto px-4 py-3">
              <Highlighted text={job.raw_jd} spans={spans} />
            </div>
          </section>

          <div className="flex flex-col gap-4">
            <PipelineProgress jobId={id!} />
            <section className="panel px-4 py-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-medium text-mist-100">Configuration · competency graph</h2>
                <span className="text-2xs text-mist-600">weights drive the score</span>
              </div>
              <div className="mt-1">
                {competencies.map((competency) => (
                  <CompetencyRow
                    key={competency.id}
                    competency={competency}
                    onUpdate={(body) => update.mutate({ competencyId: competency.id, body })}
                    onRemove={() => remove.mutate(competency.id)}
                  />
                ))}
              </div>
            </section>
            {latestRun ? (
              <RunPanel
                runId={latestRun.id}
                onFinished={() => {
                  queryClient.invalidateQueries({ queryKey: ["job", id] });
                  queryClient.invalidateQueries({ queryKey: ["ranked", id] });
                }}
              />
            ) : (
              <div className="panel p-4 text-2xs text-mist-600">
                No screening run yet. Run screening to score the pool against this graph.
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
