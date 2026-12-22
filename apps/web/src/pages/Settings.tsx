import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";

import AtsPanel from "../components/AtsPanel";
import PageHeader from "../components/PageHeader";
import { Pill } from "../components/ui";
import { api, apiUrl, extended } from "../lib/api";

const POLICY = [
  "Ranking criteria are the recruiter's competency graph; nothing else is scored.",
  "No protected characteristics or proxies are collected, stored or scored.",
  "Every claim cites a document span; a citation that does not match its source is rejected by the database.",
  "No candidate is rejected automatically; a thin evidence picture flags the candidate for review.",
  "Candidate data can be erased from the candidate workspace, which cascades to documents, claims and scores and writes an audit entry.",
];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2 text-2xs">
      <span className="text-mist-600">{label}</span>
      <span className="truncate text-right text-mist-300">{children}</span>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex items-baseline justify-between border-b border-ink-700 px-4 py-2.5">
        <h2 className="text-[15px] font-medium text-mist-100">{title}</h2>
        {note ? <span className="text-3xs text-mist-600">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

export default function Settings() {
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me });
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: health } = useQuery({ queryKey: ["health"], queryFn: api.health });

  return (
    <>
      <PageHeader crumbs={[{ label: "Governance" }]} title="Settings" />
      <div className="grid max-w-[1000px] grid-cols-1 gap-4 px-4 py-4 sm:px-6 lg:grid-cols-2">
        <Section title="Organisation">
          <div className="divide-y divide-ink-800">
            <Row label="Name">{me?.organization?.name}</Row>
            <Row label="Recruiter">{me?.name}</Row>
            <Row label="Email">{me?.email}</Row>
            <Row label="Role">{me?.role}</Row>
          </div>
        </Section>

        <Section title="System" note="checked live">
          <div className="divide-y divide-ink-800">
            <Row label="API">
              <Pill tone={health?.api === "up" ? "strong" : "missing"}>{health?.api ?? "—"}</Pill>
            </Row>
            <Row label="Database">
              <Pill tone={health?.database === "up" ? "strong" : "missing"}>{health?.database ?? "—"}</Pill>
            </Row>
            <Row label="Intelligence service">
              <Pill tone={health?.intelligence === "ok" ? "strong" : "missing"}>{health?.intelligence ?? "—"}</Pill>
            </Row>
            <Row label="Citations checked">
              <span className="mono-num">
                {stats?.claims ?? 0} claims · {stats?.mismatched_citations ?? 0} mismatched
              </span>
            </Row>
          </div>
        </Section>

        <div className="col-span-2">
          <Section title="Applicant tracking system" note="Zoho Recruit">
            <AtsPanel />
          </Section>
        </div>

        <div className="col-span-2">
          <Section title="Policy" note="what the product will and will not do">
            <ul className="divide-y divide-ink-800">
              {POLICY.map((line) => (
                <li key={line} className="flex items-start gap-2.5 px-4 py-2.5 text-2xs leading-relaxed text-mist-400">
                  <span className="mt-px grid h-4 w-4 shrink-0 place-items-center rounded-full bg-mint/12 text-mint">
                    <Check size={11} strokeWidth={2.5} />
                  </span>
                  {line}
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </>
  );
}
