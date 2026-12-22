import { getDb } from "@/lib/db";

export interface SplitItemSnapshot {
  kind: "bill" | "purchase";
  id: string;
  title: string;
  category: string;
  amount: number;
  paid_by_name: string | null;
  item_date: string;
}

/**
 * Parses a stored JSON items_snapshot array safely.
 */
export function parseSplitItemsSnapshot(raw: unknown): SplitItemSnapshot[] {
  try {
    const parsed = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(parsed) ? (parsed as SplitItemSnapshot[]) : [];
  } catch {
    return [];
  }
}

/**
 * Builds a complete snapshot of selected bills and bought products for Date View Details.
 */
export function buildSplitItemsSnapshot(
  roomId: string,
  billIds: string[],
  purchaseIds: string[]
): SplitItemSnapshot[] {
  const db = getDb();
  const items: SplitItemSnapshot[] = [];

  if (billIds.length > 0) {
    const placeholders = billIds.map(() => "?").join(",");
    const bills = db
      .prepare(`
        SELECT b.id, b.title, b.bill_type, b.amount, b.due_date, pb.full_name AS paid_by_name
        FROM bills b
        LEFT JOIN expenses e ON e.id = b.expense_id
        LEFT JOIN profiles pb ON pb.id = COALESCE(b.paid_by, e.paid_by)
        WHERE b.room_id = ? AND b.id IN (${placeholders})
      `)
      .all(roomId, ...billIds) as {
      id: string;
      title: string;
      bill_type: string;
      amount: number;
      due_date: string;
      paid_by_name: string | null;
    }[];

    for (const b of bills) {
      items.push({
        kind: "bill",
        id: b.id,
        title: b.title,
        category: b.bill_type,
        amount: Number(b.amount),
        paid_by_name: b.paid_by_name,
        item_date: b.due_date,
      });
    }
  }

  if (purchaseIds.length > 0) {
    const placeholders = purchaseIds.map(() => "?").join(",");
    const purchases = db
      .prepare(`
        SELECT p.id, p.item_name, p.category, p.actual_price, p.purchased_at, prof.full_name AS paid_by_name
        FROM purchases p
        LEFT JOIN profiles prof ON prof.id = p.purchased_by
        WHERE p.room_id = ? AND p.id IN (${placeholders})
      `)
      .all(roomId, ...purchaseIds) as {
      id: string;
      item_name: string;
      category: string;
      actual_price: number;
      purchased_at: string;
      paid_by_name: string | null;
    }[];

    for (const p of purchases) {
      items.push({
        kind: "purchase",
        id: p.id,
        title: p.item_name,
        category: p.category,
        amount: Number(p.actual_price),
        paid_by_name: p.paid_by_name,
        item_date: p.purchased_at.slice(0, 10),
      });
    }
  }

  return items;
}
