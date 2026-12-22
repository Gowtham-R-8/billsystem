import fs from "node:fs";
import path from "node:path";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ensureSyncedDb, getDb, toPublicProfile } from "@/lib/db";
import { resolveDataDir } from "@/lib/storage-dir";
import type { Profile } from "@/types/database";

export const SESSION_COOKIE = "bm_session";

let cachedSecret: string | null = null;

function getSessionSecret(): string {
  if (cachedSecret) return cachedSecret;
  if (process.env.AUTH_SECRET) {
    cachedSecret = process.env.AUTH_SECRET;
    return cachedSecret;
  }

  const dataDir = resolveDataDir();
  const secretFile = path.join(dataDir, ".session-secret");
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, "utf8").trim();
      if (existing) {
        cachedSecret = existing;
        return existing;
      }
    }
    const isServerless = Boolean(
      process.env.NETLIFY ||
        process.env.AWS_LAMBDA_FUNCTION_NAME ||
        process.env.LAMBDA_TASK_ROOT ||
        process.env.VERCEL
    );
    const generated = isServerless
      ? createHmac(
          "sha256",
          process.env.SITE_ID || process.env.URL || "bachelormate-netlify"
        )
          .update("bachelormate-session-v1")
          .digest("hex")
      : randomBytes(32).toString("hex");
    fs.writeFileSync(secretFile, generated, "utf8");
    cachedSecret = generated;
    return generated;
  } catch {
    cachedSecret = "bachelormate-fallback-session-secret";
    return cachedSecret;
  }
}

export function createSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
    })
  ).toString("base64url");
  const sig = createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed.uid || typeof parsed.exp !== "number" || parsed.exp < Date.now()) {
      return null;
    }
    return String(parsed.uid);
  } catch {
    return null;
  }
}

export interface AuthContext {
  userId: string;
  profile: Profile;
}

export function apiError(message: string, status = 400, details?: unknown) {
  return NextResponse.json({ error: message, details }, { status });
}

export function apiOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export async function getCurrentSessionUser(): Promise<AuthContext | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE)?.value;
    if (!token) return null;

    const userId = verifySessionToken(token);
    if (!userId) return null;

    await ensureSyncedDb();
    const db = getDb();
    const row = db
      .prepare("SELECT * FROM profiles WHERE id = ? AND is_active = 1")
      .get(userId) as (Profile & { password_hash?: string }) | undefined;

    if (!row) return null;

    return {
      userId: row.id,
      profile: toPublicProfile(row) as Profile,
    };
  } catch {
    return null;
  }
}

export async function requireAuth(): Promise<
  { ctx: AuthContext; errorResponse: null } | { ctx: null; errorResponse: NextResponse }
> {
  const ctx = await getCurrentSessionUser();
  if (!ctx) {
    return {
      ctx: null,
      errorResponse: apiError("Unauthorized. Please sign in with an active account.", 401),
    };
  }
  return { ctx, errorResponse: null };
}

export async function requireAdmin(): Promise<
  { ctx: AuthContext; errorResponse: null } | { ctx: null; errorResponse: NextResponse }
> {
  const res = await requireAuth();
  if (res.errorResponse) return res;

  if (res.ctx.profile.role !== "admin") {
    return {
      ctx: null,
      errorResponse: apiError("Forbidden. Admin privileges are required.", 403),
    };
  }
  return res;
}

export async function verifyRoomAccess(
  userId: string,
  role: "admin" | "user",
  roomId: string
): Promise<boolean> {
  if (role === "admin") return true;
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id FROM room_members WHERE room_id = ? AND user_id = ? AND is_active = 1"
    )
    .get(roomId, userId);
  return Boolean(row);
}
