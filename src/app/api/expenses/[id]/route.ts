import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { notifyUser, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import type { Expense } from "@/types/database";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json();
    const db = getDb();

    const existing = db
      .prepare("SELECT * FROM expenses WHERE id = ?")
      .get(id) as Expense | undefined;
    if (!existing) return apiError("Expense not found.", 404);

    const hasAccess = await verifyRoomAccess(
      ctx.userId,
      ctx.profile.role,
      existing.room_id
    );
    if (!hasAccess) return apiError("Forbidden.", 403);

    const action = String(body.action ?? "");
    const now = new Date().toISOString();

    if (action === "approve" || action === "reject") {
      if (ctx.profile.role !== "admin") {
        return apiError("Only Admin can approve or reject expenses.", 403);
      }

      const newStatus = action === "approve" ? "approved" : "rejected";
      db.prepare(`
        UPDATE expenses
        SET approval_status = ?, approved_by = ?, approved_at = ?, updated_at = ?
        WHERE id = ?
      `).run(newStatus, ctx.userId, now, now, id);

      await notifyUser({
        roomId: existing.room_id,
        userId: existing.created_by,
        type: "expense_approval",
        title: `Expense ${newStatus === "approved" ? "Approved" : "Rejected"}`,
        message: `Your expense "${existing.title}" (₹${existing.amount}) was ${newStatus}.`,
        link: "/dashboard/expenses",
      });

      await recordAuditLog({
        roomId: existing.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: action === "approve" ? "APPROVE" : "REJECT",
        entityType: "expense",
        entityId: id,
        summary: `${action === "approve" ? "Approved" : "Rejected"} expense "${existing.title}" (₹${existing.amount})`,
        oldValues: { approval_status: existing.approval_status },
        newValues: { approval_status: newStatus },
      });

      emitRealtimeEvent("expenses_updated", existing.room_id);
      const updated = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
      await persistDb();
      return apiOk({ expense: updated });
    }

    if (action === "cancel") {
      if (ctx.profile.role !== "admin" && existing.created_by !== ctx.userId) {
        return apiError("Only the creator or Admin can cancel this expense.", 403);
      }
      db.prepare("UPDATE expenses SET is_cancelled = 1, updated_at = ? WHERE id = ?").run(
        now,
        id
      );

      await recordAuditLog({
        roomId: existing.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "CANCEL",
        entityType: "expense",
        entityId: id,
        summary: `Cancelled expense "${existing.title}" (₹${existing.amount})`,
      });

      emitRealtimeEvent("expenses_updated", existing.room_id);
      const updated = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
      await persistDb();
      return apiOk({ expense: updated });
    }

    if (action === "settle_split") {
      if (ctx.profile.role !== "admin") {
        return apiError("Only Admin can mark splits as settled.", 403);
      }
      const splitId = String(body.split_id ?? "");
      const isSettled = Boolean(body.is_settled ?? true);
      db.prepare(
        "UPDATE expense_splits SET is_settled = ?, settled_at = ? WHERE id = ? AND expense_id = ?"
      ).run(isSettled ? 1 : 0, isSettled ? now : null, splitId, id);

      await recordAuditLog({
        roomId: existing.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "UPDATE",
        entityType: "expense_split",
        entityId: splitId,
        summary: `Marked split as ${isSettled ? "settled" : "unsettled"} for "${existing.title}"`,
      });

      await persistDb();
      return apiOk({ settled: isSettled });
    }

    return apiError("Unsupported expense action.", 400);
  } catch (err) {
    console.error("Update expense error:", err);
    return apiError("Failed to update expense.", 500);
  }
}
