import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { engines, type EngineId } from "../../shared/indexnow";
import { getDatabase } from "../db/mongodb";
import { requireAdmin } from "../auth/admin-auth";
import { assertSafeAutomationUrl, getConfiguredAutomationDomain } from "../automation/url-safety";
import { processSubmissionQueue } from "../automation/job-processor";
import { writeAutomationLog } from "../automation/logging";
import type { DiscoveredUrlDocument, SitemapDocument, SubmissionJobDocument } from "../automation/types";

const router = Router();
router.use(requireAdmin);
const allowedEngines = Object.keys(engines) as EngineId[];
const manualSchema = z.object({
  url: z.string().url(),
  engines: z.array(z.enum(["indexnow", "bing", "bing-url", "bing-content"])).min(1),
});

router.get("/", async (req, res) => {
  try {
    const db = await getDatabase();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));
    const filter: Record<string, unknown> = {};
    const sitemapId = typeof req.query.sitemapId === "string" ? req.query.sitemapId : "";
    const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const engine = typeof req.query.engine === "string" ? req.query.engine : "";
    const changeStatus = typeof req.query.changeStatus === "string" ? req.query.changeStatus : "";
    if (sitemapId) filter.sitemapId = sitemapId;
    if (query) filter.url = { $regex: escapeRegex(query), $options: "i" };
    if (status) filter.latestJobStatus = status;
    if (changeStatus === "new" || changeStatus === "changed") filter.changeStatus = changeStatus;
    if (engine && allowedEngines.includes(engine as EngineId) && status) {
      filter[`latestEngineStates.${engine}.status`] = status;
      delete filter.latestJobStatus;
    } else if (engine && allowedEngines.includes(engine as EngineId)) {
      filter[`latestEngineStates.${engine}`] = { $exists: true };
    }
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : null;
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : null;
    const dateRange: Record<string, Date> = {};
    if (from && !Number.isNaN(from.getTime())) dateRange.$gte = from;
    if (to && !Number.isNaN(to.getTime())) dateRange.$lte = to;
    if (Object.keys(dateRange).length) filter.firstDiscoveredAt = dateRange;

    const [items, total] = await Promise.all([
      db.collection("discovered_urls").find(filter).sort({ lastSeenAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      db.collection("discovered_urls").countDocuments(filter),
    ]);
    const sitemapIds = [...new Set(items.map((item) => item.sitemapId).filter(Boolean))];
    const sitemaps = await db.collection<SitemapDocument>("sitemaps").find({ _id: { $in: sitemapIds } }).project({ url: 1 }).toArray();
    const sitemapNames = new Map(sitemaps.map((sitemap) => [sitemap._id, sitemap.url]));
    const withNames = items.map((item) => ({ ...item, sitemapUrl: sitemapNames.get(item.sitemapId) || (item.sitemapId === "manual" ? "Manual submission" : "Archived sitemap") }));
    return res.json({ success: true, data: { items: withNames, page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return unavailable(res, error);
  }
});

router.get("/:id", async (req, res) => {
  try {
    const db = await getDatabase();
    const url = await db.collection<DiscoveredUrlDocument>("discovered_urls").findOne({ _id: req.params.id });
    if (!url) return res.status(404).json({ success: false, error: { code: "URL_NOT_FOUND", message: "Discovered URL not found." } });
    const [sitemap, history] = await Promise.all([
      url.sitemapId === "manual" ? null : db.collection<SitemapDocument>("sitemaps").findOne({ _id: url.sitemapId }),
      db.collection("submission_results").find({ urlId: url._id }).sort({ createdAt: -1 }).limit(100).toArray(),
    ]);
    return res.json({ success: true, data: { url, sitemap: sitemap ? { _id: sitemap._id, url: sitemap.url } : null, history } });
  } catch (error) {
    return unavailable(res, error);
  }
});

router.post("/:id/submit", async (req, res) => {
  try {
    const parsed = z.object({ engines: z.array(z.enum(["indexnow", "bing", "bing-url", "bing-content"])).min(1) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: { code: "INVALID_ENGINES", message: "Select at least one submission engine." } });
    const db = await getDatabase();
    const urlRecord = await db.collection<DiscoveredUrlDocument>("discovered_urls").findOne({ _id: req.params.id });
    if (!urlRecord) return res.status(404).json({ success: false, error: { code: "URL_NOT_FOUND", message: "Discovered URL not found." } });
    const domain = getConfiguredAutomationDomain();
    await assertSafeAutomationUrl(urlRecord.url, domain);
    const job = await createManualJob(db, urlRecord, parsed.data.engines as EngineId[]);
    const processSummary = await processSubmissionQueue({ jobId: job._id, maxJobs: 1 });
    const updated = await db.collection<SubmissionJobDocument>("submission_jobs").findOne({ _id: job._id });
    return res.status(202).json({ success: true, data: { job: updated, processSummary } });
  } catch (error) {
    if (error instanceof Error && /outside the approved domain|private|local|resolves to|approved domain/i.test(error.message)) {
      return res.status(400).json({ success: false, error: { code: "URL_DOMAIN_REJECTED", message: error.message } });
    }
    return unavailable(res, error);
  }
});

router.post("/manual-submit", async (req, res) => {
  try {
    const parsed = manualSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: { code: "INVALID_SUBMISSION", message: "Provide a valid URL and select at least one engine." } });
    const domain = getConfiguredAutomationDomain();
    const safeUrl = await assertSafeAutomationUrl(parsed.data.url, domain);
    const normalizedUrl = normalizeForAutomation(safeUrl);
    const db = await getDatabase();
    const urls = db.collection<DiscoveredUrlDocument>("discovered_urls");
    const now = new Date();
    let urlRecord = await urls.findOne({ sitemapId: "manual", normalizedUrl });
    if (!urlRecord) {
      const urlId = randomUUID();
      const candidate: DiscoveredUrlDocument = {
        _id: urlId,
        sitemapId: "manual",
        url: safeUrl.toString(),
        normalizedUrl,
        lastmod: null,
        changeStatus: "new",
        firstDiscoveredAt: now,
        lastSeenAt: now,
        lastChangeAt: null,
        lastContentSubmissionHash: null,
        latestJobId: null,
      };
      try {
        await urls.insertOne(candidate);
        urlRecord = candidate;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        urlRecord = await urls.findOne({ sitemapId: "manual", normalizedUrl });
      }
    }
    if (!urlRecord) throw new Error("Unable to create the manual URL record.");

    const job = await createManualJob(db, urlRecord, parsed.data.engines as EngineId[]);
    const processed = await processSubmissionQueue({ jobId: job._id, maxJobs: 1 });
    const updated = await db.collection<SubmissionJobDocument>("submission_jobs").findOne({ _id: job._id });
    return res.status(202).json({ success: true, data: { job: updated, processSummary: processed }, message: "Manual submission was queued and processed where runtime time allowed." });
  } catch (error) {
    if (error instanceof Error && /outside the approved domain|private|local|resolves to|approved domain/i.test(error.message)) {
      return res.status(400).json({ success: false, error: { code: "URL_DOMAIN_REJECTED", message: error.message } });
    }
    return unavailable(res, error);
  }
});

async function createManualJob(db: Awaited<ReturnType<typeof getDatabase>>, urlRecord: DiscoveredUrlDocument, selectedEngines: EngineId[]): Promise<SubmissionJobDocument> {
  const now = new Date();
  const job: SubmissionJobDocument = {
    _id: randomUUID(),
    sitemapId: urlRecord.sitemapId,
    urlId: urlRecord._id,
    url: urlRecord.url,
    eventKey: `manual:${randomUUID()}`,
    reason: "manual",
    engines: selectedEngines,
    engineStates: Object.fromEntries(selectedEngines.map((engine) => [engine, pendingEngineState()])) as SubmissionJobDocument["engineStates"],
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
  await db.collection<SubmissionJobDocument>("submission_jobs").insertOne(job);
  await db.collection<DiscoveredUrlDocument>("discovered_urls").updateOne({ _id: urlRecord._id }, { $set: { latestJobId: job._id } });
  await writeAutomationLog("JOB_CREATED", "Created a manual submission job.", { sitemapId: job.sitemapId, urlId: urlRecord._id, jobId: job._id, details: { engines: selectedEngines } });
  return job;
}

function normalizeForAutomation(url: URL): string {
  const normalized = new URL(url.toString());
  normalized.hash = "";
  if (normalized.pathname.length > 1) normalized.pathname = normalized.pathname.replace(/\/+$/, "");
  normalized.searchParams.sort();
  return normalized.toString();
}
function escapeRegex(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function isDuplicateKey(error: unknown): boolean { return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: number }).code === 11000); }
function pendingEngineState() { return { status: "pending" as const, attempts: 0, nextRetryAt: null, lastHttpStatus: null, lastError: null, completedAt: null }; }
function unavailable(res: import("express").Response, error: unknown) {
  console.error("Admin URL API error:", error instanceof Error ? error.message : "Unknown error");
  return res.status(503).json({ success: false, error: { code: "AUTOMATION_UNAVAILABLE", message: "Automation storage is temporarily unavailable." } });
}

export default router;
