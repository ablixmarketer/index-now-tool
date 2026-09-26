import type { ReactNode } from "react";

export function AdminPageTitle({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div>{eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-600">{eyebrow}</p>}<h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>{description && <p className="mt-2 max-w-3xl text-sm text-slate-500 dark:text-slate-400">{description}</p>}</div>{action && <div className="shrink-0">{action}</div>}</div>;
}

export function StatusPill({ status }: { status: string }) {
  const value = status.toLowerCase();
  const tone = ["success", "accepted", "active", "pending"].includes(value) ? "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900"
    : ["failed", "inactive", "paused"].includes(value) ? "bg-red-50 text-red-700 ring-red-200 dark:bg-red-950 dark:text-red-300 dark:ring-red-900"
      : ["retrying", "processing", "partial"].includes(value) ? "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900"
        : "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700";
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium capitalize ring-1 ring-inset ${tone}`}>{status.replace(/_/g, " ")}</span>;
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 px-6 py-12 text-center dark:border-slate-700"><p className="font-medium">{title}</p><p className="mt-1 text-sm text-slate-500">{description}</p></div>;
}

export function formatDate(value?: string | Date | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date) + " UTC";
}
