import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";

import { CalendarClock, CheckCircle2, Clock } from "lucide-react";

import PageHeader from "../components/PageHeader";
import { MetricCard, Pill } from "../components/ui";
import { api, extended } from "../lib/api";

export default function Interviews() {
  const { id: jobId = "" } = useParams();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["interviews", jobId], queryFn: () => extended.interviews(jobId) });
  const { data: job } = useQuery({ queryKey: ["job", jobId], queryFn: () => api.job(jobId) });

  const complete = useMutation({
    mutationFn: ({ id, recommendation }: { id: string; recommendation: string }) =>
      extended.interviewFeedback(id, {
        status: "completed",
        feedback: { recommendation, notes: "Recorded from the interview list", competencies: [] },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["interviews", jobId] }),
  });

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Requisitions", to: "/requisitions" }]}
        title="Interviews"
        subtitle={
          <>
            <Pill>{data?.length ?? 0} scheduled</Pill>
            <Pill>{(data ?? []).filter((row) => row.status === "completed").length} completed</Pill>
          </>
        }
      />
      <div className="px-4 py-4 sm:px-6">
        <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            {
              label: "Scheduled",
              hint: "still to happen",
              icon: CalendarClock,
              value: (data ?? []).filter((row) => row.status === "scheduled").length,
            },
            {
              label: "Completed",
              hint: "feedback recorded",
              icon: CheckCircle2,
              value: (data ?? []).filter((row) => row.status === "completed").length,
            },
            {
              label: "Next up",
              hint: "next interview on the calendar",
              icon: Clock,
              value: (() => {
                const next = (data ?? [])
                  .filter((row) => row.status === "scheduled" && +new Date(row.scheduled_at) > Date.now())
                  .sort((a, b) => +new Date(a.scheduled_at) - +new Date(b.scheduled_at))[0];
                return next
                  ? new Date(next.scheduled_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
                  : "none";
              })(),
            },
          ].map((stat) => (
            <MetricCard key={stat.label} label={stat.label} value={stat.value} hint={stat.hint} icon={stat.icon} />
          ))}
        </div>
        <div className="panel divide-y divide-ink-800">
          {data?.length === 0 ? <div className="p-4 text-2xs text-mist-600">No interviews yet. Schedule one from a candidate workspace.</div> : null}
          {data?.map((interview) => (
            <div key={interview.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="w-[136px] shrink-0 text-2xs text-mist-300">
                {new Date(interview.scheduled_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
              </div>
              <a href={`/candidates/${interview.candidate_id}?job_id=${jobId}`} className="w-[150px] shrink-0 truncate text-xs text-mist-100">
                {interview.full_name}
              </a>
              <Pill tone={interview.status === "completed" ? "strong" : "neutral"}>{interview.status}</Pill>
              <span className="text-2xs text-mist-600">
                {interview.interviewer} · {interview.mode}
              </span>
              <span className="flex gap-1">
                {(interview.focus ?? []).map((item) => (
                  <span key={item} className="rounded border border-ink-700 px-1.5 py-0.5 text-[10px] text-mist-500">
                    {item}
                  </span>
                ))}
              </span>
              <span className="ml-auto flex items-center gap-1.5">
                {interview.status !== "completed" ? (
                  <>
                    <button className="btn" onClick={() => complete.mutate({ id: interview.id, recommendation: "yes" })}>
                      Record yes
                    </button>
                    <button className="btn" onClick={() => complete.mutate({ id: interview.id, recommendation: "no" })}>
                      Record no
                    </button>
                  </>
                ) : (
                  <span className="text-2xs text-mist-500">
                    {interview.feedback?.recommendation?.replace("_", " ")} — {interview.feedback?.notes}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-2 text-2xs text-mist-600">
          {job?.job.title} · interview memory: focus areas recorded per interview so the next interviewer does not repeat them.
        </div>
      </div>
    </>
  );
}
