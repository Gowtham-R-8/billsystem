import { apiOk, requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const db = getDb();
  let rooms;

  if (ctx.profile.role === "admin") {
    rooms = db
      .prepare("SELECT * FROM rooms WHERE is_active = 1 ORDER BY created_at ASC")
      .all();
  } else {
    rooms = db
      .prepare(`
        SELECT r.* FROM rooms r
        INNER JOIN room_members rm ON rm.room_id = r.id
        WHERE rm.user_id = ? AND rm.is_active = 1 AND r.is_active = 1
        ORDER BY r.created_at ASC
      `)
      .all(ctx.userId);
  }

  return apiOk({
    profile: ctx.profile,
    rooms: (rooms as Record<string, unknown>[]).map((r) => ({
      ...r,
      is_active: Boolean(r.is_active),
    })),
  });
}
