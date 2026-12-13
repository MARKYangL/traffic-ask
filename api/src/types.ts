// A Traffic Watch record: one camera, one collection window (see traffic-watch/collector/src/records.ts).
export type Speeds = { p10: number; p50: number; p90: number; mean: number };
export type Rec = {
  t: string;
  cam: string;
  status: "ok" | "skipped";
  reason: string | null;
  seconds: number;
  tracks: number;
  vehicles: number;
  speedMph: Speeds | null;
  speeding: number;
  postedMph: number;
  thresholdMph: number;
  flags: string[];
  detector?: string | null;
  calibration?: string | null;
};

export type Camera = { id: string; name: string; route: string; direction: string; postedMph: number };

/** Local dates (YYYY-MM-DD) in Pacific time, both ends included. */
export type Range = { from: string; to: string };
