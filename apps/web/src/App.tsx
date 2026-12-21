import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import {
  BarChart3,
  Briefcase,
  FileSearch,
  LayoutDashboard,
  LogIn,
  LogOut,
  MessageSquareQuote,
  Menu,
  Network,
  Scale,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  SquareKanban,
  Users,
  X,
} from "lucide-react";
import { Link, NavLink, Outlet, Route, Routes, useNavigate } from "react-router-dom";

import { api } from "./lib/api";
import { lazy, Suspense, useState } from "react";
const Analytics = lazy(() => import("./pages/Analytics"));
const Audit = lazy(() => import("./pages/Audit"));
const CandidatePage = lazy(() => import("./pages/CandidatePage"));
const Candidates = lazy(() => import("./pages/Candidates"));
const Compare = lazy(() => import("./pages/Compare"));
const Copilot = lazy(() => import("./pages/Copilot"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Evaluation = lazy(() => import("./pages/Evaluation"));
const Graph = lazy(() => import("./pages/Graph"));
const Interviews = lazy(() => import("./pages/Interviews"));
const JobWorkspace = lazy(() => import("./pages/JobWorkspace"));
const Jobs = lazy(() => import("./pages/Jobs"));
const Login = lazy(() => import("./pages/Login"));
const Pipeline = lazy(() => import("./pages/Pipeline"));
const SearchPage = lazy(() => import("./pages/SearchPage"));
const Settings = lazy(() => import("./pages/Settings"));
const Triage = lazy(() => import("./pages/Triage"));
import { useSession } from "./lib/session";

const GROUPS = [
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
      { to: "/evaluations", label: "Accuracy & fairness", icon: Scale, end: false },
      { to: "/audit", label: "Audit trail", icon: ShieldCheck, end: false },
      { to: "/settings", label: "Settings", icon: SettingsIcon, end: false },
    ],
  },
];

function NavBody({ onNavigate }: { onNavigate?: () => void }) {
  const navigate = useNavigate();
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { session, signOut } = useSession();
  const clean = (stats?.mismatched_citations ?? 0) === 0;

  return (
    <>
      <form
        className="px-3 pb-1"
        onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("q");
          onNavigate?.();
          navigate(`/search?q=${encodeURIComponent(String(value ?? ""))}`);
        }}
      >
        <label className="sr-only" htmlFor="nav-search">
          Search people, skills and documents
        </label>
        <div className="relative">
          <Search size={13} className="absolute left-3 top-[7px] text-mist-600" aria-hidden />
          <input
            id="nav-search"
            name="q"
            placeholder="Search people, skills, docs"
            className="w-full rounded-control border border-ink-700 bg-ink-850 py-1.5 pl-8 pr-2 text-2xs text-mist-100 placeholder:text-mist-600 outline-none focus:border-iris-400"
          />
        </div>
      </form>

      <nav className="flex flex-col gap-4 px-2 py-3" aria-label="Main">
        {GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-3 pb-1.5 text-3xs uppercase tracking-[0.08em] text-mist-600">
              {group.label}
            </div>
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    clsx(
                      "flex items-center gap-2.5 rounded-control px-3 py-2 text-[13px] transition",
                      isActive
                        ? "bg-[#2B2F7A] font-medium text-white"
                        : "text-mist-500 hover:bg-ink-850 hover:text-mist-100",
                    )
                  }
                >
                  <item.icon size={15} strokeWidth={1.8} aria-hidden />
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
            <Sparkles size={11} className="text-iris-400" aria-hidden />
            citation guard
          </div>
          <div
            className={clsx(
              "mono-num mt-1 text-[15px] font-semibold",
              clean ? "text-mint" : "text-rose-400",
            )}
          >
            {clean ? "0 mismatched" : `${stats?.mismatched_citations} mismatched`}
          </div>
          <div className="text-2xs text-mist-500">
            of {stats?.claims ?? 0} claims in {stats?.documents ?? 0} documents
          </div>
        </div>

        <div className="mt-3 border-t border-ink-700 pt-3">
          {session?.user ? (
            <div className="flex items-center gap-2">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink-800 text-[10px] font-semibold text-mist-100 ring-1 ring-ink-600">
                {session.user.name
                  .split(" ")
                  .map((part) => part[0])
                  .slice(0, 2)
                  .join("")}
              </div>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-xs text-mist-100">{session.user.name}</div>
                <div className="truncate text-2xs text-mist-600">{session.user.email}</div>
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                className="btn btn-ghost ml-auto px-2"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={13} aria-hidden />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              onClick={onNavigate}
              className="btn w-full justify-center py-2 text-[13px]"
            >
              <LogIn size={13} aria-hidden />
              {session?.read_only ? "Read-only demo" : "Sign in to make changes"}
            </Link>
          )}
        </div>
      </div>
    </>
  );
}

function Sidebar() {
  return (
    <aside className="m-3 mr-0 hidden w-[236px] shrink-0 flex-col rounded-card bg-night-900 text-mist-100 shadow-panel lg:flex">
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <div className="grid h-8 w-8 place-items-center rounded-tile bg-[#3A3F8F] text-[14px] font-semibold text-white">
          A
        </div>
        <div className="leading-tight">
          <div className="text-[15px] font-semibold text-white">Attest</div>
          <div className="text-3xs text-mist-600">recruiting intelligence</div>
        </div>
      </div>
      <NavBody />
    </aside>
  );
}

/** Phone and tablet: the same navigation, behind a menu button.
 *
 * The drawer is rendered by App, not here: this header carries backdrop-blur, and
 * a backdrop-filter makes the element the containing block for position: fixed
 * children, so a drawer nested inside it was laid out 48px tall instead of over
 * the viewport. On a phone the menu opened as a sliver and taps fell through to
 * the banner underneath, which is exactly what "the dashboard does not open"
 * looked like. */
function TopBar({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { session } = useSession();

  return (
    <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-ink-700 bg-ink-950/95 px-3 py-2 backdrop-blur lg:hidden">
      <button
        type="button"
        onClick={onOpenMenu}
        className="btn px-2 py-1.5"
        aria-label="Open navigation"
      >
        <Menu size={16} aria-hidden />
      </button>
      <Link to="/" className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-tile bg-[#3A3F8F] text-[12px] font-semibold text-white">
          A
        </span>
        <span className="text-[14px] font-semibold text-white">Attest</span>
      </Link>
      <div className="ml-auto flex items-center gap-2">
        {session?.user ? (
          <span className="chip bg-ink-850 text-mist-400">{session.user.name.split(" ")[0]}</span>
        ) : (
          <Link to="/login" className="btn btn-primary px-2.5 py-1.5 text-2xs">
            Sign in
          </Link>
        )}
      </div>

    </header>
  );
}

function Drawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Navigation">
      <div className="absolute inset-0 bg-ink-950/70" onClick={onClose} aria-hidden />
      <div className="relative flex h-full w-[82%] max-w-[300px] flex-col bg-night-900 shadow-pop">
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <span className="text-[15px] font-semibold text-white">Attest</span>
          <button type="button" onClick={onClose} className="btn px-2 py-1" aria-label="Close navigation">
            <X size={14} aria-hidden />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <NavBody onNavigate={onClose} />
        </div>
      </div>
    </div>
  );
}

function SignInBanner() {
  const { session, loading } = useSession();
  if (loading || !session || session.read_only) return null;
  if (session.user) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-ink-700 bg-[#221F3F] px-4 py-2 text-2xs text-mist-300">
      <span className="font-medium text-white">You are browsing a read-only view.</span>
      <span>Sign in to create requisitions, ingest CVs or move a candidate.</span>
      <Link to="/login" className="btn btn-primary ml-auto px-2.5 py-1">
        Sign in
      </Link>
    </div>
  );
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="flex h-full flex-col bg-ink-950 lg:flex-row">
      <Sidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar onOpenMenu={() => setMenuOpen(true)} />
        <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} />
        <SignInBanner />
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Suspense
            fallback={
              <div className="px-4 py-10 text-xs text-mist-500 sm:px-6" role="status">
                Loading…
              </div>
            }
          >
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<Dashboard />} />
            {/* People bookmark the dashboard by name, so both paths resolve. */}
            <Route path="/dashboard" element={<Dashboard />} />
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
            <Route path="/evaluations" element={<Evaluation />} />
            <Route path="/audit" element={<Audit />} />
            <Route
              path="*"
              element={
                <div className="p-8 text-sm text-mist-500">
                  Not found.{" "}
                  <Link className="text-iris-500" to="/">
                    Back to the dashboard
                  </Link>
                </div>
              }
            />
          </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
