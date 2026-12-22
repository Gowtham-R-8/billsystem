import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { roundMoney } from "@/lib/calculations";
import type { Expense, MaintenancePayment, MaintenancePeriod } from "@/types/database";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");

  if (!roomId) return apiError("roomId is required.", 400);

  const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
  if (!hasAccess) return apiError("Forbidden for this room.", 403);

  const db = getDb();
  const room = db.prepare("SELECT name FROM rooms WHERE id = ?").get(roomId) as
    | { name: string }
    | undefined;
  const periods = db
    .prepare("SELECT * FROM maintenance_periods WHERE room_id = ?")
    .all(roomId) as unknown as MaintenancePeriod[];

  const expClauses = ["e.room_id = ?"];
  const expParams: string[] = [roomId];
  if (from) {
    expClauses.push("e.expense_date >= ?");
    expParams.push(from);
  }
  if (to) {
    expClauses.push("e.expense_date <= ?");
    expParams.push(to);
  }

  const expenses = (
    db
      .prepare(`
        SELECT e.*, p.full_name as paid_name, p.user_id_code as paid_code
        FROM expenses e
        INNER JOIN profiles p ON p.id = e.paid_by
        WHERE ${expClauses.join(" AND ")}
        ORDER BY e.expense_date DESC
      `)
      .all(...expParams) as Record<string, unknown>[]
  ).map((e) => ({
    ...e,
    is_cancelled: Boolean(e.is_cancelled),
    paid_by_profile: { id: e.paid_by, full_name: e.paid_name, user_id_code: e.paid_code },
  })) as unknown as Expense[];

  const payClauses = ["mp.room_id = ?"];
  const payParams: string[] = [roomId];
  if (from) {
    payClauses.push("mp.payment_date >= ?");
    payParams.push(from);
  }
  if (to) {
    payClauses.push("mp.payment_date <= ?");
    payParams.push(to);
  }

  const payments = (
    db
      .prepare(`
        SELECT mp.*, u.full_name as u_name, u.user_id_code as u_code,
          p.period_label as p_label, p.start_date as p_start, p.end_date as p_end, p.due_date as p_due, p.amount_per_person as p_amount
        FROM maintenance_payments mp
        INNER JOIN profiles u ON u.id = mp.user_id
        INNER JOIN maintenance_periods p ON p.id = mp.period_id
        WHERE ${payClauses.join(" AND ")}
        ORDER BY mp.payment_date DESC
      `)
      .all(...payParams) as Record<string, unknown>[]
  ).map((r) => ({
    ...r,
    user: { id: r.user_id, full_name: r.u_name, user_id_code: r.u_code },
    period: {
      id: r.period_id,
      period_label: r.p_label,
      start_date: r.p_start,
      end_date: r.p_end,
      due_date: r.p_due,
      amount_per_person: r.p_amount,
    },
  })) as unknown as MaintenancePayment[];

  const purchClauses = ["p.room_id = ?"];
  const purchParams: string[] = [roomId];
  if (from) {
    purchClauses.push("p.purchased_at >= ?");
    purchParams.push(`${from}T00:00:00Z`);
  }
  if (to) {
    purchClauses.push("p.purchased_at <= ?");
    purchParams.push(`${to}T23:59:59Z`);
  }

  const purchases = (
    db
      .prepare(`
        SELECT p.*, pb.full_name as p_name, pb.user_id_code as p_code
        FROM purchases p
        INNER JOIN profiles pb ON pb.id = p.purchased_by
        WHERE ${purchClauses.join(" AND ")}
        ORDER BY p.purchased_at DESC
      `)
      .all(...purchParams) as Record<string, unknown>[]
  ).map((r) => ({
    ...r,
    purchased_by_profile: { id: r.purchased_by, full_name: r.p_name, user_id_code: r.p_code },
  }));

  const bills = db
    .prepare("SELECT * FROM bills WHERE room_id = ? ORDER BY due_date DESC")
    .all(roomId);

  const expectedCollection = roundMoney(
    periods.reduce((acc, p) => acc + Number(p.expected_total), 0)
  );
  const amountPaid = roundMoney(
    payments
      .filter((p) => p.status === "confirmed")
      .reduce((acc, p) => acc + Number(p.amount), 0)
  );
  const amountPending = roundMoney(Math.max(0, expectedCollection - amountPaid));
  const validExpenses = expenses.filter(
    (e) => e.approval_status === "approved" && !e.is_cancelled
  );
  const totalExpenses = roundMoney(
    validExpenses.reduce((acc, e) => acc + Number(e.amount), 0)
  );
  const maintFundedExpenses = roundMoney(
    validExpenses
      .filter((e) => e.funded_from === "maintenance")
      .reduce((acc, e) => acc + Number(e.amount), 0)
  );

  return apiOk({
    roomName: room?.name ?? "Room",
    generatedBy: ctx.profile.full_name,
    generatedAt: new Date().toISOString().slice(0, 10),
    summary: {
      expectedCollection,
      amountPaid,
      amountPending,
      totalExpenses,
      remainingBalance: roundMoney(amountPaid - maintFundedExpenses),
    },
    expenses,
    payments:
      ctx.profile.role === "admin"
        ? payments
        : payments.filter((p) => p.user_id === ctx.userId),
    purchases,
    bills,
  });
}
