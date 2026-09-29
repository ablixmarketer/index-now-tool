import { Router } from "express";
import { getDatabase } from "../db/mongodb";
import { requireAdmin } from "../auth/admin-auth";
import { processSubmissionQueue } from "../automation/job-processor";
import { writeAutomationLog } from "../automation/logging";
import type { SubmissionJobDocument } from "../automation/types";

const router = Router();
router.use(requireAdmin);

router.get("/", async (req, res) => {
  try {
    const db = await getDatabase();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === "string" && req.query.status) filter.status = req.query.status;
    if (typeof req.query.sitemapId === "string" && req.query.sitemapId) filter.sitemapId = req.query.sitemapId;
    if (typeof req.query.q === "string" && req.query.q.trim()) filter.url = { $regex: escapeRegex(req.query.q.trim().slice(0, 200)), $options: "i" };
    const [items, total] = await Promise.all([
      db.collection<SubmissionJobDocument>("submission_jobs").find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      db.collection<SubmissionJobDocument>("submission_jobs").countDocuments(filter),
    ]);
    return res.json({ success: true, data: { items, page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return unavailable(res, error);
  }
});

router.get("/failed/count", async (_req, res) => {
  try {
    const count = await (await getDatabase()).collection<SubmissionJobDocument>("submission_jobs").countDocuments({ status: { $in: ["failed", "partial"] } });
    return res.json({ success: true, data: { count } });
  } catch (error) {
    return unavailable(res, error);
  }
});

router.post("/retry-failed", async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ success: false, error: { code: "CONFIRMATION_REQUIRED", message: "Confirm the failed-job retry action." } });
  try {
    const db = await getDatabase();
    const failedJobs = await db.collection<SubmissionJobDocument>("submission_jobs").find({ status: { $in: ["failed", "partial"] } }).sort({ createdAt: 1 }).limit(100).toArray();
    if (failedJobs.length === 0) return res.json({ success: true, data: { retried: 0, processSummary: null } });
    const retriedIds: string[] = [];
    for (const job of failedJobs) {
      if (await resetFailedEngines(db, job)) retriedIds.push(job._id);
    }
    const retried = retriedIds.length;
    const processSummary = retried ? await processSubmissionQueue({ maxJobs: retried, jobIds: retriedIds }) : null;
    await writeAutomationLog("MANUAL_RETRY_BATCH", `Retried ${retried} failed or partial jobs.`, { details: { count: retried } });
    return res.json({ success: true, data: { retried, processSummary }, message: "Up to 100 failed jobs were retried." });
  } catch (error) {
    return unavailable(res, error);
  }
});

router.get("/:id", async (req, res) => {
  try {
    const db = await getDatabase();
    const job = await db.collection<SubmissionJobDocument>("submission_jobs").findOne({ _id: req.params.id });
    if (!job) return res.status(404).json({ success: false, error: { code: "JOB_NOT_FOUND", message: "Submission job not found." } });
    const results = await db.collection("submission_results").find({ jobId: job._id }).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data: { job, results } });
  } catch (error) {
    return unavailable(res, error);
  }
});

router.post("/:id/retry", async (req, res) => {
  try {
    const db = await getDatabase();
    const job = await db.collection<SubmissionJobDocument>("submission_jobs").findOne({ _id: req.params.id });
    if (!job) return res.status(404).json({ success: false, error: { code: "JOB_NOT_FOUND", message: "Submission job not found." } });
    if (!["failed", "partial", "retrying"].includes(job.status)) {
      return res.status(409).json({ success: false, error: { code: "JOB_NOT_RETRYABLE", message: "This job has no failed or retryable engine submissions." } });
    }
    const reset = await resetFailedEngines(db, job);
    if (!reset) return res.status(409).json({ success: false, error: { code: "JOB_ALREADY_PROCESSING", message: "This job changed state before the retry could be started. Refresh the submission list and try again if it is still eligible." } });
    const processSummary = await processSubmissionQueue({ jobId: job._id, maxJobs: 1 });
    const updated = await db.collection<SubmissionJobDocument>("submission_jobs").findOne({ _id: job._id });
    await writeAutomationLog("MANUAL_RETRY", "Manually retried a submission job.", { sitemapId: job.sitemapId, urlId: job.urlId, jobId: job._id });
    return res.json({ success: true, data: { job: updated, processSummary } });
  } catch (error) {
    return unavailable(res, error);
  }
});

async function resetFailedEngines(db: Awaited<ReturnType<typeof getDatabase>>, job: SubmissionJobDocument): Promise<boolean> {
  const engineStates = { ...job.engineStates };
  for (const engine of job.engines) {
    const state = engineStates[engine];
    if (!state || !["failed", "retrying"].includes(state.status)) continue;
    engineStates[engine] = { ...state, status: "pending", nextRetryAt: null, lastError: null, completedAt: null };
  }
  const result = await db.collection<SubmissionJobDocument>("submission_jobs").updateOne(
    {
      _id: job._id,
      status: { $in: ["failed", "partial", "retrying"] },
      $or: [{ lockedAt: null }, { lockedAt: { $exists: false } }],
    },
    { $set: { engineStates, status: "pending", maxAttempts: job.maxAttempts + 1, nextRetryAt: null, completedAt: null, lastError: null } },
  );
  return result.modifiedCount === 1;
}

function escapeRegex(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function unavailable(res: import("express").Response, error: unknown) {
  console.error("Admin submission API error:", error instanceof Error ? error.message : "Unknown error");
  return res.status(503).json({ success: false, error: { code: "AUTOMATION_UNAVAILABLE", message: "Submission history is temporarily unavailable." } });
}

export default router;
