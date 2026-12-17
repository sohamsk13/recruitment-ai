import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import {
  BarChart3,
  FileSearch,
  LayoutDashboard,
  ShieldCheck,
  Sparkles,
  SquareKanban,
  Briefcase,
  MessageSquareQuote,
  Network,
  Search,
  Users,
  Settings as SettingsIcon,
} from "lucide-react";
import { Link, NavLink, Outlet, Route, Routes, useNavigate } from "react-router-dom";

import { api } from "./lib/api";
import Analytics from "./pages/Analytics";
import Candidates from "./pages/Candidates";
import Graph from "./pages/Graph";
import Interviews from "./pages/Interviews";
import Settings from "./pages/Settings";
import Audit from "./pages/Audit";
import CandidatePage from "./pages/CandidatePage";
import Compare from "./pages/Compare";
import Copilot from "./pages/Copilot";
import Dashboard from "./pages/Dashboard";
import JobWorkspace from "./pages/JobWorkspace";
import Jobs from "./pages/Jobs";
import Pipeline from "./pages/Pipeline";
import SearchPage from "./pages/SearchPage";
import Triage from "./pages/Triage";

function Sidebar() {
  const navigate = useNavigate();
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me });
  const clean = (stats?.mismatched_citations ?? 0) === 0;

  const groups = [
    {
      label: "Workspace",
      items: [
        { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
        { to: "/requisitions", label: "Requisitions", icon: Briefcase, end: false },
        { to: "/candidates", label: "Candidates", icon: Users, end: false },
        { to: "/pipeline", label: "Pipeline", icon: SquareKanban, end: false },
      ],
    },
    {
      label: "Intelligence",
      items: [
        { to: "/copilot", label: "Copilot", icon: MessageSquareQuote, end: false },
        { to: "/search", label: "Semantic search", icon: FileSearch, end: false },
        { to: "/graph", label: "Talent graph", icon: Network, end: false },
        { to: "/analytics", label: "Analytics", icon: BarChart3, end: false },
      ],
    },
    {
      label: "Governance",
      items: [
        { to: "/audit", label: "Audit trail", icon: ShieldCheck, end: false },
        { to: "/settings", label: "Settings", icon: SettingsIcon, end: false },
      ],
    },
  ];

  return (
    <aside className="m-3 mr-0 flex w-[236px] shrink-0 flex-col rounded-card bg-night-900 text-mist-100 shadow-panel">
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <div className="grid h-8 w-8 place-items-center rounded-tile bg-[#3A3F8F] text-[14px] font-semibold text-white">
          A
        </div>
        <div className="leading-tight">
          <div className="text-[15px] font-semibold text-white">Attest</div>
          <div className="text-3xs text-mist-600">recruiting intelligence</div>
        </div>
      </div>

      <form
        className="px-3 pb-1"
        onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("q");
          navigate(`/search?q=${encodeURIComponent(String(value ?? ""))}`);
        }}
      >
        <div className="relative">
          <Search size={13} className="absolute left-3 top-[7px] text-mist-600" />
          <input
            name="q"
            placeholder="Search people, skills, docs"
            className="w-full rounded-control border border-ink-700 bg-ink-850 py-1.5 pl-8 pr-2 text-2xs text-mist-100 placeholder:text-mist-600 outline-none focus:border-iris-400"
          />
        </div>
      </form>

      <nav className="flex flex-col gap-4 px-2 py-3">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="px-3 pb-1.5 text-3xs uppercase tracking-[0.08em] text-mist-600">{group.label}</div>
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    clsx(
                      "flex items-center gap-2.5 rounded-control px-3 py-2 text-[13px] transition",
                      isActive
                        ? "bg-[#2B2F7A] font-medium text-white"
                        : "text-mist-500 hover:bg-ink-850 hover:text-mist-100",
                    )
                  }
                >
                  <item.icon size={15} strokeWidth={1.8} />
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="mt-auto px-3 pb-3">
        <div className="rounded-card border border-ink-700 bg-gradient-to-b from-[#262B63] to-[#1A2140] p-3">
          <div className="flex items-center gap-1.5 text-3xs uppercase tracking-[0.08em] text-mist-500">
            <Sparkles size={11} className="text-iris-400" />
            citation guard
          </div>
          <div className={clsx("mono-num mt-1 text-[15px] font-semibold", clean ? "text-mint" : "text-rose-400")}>
            {clean ? "0 mismatched" : `${stats?.mismatched_citations} mismatched`}
          </div>
          <div className="text-2xs text-mist-500">
            of {stats?.claims ?? 0} claims in {stats?.documents ?? 0} documents
          </div>
        </div>
        <Link to="/requisitions" className="btn btn-primary mt-2 w-full justify-center py-2 text-[13px]">
          Create requisition
        </Link>
        <div className="mt-3 flex items-center gap-2 border-t border-ink-700 pt-3">
          <div className="grid h-7 w-7 place-items-center rounded-full bg-ink-800 text-[10px] font-semibold text-mist-100 ring-1 ring-ink-600">
            AR
          </div>
          <div className="leading-tight">
            <div className="text-xs text-mist-100">{me?.name ?? "Recruiter"}</div>
            <div className="text-2xs text-mist-600">{me?.organization?.name ?? "Northwind Labs"}</div>
          </div>
        </div>
      </div>
    </aside>
  );
}

export default function App() {
  return (
    <div className="flex h-full bg-ink-950">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-y-auto">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/requisitions" element={<Jobs />} />
          <Route path="/jobs/:id" element={<JobWorkspace />} />
          <Route path="/jobs/:id/triage" element={<Triage />} />
          <Route path="/jobs/:id/pipeline" element={<Pipeline />} />
          <Route path="/jobs/:id/compare" element={<Compare />} />
          <Route path="/pipeline" element={<Pipeline />} />
          <Route path="/candidates" element={<Candidates />} />
          <Route path="/candidates/:id" element={<CandidatePage />} />
          <Route path="/jobs/:id/interviews" element={<Interviews />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/graph" element={<Graph />} />
          <Route path="/copilot" element={<Copilot />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="*" element={<div className="p-8 text-sm text-mist-500">Not found. <Link className="text-iris-500" to="/">Back to the dashboard</Link></div>} />
        </Routes>
      </main>
    </div>
  );
}
