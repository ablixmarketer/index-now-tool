import { Router } from "express";
import { requireAdmin } from "../auth/admin-auth";
import { getDatabase } from "../db/mongodb";
import { engines } from "../../shared/indexnow";
import type { AutomationStatsDocument } from "../automation/types";

const router = Router();
router.use(requireAdmin);

router.get("/stats", async (_req, res) => {
  try {
    const db = await getDatabase();
    const jobCollection = db.collection("submission_jobs");
    const jobStatuses = ["pending", "processing", "success", "partial", "failed", "retrying"] as const;
    const [sitemapStats, urlTotal, newToday, totalJobs, statusCounts, engineCounters, recentJobs, recentLogs] = await Promise.all([
      db.collection("sitemaps").aggregate([
        { $match: { deletedAt: null } },
        { $group: { _id: null, total: { $sum: 1 }, active: { $sum: { $cond: ["$active", 1, 0] } }, inactive: { $sum: { $cond: ["$active", 0, 1] } } } },
      ]).toArray(),
      db.collection("discovered_urls").countDocuments({}),
      db.collection("discovered_urls").countDocuments({ firstDiscoveredAt: { $gte: startOfUtcDay() } }),
      jobCollection.countDocuments({}),
      Promise.all(jobStatuses.map((status) => jobCollection.countDocuments({ status }))),
      db.collection<AutomationStatsDocument>("automation_stats").findOne({ _id: "provider_attempts" }),
      jobCollection.find({}).sort({ createdAt: -1 }).limit(8).project({ url: 1, status: 1, reason: 1, createdAt: 1, engineStates: 1 }).toArray(),
      db.collection("automation_logs").find({}).sort({ createdAt: -1 }).limit(8).toArray(),
    ]);

    const jobCounts: Record<string, number> = { total: totalJobs };
    jobStatuses.forEach((status, index) => { jobCounts[status] = statusCounts[index]; });
    const engineStats: Record<string, { total: number; success: number; accepted: number; failed: number; rateLimited: number; skipped: number; statuses: Record<string, number> }> = {};
    for (const engine of Object.keys(engines)) {
      const counters = engineCounters?.engines?.[engine] || {};
      engineStats[engine] = {
        total: Number(counters.total || 0),
        success: Number(counters.success || 0),
        accepted: Number(counters.accepted || 0),
        failed: Number(counters.failed || 0),
        rateLimited: Number(counters.rateLimited || 0),
        skipped: Number(counters.skipped || 0),
        statuses: counters.statuses || {},
      };
    }

    return res.json({
      success: true,
      data: {
        sitemaps: { total: sitemapStats[0]?.total || 0, active: sitemapStats[0]?.active || 0, inactive: sitemapStats[0]?.inactive || 0 },
        urls: { discovered: urlTotal, newToday },
        jobs: jobCounts,
        engines: engineStats,
        recentJobs,
        recentLogs,
        configuredDomain: publicDomain(),
        refreshedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error("Admin dashboard stats unavailable:", error instanceof Error ? error.message : "Unknown error");
    return res.status(503).json({ success: false, error: { code: "AUTOMATION_UNAVAILABLE", message: "Dashboard statistics are temporarily unavailable." } });
  }
});

router.get("/settings", (_req, res) => {
  const automationEnabled = process.env.AUTOMATION_ENABLED !== "false";
  return res.json({
    success: true,
    data: {
      automationEnabled,
      databaseConfigured: Boolean(process.env.MONGODB_URI?.trim()),
      configuredDomain: publicDomain(),
      credentials: {
        indexnowConfigured: Boolean(process.env.INDEXNOW_KEY?.trim() && process.env.INDEXNOW_KEY_LOCATION?.trim()),
        bingConfigured: Boolean(process.env.BING_SUBMISSION_API_KEY?.trim()),
      },
      cronConfigured: Boolean(process.env.AUTOMATION_CRON_SECRET?.trim()),
      timezone: "UTC",
    },
  });
});

function startOfUtcDay(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function publicDomain(): string | null {
  try {
    return new URL(process.env.INDEXNOW_KEY_LOCATION || "").hostname;
  } catch {
    return null;
  }
}

export default router;
