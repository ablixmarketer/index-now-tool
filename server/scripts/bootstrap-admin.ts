import "dotenv/config";
import { randomUUID } from "node:crypto";
import { getDatabase, closeDatabaseConnection } from "../db/mongodb";
import { hashPassword } from "../auth/security";
import type { AdminUserDocument } from "../auth/admin-auth";

async function bootstrapAdmin(): Promise<void> {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!email || !password) {
    throw new Error("Set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD only for the one-time bootstrap command.");
  }
  if (password.length < 14) throw new Error("ADMIN_BOOTSTRAP_PASSWORD must be at least 14 characters.");

  const db = await getDatabase();
  const users = db.collection<AdminUserDocument>("admin_users");
  const existing = await users.findOne({ email });
  if (existing) {
    console.log("An administrator with that email already exists; no changes were made.");
    return;
  }

  const now = new Date();
  await users.insertOne({
    _id: randomUUID(),
    email,
    passwordHash: await hashPassword(password),
    role: "admin",
    active: true,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
  });
  console.log("Admin account created. Remove ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD from the runtime environment.");
}

bootstrapAdmin()
  .catch((error) => {
    console.error("Admin bootstrap failed:", error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabaseConnection().catch(() => undefined);
  });
