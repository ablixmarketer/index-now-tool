import { createHash, randomUUID } from "node:crypto";
import { MongoServerError } from "mongodb";
import pLimit from "p-limit";
import { engines, type EngineId } from "../../shared/indexnow";
import { getDatabase } from "../db/mongodb";
import { SitemapProcessor } from "../routes/sitemap";
import { assertSafeAutomationUrl, getConfiguredAutomationDomain, normalizeHost } from "./url-safety";
import { writeAutomationLog } from "./logging";
import type { DiscoveredUrlDocument, SitemapDocument, SubmissionJobDocument } from "./types";

const allEngines = Object.keys(engines) as EngineId[];
const discoveryLimit = pLimit(8);

export type SitemapScanSummary = {
  sitemapId: string;
  urlsScanned: number;
  existing: number;
  newUrls: number;
  changedUrls: number;
  skipped: number;
  jobsCreated: number;
};

type PendingEvent = { eventKey: string; reason: "new" | "changed" };

type UrlWithPendingEvent = DiscoveredUrlDocument & { pendingEvent?: PendingEvent | null };

export async function scanSitemapConfiguration(
  sitemapId: string,
  options: { allowInactive?: boolean } = {},
): Promise<SitemapScanSummary> {
  const db = await getDatabase();
  const sitemaps = db.collection<SitemapDocument>("sitemaps");
  const sitemap = await sitemaps.findOne({ _id: sitemapId, deletedAt: null });
  if (!sitemap) throw new Error("Sitemap was not found.");
  if (!sitemap.active && !options.allowInactive) throw new Error("This sitemap is paused.");
  const scanLock = randomUUID();
  const staleLockBefore = new Date(Date.now() - 15 * 60_000);
  const claimed = await sitemaps.updateOne(
    {
      _id: sitemapId,
      deletedAt: null,
      ...(!options.allowInactive ? { active: true } : {}),
      $or: [{ scanLockedAt: null }, { scanLockedAt: { $lt: staleLockBefore } }],
    },
    { $set: { scanLockedAt: new Date(), scanLockedBy: scanLock } },
  );
  if (claimed.modifiedCount !== 1) throw new Error("This sitemap scan is already in progress.");

  try {
  const allowedDomain = getConfiguredAutomationDomain();
  if (normalizeHost(sitemap.domain) !== allowedDomain) {
    throw new Error("Sitemap domain no longer matches the server-approved domain.");
  }
  await writeAutomationLog("SITEMAP_SCAN_STARTED", "Started a sitemap discovery scan.", { sitemapId });

  const entries = await new SitemapProcessor(allowedDomain).discoverAll(sitemap.url);
  const uniqueEntries = new Map<string, { url: string; lastmod: string | null }>();
  for (const entry of entries) {
    if (!entry.loc) continue;
    const safeUrl = await assertSafeAutomationUrl(entry.loc, allowedDomain);
    const normalizedUrl = normalizeAutomationUrl(safeUrl);
    if (!uniqueEntries.has(normalizedUrl)) {
      const parsedLastmod = entry.lastmod ? new Date(entry.lastmod) : null;
      uniqueEntries.set(normalizedUrl, {
        url: safeUrl.toString(),
        lastmod: parsedLastmod && !Number.isNaN(parsedLastmod.getTime()) ? parsedLastmod.toISOString() : null,
      });
    }
  }

  const summary: SitemapScanSummary = {
    sitemapId,
    urlsScanned: uniqueEntries.size,
    existing: 0,
    newUrls: 0,
    changedUrls: 0,
    skipped: 0,
    jobsCreated: 0,
  };
  const discovered = db.collection<UrlWithPendingEvent>("discovered_urls");

  await Promise.all(Array.from(uniqueEntries.entries()).map(([normalizedUrl, entry]) => discoveryLimit(async () => {
    const now = new Date();
    const urlId = randomUUID();
    const eventKey = `new:${urlId}`;
    const candidate: UrlWithPendingEvent = {
      _id: urlId,
      sitemapId,
      url: entry.url,
      normalizedUrl,
      lastmod: entry.lastmod,
      lastKnownLastmod: entry.lastmod,
      changeStatus: "new",
      firstDiscoveredAt: now,
      lastSeenAt: now,
      lastChangeAt: null,
      lastContentSubmissionHash: null,
      latestJobId: null,
      pendingEvent: { eventKey, reason: "new" },
    };

    let insertedNew = false;
    try {
      await discovered.insertOne(candidate);
      insertedNew = true;
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    }

    let record = insertedNew ? candidate : await discovered.findOne({ sitemapId, normalizedUrl });
    if (!record) throw new Error("Unable to load discovered URL after upsert.");

    let pendingEvent = record.pendingEvent || null;
    if (insertedNew) {
      summary.newUrls += 1;
      await writeAutomationLog("NEW_URL_DISCOVERED", "Discovered a URL for the first time.", { sitemapId, urlId: record._id });
    } else {
      summary.existing += 1;
      const shouldRecordChange = Boolean(
        sitemap.detectLastmodChanges &&
        entry.lastmod &&
        (record.lastKnownLastmod ?? record.lastmod) !== entry.lastmod,
      );

      if (shouldRecordChange) {
        const changedAt = new Date();
        const previousLastmod = record.lastKnownLastmod ?? record.lastmod;
        const changeFingerprint = createHash("sha256")
          .update(`${previousLastmod || "<missing>"}\n${entry.lastmod}`)
          .digest("hex");
        const changeEvent: PendingEvent = {
          eventKey: `changed:${changeFingerprint}:${changedAt.getTime()}`,
          reason: "changed",
        };
        const lastmodMatch = record.lastKnownLastmod === undefined
          ? { $or: [{ lastKnownLastmod: { $exists: false } }, { lastKnownLastmod: null }] }
          : { lastKnownLastmod: record.lastKnownLastmod };
        const changeResult = await discovered.updateOne(
          { _id: record._id, ...lastmodMatch },
          {
            $set: {
              lastmod: entry.lastmod,
              lastKnownLastmod: entry.lastmod,
              lastChangeAt: changedAt,
              changeStatus: "changed",
              lastSeenAt: now,
              pendingEvent: changeEvent,
            },
          },
        );
        if (changeResult.modifiedCount === 1) {
          summary.changedUrls += 1;
          await writeAutomationLog("URL_CHANGED", "Sitemap lastmod changed; a new submission cycle was queued.", { sitemapId, urlId: record._id, details: { previousLastmod: record.lastmod, currentLastmod: entry.lastmod } });
          pendingEvent = changeEvent;
          record = { ...record, lastmod: entry.lastmod, lastKnownLastmod: entry.lastmod, changeStatus: "changed", pendingEvent: changeEvent };
        } else {
          record = (await discovered.findOne({ _id: record._id })) || record;
          pendingEvent = record.pendingEvent || null;
        }
      } else {
        await discovered.updateOne(
          { _id: record._id },
          { $set: { lastSeenAt: now, lastmod: entry.lastmod, ...(entry.lastmod ? { lastKnownLastmod: entry.lastmod } : {}), ...(record.changeStatus === "new" || record.changeStatus === "changed" ? {} : { changeStatus: "unchanged" }) } },
        );
      }
    }

    if (!pendingEvent) {
      summary.skipped += 1;
      return;
    }

    const jobResult = await createSubmissionJob(record, pendingEvent, sitemap.engines?.length ? sitemap.engines : allEngines);
    if (jobResult.created) summary.jobsCreated += 1;
    await discovered.updateOne(
      { _id: record._id, "pendingEvent.eventKey": pendingEvent.eventKey },
      { $set: { latestJobId: jobResult.jobId }, $unset: { pendingEvent: "" } },
    );
  })));

  const finishedAt = new Date();
  const nextCheckAt = new Date(finishedAt.getTime() + sitemap.checkIntervalMinutes * 60_000);
  await sitemaps.updateOne(
    { _id: sitemapId },
    {
      $set: {
        lastCheckedAt: finishedAt,
        lastSuccessfulCheckAt: finishedAt,
        nextCheckAt,
        lastError: null,
        totalUrls: summary.urlsScanned,
      },
      $inc: { newUrls: summary.newUrls, changedUrls: summary.changedUrls },
    },
  );

  await writeAutomationLog("SITEMAP_SCAN_COMPLETED", `Scanned ${summary.urlsScanned} URLs; created ${summary.jobsCreated} jobs.`, {
    sitemapId,
    details: summary as unknown as Record<string, unknown>,
  });
  return summary;
  } finally {
    await sitemaps.updateOne(
      { _id: sitemapId, scanLockedBy: scanLock },
      { $unset: { scanLockedAt: "", scanLockedBy: "" } },
    );
  }
}

async function createSubmissionJob(
  url: UrlWithPendingEvent,
  event: PendingEvent,
  selectedEngines: EngineId[],
): Promise<{ jobId: string; created: boolean }> {
  const db = await getDatabase();
  const jobs = db.collection<SubmissionJobDocument>("submission_jobs");
  const now = new Date();
  const engineStates = Object.fromEntries(selectedEngines.map((engine) => [engine, {
    status: "pending",
    attempts: 0,
    nextRetryAt: null,
    lastHttpStatus: null,
    lastError: null,
    completedAt: null,
  }])) as SubmissionJobDocument["engineStates"];
  const job: SubmissionJobDocument = {
    _id: randomUUID(),
    sitemapId: url.sitemapId,
    urlId: url._id,
    url: url.url,
    eventKey: event.eventKey,
    reason: event.reason,
    engines: selectedEngines,
    engineStates,
    status: "pending",
    attempts: 0,
    maxAttempts: Math.max(1, Number(process.env.AUTOMATION_MAX_ATTEMPTS || 4)),
    nextRetryAt: null,
    lockedAt: null,
    lockedBy: null,
    createdAt: now,
    startedAt: null,
    completedAt: null,
    lastError: null,
  };

  try {
    await jobs.insertOne(job);
    await writeAutomationLog("JOB_CREATED", `Created ${event.reason} submission job.`, {
      sitemapId: url.sitemapId,
      urlId: url._id,
      jobId: job._id,
      details: { engines: selectedEngines },
    });
    return { jobId: job._id, created: true };
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    const existing = await jobs.findOne({ urlId: url._id, eventKey: event.eventKey });
    if (!existing) throw error;
    return { jobId: existing._id, created: false };
  }
}

export function normalizeAutomationUrl(input: URL): string {
  const url = new URL(input.toString());
  url.hostname = normalizeHost(url.hostname);
  url.hash = "";
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  url.searchParams.sort();
  return url.toString();
}
