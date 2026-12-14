import { beforeEach, describe, expect, test } from "vitest";
import { MemoryStore } from "../src/memoryStore.js";
import { runTool, TOOL_DECLARATIONS } from "../src/tools.js";
import { rec } from "./helpers.js";

let store: MemoryStore;
beforeEach(async () => {
  store = new MemoryStore();
  await store.putCameras([{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65 }]);
  // Monday 2026-12-14 17:xx PT (= 01:xx UTC on the 15th) three windows; Tuesday one
  await store.putRecords([rec("2026-12-15T01:05:00.000Z", { speedMph: { p10: 30, p50: 40, p90: 50, mean: 40 } }), rec("2026-12-15T01:25:00.000Z"), rec("2026-12-15T01:45:00.000Z"), rec("2026-12-15T20:00:00.000Z")]);
});

describe("tools", () => {
  test("six tools are declared with their parameters", () => {
    expect(TOOL_DECLARATIONS.map((t) => t.name)).toEqual(["list_cameras", "speed_by_hour", "speed_by_weekday", "daily_summary", "compare_periods", "latest"]);
    const hour = TOOL_DECLARATIONS.find((t) => t.name === "speed_by_hour")!;
    expect(hour.parameters.required).toEqual(["cam", "from", "to"]);
  });
  test("list_cameras", async () => {
    const r = await runTool("list_cameras", {}, store);
    expect(r).toMatchObject({ ok: true, data: { cameras: [{ id: "c", first: "2026-12-15T01:05:00.000Z", last: "2026-12-15T20:00:00.000Z" }] } });
  });
  test("speed_by_hour returns 24 rows with windows and enough", async () => {
    const r = await runTool("speed_by_hour", { cam: "c", from: "2026-12-14", to: "2026-12-15" }, store);
    if (!r.ok) throw new Error(r.error);
    const rows = (r.data as { rows: { hour: number; medianMph: number; windows: number; enough: boolean }[] }).rows;
    expect(rows).toHaveLength(24);
    expect(rows[17]).toMatchObject({ medianMph: 60, windows: 3, enough: true });
    expect(rows[12]).toMatchObject({ windows: 1, enough: false });
  });
  test("speed_by_weekday, daily_summary, compare_periods and latest", async () => {
    const wd = await runTool("speed_by_weekday", { cam: "c", from: "2026-12-14", to: "2026-12-15" }, store);
    expect(wd).toMatchObject({ ok: true, data: { rows: expect.arrayContaining([expect.objectContaining({ weekday: 0, windows: 3 })]) } });
    const d = await runTool("daily_summary", { cam: "c", from: "2026-12-14", to: "2026-12-15" }, store);
    expect(d).toMatchObject({ ok: true, data: { rows: [{ day: "2026-12-14", measured: 3 }, { day: "2026-12-15", measured: 1 }] } });
    const c = await runTool("compare_periods", { cam: "c", a: { from: "2026-12-14", to: "2026-12-14" }, b: { from: "2026-12-15", to: "2026-12-15" } }, store);
    expect(c).toMatchObject({ ok: true, data: { a: { windows: 3, enough: true }, b: { windows: 1, enough: false } } });
    const l = await runTool("latest", { cam: "c" }, store);
    expect(l).toMatchObject({ ok: true, data: { record: { t: "2026-12-15T20:00:00.000Z" } } });
  });
  test.each([
    ["unknown tool", "drop_table", {}],
    ["unknown camera", "speed_by_hour", { cam: "zz", from: "2026-12-14", to: "2026-12-15" }],
    ["malformed date", "speed_by_hour", { cam: "c", from: "12/14/2026", to: "2026-12-15" }],
    ["impossible date", "daily_summary", { cam: "c", from: "2026-02-30", to: "2026-03-01" }],
    ["from after to", "daily_summary", { cam: "c", from: "2026-12-15", to: "2026-12-14" }],
    ["range over 92 days", "daily_summary", { cam: "c", from: "2026-01-01", to: "2026-12-14" }],
    ["missing argument", "speed_by_weekday", { cam: "c" }],
  ])("%s is an error result, not an exception", async (_why, name, args) => {
    const r = await runTool(name, args, store);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
  });
});

describe("tools give local times", () => {
  test("list_cameras and latest add Pacific times next to UTC ones", async () => {
    const l = await runTool("list_cameras", {}, store);
    expect(l).toMatchObject({ ok: true, data: { cameras: [{ firstLocal: "2026-12-14 17:05 PST", lastLocal: "2026-12-15 12:00 PST" }] } });
    const r = await runTool("latest", { cam: "c" }, store);
    expect(r).toMatchObject({ ok: true, data: { record: { t: "2026-12-15T20:00:00.000Z", local: "2026-12-15 12:00 PST" } } });
  });
});

describe("tools use the store's statistics, not the raw records (the Worker's CPU budget)", () => {
  test("the four statistics tools work without reading records", async () => {
    const noRecords = { ...store, cameras: () => store.cameras(), counter: store.counter, stats: store.stats, putRecords: store.putRecords, putCameras: store.putCameras, records: async () => { throw new Error("records read"); } };
    for (const [name, args] of [["speed_by_hour", { cam: "c", from: "2026-12-14", to: "2026-12-15" }], ["speed_by_weekday", { cam: "c", from: "2026-12-14", to: "2026-12-15" }], ["daily_summary", { cam: "c", from: "2026-12-14", to: "2026-12-15" }], ["compare_periods", { cam: "c", a: { from: "2026-12-14", to: "2026-12-14" }, b: { from: "2026-12-15", to: "2026-12-15" } }]] as const) {
      expect((await runTool(name, args, noRecords)).ok).toBe(true);
    }
  });
});

describe("weekday rows carry the day's name", () => {
  test("so the model says Saturday, not weekday 5", async () => {
    const r = await runTool("speed_by_weekday", { cam: "c", from: "2026-12-14", to: "2026-12-15" }, store);
    if (!r.ok) throw new Error(r.error);
    const rows = (r.data as { rows: { weekday: number; name: string }[] }).rows;
    expect(rows.map((x) => x.name)).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  });
});
