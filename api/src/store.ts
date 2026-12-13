// Where records, cameras and the usage counter live: D1 in production (d1Store.ts), memory in tests.
import type { Camera, Rec } from "./types.js";

export type CameraInfo = Camera & { first: string | null; last: string | null };

/** The daily cap on model calls and the limit on questions in flight (implemented in limits.ts). */
export interface CounterStore {
  takeCall(day: string, cap: number): Promise<boolean>;
  enter(day: string, id: string, now: number, max: number, staleMs: number): Promise<boolean>;
  leave(day: string, id: string): Promise<void>;
}

export interface Store {
  records(cam: string, fromIso: string, toIso: string): Promise<Rec[]>;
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
    cameras: () => (cams ??= store.cameras()),
    putRecords: (r) => store.putRecords(r),
    putCameras: (c) => store.putCameras(c),
    counter: store.counter,
  };
}
