import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { emitRealtimeEvent } from "@/lib/realtime";

interface AuditParams {
  roomId?: string | null;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}

export async function recordAuditLog(params: AuditParams): Promise<void> {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO audit_logs (id, room_id, actor_id, actor_name, action, entity_type, entity_id, summary, old_values, new_values, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      params.roomId ?? null,
      params.actorId,
      params.actorName,
      params.action,
      params.entityType,
      params.entityId ?? null,
      params.summary,
      params.oldValues ? JSON.stringify(params.oldValues) : null,
      params.newValues ? JSON.stringify(params.newValues) : null,
      new Date().toISOString()
    );
  } catch (err) {
    console.error("Failed to record audit log:", err);
  }
}

interface NotifyRoomParams {
  roomId: string;
  excludeUserId?: string;
  type: string;
  title: string;
  message: string;
  link?: string;
}

export async function notifyRoomMembers(params: NotifyRoomParams): Promise<void> {
  try {
    const db = getDb();
    const members = db
      .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND is_active = 1")
      .all(params.roomId) as { user_id: string }[];

    const targets = members
      .map((m) => m.user_id)
      .filter((uid) => uid !== params.excludeUserId);

    if (targets.length === 0) return;

    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO notifications (id, room_id, user_id, type, title, message, link, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);

    for (const userId of targets) {
      stmt.run(
        randomUUID(),
        params.roomId,
        userId,
        params.type,
        params.title,
        params.message,
        params.link ?? null,
        now
      );
    }

    emitRealtimeEvent("notifications_updated", params.roomId);
  } catch (err) {
    console.error("Failed to create room notifications:", err);
  }
}

export async function notifyUser(params: {
  roomId?: string | null;
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
}): Promise<void> {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO notifications (id, room_id, user_id, type, title, message, link, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      randomUUID(),
      params.roomId ?? null,
      params.userId,
      params.type,
      params.title,
      params.message,
      params.link ?? null,
      new Date().toISOString()
    );
    emitRealtimeEvent("notifications_updated", params.roomId ?? null);
  } catch (err) {
    console.error("Failed to create user notification:", err);
  }
}
