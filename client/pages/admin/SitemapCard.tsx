import { Pause, Play, RefreshCw, ScanLine, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill, formatDate } from "./admin-ui";

export type SitemapCardData = {
  _id: string;
  url: string;
  active: boolean;
  checkIntervalMinutes: number;
  engines: string[];
  detectLastmodChanges: boolean;
  lastCheckedAt: string | null;
  lastSuccessfulCheckAt: string | null;
  nextCheckAt: string;
  lastError: string | null;
  totalUrls: number;
  newUrls: number;
  changedUrls: number;
};

export const sitemapIntervals = [
  { value: 5, label: "5 minutes" }, { value: 10, label: "10 minutes" },
  { value: 15, label: "15 minutes" }, { value: 30, label: "30 minutes" },
  { value: 60, label: "1 hour" }, { value: 180, label: "3 hours" },
  { value: 360, label: "6 hours" }, { value: 720, label: "12 hours" },
  { value: 1440, label: "24 hours" },
];

export const sitemapEngines = [
  { id: "indexnow", label: "IndexNow Hub" }, { id: "bing", label: "Bing IndexNow" },
  { id: "bing-url", label: "Bing URL" }, { id: "bing-content", label: "Bing Content" },
];

type Props = {
  sitemap: SitemapCardData;
  busy: boolean;
  onScan: () => void;
  onRunCycle: () => void;
  onUpdate: (changes: Partial<SitemapCardData>) => void;
  onArchive: () => void;
};

export default function SitemapCard({ sitemap, busy, onScan, onRunCycle, onUpdate, onArchive }: Props) {
  function toggleEngine(engine: string) {
    const engines = sitemap.engines.includes(engine)
      ? sitemap.engines.filter((value) => value !== engine)
      : [...sitemap.engines, engine];
    if (engines.length) onUpdate({ engines });
  }

  return (
    <article className="rounded-2xl border bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={sitemap.active ? "active" : "paused"} />
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Every {sitemapIntervals.find((option) => option.value === sitemap.checkIntervalMinutes)?.label || `${sitemap.checkIntervalMinutes} minutes`}
            </span>
          </div>
          <h3 className="mt-3 break-all font-medium">{sitemap.url}</h3>
          <div className="mt-3 grid gap-2 text-xs text-slate-500 sm:grid-cols-2 xl:grid-cols-4">
            <span>Last checked: {formatDate(sitemap.lastCheckedAt)}</span>
            <span>Last successful: {formatDate(sitemap.lastSuccessfulCheckAt)}</span>
            <span>Next check: {sitemap.active ? formatDate(sitemap.nextCheckAt) : "Paused"}</span>
            <span>{sitemap.totalUrls.toLocaleString()} known URLs · {sitemap.newUrls} new · {sitemap.changedUrls} changed</span>
          </div>
          {sitemap.lastError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">Last scan error: {sitemap.lastError}</p>}
          <div className="mt-5 grid gap-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Check interval
              <select aria-label={`Check interval for ${sitemap.url}`} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={sitemap.checkIntervalMinutes} disabled={busy} onChange={(event) => onUpdate({ checkIntervalMinutes: Number(event.target.value) })}>
                {sitemapIntervals.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={sitemap.detectLastmodChanges} disabled={busy} onChange={(event) => onUpdate({ detectLastmodChanges: event.target.checked })} />
              Create jobs when lastmod changes
            </label>
            <div className="sm:col-span-2">
              <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">Submit to</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {sitemapEngines.map((engine) => <label key={engine.id} className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={sitemap.engines.includes(engine.id)} disabled={busy || (sitemap.engines.length === 1 && sitemap.engines.includes(engine.id))} onChange={() => toggleEngine(engine.id)} />{engine.label}</label>)}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onScan} disabled={busy}><ScanLine className="h-4 w-4" />{busy ? "Working…" : "Scan now"}</Button>
          <Button size="sm" variant="outline" onClick={onRunCycle} disabled={busy}><RefreshCw className="h-4 w-4" />Run cron job</Button>
          <Button size="sm" variant="outline" onClick={() => onUpdate({ active: !sitemap.active })} disabled={busy}>{sitemap.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{sitemap.active ? "Pause" : "Resume"}</Button>
          <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" onClick={onArchive} disabled={busy}><Trash2 className="h-4 w-4" /><span className="sr-only">Archive sitemap</span></Button>
        </div>
      </div>
    </article>
  );
}
