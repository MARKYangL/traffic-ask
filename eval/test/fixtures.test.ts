import { describe, expect, test } from "vitest";
import { makeFixtures, CAM } from "../fixtures.js";
import { dailySummary, speedByHour, speedByWeekday } from "../../api/src/stats.js";

const recs = makeFixtures(1);

describe("fixtures", () => {
  test("four weeks of hourly windows for one camera, about a tenth skipped", () => {
    expect(new Set(recs.map((r) => r.cam))).toEqual(new Set([CAM.id]));
    const skipped = recs.filter((r) => r.status === "skipped").length / recs.length;
    expect(skipped).toBeGreaterThan(0.05);
    expect(skipped).toBeLessThan(0.2);
    expect(dailySummary(recs).map((d) => d.day)[0]).toBe("2026-11-02");
    expect(dailySummary(recs).at(-1)!.day).toBe("2026-11-29");
  });
  test("weekday 17:00 is slow (41), other weekday hours 62, weekends 64", () => {
    expect(speedByHour(recs, true)[17]!.medianMph).toBe(41);
    expect(speedByHour(recs, true)[8]!.medianMph).toBe(62);
    const wd = speedByWeekday(recs);
    expect(wd[5]!.medianMph).toBe(64);
    expect(wd[1]!.medianMph).toBe(62);
  });
  test("the last week (Nov 23-29) runs slower on weekdays: 58, so a wrong week gives a wrong number", async () => {
    const { rangeToUtc } = await import("../../api/src/time.js");
    const within = (from: string, to: string) => { const u = rangeToUtc({ from, to }); return recs.filter((r) => r.t >= u.fromIso && r.t <= u.toIso); };
    expect(speedByHour(within("2026-11-23", "2026-11-27"), true)[8]!.medianMph).toBe(58);
    expect(speedByHour(within("2026-11-16", "2026-11-20"), true)[8]!.medianMph).toBe(62);
    expect(speedByHour(within("2026-11-23", "2026-11-27"), true)[17]!.medianMph).toBe(41);
  });
  test("one day has only two measured windows", () => {
    const thin = dailySummary(recs).find((d) => d.day === "2026-11-26")!;
    expect(thin.measured).toBe(2);
    expect(thin.enough).toBe(false);
  });
  test("the same seed gives the same data", () => {
    expect(makeFixtures(1)).toEqual(recs);
  });
});

describe("questions", () => {
  test("about 20, half in each language, with refusals, thin data and relative dates", async () => {
    const { readFileSync } = await import("node:fs");
    const qs = JSON.parse(readFileSync(new URL("../questions.json", import.meta.url), "utf8")) as { lang: string; question: string; expect: Record<string, unknown> }[];
    expect(qs.length).toBeGreaterThanOrEqual(18);
    expect(qs.filter((q) => q.lang === "zh").length).toBeGreaterThanOrEqual(8);
    expect(qs.filter((q) => q.expect.refuse).length).toBe(3);
    expect(qs.filter((q) => q.expect.notEnough).length).toBe(2);
    expect(qs.filter((q) => /last week|上周/.test(q.question)).length).toBeGreaterThanOrEqual(2);
    expect(qs.filter((q) => (q.expect.ranges as unknown[] | undefined)?.length).length).toBeGreaterThanOrEqual(4);
    expect(qs.some((q) => (q as unknown as { now: string }).now === "2026-11-30T07:30:00Z")).toBe(true); // Sunday 23:30 PT, Monday UTC
  });
});
