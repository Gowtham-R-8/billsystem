import { NextRequest, NextResponse } from "next/server";
import { ensureSyncedDb, getDb, toPublicProfile } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { apiError, createSessionToken, SESSION_COOKIE } from "@/lib/auth";
import type { Profile } from "@/types/database";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const identifier = String(body.identifier ?? "").trim();
    const password = String(body.password ?? "");

    if (!identifier || !password) {
      return apiError("Email / User ID and password are required.", 400);
    }

    await ensureSyncedDb();
    const db = getDb();
    const user = db
      .prepare(
        "SELECT * FROM profiles WHERE lower(email) = lower(?) OR lower(user_id_code) = lower(?) LIMIT 1"
      )
      .get(identifier, identifier) as (Profile & { password_hash: string }) | undefined;

    if (!user) {
      return apiError("Invalid User ID / email or password.", 401);
    }

    if (!user.is_active) {
      return apiError("This account has been deactivated. Contact your Admin.", 403);
    }

    if (!verifyPassword(password, user.password_hash)) {
      return apiError("Invalid User ID / email or password.", 401);
    }

    const token = createSessionToken(user.id);
    const publicProfile = toPublicProfile(user);

    const res = NextResponse.json({
      profile: publicProfile,
      redirectTo: publicProfile.must_change_password
        ? "/change-password"
        : publicProfile.role === "admin"
        ? "/admin"
        : "/dashboard",
    });

    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return res;
  } catch (err) {
    console.error("Login error:", err);
    return apiError("Unable to complete login.", 500);
  }
}
