// Synthetic Traffic Watch records with known patterns, so the evaluation has right answers:
// 4 weeks (Mon 2026-11-02 to Sun 2026-11-29, Pacific time), one window an hour, about 10% skipped.
// Weekday 17:00 has a median of 41 mph, other weekday hours 62 (58 in the last week, Nov 23-29, so a
// question answered from the wrong week gets a wrong number), weekends 64. 2026-11-26 has only two
// measured windows ("not enough data").
import type { Camera, Rec } from "../api/src/types.js";
import { localParts, rangeToUtc } from "../api/src/time.js";

export const CAM: Camera = { id: "d7-301", name: "I-105 at Sepulveda Blvd", route: "I-105", direction: "West", postedMph: 65 };
export const THIN_DAY = "2026-11-26";
export const SLOW_WEEK = "2026-11-23";

/** mulberry32: small seeded random numbers. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeFixtures(seed: number): Rec[] {
  const rand = rng(seed);
  const { fromIso, toIso } = rangeToUtc({ from: "2026-11-02", to: "2026-11-29" });
  const out: Rec[] = [];
  for (let t = Date.parse(fromIso) + 17 * 60e3; t <= Date.parse(toIso); t += 3600e3) {
    const p = localParts(t), r = rand(), vehicles = 20 + Math.floor(rand() * 30);
    const base = { t: new Date(t).toISOString(), cam: CAM.id, postedMph: 65, thresholdMph: 75, flags: [] as string[], detector: "nn", calibration: "registry" };
    const thinSkip = p.day === THIN_DAY && p.hour !== 10 && p.hour !== 14;
    if (r < 0.1 || thinSkip) {
      out.push({ ...base, status: "skipped", reason: ["stream", "moved", "error"][Math.floor(rand() * 3)]!, seconds: 0, tracks: 0, vehicles: 0, speedMph: null, speeding: 0 });
      continue;
    }
    const p50 = p.weekday >= 5 ? 64 : p.hour === 17 ? 41 : p.day >= SLOW_WEEK ? 58 : 62;
    out.push({ ...base, status: "ok", reason: null, seconds: 180, tracks: vehicles + 3, vehicles, speedMph: { p10: p50 - 7, p50, p90: p50 + 7, mean: p50 }, speeding: Math.floor(vehicles * (p50 > 60 ? 0.05 : 0)) });
  }
  return out;
}
