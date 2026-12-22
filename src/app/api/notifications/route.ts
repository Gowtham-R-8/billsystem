import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";

export async function GET() {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const db = getDb();
  const rows = db
    .prepare(
      "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40"
    )
    .all(ctx.userId) as Record<string, unknown>[];

  return apiOk({
    notifications: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })),
  });
}

export async function PATCH(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const db = getDb();

    if (body.mark_all) {
      db.prepare(
        "UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0"
      ).run(ctx.userId);
      await persistDb();
      return apiOk({ success: true });
    }

    if (body.id) {
      db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?").run(
        String(body.id),
        ctx.userId
      );
      await persistDb();
      return apiOk({ success: true });
    }

    return apiError("Specify notification id or mark_all.", 400);
  } catch {
    return apiError("Failed to update notifications.", 500);
  }
}
