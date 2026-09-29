import type { EngineId } from "../../shared/indexnow";

export type SitemapDocument = {
  _id: string;
  url: string;
  domain: string;
  active: boolean;
  checkIntervalMinutes: number;
  engines: EngineId[];
  detectLastmodChanges: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastCheckedAt: Date | null;
  lastSuccessfulCheckAt: Date | null;
  nextCheckAt: Date;
  lastError: string | null;
  totalUrls: number;
  newUrls: number;
  changedUrls: number;
  deletedAt: Date | null;
};

export type DiscoveredUrlDocument = {
  _id: string;
  sitemapId: string;
  url: string;
  normalizedUrl: string;
  lastmod: string | null;
  lastKnownLastmod?: string | null;
  changeStatus: "new" | "changed" | "unchanged";
  firstDiscoveredAt: Date;
  lastSeenAt: Date;
  lastChangeAt: Date | null;
  lastContentSubmissionHash: string | null;
  latestJobId: string | null;
  latestJobStatus?: string;
  latestEngineStates?: Record<string, EngineJobState>;
  lastSubmissionAt?: Date;
};

export type EngineJobState = {
  status: "pending" | "processing" | "success" | "accepted" | "failed" | "retrying" | "skipped";
  attempts: number;
  nextRetryAt: Date | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  completedAt: Date | null;
};

export type SubmissionJobDocument = {
  _id: string;
  sitemapId: string;
  urlId: string;
  url: string;
  eventKey: string;
  reason: "new" | "changed" | "manual";
  engines: EngineId[];
  engineStates: Record<EngineId, EngineJobState>;
  status: "pending" | "processing" | "success" | "partial" | "failed" | "retrying";
  attempts: number;
  maxAttempts: number;
  nextRetryAt: Date | null;
  lockedAt: Date | null;
  lockedBy: string | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  lastError: string | null;
};

export type SubmissionResultDocument = {
  _id: string;
  jobId: string;
  sitemapId: string;
  urlId: string;
  url: string;
  engine: EngineId;
  outcome: "success" | "accepted" | "failed" | "rate_limited" | "network_error" | "skipped";
  httpStatus: number;
  response: string | null;
  error: string | null;
  latency: number;
  attempt: number;
  createdAt: Date;
};

export type AutomationStatsDocument = {
  _id: string;
  updatedAt?: Date;
  engines?: Record<string, {
    total?: number;
    success?: number;
    accepted?: number;
    failed?: number;
    rateLimited?: number;
    skipped?: number;
    statuses?: Record<string, number>;
  }>;
};

export type AutomationLogDocument = {
  _id: string;
  event: string;
  message: string;
  sitemapId?: string;
  urlId?: string;
  jobId?: string;
  engine?: EngineId;
  details?: Record<string, unknown>;
  createdAt: Date;
};
