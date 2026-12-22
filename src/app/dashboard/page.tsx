"use client";

import { useCallback, useEffect, useState } from "react";
import { PlusCircle, ShoppingBag, Pencil, X } from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { formatCurrency } from "@/lib/calculations";
import type { Purchase } from "@/types/database";

interface RoomMemberOption {
  user_id: string;
  profile?: { id: string; full_name: string; user_id_code: string };
}

function getDeviceLocalDate(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function UserAddProductPage() {
  const { profile, activeRoomId, activeRoom, realtimeTick } = useApp();

  const [productName, setProductName] = useState("");
  const [rate, setRate] = useState("");
  const [payerId, setPayerId] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => getDeviceLocalDate());
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [members, setMembers] = useState<RoomMemberOption[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const profileId = profile?.id ?? "";

  const loadData = useCallback(async () => {
    if (!activeRoomId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [shopRes, roomsRes] = await Promise.all([
        fetch(`/api/shopping?roomId=${activeRoomId}`, { cache: "no-store" }),
        fetch("/api/rooms", { cache: "no-store" }),
      ]);

      if (shopRes.ok) {
        const shopJson = await shopRes.json();
        setPurchases(shopJson.purchases ?? []);
      }

      if (roomsRes.ok) {
        const roomsJson = await roomsRes.json();
        const found = (roomsJson.rooms ?? []).find(
          (r: { id: string }) => r.id === activeRoomId
        );
        const mems: RoomMemberOption[] = found?.members ?? [];
        setMembers(mems);
        setPayerId((prev) => prev || profileId || mems[0]?.user_id || "");
      }
    } catch {
      setError("Failed to load room products.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, profileId]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData, realtimeTick]);

  function startEditPurchase(p: Purchase) {
    setEditingPurchase(p);
    setProductName(p.item_name);
    setRate(String(p.actual_price));
    setPayerId(p.purchased_by);
    setPurchaseDate(p.purchased_at.slice(0, 10));
    setError(null);
    setSuccessMsg(null);
    document
      .getElementById("user-product-form")
      ?.scrollIntoView({ behavior: "smooth" });
  }

  function cancelEdit() {
    setEditingPurchase(null);
    setProductName("");
    setRate("");
    setPayerId(profile?.id || members[0]?.user_id || "");
    setPurchaseDate(getDeviceLocalDate());
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoomId) return;
    setError(null);
    setSuccessMsg(null);

    const parsedRate = Number(rate);
    if (!productName.trim() || !Number.isFinite(parsedRate) || parsedRate <= 0) {
      setError("Enter a valid product name and rate.");
      return;
    }

    const chosenPayer = payerId || profile?.id || "";
    const chosenDate = purchaseDate || getDeviceLocalDate();
    setSubmitting(true);
    try {
      const res = editingPurchase
        ? await fetch(
            `/api/shopping/${editingPurchase.shopping_item_id ?? editingPurchase.id}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "edit_purchase",
                purchase_id: editingPurchase.id,
                item_name: productName.trim(),
                actual_price: parsedRate,
                purchased_by: chosenPayer || null,
                purchase_date: chosenDate,
              }),
            }
          )
        : await fetch("/api/shopping", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room_id: activeRoomId,
              item_name: productName.trim(),
              category: "Groceries",
              quantity: 1,
              unit: "pieces",
              estimated_price: parsedRate,
              actual_price: parsedRate,
              status: "Purchased",
              assigned_to: chosenPayer || null,
              purchased_by: chosenPayer || null,
              purchase_date: chosenDate,
              funded_from: "personal",
              force_duplicate: true,
            }),
          });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to save product.");
        return;
      }

      const payerName =
        members.find((m) => m.user_id === chosenPayer)?.profile?.full_name ??
        profile?.full_name ??
        "Member";
      setSuccessMsg(
        `${editingPurchase ? "Updated" : "Saved"} "${productName.trim()}" (${formatCurrency(
          parsedRate
        )}) on ${chosenDate} — Paid by ${payerName}.`
      );
      setEditingPurchase(null);
      setProductName("");
      setRate("");
      setPurchaseDate(getDeviceLocalDate());
      await loadData();
    } catch {
      setError("Network error while saving product.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeRoomId) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        No room assigned yet. Ask your Admin to assign you to a room.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* User Header */}
      <div className="rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-600 p-5 text-white shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-100">
          {activeRoom?.name} ({activeRoom?.code})
        </p>
        <h1 className="mt-1 text-2xl font-bold">Welcome, {profile?.full_name}</h1>
        <p className="mt-0.5 text-xs text-indigo-100">
          User ID: {profile?.user_id_code} · Add product name, rate, and who paid
        </p>
      </div>

      {successMsg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          {successMsg}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Add / Edit Product Form */}
      <form
        id="user-product-form"
        onSubmit={handleAddProduct}
        className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-xs dark:border-indigo-900/60 dark:bg-slate-900"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {editingPurchase ? (
              <Pencil className="h-5 w-5 text-amber-600" />
            ) : (
              <PlusCircle className="h-5 w-5 text-indigo-600" />
            )}
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {editingPurchase
                ? `Edit Product (${editingPurchase.item_name})`
                : "Add Product"}
            </h2>
          </div>
          {editingPurchase ? (
            <button
              type="button"
              onClick={cancelEdit}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              <X className="h-3.5 w-3.5" /> Cancel Edit
            </button>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Product Name
            </label>
            <input
              type="text"
              required
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="e.g., Rice, Milk, Oil"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Rate (₹)
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="e.g., 150"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Who Pay for the Product
            </label>
            <select
              value={payerId || profile?.id || ""}
              onChange={(e) => setPayerId(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.profile?.full_name ?? m.user_id}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Date (Device Today)
            </label>
            <input
              type="date"
              required
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          {editingPurchase ? (
            <button
              type="button"
              onClick={cancelEdit}
              className="rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
          ) : null}
          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {submitting
              ? editingPurchase
                ? "Updating..."
                : "Saving..."
              : editingPurchase
              ? "Update Product"
              : "Save Product"}
          </button>
        </div>
      </form>

      {/* Clean Products Added List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <ShoppingBag className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Added Products ({purchases.length})
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Product Name</th>
                <th className="px-4 py-3">Rate</th>
                <th className="px-4 py-3">Who Paid</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Loading products...
                  </td>
                </tr>
              ) : purchases.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No products added yet.
                  </td>
                </tr>
              ) : (
                purchases.map((p) => {
                  const canEdit =
                    profile?.role === "admin" ||
                    p.purchased_by === profile?.id ||
                    p.added_by === profile?.id;
                  return (
                    <tr
                      key={p.id}
                      className={
                        editingPurchase?.id === p.id
                          ? "bg-amber-50/60 dark:bg-amber-950/20"
                          : ""
                      }
                    >
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {p.item_name}
                      </td>
                      <td className="px-4 py-3 font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                        {formatCurrency(Number(p.actual_price))}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {p.purchased_by_profile?.full_name ?? "Member"}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {new Date(`${p.purchased_at.slice(0, 10)}T12:00:00`).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => startEditPurchase(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
