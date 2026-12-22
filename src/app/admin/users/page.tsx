"use client";

import { useCallback, useEffect, useState } from "react";
import { UserPlus, Pencil, UserX, UserCheck, Trash2 } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { Profile, Room } from "@/types/database";

interface EnrichedUser extends Profile {
  rooms: Pick<Room, "id" | "name" | "code">[];
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<EnrichedUser[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Create / Edit modal
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<EnrichedUser | null>(null);
  const [fullName, setFullName] = useState("");
  const [userIdCode, setUserIdCode] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [password, setPassword] = useState("");
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Deactivate / Delete dialog
  const [confirmAction, setConfirmAction] = useState<{
    user: EnrichedUser;
    type: "deactivate" | "reactivate" | "delete";
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, rRes] = await Promise.all([
        fetch("/api/users", { cache: "no-store" }),
        fetch("/api/rooms", { cache: "no-store" }),
      ]);
      if (uRes.ok) {
        const uJson = await uRes.json();
        setUsers(uJson.users ?? []);
      }
      if (rRes.ok) {
        const rJson = await rRes.json();
        setRooms(rJson.rooms ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void loadData();
    });
    return () => cancelAnimationFrame(id);
  }, [loadData]);

  function openCreate() {
    setEditing(null);
    setFullName("");
    setUserIdCode("");
    setEmail("");
    setPhone("");
    setRole("user");
    setPassword("");
    setSelectedRoomIds(rooms[0] ? [rooms[0].id] : []);
    setShowForm(true);
    setError(null);
  }

  function openEdit(u: EnrichedUser) {
    setEditing(u);
    setFullName(u.full_name);
    setUserIdCode(u.user_id_code);
    setEmail(u.email);
    setPhone(u.phone ?? "");
    setRole(u.role);
    setPassword("");
    setSelectedRoomIds(u.rooms.map((r) => r.id));
    setShowForm(true);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      if (editing) {
        const res = await fetch(`/api/users/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: fullName,
            phone: phone || null,
            role,
            room_ids: selectedRoomIds,
            ...(password.length >= 6 ? { reset_password: password } : {}),
          }),
        });
        const json = await res.json();
        if (!res.ok) setError(json.error ?? "Failed to update user.");
        else {
          setMessage(`Updated ${fullName}.`);
          setShowForm(false);
          await loadData();
        }
      } else {
        const res = await fetch("/api/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: fullName,
            user_id_code: userIdCode.trim() || undefined,
            email: email.trim() || undefined,
            phone: phone || null,
            role,
            initial_password: password,
            room_ids: selectedRoomIds,
          }),
        });
        const json = await res.json();
        if (!res.ok) setError(json.error ?? "Failed to create user.");
        else {
          setMessage(
            `Created account ${json.user.full_name} with User ID ${json.user.user_id_code}.`
          );
          setShowForm(false);
          await loadData();
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function executeConfirmAction() {
    if (!confirmAction) return;
    setSubmitting(true);
    setError(null);
    try {
      if (confirmAction.type === "delete") {
        const res = await fetch(`/api/users/${confirmAction.user.id}`, {
          method: "DELETE",
        });
        const json = await res.json();
        if (!res.ok) setError(json.error ?? "Failed to delete user.");
        else setMessage(`Deleted ${confirmAction.user.full_name}.`);
      } else {
        const res = await fetch(`/api/users/${confirmAction.user.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            is_active: confirmAction.type === "reactivate",
          }),
        });
        const json = await res.json();
        if (!res.ok) setError(json.error ?? "Failed to update user status.");
        else {
          setMessage(
            `${confirmAction.user.full_name} ${
              confirmAction.type === "reactivate" ? "reactivated" : "deactivated"
            }.`
          );
        }
      }
      setConfirmAction(null);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            User &amp; Roommate Accounts
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Create accounts with unique User IDs, assign initial passwords &amp; rooms
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <UserPlus className="h-4 w-4" />
          Create User Account
        </button>
      </div>

      {message ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          {message}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {showForm ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-900/60 dark:bg-slate-900"
        >
          <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-white">
            {editing
              ? `Edit User (${editing.user_id_code})`
              : "Create New BachelorMate User"}
          </h2>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold">Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g., Jayaprakash"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                User ID {editing ? "" : "(optional, auto-generated if blank)"}
              </label>
              <input
                type="text"
                disabled={Boolean(editing)}
                value={userIdCode}
                onChange={(e) => setUserIdCode(e.target.value)}
                placeholder="e.g., BM-USR-003"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                {editing ? "Reset Password (optional, min 6 chars)" : "Password (min 6 chars)"}
              </label>
              <input
                type="password"
                required={!editing}
                minLength={editing ? undefined : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={editing ? "Leave blank to keep current" : "Initial password"}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Email {editing ? "" : "(optional)"}
              </label>
              <input
                type="email"
                disabled={Boolean(editing)}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Auto-generated if blank"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "user" | "admin")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="user">User (Roommate)</option>
                <option value="admin">Admin</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Assign Rooms / Groups
              </label>
              <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800">
                {rooms.map((r) => (
                  <label key={r.id} className="flex cursor-pointer items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={selectedRoomIds.includes(r.id)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedRoomIds((prev) => [...prev, r.id]);
                        } else {
                          setSelectedRoomIds((prev) => prev.filter((id) => id !== r.id));
                        }
                      }}
                    />
                    <span>{r.code}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting ? "Saving..." : editing ? "Update User" : "Create User"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">User ID</th>
                <th className="px-4 py-3">Name &amp; Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Rooms</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Loading users...
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                      {u.user_id_code}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {u.full_name}
                      </p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold capitalize dark:bg-slate-800">
                        {u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {u.rooms.length === 0 ? (
                          <span className="text-xs text-slate-400">Unassigned</span>
                        ) : (
                          u.rooms.map((r) => (
                            <span
                              key={r.id}
                              className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                            >
                              {r.code}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={u.is_active ? "active" : "inactive"} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                          title="Edit user"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              user: u,
                              type: u.is_active ? "deactivate" : "reactivate",
                            })
                          }
                          className="rounded-lg border border-slate-200 p-1.5 text-amber-600 hover:bg-amber-50 dark:border-slate-700"
                          title={u.is_active ? "Deactivate" : "Reactivate"}
                        >
                          {u.is_active ? (
                            <UserX className="h-3.5 w-3.5" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({ user: u, type: "delete" })
                          }
                          className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-slate-700"
                          title="Safe delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === "delete"
            ? "Delete User Account"
            : confirmAction?.type === "deactivate"
            ? "Deactivate User Account"
            : "Reactivate User Account"
        }
        description={
          confirmAction?.type === "delete"
            ? `Attempt to delete ${confirmAction.user.full_name}? Users with existing financial or shopping history cannot be hard-deleted and must be deactivated instead.`
            : `${
                confirmAction?.type === "deactivate" ? "Deactivate" : "Reactivate"
              } ${confirmAction?.user.full_name}?`
        }
        confirmLabel="Confirm"
        variant={confirmAction?.type === "reactivate" ? "primary" : "danger"}
        loading={submitting}
        onConfirm={executeConfirmAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
