import { MongoClient, type Db } from "mongodb";

let clientPromise: Promise<MongoClient> | undefined;
let indexesPromise: Promise<void> | undefined;

function getClientPromise(): Promise<MongoClient> {
  if (!process.env.MONGODB_URI?.trim()) {
    throw new Error("MongoDB is not configured. Set MONGODB_URI on the server.");
  }

  if (!clientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI.trim(), {
      maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE || 10),
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    clientPromise = client.connect().catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  }

  return clientPromise;
}

export async function getDatabase(): Promise<Db> {
  const client = await getClientPromise();
  const databaseName = process.env.MONGODB_DB_NAME?.trim() || "index_now_automation";
  const db = client.db(databaseName);

  if (!indexesPromise) {
    indexesPromise = ensureIndexes(db).catch((error) => {
      indexesPromise = undefined;
      throw error;
    });
  }

  await indexesPromise;
  return db;
}

async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection("admin_users").createIndex({ email: 1 }, { unique: true }),
    db.collection("admin_sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection("admin_login_attempts").createIndex({ windowEndsAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection("sitemaps").createIndex({ url: 1 }, { unique: true }),
    db.collection("sitemaps").createIndex({ active: 1, nextCheckAt: 1 }),
    db.collection("discovered_urls").createIndex(
      { sitemapId: 1, normalizedUrl: 1 },
      { unique: true },
    ),
    db.collection("discovered_urls").createIndex({ sitemapId: 1, lastSeenAt: -1 }),
    db.collection("discovered_urls").createIndex({ firstDiscoveredAt: -1 }),
    db.collection("submission_jobs").createIndex(
      { urlId: 1, eventKey: 1 },
      { unique: true },
    ),
    db.collection("submission_jobs").createIndex({ status: 1, nextRetryAt: 1, createdAt: 1 }),
    db.collection("submission_jobs").createIndex({ status: 1, createdAt: -1 }),
    db.collection("submission_jobs").createIndex({ lockedAt: 1 }),
    db.collection("submission_results").createIndex({ urlId: 1, engine: 1, createdAt: -1 }),
    db.collection("submission_results").createIndex({ createdAt: -1 }),
    db.collection("automation_logs").createIndex({ createdAt: -1 }),
    db.collection("automation_logs").createIndex({ sitemapId: 1, createdAt: -1 }),
    db.collection("automation_logs").createIndex({ jobId: 1, createdAt: -1 }),
  ]);
}

export async function closeDatabaseConnection(): Promise<void> {
  if (!clientPromise) return;
  const client = await clientPromise;
  await client.close();
  clientPromise = undefined;
  indexesPromise = undefined;
}
