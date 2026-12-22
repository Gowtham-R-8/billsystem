import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { notifyUser, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  const db = getDb();

  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (roomId) {
    const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
    if (!hasAccess) return apiError("Forbidden for this room.", 403);
    clauses.push("mp.room_id = ?");
    params.push(roomId);
  }

  if (ctx.profile.role !== "admin") {
    clauses.push("mp.user_id = ?");
    params.push(ctx.userId);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(`
      SELECT mp.*,
        u.full_name as u_name, u.user_id_code as u_code, u.email as u_email,
        p.period_label as p_label, p.start_date as p_start, p.end_date as p_end, p.due_date as p_due, p.amount_per_person as p_amount
      FROM maintenance_payments mp
      INNER JOIN profiles u ON u.id = mp.user_id
      INNER JOIN maintenance_periods p ON p.id = mp.period_id
      ${where}
      ORDER BY mp.payment_date DESC
    `)
    .all(...params) as Record<string, unknown>[];

  const payments = rows.map((r) => ({
    ...r,
    user: { id: r.user_id, full_name: r.u_name, user_id_code: r.u_code, email: r.u_email },
    period: {
      id: r.period_id,
      period_label: r.p_label,
      start_date: r.p_start,
      end_date: r.p_end,
      due_date: r.p_due,
      amount_per_person: r.p_amount,
    },
  }));

  return apiOk({ payments });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const roomId = String(body.room_id ?? "");
    const periodId = String(body.period_id ?? "");
    const targetUserId =
      ctx.profile.role === "admin" && body.user_id ? String(body.user_id) : ctx.userId;
    const amount = Number(body.amount);
    const paymentDate = String(body.payment_date ?? new Date().toISOString().slice(0, 10));
    const paymentMethod = String(body.payment_method ?? "UPI");
    const transactionRef = body.transaction_reference
      ? String(body.transaction_reference).trim()
      : null;
    const notes = body.notes ? String(body.notes).trim() : null;
    const confirmNow = ctx.profile.role === "admin" && body.confirm_now === true;

    if (!roomId || !periodId || !Number.isFinite(amount) || amount <= 0) {
      return apiError("Room, period, and a valid positive amount are required.", 400);
    }

    if (!["Cash", "UPI", "Bank Transfer"].includes(paymentMethod)) {
      return apiError("Invalid payment method.", 400);
    }

    const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
    if (!hasAccess) return apiError("Forbidden for this room.", 403);

    const db = getDb();

    const existingDup = db
      .prepare(
        "SELECT id, status FROM maintenance_payments WHERE period_id = ? AND user_id = ? AND status <> 'rejected'"
      )
      .get(periodId, targetUserId) as { id: string; status: string } | undefined;

    if (existingDup) {
      return apiError(
        `A ${existingDup.status} payment already exists for this member and period. Duplicate entries are blocked.`,
        409
      );
    }

    if (transactionRef) {
      const refDup = db
        .prepare(
          "SELECT id FROM maintenance_payments WHERE room_id = ? AND transaction_reference = ? AND status <> 'rejected'"
        )
        .get(roomId, transactionRef);
      if (refDup) {
        return apiError(`Transaction reference "${transactionRef}" was already used.`, 409);
      }
    }

    const paymentId = randomUUID();
    const now = new Date().toISOString();
    const status = confirmNow ? "confirmed" : "pending";

    db.prepare(`
      INSERT INTO maintenance_payments (id, room_id, period_id, user_id, amount, payment_date, payment_method, transaction_reference, status, confirmed_by, confirmed_at, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      paymentId,
      roomId,
      periodId,
      targetUserId,
      amount,
      paymentDate,
      paymentMethod,
      transactionRef,
      status,
      confirmNow ? ctx.userId : null,
      confirmNow ? now : null,
      notes,
      ctx.userId,
      now,
      now
    );

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: confirmNow ? "CONFIRM_PAYMENT" : "CREATE",
      entityType: "maintenance_payment",
      entityId: paymentId,
      summary: `${confirmNow ? "Recorded & confirmed" : "Submitted pending"} payment of ₹${amount} via ${paymentMethod}`,
      newValues: { user_id: targetUserId, amount, status, transaction_reference: transactionRef },
    });

    if (confirmNow && targetUserId !== ctx.userId) {
      await notifyUser({
        roomId,
        userId: targetUserId,
        type: "payment_confirmed",
        title: "Payment Confirmed",
        message: `Your maintenance payment of ₹${amount} has been confirmed by Admin.`,
        link: "/dashboard/payments",
      });
    } else if (!confirmNow) {
      const admins = db
        .prepare("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1")
        .all() as { id: string }[];
      for (const a of admins) {
        await notifyUser({
          roomId,
          userId: a.id,
          type: "payment_pending",
          title: "Payment Confirmation Needed",
          message: `${ctx.profile.full_name} submitted a ₹${amount} (${paymentMethod}) payment awaiting confirmation.`,
          link: "/admin/payments",
        });
      }
    }

    emitRealtimeEvent("payments_updated", roomId);
    const payment = db
      .prepare("SELECT * FROM maintenance_payments WHERE id = ?")
      .get(paymentId);

    await persistDb();
    return apiOk({ payment }, 201);
  } catch (err) {
    console.error("Create payment error:", err);
    return apiError("Failed to record payment.", 500);
  }
}
