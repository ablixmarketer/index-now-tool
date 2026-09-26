import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { getDatabase } from "../db/mongodb";
import {
  hashSessionToken,
  readSessionCookie,
  sessionExpiresAt,
} from "./security";

export type AdminUserDocument = {
  _id: string;
  email: string;
  passwordHash: string;
  role: "admin";
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
};

export type AdminSessionDocument = {
  _id: string;
  adminId: string;
  tokenHash: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

export type AdminRequest = Request & {
  admin?: { id: string; email: string; role: "admin" };
};

export async function requireAdmin(req: AdminRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ success: false, error: { code: "ORIGIN_REJECTED", message: "Request origin is not allowed." } });
      return;
    }

    const token = readSessionCookie(req.headers.cookie);
    if (!token) {
      res.status(401).json({ success: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue." } });
      return;
    }

    const db = await getDatabase();
    const session = await db.collection<AdminSessionDocument>("admin_sessions").findOne({
      tokenHash: hashSessionToken(token),
      expiresAt: { $gt: new Date() },
      revokedAt: null,
    });
    if (!session) {
      res.status(401).json({ success: false, error: { code: "SESSION_EXPIRED", message: "Your session has expired. Sign in again." } });
      return;
    }

    const admin = await db.collection<AdminUserDocument>("admin_users").findOne({ _id: session.adminId, active: true });
    if (!admin) {
      res.status(401).json({ success: false, error: { code: "ADMIN_INACTIVE", message: "This administrator account is not active." } });
      return;
    }

    await db.collection<AdminSessionDocument>("admin_sessions").updateOne(
      { _id: session._id },
      { $set: { lastSeenAt: new Date(), expiresAt: sessionExpiresAt() } },
    );
    req.admin = { id: String(admin._id), email: String(admin.email), role: "admin" };
    next();
  } catch (error) {
    next(error);
  }
}

function isSameOriginRequest(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function createSessionDocument(adminId: string, tokenHash: string): AdminSessionDocument {
  return {
    _id: randomUUID(),
    adminId,
    tokenHash,
    createdAt: new Date(),
    lastSeenAt: new Date(),
    expiresAt: sessionExpiresAt(),
    revokedAt: null,
  };
}
