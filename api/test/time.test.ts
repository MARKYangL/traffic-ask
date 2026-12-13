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
