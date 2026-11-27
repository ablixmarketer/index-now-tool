import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, LoaderCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminRequest } from "@/lib/admin-api";
import { AdminPageTitle, EmptyState } from "./admin-ui";
import SitemapCard, { sitemapEngines, sitemapIntervals, type SitemapCardData } from "./SitemapCard";

export default function AdminSitemaps() {
  const [items, setItems] = useState<SitemapCardData[]>([]);
  const [url, setUrl] = useState("");
  const [interval, setInterval] = useState(60);
  const [selectedEngines, setSelectedEngines] = useState<string[]>(sitemapEngines.map((engine) => engine.id));
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const response = await adminRequest<{ items: SitemapCardData[]; total: number; totalPages: number }>(`/api/admin/sitemaps?page=${page}&limit=50`);
      setItems(response.data.items);
      setTotal(response.data.total);
      setTotalPages(Math.max(1, response.data.totalPages));
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load sitemap settings.");
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void load(); }, [load]);

  async function addSitemap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("add"); setError(""); setNotice("");
    try {
      await adminRequest("/api/admin/sitemaps", {
        method: "POST",
        body: JSON.stringify({ url, checkIntervalMinutes: interval, active: true, engines: selectedEngines, detectLastmodChanges: true }),
      });
      setUrl(""); setPage(1); setNotice("Sitemap saved. Run a scan now to discover its current URLs.");
      await load();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : "Unable to save sitemap.");
    } finally {
      setBusy("");
    }
  }

  async function updateSitemap(item: SitemapCardData, changes: Partial<SitemapCardData>) {
    setBusy(item._id); setError(""); setNotice("");
    try {
      await adminRequest(`/api/admin/sitemaps/${item._id}`, { method: "PATCH", body: JSON.stringify(changes) });
      await load();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Unable to update sitemap.");
    } finally {
      setBusy("");
    }
  }

  async function scanNow(item: SitemapCardData) {
    setBusy(item._id); setError(""); setNotice("");
    try {
      const response = await adminRequest<{ urlsScanned: number; newUrls: number; changedUrls: number; jobsCreated: number }>(`/api/admin/sitemaps/${item._id}/scan`, { method: "POST", body: "{}" });
      const result = response.data;
      setNotice(`Scan finished: ${result.urlsScanned.toLocaleString()} URLs · ${result.newUrls} new · ${result.changedUrls} changed · ${result.jobsCreated} jobs created.`);
      await load();
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : "Sitemap scan failed.");
      await load();
    } finally {
      setBusy("");
    }
  }

  async function runCycle(item: SitemapCardData) {
    setBusy(item._id); setError(""); setNotice("");
    try {
      const response = await adminRequest<{
        scan: { urlsScanned: number; newUrls: number; changedUrls: number; jobsCreated: number };
        processed: { processed: number; succeeded: number; failed: number };
      }>(`/api/admin/sitemaps/${item._id}/run-cycle`, { method: "POST", body: "{}" });
      const { scan, processed } = response.data;
      setNotice(`Cron run finished: ${scan.urlsScanned.toLocaleString()} URLs scanned · ${scan.newUrls} new · ${scan.changedUrls} changed · ${scan.jobsCreated} jobs created · ${processed.processed} jobs processed (${processed.succeeded} succeeded, ${processed.failed} failed).`);
      await load();
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "Cron run failed.");
      await load();
    } finally {
      setBusy("");
    }
  }

  async function archive(item: SitemapCardData) {
    if (!window.confirm(`Archive ${item.url}? Existing URL and submission history will be retained.`)) return;
    setBusy(item._id); setError(""); setNotice("");
    try {
      await adminRequest(`/api/admin/sitemaps/${item._id}`, { method: "DELETE" });
      setNotice("Sitemap archived; historical data was retained."); await load();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : "Unable to archive sitemap.");
    } finally {
      setBusy("");
    }
  }

  function toggleNewEngine(engine: string) {
    setSelectedEngines((previous) => previous.includes(engine) ? previous.filter((value) => value !== engine) : [...previous, engine]);
  }

  return <>
    <AdminPageTitle eyebrow="Monitoring configuration" title="Sitemaps" description="Each sitemap has its own interval, engine selection, and lastmod-change policy. New URLs and configured changes create durable submission jobs." />
    <section className="mb-6 rounded-2xl border bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <div className="mb-5 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950"><Plus className="h-5 w-5" /></span>
        <div><h2 className="font-semibold">Add sitemap</h2><p className="text-sm text-slate-500">Only the deployment-approved domain can be monitored.</p></div>
      </div>
      <form onSubmit={addSitemap} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_190px_auto] lg:items-end">
        <label className="block space-y-2 text-sm font-medium" htmlFor="sitemap-url">Sitemap URL
          <Input id="sitemap-url" type="url" required placeholder="https://example.com/sitemap.xml" value={url} onChange={(event) => setUrl(event.target.value)} />
        </label>
        <label className="block space-y-2 text-sm font-medium" htmlFor="sitemap-interval">Check interval
          <select id="sitemap-interval" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={interval} onChange={(event) => setInterval(Number(event.target.value))}>
            {sitemapIntervals.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <Button type="submit" disabled={busy === "add" || selectedEngines.length === 0}><Plus className="h-4 w-4" />{busy === "add" ? "Saving…" : "Add sitemap"}</Button>
        <div className="lg:col-span-3">
          <p className="mb-2 text-sm font-medium">Submit to</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">{sitemapEngines.map((engine) => <label key={engine.id} className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={selectedEngines.includes(engine.id)} onChange={() => toggleNewEngine(engine.id)} />{engine.label}</label>)}</div>
        </div>
      </form>
    </section>
    {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</div>}
    {notice && <div role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{notice}</div>}
    <div className="mb-3 flex items-center justify-between text-sm text-slate-500"><span>{total.toLocaleString()} configured sitemaps</span><span>Page {page} of {totalPages}</span></div>
    {loading ? <div className="rounded-2xl border bg-white p-9 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900"><LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading sitemap configurations…</div>
      : items.length === 0 ? <EmptyState title="No sitemaps configured" description="Add a sitemap above to start monitoring URLs." />
        : <div className="space-y-4">{items.map((item) => <SitemapCard key={item._id} sitemap={item} busy={Boolean(busy)} onScan={() => void scanNow(item)} onRunCycle={() => void runCycle(item)} onUpdate={(changes) => void updateSitemap(item, changes)} onArchive={() => void archive(item)} />)}</div>}
    {totalPages > 1 && <div className="mt-5 flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || Boolean(busy)}><ArrowLeft className="h-4 w-4" />Previous</Button><Button size="sm" variant="outline" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages || Boolean(busy)}>Next<ArrowRight className="h-4 w-4" /></Button></div>}
  </>;
}
