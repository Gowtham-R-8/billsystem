import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { notifyUser, recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const { errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  if (!roomId) return apiError("roomId is required.", 400);

  const db = getDb();
  const settlements = db
    .prepare(`
      SELECT ss.*,
        f.full_name as from_name, f.user_id_code as from_code,
        t.full_name as to_name, t.user_id_code as to_code
      FROM split_settlements ss
      INNER JOIN profiles f ON f.id = ss.from_user_id
      INNER JOIN profiles t ON t.id = ss.to_user_id
      WHERE ss.room_id = ?
      ORDER BY ss.settled_at DESC
    `)
    .all(roomId);

  return apiOk({ settlements });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const roomId = String(body.room_id ?? "");
    const splitSource = body.split_source === "shopping" ? "shopping" : "expenses";
    const fromUserId = String(body.from_user_id ?? "");
    const toUserId = String(body.to_user_id ?? "");
    const amount = Number(body.amount);

    if (!roomId || !fromUserId || !toUserId || !Number.isFinite(amount) || amount <= 0) {
      return apiError("Room, payer, receiver, and positive amount are required.", 400);
    }

    const db = getDb();
    const id = randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO split_settlements (id, room_id, split_source, from_user_id, to_user_id, amount, paid_by_admin_confirmed, settled_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, roomId, splitSource, fromUserId, toUserId, amount, now, ctx.userId);

    const fromProf = db
      .prepare("SELECT full_name FROM profiles WHERE id = ?")
      .get(fromUserId) as { full_name: string } | undefined;
    const toProf = db
      .prepare("SELECT full_name FROM profiles WHERE id = ?")
      .get(toUserId) as { full_name: string } | undefined;

    await notifyUser({
      roomId,
      userId: toUserId,
      type: "settlement_paid",
      title: "Split Payment Received",
      message: `${fromProf?.full_name ?? "Roommate"} paid ₹${amount} split share to you (confirmed by Admin).`,
      link: "/dashboard",
    });

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "SETTLE_SPLIT",
      entityType: "split_settlement",
      entityId: id,
      summary: `${fromProf?.full_name ?? fromUserId} paid split amount ₹${amount} to ${
        toProf?.full_name ?? toUserId
      }`,
      newValues: { split_source: splitSource, from_user_id: fromUserId, to_user_id: toUserId, amount },
    });

    const settlement = db
      .prepare("SELECT * FROM split_settlements WHERE id = ?")
      .get(id);

    await persistDb();
    return apiOk({ settlement }, 201);
  } catch (err) {
    console.error("Record settlement error:", err);
    return apiError("Failed to record split settlement.", 500);
  }
}

export async function DELETE(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return apiError("id is required.", 400);

  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM split_settlements WHERE id = ?")
    .get(id) as { room_id: string; amount: number } | undefined;
  if (!existing) return apiError("Settlement not found.", 404);

  db.prepare("DELETE FROM split_settlements WHERE id = ?").run(id);
  await recordAuditLog({
    roomId: existing.room_id,
    actorId: ctx.userId,
    actorName: ctx.profile.full_name,
    action: "UNDO_SETTLEMENT",
    entityType: "split_settlement",
    entityId: id,
    summary: `Reverted split settlement of ₹${existing.amount}`,
  });

  await persistDb();
  return apiOk({ deleted: true });
}
