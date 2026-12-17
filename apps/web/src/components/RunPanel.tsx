import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { CheckCircle2, CircleDashed, PlayCircle, RotateCcw, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api, apiUrl, type Run } from "../lib/api";
import { Spinner } from "./ui";

const NODE_LABELS: Record<string, string> = {
  plan: "Plan",
  load_candidates: "Load candidate pool",
  extract: "Extract cited claims",
  score: "Score and rank",
  explain: "Write rationale",
  finalize: "Publish shortlist",
};

export default function RunPanel({ runId, onFinished }: { runId: string; onFinished?: () => void }) {
  const queryClient = useQueryClient();
  const [run, setRun] = useState<Run | null>(null);
  const [resuming, setResuming] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.run(runId).then((value) => !cancelled && setRun(value)).catch(() => undefined);
    const source = new EventSource(apiUrl(`/runs/${runId}/stream`));
    sourceRef.current = source;
    source.onmessage = (event) => {
      const payload = JSON.parse(event.data) as Run & { type: string };
      setRun(payload);
      if (["succeeded", "failed", "paused"].includes(payload.status)) {
        source.close();
        queryClient.invalidateQueries({ queryKey: ["ranked"] });
        onFinished?.();
      }
    };
    source.onerror = () => source.close();
    return () => {
      cancelled = true;
      source.close();
    };
  }, [runId]);

  const steps = run?.steps ?? [];
  const progress = run?.candidates_total
    ? Math.round((run.candidates_done / run.candidates_total) * 100)
    : 0;

  return (
    <div className="panel p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium text-mist-100">
          {run?.status === "running" || run?.status === "queued" ? (
            <Spinner />
          ) : run?.status === "succeeded" ? (
            <CheckCircle2 size={14} className="text-jade-400" />
          ) : run?.status === "failed" ? (
            <XCircle size={14} className="text-rose-400" />
          ) : (
            <CircleDashed size={14} className="text-mist-500" />
          )}
          Agent run
          <span className="text-2xs font-normal text-mist-600">{run?.id.slice(0, 8)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-2xs text-mist-600">
            {run?.tokens ? `${run.tokens} tokens · $${Number(run.cost_usd).toFixed(4)}` : "no model tokens used"}
          </span>
          {run?.status === "paused" || run?.status === "failed" ? (
            <button
              className="btn"
              disabled={resuming}
              onClick={async () => {
                setResuming(true);
                try {
                  await api.resumeRun(runId);
                } finally {
                  setResuming(false);
                }
              }}
            >
              <RotateCcw size={12} /> Resume from checkpoint
            </button>
          ) : null}
        </div>
      </div>

      {run?.status === "running" ? (
        <div className="mt-3">
          <div className="h-1 w-full rounded-full bg-ink-700">
            <div className="h-1 rounded-full bg-iris-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <div className="mt-1 text-2xs text-mist-600">
            {run.candidates_done}/{run.candidates_total} candidates
          </div>
        </div>
      ) : null}

      <ol className="mt-3 space-y-1.5">
        {steps.map((step, index) => (
          <li key={`${step.node}-${index}`} className="flex items-start gap-2 text-2xs">
            <span className="mt-[3px]">
              {step.status === "succeeded" ? (
                <CheckCircle2 size={11} className="text-jade-400" />
              ) : (
                <XCircle size={11} className="text-rose-400" />
              )}
            </span>
            <span className="w-[150px] shrink-0 text-mist-300">{NODE_LABELS[step.node] ?? step.node}</span>
            <span className="min-w-0 flex-1 text-mist-600">{step.note}</span>
            <span className="mono-num shrink-0 text-mist-600">{step.ms}ms</span>
            {step.attempts > 1 ? <span className="shrink-0 text-amber-400">×{step.attempts}</span> : null}
          </li>
        ))}
        {run && steps.length === 0 ? (
          <li className="flex items-center gap-2 text-2xs text-mist-600">
            <PlayCircle size={11} /> queued…
          </li>
        ) : null}
      </ol>

      {run?.error ? (
        <div className="mt-2 rounded-md border border-rose-400/30 bg-rose-400/10 px-2 py-1.5 text-2xs text-rose-400">
          {run.error}
        </div>
      ) : null}
      {run?.status === "paused" ? (
        <div className="mt-2 rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-1.5 text-2xs text-amber-400">
          Run paused after {run.node}. Its checkpoint is stored, so resuming continues from the next node
          instead of starting over.
        </div>
      ) : null}
    </div>
  );
}

export function StepPill({ status }: { status: string }) {
  return (
    <span
      className={clsx(
        "chip",
        status === "succeeded"
          ? "bg-jade-500/15 text-jade-400"
          : status === "failed"
            ? "bg-rose-400/10 text-rose-400"
            : "bg-ink-800 text-mist-500",
      )}
    >
      {status}
    </span>
  );
}
