import { describe, expect, test } from "vitest";
import { MemoryStore } from "../src/memoryStore.js";
import { ingest, TW_DATA, LENS_CAMERAS } from "../src/ingest.js";
import { rec } from "./helpers.js";

const days = ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-12"];
const files: Record<string, unknown> = {
  [`${TW_DATA}summary.json`]: { days, cams: { c: {} } },
  [`${TW_DATA}days/2026-12-08.json`]: [rec("2026-12-08T05:00:00.000Z")],
  [`${TW_DATA}days/2026-12-10.json`]: [rec("2026-12-10T05:00:00.000Z")],
  [`${TW_DATA}days/2026-12-12.json`]: [rec("2026-12-12T05:00:00.000Z"), rec("2026-12-12T06:00:00.000Z")],
  // 2026-12-09 listed but missing: skipped
  [LENS_CAMERAS]: { cameras: [{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65, stream: "x" }, { id: "other", name: "O", route: "I-2", direction: "East", postedMph: 65, stream: "y" }] },
};
const fetchJson = async (url: string) => (url in files ? structuredClone(files[url]) : null);
const now = new Date("2026-12-12T20:00:00Z");

describe("ingest", () => {
  test("reads the last 3 day files listed in the summary; missing files are skipped", async () => {
    const s = new MemoryStore();
    const r = await ingest(s, fetchJson, { now });
    expect(r.days).toEqual(["2026-12-10", "2026-12-12"]);
    expect(r.written).toBe(3);
  });
  test("backfill reads every listed day", async () => {
    const s = new MemoryStore();
    const r = await ingest(s, fetchJson, { now, backfill: true });
    expect(r.days).toEqual(["2026-12-08", "2026-12-10", "2026-12-12"]);
    expect(r.written).toBe(4);
  });
  test("cameras are the summary's, described from the Lens registry", async () => {
    const s = new MemoryStore();
    await ingest(s, fetchJson, { now });
    expect((await s.cameras()).map((c) => c.id)).toEqual(["c"]);
  });
  test("running twice stores the same items", async () => {
    const s = new MemoryStore();
    await ingest(s, fetchJson, { now, backfill: true });
    await ingest(s, fetchJson, { now, backfill: true });
    expect(await s.records("c", "2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toHaveLength(4);
  });
});

describe("ingest in pieces", () => {
  test("a backfill stops when its time is up and says where to resume", async () => {
    const s = new MemoryStore();
    let left = 3; // time for three listed days (2026-12-09 is listed but missing)
    const r = await ingest(s, fetchJson, { now, backfill: true, timeLeft: () => left-- > 0 ? 10_000 : 0 });
    expect(r.days).toEqual(["2026-12-08", "2026-12-10"]);
    expect(r.next).toBe("2026-12-12");
    const rest = await ingest(s, fetchJson, { now, backfill: true, from: r.next! });
    expect(rest).toMatchObject({ days: ["2026-12-12"], next: null });
    expect(await s.records("c", "2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toHaveLength(4);
  });
});
