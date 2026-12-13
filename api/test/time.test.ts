import { describe, expect, test } from "vitest";
import { localParts, rangeToUtc } from "../src/time.js";

describe("Pacific time", () => {
  test("07:30 UTC on Dec 9 is 23:00 on Dec 8", () => {
    expect(localParts("2026-12-09T07:30:00Z")).toMatchObject({ day: "2026-12-08", hour: 23 });
  });
  test("weekday counts from Monday = 0", () => {
    expect(localParts("2026-12-14T20:00:00Z").weekday).toBe(0); // Monday Dec 14
    expect(localParts("2026-12-13T20:00:00Z").weekday).toBe(6); // Sunday
  });
  test("the DST start day has 23 local hours and no 02:00", () => {
    const hours = new Set(Array.from({ length: 23 }, (_, i) => {
      const p = localParts(new Date(Date.parse("2026-03-08T08:17:00Z") + i * 3600e3).toISOString());
      return `${p.day} ${p.hour}`;
    }));
    expect(hours.size).toBe(23);
    expect(hours.has("2026-03-08 2")).toBe(false);
  });
  test("a local date range covers whole Pacific days", () => {
    expect(rangeToUtc({ from: "2026-12-08", to: "2026-12-08" })).toEqual({ fromIso: "2026-12-08T08:00:00.000Z", toIso: "2026-12-09T07:59:59.999Z" });
    // summer: UTC-7
    expect(rangeToUtc({ from: "2026-07-01", to: "2026-07-02" })).toEqual({ fromIso: "2026-07-01T07:00:00.000Z", toIso: "2026-07-03T06:59:59.999Z" });
  });
});

describe("local time text", () => {
  test("names the Pacific zone, winter and summer", async () => {
    const { formatLocal } = await import("../src/time.js");
    expect(formatLocal("2026-12-09T01:17:00.000Z")).toBe("2026-12-08 17:17 PST");
    expect(formatLocal("2026-07-01T19:05:00.000Z")).toBe("2026-07-01 12:05 PDT");
  });
});

describe("fast Pacific time", () => {
  test("matches Intl for every hour from 2024 to 2027", async () => {
    const { localParts } = await import("../src/time.js");
    const ref = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short", hourCycle: "h23" });
    const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let bad = 0;
    for (let t = Date.parse("2024-01-01T00:30:00Z"); t < Date.parse("2028-01-01T00:00:00Z"); t += 3600e3) {
      const p = Object.fromEntries(ref.formatToParts(t).map((x) => [x.type, x.value]));
      const want = { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: WD.indexOf(p.weekday!) };
      const got = localParts(t);
      if (got.day !== want.day || got.hour !== want.hour || got.weekday !== want.weekday) bad++;
    }
    expect(bad).toBe(0);
  });
});
