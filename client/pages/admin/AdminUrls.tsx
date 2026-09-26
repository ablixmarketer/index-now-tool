import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, History, LoaderCircle, Search, Send, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminRequest } from "@/lib/admin-api";
import { AdminPageTitle, EmptyState, StatusPill, formatDate } from "./admin-ui";

type EngineId = "indexnow" | "bing" | "bing-url" | "bing-content";
type DiscoveredUrl = { _id: string; url: string; sitemapId: string; sitemapUrl: string; lastmod: string | null; firstDiscoveredAt: string; lastSeenAt: string; lastChangeAt: string | null; changeStatus?: "new" | "changed" | "unchanged"; latestJobStatus?: string; lastSubmissionAt?: string; latestEngineStates?: Record<string, { status: string; lastHttpStatus?: number | null; lastError?: string | null }> };
type SitemapOption = { _id: string; url: string };
type HistoryItem = { _id: string; engine: string; outcome: string; httpStatus: number; response?: string | null; error?: string | null; latency: number; attempt: number; createdAt: string };
const engineOptions: Array<{ id: EngineId; label: string }> = [{ id: "indexnow", label: "IndexNow Hub" }, { id: "bing", label: "Bing IndexNow" }, { id: "bing-url", label: "Bing URL" }, { id: "bing-content", label: "Bing Content" }];

export default function AdminUrls() {
  const [items, setItems] = useState<DiscoveredUrl[]>([]);
  const [sitemaps, setSitemaps] = useState<SitemapOption[]>([]);
  const [query, setQuery] = useState("");
  const [searchValue, setSearchValue] = useState("");
  const [sitemapId, setSitemapId] = useState("");
  const [status, setStatus] = useState("");
  const [engine, setEngine] = useState("");
  const [changeStatus, setChangeStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<DiscoveredUrl | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [showSubmit, setShowSubmit] = useState(false);
  const [targetUrl, setTargetUrl] = useState<DiscoveredUrl | null>(null);
  const [manualUrl, setManualUrl] = useState("");
  const [manualEngines, setManualEngines] = useState<EngineId[]>(engineOptions.map((option) => option.id));
  const [submitEngines, setSubmitEngines] = useState<EngineId[]>(engineOptions.map((option) => option.id));

  const load = useCallback(async () => {
    setBusy(true);
    const params = new URLSearchParams({ page: String(page), limit: "50" });
    if (query) params.set("q", query);
    if (sitemapId) params.set("sitemapId", sitemapId);
    if (status) params.set("status", status);
    if (engine) params.set("engine", engine);
    if (changeStatus) params.set("changeStatus", changeStatus);
    if (from) params.set("from", from);
    if (to) params.set("to", `${to}T23:59:59.999Z`);
    try {
      const response = await adminRequest<{ items: DiscoveredUrl[]; total: number; totalPages: number }>(`/api/admin/urls?${params.toString()}`);
      setItems(response.data.items); setTotal(response.data.total); setTotalPages(Math.max(1, response.data.totalPages)); setError("");
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Unable to load discovered URLs."); }
    finally { setBusy(false); }
  }, [page, query, sitemapId, status, engine, changeStatus, from, to]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { adminRequest<{ items: SitemapOption[] }>("/api/admin/sitemaps?limit=100").then((response) => setSitemaps(response.data.items)).catch(() => undefined); }, []);

  async function viewHistory(item: DiscoveredUrl) {
    setSelected(item); setHistory([]); setError("");
    try { const response = await adminRequest<{ history: HistoryItem[] }>(`/api/admin/urls/${item._id}`); setHistory(response.data.history); }
    catch (historyError) { setError(historyError instanceof Error ? historyError.message : "Unable to load URL history."); }
  }

  async function submitUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitEngines.length === 0) { setError("Select at least one engine."); return; }
    setError(""); setNotice(""); setBusy(true);
    try {
      const response = targetUrl
        ? await adminRequest<{ job: { status: string } }>(`/api/admin/urls/${targetUrl._id}/submit`, { method: "POST", body: JSON.stringify({ engines: submitEngines }) })
        : await adminRequest<{ job: { status: string } }>("/api/admin/urls/manual-submit", { method: "POST", body: JSON.stringify({ url: manualUrl, engines: manualEngines }) });
      setNotice(`Submission job created. Current state: ${response.data.job?.status || "pending"}. Provider acceptance is not an indexing confirmation.`);
      setShowSubmit(false); setTargetUrl(null); setManualUrl(""); await load();
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : "Unable to submit URL."); }
    finally { setBusy(false); }
  }

  function toggleEngine(value: EngineId, forManual: boolean) {
    const update = forManual ? setManualEngines : setSubmitEngines;
    update((previous) => previous.includes(value) ? previous.filter((item) => item !== value) : [...previous, value]);
  }

  const pageLabel = useMemo(() => total ? `${((page - 1) * 50 + 1).toLocaleString()}–${Math.min(page * 50, total).toLocaleString()} of ${total.toLocaleString()}` : "0 URLs", [page, total]);

  return <>
    <AdminPageTitle eyebrow="Discovery inventory" title="Discovered URLs" description="Search and filter URLs stored by sitemap scans. Lists are paginated on the server to avoid loading large sitemap inventories into the browser." action={<Button onClick={() => { setTargetUrl(null); setSubmitEngines(engineOptions.map((option) => option.id)); setShowSubmit(true); }}><Send className="h-4 w-4" />Submit a URL</Button>} />
    {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</div>}
    {notice && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</div>}
    <section className="mb-5 rounded-2xl border bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(searchValue.trim()); }}><Input placeholder="Search URL contains…" value={searchValue} onChange={(event) => setSearchValue(event.target.value)} /><Button aria-label="Search URLs" variant="outline" type="submit"><Search className="h-4 w-4" /></Button></form><select aria-label="Filter by sitemap" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={sitemapId} onChange={(event) => { setPage(1); setSitemapId(event.target.value); }}><option value="">All sitemaps</option>{sitemaps.map((item) => <option key={item._id} value={item._id}>{item.url}</option>)}</select><select aria-label="Filter by job status" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">All statuses</option>{["pending", "processing", "success", "partial", "failed", "retrying"].map((option) => <option key={option} value={option}>{option}</option>)}</select><div className="grid grid-cols-2 gap-2"><select aria-label="Filter by engine" className="h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm" value={engine} onChange={(event) => { setPage(1); setEngine(event.target.value); }}><option value="">All engines</option>{engineOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select><select aria-label="Filter by change status" className="h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm" value={changeStatus} onChange={(event) => { setPage(1); setChangeStatus(event.target.value); }}><option value="">New or changed</option><option value="new">New</option><option value="changed">Changed</option></select></div></div><div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><label className="space-y-1 text-xs font-medium text-slate-500">Discovered from<Input type="date" value={from} onChange={(event) => { setPage(1); setFrom(event.target.value); }} /></label><label className="space-y-1 text-xs font-medium text-slate-500">Discovered to<Input type="date" value={to} onChange={(event) => { setPage(1); setTo(event.target.value); }} /></label><Button variant="ghost" size="sm" onClick={() => { setSearchValue(""); setQuery(""); setSitemapId(""); setStatus(""); setEngine(""); setChangeStatus(""); setFrom(""); setTo(""); setPage(1); }}>Clear filters</Button></div></section>
    <section className="overflow-hidden rounded-2xl border bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center justify-between border-b px-4 py-3 dark:border-slate-800"><p className="text-sm text-slate-500">{pageLabel}</p><div className="flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1 || busy}><ArrowLeft className="h-4 w-4" />Previous</Button><span className="text-xs text-slate-500">{page} / {totalPages}</span><Button size="sm" variant="outline" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages || busy}>Next<ArrowRight className="h-4 w-4" /></Button></div></div>
      {busy && items.length === 0 ? <div className="p-10 text-center text-sm text-slate-500"><LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading URLs…</div> : items.length === 0 ? <div className="p-5"><EmptyState title="No URLs found" description="Adjust your filters or scan a sitemap to discover URLs." /></div> : <div className="overflow-x-auto"><table className="w-full min-w-[1150px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60"><tr><th className="px-4 py-3">URL / Sitemap</th><th className="px-4 py-3">First discovered</th><th className="px-4 py-3">Last seen</th><th className="px-4 py-3">Lastmod</th><th className="px-4 py-3">Change</th>{engineOptions.map((option) => <th key={option.id} className="px-3 py-3">{option.label}</th>)}<th className="px-4 py-3">Last submission</th><th className="px-4 py-3">Actions</th></tr></thead><tbody>{items.map((item) => <tr key={item._id} className="border-t align-top dark:border-slate-800"><td className="max-w-[300px] px-4 py-4"><a className="break-all font-medium text-blue-700 hover:underline dark:text-blue-300" href={item.url} target="_blank" rel="noreferrer">{item.url}<ExternalLink className="ml-1 inline h-3 w-3" /></a><p className="mt-2 max-w-[290px] truncate text-xs text-slate-500" title={item.sitemapUrl}>{item.sitemapUrl}</p><div className="mt-2">{item.latestJobStatus ? <StatusPill status={item.latestJobStatus} /> : <span className="text-xs text-slate-400">Not submitted</span>}</div></td><td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">{formatDate(item.firstDiscoveredAt)}</td><td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">{formatDate(item.lastSeenAt)}</td><td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">{item.lastmod ? formatDate(item.lastmod) : "Not provided"}</td><td className="px-4 py-4"><StatusPill status={item.changeStatus || (item.lastChangeAt ? "changed" : "new")} /></td>{engineOptions.map((option) => { const state = item.latestEngineStates?.[option.id]; return <td key={option.id} className="px-3 py-4">{state ? <div className="space-y-1"><StatusPill status={state.status} /><p className="text-[11px] text-slate-500">HTTP {state.lastHttpStatus ?? "—"}</p></div> : <span className="text-xs text-slate-400">—</span>}</td>; })}<td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">{formatDate(item.lastSubmissionAt)}</td><td className="px-4 py-4"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label="View submission history" onClick={() => void viewHistory(item)}><History className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label="Submit URL" onClick={() => { setTargetUrl(item); setSubmitEngines(engineOptions.map((option) => option.id)); setShowSubmit(true); }}><Send className="h-4 w-4" /></Button><Link className="sr-only" to={`/admin/submissions?q=${encodeURIComponent(item.url)}`}>Submission history</Link></div></td></tr>)}</tbody></table></div>}
    </section>
    {showSubmit && <div role="presentation" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4"><section role="dialog" aria-modal="true" aria-labelledby="submit-title" className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"><div className="flex items-start justify-between gap-4"><div><h2 id="submit-title" className="text-lg font-semibold">Submit URL</h2><p className="mt-1 break-all text-sm text-slate-500">{targetUrl?.url || "Enter an approved site URL"}</p></div><Button size="icon" variant="ghost" aria-label="Close" onClick={() => { setShowSubmit(false); setTargetUrl(null); }}><X className="h-4 w-4" /></Button></div><form onSubmit={submitUrl} className="mt-5 space-y-5">{!targetUrl && <label className="block space-y-2 text-sm font-medium">URL<Input type="url" required value={manualUrl} onChange={(event) => setManualUrl(event.target.value)} placeholder="https://example.com/page" /></label>}<fieldset><legend className="mb-2 text-sm font-medium">Engines</legend><div className="grid gap-2 sm:grid-cols-2">{engineOptions.map((option) => { const values = targetUrl ? submitEngines : manualEngines; return <label key={option.id} className="flex items-center gap-2 rounded-lg border p-3 text-sm dark:border-slate-700"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={values.includes(option.id)} onChange={() => toggleEngine(option.id, !targetUrl)} />{option.label}</label>; })}</div></fieldset>{error && <p role="alert" className="text-sm text-red-600">{error}</p>}<p className="text-xs leading-5 text-slate-500">A successful provider response means the request was accepted or processed. It does not guarantee search indexing.</p><div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => { setShowSubmit(false); setTargetUrl(null); }}>Cancel</Button><Button type="submit" disabled={busy || (targetUrl ? submitEngines.length === 0 : manualEngines.length === 0)}><Send className="h-4 w-4" />{busy ? "Submitting…" : "Confirm submit"}</Button></div></form></section></div>}
    {selected && <div role="presentation" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4"><section role="dialog" aria-modal="true" aria-labelledby="history-title" className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"><div className="flex items-start justify-between gap-4"><div><h2 id="history-title" className="text-lg font-semibold">URL submission history</h2><p className="mt-1 break-all text-sm text-slate-500">{selected.url}</p></div><Button size="icon" variant="ghost" aria-label="Close history" onClick={() => setSelected(null)}><X className="h-4 w-4" /></Button></div><div className="mt-5 space-y-3">{history.length ? history.map((item) => <article key={item._id} className="rounded-xl border p-4 dark:border-slate-800"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><strong className="text-sm">{engineOptions.find((option) => option.id === item.engine)?.label || item.engine}</strong><StatusPill status={item.outcome} /></div><span className="text-xs text-slate-500">HTTP {item.httpStatus} · attempt {item.attempt} · {item.latency} ms</span></div><p className="mt-2 text-xs text-slate-500">{formatDate(item.createdAt)}</p>{item.error && <p className="mt-2 text-sm text-red-600">{item.error}</p>}{item.response && <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800">{item.response}</pre>}</article>) : <EmptyState title="No attempts stored" description="Submit this URL from the table to create a traceable submission history." />}</div></section></div>}
  </>;
}
