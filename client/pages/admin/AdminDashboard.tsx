import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Clock3, FileSearch, Globe2, RefreshCw, Send, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminRequest } from "@/lib/admin-api";
import { AdminPageTitle, EmptyState, StatusPill, formatDate } from "./admin-ui";

type DashboardData = {
  sitemaps: { total: number; active: number; inactive: number };
  urls: { discovered: number; newToday: number };
  jobs: Record<string, number>;
  engines: Record<string, { total: number; success: number; accepted: number; failed: number; rateLimited: number; statuses: Record<string, number> }>;
  recentJobs: Array<{ _id: string; url: string; status: string; reason: string; createdAt: string }>;
  recentLogs: Array<{ _id: string; event: string; message: string; createdAt: string }>;
  configuredDomain: string | null;
  refreshedAt: string;
};

const engineLabels: Record<string, string> = { indexnow: "IndexNow Hub", bing: "Bing IndexNow", "bing-url": "Bing URL Submission", "bing-content": "Bing Content Submission" };

export default function AdminDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try { const response = await adminRequest<DashboardData>("/api/admin/dashboard/stats"); setData(response.data); setError(""); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Dashboard data is unavailable."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(true), 20_000); return () => window.clearInterval(timer); }, [load]);

  const cards = data ? [
    { label: "Total sitemaps", value: data.sitemaps.total, detail: `${data.sitemaps.active} active`, icon: Globe2, tone: "text-blue-600 bg-blue-50 dark:bg-blue-950" },
    { label: "URLs discovered", value: data.urls.discovered, detail: `${data.urls.newToday} first seen today`, icon: FileSearch, tone: "text-indigo-600 bg-indigo-50 dark:bg-indigo-950" },
    { label: "Pending jobs", value: data.jobs.pending || 0, detail: `${data.jobs.processing || 0} processing`, icon: Clock3, tone: "text-amber-600 bg-amber-50 dark:bg-amber-950" },
    { label: "Accepted / processed", value: (data.jobs.success || 0) + (data.jobs.partial || 0), detail: `${data.jobs.retrying || 0} retrying`, icon: CheckCircle2, tone: "text-emerald-600 bg-emerald-50 dark:bg-emerald-950" },
    { label: "Failed jobs", value: data.jobs.failed || 0, detail: "Manual retry available", icon: XCircle, tone: "text-red-600 bg-red-50 dark:bg-red-950" },
    { label: "Submissions", value: data.jobs.total || 0, detail: `${data.jobs.partial || 0} partial`, icon: Send, tone: "text-violet-600 bg-violet-50 dark:bg-violet-950" },
  ] : [];

  return <>
    <AdminPageTitle eyebrow="Live overview" title="Automation dashboard" description="MongoDB-backed monitoring and submission activity. Provider acceptance is not a guarantee that a URL is indexed." action={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Refresh</Button>} />
    {data && <p className="mb-5 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><Globe2 className="h-4 w-4" />Configured domain: <span className="font-medium">{data.configuredDomain ?? "Not configured"}</span></p>}
    {error && <div role="alert" className="mb-5 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>}
    {!data && loading ? <div className="rounded-2xl border bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">Loading live database statistics…</div> : !data ? <EmptyState title="Dashboard data unavailable" description="Check the server's MongoDB connection and administrator session." /> : <>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{cards.map(({ label, value, detail, icon: Icon, tone }) => <article key={label} className="rounded-2xl border bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="flex items-start justify-between"><div><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-3xl font-semibold tabular-nums">{value.toLocaleString()}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div><span className={`grid h-10 w-10 place-items-center rounded-xl ${tone}`}><Icon className="h-5 w-5" /></span></div></article>)}</section>
      <section className="mt-7 rounded-2xl border bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"><div className="mb-4 flex items-center justify-between"><div><h2 className="font-semibold">Engine performance</h2><p className="mt-1 text-sm text-slate-500">Attempt totals from stored provider results</p></div><Activity className="h-5 w-5 text-blue-600" /></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(data.engines).map(([engine, stats]) => <div key={engine} className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800/60"><p className="text-sm font-medium">{engineLabels[engine] || engine}</p><p className="mt-3 text-2xl font-semibold">{stats.total.toLocaleString()}</p><div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500"><span>{stats.success} processed</span><span>{stats.accepted} accepted</span><span>{stats.failed} failed</span><span>{stats.rateLimited} rate-limited</span></div></div>)}</div></section>
      <section className="mt-7 grid gap-5 xl:grid-cols-2"><div className="rounded-2xl border bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"><h2 className="font-semibold">Recent jobs</h2><div className="mt-4 space-y-3">{data.recentJobs.length ? data.recentJobs.map((job) => <div key={job._id} className="flex min-w-0 items-center justify-between gap-3 border-t pt-3 dark:border-slate-800"><div className="min-w-0"><p className="truncate text-sm font-medium">{job.url}</p><p className="mt-1 text-xs text-slate-500">{job.reason} · {formatDate(job.createdAt)}</p></div><StatusPill status={job.status} /></div>) : <p className="py-7 text-sm text-slate-500">No submission jobs yet.</p>}</div></div><div className="rounded-2xl border bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"><h2 className="font-semibold">Recent automation activity</h2><div className="mt-4 space-y-3">{data.recentLogs.length ? data.recentLogs.map((log) => <div key={log._id} className="border-t pt-3 dark:border-slate-800"><div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold tracking-wide text-blue-600">{log.event}</span><span className="shrink-0 text-xs text-slate-500">{formatDate(log.createdAt)}</span></div><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{log.message}</p></div>) : <p className="py-7 text-sm text-slate-500">No automation activity yet.</p>}</div></div></section>
      <p className="mt-5 text-right text-xs text-slate-500">Last refreshed {formatDate(data.refreshedAt)}</p>
    </>}
  </>;
}
