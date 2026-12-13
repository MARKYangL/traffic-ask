import { describe, expect, test } from "vitest";
import type { Rec } from "../src/types.js";
import { comparePeriods, dailySummary, speedByHour, speedByWeekday, trusted, MIN_WINDOWS } from "../src/stats.js";

const rec = (t: string, p50: number | null, o: Partial<Rec> = {}): Rec => ({
  t, cam: "c", status: "ok", reason: null, seconds: 180, tracks: 12, vehicles: 10,
  speedMph: p50 == null ? null : { p10: p50 - 8, p50, p90: p50 + 8, mean: p50 },
  speeding: 1, postedMph: 65, thresholdMph: 75, flags: [], ...o,
});
// Monday 2026-12-14, 17:xx PT = 01:xx UTC on the 15th
const mon17 = (min: number) => `2026-12-15T01:${String(min).padStart(2, "0")}:00.000Z`;

describe("statistics", () => {
  test("MIN_WINDOWS is 3", () => expect(MIN_WINDOWS).toBe(3));
  test("hour medians use trusted ok windows only; flagged windows keep their vehicles", () => {
    const recs = [rec(mon17(1), 40), rec(mon17(2), 42), rec(mon17(3), 44), rec(mon17(4), 90, { flags: ["implausible"] }), rec(mon17(5), null, { status: "skipped", reason: "stream", vehicles: 0 })];
    expect(trusted(recs[3]!)).toBe(false);
    const h = speedByHour(recs).find((r) => r.hour === 17)!;
    expect(h).toMatchObject({ medianMph: 42, windows: 3, vehicles: 40, enough: true });
  });
  test("fewer than 3 windows is not enough", () => {
    const h = speedByHour([rec(mon17(1), 40), rec(mon17(2), 42)]).find((r) => r.hour === 17)!;
    expect(h.enough).toBe(false);
    expect(h.windows).toBe(2);
  });
  test("weekdaysOnly drops Saturday and Sunday (local)", () => {
    const sat = "2026-12-13T01:10:00.000Z"; // Saturday 17:10 PT
    const rows = speedByHour([rec(sat, 60), rec(mon17(1), 40)], true);
    expect(rows.find((r) => r.hour === 17)!.windows).toBe(1);
  });
  test("weekday rows run Monday to Sunday", () => {
    const rows = speedByWeekday([rec(mon17(1), 40), rec("2026-12-13T01:10:00.000Z", 60)]);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ weekday: 0, windows: 1 });
    expect(rows[5]).toMatchObject({ weekday: 5, windows: 1 });
  });
  test("daily summary counts skipped windows by reason", () => {
    const d = dailySummary([rec(mon17(1), 40), rec(mon17(2), null, { status: "skipped", reason: "moved", vehicles: 0 }), rec(mon17(3), null, { status: "skipped", reason: "moved", vehicles: 0 })]);
    expect(d).toEqual([{ day: "2026-12-14", medianMph: 40, vehicles: 10, speedingShare: 0.1, measured: 1, skipped: { moved: 2 }, enough: false }]);
  });
  test("compare periods gives windows per period", () => {
    const c = comparePeriods([rec(mon17(1), 40), rec(mon17(2), 50), rec(mon17(3), 60)], [rec(mon17(4), 70)]);
    expect(c.a).toMatchObject({ medianMph: 50, windows: 3, enough: true, vehicles: 30 });
    expect(c.b).toMatchObject({ medianMph: 70, windows: 1, enough: false });
  });
});
