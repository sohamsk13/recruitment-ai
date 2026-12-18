import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { CornerDownLeft, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import PageHeader from "../components/PageHeader";

// A tool call is shown as a call signature, not raw JSON: (job_id=..., limit=5)
function formatArgs(args: Record<string, unknown>) {
  const parts = Object.entries(args ?? {}).map(([key, value]) => {
    if (value === null || value === undefined || value === "") return `${key}=—`;
    if (typeof value === "string") return `${key}=${value.length > 14 ? `${value.slice(0, 8)}…` : value}`;
    return `${key}=${String(value)}`;
  });
  return parts.length ? parts.join(", ") : "";
}
import { Pill, Spinner } from "../components/ui";
import { api, extended } from "../lib/api";

const SUGGESTIONS = [
  "top 5 for this requisition",
  "which candidates have kafka",
  "how many shortlisted",
  "which claims are unverified",
  "most common skills in the pool",
  "compare Priya and Lakshmi",
];

export default function Copilot() {
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  const [jobId, setJobId] = useState<string>("");
  const activeJob = jobId || jobs?.[0]?.id || "";
  const [input, setInput] = useState("top 5 for this requisition");
  const [asked, setAsked] = useState<{ q: string; jobId: string } | null>(null);

  useEffect(() => {
    if (activeJob && !asked) setAsked({ q: input, jobId: activeJob });
  }, [activeJob]);

  const { data, isFetching } = useQuery({
    queryKey: ["copilot", asked?.q, asked?.jobId],
    queryFn: () => extended.copilot(asked!.q, asked!.jobId),
    enabled: Boolean(asked?.q && asked?.jobId),
  });

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intelligence" }]}
        title="Recruiter copilot"
        subtitle={<Pill tone="accent">tool calling</Pill>}
        actions={
          <select
            value={activeJob}
            onChange={(event) => setJobId(event.target.value)}
            className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-2xs text-mist-300"
          >
            {jobs?.map((job) => (
              <option key={job.id} value={job.id}>
                {job.title}
              </option>
            ))}
          </select>
        }
      />
      <div className="mx-auto max-w-[860px] px-4 py-4 sm:px-6 sm:py-5">
        <div className="panel p-4">
          <div className="flex items-center gap-2 text-2xs text-mist-500">
            <Sparkles size={12} className="text-iris-500" />
            Answers are produced by calling the platform's own queries. Every answer carries the citations it
            used, and the tool call is shown so you can check the reasoning.
          </div>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setAsked({ q: input, jobId: activeJob });
            }}
          >
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              className="flex-1 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-iris-500"
              placeholder="Ask about this requisition"
            />
            <button className="btn btn-primary" type="submit">
              {isFetching ? <Spinner /> : <CornerDownLeft size={12} />} Ask
            </button>
          </form>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                onClick={() => {
                  setInput(suggestion);
                  setAsked({ q: suggestion, jobId: activeJob });
                }}
                className="chip border border-ink-700 bg-ink-850 text-mist-500 hover:text-mist-300"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>

        {data ? (
          <div className="panel mt-4 p-4">
            <div className="flex items-center gap-2">
              <Pill tone="accent">{data.tool}</Pill>
              <span className="truncate font-mono text-2xs text-mist-600">
                ({formatArgs(data.args)})
              </span>
              <span className="ml-auto text-2xs text-mist-600">engine: {data.engine}</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-mist-100">{data.answer}</p>

            {data.rows.length ? (
              <div className="mt-3 overflow-hidden rounded-lg border border-ink-700">
                <table className="w-full text-2xs">
                  <thead className="bg-ink-850 text-left text-mist-600">
                    <tr>
                      {Object.keys(data.rows[0])
                        .filter((key) => !["coverage", "document_id", "start_offset", "end_offset", "candidate_id"].includes(key))
                        .slice(0, 5)
                        .map((key) => (
                          <th key={key} className="px-2 py-1.5 font-medium">
                            {key.replace(/_/g, " ")}
                          </th>
                        ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-800">
                    {data.rows.slice(0, 8).map((row, index) => (
                      <tr key={index} className="text-mist-400">
                        {Object.entries(row)
                          .filter(([key]) => !["coverage", "document_id", "start_offset", "end_offset", "candidate_id"].includes(key))
                          .slice(0, 5)
                          .map(([key, value]) => (
                            <td key={key} className="max-w-[220px] truncate px-2 py-1.5">
                              {typeof value === "object" ? JSON.stringify(value).slice(0, 60) : String(value ?? "—")}
                            </td>
                          ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {data.citations.length ? (
              <div className="mt-3">
                <div className="text-2xs uppercase tracking-wide text-mist-600">Citations</div>
                <div className="mt-1 space-y-1">
                  {data.citations.map((citation, index) => (
                    <Link
                      key={`${citation.candidate_id}-${index}`}
                      to={`/candidates/${citation.candidate_id}?job_id=${activeJob}`}
                      className={clsx(
                        "block rounded-md border border-ink-700 bg-ink-850 px-2 py-1.5 text-2xs text-mist-400 hover:border-ink-600",
                      )}
                    >
                      <span className="font-medium text-mist-300">{citation.full_name}</span>
                      <span className="ml-1.5 text-mist-600">
                        chars {citation.start_offset}–{citation.end_offset}
                      </span>
                      <div className="mt-0.5 line-clamp-2 text-mist-500">“{citation.quote}”</div>
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
