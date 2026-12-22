import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { calculateExpenseSplits } from "@/lib/calculations";
import { emitRealtimeEvent } from "@/lib/realtime";
import { EXPENSE_CATEGORIES, type ExpenseCategory } from "@/types/database";

export interface RecordPurchaseParams {
  roomId: string;
  shoppingItemId: string;
  itemName: string;
  category: string;
  quantity: number;
  unit: string;
  estimatedPrice: number;
  actualPrice: number;
  purchasedBy: string;
  createdBy: string;
  purchasedAt: string;
  receiptUrl: string | null;
  fundedFrom: "maintenance" | "personal";
  notes: string | null;
  recordExpense?: boolean;
}

/**
 * Validates that a buyer belongs to the room (or falls back to current user if unassigned).
 */
export function resolveRoomBuyerId(
  roomId: string,
  requestedBuyerId: unknown,
  fallbackUserId: string
): string {
  if (!requestedBuyerId || typeof requestedBuyerId !== "string") {
    return fallbackUserId;
  }
  const db = getDb();
  const member = db
    .prepare(
      "SELECT user_id FROM room_members WHERE room_id = ? AND user_id = ? AND is_active = 1"
    )
    .get(roomId, requestedBuyerId) as { user_id: string } | undefined;

  return member ? member.user_id : fallbackUserId;
}

/**
 * Persists a permanent purchase record and mirrors it into room expenses & splits.
 */
export function recordPurchaseAndExpense(params: RecordPurchaseParams): string {
  const db = getDb();
  const purchaseId = randomUUID();

  db.prepare(`
    INSERT INTO purchases (id, room_id, shopping_item_id, item_name, category, quantity, unit, estimated_price, actual_price, purchased_by, purchased_at, receipt_url, funded_from, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    purchaseId,
    params.roomId,
    params.shoppingItemId,
    params.itemName,
    params.category,
    params.quantity,
    params.unit,
    params.estimatedPrice,
    params.actualPrice,
    params.purchasedBy,
    params.purchasedAt,
    params.receiptUrl,
    params.fundedFrom,
    params.notes,
    params.purchasedAt
  );

  if (params.actualPrice > 0 && params.recordExpense !== false) {
    const mappedCategory: ExpenseCategory = (
      EXPENSE_CATEGORIES as readonly string[]
    ).includes(params.category)
      ? (params.category as ExpenseCategory)
      : "Groceries";

    const expId = randomUUID();
    db.prepare(`
      INSERT INTO expenses (id, room_id, title, amount, category, paid_by, expense_date, receipt_url, description, split_method, funded_from, approval_status, approved_by, approved_at, is_cancelled, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'equal', ?, 'approved', ?, ?, 0, ?, ?, ?)
    `).run(
      expId,
      params.roomId,
      `Purchased: ${params.itemName} (${params.quantity} ${params.unit})`,
      params.actualPrice,
      mappedCategory,
      params.purchasedBy,
      params.purchasedAt.slice(0, 10),
      params.receiptUrl,
      "Auto-recorded from shared shopping list",
      params.fundedFrom === "personal" ? "personal_split" : "maintenance",
      params.createdBy,
      params.purchasedAt,
      params.createdBy,
      params.purchasedAt,
      params.purchasedAt
    );

    const members = db
      .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
      .all(params.roomId) as { user_id: string }[];

    if (members.length > 0) {
      const splits = calculateExpenseSplits(
        params.actualPrice,
        "equal",
        members.map((m) => ({ userId: m.user_id }))
      );
      const insertSplit = db.prepare(`
        INSERT INTO expense_splits (id, expense_id, user_id, share_amount, share_percentage, is_settled, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of splits) {
        const settled =
          params.fundedFrom === "maintenance" || s.user_id === params.purchasedBy ? 1 : 0;
        insertSplit.run(
          randomUUID(),
          expId,
          s.user_id,
          s.share_amount,
          s.share_percentage,
          settled,
          params.purchasedAt
        );
      }
    }
    emitRealtimeEvent("expenses_updated", params.roomId);
  }

  return purchaseId;
}
