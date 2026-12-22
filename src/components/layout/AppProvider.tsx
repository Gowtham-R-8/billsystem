"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import type { NotificationItem, Profile, Room } from "@/types/database";

interface AppContextValue {
  profile: Profile | null;
  rooms: Room[];
  activeRoomId: string | null;
  activeRoom: Room | null;
  setActiveRoomId: (roomId: string) => void;
  notifications: NotificationItem[];
  unreadCount: number;
  markNotificationRead: (id?: string) => Promise<void>;
  refreshSession: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  loadingAuth: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  realtimeTick: number;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeRoomId, setActiveRoomIdState] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const [realtimeTick, setRealtimeTick] = useState(0);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const savedTheme = localStorage.getItem("bm_theme");
      const prefersDark =
        savedTheme === "dark" ||
        (!savedTheme && window.matchMedia("(prefers-color-scheme: dark)").matches);
      setDarkMode(prefersDark);
      document.documentElement.classList.toggle("dark", prefersDark);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      localStorage.setItem("bm_theme", next ? "dark" : "light");
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications ?? []);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshSession = useCallback(async () => {
    setLoadingAuth(true);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setProfile(data.profile ?? null);
        const list: Room[] = data.rooms ?? [];
        setRooms(list);

        const savedRoomId = localStorage.getItem("bm_active_room");
        const validSaved = list.find((r) => r.id === savedRoomId);
        const chosen = validSaved?.id ?? list[0]?.id ?? null;
        setActiveRoomIdState(chosen);
        await refreshNotifications();
      } else {
        setProfile(null);
        setRooms([]);
        setActiveRoomIdState(null);
      }
    } catch {
      setProfile(null);
    } finally {
      setLoadingAuth(false);
    }
  }, [refreshNotifications]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void refreshSession();
    });
    return () => cancelAnimationFrame(id);
  }, [refreshSession]);

  const setActiveRoomId = useCallback((roomId: string) => {
    setActiveRoomIdState(roomId);
    localStorage.setItem("bm_active_room", roomId);
  }, []);

  const markNotificationRead = useCallback(async (id?: string) => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(id ? { id } : { mark_all: true }),
    });
    setNotifications((prev) =>
      prev.map((n) => (!id || n.id === id ? { ...n, is_read: true } : n))
    );
  }, []);

  // Real-time Server-Sent Events subscription
  useEffect(() => {
    if (!profile) return;

    const es = new EventSource("/api/events");
    es.addEventListener("update", (ev) => {
      try {
        const payload = JSON.parse(ev.data) as { type?: string };
        if (payload.type === "notifications_updated") {
          void refreshNotifications();
        } else {
          setRealtimeTick((t) => t + 1);
        }
      } catch {
        setRealtimeTick((t) => t + 1);
      }
    });

    return () => {
      es.close();
    };
  }, [profile, refreshNotifications]);

  const activeRoom = rooms.find((r) => r.id === activeRoomId) ?? rooms[0] ?? null;
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <AppContext.Provider
      value={{
        profile,
        rooms,
        activeRoomId,
        activeRoom,
        setActiveRoomId,
        notifications,
        unreadCount,
        markNotificationRead,
        refreshSession,
        refreshNotifications,
        loadingAuth,
        darkMode,
        toggleDarkMode,
        realtimeTick,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
