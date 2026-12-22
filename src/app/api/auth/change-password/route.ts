import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { recordAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const newPassword = String(body.newPassword ?? "");
    const confirmPassword = String(body.confirmPassword ?? "");

    if (newPassword.length < 8) {
      return apiError("New password must be at least 8 characters long.", 400);
    }
    if (newPassword !== confirmPassword) {
      return apiError("Passwords do not match.", 400);
    }

    const db = getDb();
    db.prepare(
      "UPDATE profiles SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?"
    ).run(hashPassword(newPassword), new Date().toISOString(), ctx.userId);

    await recordAuditLog({
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "PASSWORD_CHANGE",
      entityType: "profile",
      entityId: ctx.userId,
      summary: `${ctx.profile.full_name} updated their account password`,
    });

    await persistDb();
    return apiOk({
      success: true,
      redirectTo: ctx.profile.role === "admin" ? "/admin" : "/dashboard",
    });
  } catch (err) {
    console.error("Password change error:", err);
    return apiError("Failed to update password.", 500);
  }
}
