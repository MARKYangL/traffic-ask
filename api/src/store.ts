// Where records, cameras and the usage counter live: DynamoDB in production, memory in tests.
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

export const notYet: CounterStore = {
  takeCall: async () => { throw new Error("not implemented"); },
  enter: async () => { throw new Error("not implemented"); },
  leave: async () => { throw new Error("not implemented"); },
};
