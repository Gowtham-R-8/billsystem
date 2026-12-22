import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, toPublicProfile } from "@/lib/db";
import { roundMoney } from "@/lib/calculations";
import type {
  Expense,
  MaintenancePayment,
  MaintenancePeriod,
  Purchase,
  Room,
  ShoppingItem,
} from "@/types/database";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const db = getDb();
  let activeRoomId = req.nextUrl.searchParams.get("roomId");

  if (!activeRoomId) {
    if (ctx.profile.role === "admin") {
      const first = db
        .prepare("SELECT id FROM rooms WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1")
        .get() as { id: string } | undefined;
      activeRoomId = first?.id ?? null;
    } else {
      const first = db
        .prepare(
          "SELECT room_id FROM room_members WHERE user_id = ? AND is_active = 1 LIMIT 1"
        )
        .get(ctx.userId) as { room_id: string } | undefined;
      activeRoomId = first?.room_id ?? null;
    }
  }

  if (!activeRoomId) {
    return apiOk({ empty: true, room: null });
  }

  const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, activeRoomId);
  if (!hasAccess) return apiError("Forbidden for this room.", 403);

  const room = db.prepare("SELECT * FROM rooms WHERE id = ?").get(activeRoomId) as
    | Room
    | undefined;
  const totalUsers = (
    db.prepare("SELECT COUNT(*) as c FROM profiles WHERE is_active = 1").get() as {
      c: number;
    }
  ).c;

  const membersRaw = db
    .prepare(`
      SELECT rm.*, p.id as p_id, p.full_name, p.user_id_code, p.email, p.role, p.is_active as p_is_active
      FROM room_members rm
      INNER JOIN profiles p ON p.id = rm.user_id
      WHERE rm.room_id = ? AND rm.is_active = 1
    `)
    .all(activeRoomId) as Record<string, unknown>[];

  const members = membersRaw.map((m) => ({
    ...m,
    profile: toPublicProfile({
      id: m.p_id,
      full_name: m.full_name,
      user_id_code: m.user_id_code,
      email: m.email,
      role: m.role,
      is_active: m.p_is_active,
    }),
  }));

  const currentSetting = db
    .prepare(
      "SELECT * FROM maintenance_settings WHERE room_id = ? ORDER BY effective_from DESC LIMIT 1"
    )
    .get(activeRoomId) as Record<string, unknown> | undefined;

  const periods = db
    .prepare("SELECT * FROM maintenance_periods WHERE room_id = ? ORDER BY start_date DESC")
    .all(activeRoomId) as unknown as MaintenancePeriod[];

  const currentPeriod = periods.find((p) => p.status === "open") ?? periods[0] ?? null;

  const paymentsRaw = db
    .prepare(`
      SELECT mp.*, u.full_name as u_name, u.user_id_code as u_code,
        p.period_label as p_label, p.start_date as p_start, p.end_date as p_end, p.due_date as p_due
      FROM maintenance_payments mp
      INNER JOIN profiles u ON u.id = mp.user_id
      INNER JOIN maintenance_periods p ON p.id = mp.period_id
      WHERE mp.room_id = ?
      ORDER BY mp.payment_date DESC
    `)
    .all(activeRoomId) as Record<string, unknown>[];

  const payments = paymentsRaw.map((r) => ({
    ...r,
    user: { id: r.user_id, full_name: r.u_name, user_id_code: r.u_code },
    period: {
      id: r.period_id,
      period_label: r.p_label,
      start_date: r.p_start,
      end_date: r.p_end,
      due_date: r.p_due,
    },
  })) as unknown as MaintenancePayment[];

  const shoppingRaw = db
    .prepare(`
      SELECT si.*, a.full_name as a_name, a.user_id_code as a_code,
        pb.full_name as p_name, pb.user_id_code as p_code
      FROM shopping_items si
      INNER JOIN profiles a ON a.id = si.added_by
      LEFT JOIN profiles pb ON pb.id = si.purchased_by
      WHERE si.room_id = ?
      ORDER BY si.created_at DESC
    `)
    .all(activeRoomId) as Record<string, unknown>[];

  const shoppingItems = shoppingRaw.map((r) => ({
    ...r,
    is_low_stock: Boolean(r.is_low_stock),
    added_by_profile: { id: r.added_by, full_name: r.a_name, user_id_code: r.a_code },
    purchased_by_profile: r.purchased_by
      ? { id: r.purchased_by, full_name: r.p_name, user_id_code: r.p_code }
      : null,
  })) as unknown as ShoppingItem[];

  const purchasesRaw = db
    .prepare(`
      SELECT p.*, pb.full_name as p_name, pb.user_id_code as p_code
      FROM purchases p
      INNER JOIN profiles pb ON pb.id = p.purchased_by
      WHERE p.room_id = ?
      ORDER BY p.purchased_at DESC
    `)
    .all(activeRoomId) as Record<string, unknown>[];

  const purchases = purchasesRaw.map((r) => ({
    ...r,
    purchased_by_profile: { id: r.purchased_by, full_name: r.p_name, user_id_code: r.p_code },
  })) as unknown as Purchase[];

  const expensesRaw = db
    .prepare(`
      SELECT e.*, p.full_name as paid_name, p.user_id_code as paid_code
      FROM expenses e
      INNER JOIN profiles p ON p.id = e.paid_by
      WHERE e.room_id = ?
      ORDER BY e.expense_date DESC, e.created_at DESC
    `)
    .all(activeRoomId) as Record<string, unknown>[];

  const expenses = expensesRaw.map((e) => ({
    ...e,
    is_cancelled: Boolean(e.is_cancelled),
    paid_by_profile: { id: e.paid_by, full_name: e.paid_name, user_id_code: e.paid_code },
  })) as unknown as Expense[];

  const allSplits = db
    .prepare(`
      SELECT es.*, e.approval_status, e.is_cancelled
      FROM expense_splits es
      INNER JOIN expenses e ON e.id = es.expense_id
      WHERE e.room_id = ?
    `)
    .all(activeRoomId) as {
    user_id: string;
    share_amount: number;
    approval_status: string;
    is_cancelled: number;
  }[];

  const bills = db
    .prepare("SELECT * FROM bills WHERE room_id = ? ORDER BY due_date DESC")
    .all(activeRoomId) as { status: string }[];

  const recentAuditLogs = db
    .prepare("SELECT * FROM audit_logs WHERE room_id = ? ORDER BY created_at DESC LIMIT 15")
    .all(activeRoomId);

  const validExpenses = expenses.filter(
    (e) => e.approval_status === "approved" && !e.is_cancelled
  );
  const totalExpenses = roundMoney(
    validExpenses.reduce((acc, e) => acc + Number(e.amount), 0)
  );
  const maintenanceFundedExpenses = roundMoney(
    validExpenses
      .filter((e) => e.funded_from === "maintenance")
      .reduce((acc, e) => acc + Number(e.amount), 0)
  );

  const confirmedPayments = payments.filter((p) => p.status === "confirmed");
  const totalConfirmedCollected = roundMoney(
    confirmedPayments.reduce((acc, p) => acc + Number(p.amount), 0)
  );
  const totalExpectedMaintenance = roundMoney(
    periods.reduce((acc, p) => acc + Number(p.expected_total), 0)
  );
  const pendingContributions = roundMoney(
    Math.max(0, totalExpectedMaintenance - totalConfirmedCollected)
  );

  const currentWeekCollected = currentPeriod
    ? roundMoney(
        confirmedPayments
          .filter((p) => p.period_id === currentPeriod.id)
          .reduce((acc, p) => acc + Number(p.amount), 0)
      )
    : 0;

  const currentWeekPending = currentPeriod
    ? roundMoney(Math.max(0, Number(currentPeriod.expected_total) - currentWeekCollected))
    : 0;

  const remainingMaintenanceBalance = roundMoney(
    totalConfirmedCollected - maintenanceFundedExpenses
  );

  const weekStart =
    currentPeriod?.start_date ??
    new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const currentWeekShoppingExpenses = roundMoney(
    purchases
      .filter((p) => p.purchased_at.slice(0, 10) >= weekStart)
      .reduce((acc, p) => acc + Number(p.actual_price), 0)
  );

  const monthMap = new Map<
    string,
    { month: string; total: number; groceries: number; bills: number }
  >();
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() - i);
    const key = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
    monthMap.set(key, { month: label, total: 0, groceries: 0, bills: 0 });
  }

  for (const e of validExpenses) {
    const key = e.expense_date.slice(0, 7);
    const bucket = monthMap.get(key);
    if (bucket) {
      const amt = Number(e.amount);
      bucket.total = roundMoney(bucket.total + amt);
      if (["Groceries", "Vegetables", "Milk and dairy"].includes(e.category)) {
        bucket.groceries = roundMoney(bucket.groceries + amt);
      }
      if (
        ["Room rent", "Electricity", "Water", "Wi-Fi", "Cooking gas"].includes(
          e.category
        )
      ) {
        bucket.bills = roundMoney(bucket.bills + amt);
      }
    }
  }

  const catMap = new Map<string, number>();
  for (const e of validExpenses) {
    catMap.set(e.category, roundMoney((catMap.get(e.category) ?? 0) + Number(e.amount)));
  }
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  const memberComparison = members.map((m) => {
    const prof = m.profile as unknown as { full_name: string; user_id_code: string };
    const uid = String((m as { user_id?: string }).user_id ?? "");
    const contributed = roundMoney(
      confirmedPayments
        .filter((p) => p.user_id === uid)
        .reduce((acc, p) => acc + Number(p.amount), 0)
    );
    const paidDirect = roundMoney(
      validExpenses
        .filter((e) => e.paid_by === uid)
        .reduce((acc, e) => acc + Number(e.amount), 0)
    );
    const purchasedItems = purchases
      .filter((p) => p.purchased_by === uid)
      .map((p) => ({
        id: p.id,
        item_name: p.item_name,
        category: p.category,
        quantity: p.quantity,
        unit: p.unit,
        actual_price: Number(p.actual_price),
        purchased_at: p.purchased_at,
      }));
    const shoppingSpent = roundMoney(
      purchasedItems.reduce((acc, p) => acc + p.actual_price, 0)
    );
    const shareTotal = roundMoney(
      allSplits
        .filter(
          (s) =>
            s.user_id === uid &&
            s.approval_status === "approved" &&
            !s.is_cancelled
        )
        .reduce((acc, s) => acc + Number(s.share_amount), 0)
    );
    const currentWeekPaid = currentPeriod
      ? confirmedPayments.some((p) => p.period_id === currentPeriod.id && p.user_id === uid)
      : false;
    const currentWeekPendingVerif = currentPeriod
      ? payments.some(
          (p) =>
            p.period_id === currentPeriod.id &&
            p.user_id === uid &&
            p.status === "pending"
        )
      : false;

    return {
      user_id: uid,
      name: prof?.full_name ?? "Member",
      user_id_code: prof?.user_id_code ?? "",
      contributed,
      paidDirect,
      shoppingSpent,
      purchasedItems,
      shareTotal,
      netBalance: roundMoney(paidDirect - shareTotal),
      currentWeekStatus: currentWeekPaid
        ? "paid"
        : currentWeekPendingVerif
        ? "pending_verification"
        : "unpaid",
    };
  });

  const myContributed = roundMoney(
    confirmedPayments
      .filter((p) => p.user_id === ctx.userId)
      .reduce((acc, p) => acc + Number(p.amount), 0)
  );
  const myExpected = roundMoney(
    periods.reduce((acc, p) => acc + Number(p.amount_per_person), 0)
  );
  const myPendingPayment = roundMoney(Math.max(0, myExpected - myContributed));
  const myPersonalSpending = roundMoney(
    validExpenses
      .filter((e) => e.paid_by === ctx.userId)
      .reduce((acc, e) => acc + Number(e.amount), 0)
  );
  const myShareOfGroupExpenses = roundMoney(
    allSplits
      .filter(
        (s) =>
          s.user_id === ctx.userId &&
          s.approval_status === "approved" &&
          !s.is_cancelled
      )
      .reduce((acc, s) => acc + Number(s.share_amount), 0)
  );

  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const currentMonthExpenses = roundMoney(
    validExpenses
      .filter((e) => e.expense_date.startsWith(currentMonthKey))
      .reduce((acc, e) => acc + Number(e.amount), 0)
  );
  const totalShoppingSpent = roundMoney(
    purchases.reduce((acc, p) => acc + Number(p.actual_price), 0)
  );

  const pendingExpenseApprovals = expenses.filter(
    (e) => e.approval_status === "pending" && !e.is_cancelled
  );
  const pendingPaymentConfirmations = payments.filter((p) => p.status === "pending");
  const lowStockItems = shoppingItems.filter(
    (i) => i.status === "Pending" && i.is_low_stock
  );

  return apiOk({
    room,
    currentSetting: currentSetting ?? null,
    currentPeriod,
    adminMetrics: {
      totalUsers,
      roomMemberCount: members.length,
      weeklyMaintenanceCollected: currentWeekCollected,
      weeklyMaintenanceExpected: Number(currentPeriod?.expected_total ?? 0),
      totalMaintenanceCollected: totalConfirmedCollected,
      totalExpenses,
      remainingMaintenanceBalance,
      pendingContributions,
      currentWeekPending,
      currentWeekShoppingExpenses,
      totalShoppingSpent,
      currentMonthExpenses,
      monthlyBudgetLimit: Number(room?.monthly_budget_limit ?? 0),
      pendingApprovalsCount: pendingExpenseApprovals.length,
      pendingPaymentsCount: pendingPaymentConfirmations.length,
    },
    personalMetrics: {
      weeklyMaintenanceAmount: Number(
        currentPeriod?.amount_per_person ??
          (currentSetting as { weekly_amount_per_person?: number } | undefined)
            ?.weekly_amount_per_person ??
          0
      ),
      totalContributed: myContributed,
      pendingPayment: myPendingPayment,
      personalSpending: myPersonalSpending,
      shareOfGroupExpenses: myShareOfGroupExpenses,
      remainingGroupBalance: remainingMaintenanceBalance,
    },
    charts: {
      monthlyOverview: Array.from(monthMap.values()),
      categoryBreakdown,
      memberComparison,
    },
    recentShoppingItems: shoppingItems.slice(0, 8),
    recentPurchases: purchases.slice(0, 8),
    recentPayments: (ctx.profile.role === "admin"
      ? payments
      : payments.filter((p) => p.user_id === ctx.userId)
    ).slice(0, 8),
    recentExpenses: validExpenses.slice(0, 8),
    allApprovedExpenses: validExpenses.map((e) => ({
      id: e.id,
      title: e.title,
      amount: Number(e.amount),
      paid_by: e.paid_by,
      expense_date: e.expense_date,
      description: e.description,
    })),
    pendingExpenseApprovals,
    pendingPaymentConfirmations,
    lowStockItems,
    unpaidBills: bills.filter((b) => b.status !== "paid"),
    recentAuditLogs,
  });
}
