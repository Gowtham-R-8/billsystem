"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Calendar,
  CalendarRange,
  Receipt,
  ShoppingCart,
  Calculator,
  FileText,
  X,
} from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatCurrency, roundMoney } from "@/lib/calculations";
import type { Bill, Purchase } from "@/types/database";

type PurchaseWithBuyer = Purchase & { purchased_by_name?: string | null };

interface MonthlySummary {
  month: string;
  billsCount: number;
  purchasesCount: number;
  monthlyBillsTotal: number;
  monthlyPaidBillsTotal: number;
  monthlyUnpaidBillsTotal: number;
  monthlyPurchasesTotal: number;
  monthlyOtherExpensesTotal: number;
  monthlyTotalSpend: number;
  monthBills: Bill[];
  monthPurchases: PurchaseWithBuyer[];
}

export default function AdminMonthlyBillPage() {
  const { activeRoomId, rooms, realtimeTick } = useApp();
  const [selectedMonth, setSelectedMonth] = useState(
    new Date().toISOString().slice(0, 7)
  );
  const [selectedSpecificDate, setSelectedSpecificDate] = useState<string | null>(
    null
  );
  const [summary, setSummary] = useState<MonthlySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeRoom = rooms.find((r) => r.id === activeRoomId) ?? rooms[0] ?? null;

  const loadMonthly = useCallback(async () => {
    const roomId = activeRoomId ?? rooms[0]?.id;
    if (!roomId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/bill-splits?roomId=${roomId}&month=${selectedMonth}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to load monthly bill calculation.");
      } else {
        setSummary(json.monthlySummary ?? null);
      }
    } catch {
      setError("Network error loading monthly bill calculation.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, rooms, selectedMonth]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadMonthly();
    });
    return () => cancelAnimationFrame(id);
  }, [loadMonthly, realtimeTick]);

  if (loading && !summary) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading Monthly Bill Summary...
      </div>
    );
  }

  if (!activeRoom || !summary) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-lg font-bold">Monthly Bill Summary</h2>
        <p className="mt-2 text-sm text-slate-500">
          {error ?? "Select a room or create users to view monthly bills and spending."}
        </p>
      </div>
    );
  }

  const combinedItems = [
    ...(summary.monthBills ?? []).map((b) => ({
      key: `bill-${b.id}`,
      kind: "Bill" as const,
      title: b.title,
      category: b.bill_type,
      paidBy: b.paid_by_name ?? "—",
      date: b.due_date,
      status: b.status,
      amount: Number(b.amount),
    })),
    ...(summary.monthPurchases ?? []).map((p) => ({
      key: `purchase-${p.id}`,
      kind: "Bought Product" as const,
      title: p.item_name,
      category: p.category,
      paidBy: p.purchased_by_name ?? "Member",
      date: p.purchased_at.slice(0, 10),
      status: "paid" as const,
      amount: Number(p.actual_price),
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  // Group monthly totals by date so clicking a date shows that specific date's total bills
  const dateMap = new Map<
    string,
    {
      date: string;
      billsCount: number;
      billsTotal: number;
      productsCount: number;
      productsTotal: number;
      dateTotal: number;
    }
  >();

  for (const item of combinedItems) {
    const bucket = dateMap.get(item.date) ?? {
      date: item.date,
      billsCount: 0,
      billsTotal: 0,
      productsCount: 0,
      productsTotal: 0,
      dateTotal: 0,
    };
    if (item.kind === "Bill") {
      bucket.billsCount += 1;
      bucket.billsTotal = roundMoney(bucket.billsTotal + item.amount);
    } else {
      bucket.productsCount += 1;
      bucket.productsTotal = roundMoney(bucket.productsTotal + item.amount);
    }
    bucket.dateTotal = roundMoney(bucket.billsTotal + bucket.productsTotal);
    dateMap.set(item.date, bucket);
  }

  const dailyTotals = Array.from(dateMap.values()).sort((a, b) =>
    b.date.localeCompare(a.date)
  );

  const selectedDateItems = selectedSpecificDate
    ? combinedItems.filter((item) => item.date === selectedSpecificDate)
    : [];
  const selectedDateTotal = roundMoney(
    selectedDateItems.reduce((acc, item) => acc + item.amount, 0)
  );

  return (
    <div className="space-y-6">
      {/* Header & Month Picker */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-indigo-600 p-2.5 text-white">
            <CalendarRange className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Monthly Bill · {activeRoom.name}
            </h1>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Total bills and amount spent for <strong>{summary.month}</strong> (click any date to see that date&apos;s bills)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold shadow-2xs dark:border-slate-700 dark:bg-slate-900">
            <Calendar className="h-4 w-4 text-indigo-600" />
            <span>Month:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setSelectedSpecificDate(null);
              }}
              className="bg-transparent outline-none"
            />
          </label>
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <FileText className="h-4 w-4" />
            Back to Bills Module
          </Link>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* 3 Monthly Total KPIs (No split / amount-to-pay here) */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          title={`Total Bills (${summary.billsCount})`}
          value={formatCurrency(summary.monthlyBillsTotal)}
          subtitle={`Paid: ${formatCurrency(summary.monthlyPaidBillsTotal)} · Unpaid: ${formatCurrency(summary.monthlyUnpaidBillsTotal)}`}
          icon={Receipt}
          tone="blue"
        />
        <StatCard
          title={`Amount Spent (${summary.purchasesCount} Items)`}
          value={formatCurrency(summary.monthlyPurchasesTotal)}
          subtitle={
            summary.monthlyOtherExpensesTotal > 0
              ? `+ ${formatCurrency(summary.monthlyOtherExpensesTotal)} other expenses`
              : "Bought products this month"
          }
          icon={ShoppingCart}
          tone="emerald"
        />
        <StatCard
          title="Monthly Total (Bills + Spent)"
          value={formatCurrency(summary.monthlyTotalSpend)}
          subtitle={`Combined spend for ${summary.month}`}
          icon={Calculator}
          tone="indigo"
        />
      </div>

      {/* Date-Wise Total Bills Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Total Bills by Date ({summary.month})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click a specific date to see only the total bills and bought products for that date
            </p>
          </div>

          <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
            <Calendar className="h-3.5 w-3.5 text-indigo-600" />
            <span>Specific Date:</span>
            <input
              type="date"
              value={selectedSpecificDate ?? ""}
              onChange={(e) => setSelectedSpecificDate(e.target.value || null)}
              className="bg-transparent outline-none"
            />
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/70 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Bills</th>
                <th className="px-4 py-3">Bought Products</th>
                <th className="px-4 py-3">Total on Date</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dailyTotals.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No bills or bought products recorded in {summary.month}.
                  </td>
                </tr>
              ) : (
                dailyTotals.map((day) => {
                  const isActive = selectedSpecificDate === day.date;
                  return (
                    <tr
                      key={day.date}
                      onClick={() => setSelectedSpecificDate(day.date)}
                      className={`cursor-pointer transition-colors ${
                        isActive
                          ? "bg-indigo-50/80 dark:bg-indigo-950/30"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      }`}
                    >
                      <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                        {day.date}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {day.billsCount} bill{day.billsCount === 1 ? "" : "s"} (
                        {formatCurrency(day.billsTotal)})
                      </td>
                      <td className="px-4 py-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                        {day.productsCount} item{day.productsCount === 1 ? "" : "s"} (
                        {formatCurrency(day.productsTotal)})
                      </td>
                      <td className="px-4 py-3 font-bold text-indigo-600 tabular-nums dark:text-indigo-400">
                        {formatCurrency(day.dateTotal)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedSpecificDate(isActive ? null : day.date);
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                            isActive
                              ? "bg-indigo-600 text-white"
                              : "border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300"
                          }`}
                        >
                          {isActive ? "Selected" : "View Date Total"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Specific Date Bills & Products (Shown Only When a Specific Date Is Clicked) */}
      {selectedSpecificDate ? (
        <div className="overflow-hidden rounded-2xl border border-indigo-200/80 bg-white shadow-xs dark:border-indigo-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Bills &amp; Bought Products for {selectedSpecificDate} ({selectedDateItems.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Total for {selectedSpecificDate}:{" "}
                <strong className="text-indigo-600 dark:text-indigo-400">
                  {formatCurrency(selectedDateTotal)}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedSpecificDate(null)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              <X className="h-3.5 w-3.5" /> Clear Date
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/70 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Title / Item</th>
                  <th className="px-4 py-3">Paid By</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {selectedDateItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No bills or bought products recorded on {selectedSpecificDate}.
                    </td>
                  </tr>
                ) : (
                  <>
                    {selectedDateItems.map((item) => (
                      <tr key={item.key}>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              item.kind === "Bought Product"
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                            }`}
                          >
                            {item.kind}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          {item.title}{" "}
                          <span className="font-normal text-slate-400">
                            ({item.category})
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {item.paidBy}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{item.date}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={item.status} />
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">
                          {formatCurrency(item.amount)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50/80 font-bold dark:bg-slate-800/40">
                      <td colSpan={5} className="px-4 py-3 text-right text-slate-700 dark:text-slate-200">
                        Total Bills &amp; Spent on {selectedSpecificDate}
                      </td>
                      <td className="px-4 py-3 text-right text-indigo-600 tabular-nums dark:text-indigo-400">
                        {formatCurrency(selectedDateTotal)}
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
