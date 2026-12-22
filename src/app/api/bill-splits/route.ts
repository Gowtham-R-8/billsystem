import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { calculateExpenseSplits, roundMoney } from "@/lib/calculations";
import { recordAuditLog } from "@/lib/audit";
import {
  buildSplitItemsSnapshot,
  parseSplitItemsSnapshot,
} from "@/lib/bill-split-snapshot";
import type { Bill, Purchase } from "@/types/database";

type PurchaseWithBuyer = Purchase & { purchased_by_name: string | null };

function parseIdList(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function hydrateSessions(roomId: string) {
  const db = getDb();
  const sessions = db
    .prepare(
      "SELECT * FROM bill_split_sessions WHERE room_id = ? ORDER BY bill_date DESC, created_at DESC"
    )
    .all(roomId) as Record<string, unknown>[];

  return sessions.map((s) => {
    const members = db
      .prepare(`
        SELECT bsm.*, p.full_name, p.user_id_code
        FROM bill_split_members bsm
        INNER JOIN profiles p ON p.id = bsm.user_id
        WHERE bsm.session_id = ?
        ORDER BY p.user_id_code ASC
      `)
      .all(String(s.id)) as Record<string, unknown>[];

    const billIds = parseIdList(s.bill_ids);
    const purchaseIds = parseIdList(s.purchase_ids);
    let itemsSnapshot = parseSplitItemsSnapshot(s.items_snapshot);
    if (itemsSnapshot.length === 0 && (billIds.length > 0 || purchaseIds.length > 0)) {
      itemsSnapshot = buildSplitItemsSnapshot(roomId, billIds, purchaseIds);
    }

    const isSettled = Boolean(s.is_settled) || s.status === "settled_deleted";

    return {
      ...s,
      id: String(s.id),
      bill_date: String(s.bill_date),
      bill_ids: billIds,
      purchase_ids: purchaseIds,
      items_snapshot: itemsSnapshot,
      auto_delete_on_all_paid: false,
      is_settled: isSettled,
      settled_at: s.settled_at ? String(s.settled_at) : null,
      members,
    };
  });
}

export async function GET(req: NextRequest) {
  const { errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  const date = req.nextUrl.searchParams.get("date");
  const monthParam = req.nextUrl.searchParams.get("month");
  const month =
    monthParam && /^\d{4}-\d{2}$/.test(monthParam)
      ? monthParam
      : date && /^\d{4}-\d{2}/.test(date)
      ? date.slice(0, 7)
      : new Date().toISOString().slice(0, 7);

  if (!roomId) return apiError("roomId is required.", 400);

  const db = getDb();
  const allBills = db
    .prepare(`
      SELECT b.*, COALESCE(b.paid_by, e.paid_by) AS paid_by, pb.full_name AS paid_by_name
      FROM bills b
      LEFT JOIN expenses e ON e.id = b.expense_id
      LEFT JOIN profiles pb ON pb.id = COALESCE(b.paid_by, e.paid_by)
      WHERE b.room_id = ?
      ORDER BY b.due_date DESC, b.created_at DESC
    `)
    .all(roomId) as unknown as Bill[];

  const dateBills = date
    ? allBills.filter(
        (b) =>
          b.due_date === date ||
          b.paid_date === date ||
          b.created_at.slice(0, 10) === date
      )
    : allBills;

  const allPurchases = db
    .prepare(`
      SELECT p.*, prof.full_name AS purchased_by_name
      FROM purchases p
      LEFT JOIN profiles prof ON prof.id = p.purchased_by
      WHERE p.room_id = ?
      ORDER BY p.purchased_at DESC, p.created_at DESC
    `)
    .all(roomId) as unknown as PurchaseWithBuyer[];

  const datePurchases = date
    ? allPurchases.filter(
        (p) =>
          p.purchased_at.slice(0, 10) === date ||
          p.created_at.slice(0, 10) === date
      )
    : allPurchases;

  const members = db
    .prepare(`
      SELECT rm.user_id, p.full_name, p.user_id_code
      FROM room_members rm
      INNER JOIN profiles p ON p.id = rm.user_id
      WHERE rm.room_id = ? AND rm.is_active = 1 AND p.is_active = 1
      ORDER BY p.user_id_code ASC
    `)
    .all(roomId) as { user_id: string; full_name: string; user_id_code: string }[];

  // Monthly Bill + Amount Spent calculation (avoiding double counting bill-linked & purchase-linked expenses)
  const monthBills = (
    allBills as (Bill & { paid_by?: string | null; paid_by_name?: string | null })[]
  ).filter(
    (b) =>
      b.billing_month === month ||
      b.due_date.slice(0, 7) === month ||
      (b.paid_date ? b.paid_date.slice(0, 7) === month : false)
  );
  const monthPurchases = allPurchases.filter(
    (p) => p.purchased_at.slice(0, 7) === month
  );
  const linkedBillExpenseIds = new Set(
    monthBills.map((b) => b.expense_id).filter((eid): eid is string => Boolean(eid))
  );

  const monthExpensesRaw = db
    .prepare(`
      SELECT id, amount, paid_by, description
      FROM expenses
      WHERE room_id = ?
        AND approval_status = 'approved'
        AND is_cancelled = 0
        AND substr(expense_date, 1, 7) = ?
    `)
    .all(roomId, month) as {
    id: string;
    amount: number;
    paid_by: string;
    description: string | null;
  }[];

  const monthStandaloneExpenses = monthExpensesRaw.filter(
    (e) =>
      !linkedBillExpenseIds.has(e.id) &&
      e.description !== "Auto-recorded from shared shopping list"
  );

  const monthlyBillsTotal = roundMoney(
    monthBills.reduce((acc, b) => acc + Number(b.amount), 0)
  );
  const monthlyPaidBillsTotal = roundMoney(
    monthBills
      .filter((b) => b.status === "paid")
      .reduce((acc, b) => acc + Number(b.amount), 0)
  );
  const monthlyUnpaidBillsTotal = roundMoney(
    monthBills
      .filter((b) => b.status !== "paid")
      .reduce((acc, b) => acc + Number(b.amount), 0)
  );
  const monthlyPurchasesTotal = roundMoney(
    monthPurchases.reduce((acc, p) => acc + Number(p.actual_price), 0)
  );
  const monthlyOtherExpensesTotal = roundMoney(
    monthStandaloneExpenses.reduce((acc, e) => acc + Number(e.amount), 0)
  );
  const monthlyTotalSpend = roundMoney(
    monthlyBillsTotal + monthlyPurchasesTotal + monthlyOtherExpensesTotal
  );

  const monthlySplits =
    monthlyTotalSpend > 0 && members.length > 0
      ? calculateExpenseSplits(
          monthlyTotalSpend,
          "equal",
          members.map((m) => ({ userId: m.user_id }))
        )
      : [];

  const monthlyMemberBreakdown = members.map((m) => {
    const billsPaid = roundMoney(
      monthBills
        .filter((b) => b.paid_by === m.user_id)
        .reduce((acc, b) => acc + Number(b.amount), 0)
    );
    const productsSpent = roundMoney(
      monthPurchases
        .filter((p) => p.purchased_by === m.user_id)
        .reduce((acc, p) => acc + Number(p.actual_price), 0)
    );
    const otherPaid = roundMoney(
      monthStandaloneExpenses
        .filter((e) => e.paid_by === m.user_id)
        .reduce((acc, e) => acc + Number(e.amount), 0)
    );
    const totalPaid = roundMoney(billsPaid + productsSpent + otherPaid);
    const splitShare =
      monthlySplits.find((s) => s.user_id === m.user_id)?.share_amount ?? 0;
    const netBalance = roundMoney(totalPaid - splitShare);
    return {
      user_id: m.user_id,
      full_name: m.full_name,
      user_id_code: m.user_id_code,
      billsPaid,
      productsSpent,
      otherPaid,
      totalPaid,
      splitShare,
      netBalance,
    };
  });

  const allSessions = hydrateSessions(roomId);
  const sessions = allSessions.filter((s) => !s.is_settled);
  const settledSessions = allSessions.filter((s) => s.is_settled);
  const dateSettledSessions = date
    ? settledSessions.filter((s) => s.bill_date === date)
    : settledSessions;

  return apiOk({
    allBills,
    dateBills,
    allPurchases,
    datePurchases,
    members,
    sessions,
    settledSessions,
    dateSettledSessions,
    monthlySummary: {
      month,
      billsCount: monthBills.length,
      purchasesCount: monthPurchases.length,
      monthlyBillsTotal,
      monthlyPaidBillsTotal,
      monthlyUnpaidBillsTotal,
      monthlyPurchasesTotal,
      monthlyOtherExpensesTotal,
      monthlyTotalSpend,
      monthBills,
      monthPurchases,
      memberBreakdown: monthlyMemberBreakdown,
    },
  });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const roomId = String(body.room_id ?? "");
    const billDate = String(body.bill_date ?? new Date().toISOString().slice(0, 10));
    const memberIds: string[] = Array.isArray(body.member_ids) ? body.member_ids : [];

    if (!roomId || memberIds.length === 0) {
      return apiError("Room and at least one member are required.", 400);
    }

    const db = getDb();
    const now = new Date().toISOString();
    let selectedBillIds: string[] = Array.isArray(body.bill_ids) ? body.bill_ids : [];
    const selectedPurchaseIds: string[] = Array.isArray(body.purchase_ids)
      ? body.purchase_ids
      : [];

    // Optionally add a new bill for the chosen date right from the splitter calculator
    if (body.new_bill && body.new_bill.title && Number(body.new_bill.amount) > 0) {
      const nb = body.new_bill;
      const newBillId = randomUUID();
      const amount = Number(nb.amount);
      let newBillPaidBy: string | null = null;
      if (nb.paid_by && typeof nb.paid_by === "string") {
        const mem = db
          .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND user_id = ? AND is_active = 1")
          .get(roomId, nb.paid_by) as { user_id: string } | undefined;
        newBillPaidBy = mem ? mem.user_id : null;
      }
      db.prepare(`
        INSERT INTO bills (id, room_id, bill_type, title, amount, billing_month, due_date, paid_date, status, notes, paid_by, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'unpaid', ?, ?, ?, ?, ?)
      `).run(
        newBillId,
        roomId,
        String(nb.bill_type ?? "Other"),
        String(nb.title).trim(),
        amount,
        billDate.slice(0, 7),
        billDate,
        nb.notes ? String(nb.notes).trim() : `Added via Date Bill Splitter (${billDate})`,
        newBillPaidBy,
        ctx.userId,
        now,
        now
      );
      selectedBillIds = [...selectedBillIds, newBillId];

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "CREATE",
        entityType: "bill",
        entityId: newBillId,
        summary: `Added ${nb.bill_type ?? "Other"} bill "${nb.title}" (₹${amount}) for ${billDate}`,
        newValues: { bill_date: billDate, amount },
      });
    }

    if (selectedBillIds.length === 0 && selectedPurchaseIds.length === 0) {
      return apiError(
        "Select at least one bill or bought product, or add a bill for the chosen date.",
        400
      );
    }

    const bills: (Bill & { effective_paid_by?: string | null })[] =
      selectedBillIds.length > 0
        ? (db
            .prepare(
              `SELECT b.*, COALESCE(b.paid_by, e.paid_by) AS effective_paid_by
               FROM bills b
               LEFT JOIN expenses e ON e.id = b.expense_id
               WHERE b.room_id = ? AND b.id IN (${selectedBillIds
                .map(() => "?")
                .join(",")})`
            )
            .all(roomId, ...selectedBillIds) as unknown as (Bill & {
            effective_paid_by?: string | null;
          })[])
        : [];

    const purchases: Purchase[] =
      selectedPurchaseIds.length > 0
        ? (db
            .prepare(
              `SELECT * FROM purchases WHERE room_id = ? AND id IN (${selectedPurchaseIds
                .map(() => "?")
                .join(",")})`
            )
            .all(roomId, ...selectedPurchaseIds) as unknown as Purchase[])
        : [];

    if (bills.length === 0 && purchases.length === 0) {
      return apiError("No matching bills or bought products found for the selected date.", 404);
    }

    const totalAmount = roundMoney(
      bills.reduce((acc, b) => acc + Number(b.amount), 0) +
        purchases.reduce((acc, p) => acc + Number(p.actual_price), 0)
    );
    const splits = calculateExpenseSplits(
      totalAmount,
      "equal",
      memberIds.map((uid) => ({ userId: uid }))
    );

    const sessionId = randomUUID();
    const itemLabels = [
      ...bills.map((b) => b.title),
      ...purchases.map((p) => p.item_name),
    ];
    const title =
      String(body.title ?? "").trim() ||
      `Bills & Products for ${billDate} (${itemLabels.join(", ")})`;

    const itemsSnapshot = buildSplitItemsSnapshot(
      roomId,
      bills.map((b) => b.id),
      purchases.map((p) => p.id)
    );

    db.prepare(`
      INSERT INTO bill_split_sessions (id, room_id, title, bill_date, bill_ids, purchase_ids, items_snapshot, total_amount, auto_delete_on_all_paid, is_settled, status, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?)
    `).run(
      sessionId,
      roomId,
      title,
      billDate,
      JSON.stringify(bills.map((b) => b.id)),
      JSON.stringify(purchases.map((p) => p.id)),
      JSON.stringify(itemsSnapshot),
      totalAmount,
      ctx.userId,
      now
    );

    const paidByMemberMap = new Map<string, number>();
    for (const b of bills) {
      if (b.effective_paid_by) {
        paidByMemberMap.set(
          b.effective_paid_by,
          roundMoney((paidByMemberMap.get(b.effective_paid_by) ?? 0) + Number(b.amount))
        );
      }
    }
    for (const p of purchases) {
      paidByMemberMap.set(
        p.purchased_by,
        roundMoney((paidByMemberMap.get(p.purchased_by) ?? 0) + Number(p.actual_price))
      );
    }

    const insertMember = db.prepare(`
      INSERT INTO bill_split_members (id, session_id, user_id, paid_amount, share_amount, paid_status)
      VALUES (?, ?, ?, ?, ?, 'unpaid')
    `);
    for (const s of splits) {
      insertMember.run(
        randomUUID(),
        sessionId,
        s.user_id,
        roundMoney(paidByMemberMap.get(s.user_id) ?? 0),
        s.share_amount
      );
    }

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "CREATE",
      entityType: "bill_split_session",
      entityId: sessionId,
      summary: `Created date bill split for ${billDate} totaling ₹${totalAmount} across ${splits.length} member(s)`,
      newValues: {
        bill_date: billDate,
        bill_ids: bills.map((b) => b.id),
        purchase_ids: purchases.map((p) => p.id),
        total_amount: totalAmount,
      },
    });

    const sessions = hydrateSessions(roomId);
    const created = sessions.find((s) => s.id === sessionId);
    await persistDb();
    return apiOk({ session: created }, 201);
  } catch (err) {
    console.error("Create date bill split error:", err);
    return apiError("Failed to create date bill split.", 500);
  }
}
