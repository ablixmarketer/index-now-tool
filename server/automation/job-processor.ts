import { createHash, randomUUID } from "node:crypto";
import pLimit from "p-limit";
import type { Filter } from "mongodb";
import type { EngineId, PingResult } from "../../shared/indexnow";
import type { BingSubmissionResult } from "../../shared/bing-submission";
import { getDatabase } from "../db/mongodb";
import { submitIndexNowAutomationUrl, verifyIndexNowAutomationKey } from "../routes/indexnow";
import { submitUrlsToBingAPI, submitContentToBingAPI } from "../services/bing-submission/bing-api-client";
import { convertToBingPayload, extractPageContent, fetchUrlContent } from "../services/bing-submission/content-fetcher";
import { getConfiguredAutomationDomain } from "./url-safety";
import { writeAutomationLog } from "./logging";
import type { AutomationStatsDocument, DiscoveredUrlDocument, EngineJobState, SubmissionJobDocument, SubmissionResultDocument } from "./types";

const JOB_CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.AUTOMATION_JOB_CONCURRENCY || 2)));
const queueLimit = pLimit(JOB_CONCURRENCY);
const JOB_LOCK_TIMEOUT_MS = Math.max(60_000, Number(process.env.AUTOMATION_JOB_LOCK_TIMEOUT_MS || 15 * 60_000));
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000];

type ProviderOutcome = {
  status: number;
  latency: number;
  response?: string;
  error?: string;
  attempts?: number;
  contentHash?: string;
  skipped?: boolean;
};

export type QueueProcessSummary = { processed: number; succeeded: number; partial: number; failed: number; retrying: number };

export async function processSubmissionQueue(options: { maxJobs?: number; jobId?: string; jobIds?: string[] } = {}): Promise<QueueProcessSummary> {
  const summary: QueueProcessSummary = { processed: 0, succeeded: 0, partial: 0, failed: 0, retrying: 0 };
  const maxJobs = Math.max(1, Math.min(100, options.maxJobs || 20));
  const lockOwner = `${process.pid}:${randomUUID()}`;

  await recoverStuckJobs();
  const db = await getDatabase();
  const jobs = db.collection<SubmissionJobDocument>("submission_jobs");
  const outcomes: Array<Promise<"succeeded" | "partial" | "failed" | "retrying">> = [];
  for (let i = 0; i < maxJobs; i += 1) {
    const now = new Date();
    const eligible: Filter<SubmissionJobDocument> = options.jobId
      ? { _id: options.jobId, status: "pending" }
      : options.jobIds
        ? { _id: { $in: options.jobIds }, status: "pending" }
        : {
          $or: [
            { status: "pending" },
            { status: "retrying", nextRetryAt: { $lte: now } },
            { status: "retrying", nextRetryAt: null },
          ],
        };
    const claimFilter: Filter<SubmissionJobDocument> = {
      $and: [
        eligible,
        {
          $or: [
            { lockedAt: null },
            { lockedAt: { $lt: new Date(now.getTime() - JOB_LOCK_TIMEOUT_MS) } },
          ],
        },
      ],
    };
    const claimed = await jobs.findOneAndUpdate(
      claimFilter,
      {
        $set: { status: "processing", lockedAt: now, lockedBy: lockOwner, startedAt: now, lastError: null },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!claimed) break;

    outcomes.push(queueLimit(() => processClaimedJobWithLease(claimed as SubmissionJobDocument, lockOwner)));
    if (options.jobIds) options.jobIds = options.jobIds.filter((id) => id !== claimed._id);
    if (outcomes.length >= JOB_CONCURRENCY || options.jobId) await recordOutcomes();
    if (options.jobId) break;
  }

  await recordOutcomes();
  return summary;

  async function recordOutcomes(): Promise<void> {
    const processedOutcomes = await Promise.all(outcomes.splice(0));
    for (const outcome of processedOutcomes) {
      summary.processed += 1;
      summary[outcome] += 1;
    }
  }
}

async function processClaimedJobWithLease(job: SubmissionJobDocument, lockOwner: string): Promise<"succeeded" | "partial" | "failed" | "retrying"> {
  const renewEveryMs = Math.max(10_000, Math.floor(JOB_LOCK_TIMEOUT_MS / 3));
  let renewalInProgress = false;
  const timer = setInterval(async () => {
    if (renewalInProgress) return;
    renewalInProgress = true;
    try {
      const result = await (await getDatabase()).collection<SubmissionJobDocument>("submission_jobs").updateOne(
        { _id: job._id, status: "processing", lockedBy: lockOwner },
        { $set: { lockedAt: new Date() } },
      );
      if (result.modifiedCount !== 1) console.warn(`Automation lease renewal lost for job ${job._id}.`);
    } catch (error) {
      console.warn("Unable to renew automation job lease:", error instanceof Error ? error.message : "Unknown database error");
    } finally {
      renewalInProgress = false;
    }
  }, renewEveryMs);
  timer.unref();
  try {
    return await processClaimedJob(job, lockOwner);
  } finally {
    clearInterval(timer);
  }
}

async function processClaimedJob(job: SubmissionJobDocument, lockOwner: string): Promise<"succeeded" | "partial" | "failed" | "retrying"> {
  const db = await getDatabase();
  const jobs = db.collection<SubmissionJobDocument>("submission_jobs");
  const urls = db.collection<DiscoveredUrlDocument>("discovered_urls");
  const currentJob = await jobs.findOne({ _id: job._id, lockedBy: lockOwner });
  if (!currentJob) return "failed";
  await writeAutomationLog("JOB_STARTED", `Processing job attempt ${currentJob.attempts}.`, {
    sitemapId: job.sitemapId,
    urlId: job.urlId,
    jobId: job._id,
  });

  const currentUrl = await urls.findOne({ _id: job.urlId });
  const config = {
    indexNowKey: process.env.INDEXNOW_KEY?.trim() || "",
    indexNowKeyLocation: process.env.INDEXNOW_KEY_LOCATION?.trim() || "",
    bingApiKey: process.env.BING_SUBMISSION_API_KEY?.trim() || "",
  };
  const states = { ...currentJob.engineStates } as SubmissionJobDocument["engineStates"];
  const resultCollection = db.collection<SubmissionResultDocument>("submission_results");
  const attemptOutcomes: Array<{ engine: EngineId; outcome: string; status: number }> = [];

  for (const engine of currentJob.engines) {
    const state = states[engine];
    if (!state) continue;
    if (state.status === "retrying" && state.nextRetryAt && state.nextRetryAt.getTime() > Date.now()) continue;
    const lease = await jobs.updateOne(
      { _id: job._id, status: "processing", lockedBy: lockOwner },
      { $set: { lockedAt: new Date() } },
    );
    if (lease.modifiedCount !== 1) return "failed";
    if (state.status === "retrying" && state.attempts >= currentJob.maxAttempts) {
      states[engine] = { ...state, status: "failed", nextRetryAt: null, completedAt: new Date(), lastError: state.lastError || "Automatic retry limit reached." };
      await jobs.updateOne({ _id: job._id, lockedBy: lockOwner }, { $set: { [`engineStates.${engine}`]: states[engine] } });
      continue;
    }
    if (!shouldRunEngine(state, currentJob.maxAttempts)) continue;
    const attempt = state.attempts + 1;
    const startedAt = Date.now();
    states[engine] = { ...state, status: "processing", attempts: attempt, nextRetryAt: null, lastError: null };
    await jobs.updateOne({ _id: job._id, lockedBy: lockOwner }, { $set: { [`engineStates.${engine}`]: states[engine] } });
    await writeAutomationLog("ENGINE_SUBMISSION_STARTED", `Submitting ${engine} attempt ${attempt}.`, {
      sitemapId: job.sitemapId,
      urlId: job.urlId,
      jobId: job._id,
      engine,
    });

    let provider: ProviderOutcome;
    try {
      provider = await submitToEngine(job.url, engine, config, currentUrl || null);
    } catch (error) {
      provider = {
        status: permanentConfigurationStatus(error) ?? 0,
        latency: Date.now() - startedAt,
        error: error instanceof Error ? error.message : "Unknown submission error",
      };
    }

    const outcome = classifyOutcome(provider);
    const retryable = isRetryable(provider) && attempt < currentJob.maxAttempts;
    const retryAt = retryable
      ? new Date(Date.now() + RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)])
      : null;
    states[engine] = {
      status: retryAt ? "retrying" : outcome === "success" ? "success" : outcome === "accepted" ? "accepted" : outcome === "skipped" ? "skipped" : "failed",
      attempts: attempt,
      nextRetryAt: retryAt,
      lastHttpStatus: provider.status,
      lastError: provider.error || null,
      completedAt: retryAt ? null : new Date(),
    };
    attemptOutcomes.push({ engine, outcome: retryAt ? "retrying" : outcome, status: provider.status });

    await resultCollection.insertOne({
      _id: randomUUID(),
      jobId: job._id,
      sitemapId: job.sitemapId,
      urlId: job.urlId,
      url: job.url,
      engine,
      outcome,
      httpStatus: provider.status,
      response: provider.response?.slice(0, 4096) || null,
      error: provider.error || null,
      latency: provider.latency,
      attempt,
      createdAt: new Date(),
    });
    await updateEngineCounters(engine, outcome, provider.status);

    if (engine === "bing-content" && provider.contentHash && (provider.status === 200 || provider.status === 202 || provider.status === 204)) {
      await urls.updateOne({ _id: job.urlId }, { $set: { lastContentSubmissionHash: provider.contentHash } });
    }
    const stateUpdate = await jobs.updateOne(
      { _id: job._id, status: "processing", lockedBy: lockOwner },
      { $set: { [`engineStates.${engine}`]: states[engine] } },
    );
    if (stateUpdate.modifiedCount !== 1) return "failed";
    const eventName = retryAt
      ? "JOB_RETRY_SCHEDULED"
      : ["success", "accepted", "skipped"].includes(states[engine].status)
        ? "ENGINE_SUBMISSION_SUCCESS"
        : "ENGINE_SUBMISSION_FAILED";
    await writeAutomationLog(eventName, `${engine} returned HTTP ${provider.status}${retryAt ? `; retry scheduled for ${retryAt.toISOString()}` : ""}.`, {
      sitemapId: job.sitemapId,
      urlId: job.urlId,
      jobId: job._id,
      engine,
      details: { httpStatus: provider.status, latency: provider.latency, attempt },
    });
  }

  const allStates = Object.values(states);
  const hasRetry = allStates.some((state) => state.status === "retrying");
  const successStates = allStates.filter((state) => ["success", "accepted", "skipped"].includes(state.status));
  const finalStatus: SubmissionJobDocument["status"] = hasRetry
    ? "retrying"
    : successStates.length === allStates.length
      ? "success"
      : successStates.length > 0
        ? "partial"
        : "failed";
  const nextRetryAt = allStates
    .filter((state) => state.status === "retrying" && state.nextRetryAt)
    .map((state) => state.nextRetryAt as Date)
    .sort((a, b) => a.getTime() - b.getTime())[0] || null;
  const lastError = allStates.filter((state) => state.lastError).map((state) => state.lastError).join("; ") || null;
  const completedAt = hasRetry ? null : new Date();
  const completion = await jobs.updateOne(
    { _id: job._id, status: "processing", lockedBy: lockOwner },
    {
      $set: {
        engineStates: states,
        status: finalStatus,
        nextRetryAt,
        completedAt,
        lastError,
        lockedAt: null,
        lockedBy: null,
      },
    },
  );
  if (completion.modifiedCount !== 1) return "failed";
  await urls.updateOne(
    { _id: job.urlId },
    { $set: { latestJobId: job._id, latestJobStatus: finalStatus, latestEngineStates: states, lastSubmissionAt: completedAt || new Date() } },
  );
  await writeAutomationLog("JOB_COMPLETED", `Job finished with status ${finalStatus}.`, {
    sitemapId: job.sitemapId,
    urlId: job.urlId,
    jobId: job._id,
    details: { attempts: job.attempts, engineResults: attemptOutcomes },
  });
  return hasRetry ? "retrying" : finalStatus === "success" ? "succeeded" : finalStatus;
}

function shouldRunEngine(state: EngineJobState, maxAttempts: number): boolean {
  if (state.status === "success" || state.status === "accepted" || state.status === "skipped" || state.status === "failed") return false;
  if (state.attempts >= maxAttempts) return false;
  return true;
}

function permanentConfigurationStatus(error: unknown): number | null {
  const message = error instanceof Error ? error.message : String(error);
  if (/credentials are not configured/i.test(message)) return 401;
  if (/key file content does not match/i.test(message)) return 403;
  const keyFileFailure = message.match(/key file returned HTTP (4\d\d)/i);
  if (keyFileFailure) return Number(keyFileFailure[1]);
  if (/outside the approved domain|private or local|private or reserved|private IP address|embedded credentials|standard HTTP and HTTPS ports|only HTTP and HTTPS|must define the approved automation domain|not a valid URL|URL is invalid/i.test(message)) return 400;
  return null;
}

async function submitToEngine(
  url: string,
  engine: EngineId,
  config: { indexNowKey: string; indexNowKeyLocation: string; bingApiKey: string },
  urlRecord: DiscoveredUrlDocument | null,
): Promise<ProviderOutcome> {
  const startedAt = Date.now();
  if (engine === "indexnow" || engine === "bing") {
    if (!config.indexNowKey || !config.indexNowKeyLocation) throw new Error("IndexNow credentials are not configured.");
    await verifyIndexNowAutomationKey(config, 15_000);
    const result: PingResult = await submitIndexNowAutomationUrl(url, engine, config);
    return { status: result.status, latency: result.latency, response: result.response, error: result.error, attempts: result.attempts };
  }

  if (!config.bingApiKey) throw new Error("Bing API credentials are not configured.");
  if (engine === "bing-url") {
    const results: BingSubmissionResult[] = await submitUrlsToBingAPI({ siteUrl: new URL(url).origin, urlList: [url] }, config.bingApiKey, 1, 30_000);
    const result = results[0];
    if (!result) throw new Error("Bing URL API returned no result.");
    return { status: result.status, latency: result.latency, response: result.response, error: result.error, attempts: result.attempts };
  }

  const allowedDomain = getConfiguredAutomationDomain();
  const fetched = await fetchUrlContent(url, 15_000, { allowedDomain, enforceRedirectDomain: true });
  const extracted = extractPageContent(fetched);
  const contentHash = createHash("sha256").update(extracted.mainContent).digest("hex");
  if (urlRecord?.lastContentSubmissionHash && urlRecord.lastContentSubmissionHash === contentHash) {
    return { status: 304, latency: 0, response: "Content hash unchanged; Bing Content submission skipped.", contentHash, skipped: true };
  }
  const result: BingSubmissionResult = await submitContentToBingAPI(convertToBingPayload(extracted), config.bingApiKey, 1, 30_000);
  return { status: result.status, latency: result.latency || Date.now() - startedAt, response: result.response, error: result.error, attempts: result.attempts, contentHash };
}

function classifyOutcome(provider: ProviderOutcome): "success" | "accepted" | "failed" | "rate_limited" | "network_error" | "skipped" {
  return classifyProviderStatus(provider.status, Boolean(provider.skipped));
}

export function classifyProviderStatus(status: number, skipped = false): "success" | "accepted" | "failed" | "rate_limited" | "network_error" | "skipped" {
  if (skipped || status === 304) return "skipped";
  if (status === 202) return "accepted";
  if ([200, 204].includes(status)) return "success";
  if (status === 429) return "rate_limited";
  if (status === 0) return "network_error";
  return "failed";
}

function isRetryable(provider: ProviderOutcome): boolean {
  return isRetryableProviderStatus(provider.status);
}

export function isRetryableProviderStatus(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

async function updateEngineCounters(engine: EngineId, outcome: string, httpStatus: number): Promise<void> {
  const counterPath = `engines.${engine}`;
  const increments: Record<string, number> = {
    [`${counterPath}.total`]: 1,
    [`${counterPath}.statuses.${httpStatus || 0}`]: 1,
  };
  if (outcome === "success") increments[`${counterPath}.success`] = 1;
  else if (outcome === "accepted") increments[`${counterPath}.accepted`] = 1;
  else if (outcome === "failed" || outcome === "network_error") increments[`${counterPath}.failed`] = 1;
  else if (outcome === "rate_limited") increments[`${counterPath}.rateLimited`] = 1;
  else if (outcome === "skipped") increments[`${counterPath}.skipped`] = 1;
  try {
    await (await getDatabase()).collection<AutomationStatsDocument>("automation_stats").updateOne(
      { _id: "provider_attempts" },
      { $inc: increments, $set: { updatedAt: new Date() } },
      { upsert: true },
    );
  } catch (error) {
    console.warn("Unable to update automation statistics:", error instanceof Error ? error.message : "Unknown database error");
  }
}

export async function recoverStuckJobs(): Promise<number> {
  const db = await getDatabase();
  const olderThan = new Date(Date.now() - JOB_LOCK_TIMEOUT_MS);
  const stale = await db.collection<SubmissionJobDocument>("submission_jobs").find({
    status: "processing",
    lockedAt: { $lt: olderThan },
  }).toArray();
  if (stale.length === 0) return 0;

  for (const job of stale) {
    const states = { ...job.engineStates };
    for (const engine of job.engines) {
      const state = states[engine];
      if (state?.status === "processing") {
        const exhausted = state.attempts >= job.maxAttempts;
        states[engine] = {
          ...state,
          status: exhausted ? "failed" : "retrying",
          nextRetryAt: exhausted ? null : new Date(),
          completedAt: exhausted ? new Date() : null,
          lastError: "Recovered after a worker lock expired.",
        };
      }
    }
    const recovered = await db.collection<SubmissionJobDocument>("submission_jobs").updateOne(
      { _id: job._id, status: "processing", lockedAt: { $lt: olderThan } },
      { $set: { status: "retrying", engineStates: states, nextRetryAt: new Date(), lockedAt: null, lockedBy: null, lastError: "Recovered after a worker lock expired." } },
    );
    if (recovered.modifiedCount !== 1) continue;
    await db.collection<DiscoveredUrlDocument>("discovered_urls").updateOne(
      { _id: job.urlId },
      { $set: { latestJobId: job._id, latestJobStatus: "retrying", latestEngineStates: states, lastSubmissionAt: new Date() } },
    );
    await writeAutomationLog("JOB_RECOVERED", "Recovered a job after its processing lock expired.", {
      sitemapId: job.sitemapId,
      urlId: job.urlId,
      jobId: job._id,
    });
  }
  return stale.length;
}
