import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { notifyRoomMembers, recordAuditLog } from "@/lib/audit";
import {
  buildSplitItemsSnapshot,
  parseSplitItemsSnapshot,
} from "@/lib/bill-split-snapshot";
import { emitRealtimeEvent } from "@/lib/realtime";

interface SessionRow {
  id: string;
  room_id: string;
  title: string;
  bill_date: string;
  bill_ids: string;
  purchase_ids?: string;
  items_snapshot?: string;
  total_amount: number;
  is_settled?: number;
  settled_at?: string | null;
  status: string;
}

function parseJsonIdArray(raw: string | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function storeSettledSessionForViewDetails(
  session: SessionRow,
  actorId: string,
  actorName: string,
  settledAt: string
) {
  const db = getDb();
  const billIds = parseJsonIdArray(session.bill_ids);
  const purchaseIds = parseJsonIdArray(session.purchase_ids);
  let snapshot = parseSplitItemsSnapshot(session.items_snapshot);
  if (snapshot.length === 0 && (billIds.length > 0 || purchaseIds.length > 0)) {
    snapshot = buildSplitItemsSnapshot(session.room_id, billIds, purchaseIds);
  }

  db.prepare(`
    UPDATE bill_split_sessions
    SET is_settled = 1, settled_at = ?, items_snapshot = ?
    WHERE id = ?
  `).run(settledAt, JSON.stringify(snapshot), session.id);

  void recordAuditLog({
    roomId: session.room_id,
    actorId,
    actorName,
    action: "STORE_SETTLED_DATE_BILL",
    entityType: "bill_split_session",
    entityId: session.id,
    summary: `All members approved Paid — stored "${session.title}" (${session.bill_date}) into Date View Details`,
    newValues: {
      bill_date: session.bill_date,
      total_amount: session.total_amount,
      settled_at: settledAt,
    },
  });

  void notifyRoomMembers({
    roomId: session.room_id,
    type: "bill_settled_stored",
    title: "Date Bill Split Paid & Saved",
    message: `All roommates paid their share for ${session.bill_date} (₹${session.total_amount}). Details saved in Date View Details.`,
    link: "/admin",
  });

  emitRealtimeEvent("expenses_updated", session.room_id);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json();
    const action = String(body.action ?? "approve_member");
    const db = getDb();

    const session = db
      .prepare("SELECT * FROM bill_split_sessions WHERE id = ?")
      .get(id) as SessionRow | undefined;
    if (!session) return apiError("Bill split session not found.", 404);

    const now = new Date().toISOString();

    if (action === "approve_member") {
      const userId = String(body.user_id ?? "");
      const paidStatus = body.paid_status === "unpaid" ? "unpaid" : "paid";
      if (!userId) return apiError("user_id is required.", 400);

      db.prepare(`
        UPDATE bill_split_members
        SET paid_status = ?, approved_by = ?, approved_at = ?
        WHERE session_id = ? AND user_id = ?
      `).run(
        paidStatus,
        paidStatus === "paid" ? ctx.userId : null,
        paidStatus === "paid" ? now : null,
        id,
        userId
      );

      const members = db
        .prepare(`
          SELECT bsm.*, p.full_name, p.user_id_code
          FROM bill_split_members bsm
          INNER JOIN profiles p ON p.id = bsm.user_id
          WHERE bsm.session_id = ?
        `)
        .all(id) as { user_id: string; full_name: string; paid_status: string }[];

      const targetMember = members.find((m) => m.user_id === userId);
      await recordAuditLog({
        roomId: session.room_id,
        actorId: ctx.userId,
        actorName: ctx.profile.full_name,
        action: paidStatus === "paid" ? "APPROVE" : "UPDATE",
        entityType: "bill_split_member",
        entityId: id,
        summary: `Marked ${targetMember?.full_name ?? "member"} as ${paidStatus} for ${session.bill_date} bill split`,
      });

      const allPaid = members.length > 0 && members.every((m) => m.paid_status === "paid");

      if (allPaid) {
        storeSettledSessionForViewDetails(
          session,
          ctx.userId,
          ctx.profile.full_name,
          now
        );
        await persistDb();
        return apiOk({
          allPaid: true,
          storedInHistory: true,
        });
      }

      if (session.is_settled) {
        db.prepare(
          "UPDATE bill_split_sessions SET is_settled = 0, settled_at = NULL WHERE id = ?"
        ).run(id);
      }

      await persistDb();
      return apiOk({
        allPaid: false,
        storedInHistory: false,
      });
    }

    if (action === "store_settled") {
      const members = db
        .prepare("SELECT paid_status FROM bill_split_members WHERE session_id = ?")
        .all(id) as { paid_status: string }[];

      const allPaid = members.length > 0 && members.every((m) => m.paid_status === "paid");
      if (!allPaid) {
        return apiError(
          "Every user must be approved as Paid before storing in Date View Details.",
          400
        );
      }

      storeSettledSessionForViewDetails(
        session,
        ctx.userId,
        ctx.profile.full_name,
        now
      );

      await persistDb();
      return apiOk({
        allPaid: true,
        storedInHistory: true,
      });
    }

    return apiError("Unsupported action.", 400);
  } catch (err) {
    console.error("Update bill split session error:", err);
    return apiError("Failed to update bill split session.", 500);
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
  const session = db
    .prepare("SELECT * FROM bill_split_sessions WHERE id = ?")
    .get(id) as SessionRow | undefined;
  if (!session) return apiError("Session not found.", 404);

  db.prepare("DELETE FROM bill_split_sessions WHERE id = ?").run(id);
  await recordAuditLog({
    roomId: session.room_id,
    actorId: ctx.userId,
    actorName: ctx.profile.full_name,
    action: "DELETE",
    entityType: "bill_split_session",
    entityId: id,
    summary: `Removed bill split session "${session.title}"`,
  });

  await persistDb();
  return apiOk({ deleted: true });
}
