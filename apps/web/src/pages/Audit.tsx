import { useQuery } from "@tanstack/react-query";

import PageHeader from "../components/PageHeader";
import { api } from "../lib/api";
import { Pill } from "../components/ui";

export default function Audit() {
  const { data } = useQuery({ queryKey: ["audit"], queryFn: api.audit });
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Governance" }]}
        title="Audit trail"
        subtitle={<span className="text-2xs text-mist-600">every score, weight change and decision, with who and when</span>}
      />
      <div className="px-4 py-4 sm:px-6">
        <div className="panel overflow-hidden">
          <div className="flex items-center gap-3 border-b border-ink-700 px-4 py-2 text-3xs uppercase tracking-wide text-mist-600">
            <span className="w-[124px] shrink-0">when</span>
            <span className="w-[104px] shrink-0">action</span>
            <span className="w-[190px] shrink-0">who</span>
            <span className="flex-1">what changed</span>
          </div>
          <div className="divide-y divide-ink-800">
            {data?.map((entry) => (
              <div key={entry.id} className="flex items-center gap-3 px-4 py-2 text-2xs transition hover:bg-ink-850/60">
                <span className="mono-num w-[124px] shrink-0 text-mist-600">
                  {new Date(entry.created_at).toLocaleString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <span className="w-[104px] shrink-0">
                  <Pill tone={toneFor(entry.action)}>{entry.action.replace(/_/g, " ")}</Pill>
                </span>
                <span className="w-[190px] shrink-0 truncate text-mist-400">{shortenActor(entry.actor)}</span>
                <span className="min-w-0 flex-1 truncate text-mist-500">
                  <span className="text-mist-300">{entry.job_title ?? entry.entity_type}</span>
                  <span className="text-mist-600"> · {entry.entity_id?.slice(0, 8)}</span>
                  <span className="text-mist-600"> · {summarise(entry.payload)}</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-mist-600" title={JSON.stringify(entry.payload)}>
                  {Object.keys(entry.payload ?? {}).length} fields logged
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function toneFor(action: string) {
  if (action.includes("hold")) return "hold";
  if (action.includes("reject")) return "reject";
  if (action.startsWith("stage")) return "accent";
  if (action.startsWith("weight")) return "strong";
  return "neutral";
}

function shortenActor(actor: string) {
  const [name, domain] = actor.split("@");
  return domain ? `${name.split(":").pop()}@${domain.split(".")[0]}` : actor;
}

function summarise(payload: Record<string, unknown>) {
  const bits: string[] = [];
  if (typeof payload.from === "string" && payload.from) bits.push(`from ${payload.from}`);
  if (typeof payload.to === "string" && payload.to) bits.push(`to ${payload.to}`);
  const reason = payload.reason ?? payload.reason_code;
  if (typeof reason === "string" && reason) bits.push(reason.replace(/_/g, " "));
  if (typeof payload.weight === "number" || typeof payload.weight === "string") bits.push(`weight ${payload.weight}`);
  if (!bits.length) {
    for (const [key, value] of Object.entries(payload ?? {})) {
      if (key === "job_id" || key === "candidate_id") continue;
      bits.push(`${key} ${String(value).replace(/_/g, " ")}`);
    }
  }
  return bits.slice(0, 3).join(" · ") || "no detail recorded";
}
