import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { calculateExpenseSplits } from "@/lib/calculations";
import { notifyRoomMembers, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import type { ExpenseCategory } from "@/types/database";

const BILL_TYPE_TO_CATEGORY: Record<string, ExpenseCategory> = {
  "Room rent": "Room rent",
  Electricity: "Electricity",
  Water: "Water",
  "Wi-Fi": "Wi-Fi",
  "Cooking gas": "Cooking gas",
  Other: "Other expenses",
};

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  if (!roomId) return apiError("roomId is required.", 400);

  const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
  if (!hasAccess) return apiError("Forbidden for this room.", 403);

  const db = getDb();
  const bills = db
    .prepare(`
      SELECT b.*, COALESCE(b.paid_by, e.paid_by) AS paid_by, pb.full_name AS paid_by_name
      FROM bills b
      LEFT JOIN expenses e ON e.id = b.expense_id
      LEFT JOIN profiles pb ON pb.id = COALESCE(b.paid_by, e.paid_by)
      WHERE b.room_id = ?
      ORDER BY b.due_date DESC
    `)
    .all(roomId);
  return apiOk({ bills });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const roomId = String(body.room_id ?? "");
    const billType = String(body.bill_type ?? "Other");
    const title = String(body.title ?? "").trim();
    const amount = Number(body.amount);
    const billingMonth = String(
      body.billing_month ?? new Date().toISOString().slice(0, 7)
    );
    const dueDate = String(body.due_date ?? new Date().toISOString().slice(0, 10));
    const status =
      body.status === "paid"
        ? "paid"
        : body.status === "overdue"
        ? "overdue"
        : "unpaid";
    const paidDate =
      status === "paid"
        ? String(body.paid_date ?? new Date().toISOString().slice(0, 10))
        : null;
    const receiptUrl = body.receipt_url ? String(body.receipt_url) : null;
    const notes = body.notes ? String(body.notes).trim() : null;
    const fundedFrom =
      body.funded_from === "maintenance" ? "maintenance" : "personal_split";
    const createExpense = body.create_expense !== false;

    if (!roomId || !title || !Number.isFinite(amount) || amount <= 0) {
      return apiError("Room, bill title, and valid amount are required.", 400);
    }

    const db = getDb();
    const now = new Date().toISOString();
    let paidBy: string | null = null;
    if (body.paid_by && typeof body.paid_by === "string") {
      const member = db
        .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND user_id = ? AND is_active = 1")
        .get(roomId, body.paid_by) as { user_id: string } | undefined;
      paidBy = member ? member.user_id : null;
    } else if (status === "paid") {
      paidBy = ctx.userId;
    }
    let expenseId: string | null = null;

    if (createExpense && (status === "paid" || paidBy !== null)) {
      const expensePayer = paidBy ?? ctx.userId;
      const category = BILL_TYPE_TO_CATEGORY[billType] ?? "Other expenses";
      expenseId = randomUUID();
      db.prepare(`
        INSERT INTO expenses (id, room_id, title, amount, category, paid_by, expense_date, receipt_url, description, split_method, funded_from, approval_status, approved_by, approved_at, is_cancelled, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'equal', ?, 'approved', ?, ?, 0, ?, ?, ?)
      `).run(
        expenseId,
        roomId,
        title,
        amount,
        category,
        expensePayer,
        paidDate ?? dueDate,
        receiptUrl,
        notes ?? `${billType} bill (${billingMonth})`,
        fundedFrom,
        ctx.userId,
        now,
        ctx.userId,
        now,
        now
      );

      const members = db
        .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
        .all(roomId) as { user_id: string }[];

      if (members.length > 0) {
        const splits = calculateExpenseSplits(
          amount,
          "equal",
          members.map((m) => ({ userId: m.user_id }))
        );
        const insertSplit = db.prepare(`
          INSERT INTO expense_splits (id, expense_id, user_id, share_amount, share_percentage, is_settled, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const s of splits) {
          const settled = fundedFrom === "maintenance" || s.user_id === expensePayer ? 1 : 0;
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
      emitRealtimeEvent("expenses_updated", roomId);
    }

    const billId = randomUUID();
    db.prepare(`
      INSERT INTO bills (id, room_id, bill_type, title, amount, billing_month, due_date, paid_date, status, receipt_url, notes, paid_by, expense_id, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      billId,
      roomId,
      billType,
      title,
      amount,
      billingMonth,
      dueDate,
      paidDate,
      status,
      receiptUrl,
      notes,
      paidBy,
      expenseId,
      ctx.userId,
      now,
      now
    );

    const bill = db.prepare("SELECT * FROM bills WHERE id = ?").get(billId);

    await notifyRoomMembers({
      roomId,
      excludeUserId: ctx.userId,
      type: "bill_added",
      title: `New ${billType} Bill`,
      message: `${title} — ₹${amount} (${status}, due ${dueDate}).`,
      link: "/dashboard/expenses",
    });

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "CREATE",
      entityType: "bill",
      entityId: billId,
      summary: `Added ${billType} bill "${title}" (₹${amount}, ${status})`,
      newValues: { bill_type: billType, amount, status },
    });

    await persistDb();
    return apiOk({ bill }, 201);
  } catch (err) {
    console.error("Create bill error:", err);
    return apiError("Failed to create bill.", 500);
  }
}

export async function DELETE(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  const dateParam = req.nextUrl.searchParams.get("date");
  const date =
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null;
  if (!roomId) return apiError("roomId is required.", 400);

  const db = getDb();
  const existingBills = date
    ? (db
        .prepare(`
          SELECT id, expense_id FROM bills
          WHERE room_id = ?
            AND (due_date = ? OR paid_date = ? OR substr(created_at, 1, 10) = ?)
        `)
        .all(roomId, date, date, date) as { id: string; expense_id: string | null }[])
    : (db
        .prepare("SELECT id, expense_id FROM bills WHERE room_id = ?")
        .all(roomId) as { id: string; expense_id: string | null }[]);

  if (existingBills.length === 0) {
    return apiOk({ deletedCount: 0, date });
  }

  const billIds = existingBills.map((b) => b.id);
  const bPlaceholders = billIds.map(() => "?").join(",");
  const expenseIds = existingBills
    .map((b) => b.expense_id)
    .filter((eid): eid is string => Boolean(eid));

  const res = db
    .prepare(`DELETE FROM bills WHERE room_id = ? AND id IN (${bPlaceholders})`)
    .run(roomId, ...billIds);

  if (expenseIds.length > 0) {
    const placeholders = expenseIds.map(() => "?").join(",");
    db.prepare(
      `DELETE FROM expenses WHERE room_id = ? AND id IN (${placeholders})`
    ).run(roomId, ...expenseIds);
  }

  if (date) {
    db.prepare(
      "DELETE FROM bill_split_sessions WHERE room_id = ? AND bill_date = ? AND purchase_ids = '[]'"
    ).run(roomId, date);
  } else {
    db.prepare(
      "DELETE FROM bill_split_sessions WHERE room_id = ? AND purchase_ids = '[]'"
    ).run(roomId);
    db.prepare(
      "UPDATE bill_split_sessions SET bill_ids = '[]' WHERE room_id = ?"
    ).run(roomId);
    db.prepare(
      "DELETE FROM split_settlements WHERE room_id = ? AND split_source = 'expenses'"
    ).run(roomId);
  }

  await recordAuditLog({
    roomId,
    actorId: ctx.userId,
    actorName: ctx.profile.full_name,
    action: date ? "DELETE_DATE_BILLS" : "DELETE_ALL_BILLS",
    entityType: "bill",
    summary: date
      ? `Removed ${Number(res.changes ?? 0)} bill(s) for ${date}`
      : `Removed all ${Number(res.changes ?? 0)} bill(s) for room`,
  });

  emitRealtimeEvent("expenses_updated", roomId);
  await persistDb();
  return apiOk({ deletedCount: Number(res.changes ?? 0), date });
}
