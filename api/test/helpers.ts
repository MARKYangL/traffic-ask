import type { Rec } from "../src/types.js";

export const rec = (t: string, o: Partial<Rec> = {}): Rec => ({
  t, cam: "c", status: "ok", reason: null, seconds: 180, tracks: 12, vehicles: 10,
  speedMph: { p10: 52, p50: 60, p90: 68, mean: 60 }, speeding: 1, postedMph: 65, thresholdMph: 75, flags: [], ...o,
});
