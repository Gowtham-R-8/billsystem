import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { calculateExpenseSplits } from "@/lib/calculations";
import { notifyRoomMembers, notifyUser, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import { EXPENSE_CATEGORIES, type SplitMethod } from "@/types/database";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  if (!roomId) return apiError("roomId is required.", 400);

  const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
  if (!hasAccess) return apiError("Forbidden for this room.", 403);

  const category = req.nextUrl.searchParams.get("category");
  const status = req.nextUrl.searchParams.get("status");
  const paidBy = req.nextUrl.searchParams.get("paidBy");

  const db = getDb();
  const clauses = ["e.room_id = ?"];
  const params: string[] = [roomId];
  if (category && category !== "ALL") {
    clauses.push("e.category = ?");
    params.push(category);
  }
  if (status && status !== "ALL") {
    clauses.push("e.approval_status = ?");
    params.push(status);
  }
  if (paidBy && paidBy !== "ALL") {
    clauses.push("e.paid_by = ?");
    params.push(paidBy);
  }

  const rawExpenses = db
    .prepare(`
      SELECT e.*, p.full_name as paid_name, p.user_id_code as paid_code
      FROM expenses e
      INNER JOIN profiles p ON p.id = e.paid_by
      WHERE ${clauses.join(" AND ")}
      ORDER BY e.expense_date DESC, e.created_at DESC
    `)
    .all(...params) as Record<string, unknown>[];

  const expenseIds = rawExpenses.map((e) => String(e.id));
  let allSplits: Record<string, unknown>[] = [];
  if (expenseIds.length > 0) {
    const placeholders = expenseIds.map(() => "?").join(",");
    allSplits = db
      .prepare(`
        SELECT es.*, u.full_name as u_name, u.user_id_code as u_code
        FROM expense_splits es
        INNER JOIN profiles u ON u.id = es.user_id
        WHERE es.expense_id IN (${placeholders})
      `)
      .all(...expenseIds) as Record<string, unknown>[];
  }

  const expenses = rawExpenses.map((e) => ({
    ...e,
    is_cancelled: Boolean(e.is_cancelled),
    paid_by_profile: {
      id: e.paid_by,
      full_name: e.paid_name,
      user_id_code: e.paid_code,
    },
    splits: allSplits
      .filter((s) => s.expense_id === e.id)
      .map((s) => ({
        ...s,
        is_settled: Boolean(s.is_settled),
        user: { id: s.user_id, full_name: s.u_name, user_id_code: s.u_code },
      })),
  }));

  return apiOk({ expenses });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const roomId = String(body.room_id ?? "");
    const title = String(body.title ?? "").trim();
    const amount = Number(body.amount);
    const category = String(body.category ?? "Other expenses");
    const paidBy =
      ctx.profile.role === "admin" && body.paid_by ? String(body.paid_by) : ctx.userId;
    const expenseDate = String(
      body.expense_date ?? new Date().toISOString().slice(0, 10)
    );
    const receiptUrl = body.receipt_url ? String(body.receipt_url) : null;
    const description = body.description ? String(body.description).trim() : null;
    const splitMethod = (
      ["equal", "custom", "percentage"].includes(String(body.split_method))
        ? String(body.split_method)
        : "equal"
    ) as SplitMethod;
    const fundedFrom =
      body.funded_from === "maintenance" ? "maintenance" : "personal_split";

    if (!roomId || title.length < 2 || !Number.isFinite(amount) || amount <= 0) {
      return apiError("Room, title, and positive amount are required.", 400);
    }

    if (!(EXPENSE_CATEGORIES as readonly string[]).includes(category)) {
      return apiError("Invalid expense category.", 400);
    }

    const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
    if (!hasAccess) return apiError("Forbidden for this room.", 403);

    const db = getDb();
    const roomMembers = db
      .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
      .all(roomId) as { user_id: string }[];

    const activeMemberIds = roomMembers.map((m) => m.user_id);
    const inputSplits =
      Array.isArray(body.splits) && body.splits.length > 0
        ? body.splits.map(
            (s: { user_id: string; custom_amount?: number; percentage?: number }) => ({
              userId: String(s.user_id),
              customAmount:
                s.custom_amount !== undefined ? Number(s.custom_amount) : undefined,
              percentage: s.percentage !== undefined ? Number(s.percentage) : undefined,
            })
          )
        : activeMemberIds.map((uid) => ({ userId: uid }));

    const computedSplits = calculateExpenseSplits(amount, splitMethod, inputSplits);

    const isAdmin = ctx.profile.role === "admin";
    const approvalStatus = isAdmin ? "approved" : "pending";
    const expenseId = randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO expenses (id, room_id, title, amount, category, paid_by, expense_date, receipt_url, description, split_method, funded_from, approval_status, approved_by, approved_at, is_cancelled, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      expenseId,
      roomId,
      title,
      amount,
      category,
      paidBy,
      expenseDate,
      receiptUrl,
      description,
      splitMethod,
      fundedFrom,
      approvalStatus,
      isAdmin ? ctx.userId : null,
      isAdmin ? now : null,
      ctx.userId,
      now,
      now
    );

    const insertSplit = db.prepare(`
      INSERT INTO expense_splits (id, expense_id, user_id, share_amount, share_percentage, is_settled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of computedSplits) {
      const settled = fundedFrom === "maintenance" || s.user_id === paidBy ? 1 : 0;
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

    const room = db
      .prepare("SELECT name, monthly_budget_limit FROM rooms WHERE id = ?")
      .get(roomId) as { name: string; monthly_budget_limit: number } | undefined;

    if (room && Number(room.monthly_budget_limit) > 0) {
      const monthPrefix = expenseDate.slice(0, 7);
      const row = db
        .prepare(`
          SELECT COALESCE(SUM(amount), 0) as total FROM expenses
          WHERE room_id = ? AND is_cancelled = 0 AND approval_status <> 'rejected' AND expense_date >= ?
        `)
        .get(roomId, `${monthPrefix}-01`) as { total: number };

      if (row.total >= Number(room.monthly_budget_limit) * 0.9) {
        await notifyRoomMembers({
          roomId,
          type: "budget_alert",
          title: "Monthly Budget Alert",
          message: `${room.name} monthly expenses reached ₹${row.total.toFixed(
            0
          )} of ₹${Number(room.monthly_budget_limit).toFixed(0)} budget limit.`,
          link: isAdmin ? "/admin/expenses" : "/dashboard/expenses",
        });
      }
    }

    if (!isAdmin) {
      const admins = db
        .prepare("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1")
        .all() as { id: string }[];
      for (const a of admins) {
        await notifyUser({
          roomId,
          userId: a.id,
          type: "expense_approval",
          title: "Expense Approval Requested",
          message: `${ctx.profile.full_name} submitted "${title}" (₹${amount}) for approval.`,
          link: "/admin/expenses",
        });
      }
    }

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "CREATE",
      entityType: "expense",
      entityId: expenseId,
      summary: `Recorded ${category} expense "${title}" of ₹${amount} (${splitMethod} split)`,
      newValues: {
        title,
        amount,
        category,
        split_method: splitMethod,
        approval_status: approvalStatus,
      },
    });

    emitRealtimeEvent("expenses_updated", roomId);
    const expense = db.prepare("SELECT * FROM expenses WHERE id = ?").get(expenseId);
    await persistDb();
    return apiOk({ expense }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create expense.";
    return apiError(message, 400);
  }
}
