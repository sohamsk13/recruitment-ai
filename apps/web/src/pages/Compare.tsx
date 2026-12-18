import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Trophy } from "lucide-react";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { Pill } from "../components/ui";
import { api, type Bundle } from "../lib/api";

const COLOURS = ["#B373FB", "#7C8BFF", "#4C8DFF", "#82E4A9"];

function grade(value: number) {
  if (value >= 0.85) return "A";
  if (value >= 0.7) return "B";
  if (value >= 0.55) return "C";
  if (value > 0) return "D";
  return "X";
}

function Radar({
  axes,
  series,
}: {
  axes: string[];
  series: { name: string; colour: string; values: number[] }[];
}) {
  const size = 470;
  const radius = size / 2 - 108;
  const centre = size / 2;
  const point = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / axes.length - Math.PI / 2;
    return [centre + Math.cos(angle) * radius * value, centre + Math.sin(angle) * radius * value] as const;
  };
  return (
    <svg width={size} height={size} className="mx-auto block">
      {[0.25, 0.5, 0.75, 1].map((ring) => (
        <polygon
          key={ring}
          points={axes.map((_, index) => point(index, ring).join(",")).join(" ")}
          fill="none"
          stroke="#263049"
          strokeWidth={1}
        />
      ))}
      {axes.map((axis, index) => {
        const [x, y] = point(index, 1);
        const angle = (Math.PI * 2 * index) / axes.length - Math.PI / 2;
        const labelRadius = radius + 22;
        const lx = centre + Math.cos(angle) * labelRadius;
        const ly = centre + Math.sin(angle) * labelRadius;
        const words = axis.split(" ");
        const lines: string[] = [];
        let line = "";
        for (const word of words) {
          if ((line + " " + word).trim().length > 15 && line) {
            lines.push(line.trim());
            line = word;
          } else {
            line = (line + " " + word).trim();
          }
        }
        if (line) lines.push(line.trim());
        const anchor = Math.cos(angle) > 0.25 ? "start" : Math.cos(angle) < -0.25 ? "end" : "middle";
        return (
          <g key={axis}>
            <line x1={centre} y1={centre} x2={x} y2={y} stroke="#263049" strokeWidth={1} />
            <text
              x={lx}
              y={ly}
              textAnchor={anchor}
              dominantBaseline="middle"
              fontSize={11}
              fill="#A7B0C4"
            >
              {lines.map((text, lineIndex) => (
                <tspan key={text} x={lx} dy={lineIndex === 0 ? -(lines.length - 1) * 5 : 10}>
                  {text}
                </tspan>
              ))}
            </text>
          </g>
        );
      })}
      {series.map((line) => (
        <polygon
          key={line.name}
          points={line.values.map((value, index) => point(index, Math.max(0.02, Math.min(1, value))).join(",")).join(" ")}
          fill={line.colour}
          fillOpacity={0.08}
          stroke={line.colour}
          strokeWidth={2}
        />
      ))}
      {series.map((line) =>
        line.values.map((value, index) => {
          const [x, y] = point(index, Math.max(0.02, Math.min(1, value)));
          return <circle key={`${line.name}-${index}`} cx={x} cy={y} r={2.5} fill={line.colour} />;
        }),
      )}
    </svg>
  );
}

export default function Compare() {
  const { id: jobId = "" } = useParams();
  const [params] = useSearchParams();
  const ids = (params.get("ids") ?? "").split(",").filter(Boolean).slice(0, 4);
  const [mode, setMode] = useState<"head" | "radar">(params.get("view") === "radar" ? "radar" : "head");

  const { data: bundles } = useQuery({
    queryKey: ["compare", jobId, ids.join(",")],
    queryFn: () => Promise.all(ids.map((id) => api.bundle(id, jobId))),
    enabled: ids.length > 0,
  });
  const chosen: Bundle[] = bundles ?? [];
  const competencyNames = chosen[0]?.competencies.map((competency) => competency.name) ?? [];
  const scores = chosen.map((bundle) => Number(bundle.score?.score ?? 0));
  const topIndex = scores.indexOf(Math.max(...scores, 0));
  const lead = scores.length > 1 ? Math.round((scores[topIndex] - [...scores].sort((a, b) => b - a)[1]) * 10) / 10 : 0;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Candidates", to: `/jobs/${jobId}/triage` }]}
        title={`Compare candidates (${chosen.length})`}
        actions={
          <>
            <div className="flex overflow-hidden rounded-lg border border-ink-700">
              {(["head", "radar"] as const).map((value) => (
                <button
                  key={value}
                  onClick={() => setMode(value)}
                  className={clsx(
                    "px-2.5 py-1.5 text-2xs",
                    mode === value ? "bg-iris-500 text-white" : "bg-ink-900 text-mist-500",
                  )}
                >
                  {value === "head" ? "Head-to-head" : "Radar"}
                </button>
              ))}
            </div>
            <Link className="btn" to={`/jobs/${jobId}/triage`}>
              Close
            </Link>
          </>
        }
      />

      <div className="mx-auto max-w-[1080px] px-4 py-4 sm:px-6">
        {chosen.length === 0 ? (
          <div className="panel p-6 text-xs text-mist-500">
            Pick candidates from the shortlist to compare.
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 rounded-xl border border-teal-400/40 bg-teal-400/[0.08] px-4 py-2.5">
              <Trophy size={16} className="text-teal-500" />
              <div>
                <div className="text-[15px] font-medium text-mist-100">
                  Top pick: {chosen[topIndex]?.candidate.full_name}
                </div>
                <div className="text-2xs text-mist-500">
                  Leads by {lead} pts on cited coverage · {chosen[topIndex]?.score?.evidence_count ?? 0} citations
                </div>
              </div>
            </div>

            <div className="mt-3 grid gap-2" style={{ gridTemplateColumns: `repeat(${chosen.length}, minmax(0, 1fr))` }}>
              {chosen.map((bundle, index) => (
                <Link
                  key={bundle.candidate.id}
                  to={`/candidates/${bundle.candidate.id}?job_id=${jobId}`}
                  className={clsx(
                    "panel px-3 py-2.5 transition hover:border-iris-500",
                    index === topIndex && "border-teal-400/50",
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: COLOURS[index % COLOURS.length] }} />
                    <span className="truncate text-xs font-medium text-mist-100">{bundle.candidate.full_name}</span>
                    {index === topIndex ? <Pill tone="strong" className="ml-auto">Leads</Pill> : null}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-2xs text-mist-500">
                    <span className="mono-num font-semibold text-mist-200">
                      {grade(Number(bundle.score?.score ?? 0) / 100)}
                    </span>
                    <span>{Math.round(Number(bundle.score?.score ?? 0))}%</span>
                    <span className="text-mist-600">Open report →</span>
                  </div>
                </Link>
              ))}
            </div>

            {mode === "radar" ? (
              <div className="panel mt-3 px-4 py-3">
                <div className="flex items-center justify-between">
                  <div className="text-2xs font-medium uppercase tracking-wide text-mist-600">Coverage profile</div>
                  <div className="flex gap-2">
                    {chosen.map((bundle, index) => (
                      <span key={bundle.candidate.id} className="flex items-center gap-1 text-[10px] text-mist-500">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: COLOURS[index % COLOURS.length] }} />
                        {bundle.candidate.full_name.split(" ")[0]}
                      </span>
                    ))}
                  </div>
                </div>
                <Radar
                  axes={competencyNames.slice(0, 8)}
                  series={chosen.map((bundle, index) => ({
                    name: bundle.candidate.full_name,
                    colour: COLOURS[index % COLOURS.length],
                    values: competencyNames.slice(0, 8).map((name) => {
                      const competency = bundle.competencies.find((item) => item.name === name);
                      return bundle.score?.coverage.find((item) => item.slug === competency?.slug)?.coverage ?? 0;
                    }),
                  }))}
                />
                <div className="mt-1 text-center text-[10px] text-mist-600">
                  Each axis is a competency from the job's graph; distance from centre is cited coverage.
                </div>
              </div>
            ) : null}

            <div className={mode === "radar" ? "hidden" : "panel mt-3 px-4 py-3"}>
              <div className="flex items-center justify-between">
                <div className="text-2xs font-medium uppercase tracking-wide text-mist-600">
                  Where they differ most
                </div>
                <div className="flex gap-2">
                  {chosen.map((bundle, index) => (
                    <span key={bundle.candidate.id} className="flex items-center gap-1 text-[10px] text-mist-500">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: COLOURS[index % COLOURS.length] }}
                      />
                      {bundle.candidate.full_name.split(" ")[0]}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-2 space-y-2.5">
                {competencyNames
                  .map((name) => ({
                    name,
                    values: chosen.map((bundle) => {
                      const competency = bundle.competencies.find((item) => item.name === name);
                      const coverage = bundle.score?.coverage.find((item) => item.slug === competency?.slug);
                      return coverage?.coverage ?? 0;
                    }),
                  }))
                  // biggest spread first, so the heading means what it says
                  .sort(
                    (a, b) =>
                      Math.max(...b.values) - Math.min(...b.values) - (Math.max(...a.values) - Math.min(...a.values)),
                  )
                  .map(({ name, values }) => {
                    return (
                    <div key={name} className="grid grid-cols-[110px_1fr] items-center gap-3 sm:grid-cols-[150px_1fr]">
                      <div className="truncate text-2xs text-mist-500">{name}</div>
                      <div className="space-y-1">
                        {values.map((value, index) => (
                          <div key={index} className="flex items-center gap-2">
                            <span className="mono-num w-4 text-2xs text-mist-500">
                              {grade(value)}
                            </span>
                            <div className="h-1.5 flex-1 rounded-full bg-ink-800">
                              <div
                                className="h-1.5 rounded-full"
                                style={{
                                  width: `${Math.max(2, value * 100)}%`,
                                  background: COLOURS[index % COLOURS.length],
                                  opacity: 0.85,
                                }}
                              />
                            </div>
                            <span className="mono-num w-7 text-right text-2xs text-mist-500">
                              {Math.round(value * 100)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                    );
                  })}
              </div>
            </div>

            <div className="mt-3 grid gap-2" style={{ gridTemplateColumns: `repeat(${chosen.length}, minmax(0, 1fr))` }}>
              {chosen.map((bundle) => (
                <div key={bundle.candidate.id} className="panel px-3 py-2.5">
                  <div className="text-2xs font-medium text-mist-100">What {bundle.candidate.full_name.split(" ")[0]} brings</div>
                  <ul className="mt-1 space-y-0.5">
                    {(bundle.score?.coverage ?? [])
                      .filter((item) => item.coverage >= 0.7)
                      .slice(0, 3)
                      .map((item) => (
                        <li key={item.slug} className="truncate text-2xs text-mist-500">
                          {item.name} · {item.strength ?? "cited"}
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="mt-3 flex items-center gap-2 border-t border-ink-700 pt-3">
              <span className="text-2xs text-mist-500">{chosen.length} selected</span>
              <div className="ml-1 flex gap-1">
                {chosen.map((bundle, index) => (
                  <span
                    key={bundle.candidate.id}
                    className="grid h-6 w-6 place-items-center rounded-full text-[9px] font-semibold text-white"
                    style={{ background: COLOURS[index % COLOURS.length] }}
                  >
                    {bundle.candidate.full_name.split(" ").map((part) => part[0]).slice(0, 2).join("")}
                  </span>
                ))}
              </div>
              <Link className="btn ml-auto" to={`/jobs/${jobId}/triage`}>
                Clear
              </Link>
              <Link className="btn btn-primary" to={`/jobs/${jobId}/triage`}>
                Back to shortlist
              </Link>
            </div>
          </>
        )}
      </div>
    </>
  );
}
