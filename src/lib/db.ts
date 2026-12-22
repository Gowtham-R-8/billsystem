import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "@/lib/password";
import {
  getNetlifyBlobStore,
  isServerlessRuntime,
  resolveDataDir,
} from "@/lib/storage-dir";

const BLOB_STORE_NAME = "bachelormate-db";
const BLOB_DB_KEY = "bachelormate.db";

const globalForDb = globalThis as unknown as {
  __bmDb?: DatabaseSync;
  __bmDbInitialized?: boolean;
  __bmBlobEtag?: string | null;
};

function initSchema(db: DatabaseSync) {
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    // Use single-file DELETE journal mode on serverless so every write flushes directly into bachelormate.db
    if (isServerlessRuntime() || getNetlifyBlobStore(BLOB_STORE_NAME)) {
      db.exec("PRAGMA journal_mode = DELETE;");
    } else {
      db.exec("PRAGMA journal_mode = WAL;");
    }
  } catch {
    // Some serverless tmp filesystems do not support journal pragmas
  }
  db.exec(`
    PRAGMA foreign_keys = ON;

    -- 1. profiles
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      user_id_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      avatar_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 2. rooms
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      description TEXT,
      address TEXT,
      weekly_budget_limit REAL NOT NULL DEFAULT 0 CHECK (weekly_budget_limit >= 0),
      monthly_budget_limit REAL NOT NULL DEFAULT 0 CHECK (monthly_budget_limit >= 0),
      currency TEXT NOT NULL DEFAULT 'INR',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 3. room_members
    CREATE TABLE IF NOT EXISTS room_members (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      is_active INTEGER NOT NULL DEFAULT 1,
      joined_at TEXT NOT NULL,
      left_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (room_id, user_id)
    );

    -- 4. maintenance_settings
    CREATE TABLE IF NOT EXISTS maintenance_settings (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      weekly_amount_per_person REAL NOT NULL CHECK (weekly_amount_per_person >= 0),
      due_day_of_week INTEGER NOT NULL DEFAULT 0 CHECK (due_day_of_week BETWEEN 0 AND 6),
      effective_from TEXT NOT NULL,
      notes TEXT,
      created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      UNIQUE (room_id, effective_from)
    );

    -- 5. maintenance_periods
    CREATE TABLE IF NOT EXISTS maintenance_periods (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      period_label TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      amount_per_person REAL NOT NULL CHECK (amount_per_person >= 0),
      active_member_count INTEGER NOT NULL DEFAULT 0 CHECK (active_member_count >= 0),
      expected_total REAL NOT NULL DEFAULT 0 CHECK (expected_total >= 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (room_id, start_date, end_date)
    );

    -- 6. maintenance_payments
    CREATE TABLE IF NOT EXISTS maintenance_payments (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      period_id TEXT NOT NULL REFERENCES maintenance_periods(id) ON DELETE RESTRICT,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      amount REAL NOT NULL CHECK (amount > 0),
      payment_date TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('Cash', 'UPI', 'Bank Transfer')),
      transaction_reference TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
      confirmed_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      confirmed_at TEXT,
      notes TEXT,
      created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_maint_payment_period_user
      ON maintenance_payments(period_id, user_id)
      WHERE status <> 'rejected';

    CREATE UNIQUE INDEX IF NOT EXISTS uq_maint_payment_tx_ref
      ON maintenance_payments(room_id, transaction_reference)
      WHERE transaction_reference IS NOT NULL AND length(trim(transaction_reference)) > 0 AND status <> 'rejected';

    -- 7. shopping_items
    CREATE TABLE IF NOT EXISTS shopping_items (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      item_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Groceries',
      quantity REAL NOT NULL CHECK (quantity > 0),
      unit TEXT NOT NULL DEFAULT 'kg',
      estimated_price REAL NOT NULL DEFAULT 0 CHECK (estimated_price >= 0),
      actual_price REAL CHECK (actual_price IS NULL OR actual_price >= 0),
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Purchased', 'Cancelled')),
      is_low_stock INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      added_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      assigned_to TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      purchased_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      purchased_at TEXT,
      receipt_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 8. purchases (permanent immutable history)
    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      shopping_item_id TEXT REFERENCES shopping_items(id) ON DELETE SET NULL,
      item_name TEXT NOT NULL,
      category TEXT NOT NULL,
      quantity REAL NOT NULL CHECK (quantity > 0),
      unit TEXT NOT NULL,
      estimated_price REAL NOT NULL DEFAULT 0 CHECK (estimated_price >= 0),
      actual_price REAL NOT NULL CHECK (actual_price >= 0),
      purchased_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      purchased_at TEXT NOT NULL,
      receipt_url TEXT,
      funded_from TEXT NOT NULL DEFAULT 'maintenance' CHECK (funded_from IN ('maintenance', 'personal')),
      notes TEXT,
      created_at TEXT NOT NULL
    );

    -- 9. expenses
    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      category TEXT NOT NULL,
      paid_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      expense_date TEXT NOT NULL,
      receipt_url TEXT,
      description TEXT,
      split_method TEXT NOT NULL DEFAULT 'equal' CHECK (split_method IN ('equal', 'custom', 'percentage')),
      funded_from TEXT NOT NULL DEFAULT 'maintenance' CHECK (funded_from IN ('maintenance', 'personal_split')),
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
      approved_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      approved_at TEXT,
      is_cancelled INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 10. expense_splits
    CREATE TABLE IF NOT EXISTS expense_splits (
      id TEXT PRIMARY KEY,
      expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      share_amount REAL NOT NULL CHECK (share_amount >= 0),
      share_percentage REAL,
      is_settled INTEGER NOT NULL DEFAULT 0,
      settled_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (expense_id, user_id)
    );

    -- 11. bills
    CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      bill_type TEXT NOT NULL CHECK (bill_type IN ('Room rent', 'Electricity', 'Water', 'Wi-Fi', 'Cooking gas', 'Other')),
      title TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      billing_month TEXT NOT NULL,
      due_date TEXT NOT NULL,
      paid_date TEXT,
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'overdue')),
      receipt_url TEXT,
      notes TEXT,
      paid_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      expense_id TEXT REFERENCES expenses(id) ON DELETE SET NULL,
      created_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 12. notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    -- 13. audit_logs
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
      actor_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      summary TEXT NOT NULL,
      old_values TEXT,
      new_values TEXT,
      created_at TEXT NOT NULL
    );

    -- 14. bill_split_sessions (Admin date-based bill splitter & date history tracker)
    CREATE TABLE IF NOT EXISTS bill_split_sessions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      bill_date TEXT NOT NULL,
      bill_ids TEXT NOT NULL,
      purchase_ids TEXT NOT NULL DEFAULT '[]',
      items_snapshot TEXT NOT NULL DEFAULT '[]',
      total_amount REAL NOT NULL CHECK (total_amount >= 0),
      auto_delete_on_all_paid INTEGER NOT NULL DEFAULT 0,
      is_settled INTEGER NOT NULL DEFAULT 0,
      settled_at TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled_deleted')),
      created_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL
    );

    -- 15. bill_split_members
    CREATE TABLE IF NOT EXISTS bill_split_members (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES bill_split_sessions(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
      share_amount REAL NOT NULL CHECK (share_amount >= 0),
      paid_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (paid_status IN ('unpaid', 'paid')),
      approved_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      approved_at TEXT,
      UNIQUE (session_id, user_id)
    );

    -- 16. split_settlements (Person-to-person split amount paid to product/bill payer)
    CREATE TABLE IF NOT EXISTS split_settlements (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      split_source TEXT NOT NULL CHECK (split_source IN ('expenses', 'shopping')),
      from_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      to_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      amount REAL NOT NULL CHECK (amount > 0),
      paid_by_admin_confirmed INTEGER NOT NULL DEFAULT 1,
      settled_at TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT
    );
  `);

  // Safe migration for existing local databases created before assigned_to was added
  try {
    db.exec(
      "ALTER TABLE shopping_items ADD COLUMN assigned_to TEXT REFERENCES profiles(id) ON DELETE SET NULL;"
    );
  } catch {
    // Column already exists
  }

  // Safe migration for existing local databases created before purchase_ids was added
  try {
    db.exec(
      "ALTER TABLE bill_split_sessions ADD COLUMN purchase_ids TEXT NOT NULL DEFAULT '[]';"
    );
  } catch {
    // Column already exists
  }

  // Safe migration for bills.paid_by and bill_split_members.paid_amount
  try {
    db.exec(
      "ALTER TABLE bills ADD COLUMN paid_by TEXT REFERENCES profiles(id) ON DELETE SET NULL;"
    );
  } catch {
    // Column already exists
  }
  try {
    db.exec(
      "ALTER TABLE bill_split_members ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0;"
    );
  } catch {
    // Column already exists
  }

  // Safe migration for storing settled sessions in Date View Details
  try {
    db.exec(
      "ALTER TABLE bill_split_sessions ADD COLUMN items_snapshot TEXT NOT NULL DEFAULT '[]';"
    );
  } catch {
    // Column already exists
  }
  try {
    db.exec(
      "ALTER TABLE bill_split_sessions ADD COLUMN is_settled INTEGER NOT NULL DEFAULT 0;"
    );
  } catch {
    // Column already exists
  }
  try {
    db.exec("ALTER TABLE bill_split_sessions ADD COLUMN settled_at TEXT;");
  } catch {
    // Column already exists
  }
}

function isoDateOffset(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function seedDemoData(db: DatabaseSync, forceReset = false) {
  if (forceReset) {
    db.exec(`
      DELETE FROM split_settlements;
      DELETE FROM bill_split_members;
      DELETE FROM bill_split_sessions;
      DELETE FROM audit_logs;
      DELETE FROM notifications;
      DELETE FROM bills;
      DELETE FROM expense_splits;
      DELETE FROM expenses;
      DELETE FROM purchases;
      DELETE FROM shopping_items;
      DELETE FROM maintenance_payments;
      DELETE FROM maintenance_periods;
      DELETE FROM maintenance_settings;
      DELETE FROM room_members;
      DELETE FROM rooms;
      DELETE FROM profiles;
    `);
  }

  const row = db.prepare("SELECT COUNT(*) as cnt FROM profiles").get() as { cnt: number };
  if (row.cnt > 0) return;

  const now = new Date().toISOString();
  const userPwdHash = hashPassword("Bachelor@123");
  const adminPwdHash = hashPassword("admin@123");

  const users = [
    {
      id: "11111111-1111-4111-8111-111111111101",
      code: "admin",
      name: "Gowtham",
      email: "gowtham@bachelormate.app",
      phone: "+91 98765 43210",
      role: "admin",
      mustChange: 0,
      pwdHash: adminPwdHash,
    },
    {
      id: "11111111-1111-4111-8111-111111111107",
      code: "BM-USR-001",
      name: "Jayaprakash",
      email: "jayaprakash@bachelormate.app",
      phone: "+91 98765 43211",
      role: "user",
      mustChange: 0,
      pwdHash: userPwdHash,
    },
    {
      id: "11111111-1111-4111-8111-111111111108",
      code: "BM-USR-002",
      name: "Hariprathap",
      email: "hariprathap@bachelormate.app",
      phone: "+91 98765 43212",
      role: "user",
      mustChange: 0,
      pwdHash: userPwdHash,
    },
  ];

  const insertProfile = db.prepare(`
    INSERT INTO profiles (id, user_id_code, full_name, email, phone, password_hash, role, is_active, must_change_password, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);
  for (const u of users) {
    insertProfile.run(u.id, u.code, u.name, u.email, u.phone, u.pwdHash, u.role, u.mustChange, now, now);
  }

  const gowthamId = users[0].id;
  const jayaprakashId = users[1].id;
  const hariprathapId = users[2].id;

  const room1Id = "22222222-2222-4222-8222-222222222201";

  const insertRoom = db.prepare(`
    INSERT INTO rooms (id, name, code, description, address, weekly_budget_limit, monthly_budget_limit, currency, is_active, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', 1, ?, ?, ?)
  `);
  insertRoom.run(
    room1Id,
    "Room 302 – Green Residency",
    "RM-302",
    "Main 3BHK bachelor pad with shared kitchen & maintenance pool",
    "3rd Floor, Green Residency, HSR Layout",
    3000,
    28000,
    gowthamId,
    now,
    now
  );

  const insertMember = db.prepare(`
    INSERT INTO room_members (id, room_id, user_id, is_active, joined_at, created_at, updated_at)
    VALUES (?, ?, ?, 1, ?, ?, ?)
  `);
  for (const uid of [gowthamId, jayaprakashId, hariprathapId]) {
    insertMember.run(randomUUID(), room1Id, uid, now, now, now);
  }

  db.prepare(`
    INSERT INTO maintenance_settings (id, room_id, weekly_amount_per_person, due_day_of_week, effective_from, notes, created_by, created_at)
    VALUES (?, ?, ?, 0, ?, ?, ?, ?)
  `).run(randomUUID(), room1Id, 500, isoDateOffset(-21), "Standard ₹500/week per bachelor", gowthamId, now);

  const currPeriodId = "33333333-3333-4333-8333-333333333302";

  const insertPeriod = db.prepare(`
    INSERT INTO maintenance_periods (id, room_id, period_label, start_date, end_date, due_date, amount_per_person, active_member_count, expected_total, status, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertPeriod.run(currPeriodId, room1Id, "Current Week", isoDateOffset(-6), isoDateOffset(0), isoDateOffset(1), 500, 3, 1500, "open", gowthamId, now, now);
}

function closeDbHandle() {
  if (globalForDb.__bmDb) {
    try {
      globalForDb.__bmDb.close();
    } catch {
      // ignore close errors
    }
  }
  globalForDb.__bmDb = undefined;
  globalForDb.__bmDbInitialized = false;
}

function getDbFilePath(): string {
  return path.join(resolveDataDir(), "bachelormate.db");
}

function cleanupWalFiles(dbPath: string) {
  for (const suffix of ["-wal", "-shm"]) {
    const f = `${dbPath}${suffix}`;
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

/**
 * Ensures the local SQLite database matches the latest shared Netlify Blob
 * snapshot before serving a request. No-op when running locally.
 */
export async function ensureSyncedDb(): Promise<void> {
  const store = getNetlifyBlobStore(BLOB_STORE_NAME);
  if (!store) return;

  const dbPath = getDbFilePath();
  const meta = await store.getMetadata(BLOB_DB_KEY, { consistency: "strong" });

  if (!meta) {
    // First cold start across the entire Netlify site: initialize & seed once.
    getDb();
    closeDbHandle();
    cleanupWalFiles(dbPath);
    if (fs.existsSync(dbPath)) {
      const bytes = fs.readFileSync(dbPath);
      const ab = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      );
      const writeRes = await store.set(BLOB_DB_KEY, ab, { onlyIfNew: true });
      if (writeRes.modified) {
        globalForDb.__bmBlobEtag = writeRes.etag ?? null;
        return;
      }
    }
    // Another container raced ahead with onlyIfNew — fetch their version below.
    const raced = await store.getWithMetadata(BLOB_DB_KEY, {
      type: "arrayBuffer",
      consistency: "strong",
    });
    if (raced?.data) {
      closeDbHandle();
      cleanupWalFiles(dbPath);
      fs.writeFileSync(dbPath, Buffer.from(raced.data));
      globalForDb.__bmBlobEtag = raced.etag ?? null;
    }
    return;
  }

  if (meta.etag && meta.etag === globalForDb.__bmBlobEtag && fs.existsSync(dbPath)) {
    return;
  }

  const latest = await store.getWithMetadata(BLOB_DB_KEY, {
    type: "arrayBuffer",
    consistency: "strong",
  });
  if (!latest?.data) return;

  closeDbHandle();
  cleanupWalFiles(dbPath);
  fs.writeFileSync(dbPath, Buffer.from(latest.data));
  globalForDb.__bmBlobEtag = latest.etag ?? meta.etag ?? null;
}

/**
 * Flushes and uploads the SQLite database file to the shared Netlify Blob store
 * after a write operation so all serverless containers immediately see the change.
 */
export async function persistDb(): Promise<void> {
  const store = getNetlifyBlobStore(BLOB_STORE_NAME);
  if (!store) return;

  const dbPath = getDbFilePath();
  closeDbHandle();
  cleanupWalFiles(dbPath);
  if (!fs.existsSync(dbPath)) return;

  const bytes = fs.readFileSync(dbPath);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const res = await store.set(BLOB_DB_KEY, ab);
  globalForDb.__bmBlobEtag = res.etag ?? null;
}

export function getDb(): DatabaseSync {
  if (globalForDb.__bmDb && globalForDb.__bmDbInitialized) {
    initSchema(globalForDb.__bmDb);
    seedDemoData(globalForDb.__bmDb, false);
    return globalForDb.__bmDb;
  }

  const dbPath = getDbFilePath();
  const db = new DatabaseSync(dbPath);
  initSchema(db);
  seedDemoData(db, false);

  globalForDb.__bmDb = db;
  globalForDb.__bmDbInitialized = true;
  return db;
}

export function toPublicProfile<T extends object>(row: T): Omit<T, "password_hash"> & {
  is_active: boolean;
  must_change_password: boolean;
} {
  const copy = { ...(row as Record<string, unknown>) };
  delete copy.password_hash;
  return {
    ...(copy as Omit<T, "password_hash">),
    is_active: Boolean(copy.is_active),
    must_change_password: Boolean(copy.must_change_password),
  };
}
