import { EventEmitter } from "node:events";

export type RealtimeEventType =
  | "shopping_updated"
  | "expenses_updated"
  | "notifications_updated"
  | "payments_updated";

const globalForBus = globalThis as unknown as { __bmEventBus?: EventEmitter };
const bus = globalForBus.__bmEventBus ?? new EventEmitter();
bus.setMaxListeners(100);
if (!globalForBus.__bmEventBus) {
  globalForBus.__bmEventBus = bus;
}

export function emitRealtimeEvent(type: RealtimeEventType, roomId?: string | null) {
  bus.emit("bm_event", {
    type,
    roomId: roomId ?? null,
    ts: Date.now(),
  });
}

export function subscribeRealtimeEvents(
  listener: (payload: { type: RealtimeEventType; roomId: string | null; ts: number }) => void
) {
  bus.on("bm_event", listener);
  return () => {
    bus.off("bm_event", listener);
  };
}
