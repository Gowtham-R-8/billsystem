"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Plus,
  Search,
  ShoppingBag,
  CheckCircle2,
  Pencil,
  Ban,
  History,
  ExternalLink,
} from "lucide-react";
import { useApp } from "@/components/layout/AppProvider";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ReceiptUpload } from "@/components/ui/ReceiptUpload";
import { formatCurrency } from "@/lib/calculations";
import {
  SHOPPING_CATEGORIES,
  SHOPPING_UNITS,
  type Purchase,
  type ShoppingItem,
} from "@/types/database";

interface RoomMemberOption {
  user_id: string;
  profile?: { id: string; full_name: string; user_id_code: string };
}

export function ShoppingModule({ defaultShowAddForm = false }: { defaultShowAddForm?: boolean }) {
  const { activeRoomId, activeRoom, profile, realtimeTick } = useApp();

  const [tab, setTab] = useState<"list" | "history">("list");
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [members, setMembers] = useState<RoomMemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [userFilter, setUserFilter] = useState("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Add / Edit form
  const [showAdd, setShowAdd] = useState(defaultShowAddForm);
  const [editingItem, setEditingItem] = useState<ShoppingItem | null>(null);
  const [itemName, setItemName] = useState("");
  const [category, setCategory] = useState<string>("Groceries");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<string>("kg");
  const [estimatedPrice, setEstimatedPrice] = useState(defaultShowAddForm ? "" : "0");
  const [itemStatus, setItemStatus] = useState<"Pending" | "Purchased">("Pending");
  const [buyerId, setBuyerId] = useState("");
  const [addActualPrice, setAddActualPrice] = useState("");
  const [addFundedFrom, setAddFundedFrom] = useState<"maintenance" | "personal">(
    "maintenance"
  );
  const [addReceiptUrl, setAddReceiptUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isSimpleUserMode = profile?.role !== "admin";

  // Duplicate warning dialog
  const [duplicateWarning, setDuplicateWarning] = useState<{
    message: string;
  } | null>(null);

  // Purchase modal
  const [purchasingItem, setPurchasingItem] = useState<ShoppingItem | null>(null);
  const [actualPrice, setActualPrice] = useState("");
  const [purchaseBuyerId, setPurchaseBuyerId] = useState("");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [fundedFrom, setFundedFrom] = useState<"maintenance" | "personal">("maintenance");

  // Cancel confirmation
  const [cancelTarget, setCancelTarget] = useState<ShoppingItem | null>(null);

  const loadData = useCallback(async () => {
    if (!activeRoomId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ roomId: activeRoomId });
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (categoryFilter !== "ALL") params.set("category", categoryFilter);
      if (userFilter !== "ALL") params.set("addedBy", userFilter);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      if (search.trim()) params.set("search", search.trim());

      const [shopRes, roomsRes] = await Promise.all([
        fetch(`/api/shopping?${params.toString()}`, { cache: "no-store" }),
        fetch("/api/rooms", { cache: "no-store" }),
      ]);

      const shopData = await shopRes.json();
      if (!shopRes.ok) {
        setError(shopData.error ?? "Failed to load shopping list.");
      } else {
        setItems(shopData.items ?? []);
        setPurchases(shopData.purchases ?? []);
      }

      if (roomsRes.ok) {
        const roomsData = await roomsRes.json();
        const found = (roomsData.rooms ?? []).find((r: { id: string }) => r.id === activeRoomId);
        setMembers(found?.members ?? []);
      }
    } catch {
      setError("Network error while loading shopping items.");
    } finally {
      setLoading(false);
    }
  }, [activeRoomId, statusFilter, categoryFilter, userFilter, fromDate, toDate, search]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData, realtimeTick]);

  function resetForm() {
    setEditingItem(null);
    setItemName("");
    setCategory("Groceries");
    setQuantity("1");
    setUnit("kg");
    setEstimatedPrice(isSimpleUserMode ? "" : "0");
    setItemStatus("Pending");
    setBuyerId(isSimpleUserMode ? profile?.id ?? "" : "");
    setAddActualPrice("");
    setAddFundedFrom("maintenance");
    setAddReceiptUrl("");
    setNotes("");
  }

  function startEdit(item: ShoppingItem) {
    setEditingItem(item);
    setItemName(item.item_name);
    setCategory(item.category);
    setQuantity(String(item.quantity));
    setUnit(item.unit);
    setEstimatedPrice(String(item.estimated_price));
    setItemStatus("Pending");
    setBuyerId(item.assigned_to ?? "");
    setNotes(item.notes ?? "");
    setShowAdd(true);
  }

  async function submitItem(forceDuplicate = false) {
    if (!activeRoomId) return;
    setSubmitting(true);
    setError(null);
    try {
      if (editingItem) {
        const res = await fetch(`/api/shopping/${editingItem.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "edit",
            item_name: itemName,
            category,
            quantity: Number(quantity),
            unit,
            estimated_price: Number(estimatedPrice),
            assigned_to: buyerId || null,
            notes,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Could not update item.");
          return;
        }
        resetForm();
        setShowAdd(false);
        await loadData();
      } else if (isSimpleUserMode) {
        const payerId = buyerId || profile?.id || "";
        const rate = Number(estimatedPrice);
        const res = await fetch("/api/shopping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            room_id: activeRoomId,
            item_name: itemName,
            category: "Groceries",
            quantity: 1,
            unit: "pieces",
            estimated_price: rate,
            actual_price: rate,
            status: "Purchased",
            assigned_to: payerId || null,
            purchased_by: payerId || null,
            funded_from: "personal",
            force_duplicate: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Could not add product.");
          return;
        }
        setDuplicateWarning(null);
        setSuccessMsg(`Recorded "${itemName}" (₹${rate}) successfully.`);
        resetForm();
        if (!defaultShowAddForm) setShowAdd(false);
        await loadData();
      } else {
        const chosenBuyer =
          buyerId || (itemStatus === "Purchased" ? profile?.id ?? "" : "");
        const res = await fetch("/api/shopping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            room_id: activeRoomId,
            item_name: itemName,
            category,
            quantity: Number(quantity),
            unit,
            estimated_price: Number(estimatedPrice),
            status: itemStatus,
            assigned_to: chosenBuyer || null,
            purchased_by: itemStatus === "Purchased" ? chosenBuyer || null : null,
            actual_price:
              itemStatus === "Purchased"
                ? Number(addActualPrice || estimatedPrice)
                : undefined,
            funded_from: addFundedFrom,
            receipt_url: addReceiptUrl || null,
            notes,
            force_duplicate: forceDuplicate,
          }),
        });
        const data = await res.json();
        if (res.status === 409 && data.details?.code === "DUPLICATE_ITEM") {
          setDuplicateWarning({ message: data.error });
          return;
        }
        if (!res.ok) {
          setError(data.error ?? "Could not add item.");
          return;
        }
        setDuplicateWarning(null);
        resetForm();
        setShowAdd(false);
        await loadData();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function submitPurchase(e: React.FormEvent) {
    e.preventDefault();
    if (!purchasingItem) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/shopping/${purchasingItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "purchase",
          actual_price: Number(actualPrice),
          purchased_by: purchaseBuyerId || profile?.id,
          receipt_url: receiptUrl || null,
          funded_from: fundedFrom,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to mark as purchased.");
        return;
      }
      setPurchasingItem(null);
      setActualPrice("");
      setPurchaseBuyerId("");
      setReceiptUrl("");
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmCancelItem() {
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/shopping/${cancelTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.error ?? "Failed to cancel item.");
      }
      setCancelTarget(null);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeRoomId) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Select or create a room to manage the shared shopping list.
      </div>
    );
  }

  const pendingCount = items.filter((i) => i.status === "Pending").length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Shared Shopping List
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Real-time grocery &amp; household checklist for{" "}
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {activeRoom?.name}
            </span>{" "}
            · {pendingCount} pending
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setTab("list")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === "list"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              Active List
            </button>
            <button
              type="button"
              onClick={() => setTab("history")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === "history"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Purchase History ({purchases.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowAdd((v) => !v);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Add Grocery Item
          </button>
        </div>
      </div>

      {successMsg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          {successMsg}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Add / Edit Form */}
      {showAdd ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSuccessMsg(null);
            submitItem(false);
          }}
          className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-900/60 dark:bg-slate-900"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingItem
                  ? `Edit "${editingItem.item_name}"`
                  : isSimpleUserMode
                  ? "Add Product & Payer"
                  : "Add New Shopping Item"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Added by:{" "}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {editingItem?.added_by_profile?.full_name ?? profile?.full_name}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAdd(false);
                resetForm();
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>

          {isSimpleUserMode && !editingItem ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g., Rice, Milk, Cooking Oil"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Rate (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={estimatedPrice}
                  onChange={(e) => setEstimatedPrice(e.target.value)}
                  placeholder="e.g., 150"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Who Pay for the Product
                </label>
                <select
                  value={buyerId || profile?.id || ""}
                  onChange={(e) => setBuyerId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.profile?.full_name ?? m.user_id} ({m.profile?.user_id_code})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Item Name
              </label>
              <input
                type="text"
                required
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="e.g., Sona Masoori Rice, Milk, Cooking Oil"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {SHOPPING_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Quantity
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Unit
                </label>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {SHOPPING_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Estimated Price (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={estimatedPrice}
                onChange={(e) => setEstimatedPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {!editingItem ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Purchase Status
                </label>
                <select
                  value={itemStatus}
                  onChange={(e) => {
                    const next = e.target.value as "Pending" | "Purchased";
                    setItemStatus(next);
                    if (next === "Purchased") {
                      if (!buyerId && profile?.id) setBuyerId(profile.id);
                      if (!addActualPrice) setAddActualPrice(estimatedPrice);
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="Pending">Pending (Need to Buy)</option>
                  <option value="Purchased">Already Purchased</option>
                </select>
              </div>
            ) : null}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {itemStatus === "Purchased" && !editingItem
                  ? "Who Bought Product (Name)"
                  : "Who Will Buy (Name)"}
              </label>
              <select
                value={buyerId}
                onChange={(e) => setBuyerId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {itemStatus === "Pending" || editingItem ? (
                  <option value="">Anyone in Room (Shared)</option>
                ) : null}
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.profile?.full_name ?? m.user_id} ({m.profile?.user_id_code})
                  </option>
                ))}
              </select>
            </div>

            {itemStatus === "Purchased" && !editingItem ? (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Actual Purchase Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={addActualPrice}
                    onChange={(e) => setAddActualPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Funded From
                  </label>
                  <select
                    value={addFundedFrom}
                    onChange={(e) =>
                      setAddFundedFrom(e.target.value as "maintenance" | "personal")
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="maintenance">Room Maintenance Pool</option>
                    <option value="personal">Paid Personally (Split Equally)</option>
                  </select>
                </div>
              </>
            ) : null}

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Notes (optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Brand preference or store hint"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {itemStatus === "Purchased" && !editingItem ? (
              <div className="sm:col-span-2">
                <ReceiptUpload
                  folder="shopping"
                  value={addReceiptUrl}
                  onChange={setAddReceiptUrl}
                />
              </div>
            ) : null}
          </div>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAdd(false);
                resetForm();
              }}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting
                ? "Saving..."
                : editingItem
                ? "Save Changes"
                : isSimpleUserMode
                ? "Save Product"
                : "Add to Shared List"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Filter Bar */}
      <div className="grid gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search items, categories, roommates..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        {tab === "list" ? (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="ALL">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Purchased">Purchased</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        ) : null}

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Categories</option>
          {SHOPPING_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Roommates</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.profile?.full_name ?? m.user_id}
            </option>
          ))}
        </select>

        <div className="flex gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            title="From date"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            title="To date"
          />
        </div>
      </div>

      {/* Content Table */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
          Loading shared shopping data...
        </div>
      ) : tab === "list" ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Quantity</th>
                  <th className="px-4 py-3">Est. / Actual Price</th>
                  <th className="px-4 py-3">Added By</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                      No shopping items match your filters.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const isOwner = item.added_by === profile?.id;
                    const canModify =
                      item.status === "Pending" && (isOwner || profile?.role === "admin");

                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {item.item_name}
                            </span>
                          </div>
                          {item.notes ? (
                            <p className="text-xs text-slate-500">{item.notes}</p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          {item.category}
                        </td>
                        <td className="px-4 py-3 font-medium tabular-nums">
                          {item.quantity} {item.unit}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {item.status === "Purchased" && item.actual_price !== null ? (
                            <div>
                              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                {formatCurrency(Number(item.actual_price))}
                              </span>
                              <span className="ml-1.5 text-xs text-slate-400 line-through">
                                {formatCurrency(Number(item.estimated_price))}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-700 dark:text-slate-300">
                              {formatCurrency(Number(item.estimated_price))}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {item.added_by_profile?.full_name ?? "Member"}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {new Date(item.created_at).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                            })}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={item.status} />
                          {item.purchased_by_profile ? (
                            <p className="mt-1 text-[11px] text-slate-500">
                              bought by {item.purchased_by_profile.full_name}
                            </p>
                          ) : item.assigned_to_profile ? (
                            <p className="mt-1 text-[11px] text-indigo-600 dark:text-indigo-400">
                              buyer: {item.assigned_to_profile.full_name}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {item.status === "Pending" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setPurchasingItem(item);
                                  setActualPrice(String(item.estimated_price || ""));
                                  setPurchaseBuyerId(item.assigned_to ?? profile?.id ?? "");
                                  setReceiptUrl("");
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Bought
                              </button>
                            ) : null}

                            {canModify ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEdit(item)}
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                  title="Edit your item"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCancelTarget(item)}
                                  className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:hover:bg-rose-950/40"
                                  title="Cancel item"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : null}

                            {item.receipt_url ? (
                              <a
                                href={item.receipt_url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-lg border border-slate-200 p-1.5 text-indigo-600 hover:bg-indigo-50 dark:border-slate-700"
                                title="View Receipt"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Purchased Date</th>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Qty</th>
                  <th className="px-4 py-3">Actual Price</th>
                  <th className="px-4 py-3">Purchased By</th>
                  <th className="px-4 py-3">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {purchases.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                      No permanent purchase history recorded yet.
                    </td>
                  </tr>
                ) : (
                  purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {new Date(p.purchased_at).toLocaleString("en-IN", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {p.item_name}
                      </td>
                      <td className="px-4 py-3 text-xs">{p.category}</td>
                      <td className="px-4 py-3 tabular-nums">
                        {p.quantity} {p.unit}
                      </td>
                      <td className="px-4 py-3 font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                        {formatCurrency(Number(p.actual_price))}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">
                        {p.purchased_by_profile?.full_name ?? "Member"}
                      </td>
                      <td className="px-4 py-3">
                        {p.receipt_url ? (
                          <a
                            href={p.receipt_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
                          >
                            View <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mark as Purchased Modal */}
      {purchasingItem ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={submitPurchase}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Mark Item Purchased
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {purchasingItem.item_name} ({purchasingItem.quantity} {purchasingItem.unit})
            </p>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Purchased By (Who Bought It)
                </label>
                <select
                  value={purchaseBuyerId || profile?.id || ""}
                  onChange={(e) => setPurchaseBuyerId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.profile?.full_name ?? m.user_id} ({m.profile?.user_id_code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Actual Purchase Price (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={actualPrice}
                  onChange={(e) => setActualPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Funded From
                </label>
                <select
                  value={fundedFrom}
                  onChange={(e) =>
                    setFundedFrom(e.target.value as "maintenance" | "personal")
                  }
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="maintenance">Room Weekly Maintenance Pool</option>
                  <option value="personal">Paid Personally (Split Equally)</option>
                </select>
              </div>

              <ReceiptUpload
                folder="shopping"
                value={receiptUrl}
                onChange={setReceiptUrl}
              />
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPurchasingItem(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {submitting ? "Recording..." : "Confirm Purchase"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Duplicate Warning Confirmation */}
      <ConfirmDialog
        open={Boolean(duplicateWarning)}
        title="Possible Duplicate Item"
        description={duplicateWarning?.message ?? ""}
        confirmLabel="Add Anyway"
        variant="warning"
        loading={submitting}
        onConfirm={() => submitItem(true)}
        onCancel={() => setDuplicateWarning(null)}
      />

      {/* Cancel Item Confirmation */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel Shopping Item"
        description={`Cancel "${cancelTarget?.item_name}"? Cancelled items are excluded from expenses.`}
        confirmLabel="Cancel Item"
        variant="danger"
        loading={submitting}
        onConfirm={confirmCancelItem}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
