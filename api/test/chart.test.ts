import { describe, expect, test } from "vitest";
import { chartFor } from "../src/chart.js";
import type { ToolResult } from "../src/tools.js";

const ok = (tool: string, data: object): ToolResult => ({ ok: true, tool, args: {}, data });

describe("chartFor", () => {
  test("nothing to chart", () => {
    expect(chartFor([])).toBeNull();
    expect(chartFor([ok("list_cameras", { cameras: [] })])).toBeNull();
  });
  test("the last chartable call wins", () => {
    const c = chartFor([
      ok("speed_by_hour", { rows: [{ hour: 0, medianMph: 60, windows: 3 }] }),
      ok("speed_by_weekday", { rows: [{ weekday: 0, medianMph: 61, windows: 4 }, { weekday: 6, medianMph: null, windows: 0 }] }),
      ok("latest", { record: null }),
    ]);
    expect(c).toEqual({ kind: "weekdays", points: [{ label: "Mon", value: 61, windows: 4 }, { label: "Sun", value: null, windows: 0 }] });
  });
  test("days and comparisons", () => {
    expect(chartFor([ok("daily_summary", { rows: [{ day: "2026-12-14", medianMph: 59, measured: 5, enough: true }] })])).toEqual({ kind: "days", points: [{ label: "2026-12-14", value: 59, windows: 5 }] });
    expect(chartFor([ok("compare_periods", { a: { from: "2026-12-01", to: "2026-12-07", medianMph: 60, windows: 9 }, b: { from: "2026-12-08", to: "2026-12-14", medianMph: 55, windows: 8 } })])).toEqual({
      kind: "compare", points: [{ label: "2026-12-01 – 2026-12-07", value: 60, windows: 9 }, { label: "2026-12-08 – 2026-12-14", value: 55, windows: 8 }],
    });
  });
});
