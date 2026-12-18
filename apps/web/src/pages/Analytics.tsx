import { useQuery } from "@tanstack/react-query";
import { Download, Percent, TriangleAlert, UserCheck, Users } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { MetricCard, Pill } from "../components/ui";
import { api, extended } from "../lib/api";

const STAGES = ["applied", "screening", "shortlisted", "interview", "offer", "hired", "archived"];

export default function Analytics() {
  const [params, setParams] = useSearchParams();
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  const scopeId = params.get("job_id") ?? "";
  const scope = jobs?.find((job) => job.id === scopeId);
  const { data } = useQuery({
    queryKey: ["analytics", scopeId],
    queryFn: () => extended.analytics(scopeId || undefined),
  });
  const funnel = STAGES.map((stage) => data?.funnel.find((row) => row.stage === stage) ?? { stage, n: 0 });
  const screened = funnel.find((row) => row.stage === "screening")?.n ?? 0;
  const shortlisted = funnel.find((row) => row.stage === "shortlisted")?.n ?? 0;
  const maxBucket = Math.max(1, ...(data?.scores.map((row) => row.n) ?? [1]));
  const maxFunnel = Math.max(1, ...funnel.map((row) => row.n));
  const pool = funnel.reduce((sum, row) => sum + row.n, 0);
  const kpis = [
    { label: "In screening", value: screened, note: "waiting on a decision", icon: Users },
    { label: "Shortlisted", value: shortlisted, note: "moved by a recruiter", icon: UserCheck },
    {
      label: "Shortlisted share",
      value: pool ? `${Math.round((shortlisted / pool) * 100)}%` : "—",
      note: "of the whole pool",
      icon: Percent,
    },
    {
      label: "Open flags",
      value: data?.flags.reduce((sum, row) => sum + row.n, 0) ?? 0,
      note: "need a human",
      icon: TriangleAlert,
    },
  ];

  function exportCsv() {
    const header = ["stage", "count", "conversion_from_previous"];
    const lines = funnel.map((row, index) => {
      const previous = funnel[index - 1];
      const conversion =
        previous && previous.n && row.n > 0 && row.n <= previous.n ? Math.round((row.n / previous.n) * 100) : "";
      return [row.stage, row.n, conversion].join(",");
    });
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "attest-funnel.csv";
    link.click();
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intelligence" }]}
        title="Recruitment analytics"
        actions={
          <>
            <select
              value={scopeId}
              onChange={(event) => {
                const next = new URLSearchParams(params);
                if (event.target.value) next.set("job_id", event.target.value);
                else next.delete("job_id");
                setParams(next);
              }}
              className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-2xs text-mist-300"
            >
              <option value="">All requisitions</option>
              {jobs?.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </select>
            <button className="btn" onClick={exportCsv}>
              <Download size={12} /> Export funnel
            </button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-6">
        <Pill tone="strong">
          {scope ? `Scoped to ${scope.title}` : `All ${jobs?.length ?? 0} requisitions`}
        </Pill>
        <Pill>{pool ? `${shortlisted} of ${pool} in the pool shortlisted` : "no data"}</Pill>
        <span className="text-2xs text-mist-600">
          {scope
            ? "counts match this requisition's pipeline board"
            : "counts span every requisition, so screening runs higher than one board"}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 px-4 pt-3 sm:grid-cols-4 sm:gap-3 sm:px-6">
        {kpis.map((kpi) => (
          <MetricCard key={kpi.label} label={kpi.label} value={kpi.value} hint={kpi.note} icon={kpi.icon} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:px-6 sm:py-5 lg:grid-cols-2">
        <section className="panel p-4">
          <h2 className="text-[15px] font-medium text-mist-100">Stage funnel</h2>
          <div className="mt-3 space-y-2">
            {funnel.map((row) => {
              const previous = funnel[STAGES.indexOf(row.stage) - 1];
              const conversion =
                previous && previous.n && row.n > 0 && row.n <= previous.n
                  ? Math.round((row.n / previous.n) * 100)
                  : null;
              return (
                <div key={row.stage} className="flex items-center gap-2 text-2xs">
                  <span className="w-[74px] capitalize text-mist-500">{row.stage}</span>
                  <div className="h-3 flex-1 rounded bg-ink-800">
                    <div
                      className="h-3 rounded bg-iris-500/80"
                      style={{ width: `${Math.max(2, (row.n / maxFunnel) * 100)}%` }}
                    />
                  </div>
                  <span className="mono-num w-6 text-right text-mist-400">{row.n}</span>
                  <span className="w-10 text-right text-mist-600">{conversion !== null ? `${conversion}%` : ""}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel p-4">
          <h2 className="text-[15px] font-medium text-mist-100">Score distribution</h2>
          <div className="mt-3 flex h-[120px] items-end gap-1">
            {Array.from({ length: 10 }, (_, index) => {
              const bucket = data?.scores.find((row) => row.bucket === index + 1)?.n ?? 0;
              return (
                <div key={index} className="flex-1">
                  <div
                    className="rounded-t bg-iris-500/70"
                    style={{ height: `${Math.max(2, (bucket / maxBucket) * 110)}px` }}
                    title={`${index * 10}-${index * 10 + 10}: ${bucket}`}
                  />
                  <div className="mt-1 text-center text-[9px] text-mist-600">{index * 10}</div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel p-4">
          <h2 className="text-[15px] font-medium text-mist-100">Triage decisions, by reason</h2>
          <div className="mt-2 space-y-1">
            {data?.reasons.map((row, index) => (
              <div key={index} className="flex items-center gap-2 text-2xs">
                <Pill tone={row.decision as never}>{row.decision}</Pill>
                <span className="text-mist-500">{row.reason?.replace(/_/g, " ")}</span>
                <span className="ml-auto mono-num text-mist-400">{row.n}</span>
              </div>
            ))}
            {data?.reasons.length === 0 ? <div className="text-2xs text-mist-600">No decisions yet.</div> : null}
          </div>
        </section>

        <section className="panel p-4">
          <h2 className="text-[15px] font-medium text-mist-100">Verification flags</h2>
          <div className="mt-2 space-y-1">
            {data?.flags.map((row, index) => (
              <div key={index} className="flex items-center gap-2 text-2xs">
                <span className="capitalize text-mist-500">{row.kind.replace(/_/g, " ")}</span>
                <Pill tone={row.severity === "medium" ? "partial" : "neutral"}>{row.severity}</Pill>
                <span className="ml-auto mono-num text-mist-400">{row.n}</span>
              </div>
            ))}
            {data?.flags.length === 0 ? <div className="text-2xs text-mist-600">Nothing flagged.</div> : null}
          </div>
        </section>

        <section className="panel col-span-2 p-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-medium text-mist-100">Skill availability in the pool</h2>
            <span className="text-[10px] text-mist-600">
              right-hand numbers: candidates in pool, then with production evidence
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1">
            {data?.skills.map((skill) => (
              <div key={skill.slug} className="flex items-center gap-2 text-2xs">
                <span className="w-[120px] shrink-0 truncate capitalize text-mist-500">
                  {skill.slug.replace(/-/g, " ")}
                </span>
                <div className="h-1.5 flex-1 rounded bg-ink-800">
                  <div
                    className="h-1.5 rounded bg-jade-400/70"
                    style={{ width: `${Math.min(100, (skill.candidates / 24) * 100)}%` }}
                  />
                </div>
                <span className="mono-num w-9 text-right text-mist-300">{skill.candidates}</span>
                <span className="mono-num w-14 text-right text-mist-600">{skill.production}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
