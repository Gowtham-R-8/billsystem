import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin, requireAuth, verifyRoomAccess } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { calculateExpenseSplits } from "@/lib/calculations";
import { notifyRoomMembers, recordAuditLog } from "@/lib/audit";
import { emitRealtimeEvent } from "@/lib/realtime";
import {
  recordPurchaseAndExpense,
  resolveRoomBuyerId,
} from "@/lib/shopping-purchase";
import type { Purchase, ShoppingItem } from "@/types/database";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const db = getDb();
    const body = await req.json();
    const action = String(body.action ?? "edit");
    const now = new Date().toISOString();

    if (action === "edit_purchase") {
      const purchaseRow = (body.purchase_id
        ? db
            .prepare("SELECT * FROM purchases WHERE id = ?")
            .get(String(body.purchase_id))
        : db
            .prepare("SELECT * FROM purchases WHERE shopping_item_id = ? OR id = ? LIMIT 1")
            .get(id, id)) as Purchase | undefined;

      if (!purchaseRow) {
        return apiError("Purchased product record not found.", 404);
      }

      const hasPurchaseAccess = await verifyRoomAccess(
        ctx.userId,
        ctx.profile.role,
        purchaseRow.room_id
      );
      if (!hasPurchaseAccess) return apiError("Forbidden for this room.", 403);

      const linkedItem = purchaseRow.shopping_item_id
        ? (db
            .prepare("SELECT * FROM shopping_items WHERE id = ?")
            .get(purchaseRow.shopping_item_id) as ShoppingItem | undefined)
        : undefined;

      const isAuthorizedEditor =
        ctx.profile.role === "admin" ||
        purchaseRow.purchased_by === ctx.userId ||
        linkedItem?.added_by === ctx.userId;

      if (!isAuthorizedEditor) {
        return apiError(
          "Only the user who added or paid for this product (or Admin) can edit it.",
          403
        );
      }

      const nextName =
        typeof body.item_name === "string" && body.item_name.trim()
          ? body.item_name.trim()
          : purchaseRow.item_name;
      const nextPrice =
        body.actual_price !== undefined
          ? Number(body.actual_price)
          : Number(purchaseRow.actual_price);
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        return apiError("Valid product rate greater than 0 is required.", 400);
      }

      const nextBuyerId =
        body.purchased_by !== undefined
          ? resolveRoomBuyerId(
              purchaseRow.room_id,
              body.purchased_by,
              purchaseRow.purchased_by
            )
          : purchaseRow.purchased_by;

      const requestedDate =
        typeof body.purchase_date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(body.purchase_date)
          ? `${body.purchase_date}T12:00:00.000Z`
          : purchaseRow.purchased_at;

      // Update purchases row
      db.prepare(`
        UPDATE purchases
        SET item_name = ?, estimated_price = ?, actual_price = ?, purchased_by = ?, purchased_at = ?
        WHERE id = ?
      `).run(
        nextName,
        nextPrice,
        nextPrice,
        nextBuyerId,
        requestedDate,
        purchaseRow.id
      );

      // Update linked shopping_item row if present
      if (linkedItem) {
        db.prepare(`
          UPDATE shopping_items
          SET item_name = ?, estimated_price = ?, actual_price = ?, assigned_to = ?, purchased_by = ?, purchased_at = ?, updated_at = ?
          WHERE id = ?
        `).run(
          nextName,
          nextPrice,
          nextPrice,
          nextBuyerId,
          nextBuyerId,
          requestedDate,
          now,
          linkedItem.id
        );
      }

      // Sync linked auto-recorded expense & splits if present
      const linkedExpense = db
        .prepare(`
          SELECT id, funded_from
          FROM expenses
          WHERE room_id = ?
            AND title = ?
            AND paid_by = ?
            AND amount = ?
            AND created_at = ?
            AND description = 'Auto-recorded from shared shopping list'
          LIMIT 1
        `)
        .get(
          purchaseRow.room_id,
          `Purchased: ${purchaseRow.item_name} (${purchaseRow.quantity} ${purchaseRow.unit})`,
          purchaseRow.purchased_by,
          Number(purchaseRow.actual_price),
          purchaseRow.purchased_at
        ) as { id: string; funded_from: string } | undefined;

      if (linkedExpense) {
        db.prepare(`
          UPDATE expenses
          SET title = ?, amount = ?, paid_by = ?, expense_date = ?, created_at = ?, updated_at = ?
          WHERE id = ?
        `).run(
          `Purchased: ${nextName} (${purchaseRow.quantity} ${purchaseRow.unit})`,
          nextPrice,
          nextBuyerId,
          requestedDate.slice(0, 10),
          requestedDate,
          now,
          linkedExpense.id
        );

        const members = db
          .prepare(
            "SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1"
          )
          .all(purchaseRow.room_id) as { user_id: string }[];

        if (members.length > 0) {
          db.prepare("DELETE FROM expense_splits WHERE expense_id = ?").run(
            linkedExpense.id
          );
          const splits = calculateExpenseSplits(
            nextPrice,
            "equal",
            members.map((m) => ({ userId: m.user_id }))
          );
          const insertSplit = db.prepare(`
            INSERT INTO expense_splits (id, expense_id, user_id, share_amount, share_percentage, is_settled, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `);
          for (const s of splits) {
            const settled =
              linkedExpense.funded_from === "maintenance" || s.user_id === nextBuyerId
                ? 1
                : 0;
            insertSplit.run(
              randomUUID(),
              linkedExpense.id,
              s.user_id,
              s.share_amount,
              s.share_percentage,
              settled,
              now
            );
          }
        }
      }

      // Also update purchases.created_at when requestedDate changes so expense link keeps matching on subsequent edits
      if (requestedDate !== purchaseRow.purchased_at) {
        db.prepare("UPDATE purchases SET created_at = ? WHERE id = ?").run(
          requestedDate,
          purchaseRow.id
        );
      }

      await recordAuditLog({
        roomId: purchaseRow.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "UPDATE",
        entityType: "purchase",
        entityId: purchaseRow.id,
        summary: `Updated bought product "${purchaseRow.item_name}" (₹${purchaseRow.actual_price}) to "${nextName}" (₹${nextPrice})`,
        oldValues: {
          item_name: purchaseRow.item_name,
          actual_price: purchaseRow.actual_price,
          purchased_by: purchaseRow.purchased_by,
          purchased_at: purchaseRow.purchased_at,
        },
        newValues: {
          item_name: nextName,
          actual_price: nextPrice,
          purchased_by: nextBuyerId,
          purchased_at: requestedDate,
        },
      });

      emitRealtimeEvent("shopping_updated", purchaseRow.room_id);
      emitRealtimeEvent("expenses_updated", purchaseRow.room_id);

      const updatedPurchase = db
        .prepare("SELECT * FROM purchases WHERE id = ?")
        .get(purchaseRow.id);
      await persistDb();
      return apiOk({ purchase: updatedPurchase });
    }

    const existing = db
      .prepare("SELECT * FROM shopping_items WHERE id = ?")
      .get(id) as ShoppingItem | undefined;
    if (!existing) return apiError("Shopping item not found.", 404);

    const hasAccess = await verifyRoomAccess(
      ctx.userId,
      ctx.profile.role,
      existing.room_id
    );
    if (!hasAccess) return apiError("Forbidden for this room.", 403);

    if (action === "purchase") {
      if (existing.status !== "Pending") {
        return apiError(`Item is already ${existing.status}.`, 400);
      }

      const actualPrice = Number(body.actual_price ?? existing.estimated_price ?? 0);
      if (!Number.isFinite(actualPrice) || actualPrice < 0) {
        return apiError("Actual purchase price must be 0 or greater.", 400);
      }

      const buyerId = resolveRoomBuyerId(
        existing.room_id,
        body.purchased_by,
        ctx.userId
      );
      const receiptUrl = body.receipt_url ? String(body.receipt_url) : existing.receipt_url;
      const fundedFrom = body.funded_from === "personal" ? "personal" : "maintenance";

      db.prepare(`
        UPDATE shopping_items
        SET status = 'Purchased', actual_price = ?, purchased_by = ?, purchased_at = ?, receipt_url = ?, is_low_stock = 0, updated_at = ?
        WHERE id = ?
      `).run(actualPrice, buyerId, now, receiptUrl, now, id);

      const purchaseId = recordPurchaseAndExpense({
        roomId: existing.room_id,
        shoppingItemId: existing.id,
        itemName: existing.item_name,
        category: existing.category,
        quantity: existing.quantity,
        unit: existing.unit,
        estimatedPrice: existing.estimated_price,
        actualPrice,
        purchasedBy: buyerId,
        createdBy: ctx.userId,
        purchasedAt: now,
        receiptUrl,
        fundedFrom,
        notes: body.notes ? String(body.notes) : existing.notes,
        recordExpense: body.record_expense !== false,
      });

      const buyerProf = db
        .prepare("SELECT full_name FROM profiles WHERE id = ?")
        .get(buyerId) as { full_name: string } | undefined;
      const buyerName = buyerProf?.full_name ?? ctx.profile.full_name;

      await notifyRoomMembers({
        roomId: existing.room_id,
        excludeUserId: ctx.userId,
        type: "shopping_purchased",
        title: "Shopping Item Purchased",
        message: `${buyerName} bought ${existing.item_name} (${existing.quantity} ${existing.unit}) for ₹${actualPrice}.`,
        link: "/dashboard/shopping",
      });

      await recordAuditLog({
        roomId: existing.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "PURCHASE",
        entityType: "shopping_item",
        entityId: id,
        summary: `Purchased ${existing.item_name} by ${buyerName} for ₹${actualPrice}`,
        oldValues: { status: "Pending" },
        newValues: { status: "Purchased", actual_price: actualPrice, purchased_by: buyerId },
      });

      emitRealtimeEvent("shopping_updated", existing.room_id);
      const updated = db.prepare("SELECT * FROM shopping_items WHERE id = ?").get(id);
      const purchase = db.prepare("SELECT * FROM purchases WHERE id = ?").get(purchaseId);
      await persistDb();
      return apiOk({ item: updated, purchase });
    }

    const isOwner = existing.added_by === ctx.userId;
    if (!isOwner && ctx.profile.role !== "admin") {
      return apiError(
        "Only the user who added this item (or Admin) can edit or cancel it.",
        403
      );
    }

    if (existing.status !== "Pending" && ctx.profile.role !== "admin") {
      return apiError("Only Pending shopping items can be edited or cancelled.", 400);
    }

    if (action === "cancel") {
      db.prepare(
        "UPDATE shopping_items SET status = 'Cancelled', updated_at = ? WHERE id = ?"
      ).run(now, id);

      await recordAuditLog({
        roomId: existing.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: "CANCEL",
        entityType: "shopping_item",
        entityId: id,
        summary: `Cancelled shopping item "${existing.item_name}"`,
        oldValues: { status: existing.status },
        newValues: { status: "Cancelled" },
      });

      emitRealtimeEvent("shopping_updated", existing.room_id);
      const cancelled = db.prepare("SELECT * FROM shopping_items WHERE id = ?").get(id);
      await persistDb();
      return apiOk({ item: cancelled });
    }

    const item_name =
      typeof body.item_name === "string" && body.item_name.trim()
        ? body.item_name.trim()
        : existing.item_name;
    const category =
      typeof body.category === "string" ? body.category.trim() : existing.category;
    const quantity =
      body.quantity !== undefined ? Number(body.quantity) : existing.quantity;
    const unit = typeof body.unit === "string" ? body.unit.trim() : existing.unit;
    const estimated_price =
      body.estimated_price !== undefined
        ? Number(body.estimated_price)
        : existing.estimated_price;
    const is_low_stock =
      typeof body.is_low_stock === "boolean"
        ? body.is_low_stock
          ? 1
          : 0
        : existing.is_low_stock
        ? 1
        : 0;
    const notes =
      body.notes !== undefined
        ? body.notes
          ? String(body.notes)
          : null
        : existing.notes;
    const assigned_to =
      body.assigned_to !== undefined
        ? body.assigned_to
          ? resolveRoomBuyerId(existing.room_id, body.assigned_to, ctx.userId)
          : null
        : existing.assigned_to;

    db.prepare(`
      UPDATE shopping_items
      SET item_name = ?, category = ?, quantity = ?, unit = ?, estimated_price = ?, is_low_stock = ?, notes = ?, assigned_to = ?, updated_at = ?
      WHERE id = ?
    `).run(
      item_name,
      category,
      quantity,
      unit,
      estimated_price,
      is_low_stock,
      notes,
      assigned_to,
      now,
      id
    );

    await recordAuditLog({
      roomId: existing.room_id,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "UPDATE",
      entityType: "shopping_item",
      entityId: id,
      summary: `Edited shopping item "${existing.item_name}"`,
      oldValues: {
        item_name: existing.item_name,
        quantity: existing.quantity,
        estimated_price: existing.estimated_price,
      },
      newValues: { item_name, quantity, estimated_price, assigned_to },
    });

    emitRealtimeEvent("shopping_updated", existing.room_id);
    const updated = db.prepare("SELECT * FROM shopping_items WHERE id = ?").get(id);
    await persistDb();
    return apiOk({ item: updated });
  } catch (err) {
    console.error("Update shopping item error:", err);
    return apiError("Failed to update shopping item.", 500);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  const db = getDb();

  const purchaseRow = db
    .prepare("SELECT * FROM purchases WHERE id = ? OR shopping_item_id = ? LIMIT 1")
    .get(id, id) as Purchase | undefined;

  if (!purchaseRow) {
    const itemRes = db
      .prepare("DELETE FROM shopping_items WHERE id = ?")
      .run(id);
    if (Number(itemRes.changes ?? 0) === 0) {
      return apiError("Product not found.", 404);
    }
    await persistDb();
    return apiOk({ deleted: true });
  }

  db.prepare("DELETE FROM purchases WHERE id = ?").run(purchaseRow.id);
  if (purchaseRow.shopping_item_id) {
    db.prepare("DELETE FROM shopping_items WHERE id = ?").run(
      purchaseRow.shopping_item_id
    );
  }
  db.prepare(`
    DELETE FROM expenses
    WHERE room_id = ?
      AND title = ?
      AND paid_by = ?
      AND amount = ?
      AND created_at = ?
      AND description = 'Auto-recorded from shared shopping list'
  `).run(
    purchaseRow.room_id,
    `Purchased: ${purchaseRow.item_name} (${purchaseRow.quantity} ${purchaseRow.unit})`,
    purchaseRow.purchased_by,
    Number(purchaseRow.actual_price),
    purchaseRow.purchased_at
  );

  await recordAuditLog({
    roomId: purchaseRow.room_id,
    actorId: ctx.userId,
    actorName: ctx.profile.full_name,
    action: "DELETE",
    entityType: "purchase",
    entityId: purchaseRow.id,
    summary: `Removed bought product "${purchaseRow.item_name}" (₹${purchaseRow.actual_price})`,
  });

  emitRealtimeEvent("shopping_updated", purchaseRow.room_id);
  emitRealtimeEvent("expenses_updated", purchaseRow.room_id);
  await persistDb();
  return apiOk({ deleted: true });
}
