import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Link2, Loader2, Plug, ShieldCheck, Unplug } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api, extended, type AtsConnection, type AtsLink } from "../lib/api";
import { useSession } from "../lib/session";
import { Pill } from "./ui";

/** Connecting a customer's ATS.
 *
 * The credentials are pasted once, encrypted at rest and never shown again: this
 * panel can tell an organisation whether the connection is healthy, which
 * requisitions it can see and what has been pushed, and it cannot tell anyone
 * what the refresh token is.
 */

function DecisionPush({ connectionId, jobId }: { connectionId: string; jobId: string }) {
  const [candidateId, setCandidateId] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const { data: ranked } = useQuery({ queryKey: ["ranked", jobId], queryFn: () => api.ranked(jobId) });
  const push = useMutation({
    mutationFn: (decision: "shortlist" | "hold" | "reject") =>
      extended.atsDecision(connectionId, { job_id: jobId, candidate_id: candidateId, decision }),
    onSuccess: (result, decision) => {
      const outcome = result.outcomes[0];
      setNote(
        `${decision}: ${outcome?.email ?? "candidate"} ${outcome?.associated ? "recorded in the ATS" : "not confirmed by the ATS"}${
          result.replayed ? " (replayed, nothing new was written)" : ""
        }`,
      );
    },
    onError: (error: unknown) => setNote(error instanceof Error ? error.message : String(error)),
  });

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <select
        value={candidateId}
        onChange={(event) => setCandidateId(event.target.value)}
        className="rounded border border-ink-700 bg-ink-900 px-1.5 py-1 text-2xs text-mist-300"
        aria-label="Candidate"
      >
        <option value="">Pick a candidate</option>
        {(ranked ?? []).slice(0, 20).map((candidate) => (
          <option key={candidate.candidate_id} value={candidate.candidate_id}>
            {candidate.full_name} · {Number(candidate.score).toFixed(1)}
          </option>
        ))}
      </select>
      {(["shortlist", "hold", "reject"] as const).map((decision) => (
        <button
          key={decision}
          type="button"
          className="btn px-1.5 py-1 text-2xs"
          disabled={!candidateId || push.isPending}
          onClick={() => push.mutate(decision)}
        >
          {decision}
        </button>
      ))}
      {note ? <span className="text-2xs text-mist-500">{note}</span> : null}
    </div>
  );
}

function Connected({ connection }: { connection: AtsConnection }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  const { data: requisitions, isFetching } = useQuery({
    queryKey: ["ats-requisitions", connection.id],
    queryFn: () => extended.atsRequisitions(connection.id),
  });
  const { data: links } = useQuery({
    queryKey: ["ats-links", connection.id],
    queryFn: () => extended.atsLinks(connection.id),
  });
  const { data: pushes } = useQuery({
    queryKey: ["ats-pushes", connection.id],
    queryFn: () => extended.atsPushes(connection.id),
  });

  const importOpening = useMutation({
    mutationFn: (providerJobId: string) => extended.atsImport(connection.id, { provider_job_id: providerJobId }),
    onSuccess: (result) => {
      setNote(result.imported ? "Imported as a requisition." : "That opening was already imported.");
      void queryClient.invalidateQueries({ queryKey: ["ats-links", connection.id] });
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (error: unknown) => setNote(error instanceof Error ? error.message : String(error)),
  });

  const pushShortlist = useMutation({
    mutationFn: (jobId: string) => extended.atsShortlist(connection.id, { job_id: jobId, limit: 10 }),
    onSuccess: (result) => {
      setNote(
        result.replayed
          ? `Replayed the earlier push: ${result.outcomes.length} candidates, nothing written twice.`
          : `Pushed ${result.outcomes.length} candidates: ${result.outcomes.filter((outcome) => outcome.created).length} created, ${result.outcomes.filter((outcome) => !outcome.created).length} already there.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["ats-pushes", connection.id] });
    },
    onError: (error: unknown) => setNote(error instanceof Error ? error.message : String(error)),
  });

  const disconnect = useMutation({
    mutationFn: () => extended.atsDisconnect(connection.id),
    onSuccess: () => {
      setNote("Disconnected and the credential was forgotten.");
      void queryClient.invalidateQueries({ queryKey: ["ats"] });
    },
  });

  return (
    <div className="divide-y divide-ink-800">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-2xs">
        <Pill tone={connection.status === "connected" ? "strong" : connection.status === "error" ? "missing" : "neutral"}>
          {connection.status}
        </Pill>
        <span className="text-mist-300">{connection.label}</span>
        <span className="text-mist-600">data centre {connection.data_centre}</span>
        <button
          type="button"
          className="btn ml-auto px-2 py-1 text-2xs"
          onClick={() => disconnect.mutate()}
          disabled={disconnect.isPending}
        >
          {disconnect.isPending ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Unplug size={12} aria-hidden />}
          Disconnect
        </button>
      </div>
      {connection.last_error ? (
        <div className="px-4 py-2 text-2xs text-rose-400">{connection.last_error}</div>
      ) : null}

      <div className="px-4 py-2.5">
        <div className="flex items-center gap-2 text-2xs uppercase tracking-wide text-mist-600">
          <Plug size={12} aria-hidden />
          Openings in {connection.label}
          {isFetching ? <Loader2 size={11} className="animate-spin" aria-hidden /> : null}
        </div>
        {requisitions?.requisitions?.length ? (
          <ul className="mt-1.5 divide-y divide-ink-800">
            {requisitions.requisitions.map((opening) => (
              <li key={opening.id} className="flex items-center gap-2 py-1.5 text-2xs">
                <span className="min-w-0 flex-1 truncate text-mist-200">{opening.title}</span>
                <span className="text-mist-600">{opening.department ?? "—"}</span>
                <button
                  type="button"
                  className="btn px-1.5 py-0.5 text-2xs"
                  onClick={() => importOpening.mutate(opening.id)}
                  disabled={importOpening.isPending}
                >
                  Import
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-1 text-2xs text-mist-600">No openings visible to this connection.</div>
        )}
      </div>

      <div className="px-4 py-2.5">
        <div className="flex items-center gap-2 text-2xs uppercase tracking-wide text-mist-600">
          <Link2 size={12} aria-hidden />
          Linked requisitions
        </div>
        {links?.links?.length ? (
          <ul className="mt-1.5 divide-y divide-ink-800">
            {links.links.map((link: AtsLink) => (
              <li key={link.job_id} className="py-1.5 text-2xs">
                <div className="flex items-center gap-2">
                  <Link to={`/jobs/${link.job_id}`} className="min-w-0 flex-1 truncate text-mist-200 hover:text-iris-400">
                    {link.title}
                  </Link>
                  <span className="truncate text-mist-600">{link.provider_title}</span>
                  <button
                    type="button"
                    className="btn px-1.5 py-0.5 text-2xs"
                    onClick={() => pushShortlist.mutate(link.job_id)}
                    disabled={pushShortlist.isPending}
                  >
                    Push shortlist
                  </button>
                </div>
                <DecisionPush connectionId={connection.id} jobId={link.job_id} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-1 text-2xs text-mist-600">Import an opening to link it to a requisition.</div>
        )}
      </div>

      {pushes?.pushes?.length ? (
        <div className="px-4 py-2.5">
          <div className="text-2xs uppercase tracking-wide text-mist-600">Recent pushes</div>
          <ul className="mt-1.5 space-y-1">
            {pushes.pushes.slice(0, 5).map((push) => (
              <li key={push.id} className="flex items-center gap-2 text-2xs">
                <Pill tone={push.status === "succeeded" ? "strong" : push.status === "failed" ? "missing" : "partial"}>
                  {push.status}
                </Pill>
                <span className="text-mist-300">{push.kind}</span>
                <span className="truncate text-mist-600">{new Date(push.created_at).toLocaleString()}</span>
                {push.error ? <span className="truncate text-rose-400">{push.error}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {note ? <div className="px-4 py-2 text-2xs text-mint">{note}</div> : null}
    </div>
  );
}

export default function AtsPanel() {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    client_id: "",
    client_secret: "",
    refresh_token: "",
    data_centre: "in",
    label: "Zoho Recruit",
  });
  const [error, setError] = useState<string | null>(null);

  const { data, isError } = useQuery({ queryKey: ["ats"], queryFn: extended.ats, retry: false });

  const connect = useMutation({
    mutationFn: () => extended.atsConnect(form),
    onSuccess: () => {
      setError(null);
      setForm({ ...form, client_id: "", client_secret: "", refresh_token: "" });
      void queryClient.invalidateQueries({ queryKey: ["ats"] });
    },
    onError: (caught: unknown) => setError(caught instanceof Error ? caught.message : String(caught)),
  });

  if (!session?.user || isError) {
    return (
      <div className="px-4 py-3 text-2xs text-mist-500">
        Sign in as an admin to connect an applicant tracking system.
      </div>
    );
  }

  const connection = data?.connections?.[0];

  return (
    <div>
      {connection ? (
        <Connected connection={connection} />
      ) : (
        <div className="px-4 py-3">
          <p className="max-w-2xl text-2xs leading-relaxed text-mist-500">
            Connect Zoho Recruit with a refresh token from a Zoho API console client. The credential is
            encrypted at rest with a key that lives only on the API service, is never returned by any
            endpoint, and is forgotten the moment you disconnect.
          </p>
          {data && !data.secrets_configured ? (
            <div className="mt-2 rounded-control border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-2xs text-amber-400">
              The API has no ATTEST_SECRET_KEY set, so credentials cannot be stored. Set it on the API
              service first.
            </div>
          ) : null}
          <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
            {(
              [
                ["client_id", "Client ID"],
                ["client_secret", "Client secret"],
                ["refresh_token", "Refresh token"],
                ["label", "Label"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-0.5 text-2xs text-mist-600">
                {label}
                <input
                  type={key === "label" ? "text" : "password"}
                  value={form[key]}
                  onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                  className="rounded border border-ink-700 bg-ink-900 px-2 py-1 text-2xs text-mist-200"
                  autoComplete="off"
                />
              </label>
            ))}
            <label className="flex flex-col gap-0.5 text-2xs text-mist-600">
              Data centre
              <select
                value={form.data_centre}
                onChange={(event) => setForm({ ...form, data_centre: event.target.value })}
                className="rounded border border-ink-700 bg-ink-900 px-2 py-1 text-2xs text-mist-200"
              >
                {["com", "in", "eu", "com.au", "jp", "ca"].map((centre) => (
                  <option key={centre} value={centre}>
                    zoho.{centre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              className="btn btn-primary px-2.5 py-1.5 text-2xs"
              onClick={() => connect.mutate()}
              disabled={
                connect.isPending ||
                !form.client_id ||
                !form.client_secret ||
                !form.refresh_token ||
                data?.secrets_configured === false
              }
            >
              {connect.isPending ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <ArrowUpRight size={12} aria-hidden />}
              Connect
            </button>
            <span className="flex items-center gap-1 text-2xs text-mist-600">
              <ShieldCheck size={11} aria-hidden />
              checked against Zoho before it is stored
            </span>
          </div>
          {error ? <div className="mt-2 text-2xs text-rose-400">{error}</div> : null}
        </div>
      )}
    </div>
  );
}
