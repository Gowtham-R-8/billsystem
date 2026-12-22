import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import type { Room } from "@/types/database";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json();
    const db = getDb();

    const existing = db.prepare("SELECT * FROM rooms WHERE id = ?").get(id) as
      | Room
      | undefined;
    if (!existing) return apiError("Room not found.", 404);

    const now = new Date().toISOString();
    const name =
      typeof body.name === "string" && body.name.trim().length >= 2
        ? body.name.trim()
        : existing.name;
    const description =
      body.description !== undefined
        ? body.description
          ? String(body.description).trim()
          : null
        : existing.description;
    const address =
      body.address !== undefined
        ? body.address
          ? String(body.address).trim()
          : null
        : existing.address;
    const weekly_budget_limit =
      body.weekly_budget_limit !== undefined
        ? Number(body.weekly_budget_limit)
        : existing.weekly_budget_limit;
    const monthly_budget_limit =
      body.monthly_budget_limit !== undefined
        ? Number(body.monthly_budget_limit)
        : existing.monthly_budget_limit;
    const is_active =
      typeof body.is_active === "boolean"
        ? body.is_active
          ? 1
          : 0
        : existing.is_active
        ? 1
        : 0;

    db.prepare(`
      UPDATE rooms
      SET name = ?, description = ?, address = ?, weekly_budget_limit = ?, monthly_budget_limit = ?, is_active = ?, updated_at = ?
      WHERE id = ?
    `).run(
      name,
      description,
      address,
      weekly_budget_limit,
      monthly_budget_limit,
      is_active,
      now,
      id
    );

    if (Array.isArray(body.member_ids)) {
      const targetSet = new Set<string>(body.member_ids);
      const current = db
        .prepare("SELECT * FROM room_members WHERE room_id = ?")
        .all(id) as { id: string; user_id: string; is_active: number }[];

      for (const m of current) {
        if (!targetSet.has(m.user_id) && m.is_active) {
          db.prepare(
            "UPDATE room_members SET is_active = 0, left_at = ?, updated_at = ? WHERE id = ?"
          ).run(now, now, m.id);
        }
      }

      const upsert = db.prepare(`
        INSERT INTO room_members (id, room_id, user_id, is_active, joined_at, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT (room_id, user_id) DO UPDATE SET is_active = 1, left_at = NULL, updated_at = excluded.updated_at
      `);
      for (const uid of targetSet) {
        upsert.run(randomUUID(), id, uid, now, now, now);
      }
    }

    await recordAuditLog({
      roomId: id,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "UPDATE",
      entityType: "room",
      entityId: id,
      summary: `Updated room ${existing.name}`,
      oldValues: {
        name: existing.name,
        monthly_budget_limit: existing.monthly_budget_limit,
      },
      newValues: { name, monthly_budget_limit },
    });

    const room = db.prepare("SELECT * FROM rooms WHERE id = ?").get(id);
    await persistDb();
    return apiOk({ room });
  } catch (err) {
    console.error("Update room error:", err);
    return apiError("Failed to update room.", 500);
  }
}
