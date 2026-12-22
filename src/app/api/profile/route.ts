import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth } from "@/lib/auth";
import { getDb, persistDb, toPublicProfile } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";

export async function PATCH(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const full_name = String(body.full_name ?? "").trim();
    const phone = body.phone ? String(body.phone).trim() : null;

    if (full_name.length < 2) {
      return apiError("Full name must be at least 2 characters.", 400);
    }

    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE profiles SET full_name = ?, phone = ?, updated_at = ? WHERE id = ?"
    ).run(full_name, phone, now, ctx.userId);

    const updated = db
      .prepare("SELECT * FROM profiles WHERE id = ?")
      .get(ctx.userId) as Record<string, unknown>;

    await recordAuditLog({
      actorId: ctx.userId,
      actorName: full_name,
      action: "UPDATE",
      entityType: "profile",
      entityId: ctx.userId,
      summary: `${full_name} updated profile details`,
    });

    await persistDb();
    return apiOk({ profile: toPublicProfile(updated) });
  } catch {
    return apiError("Failed to update profile.", 500);
  }
}
