import { Router } from "express";
import { z } from "zod";
import { getDatabase } from "../db/mongodb";
import { createSessionDocument, requireAdmin, type AdminRequest, type AdminSessionDocument, type AdminUserDocument } from "../auth/admin-auth";
import {
  clearSessionCookie,
  createSessionToken,
  hashPassword,
  hashSessionToken,
  readSessionCookie,
  setSessionCookie,
  verifyPassword,
} from "../auth/security";

const router = Router();
const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(256),
});
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;

router.post("/login", async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: { code: "INVALID_LOGIN", message: "Enter a valid email and password." } });
    }

    const db = await getDatabase();
    const ip = (req.ip || req.socket.remoteAddress || "unknown").slice(0, 120);
    const now = new Date();
    const rateLimit = await db.collection<{ _id: string; attempts: number; windowEndsAt: Date }>("admin_login_attempts").findOneAndUpdate(
      { _id: ip },
      [
        {
          $set: {
            attempts: {
              $cond: [
                { $gt: ["$windowEndsAt", now] },
                { $add: [{ $ifNull: ["$attempts", 0] }, 1] },
                1,
              ],
            },
            windowEndsAt: {
              $cond: [
                { $gt: ["$windowEndsAt", now] },
                "$windowEndsAt",
                new Date(now.getTime() + LOGIN_WINDOW_MS),
              ],
            },
          },
        },
      ],
      { upsert: true, returnDocument: "after" },
    );
    if ((rateLimit?.attempts || 0) > LOGIN_MAX_ATTEMPTS) {
      return res.status(429).json({ success: false, error: { code: "LOGIN_RATE_LIMITED", message: "Too many sign-in attempts. Please try again later." } });
    }

    const email = parsed.data.email.trim().toLowerCase();
    const admin = await db.collection<AdminUserDocument>("admin_users").findOne({ email, active: true });
    const validPassword = admin
      ? await verifyPassword(parsed.data.password, String(admin.passwordHash))
      : false;
    if (!admin || !validPassword) {
      return res.status(401).json({ success: false, error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } });
    }

    const token = createSessionToken();
    const session = createSessionDocument(String(admin._id), hashSessionToken(token));
    await db.collection<AdminSessionDocument>("admin_sessions").insertOne(session);
    await db.collection<AdminUserDocument>("admin_users").updateOne({ _id: admin._id }, { $set: { lastLoginAt: now, updatedAt: now } });
    await db.collection<{ _id: string; attempts: number; windowEndsAt: Date }>("admin_login_attempts").deleteOne({ _id: ip });

    res.setHeader("Set-Cookie", setSessionCookie(token));
    return res.json({ success: true, data: { admin: { email: String(admin.email), role: "admin" } } });
  } catch (error) {
    console.error("Admin login failed:", error instanceof Error ? error.message : "Unknown error");
    return res.status(503).json({ success: false, error: { code: "AUTH_UNAVAILABLE", message: "Admin sign-in is temporarily unavailable." } });
  }
});

router.post("/logout", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const token = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith("indexnow_admin_session="))?.slice("indexnow_admin_session=".length);
    if (token) {
      await (await getDatabase()).collection<AdminSessionDocument>("admin_sessions").updateOne(
        { tokenHash: hashSessionToken(decodeURIComponent(token)), adminId: req.admin?.id },
        { $set: { revokedAt: new Date() } },
      );
    }
  } catch (error) {
    console.warn("Admin logout session revocation failed.", error instanceof Error ? error.message : "Unknown error");
  }
  res.setHeader("Set-Cookie", clearSessionCookie());
  return res.json({ success: true, data: null });
});

router.get("/me", requireAdmin, (req: AdminRequest, res) => {
  return res.json({ success: true, data: { admin: req.admin } });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(14).max(256),
});

router.post("/change-password", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: { code: "INVALID_PASSWORD_CHANGE", message: "New password must be at least 14 characters." } });
    }

    const db = await getDatabase();
    const adminId = req.admin!.id;
    const admin = await db.collection<AdminUserDocument>("admin_users").findOne({ _id: adminId, active: true });
    const validCurrent = admin
      ? await verifyPassword(parsed.data.currentPassword, String(admin.passwordHash))
      : false;
    if (!admin || !validCurrent) {
      return res.status(401).json({ success: false, error: { code: "INVALID_CREDENTIALS", message: "Current password is incorrect." } });
    }

    const now = new Date();
    await db.collection<AdminUserDocument>("admin_users").updateOne(
      { _id: adminId },
      { $set: { passwordHash: await hashPassword(parsed.data.newPassword), updatedAt: now } },
    );
    const currentTokenHash = hashSessionToken(readSessionCookie(req.headers.cookie) || "");
    await db.collection<AdminSessionDocument>("admin_sessions").updateMany(
      { adminId, tokenHash: { $ne: currentTokenHash }, revokedAt: null },
      { $set: { revokedAt: now } },
    );

    return res.json({ success: true, data: null, message: "Password changed. Other sessions were signed out." });
  } catch (error) {
    console.error("Admin password change failed:", error instanceof Error ? error.message : "Unknown error");
    return res.status(503).json({ success: false, error: { code: "AUTH_UNAVAILABLE", message: "Password change is temporarily unavailable." } });
  }
});

export default router;
