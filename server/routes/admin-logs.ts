import { Router } from "express";
import { getDatabase } from "../db/mongodb";
import { requireAdmin } from "../auth/admin-auth";
import type { AutomationLogDocument } from "../automation/types";

const router = Router();
router.use(requireAdmin);

router.get("/", async (req, res) => {
  try {
    const db = await getDatabase();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));
    const filter: Record<string, unknown> = {};
    for (const key of ["event", "sitemapId", "jobId", "engine"] as const) {
      if (typeof req.query[key] === "string" && req.query[key]) filter[key] = req.query[key];
    }
    const [items, total] = await Promise.all([
      db.collection<AutomationLogDocument>("automation_logs").find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      db.collection<AutomationLogDocument>("automation_logs").countDocuments(filter),
    ]);
    return res.json({ success: true, data: { items, page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("Admin automation logs unavailable:", error instanceof Error ? error.message : "Unknown error");
    return res.status(503).json({ success: false, error: { code: "AUTOMATION_UNAVAILABLE", message: "Automation logs are temporarily unavailable." } });
  }
});

export default router;
