// Two limits keep the free Gemini quota safe: a daily cap on model calls, and at most MAX_IN_FLIGHT
// questions being answered at once. A slot is timestamped, so one left by a crashed invocation stops
// counting after STALE_MS. The D1 version is in d1Store.ts; this one is for tests and local runs.
import type { CounterStore } from "./store.js";

export const MAX_IN_FLIGHT = 3;
export const STALE_MS = 60_000;

type Slots = Record<string, number>;

/** The in-flight map with stale entries dropped and `id` added, or null when it is full. */
export function admit(slots: Slots, id: string, now: number, max: number, staleMs: number): Slots | null {
  const live = Object.fromEntries(Object.entries(slots).filter(([, t]) => t > now - staleMs));
  if (Object.keys(live).length >= max) return null;
  return { ...live, [id]: now };
}

export class MemoryCounter implements CounterStore {
  private calls = new Map<string, number>();
  private slots = new Map<string, Slots>();
  async takeCall(day: string, cap: number) {
    const n = this.calls.get(day) ?? 0;
    if (n >= cap) return false;
    this.calls.set(day, n + 1);
    return true;
  }
  async enter(day: string, id: string, now: number, max: number, staleMs: number) {
    const next = admit(this.slots.get(day) ?? {}, id, now, max, staleMs);
    if (next) this.slots.set(day, next);
    return next !== null;
  }
  async leave(day: string, id: string) {
    const s = { ...(this.slots.get(day) ?? {}) };
    delete s[id];
    this.slots.set(day, s);
  }
}
