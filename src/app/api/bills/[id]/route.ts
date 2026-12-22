import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { calculateExpenseSplits } from "@/lib/calculations";
import { recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import type { Bill, ExpenseCategory } from "@/types/database";

const BILL_TYPE_TO_CATEGORY: Record<string, ExpenseCategory> = {
  "Room rent": "Room rent",
  Electricity: "Electricity",
  Water: "Water",
  "Wi-Fi": "Wi-Fi",
  "Cooking gas": "Cooking gas",
  Other: "Other expenses",
};

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json();
    const db = getDb();

    const existing = db.prepare("SELECT * FROM bills WHERE id = ?").get(id) as
      | Bill
      | undefined;
    if (!existing) return apiError("Bill not found.", 404);

    const status = body.status ?? existing.status;
    const now = new Date().toISOString();
    const paidDate =
      status === "paid"
        ? body.paid_date ?? existing.paid_date ?? now.slice(0, 10)
        : null;
    const paidBy =
      body.paid_by !== undefined
        ? body.paid_by || null
        : existing.paid_by ?? (status === "paid" ? ctx.userId : null);

    let expenseId = existing.expense_id;

    if (status === "paid" && !expenseId && body.record_expense !== false) {
      const expensePayer = paidBy ?? ctx.userId;
      const category = BILL_TYPE_TO_CATEGORY[existing.bill_type] ?? "Other expenses";
      expenseId = randomUUID();
      const fundedFrom =
        body.funded_from === "maintenance" ? "maintenance" : "personal_split";

      db.prepare(`
        INSERT INTO expenses (id, room_id, title, amount, category, paid_by, expense_date, receipt_url, description, split_method, funded_from, approval_status, approved_by, approved_at, is_cancelled, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'equal', ?, 'approved', ?, ?, 0, ?, ?, ?)
      `).run(
        expenseId,
        existing.room_id,
        existing.title,
        existing.amount,
        category,
        expensePayer,
        paidDate,
        existing.receipt_url,
        existing.notes ?? `${existing.bill_type} bill`,
        fundedFrom,
        ctx.userId,
        now,
        ctx.userId,
        now,
        now
      );

      const members = db
        .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
        .all(existing.room_id) as { user_id: string }[];
      if (members.length > 0) {
        const splits = calculateExpenseSplits(
          Number(existing.amount),
          "equal",
          members.map((m) => ({ userId: m.user_id }))
        );
        const insertSplit = db.prepare(`
          INSERT INTO expense_splits (id, expense_id, user_id, share_amount, share_percentage, is_settled, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const s of splits) {
          const settled = fundedFrom === "maintenance" || s.user_id === ctx.userId ? 1 : 0;
          insertSplit.run(
            randomUUID(),
            expenseId,
            s.user_id,
            s.share_amount,
            s.share_percentage,
            settled,
            now
          );
        }
      }
      emitRealtimeEvent("expenses_updated", existing.room_id);
    }

    db.prepare(
      "UPDATE bills SET status = ?, paid_date = ?, paid_by = ?, expense_id = ?, updated_at = ? WHERE id = ?"
    ).run(status, paidDate, paidBy, expenseId, now, id);

    await recordAuditLog({
      roomId: existing.room_id,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "UPDATE",
      entityType: "bill",
      entityId: id,
      summary: `Updated bill "${existing.title}" status to ${status}`,
      oldValues: { status: existing.status },
      newValues: { status },
    });

    const bill = db.prepare("SELECT * FROM bills WHERE id = ?").get(id);
    await persistDb();
    return apiOk({ bill });
  } catch (err) {
    console.error("Update bill error:", err);
    return apiError("Failed to update bill.", 500);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  const db = getDb();
  const existing = db.prepare("SELECT * FROM bills WHERE id = ?").get(id) as
    | Bill
    | undefined;
  if (!existing) return apiError("Bill not found.", 404);

  db.prepare("DELETE FROM bills WHERE id = ?").run(id);
  if (existing.expense_id) {
    db.prepare("DELETE FROM expenses WHERE id = ? AND room_id = ?").run(
      existing.expense_id,
      existing.room_id
    );
  }

  await recordAuditLog({
    roomId: existing.room_id,
    actorId: ctx.userId,
    actorName: ctx.profile.full_name,
    action: "DELETE",
    entityType: "bill",
    entityId: id,
    summary: `Removed bill "${existing.title}" (₹${existing.amount})`,
  });

  emitRealtimeEvent("expenses_updated", existing.room_id);
  await persistDb();
  return apiOk({ deleted: true });
}
