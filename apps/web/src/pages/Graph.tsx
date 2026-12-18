import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { Pill } from "../components/ui";
import { api, apiUrl } from "../lib/api";

type GraphData = {
  competencies: { id: string; name: string; requirement: string; weight: string }[];
  candidates: { id: string; full_name: string; score: string | null; years_experience: string | null; headline: string | null }[];
  edges: { candidate_id: string; competency_id: string; n: number }[];
};

export default function Graph() {
  const [params, setParams] = useSearchParams();
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  const jobId = params.get("job_id") ?? jobs?.[0]?.id ?? "";
  const { data } = useQuery({
    queryKey: ["graph", jobId],
    queryFn: async () => {
      const response = await fetch(apiUrl(`/graph?job_id=${jobId}`));
      if (!response.ok) throw new Error("failed to load graph");
      return (await response.json()) as GraphData;
    },
    enabled: Boolean(jobId),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [minCitations, setMinCitations] = useState(1);

  const width = 980;
  const height = 620;
  const centre = { x: width / 2, y: height / 2 };
  const competencies = data?.competencies ?? [];
  const candidates = (data?.candidates ?? []).slice(0, 14);
  const edges = (data?.edges ?? []).filter((edge) => edge.n >= minCitations);

  const skillPos = new Map(
    competencies.map((competency, index) => {
      const angle = (Math.PI * 2 * index) / Math.max(1, competencies.length) - Math.PI / 2;
      return [competency.id, { x: centre.x + Math.cos(angle) * 268, y: centre.y + Math.sin(angle) * 268 }] as const;
    }),
  );
  const candidatePos = new Map(
    candidates.map((candidate, index) => {
      const angle = (Math.PI * 2 * index) / Math.max(1, candidates.length) - Math.PI / 2;
      const radius = 138 + (index % 4) * 26;
      return [candidate.id, { x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius }] as const;
    }),
  );
  const node = selected
    ? candidates.find((candidate) => candidate.id === selected) ?? competencies.find((competency) => competency.id === selected)
    : null;
  const nodeEdges = selected ? edges.filter((edge) => edge.candidate_id === selected) : [];

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intelligence" }]}
        title="Talent graph"
        subtitle={<Pill>{candidates.length} candidates · {competencies.length} competencies · {edges.length} cited links</Pill>}
        actions={
          <>
            <select
              value={jobId}
              onChange={(event) => setParams({ job_id: event.target.value })}
              className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-2xs text-mist-300"
            >
              {jobs?.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </select>
            <select
              value={minCitations}
              onChange={(event) => setMinCitations(Number(event.target.value))}
              className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-2xs text-mist-300"
            >
              {[1, 2, 3].map((value) => (
                <option key={value} value={value}>
                  {value}+ citations per link
                </option>
              ))}
            </select>
          </>
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 px-4 py-4 sm:px-6 xl:grid-cols-[1fr_280px]">
        <section className="panel overflow-hidden">
          <svg width={width} height={height} className="block">
            {edges.map((edge) => {
              const from = candidatePos.get(edge.candidate_id);
              const to = skillPos.get(edge.competency_id);
              if (!from || !to) return null;
              const dim = selected && selected !== edge.candidate_id;
              return (
                <line
                  key={`${edge.candidate_id}-${edge.competency_id}`}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke="#7C8BFF"
                  strokeOpacity={dim ? 0.05 : Math.min(0.4, 0.1 + edge.n * 0.05)}
                  strokeWidth={Math.min(2, 0.5 + edge.n * 0.25)}
                />
              );
            })}
            {competencies.map((competency) => {
              const position = skillPos.get(competency.id)!;
              return (
                <g key={competency.id} onClick={() => setSelected(competency.id)} className="cursor-pointer">
                  <circle
                    cx={position.x}
                    cy={position.y}
                    r={competency.requirement === "must" ? 11 : 8}
                    fill={competency.requirement === "must" ? "#82E4A9" : "#5A6480"}
                    fillOpacity={0.9}
                    stroke={selected === competency.id ? "#7C8BFF" : "transparent"}
                    strokeWidth={2}
                  />
                  <text
                    x={position.x}
                    y={position.y + (position.y < centre.y ? -18 : 24)}
                    textAnchor="middle"
                    fontSize={10}
                    fill="#A7B0C4"
                    stroke="#162232"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {competency.name.length > 24 ? `${competency.name.slice(0, 23)}…` : competency.name}
                  </text>
                </g>
              );
            })}
            {candidates.map((candidate, index) => {
              const position = candidatePos.get(candidate.id)!;
              const score = Number(candidate.score ?? 0);
              return (
                <g key={candidate.id} onClick={() => setSelected(candidate.id)} className="cursor-pointer">
                  <circle
                    cx={position.x}
                    cy={position.y}
                    r={7 + score / 14}
                    fill="#7C8BFF"
                    fillOpacity={0.15 + score / 220}
                    stroke={selected === candidate.id ? "#7C8BFF" : "#7C8BFF"}
                    strokeWidth={selected === candidate.id ? 2.5 : 1}
                  />
                  <text
                    x={position.x}
                    y={position.y + (index % 2 === 0 ? -12 : 20)}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill="#C9D1E2"
                    stroke="#162232"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {candidate.full_name.split(" ")[0]}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className="flex items-center gap-4 border-t border-ink-700 px-4 py-2 text-3xs text-mist-600">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-mint" /> must-have skill
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#5A6480]" /> nice-to-have skill
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full border border-iris-400 bg-iris-400/25" /> candidate
            </span>
            <span className="ml-auto">line weight = number of verified citations</span>
          </div>
        </section>

        <aside className="panel px-3 py-3">
          <div className="text-2xs font-medium uppercase tracking-wide text-mist-600">Inspector</div>
          {!node ? (
            <p className="mt-2 text-2xs text-mist-500">
              Click a node. Every line is a citation: a competency edge exists only where a claim in a
              document was verified against its source span.
            </p>
          ) : (
            <div className="mt-2">
              <div className="text-[15px] font-medium text-mist-100">{"full_name" in node ? node.full_name : node.name}</div>
              {"headline" in node ? (
                <>
                  <div className="mt-0.5 text-2xs text-mist-600">{node.headline}</div>
                  <div className="mt-2 space-y-1">
                    {nodeEdges.map((edge) => {
                      const competency = competencies.find((item) => item.id === edge.competency_id);
                      return (
                        <div key={edge.competency_id} className="flex items-center justify-between text-2xs">
                          <span className="truncate text-mist-500">{competency?.name}</span>
                          <span className="mono-num text-mist-300">{edge.n}</span>
                        </div>
                      );
                    })}
                  </div>
                  <a className="btn mt-3 w-full justify-center" href={`/candidates/${node.id}?job_id=${jobId}`}>
                    Open report
                  </a>
                </>
              ) : (
                <>
                  <div className="mt-0.5 text-2xs text-mist-600">
                    {"requirement" in node ? `${node.requirement} · weight ${Number(node.weight).toFixed(1)}` : ""}
                  </div>
                  <div className="mt-2 space-y-1">
                    {edges
                      .filter((edge) => edge.competency_id === node.id)
                      .map((edge) => {
                        const candidate = candidates.find((item) => item.id === edge.candidate_id);
                        return (
                          <div key={edge.candidate_id} className={clsx("flex items-center justify-between text-2xs")}>
                            <span className="truncate text-mist-500">{candidate?.full_name}</span>
                            <span className="mono-num text-mist-300">{edge.n}</span>
                          </div>
                        );
                      })}
                  </div>
                </>
              )}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
