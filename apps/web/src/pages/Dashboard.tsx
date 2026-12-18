import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Briefcase, FileCheck2, Sparkles, TriangleAlert, Users } from "lucide-react";
import { Link } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { MetricCard, Pill } from "../components/ui";
import { api, extended } from "../lib/api";

const STAGE_ORDER = ["applied", "screening", "shortlisted", "interview", "offer", "hired", "archived"];

export default function Dashboard() {
  const { data } = useQuery({ queryKey: ["dashboard"], queryFn: extended.dashboard });
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });

  const funnel = STAGE_ORDER.map(
    (stage) => data?.funnel.find((row) => row.stage === stage) ?? { stage, n: 0 },
  );
  const max = Math.max(1, ...funnel.map((row) => row.n));

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Workspace" }]}
        title="Recruiter dashboard"
        subtitle={<Pill tone="accent">citation-enforced</Pill>}
        actions={
          <>
            <Link className="btn" to="/copilot">
              <Sparkles size={12} /> Ask the copilot
            </Link>
            <Link className="btn btn-primary" to="/requisitions">
              <Briefcase size={12} /> Requisitions
            </Link>
          </>
        }
      />
      <div className="px-4 py-4 sm:px-6 sm:py-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 sm:gap-3">
          <MetricCard label="Open requisitions" value={data?.summary.open_jobs ?? 0} hint="live reqs" icon={Briefcase} />
          <MetricCard label="Candidates" value={data?.summary.candidates ?? 0} hint="in the pool" icon={Users} />
          <MetricCard
            label="Cited claims"
            value={data?.summary.claims ?? 0}
            hint={`${data?.summary.mismatched ?? 0} mismatched against source`}
            icon={FileCheck2}
            badge={data?.summary.mismatched === 0 ? "guard clean" : undefined}
          />
          <MetricCard label="Shortlisted" value={data?.summary.shortlisted ?? 0} hint="moved by a human" icon={FileCheck2} />
          <MetricCard
            label="Flagged claims"
            value={data?.summary.flags ?? 0}
            hint="worth a second look"
            icon={TriangleAlert}
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr]">
          <div className="panel p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-mist-100">Hiring pipeline</h2>
              <span className="text-2xs text-mist-600">every stage is a human move</span>
            </div>
            <div className="mt-3 space-y-2">
              {funnel.map((row) => (
                <div key={row.stage} className="flex items-center gap-3">
                  <span className="w-[86px] shrink-0 text-2xs capitalize text-mist-500">{row.stage}</span>
                  <div className="h-5 flex-1 rounded-lg bg-ink-850">
                    <div
                      className="h-5 rounded-lg bg-gradient-to-r from-[#4A52D0] to-[#7C8BFF]"
                      style={{ width: `${Math.max(2, (row.n / max) * 100)}%` }}
                    />
                  </div>
                  <span className="mono-num w-6 text-right text-2xs text-mist-400">{row.n}</span>
                </div>
              ))}
            </div>

            <div className="mt-5">
              <h2 className="text-[15px] font-medium text-mist-100">Requisitions</h2>
              <div className="mt-2 divide-y divide-ink-800">
                {jobs?.map((job) => (
                  <Link
                    key={job.id}
                    to={`/jobs/${job.id}`}
                    className="group -mx-2 flex items-center gap-3 rounded-control px-2 py-2.5 text-xs transition hover:bg-ink-850"
                  >
                    <span className="min-w-0 flex-1 truncate text-mist-100">{job.title}</span>
                    <Pill>{job.location}</Pill>
                    <span className="mono-num text-2xs text-mist-600">{job.scored} screened</span>
                    <span className="mono-num text-2xs text-mist-600">{job.shortlisted} shortlisted</span>
                    <span className="mono-num text-2xs text-mist-400">
                      {job.avg_score ? Number(job.avg_score).toFixed(1) : "—"}
                    </span>
                    <ArrowRight size={12} className="text-mist-600 group-hover:text-mist-400" />
                  </Link>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="panel p-4">
              <h2 className="text-[15px] font-medium text-mist-100">Skills in the pool</h2>
              <div className="mt-2 space-y-1.5">
                {data?.skills.map((skill) => (
                  <div key={skill.slug} className="flex items-center gap-2 text-2xs">
                    <span className="w-[104px] shrink-0 truncate capitalize text-mist-500">
                      {skill.slug.replace(/-/g, " ")}
                    </span>
                    <div className="h-1.5 flex-1 rounded bg-ink-800">
                      <div
                        className="h-1.5 rounded bg-gradient-to-r from-[#5BD394] to-[#82E4A9]"
                        style={{ width: `${Math.min(100, (skill.production / 12) * 100)}%` }}
                      />
                    </div>
                    <span className="mono-num w-12 text-right text-mist-600">{skill.production} prod</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel p-4">
              <h2 className="text-[15px] font-medium text-mist-100">Verification flags</h2>
              <div className="mt-2 space-y-1">
                {data?.flags.length ? (
                  data.flags.map((flag) => (
                    <div key={flag.kind} className="flex items-center justify-between text-2xs">
                      <span className="capitalize text-mist-500">{flag.kind.replace(/_/g, " ")}</span>
                      <span className="mono-num text-mist-400">{flag.n}</span>
                    </div>
                  ))
                ) : (
                  <div className="text-2xs text-mist-600">Run screening to verify claims.</div>
                )}
              </div>
            </div>

            <div className="panel p-4">
              <h2 className="text-[15px] font-medium text-mist-100">Recent activity</h2>
              <div className="mt-2 space-y-1">
                {data?.activity.map((entry, index) => (
                  <div key={`${entry.action}-${index}`} className="flex items-center gap-2 text-2xs">
                    <span className="w-[64px] shrink-0 truncate text-mist-600">
                      {(() => {
                        const days = Math.floor((Date.now() - new Date(entry.created_at).getTime()) / 86_400_000);
                        return days === 0
                          ? new Date(entry.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
                          : `${days}d ago`;
                      })()}
                    </span>
                    <span className="truncate text-mist-400">{entry.action.replace(/\./g, " ")}</span>
                    <span className="ml-auto shrink-0 truncate text-mist-600">{entry.actor.split("@")[0]}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
