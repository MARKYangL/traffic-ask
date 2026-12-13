import { describe, expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { reloadSql } from "../src/reload.js";
import { TW_DATA, LENS_CAMERAS } from "../src/ingest.js";
import { rec } from "./helpers.js";

const files: Record<string, unknown> = {
  [`${TW_DATA}summary.json`]: { days: ["2026-12-08", "2026-12-09"], cams: { c: {} } },
  [`${TW_DATA}days/2026-12-08.json`]: [rec("2026-12-08T05:00:00.000Z"), rec("2026-12-08T06:00:00.000Z", { status: "skipped", reason: "moved", speedMph: null, vehicles: 0 })],
  [`${TW_DATA}days/2026-12-09.json`]: [rec("2026-12-09T05:00:00.000Z", { flags: ["implausible"] })],
  [LENS_CAMERAS]: { cameras: [{ id: "c", name: "O'Brien's camera; DROP TABLE records", route: "I-1", direction: "West", postedMph: 65 }] },
};
const fetchJson = async (u: string) => files[u] ?? null;

function load(sql: string) {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  db.exec(sql);
  return db;
}

describe("reload SQL (run with wrangler d1 execute from GitHub Actions)", () => {
  test("every listed day is written, with the same columns as the Worker writes", async () => {
    const db = load(await reloadSql(fetchJson, { now: new Date("2026-12-14T00:00:00Z") }));
    const rows = db.prepare("SELECT t, day, hour, ok, trusted, reason FROM records ORDER BY t").all();
    expect(rows).toEqual([
      { t: "2026-12-08T05:00:00.000Z", day: "2026-12-07", hour: 21, ok: 1, trusted: 1, reason: null },
      { t: "2026-12-08T06:00:00.000Z", day: "2026-12-07", hour: 22, ok: 0, trusted: 1, reason: "moved" },
      { t: "2026-12-09T05:00:00.000Z", day: "2026-12-08", hour: 21, ok: 1, trusted: 0, reason: null },
    ]);
  });
  test("text is quoted safely", async () => {
    const db = load(await reloadSql(fetchJson, { now: new Date("2026-12-14T00:00:00Z") }));
    expect(JSON.parse((db.prepare("SELECT body FROM cameras").get() as { body: string }).body).name).toBe("O'Brien's camera; DROP TABLE records");
    expect((db.prepare("SELECT count(*) AS n FROM records").get() as { n: number }).n).toBe(3);
  });
  test("from skips earlier days", async () => {
    const db = load(await reloadSql(fetchJson, { now: new Date("2026-12-14T00:00:00Z"), from: "2026-12-09" }));
    expect((db.prepare("SELECT count(*) AS n FROM records").get() as { n: number }).n).toBe(1);
  });
});
