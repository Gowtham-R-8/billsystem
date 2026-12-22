"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Users,
  Receipt,
  ShoppingCart,
  Calculator,
  ShoppingBag,
  Plus,
  CheckCircle2,
  ExternalLink,
  ArrowRight,
  Undo2,
  Calendar,
  X,
  Trash2,
} from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ReceiptUpload } from "@/components/ui/ReceiptUpload";
import { DateBillSplitter } from "@/components/features/DateBillSplitter";
import {
  calculateExpenseSplits,
  calculateWhoPaysWhom,
  formatCurrency,
  roundMoney,
} from "@/lib/calculations";
import type { Bill, BillType } from "@/types/database";

const BILL_TYPES: BillType[] = [
  "Room rent",
  "Electricity",
  "Water",
  "Wi-Fi",
  "Cooking gas",
  "Other",
];

interface AdminDashData {
  empty?: boolean;
  room: { id: string; name: string } | null;
  adminMetrics: {
    roomMemberCount: number;
    totalExpenses: number;
    totalShoppingSpent: number;
    currentMonthExpenses: number;
  };
  allApprovedExpenses?: {
    id: string;
    title: string;
    amount: number;
    paid_by: string;
    expense_date: string;
    description: string | null;
  }[];
  charts: {
    memberComparison: {
      user_id: string;
      name: string;
      user_id_code: string;
      paidDirect: number;
      shoppingSpent: number;
      purchasedItems: {
        id: string;
        item_name: string;
        category: string;
        quantity: number;
        unit: string;
        actual_price: number;
        purchased_at: string;
      }[];
    }[];
  };
}

interface SplitSettlementRow {
  id: string;
  split_source: "expenses" | "shopping";
  from_user_id: string;
  to_user_id: string;
  from_name: string;
  to_name: string;
  amount: number;
  settled_at: string;
}

export default function AdminBillsPortalPage() {
  const { activeRoomId, realtimeTick } = useApp();
  const [data, setData] = useState<AdminDashData | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [settlements, setSettlements] = useState<SplitSettlementRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [splitSource, setSplitSource] = useState<"expenses" | "shopping" | "custom">(
    "expenses"
  );
  const [selectedSpecificDate, setSelectedSpecificDate] = useState<string | null>(
    null
  );
  const [customSplitAmount, setCustomSplitAmount] = useState("");
  const [excludedMemberIds, setExcludedMemberIds] = useState<string[]>([]);

  // Add Bill form state
  const [showAddBill, setShowAddBill] = useState(false);
  const [billType, setBillType] = useState<BillType>("Room rent");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [billingMonth, setBillingMonth] = useState(
    new Date().toISOString().slice(0, 7)
  );
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<"unpaid" | "paid">("unpaid");
  const [billPaidBy, setBillPaidBy] = useState("");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [billError, setBillError] = useState<string | null>(null);

  const [preselectBill, setPreselectBill] = useState<{
    id: string;
    due_date: string;
    key: number;
  } | null>(null);

  const [removeConfirm, setRemoveConfirm] = useState<
    | { kind: "date_products" }
    | { kind: "single_bill"; id: string; label: string }
    | { kind: "single_product"; id: string; label: string }
    | null
  >(null);
  const [removeDate, setRemoveDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  });
  const [removing, setRemoving] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const q = activeRoomId ? `?roomId=${activeRoomId}` : "";
      const dashRes = await fetch(`/api/dashboard${q}`, { cache: "no-store" });
      if (dashRes.ok) {
        const dashJson = await dashRes.json();
        setData(dashJson);
        const targetRoomId = activeRoomId ?? dashJson?.room?.id;
        if (targetRoomId) {
          const [billRes, setRes] = await Promise.all([
            fetch(`/api/bills?roomId=${targetRoomId}`, { cache: "no-store" }),
            fetch(`/api/settlements?roomId=${targetRoomId}`, { cache: "no-store" }),
          ]);
          if (billRes.ok) {
            const billJson = await billRes.json();
            setBills(billJson.bills ?? []);
          }
          if (setRes.ok) {
            const setJson = await setRes.json();
            setSettlements(setJson.settlements ?? []);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [activeRoomId]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadAll();
    });
    return () => cancelAnimationFrame(id);
  }, [loadAll, realtimeTick]);

  async function handleCreateBill(e: React.FormEvent) {
    const roomId = activeRoomId ?? data?.room?.id;
    e.preventDefault();
    if (!roomId) return;
    setSubmitting(true);
    setBillError(null);
    try {
      const res = await fetch("/api/bills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: roomId,
          bill_type: billType,
          title,
          amount: Number(amount),
          billing_month: billingMonth,
          due_date: dueDate,
          status,
          paid_by: billPaidBy || null,
          funded_from: "personal_split",
          receipt_url: receiptUrl || null,
          notes: notes || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBillError(json.error ?? "Failed to save bill.");
      } else {
        setShowAddBill(false);
        setTitle("");
        setAmount("");
        setNotes("");
        setBillPaidBy("");
        setReceiptUrl("");
        await loadAll();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function markBillPaid(billId: string) {
    const res = await fetch(`/api/bills/${billId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "paid" }),
    });
    if (res.ok) await loadAll();
  }

  async function handleMarkTransferPaid(transfer: {
    fromUserId: string;
    toUserId: string;
    amount: number;
  }) {
    const roomId = activeRoomId ?? data?.room?.id;
    if (!roomId || splitSource === "custom") return;
    const res = await fetch("/api/settlements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        room_id: roomId,
        split_source: splitSource,
        from_user_id: transfer.fromUserId,
        to_user_id: transfer.toUserId,
        amount: transfer.amount,
      }),
    });
    if (res.ok) await loadAll();
  }

  async function handleUndoSettlement(id: string) {
    const res = await fetch(`/api/settlements?id=${id}`, { method: "DELETE" });
    if (res.ok) await loadAll();
  }

  async function handleConfirmRemove() {
    const roomId = activeRoomId ?? data?.room?.id;
    if (!removeConfirm || !roomId) return;
    setRemoving(true);
    try {
      let res: Response;
      if (removeConfirm.kind === "date_products") {
        if (!removeDate) return;
        res = await fetch(
          `/api/shopping?roomId=${roomId}&date=${encodeURIComponent(removeDate)}`,
          { method: "DELETE" }
        );
      } else if (removeConfirm.kind === "single_bill") {
        res = await fetch(`/api/bills/${removeConfirm.id}`, { method: "DELETE" });
      } else {
        res = await fetch(`/api/shopping/${removeConfirm.id}`, { method: "DELETE" });
      }
      if (res.ok) {
        setRemoveConfirm(null);
        await loadAll();
      }
    } finally {
      setRemoving(false);
    }
  }

  if (loading || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading Admin Bills Portal...
      </div>
    );
  }

  if (data.empty || !data.room) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-lg font-bold">No Room Found</h2>
        <p className="mt-2 text-sm text-slate-500">
          Assign users to a room in Users Management to start tracking bills.
        </p>
      </div>
    );
  }

  const m = data.adminMetrics;
  const membersList = data.charts.memberComparison;
  const approvedExpenses = data.allApprovedExpenses ?? [];

  const dateBillsForSelected = selectedSpecificDate
    ? bills.filter(
        (b) =>
          b.due_date === selectedSpecificDate ||
          b.paid_date === selectedSpecificDate ||
          b.created_at.slice(0, 10) === selectedSpecificDate
      )
    : [];
  const unlinkedDateBills = dateBillsForSelected.filter((b) => !b.expense_id);
  const dateExpensesForSelected = selectedSpecificDate
    ? approvedExpenses.filter((e) => e.expense_date === selectedSpecificDate)
    : [];

  const dateMembersList = membersList.map((mem) => {
    const datePurchasedItems = selectedSpecificDate
      ? mem.purchasedItems.filter(
          (item) => item.purchased_at.slice(0, 10) === selectedSpecificDate
        )
      : [];
    const dateShoppingSpent = roundMoney(
      datePurchasedItems.reduce((acc, item) => acc + Number(item.actual_price), 0)
    );
    const expensePaid = dateExpensesForSelected
      .filter((e) => e.paid_by === mem.user_id)
      .reduce((acc, e) => acc + Number(e.amount), 0);
    const unlinkedBillPaid = unlinkedDateBills
      .filter((b) => b.paid_by === mem.user_id)
      .reduce((acc, b) => acc + Number(b.amount), 0);
    const datePaidDirect = roundMoney(expensePaid + unlinkedBillPaid);
    return {
      ...mem,
      datePurchasedItems,
      dateShoppingSpent,
      datePaidDirect,
    };
  });

  const dateTotalRoomSpend = roundMoney(
    dateExpensesForSelected.reduce((acc, e) => acc + Number(e.amount), 0) +
      unlinkedDateBills.reduce((acc, b) => acc + Number(b.amount), 0)
  );
  const dateTotalShoppingSpent = roundMoney(
    dateMembersList.reduce((acc, mem) => acc + mem.dateShoppingSpent, 0)
  );

  const includedMembers = dateMembersList.filter(
    (mem) => !excludedMemberIds.includes(mem.user_id)
  );
  const splitBaseAmount =
    splitSource === "expenses"
      ? dateTotalRoomSpend
      : splitSource === "shopping"
      ? dateTotalShoppingSpent
      : Number(customSplitAmount) || 0;

  const calculatedSplitMap = new Map<string, number>();
  if (selectedSpecificDate && splitBaseAmount > 0 && includedMembers.length > 0) {
    try {
      const splits = calculateExpenseSplits(
        splitBaseAmount,
        "equal",
        includedMembers.map((mem) => ({ userId: mem.user_id }))
      );
      for (const s of splits) {
        calculatedSplitMap.set(s.user_id, s.share_amount);
      }
    } catch {
      // ignore invalid custom amount
    }
  }

  const activeSettlements =
    splitSource === "custom"
      ? []
      : settlements.filter((s) => s.split_source === splitSource);

  const pendingTransfers =
    !selectedSpecificDate || splitSource === "custom"
      ? []
      : calculateWhoPaysWhom(
          includedMembers.map((mem) => {
            const basePaid =
              splitSource === "shopping" ? mem.dateShoppingSpent : mem.datePaidDirect;
            const sent = activeSettlements
              .filter(
                (s) =>
                  s.from_user_id === mem.user_id &&
                  s.settled_at.slice(0, 10) === selectedSpecificDate
              )
              .reduce((acc, s) => acc + Number(s.amount), 0);
            const received = activeSettlements
              .filter(
                (s) =>
                  s.to_user_id === mem.user_id &&
                  s.settled_at.slice(0, 10) === selectedSpecificDate
              )
              .reduce((acc, s) => acc + Number(s.amount), 0);
            return {
              userId: mem.user_id,
              name: mem.name,
              paid: roundMoney(basePaid + sent - received),
              share: calculatedSplitMap.get(mem.user_id) ?? 0,
            };
          })
        );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Maintain Bills · {data.room.name}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Manage room bills, date bill splitting, per-person purchases, and settlement approvals
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowAddBill((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Add Bill
          </button>
          <Link
            href="/admin/users"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Users className="h-4 w-4" />
            Create User ID &amp; Password
          </Link>
          <button
            type="button"
            disabled={membersList.every((p) => p.purchasedItems.length === 0)}
            onClick={() => {
              if (selectedSpecificDate) {
                setRemoveDate(selectedSpecificDate);
              }
              setRemoveConfirm({ kind: "date_products" });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-45 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <Trash2 className="h-4 w-4" />
            Remove Products ({selectedSpecificDate ?? removeDate})
          </button>
        </div>
      </div>

      {/* 3 Focused KPIs */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          title="Total Amount Spent"
          value={formatCurrency(m.totalExpenses)}
          subtitle={`This month: ${formatCurrency(m.currentMonthExpenses)}`}
          icon={Receipt}
          tone="blue"
        />
        <StatCard
          title="Total Products Bought"
          value={formatCurrency(m.totalShoppingSpent)}
          subtitle="Recorded across roommates"
          icon={ShoppingCart}
          tone="emerald"
        />
        <StatCard
          title="Room Members"
          value={String(m.roomMemberCount)}
          subtitle={membersList.map((p) => p.name).join(", ")}
          icon={Users}
          tone="indigo"
        />
      </div>

      {/* Add Bill Form */}
      {showAddBill ? (
        <form
          onSubmit={handleCreateBill}
          className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-900/60 dark:bg-slate-900"
        >
          <h2 className="mb-4 text-base font-semibold">Add Room / Utility Bill</h2>
          {billError ? (
            <div className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {billError}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold">Bill Type</label>
              <select
                value={billType}
                onChange={(e) => setBillType(e.target.value as BillType)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {BILL_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Electricity Bill, Water Tanker"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Amount (₹)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Billing Month</label>
              <input
                type="month"
                required
                value={billingMonth}
                onChange={(e) => setBillingMonth(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Bill Date / Due Date</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as "unpaid" | "paid")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="unpaid">Unpaid</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Paid By</label>
              <select
                value={billPaidBy}
                onChange={(e) => setBillPaidBy(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Not Paid Yet / Room</option>
                {membersList.map((mem) => (
                  <option key={mem.user_id} value={mem.user_id}>
                    {mem.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional bill notes"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="sm:col-span-3">
              <ReceiptUpload folder="bills" value={receiptUrl} onChange={setReceiptUrl} />
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddBill(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              {submitting ? "Saving..." : "Save Bill"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Admin Date Bill Splitter Calculator & View Details */}
      <div id="bill-splitter-calc">
        <DateBillSplitter
          onBillsChanged={loadAll}
          onDateSelected={(dt) => {
            setSelectedSpecificDate(dt);
            if (dt) setRemoveDate(dt);
          }}
          preselectBill={preselectBill}
        />
      </div>

      {/* Existing Bills Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Existing Room Bills ({bills.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Paid By</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {bills.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No bills remaining.
                  </td>
                </tr>
              ) : (
                bills.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3 text-xs font-semibold">{b.bill_type}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                      {b.title}
                    </td>
                    <td className="px-4 py-3 text-xs">{b.due_date}</td>
                    <td className="px-4 py-3 font-semibold tabular-nums">
                      {formatCurrency(Number(b.amount))}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {b.paid_by_name ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={b.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSpecificDate(b.due_date);
                            setPreselectBill({
                              id: b.id,
                              due_date: b.due_date,
                              key: Date.now(),
                            });
                            document
                              .getElementById("bill-splitter-calc")
                              ?.scrollIntoView({ behavior: "smooth" });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300"
                        >
                          <Calculator className="h-3.5 w-3.5" /> Split Bill
                        </button>
                        {b.receipt_url ? (
                          <a
                            href={b.receipt_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
                          >
                            Receipt <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                        {b.status !== "paid" ? (
                          <button
                            type="button"
                            onClick={() => markBillPaid(b.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Mark Paid
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveConfirm({
                              kind: "single_bill",
                              id: b.id,
                              label: b.title,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                          title="Remove bill"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Total Spend Split + Each Person's Bought Items (Shown Only When a Specific Date Is Clicked) */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <Calculator className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Total Amount Split &amp; Per-Person Spending
                {selectedSpecificDate ? ` · ${selectedSpecificDate}` : ""}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {selectedSpecificDate
                  ? `Showing bills & products only for ${selectedSpecificDate}, split across selected members`
                  : "Click a specific date bill above or choose a date here to view that day's split and Who Pays Whom"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
              <Calendar className="h-3.5 w-3.5 text-indigo-600" />
              <input
                type="date"
                value={selectedSpecificDate ?? ""}
                onChange={(e) => setSelectedSpecificDate(e.target.value || null)}
                className="bg-transparent outline-none"
              />
            </label>

            {selectedSpecificDate ? (
              <>
                <select
                  value={splitSource}
                  onChange={(e) =>
                    setSplitSource(e.target.value as "expenses" | "shopping" | "custom")
                  }
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="expenses">
                    Date Room Spend ({formatCurrency(dateTotalRoomSpend)})
                  </option>
                  <option value="shopping">
                    Date Products Bought ({formatCurrency(dateTotalShoppingSpent)})
                  </option>
                  <option value="custom">Custom Amount to Split</option>
                </select>

                {splitSource === "custom" ? (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={customSplitAmount}
                    onChange={(e) => setCustomSplitAmount(e.target.value)}
                    placeholder="Enter ₹ amount"
                    className="w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                ) : null}

                <button
                  type="button"
                  onClick={() => setSelectedSpecificDate(null)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  title="Close specific date view"
                >
                  <X className="h-3.5 w-3.5" /> Clear Date
                </button>
              </>
            ) : null}
          </div>
        </div>

        {selectedSpecificDate ? (
          <>
            <div className="mt-4 overflow-x-auto border-t border-slate-200 pt-4 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/70 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
                  <tr>
                    <th className="px-4 py-2.5">Include</th>
                    <th className="px-4 py-2.5">Person</th>
                    <th className="px-4 py-2.5">Items Bought ({selectedSpecificDate})</th>
                    <th className="px-4 py-2.5">Products Spend</th>
                    <th className="px-4 py-2.5">Total Spent on Date</th>
                    <th className="px-4 py-2.5">
                      Split Share ({formatCurrency(splitBaseAmount)} ÷ {includedMembers.length || 1})
                    </th>
                    <th className="px-4 py-2.5 text-right">Paid − Split (Net Balance)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dateMembersList.map((row) => {
                    const isIncluded = !excludedMemberIds.includes(row.user_id);
                    const splitShare = calculatedSplitMap.get(row.user_id) ?? 0;
                    const netDiff =
                      splitSource === "shopping"
                        ? roundMoney(row.dateShoppingSpent - splitShare)
                        : roundMoney(row.datePaidDirect - splitShare);

                    return (
                      <tr key={row.user_id}>
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={isIncluded}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setExcludedMemberIds((prev) =>
                                  prev.filter((id) => id !== row.user_id)
                                );
                              } else {
                                setExcludedMemberIds((prev) => [...prev, row.user_id]);
                              }
                            }}
                          />
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          {row.name}{" "}
                          <span className="font-mono text-[10px] text-slate-400">
                            {row.user_id_code}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {row.datePurchasedItems.length} item
                          {row.datePurchasedItems.length === 1 ? "" : "s"}
                        </td>
                        <td className="px-4 py-3 font-medium tabular-nums">
                          {formatCurrency(row.dateShoppingSpent)}
                        </td>
                        <td className="px-4 py-3 font-bold text-slate-900 tabular-nums dark:text-white">
                          {formatCurrency(row.datePaidDirect)}
                        </td>
                        <td className="px-4 py-3 font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                          {isIncluded ? formatCurrency(splitShare) : "Excluded"}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">
                          {splitSource === "custom" ? (
                            <span className="text-slate-500">
                              {isIncluded ? `Pay ${formatCurrency(splitShare)}` : "—"}
                            </span>
                          ) : netDiff >= 0 ? (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              +{formatCurrency(netDiff)} (Gets back)
                            </span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400">
                              {formatCurrency(netDiff)} (To pay)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Person-to-Person Split Payment to Product Payer (Table Format) */}
            {splitSource !== "custom" ? (
              <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Who Pays Whom ({selectedSpecificDate} · Split Amount → Product / Bill Payer)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Shows each roommate&apos;s remaining split payment for {selectedSpecificDate} to the person who paid for the product (after subtracting the payer&apos;s own split share)
                </p>

                <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50/70 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
                      <tr>
                        <th className="px-4 py-2.5">Who Gives Money (From)</th>
                        <th className="px-4 py-2.5">To (Paid for Product / Bill)</th>
                        <th className="px-4 py-2.5">Split Amount to Give</th>
                        <th className="px-4 py-2.5">Payer Net (Paid − Split)</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pendingTransfers.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-4 text-center font-semibold text-emerald-700 dark:text-emerald-400"
                          >
                            All split amounts for {selectedSpecificDate} are settled!
                          </td>
                        </tr>
                      ) : (
                        pendingTransfers.map((t) => {
                          const payer = includedMembers.find(
                            (mem) => mem.user_id === t.toUserId
                          );
                          const payerPaid = payer
                            ? splitSource === "shopping"
                              ? payer.dateShoppingSpent
                              : payer.datePaidDirect
                            : 0;
                          const payerShare = calculatedSplitMap.get(t.toUserId) ?? 0;
                          const payerNet = roundMoney(payerPaid - payerShare);
                          return (
                            <tr key={`${t.fromUserId}-${t.toUserId}`}>
                              <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                                {t.fromName}
                              </td>
                              <td className="px-4 py-3 font-semibold text-emerald-700 dark:text-emerald-400">
                                <span className="inline-flex items-center gap-1.5">
                                  <ArrowRight className="h-3.5 w-3.5 text-amber-600" />
                                  {t.toName}
                                </span>
                              </td>
                              <td className="px-4 py-3 font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                                {formatCurrency(t.amount)}
                              </td>
                              <td className="px-4 py-3 text-slate-500 tabular-nums">
                                {formatCurrency(payerPaid)} − {formatCurrency(payerShare)} ={" "}
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  +{formatCurrency(payerNet)}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleMarkTransferPaid(t)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Mark Paid
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {activeSettlements.filter(
                  (s) => s.settled_at.slice(0, 10) === selectedSpecificDate
                ).length > 0 ? (
                  <div className="mt-4 space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Paid Split Settlements ({selectedSpecificDate})
                    </p>
                    <div className="overflow-x-auto rounded-xl border border-emerald-200 dark:border-emerald-900/60">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-emerald-200 bg-emerald-50/70 uppercase text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                          <tr>
                            <th className="px-4 py-2">From</th>
                            <th className="px-4 py-2">To</th>
                            <th className="px-4 py-2">Paid Amount</th>
                            <th className="px-4 py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-emerald-100 dark:divide-emerald-950/40">
                          {activeSettlements
                            .filter(
                              (s) => s.settled_at.slice(0, 10) === selectedSpecificDate
                            )
                            .map((s) => (
                              <tr key={s.id}>
                                <td className="px-4 py-2 font-semibold">{s.from_name}</td>
                                <td className="px-4 py-2 font-semibold text-emerald-700 dark:text-emerald-400">
                                  {s.to_name}
                                </td>
                                <td className="px-4 py-2 font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                                  {formatCurrency(Number(s.amount))}
                                </td>
                                <td className="px-4 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleUndoSettlement(s.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                                    title="Undo payment"
                                  >
                                    <Undo2 className="h-3 w-3" /> Undo
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {/* Each Person's Bought Items & Total Spent Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        {membersList.map((person) => (
          <div
            key={person.user_id}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {person.name.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {person.name}
                  </h3>
                  <p className="font-mono text-[11px] text-slate-400">
                    {person.user_id_code}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Total Spent
                </p>
                <p className="text-base font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                  {formatCurrency(person.paidDirect)}
                </p>
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300">
                  <ShoppingBag className="h-3.5 w-3.5 text-emerald-600" />
                  Items Bought ({person.purchasedItems.length})
                </span>
                <span className="font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCurrency(person.shoppingSpent)}
                </span>
              </div>

              {person.purchasedItems.length === 0 ? (
                <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-400 dark:bg-slate-800/50">
                  No products bought yet.
                </p>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {person.purchasedItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-800 dark:text-slate-200">
                          {item.item_name}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {new Date(item.purchased_at).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                          })}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                          {formatCurrency(item.actual_price)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveConfirm({
                              kind: "single_product",
                              id: item.id,
                              label: item.item_name,
                            })
                          }
                          className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40"
                          title="Remove product"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(removeConfirm)}
        title={
          removeConfirm?.kind === "date_products"
            ? `Remove Products for ${removeDate}`
            : removeConfirm?.kind === "single_bill"
            ? `Remove Bill "${removeConfirm.label}"`
            : removeConfirm?.kind === "single_product"
            ? `Remove Product "${removeConfirm.label}"`
            : ""
        }
        description={
          removeConfirm?.kind === "date_products"
            ? `Only bought products on ${removeDate} will be removed. Products from other dates and room bills will stay untouched.`
            : removeConfirm
            ? `Remove "${removeConfirm.label}" permanently from this room?`
            : ""
        }
        confirmLabel="Remove"
        variant="danger"
        loading={removing}
        onConfirm={handleConfirmRemove}
        onCancel={() => setRemoveConfirm(null)}
      >
        {removeConfirm?.kind === "date_products" ? (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/60">
            <label className="block font-semibold text-slate-700 dark:text-slate-200">
              Select Date to Remove Products
            </label>
            <input
              type="date"
              value={removeDate}
              onChange={(e) => setRemoveDate(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold outline-none dark:border-slate-700 dark:bg-slate-900"
            />
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {(() => {
                const countForDate = membersList.reduce(
                  (acc, mem) =>
                    acc +
                    mem.purchasedItems.filter(
                      (i) => i.purchased_at.slice(0, 10) === removeDate
                    ).length,
                  0
                );
                return `${countForDate} product(s) found on ${removeDate}.`;
              })()}
            </p>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
