import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { notifyUser, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import type { MaintenancePayment } from "@/types/database";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json();
    const status =
      body.status === "confirmed"
        ? "confirmed"
        : body.status === "rejected"
        ? "rejected"
        : null;

    if (!status) return apiError("Status must be 'confirmed' or 'rejected'.", 400);

    const db = getDb();
    const existing = db
      .prepare("SELECT * FROM maintenance_payments WHERE id = ?")
      .get(id) as MaintenancePayment | undefined;

    if (!existing) return apiError("Payment record not found.", 404);

    const now = new Date().toISOString();
    const notes = body.notes !== undefined ? String(body.notes) : existing.notes;

    db.prepare(`
      UPDATE maintenance_payments
      SET status = ?, confirmed_by = ?, confirmed_at = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(status, ctx.userId, now, notes, now, id);

    const updated = db
      .prepare("SELECT * FROM maintenance_payments WHERE id = ?")
      .get(id);

    await recordAuditLog({
      roomId: existing.room_id,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: status === "confirmed" ? "CONFIRM_PAYMENT" : "REJECT_PAYMENT",
      entityType: "maintenance_payment",
      entityId: id,
      summary: `${status === "confirmed" ? "Confirmed" : "Rejected"} maintenance payment of ₹${existing.amount}`,
      oldValues: { status: existing.status },
      newValues: { status },
    });

    await notifyUser({
      roomId: existing.room_id,
      userId: existing.user_id,
      type: status === "confirmed" ? "payment_confirmed" : "payment_rejected",
      title: status === "confirmed" ? "Payment Confirmed" : "Payment Rejected",
      message:
        status === "confirmed"
          ? `Your ₹${existing.amount} maintenance payment was confirmed.`
          : `Your ₹${existing.amount} payment was rejected. Please contact Admin.`,
      link: "/dashboard/payments",
    });

    emitRealtimeEvent("payments_updated", existing.room_id);
    await persistDb();
    return apiOk({ payment: updated });
  } catch (err) {
    console.error("Update payment error:", err);
    return apiError("Failed to update payment status.", 500);
  }
}
