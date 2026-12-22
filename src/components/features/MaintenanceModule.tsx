"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Wallet,
  CalendarPlus,
  BellRing,
  Settings2,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatCurrency } from "@/lib/calculations";
import type {
  MaintenancePayment,
  MaintenancePeriod,
  MaintenanceSetting,
} from "@/types/database";

interface MaintenanceApiPayload {
  settings: MaintenanceSetting[];
  currentSetting: MaintenanceSetting | null;
  periods: MaintenancePeriod[];
  currentPeriod: MaintenancePeriod | null;
  members: { user_id: string; profile?: { id: string; full_name: string; user_id_code: string } }[];
  payments: MaintenancePayment[];
  currentPeriodSummary: {
    individualContribution: number;
    expectedCollection: number;
    amountPaid: number;
    amountPending: number;
    pendingVerificationAmount: number;
    totalExpenditure: number;
    remainingBalance: number;
  };
  overallSummary: {
    totalExpectedAllPeriods: number;
    totalCollected: number;
    totalPendingContributions: number;
    totalMaintenanceExpenses: number;
    remainingBalance: number;
  };
}

export function MaintenanceModule({ isAdminView = false }: { isAdminView?: boolean }) {
  const { activeRoomId, activeRoom, profile } = useApp();

  const [data, setData] = useState<MaintenanceApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admin: update future rate
  const [newWeeklyRate, setNewWeeklyRate] = useState("500");
  const [effectiveFrom, setEffectiveFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  });

  // Admin: create period
  const [periodLabel, setPeriodLabel] = useState("");
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 6);
    return d.toISOString().slice(0, 10);
  });
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    return d.toISOString().slice(0, 10);
  });

  // User/Admin submit payment
  const [payPeriodId, setPayPeriodId] = useState("");
  const [payAmount, setPayAmount] = useState("500");
  const [payMethod, setPayMethod] = useState<"UPI" | "Cash" | "Bank Transfer">("UPI");
  const [payRef, setPayRef] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeRoomId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/maintenance?roomId=${activeRoomId}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to load maintenance data.");
      } else {
        setData(json);
        if (json.currentSetting) {
          setNewWeeklyRate(String(json.currentSetting.weekly_amount_per_person));
        }
        if (json.currentPeriod) {
          setPayPeriodId(json.currentPeriod.id);
          setPayAmount(String(json.currentPeriod.amount_per_person));
        }
      }
    } catch {
      setError("Network error loading maintenance.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData]);

  async function handleUpdateSetting(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId) return;
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_setting",
          room_id: activeRoomId,
          weekly_amount_per_person: Number(newWeeklyRate),
          effective_from: effectiveFrom,
        }),
      });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "Failed to update rate.");
      else {
        setMessage(
          `Future maintenance rate set to ₹${newWeeklyRate}/week effective ${effectiveFrom} without altering past periods.`
        );
        await loadData();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePeriod(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId) return;
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_period",
          room_id: activeRoomId,
          period_label: periodLabel || `Week of ${startDate}`,
          start_date: startDate,
          end_date: endDate,
          due_date: dueDate,
        }),
      });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "Failed to create period.");
      else {
        setMessage("New weekly maintenance period created and roommates notified.");
        setPeriodLabel("");
        await loadData();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendReminders(periodId: string) {
    if (!activeRoomId) return;
    setMessage(null);
    setError(null);
    const res = await fetch("/api/maintenance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "send_reminders",
        room_id: activeRoomId,
        period_id: periodId,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      setMessage(`Sent payment reminders to ${json.remindedCount} pending roommate(s).`);
    } else {
      setError(json.error ?? "Could not send reminders.");
    }
  }

  async function handleSubmitMyPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId || !payPeriodId) return;
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: activeRoomId,
          period_id: payPeriodId,
          user_id: profile?.id,
          amount: Number(payAmount),
          payment_method: payMethod,
          transaction_reference: payRef || null,
          confirm_now: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "Failed to submit payment.");
      else {
        setMessage(
          "Payment submitted as Pending Confirmation. Admin will confirm once verified."
        );
        setPayRef("");
        await loadData();
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeRoomId) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Select a room to view weekly maintenance.
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading maintenance schedule...
      </div>
    );
  }

  const cs = data.currentPeriodSummary;
  const ov = data.overallSummary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Weekly Maintenance Management
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {activeRoom?.name} · {data.members.length} active members ·{" "}
            {formatCurrency(cs.individualContribution)}/person/week
          </p>
        </div>

        {isAdminView && data.currentPeriod ? (
          <button
            type="button"
            onClick={() => handleSendReminders(data.currentPeriod!.id)}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
          >
            <BellRing className="h-4 w-4" />
            Send Due Reminders
          </button>
        ) : null}
      </div>

      {message ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          {message}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Weekly Rate / Person"
          value={formatCurrency(cs.individualContribution)}
          subtitle={`Expected pool: ${formatCurrency(cs.expectedCollection)}`}
          icon={Wallet}
          tone="indigo"
        />
        <StatCard
          title="Current Week Paid"
          value={formatCurrency(cs.amountPaid)}
          subtitle={`Pending: ${formatCurrency(cs.amountPending)}`}
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          title="Weekly Expenditure"
          value={formatCurrency(cs.totalExpenditure)}
          subtitle="From maintenance pool this week"
          icon={Clock}
          tone="amber"
        />
        <StatCard
          title="Total Remaining Pool"
          value={formatCurrency(ov.remainingBalance)}
          subtitle={`Collected ${formatCurrency(ov.totalCollected)} − Spent ${formatCurrency(
            ov.totalMaintenanceExpenses
          )}`}
          icon={Wallet}
          tone="blue"
        />
      </div>

      {isAdminView ? (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Configure Weekly Amount for Future Weeks */}
          <form
            onSubmit={handleUpdateSetting}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-indigo-600" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Configure Future Weekly Maintenance
              </h2>
            </div>
            <p className="mb-4 text-xs text-slate-500">
              Changes apply only from the effective date forward—historical weekly
              periods keep their original amounts.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Weekly Contribution / Person (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={newWeeklyRate}
                  onChange={(e) => setNewWeeklyRate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Effective From
                </label>
                <input
                  type="date"
                  required
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              Save Future Rate
            </button>
          </form>

          {/* Create Weekly Period */}
          <form
            onSubmit={handleCreatePeriod}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center gap-2">
              <CalendarPlus className="h-4 w-4 text-emerald-600" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Start New Maintenance Week
              </h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold">
                  Period Label
                </label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="e.g., Week 51 · Dec 15 - Dec 21"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Start Date</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">End Date</label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Due Date</label>
                <input
                  type="date"
                  required
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="mt-4 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              Create Weekly Period
            </button>
          </form>
        </div>
      ) : (
        /* User Submit Payment Card */
        <form
          onSubmit={handleSubmitMyPayment}
          className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
        >
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Submit Weekly Maintenance Payment
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Submitted payments stay &ldquo;Pending&rdquo; until verified and confirmed by Admin.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <select
              value={payPeriodId}
              onChange={(e) => setPayPeriodId(e.target.value)}
              required
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {data.periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.period_label} (₹{p.amount_per_person})
                </option>
              ))}
            </select>

            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              placeholder="Amount"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />

            <select
              value={payMethod}
              onChange={(e) =>
                setPayMethod(e.target.value as "UPI" | "Cash" | "Bank Transfer")
              }
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="UPI">UPI</option>
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
            </select>

            <input
              type="text"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="UPI / Txn Ref"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <button
            type="submit"
            disabled={submitting || data.periods.length === 0}
            className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {submitting ? "Submitting..." : "Submit Payment for Confirmation"}
          </button>
        </form>
      )}

      {/* Weekly Periods History Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Weekly Maintenance Periods
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Period</th>
                <th className="px-4 py-3">Dates</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3">Per Person</th>
                <th className="px-4 py-3">Members</th>
                <th className="px-4 py-3">Expected</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.periods.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                    {p.period_label}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {p.start_date} → {p.end_date}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium">{p.due_date}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatCurrency(Number(p.amount_per_person))}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{p.active_member_count}</td>
                  <td className="px-4 py-3 font-semibold tabular-nums">
                    {formatCurrency(Number(p.expected_total))}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={p.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
