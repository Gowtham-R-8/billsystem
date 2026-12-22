# BachelorMate — Shared Room Maintenance & Expense Management System

BachelorMate is a modern, mobile-first Next.js (TypeScript) + Tailwind CSS web application designed for bachelors living together in shared rooms or apartments to manage weekly maintenance contributions, shared shopping lists, utility bills, expense splitting, payments, and financial reports.

**Zero external cloud setup required:** BachelorMate runs 100% locally out of the box using Node.js built-in SQLite (`node:sqlite`), local HMAC-signed HTTP-only cookie authentication (`scrypt` password hashing), local receipt file storage (`data/uploads/`), and Server-Sent Events (`/api/events`) for real-time updates.

## Key Features

- **Role-Based Access Control (Admin & User)**:
  - Admin creates all user accounts with unique auto-generated User IDs (`BM-ADM-001`, `BM-USR-001`, etc.) and initial passwords.
  - Self-registration is disabled. Users must change their password on first login.
  - Server-side session & role verification across all API routes.
- **Admin Dashboard & Controls**:
  - Total users, weekly maintenance collected, total expenses, remaining balance, pending contributions, current week shopping spend, and monthly expense overview charts (Recharts).
  - Manage users (create, edit, deactivate, reactivate, safe-delete), multi-room assignments, bills (Rent, Electricity, Water, Wi-Fi, Cooking gas), expense approvals, and payment confirmations.
- **Weekly Maintenance Management**:
  - Configure weekly contribution per person for future dates without altering historical period snapshots.
  - Automatic calculation of expected collection, paid, pending, weekly expenditure, and remaining balance, plus due-date reminders.
- **Real-Time Shared Shopping List**:
  - Add, edit (own pending items only), mark purchased with actual price + receipt upload, or cancel items.
  - Duplicate item warnings, low-stock alerts, permanent `purchases` history, filters by user/category/date/search, and live updates via Server-Sent Events.
- **Shared Expense Splitting**:
  - Supports **Equal**, **Custom Amount**, and **Percentage** splits with exact paisa-level rounding.
  - Budget limit alerts and individual member expense comparisons.
- **Reports, Exports & Audit Trail**:
  - Downloadable **Excel (.xlsx)** and **PDF** financial reports plus immutable audit logs.
  - Dark mode and responsive mobile navigation.

---

## 1. Quick Start

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser. On first launch, BachelorMate automatically creates `data/bachelormate.db` with all 13 normalized tables and seeds sample demo data.

### Demo Credentials

| Role | User ID | Email | Password |
| :--- | :--- | :--- | :--- |
| Admin (Gowtham) | `admin` | `gowtham@bachelormate.app` | `admin@123` |
| User (Jayaprakash) | `BM-USR-001` | `jayaprakash@bachelormate.app` | `Bachelor@123` |
| User (Hariprathap) | `BM-USR-002` | `hariprathap@bachelormate.app` | `Bachelor@123` |

To reset demo data back to defaults at any time:

```bash
npm run seed
```

---

## 2. Optional Environment Variables

- `AUTH_SECRET`: Secret key used to sign session cookies. If omitted, BachelorMate automatically generates and stores a persistent secret in `data/.session-secret`.

---

## 3. Verification & Production Build

```bash
npx tsc --noEmit
node --test tests/calculations.test.ts
npm run lint
npm run build
npm run start
```
