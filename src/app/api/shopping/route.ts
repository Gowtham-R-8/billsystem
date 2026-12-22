import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { persistDb } from "@/lib/db";
import { findDuplicateShoppingItems } from "@/lib/calculations";
import { notifyRoomMembers, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import {
  recordPurchaseAndExpense,
  resolveRoomBuyerId,
} from "@/lib/shopping-purchase";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  if (!roomId) return apiError("roomId is required.", 400);

  const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
  if (!hasAccess) return apiError("Forbidden for this room.", 403);

  const status = req.nextUrl.searchParams.get("status");
  const category = req.nextUrl.searchParams.get("category");
  const addedBy = req.nextUrl.searchParams.get("addedBy");
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const search = req.nextUrl.searchParams.get("search")?.trim().toLowerCase();

  const db = getDb();

  const itemClauses = ["si.room_id = ?"];
  const itemParams: string[] = [roomId];
  if (status && status !== "ALL") {
    itemClauses.push("si.status = ?");
    itemParams.push(status);
  }
  if (category && category !== "ALL") {
    itemClauses.push("si.category = ?");
    itemParams.push(category);
  }
  if (addedBy && addedBy !== "ALL") {
    itemClauses.push("si.added_by = ?");
    itemParams.push(addedBy);
  }
  if (from) {
    itemClauses.push("si.created_at >= ?");
    itemParams.push(`${from}T00:00:00Z`);
  }
  if (to) {
    itemClauses.push("si.created_at <= ?");
    itemParams.push(`${to}T23:59:59Z`);
  }

  const rawItems = db
    .prepare(`
      SELECT si.*,
        a.full_name as a_name, a.user_id_code as a_code,
        asgn.full_name as asgn_name, asgn.user_id_code as asgn_code,
        pb.full_name as p_name, pb.user_id_code as p_code
      FROM shopping_items si
      INNER JOIN profiles a ON a.id = si.added_by
      LEFT JOIN profiles asgn ON asgn.id = si.assigned_to
      LEFT JOIN profiles pb ON pb.id = si.purchased_by
      WHERE ${itemClauses.join(" AND ")}
      ORDER BY si.created_at DESC
    `)
    .all(...itemParams) as Record<string, unknown>[];

  const items = rawItems.map((r) => ({
    ...r,
    is_low_stock: Boolean(r.is_low_stock),
    added_by_profile: { id: r.added_by, full_name: r.a_name, user_id_code: r.a_code },
    assigned_to_profile: r.assigned_to
      ? { id: r.assigned_to, full_name: r.asgn_name, user_id_code: r.asgn_code }
      : null,
    purchased_by_profile: r.purchased_by
      ? { id: r.purchased_by, full_name: r.p_name, user_id_code: r.p_code }
      : null,
  }));

  const purchClauses = ["p.room_id = ?"];
  const purchParams: string[] = [roomId];
  if (category && category !== "ALL") {
    purchClauses.push("p.category = ?");
    purchParams.push(category);
  }
  if (addedBy && addedBy !== "ALL") {
    purchClauses.push("p.purchased_by = ?");
    purchParams.push(addedBy);
  }
  if (from) {
    purchClauses.push("p.purchased_at >= ?");
    purchParams.push(`${from}T00:00:00Z`);
  }
  if (to) {
    purchClauses.push("p.purchased_at <= ?");
    purchParams.push(`${to}T23:59:59Z`);
  }

  const rawPurchases = db
    .prepare(`
      SELECT p.*, pb.full_name as p_name, pb.user_id_code as p_code, si.added_by as item_added_by
      FROM purchases p
      INNER JOIN profiles pb ON pb.id = p.purchased_by
      LEFT JOIN shopping_items si ON si.id = p.shopping_item_id
      WHERE ${purchClauses.join(" AND ")}
      ORDER BY p.purchased_at DESC
    `)
    .all(...purchParams) as Record<string, unknown>[];

  const purchases = rawPurchases.map((r) => ({
    ...r,
    added_by: r.item_added_by ?? r.purchased_by,
    purchased_by_profile: {
      id: r.purchased_by,
      full_name: r.p_name,
      user_id_code: r.p_code,
    },
  }));

  const filteredItems = search
    ? items.filter(
        (i: Record<string, unknown> & { added_by_profile?: { full_name?: unknown } }) =>
          String(i.item_name).toLowerCase().includes(search) ||
          String(i.category).toLowerCase().includes(search) ||
          String(i.added_by_profile?.full_name ?? "")
            .toLowerCase()
            .includes(search)
      )
    : items;

  const filteredPurchases = search
    ? purchases.filter(
        (p: Record<string, unknown> & { purchased_by_profile?: { full_name?: unknown } }) =>
          String(p.item_name).toLowerCase().includes(search) ||
          String(p.category).toLowerCase().includes(search) ||
          String(p.purchased_by_profile?.full_name ?? "")
            .toLowerCase()
            .includes(search)
      )
    : purchases;

  return apiOk({ items: filteredItems, purchases: filteredPurchases });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const roomId = String(body.room_id ?? "");
    const itemName = String(body.item_name ?? "").trim();
    const category = String(body.category ?? "Groceries").trim();
    const quantity = Number(body.quantity ?? 1);
    const unit = String(body.unit ?? "kg").trim();
    const estimatedPrice = Number(body.estimated_price ?? 0);
    const isLowStock = Boolean(body.is_low_stock);
    const notes = body.notes ? String(body.notes).trim() : null;
    const forceDuplicate = Boolean(body.force_duplicate);
    const initialStatus = body.status === "Purchased" ? "Purchased" : "Pending";

    if (!roomId || !itemName) {
      return apiError("Room and item name are required.", 400);
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return apiError("Quantity must be greater than zero.", 400);
    }
    if (!Number.isFinite(estimatedPrice) || estimatedPrice < 0) {
      return apiError("Estimated price cannot be negative.", 400);
    }

    const hasAccess = await verifyRoomAccess(ctx.userId, ctx.profile.role, roomId);
    if (!hasAccess) return apiError("Forbidden for this room.", 403);

    const db = getDb();

    if (!forceDuplicate && initialStatus === "Pending") {
      const pendingItems = db
        .prepare(
          "SELECT id, item_name, quantity, unit, status FROM shopping_items WHERE room_id = ? AND status = 'Pending'"
        )
        .all(roomId) as {
        id: string;
        item_name: string;
        quantity: number;
        unit: string;
        status: string;
      }[];

      const duplicates = findDuplicateShoppingItems(itemName, pendingItems);
      if (duplicates.length > 0) {
        return apiError(
          `Similar pending item(s) already on the list: ${duplicates
            .map((d) => `${d.item_name} (${d.quantity} ${d.unit})`)
            .join(", ")}. Confirm to add anyway.`,
          409,
          { code: "DUPLICATE_ITEM", duplicates }
        );
      }
    }

    const itemId = randomUUID();
    const now = new Date().toISOString();
    const requestedPurchaseDate =
      typeof body.purchase_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.purchase_date)
        ? body.purchase_date
        : null;
    const purchasedAt = requestedPurchaseDate
      ? `${requestedPurchaseDate}T12:00:00.000Z`
      : now;

    const assignedTo = body.assigned_to
      ? resolveRoomBuyerId(roomId, body.assigned_to, ctx.userId)
      : null;

    if (initialStatus === "Purchased") {
      const actualPrice = Number(body.actual_price ?? estimatedPrice);
      if (!Number.isFinite(actualPrice) || actualPrice < 0) {
        return apiError("Actual purchase price must be 0 or greater.", 400);
      }
      const buyerId = resolveRoomBuyerId(
        roomId,
        body.purchased_by ?? body.assigned_to,
        ctx.userId
      );
      const receiptUrl = body.receipt_url ? String(body.receipt_url) : null;
      const fundedFrom = body.funded_from === "personal" ? "personal" : "maintenance";

      db.prepare(`
        INSERT INTO shopping_items (id, room_id, item_name, category, quantity, unit, estimated_price, actual_price, status, is_low_stock, notes, added_by, assigned_to, purchased_by, purchased_at, receipt_url, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Purchased', 0, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        itemId,
        roomId,
        itemName,
        category,
        quantity,
        unit,
        estimatedPrice,
        actualPrice,
        notes,
        ctx.userId,
        buyerId,
        buyerId,
        purchasedAt,
        receiptUrl,
        now,
        now
      );

      recordPurchaseAndExpense({
        roomId,
        shoppingItemId: itemId,
        itemName,
        category,
        quantity,
        unit,
        estimatedPrice,
        actualPrice,
        purchasedBy: buyerId,
        createdBy: ctx.userId,
        purchasedAt,
        receiptUrl,
        fundedFrom,
        notes,
        recordExpense: body.record_expense !== false,
      });

      const buyerProf = db
        .prepare("SELECT full_name FROM profiles WHERE id = ?")
        .get(buyerId) as { full_name: string } | undefined;
      const buyerName = buyerProf?.full_name ?? ctx.profile.full_name;

      await notifyRoomMembers({
        roomId,
        excludeUserId: ctx.userId,
        type: "shopping_purchased",
        title: "Shopping Item Purchased",
        message: `${buyerName} bought ${itemName} (${quantity} ${unit}) for ₹${actualPrice}.`,
        link: "/dashboard/shopping",
      });

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "PURCHASE",
        entityType: "shopping_item",
        entityId: itemId,
        summary: `Added & marked purchased: ${itemName} by ${buyerName} for ₹${actualPrice}`,
        newValues: {
          item_name: itemName,
          purchased_by: buyerId,
          actual_price: actualPrice,
        },
      });
    } else {
      db.prepare(`
        INSERT INTO shopping_items (id, room_id, item_name, category, quantity, unit, estimated_price, status, is_low_stock, notes, added_by, assigned_to, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?)
      `).run(
        itemId,
        roomId,
        itemName,
        category,
        quantity,
        unit,
        estimatedPrice,
        isLowStock ? 1 : 0,
        notes,
        ctx.userId,
        assignedTo,
        now,
        now
      );

      await notifyRoomMembers({
        roomId,
        excludeUserId: ctx.userId,
        type: "shopping_added",
        title: "New Shopping Item Added",
        message: `${ctx.profile.full_name} added ${itemName} (${quantity} ${unit}, est. ₹${estimatedPrice}).`,
        link: "/dashboard/shopping",
      });

      await recordAuditLog({
        roomId,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "CREATE",
        entityType: "shopping_item",
        entityId: itemId,
        summary: `Added ${itemName} (${quantity} ${unit}) to shared shopping list`,
        newValues: {
          item_name: itemName,
          quantity,
          unit,
          estimated_price: estimatedPrice,
          assigned_to: assignedTo,
        },
      });
    }

    const item = db.prepare("SELECT * FROM shopping_items WHERE id = ?").get(itemId);
    emitRealtimeEvent("shopping_updated", roomId);
    await persistDb();
    return apiOk({ item }, 201);
  } catch (err) {
    console.error("Add shopping item error:", err);
    return apiError("Failed to add shopping item.", 500);
  }
}

export async function DELETE(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const roomId = req.nextUrl.searchParams.get("roomId");
  const dateParam = req.nextUrl.searchParams.get("date");
  const date =
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null;
  if (!roomId) return apiError("roomId is required.", 400);

  const db = getDb();

  if (date) {
    const targetPurchases = db
      .prepare(`
        SELECT id, shopping_item_id, item_name, quantity, unit, actual_price, purchased_by, purchased_at
        FROM purchases
        WHERE room_id = ?
          AND (substr(purchased_at, 1, 10) = ? OR substr(created_at, 1, 10) = ?)
      `)
      .all(roomId, date, date) as {
      id: string;
      shopping_item_id: string | null;
      item_name: string;
      quantity: number;
      unit: string;
      actual_price: number;
      purchased_by: string;
      purchased_at: string;
    }[];

    if (targetPurchases.length === 0) {
      return apiOk({ deletedCount: 0 });
    }

    const purchaseIds = targetPurchases.map((p) => p.id);
    const pPlaceholders = purchaseIds.map(() => "?").join(",");
    const resPurchases = db
      .prepare(`DELETE FROM purchases WHERE room_id = ? AND id IN (${pPlaceholders})`)
      .run(roomId, ...purchaseIds);

    const shoppingItemIds = targetPurchases
      .map((p) => p.shopping_item_id)
      .filter((sid): sid is string => Boolean(sid));
    if (shoppingItemIds.length > 0) {
      const siPlaceholders = shoppingItemIds.map(() => "?").join(",");
      db.prepare(
        `DELETE FROM shopping_items WHERE room_id = ? AND id IN (${siPlaceholders})`
      ).run(roomId, ...shoppingItemIds);
    }

    const deleteAutoExpense = db.prepare(`
      DELETE FROM expenses
      WHERE room_id = ?
        AND title = ?
        AND paid_by = ?
        AND amount = ?
        AND created_at = ?
        AND description = 'Auto-recorded from shared shopping list'
    `);
    for (const p of targetPurchases) {
      deleteAutoExpense.run(
        roomId,
        `Purchased: ${p.item_name} (${p.quantity} ${p.unit})`,
        p.purchased_by,
        Number(p.actual_price),
        p.purchased_at
      );
    }

    // Remove date split sessions that only held those deleted products, or prune purchase_ids
    const deletedSet = new Set(purchaseIds);
    const sessions = db
      .prepare(
        "SELECT id, bill_ids, purchase_ids FROM bill_split_sessions WHERE room_id = ? AND bill_date = ?"
      )
      .all(roomId, date) as { id: string; bill_ids: string; purchase_ids: string }[];
    for (const s of sessions) {
      let pIds: string[] = [];
      let bIds: string[] = [];
      try {
        pIds = JSON.parse(s.purchase_ids || "[]");
        bIds = JSON.parse(s.bill_ids || "[]");
      } catch {
        pIds = [];
        bIds = [];
      }
      const remainingPurchases = pIds.filter((pid) => !deletedSet.has(pid));
      if (bIds.length === 0 && remainingPurchases.length === 0) {
        db.prepare("DELETE FROM bill_split_sessions WHERE id = ?").run(s.id);
      } else if (remainingPurchases.length !== pIds.length) {
        db.prepare(
          "UPDATE bill_split_sessions SET purchase_ids = ? WHERE id = ?"
        ).run(JSON.stringify(remainingPurchases), s.id);
      }
    }

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "DELETE_DATE_PRODUCTS",
      entityType: "purchase",
      summary: `Removed ${Number(resPurchases.changes ?? 0)} bought product(s) for ${date}`,
      oldValues: { date, deleted_count: Number(resPurchases.changes ?? 0) },
    });

    emitRealtimeEvent("shopping_updated", roomId);
    emitRealtimeEvent("expenses_updated", roomId);
    await persistDb();
    return apiOk({ deletedCount: Number(resPurchases.changes ?? 0), date });
  }

  const resPurchases = db
    .prepare("DELETE FROM purchases WHERE room_id = ?")
    .run(roomId);
  db.prepare("DELETE FROM shopping_items WHERE room_id = ?").run(roomId);
  db.prepare(`
    DELETE FROM expenses
    WHERE room_id = ? AND description = 'Auto-recorded from shared shopping list'
  `).run(roomId);
  db.prepare(
    "DELETE FROM bill_split_sessions WHERE room_id = ? AND bill_ids = '[]'"
  ).run(roomId);
  db.prepare(
    "UPDATE bill_split_sessions SET purchase_ids = '[]' WHERE room_id = ?"
  ).run(roomId);
  db.prepare(
    "DELETE FROM split_settlements WHERE room_id = ? AND split_source = 'shopping'"
  ).run(roomId);

  await recordAuditLog({
    roomId,
    actorId: ctx.userId,
    actorName: ctx.profile.full_name,
    action: "DELETE_ALL_PRODUCTS",
    entityType: "purchase",
    summary: `Removed all ${Number(resPurchases.changes ?? 0)} bought product(s) for room`,
  });

  emitRealtimeEvent("shopping_updated", roomId);
  emitRealtimeEvent("expenses_updated", roomId);
  await persistDb();
  return apiOk({ deletedCount: Number(resPurchases.changes ?? 0) });
}
