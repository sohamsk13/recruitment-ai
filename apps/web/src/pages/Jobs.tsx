import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MapPin, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api, apiUrl, extended } from "../lib/api";
import { retentionCopy } from "../lib/demo";
import { useSession } from "../lib/session";
import PageHeader from "../components/PageHeader";
import { Pill, ScoreBar, Spinner, Stat } from "../components/ui";

const SAMPLE = `Senior Backend Engineer - Payments
Pune, India | hybrid | 3-6 years

What you will do
- Design and ship services in Java 17 and Spring Boot
- Own PostgreSQL schemas and query performance
- Build event-driven flows on Kafka
- Run services on Docker and Kubernetes in AWS

What we need
- 3-6 years of backend experience in Java
- Strong Spring Boot and REST API design
- Hands-on PostgreSQL
- Nice to have: Terraform, observability`;

export default function Jobs() {
  const queryClient = useQueryClient();
  const { session } = useSession();
  const { data: jobs, isLoading } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  const [open, setOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [jd, setJd] = useState(SAMPLE);

  const create = useMutation({
    // Through the shared client: a page that reaches for fetch directly forgets
    // the session header, which is exactly how the write path looked broken.
    mutationFn: () =>
      api.createJob({
        title: title || "Untitled requisition",
        raw_jd: jd,
        location: "Pune, India",
      }),
    onSuccess: async (job) => {
      await api.analyze(job.id);
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
      setOpen(false);
    },
  });

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Workspace" }]}
        title="Requisitions"
        subtitle={<span className="text-2xs text-mist-600">every score traces back to a quoted line in a resume</span>}
        actions={
          <>
            <button className="btn" onClick={() => setBulkOpen((value) => !value)}>
              <Plus size={13} /> Bulk upload resumes
            </button>
            <button className="btn btn-primary" onClick={() => setOpen((value) => !value)}>
              <Plus size={13} /> New requisition
            </button>
          </>
        }
      />
      <div className="px-4 py-4 sm:px-6">

      {open ? (
        <div className="panel mt-4 p-4">
          <div className="grid gap-3">
            <input
              className="w-full rounded-lg border border-ink-600 bg-ink-850 px-3 py-2 text-sm text-mist-100 outline-none focus:border-iris-600"
              placeholder="Role title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <textarea
              className="h-44 w-full resize-none rounded-lg border border-ink-600 bg-ink-850 px-3 py-2 font-mono text-xs text-mist-300 outline-none focus:border-iris-600"
              value={jd}
              onChange={(event) => setJd(event.target.value)}
            />
            <div className="flex items-center justify-between">
              <span className="text-2xs text-mist-600">
                The JD is analysed into an editable competency graph on save.
              </span>
              <button className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>
                {create.isPending ? <Spinner /> : null} Create and analyse
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {bulkOpen ? (
        <div className="panel mt-4 p-4">
          <div className="text-2xs text-mist-500">
            Paste up to 40 resumes separated by a line containing only <span className="font-mono">---</span>.
            Each one is parsed and cited; duplicates are detected by content hash.
          </div>
          <p className="mt-2 rounded-control border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-2xs text-amber-400">
            Made-up resumes only. Anyone with the link can read what is uploaded
            here, so a real CV would be public.{" "}
            {retentionCopy(session?.upload_retention_hours)}
          </p>
          <textarea
            value={bulkText}
            onChange={(event) => setBulkText(event.target.value)}
            className="mt-2 h-32 w-full resize-none rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 font-mono text-2xs text-mist-300 outline-none focus:border-iris-500"
            placeholder={"Priya Nair\n... resume text ...\n---\nArjun Mehta\n... resume text ..."}
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-2xs text-mist-600">{bulkResult ?? ""}</span>
            <button
              className="btn btn-primary"
              onClick={async () => {
                const items = bulkText
                  .split(/^---$/m)
                  .map((chunk) => chunk.trim())
                  .filter((chunk) => chunk.length > 80)
                  .map((chunk, index) => ({ text: chunk, filename: `bulk-${index + 1}.txt` }));
                if (!items.length) {
                  setBulkResult("Nothing long enough to ingest.");
                  return;
                }
                const result = await extended.bulk(items);
                setBulkResult(`${result.ingested} of ${items.length} ingested`);
                queryClient.invalidateQueries({ queryKey: ["jobs"] });
              }}
            >
              Upload and parse
            </button>
          </div>
        </div>
      ) : null}

      {isLoading ? (
        <div className="mt-8 text-xs text-mist-500">Loading…</div>
      ) : (
        <div className="mt-5 grid gap-3">
          {jobs?.map((job) => (
            <Link
              key={job.id}
              to={`/jobs/${job.id}`}
              className="panel group flex items-center gap-6 px-5 py-4 transition hover:border-ink-600"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-sm font-medium text-mist-100">{job.title}</h2>
                  <Pill tone={job.status === "open" ? "strong" : "neutral"}>{job.status}</Pill>
                  {job.work_mode ? <Pill>{job.work_mode}</Pill> : null}
                </div>
                <div className="mt-1.5 flex items-center gap-3 text-2xs text-mist-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={10} /> {job.location}
                  </span>
                  {job.min_years ? (
                    <span>
                      {Number(job.min_years)}–{Number(job.max_years ?? job.min_years)} yrs
                    </span>
                  ) : null}
                  {job.salary_min_lpa ? (
                    <span>
                      ₹{Number(job.salary_min_lpa)}–{Number(job.salary_max_lpa)} LPA
                    </span>
                  ) : null}
                  <span>{job.competencies ?? 0} competencies · {job.musts ?? 0} must-have</span>
                </div>
              </div>

              <div className="flex items-center gap-7">
                <Stat label="screened" value={job.scored ?? 0} />
                <Stat label="shortlisted" value={job.shortlisted ?? 0} />
                <Stat label="avg score" value={job.avg_score ? Number(job.avg_score).toFixed(1) : "—"} />
                <div className="w-[136px]">
                  <ScoreBar score={Number(job.avg_score ?? 0)} width={88} />
                </div>
                <ArrowRight size={14} className="text-mist-600 transition group-hover:text-mist-300" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
    </>
  );
}
