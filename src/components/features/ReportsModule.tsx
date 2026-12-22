"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileSpreadsheet, ShieldAlert } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from "recharts";
import { useApp } from "@/components/layout/AppProvider";
import { formatCurrency } from "@/lib/calculations";
import {
  exportReportToExcel,
  exportReportToPDF,
  type ReportBundle,
} from "@/lib/exports";
import type { AuditLog } from "@/types/database";

export function ReportsModule() {
  const { activeRoomId, activeRoom } = useApp();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [bundle, setBundle] = useState<ReportBundle | null>(null);
  const [memberComparison, setMemberComparison] = useState<
    { name: string; contributed: number; paidDirect: number; shareTotal: number }[]
  >([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(async () => {
    if (!activeRoomId) return;
    setLoading(true);
    try {
      const q = new URLSearchParams({ roomId: activeRoomId });
      if (from) q.set("from", from);
      if (to) q.set("to", to);

      const [repRes, dashRes, logRes] = await Promise.all([
        fetch(`/api/reports?${q.toString()}`, { cache: "no-store" }),
        fetch(`/api/dashboard?roomId=${activeRoomId}`, { cache: "no-store" }),
        fetch(`/api/audit-logs?roomId=${activeRoomId}&limit=40`, {
          cache: "no-store",
        }),
      ]);

      if (repRes.ok) setBundle(await repRes.json());
      if (dashRes.ok) {
        const d = await dashRes.json();
        setMemberComparison(d.charts?.memberComparison ?? []);
      }
      if (logRes.ok) {
        const l = await logRes.json();
        setAuditLogs(l.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, from, to]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadReports();
    });
    return () => cancelAnimationFrame(id);
  }, [loadReports]);

  if (!activeRoomId) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Select a room to generate reports.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Financial Reports &amp; Audit Trail
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Export room maintenance, expenses, and purchase logs for{" "}
            {activeRoom?.name}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!bundle}
            onClick={() => bundle && exportReportToExcel(bundle)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export Excel (.xlsx)
          </button>
          <button
            type="button"
            disabled={!bundle}
            onClick={() => bundle && exportReportToPDF(bundle)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Date Range Filter */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Date Range:
        </span>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <span className="text-xs text-slate-400">to</span>
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        {(from || to) ? (
          <button
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
            }}
            className="text-xs font-semibold text-indigo-600 hover:underline"
          >
            Clear
          </button>
        ) : null}
      </div>

      {/* Individual User Expense Comparison Chart */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <h2 className="mb-4 text-base font-bold text-slate-900 dark:text-white">
          Individual Member Expense &amp; Contribution Comparison
        </h2>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={memberComparison}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip
                formatter={(val) => formatCurrency(Number(val))}
              />
              <Legend />
              <Bar
                dataKey="contributed"
                name="Maintenance Contributed"
                fill="#10b981"
                radius={[6, 6, 0, 0]}
              />
              <Bar
                dataKey="paidDirect"
                name="Direct Spending"
                fill="#6366f1"
                radius={[6, 6, 0, 0]}
              />
              <Bar
                dataKey="shareTotal"
                name="Expense Share"
                fill="#f59e0b"
                radius={[6, 6, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <ShieldAlert className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Immutable Financial &amp; Activity Audit Logs
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Loading audit logs...
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No audit activity recorded yet.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      {new Date(log.created_at).toLocaleString("en-IN", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold">
                      {log.actor_name}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {log.action}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      {log.entity_type}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                      {log.summary}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
