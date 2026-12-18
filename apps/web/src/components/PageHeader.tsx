import clsx from "clsx";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export default function PageHeader({
  crumbs,
  title,
  subtitle,
  tabs,
  actions,
}: {
  crumbs?: { label: string; to?: string }[];
  title: string;
  subtitle?: ReactNode;
  tabs?: { label: string; to: string; active: boolean; count?: number }[];
  actions?: ReactNode;
}) {
  return (
    <div className="border-b border-ink-700 bg-ink-950">
      <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-3xs uppercase tracking-[0.08em] text-mist-600">
            {crumbs?.map((crumb) => (
              <span key={crumb.label} className="flex items-center gap-1.5">
                {crumb.to ? (
                  <Link to={crumb.to} className="hover:text-mist-400">
                    {crumb.label}
                  </Link>
                ) : (
                  <span>{crumb.label}</span>
                )}
                <span>/</span>
              </span>
            ))}
            <span className="text-mist-400">{title}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[22px] font-semibold tracking-tight text-mist-100 sm:truncate sm:text-title">
              {title}
            </h1>
            {subtitle}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      </div>
      {tabs?.length ? (
        <div className="flex items-center gap-1 overflow-x-auto px-2 sm:px-4">
          {tabs.map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              className={clsx(
                "-mb-px rounded-t-control border-b-2 px-3 py-2 text-xs transition",
                tab.active
                  ? "border-iris-400 bg-ink-900 font-medium text-mist-100"
                  : "border-transparent text-mist-500 hover:bg-ink-900/60 hover:text-mist-300",
              )}
            >
              {tab.label}
              {tab.count !== undefined ? (
                <span className="ml-1.5 rounded bg-ink-800 px-1 py-0.5 text-2xs text-mist-500">{tab.count}</span>
              ) : null}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
