"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Check, X } from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { formatCurrency } from "@/lib/calculations";
import type { MaintenancePayment, MaintenancePeriod } from "@/types/database";

interface RoomMemberOption {
  user_id: string;
  profile?: { id: string; full_name: string; user_id_code: string };
}

export function PaymentsModule({ isAdminView = false }: { isAdminView?: boolean }) {
  const { activeRoomId, activeRoom, profile } = useApp();

  const [payments, setPayments] = useState<MaintenancePayment[]>([]);
  const [periods, setPeriods] = useState<MaintenancePeriod[]>([]);
  const [members, setMembers] = useState<RoomMemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Record payment form
  const [showForm, setShowForm] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const [amount, setAmount] = useState("500");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<"UPI" | "Cash" | "Bank Transfer">(
    "UPI"
  );
  const [txRef, setTxRef] = useState("");
  const [confirmNow, setConfirmNow] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Confirmation modal for verifying payment
  const [confirmAction, setConfirmAction] = useState<{
    payment: MaintenancePayment;
    status: "confirmed" | "rejected";
  } | null>(null);

  const profileId = profile?.id ?? "";
  const loadData = useCallback(async () => {
    if (!activeRoomId) return;
    setLoading(true);
    setError(null);
    try {
      const [payRes, maintRes] = await Promise.all([
        fetch(`/api/payments?roomId=${activeRoomId}`, { cache: "no-store" }),
        fetch(`/api/maintenance?roomId=${activeRoomId}`, { cache: "no-store" }),
      ]);
      const payJson = await payRes.json();
      const maintJson = await maintRes.json();

      if (!payRes.ok) setError(payJson.error ?? "Failed to load payments.");
      else setPayments(payJson.payments ?? []);

      if (maintRes.ok) {
        setPeriods(maintJson.periods ?? []);
        setMembers(maintJson.members ?? []);
        if (!selectedPeriodId && maintJson.currentPeriod) {
          setSelectedPeriodId(maintJson.currentPeriod.id);
          setAmount(String(maintJson.currentPeriod.amount_per_person));
        }
        if (!selectedUserId) {
          setSelectedUserId(
            isAdminView ? maintJson.members?.[0]?.user_id ?? "" : profileId
          );
        }
      }
    } catch {
      setError("Network error loading payments.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, isAdminView, profileId, selectedPeriodId, selectedUserId]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData]);

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: activeRoomId,
          period_id: selectedPeriodId,
          user_id: isAdminView ? selectedUserId : profile?.id,
          amount: Number(amount),
          payment_date: paymentDate,
          payment_method: paymentMethod,
          transaction_reference: txRef || null,
          confirm_now: isAdminView && confirmNow,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to record payment.");
        return;
      }
      setShowForm(false);
      setTxRef("");
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  async function executeStatusUpdate() {
    if (!confirmAction) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/payments/${confirmAction.payment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: confirmAction.status }),
      });
      if (!res.ok) {
        const json = await res.json();
        setError(json.error ?? "Failed to update payment.");
      }
      setConfirmAction(null);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeRoomId) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Select a room to view payments.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {isAdminView ? "Maintenance Payment Management" : "My Payment History"}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {activeRoom?.name} · Explicit Admin confirmation prevents unverified or duplicate entries
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          {isAdminView ? "Record Member Payment" : "Submit Payment"}
        </button>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {showForm ? (
        <form
          onSubmit={handleRecordPayment}
          className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-900/60 dark:bg-slate-900"
        >
          <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-white">
            {isAdminView ? "Record Roommate Payment" : "Submit Payment for Verification"}
          </h2>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {isAdminView ? (
              <div>
                <label className="mb-1 block text-xs font-semibold">Member</label>
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.profile?.full_name} ({m.profile?.user_id_code})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Maintenance Week
              </label>
              <select
                value={selectedPeriodId}
                onChange={(e) => setSelectedPeriodId(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.period_label} (₹{p.amount_per_person})
                  </option>
                ))}
              </select>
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
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Payment Date</label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Method</label>
              <select
                value={paymentMethod}
                onChange={(e) =>
                  setPaymentMethod(e.target.value as "UPI" | "Cash" | "Bank Transfer")
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Transaction Reference
              </label>
              <input
                type="text"
                value={txRef}
                onChange={(e) => setTxRef(e.target.value)}
                placeholder="UPI ID / NEFT / Receipt #"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {isAdminView ? (
              <div className="flex items-end">
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
                  <input
                    type="checkbox"
                    checked={confirmNow}
                    onChange={(e) => setConfirmNow(e.target.checked)}
                  />
                  Confirm receipt immediately
                </label>
              </div>
            ) : null}
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || periods.length === 0}
              className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting ? "Saving..." : "Save Payment"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Member</th>
                <th className="px-4 py-3">Week</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                {isAdminView ? <th className="px-4 py-3 text-right">Verify</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    Loading payments...
                  </td>
                </tr>
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No payments recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 text-xs text-slate-500">{p.payment_date}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                      {p.user?.full_name ?? "Member"}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {p.period?.period_label ?? "Week"}
                    </td>
                    <td className="px-4 py-3 text-xs">{p.payment_method}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">
                      {p.transaction_reference ?? "—"}
                    </td>
                    <td className="px-4 py-3 font-semibold tabular-nums">
                      {formatCurrency(Number(p.amount))}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={p.status} />
                    </td>
                    {isAdminView ? (
                      <td className="px-4 py-3 text-right">
                        {p.status === "pending" ? (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({ payment: p, status: "confirmed" })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                              <Check className="h-3.5 w-3.5" /> Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({ payment: p, status: "rejected" })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                            >
                              <X className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Finalized</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.status === "confirmed"
            ? "Confirm Payment Receipt"
            : "Reject Payment Entry"
        }
        description={
          confirmAction
            ? `${
                confirmAction.status === "confirmed" ? "Confirm" : "Reject"
              } payment of ${formatCurrency(Number(confirmAction.payment.amount))} from ${
                confirmAction.payment.user?.full_name ?? "member"
              }?`
            : ""
        }
        confirmLabel={
          confirmAction?.status === "confirmed" ? "Confirm Payment" : "Reject Payment"
        }
        variant={confirmAction?.status === "confirmed" ? "primary" : "danger"}
        loading={submitting}
        onConfirm={executeStatusUpdate}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
