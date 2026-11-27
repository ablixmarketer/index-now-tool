import { randomUUID } from "node:crypto";
import { Response, Router } from "express";
import { z } from "zod";
import { getDatabase } from "../db/mongodb";
import { scanSitemapConfiguration } from "../automation/scanner";
import { processSubmissionQueue } from "../automation/job-processor";
import { getConfiguredAutomationDomain, assertSafeAutomationUrl, normalizeHost } from "../automation/url-safety";
import { writeAutomationLog } from "../automation/logging";
import { requireAdmin } from "../auth/admin-auth";
import type { SitemapDocument } from "../automation/types";

const router = Router();
router.use(requireAdmin);

const intervals = [5, 10, 15, 30, 60, 180, 360, 720, 1440] as const;
const sitemapSchema = z.object({
  url: z.string().url(),
  checkIntervalMinutes: z.number().int().refine((value) => intervals.includes(value as typeof intervals[number]), "Unsupported scan interval."),
  active: z.boolean().default(true),
  engines: z.array(z.enum(["indexnow", "bing", "bing-url", "bing-content"])).min(1).default(["indexnow", "bing", "bing-url", "bing-content"]),
  detectLastmodChanges: z.boolean().default(true),
});
const patchSchema = sitemapSchema.partial();

function safeSitemap(sitemap: SitemapDocument) {
  const { scanLockedAt, scanLockedBy, ...publicData } = sitemap as SitemapDocument & { scanLockedAt?: Date | null; scanLockedBy?: string | null };
  return publicData;
}

router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));
    const collection = (await getDatabase()).collection<SitemapDocument>("sitemaps");
    const [items, total] = await Promise.all([
      collection.find({ deletedAt: null }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments({ deletedAt: null }),
    ]);
    return res.json({ success: true, data: { items: items.map(safeSitemap), page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return databaseUnavailable(res, error);
  }
});

router.post("/", async (req, res) => {
  try {
    const parsed = sitemapSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: { code: "INVALID_SITEMAP", message: "Check the sitemap URL, interval, and selected engines." } });
    const domain = getConfiguredAutomationDomain();
    const safeUrl = await assertSafeAutomationUrl(parsed.data.url, domain);
    const now = new Date();
    const sitemap: SitemapDocument = {
      _id: randomUUID(),
      url: safeUrl.toString(),
      domain,
      active: parsed.data.active,
      checkIntervalMinutes: parsed.data.checkIntervalMinutes,
      engines: parsed.data.engines,
      detectLastmodChanges: parsed.data.detectLastmodChanges,
      createdAt: now,
      updatedAt: now,
      lastCheckedAt: null,
      lastSuccessfulCheckAt: null,
      nextCheckAt: now,
      lastError: null,
      totalUrls: 0,
      newUrls: 0,
      changedUrls: 0,
      deletedAt: null,
    };
    await (await getDatabase()).collection<SitemapDocument>("sitemaps").insertOne(sitemap);
    await writeAutomationLog("SITEMAP_CREATED", "Added a sitemap configuration.", { sitemapId: sitemap._id, details: { domain } });
    return res.status(201).json({ success: true, data: safeSitemap(sitemap) });
  } catch (error) {
    if (isDuplicateKey(error)) return res.status(409).json({ success: false, error: { code: "SITEMAP_EXISTS", message: "This sitemap is already configured." } });
    if (error instanceof Error && /outside the approved domain|private|local|resolves to|approved domain/i.test(error.message)) {
      return res.status(400).json({ success: false, error: { code: "SITEMAP_DOMAIN_REJECTED", message: error.message } });
    }
    return databaseUnavailable(res, error);
  }
});

router.get("/:id", async (req, res) => {
  try {
    const db = await getDatabase();
    const sitemap = await db.collection<SitemapDocument>("sitemaps").findOne({ _id: req.params.id, deletedAt: null });
    if (!sitemap) return res.status(404).json({ success: false, error: { code: "SITEMAP_NOT_FOUND", message: "Sitemap not found." } });
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));
    const filter = { sitemapId: sitemap._id };
    const [items, total] = await Promise.all([
      db.collection("discovered_urls").find(filter).sort({ lastSeenAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      db.collection("discovered_urls").countDocuments(filter),
    ]);
    return res.json({ success: true, data: { sitemap: safeSitemap(sitemap), urls: { items, page, limit, total, totalPages: Math.ceil(total / limit) } } });
  } catch (error) {
    return databaseUnavailable(res, error);
  }
});

router.patch("/:id", async (req, res) => {
  try {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data || {}).length === 0) {
      return res.status(400).json({ success: false, error: { code: "INVALID_SITEMAP_UPDATE", message: "Provide valid sitemap settings to update." } });
    }
    const db = await getDatabase();
    const sitemap = await db.collection<SitemapDocument>("sitemaps").findOne({ _id: req.params.id, deletedAt: null });
    if (!sitemap) return res.status(404).json({ success: false, error: { code: "SITEMAP_NOT_FOUND", message: "Sitemap not found." } });

    const changes: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
    if (parsed.data.url) {
      const domain = getConfiguredAutomationDomain();
      const safeUrl = await assertSafeAutomationUrl(parsed.data.url, domain);
      changes.url = safeUrl.toString();
      changes.domain = normalizeHost(new URL(safeUrl).hostname);
    }
    if (parsed.data.active === true) changes.nextCheckAt = new Date();
    if (parsed.data.checkIntervalMinutes) changes.nextCheckAt = new Date(Date.now() + parsed.data.checkIntervalMinutes * 60_000);
    const updated = await db.collection<SitemapDocument>("sitemaps").findOneAndUpdate(
      { _id: sitemap._id }, { $set: changes }, { returnDocument: "after" },
    );
    await writeAutomationLog(parsed.data.active === false ? "SITEMAP_PAUSED" : "SITEMAP_UPDATED", "Updated sitemap configuration.", { sitemapId: sitemap._id });
    return res.json({ success: true, data: updated ? safeSitemap(updated) : null });
  } catch (error) {
    if (isDuplicateKey(error)) return res.status(409).json({ success: false, error: { code: "SITEMAP_EXISTS", message: "This sitemap is already configured." } });
    return databaseUnavailable(res, error);
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const now = new Date();
    const result = await (await getDatabase()).collection<SitemapDocument>("sitemaps").updateOne(
      { _id: req.params.id, deletedAt: null },
      { $set: { active: false, deletedAt: now, updatedAt: now } },
    );
    if (!result.matchedCount) return res.status(404).json({ success: false, error: { code: "SITEMAP_NOT_FOUND", message: "Sitemap not found." } });
    await writeAutomationLog("SITEMAP_ARCHIVED", "Archived sitemap configuration; historical URLs and submissions were retained.", { sitemapId: req.params.id });
    return res.json({ success: true, data: { archived: true } });
  } catch (error) {
    return databaseUnavailable(res, error);
  }
});

async function handleSitemapScanError(id: string, error: unknown, res: Response) {
  const message = error instanceof Error ? error.message : "Sitemap scan failed.";
  if (/already in progress/i.test(message)) return res.status(409).json({ success: false, error: { code: "SITEMAP_SCAN_IN_PROGRESS", message } });
  if (/not found/i.test(message)) return res.status(404).json({ success: false, error: { code: "SITEMAP_NOT_FOUND", message } });
  await (await getDatabase()).collection<SitemapDocument>("sitemaps").updateOne(
    { _id: id },
    { $set: { lastCheckedAt: new Date(), lastError: message, nextCheckAt: new Date(Date.now() + 5 * 60_000) } },
  ).catch(() => undefined);
  return res.status(422).json({ success: false, error: { code: "SITEMAP_SCAN_FAILED", message } });
}

router.post("/:id/scan", async (req, res) => {
  try {
    const result = await scanSitemapConfiguration(req.params.id, { allowInactive: true });
    return res.json({ success: true, data: result, message: "Sitemap scan completed." });
  } catch (error) {
    return handleSitemapScanError(req.params.id, error, res);
  }
});

router.post("/:id/run-cycle", async (req, res) => {
  try {
    const scan = await scanSitemapConfiguration(req.params.id, { allowInactive: true });
    const processed = await processSubmissionQueue({ maxJobs: Math.max(1, Math.min(100, Number(process.env.AUTOMATION_MAX_JOBS_PER_CRON || 20))) });
    await writeAutomationLog("MANUAL_CRON_RUN", "Manual cron cycle completed for a sitemap.", { sitemapId: req.params.id, details: { processedJobs: processed.processed } });
    return res.json({ success: true, data: { scan, processed }, message: "Cron cycle completed." });
  } catch (error) {
    return handleSitemapScanError(req.params.id, error, res);
  }
});

function isDuplicateKey(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: number }).code === 11000);
}

function databaseUnavailable(res: import("express").Response, error: unknown) {
  console.error("Admin sitemap API error:", error instanceof Error ? error.message : "Unknown error");
  return res.status(503).json({ success: false, error: { code: "AUTOMATION_UNAVAILABLE", message: "Automation storage or sitemap validation is unavailable. The existing manual console remains separate." } });
}

export default router;
