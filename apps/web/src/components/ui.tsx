import clsx from "clsx";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

// Colour carries state and nothing else: mint is a verified claim, amber a thin one,
// rose a gap or a failed guard, indigo the product's own voice.
const TONES: Record<string, string> = {
  neutral: "bg-ink-850 text-mist-400 border border-ink-700",
  accent: "bg-iris-500/18 text-iris-400 border border-iris-500/40",
  must: "bg-iris-500/18 text-iris-400 border border-iris-500/40",
  nice: "bg-ink-850 text-mist-400 border border-ink-700",
  strong: "bg-mint/15 text-mint border border-mint/35",
  partial: "bg-amber-400/15 text-amber-400 border border-amber-400/30",
  weak: "bg-amber-400/12 text-amber-400 border border-amber-400/25",
  missing: "bg-rose-400/15 text-rose-400 border border-rose-400/30",
  transferable: "bg-ink-850 text-mist-500 border border-dashed border-ink-600",
  shortlist: "bg-mint/15 text-mint border border-mint/35",
  hold: "bg-amber-400/15 text-amber-400 border border-amber-400/30",
  reject: "bg-rose-400/15 text-rose-400 border border-rose-400/30",
};

export function IconTile({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={clsx("tile", className)}>{children}</span>;
}

export function Pill({
  tone = "neutral",
  children,
  className,
}: {
  tone?: keyof typeof TONES | string;
  children: ReactNode;
  className?: string;
}) {
  return <span className={clsx("chip", TONES[tone] ?? TONES.neutral, className)}>{children}</span>;
}

export function ScoreBar({ score, width = 84 }: { score: number; width?: number }) {
  const tone = score >= 75 ? "bg-jade-400" : score >= 55 ? "bg-amber-400" : "bg-rose-400";
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 rounded-full bg-ink-800" style={{ width }}>
        <div className={clsx("h-1.5 rounded-full", tone)} style={{ width: `${Math.min(100, score)}%` }} />
      </div>
      <span className="mono-num text-xs text-mist-400">{score.toFixed(1)}</span>
    </div>
  );
}

export function CoverageBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const tone = pct >= 85 ? "bg-jade-400" : pct >= 50 ? "bg-amber-400" : pct > 0 ? "bg-amber-400/60" : "bg-ink-700";
  return (
    <div className="h-1 w-full rounded-full bg-ink-800">
      <div className={clsx("h-1 rounded-full", tone)} style={{ width: `${Math.max(pct, 2)}%` }} />
    </div>
  );
}

export function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  badge,
}: {
  label: string;
  value: number | string;
  hint: string;
  icon: LucideIcon;
  badge?: string;
}) {
  return (
    <div className="panel px-4 py-3.5">
      <div className="flex items-center gap-2.5">
        <IconTile>
          <Icon size={15} strokeWidth={1.8} />
        </IconTile>
        <span className="text-[13px] font-medium text-mist-300">{label}</span>
      </div>
      <div className="mt-3 flex items-end gap-2">
        <span className="metric-value">{value}</span>
        {badge ? <span className="badge-good mb-1">{badge}</span> : null}
      </div>
      <div className="mt-1 text-2xs text-mist-600">{hint}</div>
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-2xs uppercase tracking-wide text-mist-600">{label}</span>
      <span className="mono-num text-sm text-mist-100">{value}</span>
      {hint ? <span className="text-2xs text-mist-600">{hint}</span> : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={clsx(
        "inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-mist-600 border-t-transparent",
        className,
      )}
    />
  );
}

export function Highlighted({
  text,
  spans,
  activeId,
}: {
  text: string;
  spans: { id: string; start: number; end: number }[];
  activeId?: string | null;
}) {
  const ordered = [...spans].sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const span of ordered) {
    if (span.start < cursor) continue;
    if (span.start > cursor) parts.push(text.slice(cursor, span.start));
    const active = span.id === activeId;
    parts.push(
      <mark
        key={`${span.id}-${span.start}`}
        className={clsx(
          "rounded px-0.5",
          active ? "bg-iris-500/35 text-mist-100 ring-1 ring-iris-400" : "bg-iris-500/15 text-iris-400",
        )}
      >
        {text.slice(span.start, span.end)}
      </mark>,
    );
    cursor = span.end;
  }
  parts.push(text.slice(cursor));
  return <pre className="whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-mist-400">{parts}</pre>;
}

export function NodeCard({
  label,
  kind,
  status,
  detail,
  colour = "blue",
}: {
  label: string;
  kind: string;
  status: "idle" | "running" | "done" | "failed";
  detail?: string;
  colour?: "green" | "blue" | "violet" | "amber" | "red";
}) {
  const statusTone: Record<string, string> = {
    done: "bg-mint/12 text-mint",
    running: "bg-amber-400/15 text-amber-400",
    failed: "bg-rose-400/15 text-rose-400",
    idle: "bg-ink-850 text-mist-500",
  };
  const dot: Record<string, string> = {
    green: "bg-jade-400",
    blue: "bg-node-blue",
    violet: "bg-node-violet",
    amber: "bg-amber-400",
    red: "bg-rose-400",
  };
  return (
    <div className="w-[176px] rounded-lg border border-ink-700 bg-ink-900 shadow-panel">
      <div
        className={clsx(
          "flex items-center justify-between rounded-t-lg border-b border-ink-700 px-2 py-1 text-[10px] font-medium",
          statusTone[status],
        )}
      >
        <span>{status === "done" ? "Ready" : status === "running" ? "Running" : status === "failed" ? "Failed" : "Idle"}</span>
        {status === "running" ? <Spinner className="border-current border-t-transparent" /> : null}
      </div>
      <div className="px-2.5 py-2">
        <div className="flex items-center gap-1.5 text-2xs uppercase tracking-wide text-mist-600">
          <span className={clsx("h-1.5 w-1.5 rounded-full", dot[colour])} />
          {kind}
        </div>
        <div className="text-[15px] font-medium text-mist-100">{label}</div>
        {detail ? <div className="mt-0.5 line-clamp-2 text-2xs text-mist-500">{detail}</div> : null}
      </div>
    </div>
  );
}
