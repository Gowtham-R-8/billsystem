import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAdmin, requireAuth } from "@/lib/auth";
import { getDb, persistDb, toPublicProfile } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";

export async function GET() {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const db = getDb();
  let rooms: Record<string, unknown>[];

  if (ctx.profile.role === "admin") {
    rooms = db
      .prepare("SELECT * FROM rooms ORDER BY created_at ASC")
      .all() as Record<string, unknown>[];
  } else {
    rooms = db
      .prepare(`
        SELECT r.* FROM rooms r
        INNER JOIN room_members rm ON rm.room_id = r.id
        WHERE rm.user_id = ? AND rm.is_active = 1 AND r.is_active = 1
        ORDER BY r.created_at ASC
      `)
      .all(ctx.userId) as Record<string, unknown>[];
  }

  const memberships = db
    .prepare(`
      SELECT rm.*, p.id as p_id, p.full_name, p.user_id_code, p.email, p.role, p.is_active as p_is_active
      FROM room_members rm
      INNER JOIN profiles p ON p.id = rm.user_id
      WHERE rm.is_active = 1
    `)
    .all() as Record<string, unknown>[];

  const enriched = rooms.map((room) => ({
    ...room,
    is_active: Boolean(room.is_active),
    members: memberships
      .filter((m) => m.room_id === room.id)
      .map((m) => ({
        id: m.id,
        room_id: m.room_id,
        user_id: m.user_id,
        is_active: Boolean(m.is_active),
        joined_at: m.joined_at,
        profile: toPublicProfile({
          id: m.p_id,
          full_name: m.full_name,
          user_id_code: m.user_id_code,
          email: m.email,
          role: m.role,
          is_active: m.p_is_active,
        }),
      })),
  }));

  return apiOk({ rooms: enriched });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAdmin();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const name = String(body.name ?? "").trim();
    const code = String(body.code ?? "").trim().toUpperCase();
    const description = body.description ? String(body.description).trim() : null;
    const address = body.address ? String(body.address).trim() : null;
    const weekly_budget_limit = Number(body.weekly_budget_limit ?? 0);
    const monthly_budget_limit = Number(body.monthly_budget_limit ?? 0);
    const memberIds: string[] = Array.isArray(body.member_ids) ? body.member_ids : [];
    const initialWeeklyMaintenance = Number(body.weekly_amount_per_person ?? 500);

    if (name.length < 2 || code.length < 2) {
      return apiError("Room name and code are required.", 400);
    }

    const db = getDb();
    const dupCode = db.prepare("SELECT id FROM rooms WHERE code = ?").get(code);
    if (dupCode) return apiError(`Room code "${code}" already exists.`, 409);

    const roomId = randomUUID();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO rooms (id, name, code, description, address, weekly_budget_limit, monthly_budget_limit, currency, is_active, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', 1, ?, ?, ?)
    `).run(
      roomId,
      name,
      code,
      description,
      address,
      weekly_budget_limit,
      monthly_budget_limit,
      ctx.userId,
      now,
      now
    );

    const insertMember = db.prepare(`
      INSERT INTO room_members (id, room_id, user_id, is_active, joined_at, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `);
    for (const uid of memberIds) {
      insertMember.run(randomUUID(), roomId, uid, now, now, now);
    }

    db.prepare(`
      INSERT INTO maintenance_settings (id, room_id, weekly_amount_per_person, due_day_of_week, effective_from, notes, created_by, created_at)
      VALUES (?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      roomId,
      initialWeeklyMaintenance,
      now.slice(0, 10),
      "Initial room maintenance configuration",
      ctx.userId,
      now
    );

    await recordAuditLog({
      roomId,
      actorId: ctx.userId,
      actorName: ctx.profile.full_name,
      action: "CREATE",
      entityType: "room",
      entityId: roomId,
      summary: `Created room ${name} (${code})`,
      newValues: { name, code, weekly_budget_limit, monthly_budget_limit },
    });

    const room = db.prepare("SELECT * FROM rooms WHERE id = ?").get(roomId);
    await persistDb();
    return apiOk({ room }, 201);
  } catch (err) {
    console.error("Create room error:", err);
    return apiError("Failed to create room.", 500);
  }
}
