"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Calendar,
  Calculator,
  Plus,
  CheckCircle2,
  Trash2,
  ArrowRight,
  Eye,
  EyeOff,
  History,
} from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  calculateExpenseSplits,
  calculateWhoPaysWhom,
  formatCurrency,
  roundMoney,
} from "@/lib/calculations";
import type { Bill, BillType, Purchase } from "@/types/database";

const BILL_TYPES: BillType[] = [
  "Room rent",
  "Electricity",
  "Water",
  "Wi-Fi",
  "Cooking gas",
  "Other",
];

type PurchaseWithBuyer = Purchase & { purchased_by_name?: string | null };

interface SplitMemberRow {
  id: string;
  user_id: string;
  full_name: string;
  user_id_code: string;
  paid_amount: number;
  share_amount: number;
  paid_status: "unpaid" | "paid";
}

interface SplitItemSnapshot {
  kind: "bill" | "purchase";
  id: string;
  title: string;
  category: string;
  amount: number;
  paid_by_name: string | null;
  item_date: string;
}

interface BillSplitSession {
  id: string;
  title: string;
  bill_date: string;
  bill_ids: string[];
  purchase_ids: string[];
  items_snapshot: SplitItemSnapshot[];
  total_amount: number;
  is_settled?: boolean;
  settled_at?: string | null;
  status: string;
  members: SplitMemberRow[];
}

function SessionBreakdownTables({
  session,
  allowApproval,
  showItems,
  onTogglePaid,
}: {
  session: BillSplitSession;
  allowApproval: boolean;
  showItems: boolean;
  onTogglePaid?: (
    session: BillSplitSession,
    userId: string,
    nextStatus: "paid" | "unpaid"
  ) => void;
}) {
  const sessionTransfers = calculateWhoPaysWhom(
    session.members.map((m) => ({
      userId: m.user_id,
      name: m.full_name,
      paid: Number(m.paid_amount ?? 0),
      share: Number(m.share_amount),
    }))
  );

  return (
    <div className="space-y-3">
      {showItems && (session.items_snapshot ?? []).length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-700 dark:bg-slate-800/70">
              <tr>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Bill / Product</th>
                <th className="px-3 py-2">Paid By</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {session.items_snapshot.map((item) => (
                <tr key={`${item.kind}-${item.id}`}>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.kind === "purchase"
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                          : "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                      }`}
                    >
                      {item.kind === "purchase" ? "Bought Product" : "Bill"}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">
                    {item.title}{" "}
                    <span className="font-normal text-slate-400">({item.category})</span>
                  </td>
                  <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                    {item.paid_by_name ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-500">{item.item_date}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums">
                    {formatCurrency(Number(item.amount))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Per-Person Paid, Split, Paid - Split & Approval Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-700 dark:bg-slate-800/70">
            <tr>
              <th className="px-3 py-2">Person</th>
              <th className="px-3 py-2">Paid on Date</th>
              <th className="px-3 py-2">Split Share</th>
              <th className="px-3 py-2">Paid − Split</th>
              <th className="px-3 py-2">Status</th>
              {allowApproval ? <th className="px-3 py-2 text-right">Approval</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {session.members.map((m) => {
              const paidAmt = Number(m.paid_amount ?? 0);
              const shareAmt = Number(m.share_amount);
              const netAmt = roundMoney(paidAmt - shareAmt);
              return (
                <tr key={m.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">
                    {m.full_name}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{formatCurrency(paidAmt)}</td>
                  <td className="px-3 py-2 font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                    {formatCurrency(shareAmt)}
                  </td>
                  <td className="px-3 py-2 font-semibold tabular-nums">
                    {netAmt > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        +{formatCurrency(netAmt)}
                      </span>
                    ) : netAmt < 0 ? (
                      <span className="text-rose-600 dark:text-rose-400">
                        {formatCurrency(netAmt)}
                      </span>
                    ) : (
                      <span className="text-slate-500">₹0.00</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge status={m.paid_status} />
                  </td>
                  {allowApproval && onTogglePaid ? (
                    <td className="px-3 py-2 text-right">
                      {m.paid_status === "unpaid" ? (
                        <button
                          type="button"
                          onClick={() => onTogglePaid(session, m.user_id, "paid")}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Approve Paid
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onTogglePaid(session, m.user_id, "unpaid")}
                          className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-50 dark:border-slate-700"
                        >
                          Undo
                        </button>
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Who Gives Money to Whom Table */}
      {sessionTransfers.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-amber-200 bg-white dark:border-amber-900/50 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-amber-200 bg-amber-50/70 uppercase text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              <tr>
                <th className="px-3 py-2">Who Gives Money</th>
                <th className="px-3 py-2">To (Paid for Product / Bill)</th>
                <th className="px-3 py-2">Split Amount to Give</th>
                <th className="px-3 py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sessionTransfers.map((t) => {
                const debtor = session.members.find((m) => m.user_id === t.fromUserId);
                return (
                  <tr key={`${t.fromUserId}-${t.toUserId}`}>
                    <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">
                      {t.fromName}
                    </td>
                    <td className="px-3 py-2 font-semibold text-emerald-700 dark:text-emerald-400">
                      <span className="inline-flex items-center gap-1">
                        <ArrowRight className="h-3 w-3 text-amber-600" />
                        {t.toName}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                      {formatCurrency(t.amount)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <StatusBadge status={debtor?.paid_status ?? "unpaid"} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function DateBillSplitter({
  onBillsChanged,
  onDateSelected,
  preselectBill,
}: {
  onBillsChanged?: () => void;
  onDateSelected?: (date: string | null) => void;
  preselectBill?: { id: string; due_date: string; key: number } | null;
}) {
  const { activeRoomId, realtimeTick } = useApp();

  const [selectedDate, setSelectedDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [showAllDates, setShowAllDates] = useState(false);
  const [allBills, setAllBills] = useState<Bill[]>([]);
  const [dateBills, setDateBills] = useState<Bill[]>([]);
  const [allPurchases, setAllPurchases] = useState<PurchaseWithBuyer[]>([]);
  const [datePurchases, setDatePurchases] = useState<PurchaseWithBuyer[]>([]);
  const [members, setMembers] = useState<
    { user_id: string; full_name: string; user_id_code: string }[]
  >([]);
  const [sessions, setSessions] = useState<BillSplitSession[]>([]);
  const [settledSessions, setSettledSessions] = useState<BillSplitSession[]>([]);
  const [historyDateFilter, setHistoryDateFilter] = useState<string>("all");
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<string[]>([]);
  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [selectedPurchaseIds, setSelectedPurchaseIds] = useState<string[]>([]);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  // Quick add chosen-date bill
  const [addNewBill, setAddNewBill] = useState(false);
  const [newBillType, setNewBillType] = useState<BillType>("Electricity");
  const [newBillTitle, setNewBillTitle] = useState("");
  const [newBillAmount, setNewBillAmount] = useState("");
  const [newBillPaidBy, setNewBillPaidBy] = useState("");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmRemoveDateProducts, setConfirmRemoveDateProducts] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!activeRoomId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/bill-splits?roomId=${activeRoomId}&date=${selectedDate}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to load bill splitter.");
      } else {
        setAllBills(json.allBills ?? []);
        setDateBills(json.dateBills ?? []);
        setAllPurchases(json.allPurchases ?? []);
        setDatePurchases(json.datePurchases ?? []);
        const mems = json.members ?? [];
        setMembers(mems);
        setSessions(json.sessions ?? []);
        setSettledSessions(json.settledSessions ?? []);
        setSelectedMemberIds((prev) =>
          prev.length > 0 ? prev : mems.map((m: { user_id: string }) => m.user_id)
        );
      }
    } catch {
      setError("Network error loading date bill splitter.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, selectedDate]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData, realtimeTick]);

  useEffect(() => {
    if (!preselectBill) return;
    const id = requestAnimationFrame(() => {
      setSelectedDate(preselectBill.due_date);
      setShowAllDates(false);
      setSelectedBillIds([preselectBill.id]);
      setSelectedPurchaseIds([]);
    });
    return () => cancelAnimationFrame(id);
  }, [preselectBill]);

  const visibleBills = showAllDates ? allBills : dateBills;
  const visiblePurchases = showAllDates ? allPurchases : datePurchases;

  const chosenBillsTotal = visibleBills
    .filter((b) => selectedBillIds.includes(b.id))
    .reduce((acc, b) => acc + Number(b.amount), 0);

  const chosenPurchasesTotal = visiblePurchases
    .filter((p) => selectedPurchaseIds.includes(p.id))
    .reduce((acc, p) => acc + Number(p.actual_price), 0);

  const newBillNum = addNewBill ? Number(newBillAmount) || 0 : 0;
  const totalToSplit = chosenBillsTotal + chosenPurchasesTotal + newBillNum;

  const hasExplicitSelection =
    selectedBillIds.length > 0 ||
    selectedPurchaseIds.length > 0 ||
    (addNewBill && newBillNum > 0);

  const summaryBills = hasExplicitSelection
    ? visibleBills.filter((b) => selectedBillIds.includes(b.id))
    : visibleBills;
  const summaryPurchases = hasExplicitSelection
    ? visiblePurchases.filter((p) => selectedPurchaseIds.includes(p.id))
    : visiblePurchases;
  const summaryTotal = roundMoney(
    summaryBills.reduce((acc, b) => acc + Number(b.amount), 0) +
      summaryPurchases.reduce((acc, p) => acc + Number(p.actual_price), 0) +
      (addNewBill && newBillNum > 0 ? newBillNum : 0)
  );

  let splitPreview: { user_id: string; share_amount: number }[] = [];
  if (totalToSplit > 0 && selectedMemberIds.length > 0) {
    try {
      splitPreview = calculateExpenseSplits(
        totalToSplit,
        "equal",
        selectedMemberIds.map((uid) => ({ userId: uid }))
      );
    } catch {
      splitPreview = [];
    }
  }

  let summarySplits: { user_id: string; share_amount: number }[] = [];
  if (summaryTotal > 0 && selectedMemberIds.length > 0) {
    try {
      summarySplits = calculateExpenseSplits(
        summaryTotal,
        "equal",
        selectedMemberIds.map((uid) => ({ userId: uid }))
      );
    } catch {
      summarySplits = [];
    }
  }

  const dayMemberBreakdown = members
    .filter((m) => selectedMemberIds.includes(m.user_id))
    .map((m) => {
      const billPaid = summaryBills
        .filter((b) => b.paid_by === m.user_id)
        .reduce((acc, b) => acc + Number(b.amount), 0);
      const productPaid = summaryPurchases
        .filter((p) => p.purchased_by === m.user_id)
        .reduce((acc, p) => acc + Number(p.actual_price), 0);
      const extraBillPaid =
        addNewBill && newBillNum > 0 && newBillPaidBy === m.user_id ? newBillNum : 0;
      const paid = roundMoney(billPaid + productPaid + extraBillPaid);
      const share =
        summarySplits.find((s) => s.user_id === m.user_id)?.share_amount ?? 0;
      const net = roundMoney(paid - share);
      return {
        userId: m.user_id,
        name: m.full_name,
        user_id_code: m.user_id_code,
        paid,
        share,
        net,
      };
    });

  const dayTransfers = calculateWhoPaysWhom(
    dayMemberBreakdown.map((d) => ({
      userId: d.userId,
      name: d.name,
      paid: d.paid,
      share: d.share,
    }))
  );

  async function handleCreateSplit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId) return;
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/bill-splits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: activeRoomId,
          bill_date: selectedDate,
          bill_ids: selectedBillIds,
          purchase_ids: selectedPurchaseIds,
          member_ids: selectedMemberIds,
          auto_delete_on_all_paid: true,
          ...(addNewBill && newBillTitle.trim() && newBillNum > 0
            ? {
                new_bill: {
                  bill_type: newBillType,
                  title: newBillTitle.trim(),
                  amount: newBillNum,
                  paid_by: newBillPaidBy || null,
                },
              }
            : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to create date bill split.");
        return;
      }
      setSelectedBillIds([]);
      setSelectedPurchaseIds([]);
      setNewBillTitle("");
      setNewBillAmount("");
      setNewBillPaidBy("");
      setAddNewBill(false);
      setMessage(
        "Date bill split created! Approve each user's Paid status below; once all are Paid, it will automatically save into Date View Details."
      );
      await loadData();
      onBillsChanged?.();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleMemberPaid(
    session: BillSplitSession,
    userId: string,
    nextStatus: "paid" | "unpaid"
  ) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/bill-splits/${session.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "approve_member",
        user_id: userId,
        paid_status: nextStatus,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? "Failed to update paid status.");
      return;
    }

    if (json.storedInHistory) {
      setMessage(
        `All members approved Paid! Stored "${session.title}" (${session.bill_date}) inside Date View Details below.`
      );
      setHistoryDateFilter(session.bill_date);
      setExpandedHistoryIds((prev) =>
        prev.includes(session.id) ? prev : [...prev, session.id]
      );
    }

    await loadData();
    onBillsChanged?.();
  }

  async function handleStoreSettledSession(session: BillSplitSession) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/bill-splits/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "store_settled" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to store settled bill in View Details.");
      } else {
        setMessage(
          `Stored "${session.title}" (${session.bill_date}) inside Date View Details below.`
        );
        setHistoryDateFilter(session.bill_date);
        setExpandedHistoryIds((prev) =>
          prev.includes(session.id) ? prev : [...prev, session.id]
        );
        await loadData();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelSession(sessionId: string) {
    await fetch(`/api/bill-splits/${sessionId}`, { method: "DELETE" });
    await loadData();
  }

  async function handleRemoveDateProducts() {
    if (!activeRoomId) return;
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/shopping?roomId=${activeRoomId}&date=${encodeURIComponent(selectedDate)}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to remove products for selected date.");
      } else {
        setConfirmRemoveDateProducts(false);
        setSelectedPurchaseIds([]);
        setMessage(
          `Removed ${json.deletedCount ?? 0} bought product(s) for ${selectedDate}.`
        );
        await loadData();
        onBillsChanged?.();
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeRoomId) return null;

  return (
    <div className="space-y-5 rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-xs dark:border-indigo-900/60 dark:bg-slate-900">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-indigo-600 p-2 text-white">
            <Calculator className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Admin Total Bill Splitter Calculator (Date Bills &amp; View Details)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Choose a bill date or bought products, split across roommates, approve each Paid status, and store settled bill details by date
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
            <Calendar className="h-3.5 w-3.5 text-indigo-600" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                const nextDate = e.target.value;
                setSelectedDate(nextDate);
                setShowAllDates(false);
                setSelectedBillIds([]);
                setSelectedPurchaseIds([]);
                setHistoryDateFilter(nextDate || "all");
                onDateSelected?.(nextDate || null);
              }}
              className="bg-transparent outline-none"
            />
          </label>

          <button
            type="button"
            onClick={() => {
              const nextShowAll = !showAllDates;
              setShowAllDates(nextShowAll);
              onDateSelected?.(nextShowAll ? null : selectedDate);
            }}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              !showAllDates
                ? "border-indigo-600 bg-indigo-600 text-white"
                : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            {showAllDates
              ? `Showing All Dates (${allBills.length + allPurchases.length})`
              : `Date Only: ${selectedDate} (${dateBills.length + datePurchases.length})`}
          </button>
        </div>
      </div>

      {message ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          {message}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Form: Select or Add Date Bills & Split */}
      <form onSubmit={handleCreateSplit} className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Left: Bills for selected date + optional inline Add Bill */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                1. Choose Bills &amp; Bought Products ({showAllDates ? "All Dates" : selectedDate})
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBillIds(
                      visibleBills.filter((b) => b.status !== "paid").map((b) => b.id)
                    );
                    setSelectedPurchaseIds(visiblePurchases.map((p) => p.id));
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  Select Unpaid
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBillIds(visibleBills.map((b) => b.id));
                    setSelectedPurchaseIds(visiblePurchases.map((p) => p.id));
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  Select All
                </button>
                {selectedBillIds.length > 0 || selectedPurchaseIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBillIds([]);
                      setSelectedPurchaseIds([]);
                    }}
                    className="rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 hover:underline"
                  >
                    Clear
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setAddNewBill((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950 dark:text-indigo-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {addNewBill ? "Hide New Bill" : "Add Bill for This Date"}
                </button>
                {!showAllDates && datePurchases.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveDateProducts(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove {selectedDate} Products
                  </button>
                ) : null}
              </div>
            </div>

            {addNewBill ? (
              <div className="mb-3 grid gap-2 rounded-xl border border-indigo-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4 dark:border-indigo-900 dark:bg-slate-900">
                <select
                  value={newBillType}
                  onChange={(e) => setNewBillType(e.target.value as BillType)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  {BILL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newBillTitle}
                  onChange={(e) => setNewBillTitle(e.target.value)}
                  placeholder="Bill title (e.g., Water)"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={newBillAmount}
                  onChange={(e) => setNewBillAmount(e.target.value)}
                  placeholder="Amount (₹)"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
                <select
                  value={newBillPaidBy}
                  onChange={(e) => setNewBillPaidBy(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Paid by: Unpaid / Not paid yet</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      Paid by: {m.full_name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="max-h-56 space-y-1.5 overflow-y-auto">
              {loading ? (
                <p className="py-4 text-center text-xs text-slate-400">
                  Loading bills and bought products...
                </p>
              ) : visibleBills.length === 0 && visiblePurchases.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No bills or bought products found for {selectedDate}. Click &ldquo;Add Bill for This Date&rdquo; or switch to &ldquo;Showing All&rdquo;.
                </p>
              ) : (
                <>
                  {visibleBills.map((b) => {
                    const checked = selectedBillIds.includes(b.id);
                    return (
                      <label
                        key={`bill-${b.id}`}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedBillIds((p) => [...p, b.id]);
                              } else {
                                setSelectedBillIds((p) => p.filter((x) => x !== b.id));
                              }
                            }}
                          />
                          <span>
                            <strong className="text-slate-900 dark:text-white">
                              {b.title}
                            </strong>{" "}
                            <span className="text-slate-400">
                              ({b.bill_type} · Due {b.due_date}
                              {b.paid_by_name ? ` · Paid by ${b.paid_by_name}` : ""})
                            </span>
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <StatusBadge status={b.status} />
                          <span className="font-bold tabular-nums">
                            {formatCurrency(Number(b.amount))}
                          </span>
                        </span>
                      </label>
                    );
                  })}

                  {visiblePurchases.map((p) => {
                    const checked = selectedPurchaseIds.includes(p.id);
                    const purchaseDate = p.purchased_at.slice(0, 10);
                    return (
                      <label
                        key={`purchase-${p.id}`}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-white px-3 py-2 text-xs dark:border-emerald-900/60 dark:bg-slate-900"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedPurchaseIds((prev) => [...prev, p.id]);
                              } else {
                                setSelectedPurchaseIds((prev) =>
                                  prev.filter((x) => x !== p.id)
                                );
                              }
                            }}
                          />
                          <span>
                            <strong className="text-slate-900 dark:text-white">
                              {p.item_name}
                            </strong>{" "}
                            <span className="text-slate-400">
                              (Paid by {p.purchased_by_name ?? "Member"} · {purchaseDate})
                            </span>
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            Bought Product
                          </span>
                          <span className="font-bold tabular-nums">
                            {formatCurrency(Number(p.actual_price))}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          {/* Right: Select Members & Live Split Preview */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
            <div>
              <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                2. Split Total Across Roommates
              </p>

              <div className="space-y-2">
                {members.map((m) => {
                  const checked = selectedMemberIds.includes(m.user_id);
                  const preview = splitPreview.find((s) => s.user_id === m.user_id);
                  return (
                    <label
                      key={m.user_id}
                      className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedMemberIds((p) => [...p, m.user_id]);
                            } else {
                              setSelectedMemberIds((p) =>
                                p.filter((x) => x !== m.user_id)
                              );
                            }
                          }}
                        />
                        <span>{m.full_name}</span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {m.user_id_code}
                        </span>
                      </span>
                      <span className="font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                        {checked && preview
                          ? formatCurrency(preview.share_amount)
                          : "—"}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-700">
              <div>
                <p className="text-[11px] uppercase text-slate-400">Selected Total</p>
                <p className="text-lg font-bold text-slate-900 tabular-nums dark:text-white">
                  {formatCurrency(totalToSplit)}
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting || totalToSplit <= 0 || selectedMemberIds.length === 0}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? "Creating Split..." : "Create Date Bill Split"}
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Particular Day Paid Amount, Split Share & Who Gives Money to Whom Tables */}
      {dayMemberBreakdown.length > 0 && summaryTotal > 0 ? (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Particular Day Summary ({showAllDates ? "All Dates" : selectedDate}) — Paid, Split &amp; Who Gives Whom
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {hasExplicitSelection
                  ? `Calculated from selected item(s) totaling ${formatCurrency(summaryTotal)}`
                  : `Showing all ${summaryBills.length + summaryPurchases.length} item(s) for ${
                      showAllDates ? "All Dates" : selectedDate
                    } totaling ${formatCurrency(summaryTotal)}`}
                {" · "}Subtracts the payer&apos;s own split share from the amount they paid.
              </p>
            </div>
          </div>

          {/* Table 1: Per-Person Paid on Particular Day & Net After Split */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-700 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3.5 py-2.5">Person</th>
                  <th className="px-3.5 py-2.5">
                    Total Paid ({showAllDates ? "All Dates" : selectedDate})
                  </th>
                  <th className="px-3.5 py-2.5">Split Amount</th>
                  <th className="px-3.5 py-2.5 text-right">
                    Paid − Split (Net Balance)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {dayMemberBreakdown.map((row) => (
                  <tr key={row.userId}>
                    <td className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white">
                      {row.name}{" "}
                      <span className="font-mono text-[10px] text-slate-400">
                        {row.user_id_code}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 font-bold tabular-nums text-slate-800 dark:text-slate-200">
                      {formatCurrency(row.paid)}
                    </td>
                    <td className="px-3.5 py-2.5 font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                      {formatCurrency(row.share)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold tabular-nums">
                      {row.net > 0 ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          +{formatCurrency(row.net)} (Gets back)
                        </span>
                      ) : row.net < 0 ? (
                        <span className="text-rose-600 dark:text-rose-400">
                          {formatCurrency(row.net)} (Has to give)
                        </span>
                      ) : (
                        <span className="text-slate-500">₹0.00 (Settled)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Table 2: Who Wants to Give Money to Whom */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-700 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3.5 py-2.5">Who Gives Money (From)</th>
                  <th className="px-3.5 py-2.5">To (Paid for Product / Bill)</th>
                  <th className="px-3.5 py-2.5">Split Amount to Give</th>
                  <th className="px-3.5 py-2.5 text-right">Paid − Split Calculation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {dayTransfers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3.5 py-3 text-center font-medium text-emerald-700 dark:text-emerald-400"
                    >
                      No transfers pending for this selection.
                    </td>
                  </tr>
                ) : (
                  dayTransfers.map((t) => {
                    const payer = dayMemberBreakdown.find((d) => d.userId === t.toUserId);
                    return (
                      <tr key={`${t.fromUserId}-${t.toUserId}`}>
                        <td className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white">
                          {t.fromName}
                        </td>
                        <td className="px-3.5 py-2.5 font-semibold text-emerald-700 dark:text-emerald-400">
                          <span className="inline-flex items-center gap-1.5">
                            <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
                            {t.toName}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {formatCurrency(t.amount)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right text-[11px] text-slate-500 tabular-nums">
                          {payer
                            ? `${payer.name} paid ${formatCurrency(payer.paid)} − ${formatCurrency(
                                payer.share
                              )} split = +${formatCurrency(payer.net)}`
                            : "—"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Active Date Bill Split Sessions & Paid Approval Checklist */}
      {sessions.length > 0 ? (
        <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            3. Approve Each User Paid Status (Saves to Date View Details Once All Are Paid)
          </h3>

          {sessions.map((s) => {
            const paidCount = s.members.filter((m) => m.paid_status === "paid").length;
            const allPaid = s.members.length > 0 && paidCount === s.members.length;

            return (
              <div
                key={s.id}
                className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/30"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {s.title}
                    </p>
                    <p className="text-xs text-slate-500">
                      Date: {s.bill_date} · Total: {formatCurrency(s.total_amount)} ·{" "}
                      {paidCount}/{s.members.length} Paid · {s.bill_ids.length} bill(s),{" "}
                      {(s.purchase_ids ?? []).length} product(s) linked
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {allPaid ? (
                      <button
                        type="button"
                        onClick={() => handleStoreSettledSession(s)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Save to View Details
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => handleCancelSession(s.id)}
                      className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-slate-700"
                      title="Remove split session"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <SessionBreakdownTables
                  session={s}
                  allowApproval={true}
                  showItems={false}
                  onTogglePaid={handleToggleMemberPaid}
                />
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Stored Date View Details (All Settled Date Bills & Products Preserved by Date) */}
      <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-emerald-600" />
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                4. Stored Date Bill View Details
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pick a specific date to view stored settled bills, bought products, and per-person split details
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHistoryDateFilter("all")}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                historyDateFilter === "all"
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              }`}
            >
              All Dates ({settledSessions.length})
            </button>
            {Array.from(new Set(settledSessions.map((s) => s.bill_date))).map((dt) => {
              const countForDate = settledSessions.filter((s) => s.bill_date === dt).length;
              return (
                <button
                  key={dt}
                  type="button"
                  onClick={() => {
                    setHistoryDateFilter(dt);
                    onDateSelected?.(dt);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    historyDateFilter === dt
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  }`}
                >
                  {dt} ({countForDate})
                </button>
              );
            })}
            <input
              type="date"
              value={historyDateFilter === "all" ? selectedDate : historyDateFilter}
              onChange={(e) => {
                const next = e.target.value;
                setHistoryDateFilter(next || "all");
                onDateSelected?.(next || null);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold outline-none dark:border-slate-700 dark:bg-slate-800"
              title="Filter stored view details by specific date"
            />
          </div>
        </div>

        {(() => {
          const visibleSettled =
            historyDateFilter === "all"
              ? settledSessions
              : settledSessions.filter((s) => s.bill_date === historyDateFilter);

          if (visibleSettled.length === 0) {
            return (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500 dark:border-slate-700">
                {settledSessions.length === 0
                  ? "No stored settled bills yet. Once all members are approved as Paid in Section 3, they are automatically stored here."
                  : `No stored bill details found for ${historyDateFilter}. Click "All Dates" or select another saved date above.`}
              </p>
            );
          }

          return visibleSettled.map((s) => {
            const isExpanded = expandedHistoryIds.includes(s.id);
            return (
              <div
                key={s.id}
                className="space-y-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/30 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/15"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {s.title}
                      </p>
                      <StatusBadge status="paid" />
                    </div>
                    <p className="text-xs text-slate-500">
                      Date: <strong>{s.bill_date}</strong> · Total:{" "}
                      <strong>{formatCurrency(s.total_amount)}</strong> ·{" "}
                      {s.bill_ids.length} bill(s), {(s.purchase_ids ?? []).length} product(s)
                      {s.settled_at
                        ? ` · Settled ${new Date(s.settled_at).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHistoryIds((prev) =>
                          prev.includes(s.id)
                            ? prev.filter((id) => id !== s.id)
                            : [...prev, s.id]
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                    >
                      {isExpanded ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" /> Hide Details
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" /> View Details
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCancelSession(s.id)}
                      className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-slate-700"
                      title="Delete stored split history record"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isExpanded ? (
                  <SessionBreakdownTables
                    session={s}
                    allowApproval={true}
                    showItems={true}
                    onTogglePaid={handleToggleMemberPaid}
                  />
                ) : null}
              </div>
            );
          });
        })()}
      </div>

      <ConfirmDialog
        open={confirmRemoveDateProducts}
        title={`Remove Products for ${selectedDate}`}
        description={`Remove all ${datePurchases.length} bought product(s) recorded on ${selectedDate}? Products on other dates and room bills will stay untouched.`}
        confirmLabel={`Remove ${selectedDate} Products`}
        variant="danger"
        loading={submitting}
        onConfirm={handleRemoveDateProducts}
        onCancel={() => setConfirmRemoveDateProducts(false)}
      />
    </div>
  );
}
