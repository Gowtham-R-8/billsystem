"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Plus,
  Check,
  X,
  ExternalLink,
  Receipt,
  Users,
} from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ReceiptUpload } from "@/components/ui/ReceiptUpload";
import { calculateExpenseSplits, formatCurrency } from "@/lib/calculations";
import {
  EXPENSE_CATEGORIES,
  type Expense,
  type ExpenseCategory,
  type SplitMethod,
} from "@/types/database";

interface RoomMemberOption {
  user_id: string;
  profile?: { id: string; full_name: string; user_id_code: string };
}

export function ExpensesModule({ isAdminView = false }: { isAdminView?: boolean }) {
  const { activeRoomId, activeRoom, profile, realtimeTick } = useApp();

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [members, setMembers] = useState<RoomMemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Add Expense form state
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<ExpenseCategory>("Groceries");
  const [paidBy, setPaidBy] = useState("");
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [splitMethod, setSplitMethod] = useState<SplitMethod>("equal");
  const [fundedFrom, setFundedFrom] = useState<"maintenance" | "personal_split">(
    "personal_split"
  );
  const [description, setDescription] = useState("");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const profileId = profile?.id ?? "";
  const loadData = useCallback(async () => {
    if (!activeRoomId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ roomId: activeRoomId });
      if (categoryFilter !== "ALL") params.set("category", categoryFilter);
      if (statusFilter !== "ALL") params.set("status", statusFilter);

      const [expRes, roomsRes] = await Promise.all([
        fetch(`/api/expenses?${params.toString()}`, { cache: "no-store" }),
        fetch("/api/rooms", { cache: "no-store" }),
      ]);
      const expData = await expRes.json();
      if (!expRes.ok) {
        setError(expData.error ?? "Failed to load expenses.");
      } else {
        setExpenses(expData.expenses ?? []);
      }

      if (roomsRes.ok) {
        const roomsData = await roomsRes.json();
        const found = (roomsData.rooms ?? []).find((r: { id: string }) => r.id === activeRoomId);
        const mems: RoomMemberOption[] = found?.members ?? [];
        setMembers(mems);
        setSelectedMemberIds(mems.map((m) => m.user_id));
        if (!paidBy && profileId) setPaidBy(profileId);
      }
    } catch {
      setError("Network error loading expenses.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, categoryFilter, statusFilter, profileId, paidBy]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData, realtimeTick]);

  const parsedAmount = Number(amount) || 0;
  let splitPreview: { user_id: string; share_amount: number; share_percentage: number }[] =
    [];
  let splitError: string | null = null;
  if (parsedAmount > 0 && selectedMemberIds.length > 0) {
    try {
      splitPreview = calculateExpenseSplits(
        parsedAmount,
        splitMethod,
        selectedMemberIds.map((uid) => ({
          userId: uid,
          customAmount:
            splitMethod === "custom" ? Number(customValues[uid] || 0) : undefined,
          percentage:
            splitMethod === "percentage" ? Number(customValues[uid] || 0) : undefined,
        }))
      );
    } catch (e) {
      splitError = e instanceof Error ? e.message : "Invalid split configuration";
    }
  }

  async function handleCreateExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId) return;
    if (splitError) {
      setError(splitError);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: activeRoomId,
          title,
          amount: parsedAmount,
          category,
          paid_by: paidBy || profile?.id,
          expense_date: expenseDate,
          receipt_url: receiptUrl || null,
          description,
          split_method: splitMethod,
          funded_from: fundedFrom,
          splits: selectedMemberIds.map((uid) => ({
            user_id: uid,
            custom_amount:
              splitMethod === "custom" ? Number(customValues[uid] || 0) : undefined,
            percentage:
              splitMethod === "percentage" ? Number(customValues[uid] || 0) : undefined,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create expense.");
        return;
      }
      setShowAdd(false);
      setTitle("");
      setAmount("");
      setDescription("");
      setReceiptUrl("");
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExpenseAction(id: string, action: "approve" | "reject" | "cancel") {
    const res = await fetch(`/api/expenses/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const d = await res.json();
      setError(d.error ?? "Action failed.");
    }
    await loadData();
  }

  if (!activeRoomId) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Select a room to manage expenses.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Shared Expenses &amp; Bill Splitting
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track groceries, rent, utilities &amp; split accurately across{" "}
            {activeRoom?.name}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          Add Shared Expense
        </button>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {showAdd ? (
        <form
          onSubmit={handleCreateExpense}
          className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-900/60 dark:bg-slate-900"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Record Shared Expense
            </h2>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="text-xs font-medium text-slate-500"
            >
              Close
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold">Expense Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Cooking Gas Cylinder, Electricity Bill"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Amount (₹)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Expense Date</label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Paid By</label>
              <select
                value={paidBy || profile?.id || ""}
                disabled={!isAdminView}
                onChange={(e) => setPaidBy(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none disabled:opacity-70 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.profile?.full_name ?? m.user_id}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Funding Source</label>
              <select
                value={fundedFrom}
                onChange={(e) =>
                  setFundedFrom(e.target.value as "maintenance" | "personal_split")
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="personal_split">Personal Paid (Split Among Members)</option>
                <option value="maintenance">From Weekly Maintenance Pool</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Split Method</label>
              <select
                value={splitMethod}
                onChange={(e) => setSplitMethod(e.target.value as SplitMethod)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="equal">1. Equal Split (Active Members)</option>
                <option value="custom">2. Custom Amount Split</option>
                <option value="percentage">3. Percentage-Based Split</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional bill notes or details"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="sm:col-span-3">
              <ReceiptUpload
                folder="expenses"
                value={receiptUrl}
                onChange={setReceiptUrl}
              />
            </div>
          </div>

          {/* Interactive Split Calculator */}
          <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <Users className="h-4 w-4 text-indigo-500" />
                Member Share Breakdown ({splitMethod})
              </div>
              {splitError ? (
                <span className="text-xs font-semibold text-rose-600">{splitError}</span>
              ) : null}
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {members.map((m) => {
                const checked = selectedMemberIds.includes(m.user_id);
                const computed = splitPreview.find((s) => s.user_id === m.user_id);
                return (
                  <div
                    key={m.user_id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <label className="flex cursor-pointer items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedMemberIds((prev) => [...prev, m.user_id]);
                          } else {
                            setSelectedMemberIds((prev) =>
                              prev.filter((id) => id !== m.user_id)
                            );
                          }
                        }}
                      />
                      <span>{m.profile?.full_name ?? m.user_id}</span>
                    </label>

                    {checked && splitMethod !== "equal" ? (
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder={splitMethod === "percentage" ? "%" : "₹"}
                        value={customValues[m.user_id] ?? ""}
                        onChange={(e) =>
                          setCustomValues((prev) => ({
                            ...prev,
                            [m.user_id]: e.target.value,
                          }))
                        }
                        className="w-20 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-right text-xs dark:border-slate-700 dark:bg-slate-800"
                      />
                    ) : null}

                    <span className="font-semibold text-indigo-600 tabular-nums dark:text-indigo-400">
                      {checked && computed
                        ? formatCurrency(computed.share_amount)
                        : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || Boolean(splitError)}
              className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting ? "Saving..." : isAdminView ? "Save & Approve" : "Submit Expense"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Categories</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Approval Statuses</option>
          <option value="approved">Approved</option>
          <option value="pending">Pending Approval</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      {/* Expense List */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
          Loading expenses...
        </div>
      ) : (
        <div className="space-y-3">
          {expenses.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              No expenses recorded yet.
            </div>
          ) : (
            expenses.map((exp) => (
              <div
                key={exp.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-3">
                    <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
                      <Receipt className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          {exp.title}
                        </h3>
                        <StatusBadge
                          status={exp.is_cancelled ? "Cancelled" : exp.approval_status}
                        />
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {exp.category}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Paid by{" "}
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {exp.paid_by_profile?.full_name ?? "Member"}
                        </span>{" "}
                        on {exp.expense_date} · {exp.split_method} split ·{" "}
                        {exp.funded_from === "maintenance"
                          ? "Maintenance Pool"
                          : "Personal Split"}
                      </p>
                      {exp.description ? (
                        <p className="mt-1 text-xs text-slate-500">{exp.description}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-right">
                      <p className="text-lg font-bold text-slate-900 tabular-nums dark:text-white">
                        {formatCurrency(Number(exp.amount))}
                      </p>
                    </div>

                    {exp.receipt_url ? (
                      <a
                        href={exp.receipt_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:border-slate-700"
                      >
                        Receipt <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}

                    {isAdminView &&
                    exp.approval_status === "pending" &&
                    !exp.is_cancelled ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleExpenseAction(exp.id, "approve")}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExpenseAction(exp.id, "reject")}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>

                {exp.splits && exp.splits.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {exp.splits.map((s) => (
                      <span
                        key={s.id}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1 text-xs dark:bg-slate-800"
                      >
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {s.user?.full_name ?? "Member"}:
                        </span>
                        <span className="font-semibold text-indigo-600 tabular-nums dark:text-indigo-400">
                          {formatCurrency(Number(s.share_amount))}
                        </span>
                        {s.share_percentage ? (
                          <span className="text-[10px] text-slate-400">
                            ({s.share_percentage}%)
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
