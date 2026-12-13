// Where records, cameras and the usage counter live: D1 in production (d1Store.ts), memory in tests.
import type { Camera, Rec } from "./types.js";
import { dailySummary, periodStats, speedByHour, speedByWeekday, type DayRow, type HourRow, type PeriodStats, type WeekdayRow } from "./stats.js";

export type CameraInfo = Camera & { first: string | null; last: string | null };

/** The daily cap on model calls and the limit on questions in flight (implemented in limits.ts). */
export interface CounterStore {
  takeCall(day: string, cap: number): Promise<boolean>;
  enter(day: string, id: string, now: number, max: number, staleMs: number): Promise<boolean>;
  leave(day: string, id: string): Promise<void>;
}

/** The statistics the tools return, for one camera and a UTC range (see stats.ts for their meaning). */
export interface StatsStore {
  byHour(cam: string, fromIso: string, toIso: string, weekdaysOnly: boolean): Promise<HourRow[]>;
  byWeekday(cam: string, fromIso: string, toIso: string): Promise<WeekdayRow[]>;
  byDay(cam: string, fromIso: string, toIso: string): Promise<DayRow[]>;
  period(cam: string, fromIso: string, toIso: string): Promise<PeriodStats>;
}

/** The statistics computed in JS from the records (the memory store; the D1 store does them in SQL). */
export function jsStats(records: Store["records"]): StatsStore {
  return {
    byHour: async (c, a, b, w) => speedByHour(await records(c, a, b), w),
    byWeekday: async (c, a, b) => speedByWeekday(await records(c, a, b)),
    byDay: async (c, a, b) => dailySummary(await records(c, a, b)),
    period: async (c, a, b) => periodStats(await records(c, a, b)),
  };
}

export interface Store {
  records(cam: string, fromIso: string, toIso: string): Promise<Rec[]>;
  stats: StatsStore;
  cameras(): Promise<CameraInfo[]>;
  /** Idempotent: a record is identified by camera and time. Returns how many were written. */
  putRecords(recs: Rec[]): Promise<number>;
  putCameras(cams: Camera[]): Promise<void>;
  counter: CounterStore;
}

/** The same store, reading the camera list once: every tool call validates its camera against it. */
export function cachingCameras(store: Store): Store {
  let cams: Promise<CameraInfo[]> | null = null;
  return {
    records: (cam, a, b) => store.records(cam, a, b),
    stats: store.stats,
    cameras: () => (cams ??= store.cameras()),
    putRecords: (r) => store.putRecords(r),
    putCameras: (c) => store.putCameras(c),
    counter: store.counter,
  };
}
