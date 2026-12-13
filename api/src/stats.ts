// Speeds and volumes from Traffic Watch records, grouped in Pacific time. Every figure carries the
// number of measured windows behind it; fewer than MIN_WINDOWS is "not enough data".
import type { Rec } from "./types.js";
import { localParts } from "./time.js";

export const MIN_WINDOWS = 3;
/** Flags that keep a window's speeds out of medians (its vehicles still count), as in Traffic Watch. */
const UNTRUSTED = ["few-vehicles", "implausible"];

export const trusted = (r: Rec) => !r.flags.some((f) => UNTRUSTED.includes(f));
const ok = (r: Rec) => r.status === "ok";
const round1 = (v: number) => Math.round(v * 10) / 10;

export function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return round1(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
}

/** Median speed over the measured windows of a group, with counts. */
function group(recs: Rec[]) {
  const measured = recs.filter(ok);
  const speeds = measured.flatMap((r) => (r.speedMph && trusted(r) ? [r.speedMph.p50] : []));
  return { medianMph: median(speeds), windows: speeds.length, vehicles: measured.reduce((a, r) => a + r.vehicles, 0), enough: speeds.length >= MIN_WINDOWS };
}

export type HourRow = { hour: number; medianMph: number | null; windows: number; vehicles: number; enough: boolean };
export type WeekdayRow = { weekday: number; medianMph: number | null; windows: number; vehicles: number; enough: boolean };
export type DayRow = { day: string; medianMph: number | null; vehicles: number; speedingShare: number | null; measured: number; skipped: Record<string, number>; enough: boolean };
export type PeriodStats = { medianMph: number | null; windows: number; vehicles: number; speedingShare: number | null; enough: boolean };

export function speedByHour(recs: Rec[], weekdaysOnly = false): HourRow[] {
  const by = Array.from({ length: 24 }, () => [] as Rec[]);
  for (const r of recs) {
    const p = localParts(r.t);
    if (weekdaysOnly && p.weekday >= 5) continue;
    by[p.hour]!.push(r);
  }
  return by.map((rs, hour) => ({ hour, ...group(rs) }));
}

export function speedByWeekday(recs: Rec[]): WeekdayRow[] {
  const by = Array.from({ length: 7 }, () => [] as Rec[]);
  for (const r of recs) by[localParts(r.t).weekday]!.push(r);
  return by.map((rs, weekday) => ({ weekday, ...group(rs) }));
}

const speedingShare = (rs: Rec[]) => shareOf(rs.filter(ok).reduce((a, r) => a + r.speeding, 0), rs.filter(ok).reduce((a, r) => a + r.vehicles, 0));

export function dailySummary(recs: Rec[]): DayRow[] {
  const by = new Map<string, Rec[]>();
  for (const r of [...recs].sort((a, b) => a.t.localeCompare(b.t))) {
    const d = localParts(r.t).day;
    by.set(d, [...(by.get(d) ?? []), r]);
  }
  return [...by].map(([day, rs]) => {
    const g = group(rs), skipped: Record<string, number> = {};
    for (const r of rs) if (r.status === "skipped") skipped[r.reason ?? "error"] = (skipped[r.reason ?? "error"] ?? 0) + 1;
    return { day, medianMph: g.medianMph, vehicles: g.vehicles, speedingShare: speedingShare(rs), measured: rs.filter(ok).length, skipped, enough: g.enough };
  });
}

export function periodStats(rs: Rec[]): PeriodStats {
  return { ...group(rs), speedingShare: speedingShare(rs) };
}

export function comparePeriods(a: Rec[], b: Rec[]): { a: PeriodStats; b: PeriodStats } {
  return { a: periodStats(a), b: periodStats(b) };
}

/** Vehicles over the threshold as a share of vehicles measured, to 3 decimals (shared with the SQL version). */
export const shareOf = (speeding: number, vehicles: number) => (vehicles ? Math.round((speeding / vehicles) * 1000) / 1000 : null);
