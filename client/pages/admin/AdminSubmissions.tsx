import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, LoaderCircle, RotateCcw, Search, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminRequest } from "@/lib/admin-api";
import { AdminPageTitle, EmptyState, StatusPill, formatDate } from "./admin-ui";

type Job = { _id: string; url: string; reason: string; status: string; engines: string[]; engineStates: Record<string, { status: string; attempts: number; lastHttpStatus: number | null; lastError: string | null; nextRetryAt: string | null }>; createdAt: string; completedAt: string | null; attempts: number; lastError: string | null };
const engineNames: Record<string, string> = { indexnow: "IndexNow", bing: "Bing IndexNow", "bing-url": "Bing URL", "bing-content": "Bing Content" };

export default function AdminSubmissions() {
  const [items, setItems] = useState<Job[]>([]);
  const [status, setStatus] = useState("");
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [failedCount, setFailedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: "50" });
    if (status) params.set("status", status);
    if (query) params.set("q", query);
    try {
      const [jobs, failed] = await Promise.all([
        adminRequest<{ items: Job[]; total: number; totalPages: number }>(`/api/admin/submissions?${params.toString()}`),
        adminRequest<{ count: number }>("/api/admin/submissions/failed/count"),
      ]);
      setItems(jobs.data.items); setTotal(jobs.data.total); setTotalPages(Math.max(1, jobs.data.totalPages)); setFailedCount(failed.data.count); setError("");
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Unable to load submission history."); }
    finally { setLoading(false); }
  }, [page, status, query]);
  useEffect(() => { void load(); }, [load]);

  async function retry(id: string) {
    setBusy(id); setError(""); setNotice("");
    try { const response = await adminRequest<{ job: Job }>(`/api/admin/submissions/${id}/retry`, { method: "POST", body: "{}" }); setNotice(`Retry attempted. Current job state: ${response.data.job?.status || "pending"}.`); await load(); }
    catch (retryError) { setError(retryError instanceof Error ? retryError.message : "Unable to retry this job."); }
    finally { setBusy(""); }
  }

  async function retryAll() {
    if (!window.confirm(`Retry up to 100 failed or partial jobs? This will send provider requests for each failed engine.`)) return;
    setBusy("all"); setError(""); setNotice("");
    try { const response = await adminRequest<{ retried: number }>("/api/admin/submissions/retry-failed", { method: "POST", body: JSON.stringify({ confirm: true }) }); setNotice(`Retry action completed for ${response.data.retried} jobs (maximum 100 per action).`); await load(); }
    catch (retryError) { setError(retryError instanceof Error ? retryError.message : "Unable to retry failed jobs."); }
    finally { setBusy(""); }
  }

  return <>
    <AdminPageTitle eyebrow="Durable queue" title="Submissions" description="Every provider attempt is stored with its engine, HTTP status, response excerpt, latency, and attempt count. Accepted does not mean indexed." action={<Button variant="outline" onClick={() => void retryAll()} disabled={busy !== "" || failedCount === 0}><RotateCcw className="h-4 w-4" />Retry failed ({Math.min(failedCount, 100)} max)</Button>} />
    {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</div>}
    {notice && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</div>}
    <section className="mb-5 flex flex-col gap-3 rounded-2xl border bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row"><form className="flex flex-1 gap-2" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(searchText.trim()); }}><Input placeholder="Search URL" value={searchText} onChange={(event) => setSearchText(event.target.value)} /><Button variant="outline" type="submit" aria-label="Search submissions"><Search className="h-4 w-4" /></Button></form><select aria-label="Filter by status" className="h-10 rounded-md border border-input bg-background px-3 text-sm sm:w-52" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">All job statuses</option>{["pending", "processing", "retrying", "success", "partial", "failed"].map((value) => <option key={value} value={value}>{value}</option>)}</select></section>
    <section className="overflow-hidden rounded-2xl border bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center justify-between border-b px-4 py-3 dark:border-slate-800"><span className="text-sm text-slate-500">{total.toLocaleString()} jobs · page {page} of {totalPages}</span><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading}><ArrowLeft className="h-4 w-4" />Previous</Button><Button size="sm" variant="outline" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages || loading}>Next<ArrowRight className="h-4 w-4" /></Button></div></div>
      {loading && items.length === 0 ? <div className="p-10 text-center text-sm text-slate-500"><LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading stored jobs…</div> : items.length === 0 ? <div className="p-5"><EmptyState title="No submissions yet" description="Jobs appear here after an automated scan detects a new or changed URL, or after a manual submission." /></div> : <div className="divide-y dark:divide-slate-800">{items.map((job) => <article key={job._id} className="p-4 sm:p-5"><div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><StatusPill status={job.status} /><span className="text-xs text-slate-500">{job.reason} · {formatDate(job.createdAt)}</span><span className="text-xs text-slate-500">Job attempt {job.attempts}</span></div><p className="mt-3 break-all text-sm font-medium">{job.url}</p><div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{job.engines.map((engine) => { const state = job.engineStates[engine]; return <div key={engine} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60"><div className="flex items-center justify-between gap-2"><span className="text-xs font-medium">{engineNames[engine] || engine}</span><StatusPill status={state?.status || "pending"} /></div><p className="mt-1 text-xs text-slate-500">HTTP {state?.lastHttpStatus ?? "—"} · {state?.attempts || 0} attempts</p>{state?.nextRetryAt && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Retry at {formatDate(state.nextRetryAt)}</p>}{state?.lastError && <p title={state.lastError} className="mt-1 line-clamp-2 text-xs text-red-600">{state.lastError}</p>}</div>; })}</div>{job.lastError && <p className="mt-2 flex items-center gap-2 text-xs text-red-600"><ShieldAlert className="h-3.5 w-3.5" />{job.lastError}</p>}</div><div className="flex shrink-0 gap-2"><Button size="sm" variant="outline" onClick={() => void retry(job._id)} disabled={Boolean(busy) || !["failed", "partial", "retrying"].includes(job.status)}><RotateCcw className="h-4 w-4" />{busy === job._id ? "Retrying…" : "Retry"}</Button></div></div></article>)}</div>}
    </section>
  </>;
}
