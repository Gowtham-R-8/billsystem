import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? 50)));

  const db = getDb();
  let rows;

  if (roomId) {
    const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
    if (!hasAccess) return apiError("Forbidden for this room.", 403);
    rows = db
      .prepare("SELECT * FROM audit_logs WHERE room_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(roomId, limit);
  } else {
    if (ctx.profile.role !== "admin") {
      return apiError("roomId is required for non-admin audit view.", 400);
    }
    rows = db
      .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit);
  }

  return apiOk({ logs: rows });
}
