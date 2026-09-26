import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminRequest } from "@/lib/admin-api";
import { AdminPageTitle, EmptyState, formatDate } from "./admin-ui";

type LogEntry = { _id: string; event: string; message: string; sitemapId?: string; urlId?: string; jobId?: string; engine?: string; details?: Record<string, unknown>; createdAt: string };

export default function AdminLogs() {
  const [items, setItems] = useState<LogEntry[]>([]);
  const [event, setEvent] = useState("");
  const [engine, setEngine] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: "50" });
    if (event) params.set("event", event);
    if (engine) params.set("engine", engine);
    try { const response = await adminRequest<{ items: LogEntry[]; total: number; totalPages: number }>(`/api/admin/logs?${params.toString()}`); setItems(response.data.items); setTotal(response.data.total); setTotalPages(Math.max(1, response.data.totalPages)); setError(""); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Unable to load automation logs."); }
    finally { setLoading(false); }
  }, [page, event, engine]);
  useEffect(() => { void load(); }, [load]);
  return <>
    <AdminPageTitle eyebrow="Audit trail" title="Automation logs" description="Structured server-side activity for scans, discoveries, queue locks, provider attempts, retries, and recovery. Secrets are not stored in log events." />
    {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</div>}
    <section className="mb-5 flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row"><select aria-label="Filter by event" className="h-10 rounded-md border border-input bg-background px-3 text-sm sm:w-72" value={event} onChange={(item) => { setPage(1); setEvent(item.target.value); }}><option value="">All events</option>{["SITEMAP_CREATED", "SITEMAP_UPDATED", "SITEMAP_PAUSED", "SITEMAP_SCAN_STARTED", "SITEMAP_SCAN_COMPLETED", "SITEMAP_SCAN_FAILED", "NEW_URL_DISCOVERED", "URL_CHANGED", "JOB_CREATED", "JOB_STARTED", "ENGINE_SUBMISSION_STARTED", "ENGINE_SUBMISSION_SUCCESS", "ENGINE_SUBMISSION_FAILED", "JOB_RETRY_SCHEDULED", "JOB_RECOVERED", "JOB_COMPLETED", "CRON_COMPLETED"].map((value) => <option key={value} value={value}>{value}</option>)}</select><select aria-label="Filter by engine" className="h-10 rounded-md border border-input bg-background px-3 text-sm sm:w-60" value={engine} onChange={(item) => { setPage(1); setEngine(item.target.value); }}><option value="">All engines</option><option value="indexnow">IndexNow Hub</option><option value="bing">Bing IndexNow</option><option value="bing-url">Bing URL</option><option value="bing-content">Bing Content</option></select></section>
    <section className="overflow-hidden rounded-2xl border bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center justify-between border-b px-4 py-3 dark:border-slate-800"><span className="text-sm text-slate-500">{total.toLocaleString()} events · page {page} of {totalPages}</span><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading}><ArrowLeft className="h-4 w-4" />Previous</Button><Button size="sm" variant="outline" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages || loading}>Next<ArrowRight className="h-4 w-4" /></Button></div></div>{loading && items.length === 0 ? <div className="p-10 text-center text-sm text-slate-500"><LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading audit events…</div> : items.length === 0 ? <div className="p-5"><EmptyState title="No audit events found" description="Automation activity is persisted here when it occurs." /></div> : <div className="divide-y dark:divide-slate-800">{items.map((log) => <article key={log._id} className="p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-2"><span className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">{log.event}</span><span className="text-xs text-slate-500">{formatDate(log.createdAt)}</span></div><p className="mt-2 text-sm">{log.message}</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">{log.engine && <span>Engine: {log.engine}</span>}{log.sitemapId && <span>Sitemap: {log.sitemapId}</span>}{log.urlId && <span>URL: {log.urlId}</span>}{log.jobId && <span>Job: {log.jobId}</span>}</div>{log.details && <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800">{JSON.stringify(log.details, null, 2)}</pre>}</article>)}</div>}</section>
  </>;
}
