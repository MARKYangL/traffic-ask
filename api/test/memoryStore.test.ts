import { describe, expect, test } from "vitest";
import { MemoryStore } from "../src/memoryStore.js";
import { rec } from "./helpers.js";

describe("MemoryStore", () => {
  test("records round-trip and are filtered by camera and range", async () => {
    const s = new MemoryStore();
    await s.putRecords([rec("2026-12-10T01:00:00.000Z"), rec("2026-12-11T01:00:00.000Z"), rec("2026-12-11T02:00:00.000Z", { cam: "other" })]);
    expect((await s.records("c", "2026-12-11T00:00:00.000Z", "2026-12-12T00:00:00.000Z")).map((r) => r.t)).toEqual(["2026-12-11T01:00:00.000Z"]);
  });
  test("putting the same records twice keeps one copy", async () => {
    const s = new MemoryStore();
    const rs = [rec("2026-12-10T01:00:00.000Z"), rec("2026-12-10T02:00:00.000Z")];
    await s.putRecords(rs);
    await s.putRecords(rs);
    expect(await s.records("c", "2026-12-01T00:00:00.000Z", "2026-12-31T00:00:00.000Z")).toHaveLength(2);
  });
  test("cameras carry their first and last record time", async () => {
    const s = new MemoryStore();
    await s.putCameras([{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65 }]);
    await s.putRecords([rec("2026-12-10T01:00:00.000Z"), rec("2026-12-11T01:00:00.000Z")]);
    expect(await s.cameras()).toEqual([{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65, first: "2026-12-10T01:00:00.000Z", last: "2026-12-11T01:00:00.000Z" }]);
  });
});
