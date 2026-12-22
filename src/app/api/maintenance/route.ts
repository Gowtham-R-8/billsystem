import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, persistDb, toPublicProfile } from "@/lib/db";
import { calculateMaintenanceSummary, roundMoney } from "@/lib/calculations";
import { notifyUser, recordAuditLog } from "@/lib/audit";
import type {
  MaintenancePayment,
  MaintenancePeriod,
  MaintenanceSetting,
} from "@/types/database";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  if (!roomId) return apiError("roomId is required.", 400);

  const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
  if (!hasAccess) return apiError("Forbidden for this room.", 403);

  const db = getDb();

  const settings = db
    .prepare("SELECT * FROM maintenance_settings WHERE room_id = ? ORDER BY effective_from DESC")
    .all(roomId) as unknown as MaintenanceSetting[];

  const periods = db
    .prepare("SELECT * FROM maintenance_periods WHERE room_id = ? ORDER BY start_date DESC")
    .all(roomId) as unknown as MaintenancePeriod[];

  const membersRaw = db
    .prepare(`
      SELECT rm.*, p.id as p_id, p.full_name, p.user_id_code, p.email, p.role, p.is_active as p_is_active
      FROM room_members rm
      INNER JOIN profiles p ON p.id = rm.user_id
      WHERE rm.room_id = ? AND rm.is_active = 1
    `)
    .all(roomId) as Record<string, unknown>[];

  const members = membersRaw.map((m) => ({
    id: m.id,
    room_id: m.room_id,
    user_id: m.user_id,
    is_active: Boolean(m.is_active),
    profile: toPublicProfile({
      id: m.p_id,
      full_name: m.full_name,
      user_id_code: m.user_id_code,
      email: m.email,
      role: m.role,
      is_active: m.p_is_active,
    }),
  }));

  const paymentsRaw = db
    .prepare(`
      SELECT mp.*, u.full_name as u_name, u.user_id_code as u_code, u.email as u_email
      FROM maintenance_payments mp
      INNER JOIN profiles u ON u.id = mp.user_id
      WHERE mp.room_id = ?
      ORDER BY mp.payment_date DESC
    `)
    .all(roomId) as (MaintenancePayment & { u_name: string; u_code: string; u_email: string })[];

  const payments = paymentsRaw.map((p) => ({
    ...p,
    user: { id: p.user_id, full_name: p.u_name, user_id_code: p.u_code, email: p.u_email },
  }));

  const maintExpenses = db
    .prepare(`
      SELECT id, amount, expense_date FROM expenses
      WHERE room_id = ? AND funded_from = 'maintenance' AND approval_status = 'approved' AND is_cancelled = 0
    `)
    .all(roomId) as { id: string; amount: number; expense_date: string }[];

  const purchCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM purchases WHERE room_id = ? AND funded_from = 'maintenance'")
      .get(roomId) as { c: number }
  ).c;

  const confirmedPaymentsTotal = payments
    .filter((p) => p.status === "confirmed")
    .reduce((acc, p) => acc + Number(p.amount), 0);

  const pendingPaymentsTotal = payments
    .filter((p) => p.status === "pending")
    .reduce((acc, p) => acc + Number(p.amount), 0);

  const totalExpectedAllPeriods = periods.reduce(
    (acc, p) => acc + Number(p.expected_total),
    0
  );

  const maintenanceExpensesTotal = maintExpenses.reduce(
    (acc, e) => acc + Number(e.amount),
    0
  );

  const currentSetting = settings[0] ?? null;
  const currentPeriod = periods.find((p) => p.status === "open") ?? periods[0] ?? null;

  const currentPeriodPayments = currentPeriod
    ? payments.filter((p) => p.period_id === currentPeriod.id)
    : [];

  const currentConfirmed = currentPeriodPayments
    .filter((p) => p.status === "confirmed")
    .reduce((acc, p) => acc + Number(p.amount), 0);

  const currentPendingVerif = currentPeriodPayments
    .filter((p) => p.status === "pending")
    .reduce((acc, p) => acc + Number(p.amount), 0);

  const currentWeekExpenditure = currentPeriod
    ? maintExpenses
        .filter(
          (e) =>
            e.expense_date >= currentPeriod.start_date &&
            e.expense_date <= currentPeriod.end_date
        )
        .reduce((acc, e) => acc + Number(e.amount), 0)
    : 0;

  const currentPeriodSummary = calculateMaintenanceSummary({
    memberCount: currentPeriod?.active_member_count ?? members.length,
    amountPerPerson:
      currentPeriod?.amount_per_person ?? currentSetting?.weekly_amount_per_person ?? 0,
    confirmedPaymentsTotal: currentConfirmed,
    pendingPaymentsTotal: currentPendingVerif,
    maintenanceFundedExpensesTotal: currentWeekExpenditure,
    maintenanceFundedPurchasesTotal: 0,
  });

  const overallSummary = {
    totalExpectedAllPeriods: roundMoney(totalExpectedAllPeriods),
    totalCollected: roundMoney(confirmedPaymentsTotal),
    totalPendingVerification: roundMoney(pendingPaymentsTotal),
    totalPendingContributions: roundMoney(
      Math.max(0, totalExpectedAllPeriods - confirmedPaymentsTotal)
    ),
    totalMaintenanceExpenses: roundMoney(maintenanceExpensesTotal),
    remainingBalance: roundMoney(confirmedPaymentsTotal - maintenanceExpensesTotal),
    totalPurchasesCount: purchCount,
  };

  return apiOk({
    settings,
    currentSetting,
    periods,
    currentPeriod,
    members,
    payments:
      ctx.profile.role === "admin"
        ? payments
        : payments.filter((p) => p.user_id === ctx.userId),
    currentPeriodSummary,
    overallSummary,
  });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const action = String(body.action ?? "");
    const roomId = String(body.room_id ?? "");
    if (!roomId) return apiError("room_id is required.", 400);

    const db = getDb();
    const now = new Date().toISOString();

    if (action === "update_setting") {
      const weeklyAmount = Number(body.weekly_amount_per_person);
      const dueDay = Number(body.due_day_of_week ?? 0);
      const effectiveFrom = String(body.effective_from ?? now.slice(0, 10));
      const notes = body.notes ? String(body.notes).trim() : null;

      if (!Number.isFinite(weeklyAmount) || weeklyAmount < 0) {
        return apiError("Weekly amount must be 0 or greater.", 400);
      }

      const id = randomUUID();
      db.prepare(`
        INSERT INTO maintenance_settings (id, room_id, weekly_amount_per_person, due_day_of_week, effective_from, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (room_id, effective_from) DO UPDATE SET
          weekly_amount_per_person = excluded.weekly_amount_per_person,
          due_day_of_week = excluded.due_day_of_week,
          notes = excluded.notes
      `).run(id, roomId, weeklyAmount, dueDay, effectiveFrom, notes, ctx.userId, now);

      const setting = db
        .prepare("SELECT * FROM maintenance_settings WHERE room_id = ? AND effective_from = ?")
        .get(roomId, effectiveFrom) as Record<string, unknown>;

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "UPDATE",
        entityType: "maintenance_setting",
        entityId: String(setting.id),
        summary: `Configured weekly maintenance to ₹${weeklyAmount}/person effective ${effectiveFrom}`,
        newValues: { weekly_amount_per_person: weeklyAmount, effective_from: effectiveFrom },
      });

      await persistDb();
      return apiOk({ setting }, 201);
    }

    if (action === "create_period") {
      const periodLabel = String(body.period_label ?? "").trim();
      const startDate = String(body.start_date ?? "");
      const endDate = String(body.end_date ?? "");
      const dueDate = String(body.due_date ?? endDate);

      if (!periodLabel || !startDate || !endDate) {
        return apiError("period_label, start_date, and end_date are required.", 400);
      }

      const applicable = db
        .prepare(
          "SELECT weekly_amount_per_person FROM maintenance_settings WHERE room_id = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1"
        )
        .get(roomId, startDate) as { weekly_amount_per_person: number } | undefined;

      const activeMembers = db
        .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
        .all(roomId) as { user_id: string }[];

      const memberCount = activeMembers.length;
      const amountPerPerson =
        body.amount_per_person !== undefined
          ? Number(body.amount_per_person)
          : Number(applicable?.weekly_amount_per_person ?? 500);
      const expectedTotal = roundMoney(memberCount * amountPerPerson);

      const periodId = randomUUID();
      db.prepare(`
        INSERT INTO maintenance_periods (id, room_id, period_label, start_date, end_date, due_date, amount_per_person, active_member_count, expected_total, status, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
      `).run(
        periodId,
        roomId,
        periodLabel,
        startDate,
        endDate,
        dueDate,
        amountPerPerson,
        memberCount,
        expectedTotal,
        ctx.userId,
        now,
        now
      );

      const period = db
        .prepare("SELECT * FROM maintenance_periods WHERE id = ?")
        .get(periodId) as Record<string, unknown>;

      for (const m of activeMembers) {
        await notifyUser({
          roomId,
          userId: m.user_id,
          type: "maintenance_due",
          title: `Maintenance Due: ${periodLabel}`,
          message: `Weekly contribution of ₹${amountPerPerson} is due on ${dueDate}.`,
          link: "/dashboard/maintenance",
        });
      }

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "CREATE",
        entityType: "maintenance_period",
        entityId: periodId,
        summary: `Created maintenance period "${periodLabel}" (₹${amountPerPerson} × ${memberCount} = ₹${expectedTotal})`,
        newValues: period,
      });

      await persistDb();
      return apiOk({ period }, 201);
    }

    if (action === "toggle_period_status") {
      const periodId = String(body.period_id ?? "");
      const status = body.status === "closed" ? "closed" : "open";
      db.prepare(
        "UPDATE maintenance_periods SET status = ?, updated_at = ? WHERE id = ? AND room_id = ?"
      ).run(status, now, periodId, roomId);

      const period = db
        .prepare("SELECT * FROM maintenance_periods WHERE id = ?")
        .get(periodId) as Record<string, unknown> | undefined;
      if (!period) return apiError("Period not found.", 404);

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "UPDATE",
        entityType: "maintenance_period",
        entityId: periodId,
        summary: `Marked maintenance period "${period.period_label}" as ${status}`,
      });

      await persistDb();
      return apiOk({ period });
    }

    if (action === "send_reminders") {
      const periodId = String(body.period_id ?? "");
      if (!periodId) return apiError("period_id is required.", 400);

      const period = db
        .prepare("SELECT * FROM maintenance_periods WHERE id = ?")
        .get(periodId) as MaintenancePeriod | undefined;
      if (!period) return apiError("Period not found.", 404);

      const members = db
        .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
        .all(roomId) as { user_id: string }[];
      const payments = db
        .prepare(
          "SELECT user_id FROM maintenance_payments WHERE period_id = ? AND status <> 'rejected'"
        )
        .all(periodId) as { user_id: string }[];

      const paidSet = new Set(payments.map((p) => p.user_id));
      const unpaidUsers = members.map((m) => m.user_id).filter((uid) => !paidSet.has(uid));

      for (const uid of unpaidUsers) {
        await notifyUser({
          roomId,
          userId: uid,
          type: "payment_reminder",
          title: "Maintenance Payment Reminder",
          message: `Reminder: Please pay ₹${period.amount_per_person} for ${period.period_label} (due ${period.due_date}).`,
          link: "/dashboard/maintenance",
        });
      }

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "REMINDER",
        entityType: "maintenance_period",
        entityId: periodId,
        summary: `Sent maintenance reminders to ${unpaidUsers.length} pending member(s)`,
      });

      await persistDb();
      return apiOk({ remindedCount: unpaidUsers.length });
    }

    return apiError("Unsupported maintenance action.", 400);
  } catch (err) {
    console.error("Maintenance POST error:", err);
    return apiError("Failed to process maintenance action.", 500);
  }
}
