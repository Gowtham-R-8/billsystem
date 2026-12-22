/**
 * BachelorMate Local Database Reset Script
 * Resets `data/bachelormate.db` cleanly (even if `npm run dev` is running).
 * Run: `npm run seed`
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dataDir = path.join(process.cwd(), "data");
const dbPath = path.join(dataDir, "bachelormate.db");
const dbFiles = ["bachelormate.db", "bachelormate.db-shm", "bachelormate.db-wal"];

let unlinked = false;
try {
  for (const file of dbFiles) {
    const fullPath = path.join(dataDir, file);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
  unlinked = true;
} catch (err) {
  if (err && typeof err === "object" && "code" in err && err.code === "EBUSY" && fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA busy_timeout = 5000;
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
    db.close();
    console.log("Cleared all tables inside active SQLite database.");
  } else {
    throw err;
  }
}

if (unlinked) {
  console.log("Local SQLite database cleared.");
}

console.log("Admin login: admin / admin@123 (Gowtham / gowtham@bachelormate.app)");
console.log("User IDs (Password: Bachelor@123): BM-USR-001 (Jayaprakash), BM-USR-002 (Hariprathap)");
