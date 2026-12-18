import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowUpRight, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { Pill, ScoreBar } from "../components/ui";
import { api, extended, type BoardCard } from "../lib/api";

const COLUMNS: { stage: string; label: string; dot: string }[] = [
  { stage: "applied", label: "Applied", dot: "#8A94AB" },
  { stage: "screening", label: "AI screening", dot: "#7C8BFF" },
  { stage: "shortlisted", label: "Shortlisted", dot: "#82E4A9" },
  { stage: "interview", label: "Interview", dot: "#4C8DFF" },
  { stage: "offer", label: "Offer", dot: "#F2B75E" },
  { stage: "hired", label: "Hired", dot: "#5BD394" },
  { stage: "archived", label: "Archived", dot: "#6E7992" },
];

export default function Pipeline() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const { data: jobs } = useQuery({ queryKey: ["jobs"], queryFn: api.jobs });
  const jobId = id ?? jobs?.[0]?.id;
  const job = jobs?.find((item) => item.id === jobId);
  const { data } = useQuery({
    queryKey: ["pipeline", jobId],
    queryFn: () => extended.pipeline(jobId!),
    enabled: Boolean(jobId),
  });
  const [dragging, setDragging] = useState<string | null>(null);

  const move = useMutation({
    mutationFn: ({ candidateId, stage }: { candidateId: string; stage: string }) =>
      extended.moveStage(jobId!, candidateId, stage),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pipeline", jobId] }),
  });

  const grouped = useMemo(() => {
    const map: Record<string, BoardCard[]> = {};
    for (const column of COLUMNS) map[column.stage] = [];
    for (const card of data?.board ?? []) {
      const stage = card.stage in map ? card.stage : "screening";
      map[stage].push(card);
    }
    return map;
  }, [data]);

  if (!jobId) return <div className="p-8 text-xs text-mist-500">No requisition yet.</div>;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Workspace" }]}
        title={job ? `Pipeline — ${job.title}` : "Pipeline"}
        subtitle={<Pill>{data?.board.length ?? 0} candidates</Pill>}
        actions={
          <>
            <Link className="btn" to={`/jobs/${jobId}`}>
              Requisition
            </Link>
            <Link className="btn btn-primary" to={`/jobs/${jobId}/triage`}>
              Open shortlist <ArrowUpRight size={12} />
            </Link>
          </>
        }
      />
      <div className="flex gap-3 overflow-x-auto px-4 py-4 sm:px-6 sm:py-5">
        {COLUMNS.map((column) => (
          <div
            key={column.stage}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => {
              if (dragging) move.mutate({ candidateId: dragging, stage: column.stage });
              setDragging(null);
            }}
            className="w-[228px] shrink-0"
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-mist-500">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: column.dot }} />
                {column.label}
              </span>
              <span className="rounded bg-ink-800 px-1.5 py-0.5 text-2xs text-mist-500">
                {grouped[column.stage]?.length ?? 0}
              </span>
            </div>
            <div className="flex min-h-[120px] flex-col gap-2 rounded-xl border border-dashed border-ink-700 bg-ink-850/60 p-2">
              {grouped[column.stage]?.map((card) => (
                <div
                  key={card.candidate_id}
                  draggable
                  onDragStart={() => setDragging(card.candidate_id)}
                  onDragEnd={() => setDragging(null)}
                  className={clsx(
                    "cursor-grab rounded-lg border border-ink-700 bg-ink-900 p-2.5 shadow-panel transition",
                    dragging === card.candidate_id && "opacity-50",
                  )}
                >
                  <Link to={`/candidates/${card.candidate_id}`} className="block">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-mist-100">{card.full_name}</span>
                      {card.flag_count > 0 ? (
                        <TriangleAlert size={10} className="shrink-0 text-amber-400" />
                      ) : null}

                    </div>
                    <div className="mt-1.5">
                      <ScoreBar score={Number(card.score)} width={120} />
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-2xs text-mist-600">
                      <span>{card.years_experience ? `${Number(card.years_experience).toFixed(1)} yrs` : "—"}</span>
                      <span>·</span>
                      <span>{card.evidence_count} citations</span>
                      <span>·</span>
                      <span>{card.note_count ?? 0} notes</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-mist-600">
                      {card.stage_since
                        ? `${Math.max(0, Math.round((Date.now() - new Date(card.stage_since).getTime()) / 86_400_000))}d in stage`
                        : ""}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {card.gaps
                        .filter((gap) => gap.requirement === "must")
                        .slice(0, 2)
                        .map((gap) => (
                          <span key={gap.slug} className="chip border border-ink-700 bg-ink-850 text-mist-500">
                            {gap.name}
                          </span>
                        ))}
                    </div>
                  </Link>
                </div>
              ))}
              {grouped[column.stage]?.length === 0 ? (
                <div className="px-1 py-3 text-2xs text-mist-600">Drop a candidate here</div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
