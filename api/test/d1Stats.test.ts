// The database computes the statistics (the Worker has 10 ms of CPU); they must equal the JS ones.
import { describe, expect, test } from "vitest";
import { D1Store } from "../src/d1Store.js";
import { MemoryStore } from "../src/memoryStore.js";
import { rangeToUtc } from "../src/time.js";
import { makeFixtures } from "../../eval/fixtures.js";
import { rec } from "./helpers.js";
import { sqliteD1 } from "./sqliteD1.js";

const extra = [
  rec("2026-11-10T20:05:00.000Z", { cam: "d7-301", flags: ["implausible"], speedMph: { p10: 20, p50: 25, p90: 30, mean: 25 } }),
  rec("2026-11-10T20:40:00.000Z", { cam: "d7-301", flags: ["few-vehicles"], vehicles: 2 }),
  rec("2026-11-11T20:40:00.000Z", { cam: "d7-301", status: "skipped", reason: null, vehicles: 0, speedMph: null }),
  rec("2026-11-12T20:40:00.000Z", { cam: "d7-301", speedMph: { p10: 50, p50: 61.35, p90: 70, mean: 61 } }),
  // the DST start day, and a different camera that must not leak in
  ...Array.from({ length: 23 }, (_, i) => rec(new Date(Date.parse("2026-03-08T08:17:00Z") + i * 3600e3).toISOString(), { cam: "d7-301", speedMph: { p10: 50, p50: 55 + (i % 5), p90: 70, mean: 60 } })),
  rec("2026-11-10T20:05:00.000Z", { cam: "other", speedMph: { p10: 1, p50: 2, p90: 3, mean: 2 } }),
];
const all = [...makeFixtures(1), ...extra];

async function both() {
  const d1 = new D1Store(sqliteD1()), mem = new MemoryStore();
  await d1.putRecords(all);
  await mem.putRecords(all);
  return { d1, mem };
}
const ranges = [
  { from: "2026-11-02", to: "2026-11-29" },
  { from: "2026-11-23", to: "2026-11-29" },
  { from: "2026-11-26", to: "2026-11-26" },
  { from: "2026-11-10", to: "2026-11-12" },
  { from: "2026-03-07", to: "2026-03-09" },
  { from: "2026-12-01", to: "2026-12-05" }, // no data
];

describe("statistics in D1 equal the JS statistics", () => {
  test.each(ranges)("by hour, by weekday, by day and the period: $from to $to", async (r) => {
    const { d1, mem } = await both();
    const u = rangeToUtc(r);
    for (const weekdays of [false, true]) expect(await d1.stats.byHour("d7-301", u.fromIso, u.toIso, weekdays)).toEqual(await mem.stats.byHour("d7-301", u.fromIso, u.toIso, weekdays));
    expect(await d1.stats.byWeekday("d7-301", u.fromIso, u.toIso)).toEqual(await mem.stats.byWeekday("d7-301", u.fromIso, u.toIso));
    expect(await d1.stats.byDay("d7-301", u.fromIso, u.toIso)).toEqual(await mem.stats.byDay("d7-301", u.fromIso, u.toIso));
    expect(await d1.stats.period("d7-301", u.fromIso, u.toIso)).toEqual(await mem.stats.period("d7-301", u.fromIso, u.toIso));
  });
  test("a sanity value: weekday 17:00 over November is 41 mph", async () => {
    const { d1 } = await both();
    const u = rangeToUtc({ from: "2026-11-02", to: "2026-11-29" });
    expect((await d1.stats.byHour("d7-301", u.fromIso, u.toIso, true))[17]).toMatchObject({ medianMph: 41, enough: true });
  });
});
