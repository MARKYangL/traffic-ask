import { describe, expect, test } from "vitest";
import { D1Store } from "../src/d1Store.js";
import { STALE_MS } from "../src/limits.js";
import { sqliteD1 } from "./sqliteD1.js";
import { rec } from "./helpers.js";

const D = "2026-12-13";

describe("D1Store", () => {
  test("records round-trip and are filtered by camera and range, in time order", async () => {
    const s = new D1Store(sqliteD1());
    await s.putRecords([rec("2026-12-11T01:00:00.000Z"), rec("2026-12-10T01:00:00.000Z"), rec("2026-12-11T02:00:00.000Z", { cam: "other" })]);
    expect((await s.records("c", "2026-12-10T00:00:00.000Z", "2026-12-12T00:00:00.000Z")).map((r) => r.t)).toEqual(["2026-12-10T01:00:00.000Z", "2026-12-11T01:00:00.000Z"]);
    expect((await s.records("c", "2026-12-10T00:00:00.000Z", "2026-12-12T00:00:00.000Z"))[0]).toEqual(rec("2026-12-10T01:00:00.000Z"));
  });
  test("writing the same records again, even twice in one batch, keeps one copy", async () => {
    const s = new D1Store(sqliteD1());
    const a = rec("2026-12-10T01:00:00.000Z");
    await s.putRecords([a, a, rec("2026-12-10T02:00:00.000Z")]);
    await s.putRecords([a]);
    expect(await s.records("c", "2026-12-01T00:00:00.000Z", "2026-12-31T00:00:00.000Z")).toHaveLength(2);
  });
  test("many records are written in several batches", async () => {
    const s = new D1Store(sqliteD1());
    const rs = Array.from({ length: 250 }, (_, i) => rec(new Date(Date.parse("2026-11-01T00:00:00Z") + i * 3600e3).toISOString()));
    expect(await s.putRecords(rs)).toBe(250);
    expect(await s.records("c", "2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toHaveLength(250);
  });
  test("cameras carry their first and last record time", async () => {
    const s = new D1Store(sqliteD1());
    await s.putCameras([{ id: "c", name: "C's camera", route: "I-1", direction: "West", postedMph: 65 }, { id: "d", name: "D", route: "I-2", direction: "East", postedMph: 55 }]);
    await s.putRecords([rec("2026-12-10T01:00:00.000Z"), rec("2026-12-11T01:00:00.000Z")]);
    expect(await s.cameras()).toEqual([
      { id: "c", name: "C's camera", route: "I-1", direction: "West", postedMph: 65, first: "2026-12-10T01:00:00.000Z", last: "2026-12-11T01:00:00.000Z" },
      { id: "d", name: "D", route: "I-2", direction: "East", postedMph: 55, first: null, last: null },
    ]);
  });
});

describe("D1 usage limits", () => {
  test("takeCall allows cap calls a day and refuses the next; a cap of 0 allows none", async () => {
    const c = new D1Store(sqliteD1()).counter;
    for (let i = 0; i < 3; i++) expect(await c.takeCall(D, 3)).toBe(true);
    expect(await c.takeCall(D, 3)).toBe(false);
    expect(await c.takeCall("2026-12-14", 3)).toBe(true);
    expect(await c.takeCall("2026-12-15", 0)).toBe(false);
  });
  test("a fourth question in flight is refused; leaving frees a slot", async () => {
    const c = new D1Store(sqliteD1()).counter;
    for (const id of ["a", "b", "c"]) expect(await c.enter(D, id, 1000, 3, STALE_MS)).toBe(true);
    expect(await c.enter(D, "d", 1000, 3, STALE_MS)).toBe(false);
    await c.leave(D, "a");
    expect(await c.enter(D, "d", 1000, 3, STALE_MS)).toBe(true);
  });
  test("a slot older than 60 s (a crashed invocation) no longer counts", async () => {
    const c = new D1Store(sqliteD1()).counter;
    for (const id of ["a", "b", "c"]) await c.enter(D, id, 0, 3, STALE_MS);
    expect(await c.enter(D, "d", 60_001, 3, STALE_MS)).toBe(true);
  });
});

describe("D1 free plan: at most 50 queries per invocation", () => {
  test("the hourly sync's 3 days of hourly records plus the cameras take a handful of queries", async () => {
    const db = sqliteD1(), s = new D1Store(db);
    const rs = Array.from({ length: 72 }, (_, i) => rec(new Date(Date.parse("2026-12-10T00:17:00Z") + i * 3600e3).toISOString()));
    await s.putRecords(rs);
    await s.putCameras([{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65 }]);
    expect(db.queries).toBeLessThanOrEqual(3);
    expect(await s.records("c", "2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toHaveLength(72);
  });
  test("a record missing its counts is stored with zeros rather than stopping the sync", async () => {
    const s = new D1Store(sqliteD1());
    const bad = { ...rec("2026-12-10T01:00:00.000Z"), vehicles: undefined, speeding: null } as unknown as Parameters<D1Store["putRecords"]>[0][number];
    await s.putRecords([bad, rec("2026-12-10T02:00:00.000Z")]);
    expect(await s.records("c", "2026-12-10T00:00:00.000Z", "2026-12-11T00:00:00.000Z")).toHaveLength(2);
  });
});
