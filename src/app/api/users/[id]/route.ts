import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb, toPublicProfile } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { recordAuditLog } from "@/lib/audit";
import type { Profile } from "@/types/database";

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

    const existing = db
      .prepare("SELECT * FROM profiles WHERE id = ?")
      .get(id) as (Profile & { password_hash: string }) | undefined;

    if (!existing) return apiError("User not found.", 404);

    if (id === ctx.userId && body.is_active === false) {
      return apiError("You cannot deactivate your own Admin account.", 400);
    }

    const now = new Date().toISOString();
    const newName =
      typeof body.full_name === "string" && body.full_name.trim().length >= 2
        ? body.full_name.trim()
        : existing.full_name;
    const newPhone =
      body.phone !== undefined
        ? body.phone
          ? String(body.phone).trim()
          : null
        : existing.phone;
    const newRole =
      body.role === "admin" || body.role === "user" ? body.role : existing.role;

    if (id === ctx.userId && newRole !== "admin") {
      return apiError("You cannot remove your own Admin role.", 400);
    }

    const newActive =
      typeof body.is_active === "boolean"
        ? body.is_active
          ? 1
          : 0
        : existing.is_active
        ? 1
        : 0;

    let newHash = existing.password_hash;
    let newMustChange = existing.must_change_password ? 1 : 0;

    if (typeof body.reset_password === "string" && body.reset_password.length >= 6) {
      newHash = hashPassword(body.reset_password);
      newMustChange = 1;
    } else if (typeof body.must_change_password === "boolean") {
      newMustChange = body.must_change_password ? 1 : 0;
    }

    db.prepare(`
      UPDATE profiles
      SET full_name = ?, phone = ?, role = ?, is_active = ?, password_hash = ?, must_change_password = ?, updated_at = ?
      WHERE id = ?
    `).run(newName, newPhone, newRole, newActive, newHash, newMustChange, now, id);

    if (Array.isArray(body.room_ids)) {
      const targetRooms = new Set<string>(body.room_ids);
      const currentMemberships = db
        .prepare("SELECT * FROM room_members WHERE user_id = ?")
        .all(id) as { id: string; room_id: string; is_active: number }[];

      for (const m of currentMemberships) {
        if (!targetRooms.has(m.room_id) && m.is_active) {
          db.prepare(
            "UPDATE room_members SET is_active = 0, left_at = ?, updated_at = ? WHERE id = ?"
          ).run(now, now, m.id);
        }
      }

      const upsertMember = db.prepare(`
        INSERT INTO room_members (id, room_id, user_id, is_active, joined_at, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT (room_id, user_id) DO UPDATE SET is_active = 1, left_at = NULL, updated_at = excluded.updated_at
      `);
      for (const rid of targetRooms) {
        upsertMember.run(randomUUID(), rid, id, now, now, now);
      }
    }

    const updated = db
      .prepare("SELECT * FROM profiles WHERE id = ?")
      .get(id) as Record<string, unknown>;

    const action =
      body.is_active === false
        ? "DEACTIVATE"
        : body.is_active === true && !existing.is_active
        ? "REACTIVATE"
        : "UPDATE";

    await recordAuditLog({
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action,
      entityType: "profile",
      entityId: id,
      summary: `${action} user ${existing.full_name} (${existing.user_id_code})`,
      oldValues: {
        full_name: existing.full_name,
        role: existing.role,
        is_active: Boolean(existing.is_active),
      },
      newValues: { full_name: newName, role: newRole, is_active: Boolean(newActive) },
    });

    await persistDb();
    return apiOk({ user: toPublicProfile(updated) });
  } catch (err) {
    console.error("Update user error:", err);
    return apiError("Failed to update user.", 500);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    if (id === ctx.userId) {
      return apiError("You cannot delete your own account.", 400);
    }

    const db = getDb();
    const existing = db.prepare("SELECT * FROM profiles WHERE id = ?").get(id) as
      | Profile
      | undefined;
    if (!existing) return apiError("User not found.", 404);

    const payCount = (db
      .prepare("SELECT COUNT(*) as c FROM maintenance_payments WHERE user_id = ?")
      .get(id) as { c: number }).c;
    const expCount = (db
      .prepare("SELECT COUNT(*) as c FROM expenses WHERE paid_by = ? OR created_by = ?")
      .get(id, id) as { c: number }).c;
    const shopCount = (db
      .prepare("SELECT COUNT(*) as c FROM shopping_items WHERE added_by = ?")
      .get(id) as { c: number }).c;
    const purchCount = (db
      .prepare("SELECT COUNT(*) as c FROM purchases WHERE purchased_by = ?")
      .get(id) as { c: number }).c;

    if (payCount + expCount + shopCount + purchCount > 0) {
      return apiError(
        "This user has financial/shopping history and cannot be permanently deleted. Deactivate the account instead to preserve financial audit records.",
        409
      );
    }

    db.prepare("DELETE FROM profiles WHERE id = ?").run(id);

    await recordAuditLog({
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "DELETE",
      entityType: "profile",
      entityId: id,
      summary: `Deleted user ${existing.full_name} (${existing.user_id_code})`,
      oldValues: { email: existing.email, user_id_code: existing.user_id_code },
    });

    await persistDb();
    return apiOk({ deleted: true });
  } catch (err) {
    console.error("Delete user error:", err);
    return apiError("Failed to delete user.", 500);
  }
}
