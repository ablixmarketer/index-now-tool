import { createHash, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import pLimit from "p-limit";
import { getDatabase } from "../db/mongodb";
import { scanSitemapConfiguration, type SitemapScanSummary } from "../automation/scanner";
import { processSubmissionQueue } from "../automation/job-processor";
import { writeAutomationLog } from "../automation/logging";
import type { SitemapDocument } from "../automation/types";

const router = Router();
const scanConcurrency = pLimit(Math.max(1, Math.min(3, Number(process.env.AUTOMATION_SCAN_CONCURRENCY || 2))));

router.post("/cron", async (req, res) => {
  if (process.env.AUTOMATION_ENABLED === "false") {
    return res.status(503).json({ success: false, error: { code: "AUTOMATION_DISABLED", message: "Automation is disabled." } });
  }
  const expected = process.env.AUTOMATION_CRON_SECRET?.trim();
  const supplied = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : "";
  if (!expected || !constantTimeEqual(expected, supplied)) {
    return res.status(401).json({ success: false, error: { code: "CRON_UNAUTHORIZED", message: "Cron authorization failed." } });
  }

  try {
    const db = await getDatabase();
    const now = new Date();
    const dueSitemaps = await db.collection<SitemapDocument>("sitemaps")
      .find({ active: true, deletedAt: null, nextCheckAt: { $lte: now } })
      .sort({ nextCheckAt: 1 })
      .limit(Math.max(1, Math.min(25, Number(process.env.AUTOMATION_MAX_SITEMAPS_PER_CRON || 10))))
      .toArray();

    const scanResults = await Promise.all(dueSitemaps.map((sitemap) => scanConcurrency(async () => {
      try {
        const result = await scanSitemapConfiguration(sitemap._id);
        return { sitemapId: sitemap._id, success: true, result } as const;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown sitemap scan error";
        if (/already in progress/i.test(message)) {
          return { sitemapId: sitemap._id, success: false, error: message } as const;
        }
        const nextCheckAt = new Date(Date.now() + 5 * 60_000);
        await db.collection<SitemapDocument>("sitemaps").updateOne(
          { _id: sitemap._id },
          { $set: { lastCheckedAt: new Date(), nextCheckAt, lastError: message } },
        );
        await writeAutomationLog("SITEMAP_SCAN_FAILED", message.slice(0, 500), { sitemapId: sitemap._id });
        return { sitemapId: sitemap._id, success: false, error: message } as const;
      }
    })));

    const processSummary = await processSubmissionQueue({ maxJobs: Math.max(1, Math.min(100, Number(process.env.AUTOMATION_MAX_JOBS_PER_CRON || 20))) });
    const summary: { scans: Array<SitemapScanSummary | { sitemapId: string; success: false; error: string }>; processSummary: typeof processSummary } = {
      scans: scanResults.map((result) => result.success
        ? result.result
        : { sitemapId: result.sitemapId, success: false as const, error: result.error }),
      processSummary,
    };
    await writeAutomationLog("CRON_COMPLETED", "External automation cron completed.", {
      details: { dueSitemaps: dueSitemaps.length, scanned: scanResults.filter((result) => result.success).length, processedJobs: processSummary.processed },
    });
    return res.json({ success: true, data: summary });
  } catch (error) {
    console.error("Automation cron failed:", error instanceof Error ? error.message : "Unknown error");
    return res.status(503).json({ success: false, error: { code: "AUTOMATION_UNAVAILABLE", message: "Automation cron could not complete." } });
  }
});

function constantTimeEqual(expected: string, actual: string): boolean {
  const expectedHash = createHash("sha256").update(expected).digest();
  const actualHash = createHash("sha256").update(actual).digest();
  return timingSafeEqual(expectedHash, actualHash) && expected.length === actual.length;
}

export default router;
