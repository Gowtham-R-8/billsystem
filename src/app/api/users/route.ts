import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin } from "@/lib/auth";
import { getDb, persistDb, toPublicProfile } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { generateUserIdCode } from "@/lib/calculations";
import { recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const { errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  const db = getDb();
  const roomId = req.nextUrl.searchParams.get("roomId");

  const profiles = db
    .prepare("SELECT * FROM profiles ORDER BY created_at ASC")
    .all() as Record<string, unknown>[];

  const memberships = db
    .prepare(`
      SELECT rm.user_id, r.id as room_id, r.name as room_name, r.code as room_code
      FROM room_members rm
      INNER JOIN rooms r ON r.id = rm.room_id
      WHERE rm.is_active = 1
    `)
    .all() as { user_id: string; room_id: string; room_name: string; room_code: string }[];

  const enriched = profiles.map((p) => {
    const userRooms = memberships
      .filter((m) => m.user_id === p.id)
      .map((m) => ({ id: m.room_id, name: m.room_name, code: m.room_code }));
    return { ...toPublicProfile(p), rooms: userRooms };
  });

  const filtered = roomId
    ? enriched.filter((u) => u.rooms.some((r) => r.id === roomId))
    : enriched;

  return apiOk({ users: filtered });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const fullName = String(body.full_name ?? "").trim();
    const rawEmail = String(body.email ?? "").trim().toLowerCase();
    const phone = body.phone ? String(body.phone).trim() : null;
    const role = body.role === "admin" ? "admin" : "user";
    const initialPassword = String(body.initial_password ?? "");
    const roomIds: string[] = Array.isArray(body.room_ids) ? body.room_ids : [];
    const customUserCode = body.user_id_code
      ? String(body.user_id_code).trim().toUpperCase()
      : "";

    if (fullName.length < 2) {
      return apiError("Full name must be at least 2 characters.", 400);
    }
    if (initialPassword.length < 6) {
      return apiError("Initial password must be at least 6 characters.", 400);
    }

    const db = getDb();

    let userIdCode = customUserCode;
    if (!userIdCode) {
      const existingCodes = db
        .prepare("SELECT user_id_code FROM profiles WHERE role = ?")
        .all(role) as { user_id_code: string }[];

      let maxNum = 0;
      for (const row of existingCodes) {
        const match = String(row.user_id_code).match(/(\d+)$/);
        if (match) maxNum = Math.max(maxNum, parseInt(match[1], 10));
      }
      userIdCode = generateUserIdCode(role, maxNum + 1);
    }

    const dupCode = db
      .prepare("SELECT id FROM profiles WHERE lower(user_id_code) = lower(?)")
      .get(userIdCode);
    if (dupCode) {
      return apiError(`User ID "${userIdCode}" already exists.`, 409);
    }

    const email = rawEmail || `${userIdCode.toLowerCase()}@bachelormate.app`;
    if (!email.includes("@")) {
      return apiError("A valid email address is required.", 400);
    }

    const dupEmail = db
      .prepare("SELECT id FROM profiles WHERE lower(email) = lower(?)")
      .get(email);
    if (dupEmail) {
      return apiError("An account with this email already exists.", 409);
    }

    const newUserId = randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO profiles (id, user_id_code, full_name, email, phone, password_hash, role, is_active, must_change_password, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
    `).run(
      newUserId,
      userIdCode,
      fullName,
      email,
      phone,
      hashPassword(initialPassword),
      role,
      now,
      now
    );

    const insertMember = db.prepare(`
      INSERT INTO room_members (id, room_id, user_id, is_active, joined_at, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT (room_id, user_id) DO UPDATE SET is_active = 1, left_at = NULL, updated_at = excluded.updated_at
    `);
    for (const rid of roomIds) {
      insertMember.run(randomUUID(), rid, newUserId, now, now, now);
    }

    const created = db
      .prepare("SELECT * FROM profiles WHERE id = ?")
      .get(newUserId) as Record<string, unknown>;

    await recordAuditLog({
      roomId: roomIds[0] ?? null,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "CREATE",
      entityType: "profile",
      entityId: newUserId,
      summary: `Created ${role} account ${fullName} (${userIdCode})`,
      newValues: { user_id_code: userIdCode, email, role, room_ids: roomIds },
    });

    await persistDb();
    return apiOk({ user: toPublicProfile(created) }, 201);
  } catch (err) {
    console.error("Create user error:", err);
    return apiError("Failed to create user account.", 500);
  }
}
