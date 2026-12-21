import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Download, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { Pill, ScoreBar } from "../components/ui";
import { api, type DirectoryRow } from "../lib/api";
import { retentionCopy } from "../lib/demo";
import { useSession } from "../lib/session";

export default function Candidates() {
  const [params, setParams] = useSearchParams();
  const { session } = useSession();
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  // No requisition selected means the whole pool, not the newest requisition:
  // a brand new one has nobody scored against it yet, and the page then looked
  // empty to a visitor who had just arrived from a shared link.
  const jobId = params.get("job_id") ?? "";
  const { data } = useQuery({ queryKey: ["directory", jobId], queryFn: () => api.directory(jobId) });

  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("all");
  const [minYears, setMinYears] = useState(0);

  const rows = useMemo(() => {
    const list = (data ?? []).filter((row) => {
      const haystack = `${row.full_name} ${row.headline ?? ""} ${row.location ?? ""}`.toLowerCase();
      if (query && !haystack.includes(query.toLowerCase())) return false;
      if (stage !== "all" && (row.stage ?? "screening") !== stage) return false;
      if (Number(row.years_experience ?? 0) < minYears) return false;
      return true;
    });
    return list.sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0));
  }, [data, query, stage, minYears]);

  function exportCsv() {
    const header = ["name", "headline", "location", "years", "score", "stage", "decision", "flags", "citations"];
    const lines = rows.map((row) =>
      [
        row.full_name,
        row.headline ?? "",
        row.location ?? "",
        row.years_experience ?? "",
        row.score ?? "",
        row.stage ?? "",
        row.decision ?? "",
        row.flag_count,
        row.evidence_count,
      ]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "attest-candidates.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const days = (iso: string | null) =>
    iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000)) : 0;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Workspace" }]}
        title="Candidates"
        subtitle={<Pill>{rows.length} in view</Pill>}
        actions={
          <>
            <select
              value={jobId}
              onChange={(event) => setParams({ job_id: event.target.value })}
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
              <Download size={12} /> Export CSV
            </button>
          </>
        }
      />
      <div className="px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full min-w-0 sm:w-auto sm:flex-1">
            <Search size={13} className="absolute left-3 top-2.5 text-mist-600" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search candidates"
              className="w-full rounded-lg border border-ink-700 bg-ink-900 py-2 pl-8 pr-3 text-xs text-mist-100 outline-none focus:border-iris-500"
            />
          </div>
          <select
            value={stage}
            onChange={(event) => setStage(event.target.value)}
            className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-2 text-2xs text-mist-300"
          >
            {["all", "applied", "screening", "shortlisted", "interview", "offer", "hired", "archived"].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select
            value={minYears}
            onChange={(event) => setMinYears(Number(event.target.value))}
            className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-2 text-2xs text-mist-300"
          >
            {[0, 1, 2, 3, 5, 7].map((value) => (
              <option key={value} value={value}>
                {value === 0 ? "any experience" : `${value}+ years`}
              </option>
            ))}
          </select>
        </div>

        <div className={clsx("panel mt-3 overflow-hidden", rows.length === 0 && "hidden")}>
          <table className="hidden w-full text-2xs sm:table">
            <thead className="bg-ink-850 text-left text-mist-600">
              <tr>
                <th className="px-3 py-2 font-medium">Candidate</th>
                <th className="px-3 py-2 font-medium">Match</th>
                <th className="px-3 py-2 font-medium">Stage</th>
                <th className="px-3 py-2 font-medium">Flags</th>
                <th className="px-3 py-2 font-medium">Notes</th>
                <th className="px-3 py-2 font-medium">In stage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-ink-850">
                  <td className="px-3 py-2">
                    <Link to={`/candidates/${row.id}?job_id=${jobId}`} className="flex items-center gap-2">
                      <span className="grid h-7 w-7 place-items-center rounded-full bg-iris-500/12 text-[9px] font-semibold text-iris-500">
                        {row.full_name.split(" ").map((part) => part[0]).slice(0, 2).join("")}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-mist-100">{row.full_name}</span>
                        <span className="block truncate text-mist-600">
                          {row.headline}
                          {row.location && !(row.headline ?? "").includes(row.location) ? ` · ${row.location}` : ""}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    {row.score ? <ScoreBar score={Number(row.score)} width={64} /> : <span className="text-mist-600">—</span>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-iris-500" />
                      <span className="capitalize text-mist-400">{row.stage ?? "screening"}</span>
                    </div>
                  </td>
                  <td className={clsx("px-3 py-2", row.flag_count ? "text-amber-400" : "text-mist-600")}>
                    {row.flag_count}
                  </td>
                  <td className="px-3 py-2 text-mist-500">{row.notes}</td>
                  <td className="px-3 py-2 text-mist-500">{days(row.stage_since)}d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* A six-column table on a 390px screen showed the name and nothing
            else: match, stage and flags were simply cut off. Below sm the same
            rows are cards, so the score and the stage are on the phone too. */}
        <div className="mt-3 divide-y divide-ink-800 overflow-hidden rounded-card border border-ink-700 bg-ink-900 shadow-panel sm:hidden">
          {rows.map((row) => (
            <Link
              key={row.id}
              to={`/candidates/${row.id}?job_id=${jobId}`}
              className="flex items-center gap-3 px-3 py-2.5 active:bg-ink-850"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-iris-500/12 text-[10px] font-semibold text-iris-500">
                {row.full_name.split(" ").map((part) => part[0]).slice(0, 2).join("")}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-mist-100">{row.full_name}</span>
                <span className="block truncate text-2xs text-mist-600">{row.headline}</span>
                <span className="mt-1 flex items-center gap-2 text-2xs">
                  <span className="capitalize text-mist-400">{row.stage ?? "screening"}</span>
                  {row.score ? (
                    <span className="text-mist-500">{Number(row.score).toFixed(1)} match</span>
                  ) : null}
                  {row.flag_count ? (
                    <span className="text-amber-400">{row.flag_count} flags</span>
                  ) : null}
                </span>
              </span>
              {row.score ? <ScoreBar score={Number(row.score)} width={40} /> : null}
            </Link>
          ))}
        </div>

        {rows.length === 0 ? (
          <div className="panel mt-3 px-4 py-8 text-center">
            <p className="text-xs text-mist-400">No candidates in view.</p>
            <p className="mx-auto mt-1.5 max-w-md text-2xs text-mist-600">
              This is a public demo on made-up candidates, so real CVs do not
              belong here: anyone with the link can read what is uploaded.{" "}
              {retentionCopy(session?.upload_retention_hours)}
            </p>
          </div>
        ) : null}
      </div>
    </>
  );
}
