import { describe, expect, test } from "vitest";
import { createWorker } from "../src/worker.js";
import { FakeModel } from "../src/fakeModel.js";
import { D1Store } from "../src/d1Store.js";
import { speedByHour } from "../src/stats.js";
import { sqliteD1 } from "./sqliteD1.js";
import { rec } from "./helpers.js";

const env = (db = sqliteD1()) => ({ DB: db, GEMINI_API_KEY: "k", GEMINI_MODEL: "g", DAILY_MODEL_CALLS: "50", ALLOW_ORIGIN: "https://markyangl.github.io" });
async function seeded() {
  const db = sqliteD1(), s = new D1Store(db);
  await s.putCameras([{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65 }]);
  await s.putRecords([rec("2026-12-15T01:05:00.000Z"), rec("2026-12-15T01:25:00.000Z"), rec("2026-12-15T01:45:00.000Z")]);
  return db;
}

describe("worker fetch", () => {
  test("POST /ask answers through the shared handler", async () => {
    const w = createWorker({ model: () => new FakeModel([{ calls: [{ name: "speed_by_hour", args: { cam: "c", from: "2026-12-14", to: "2026-12-14" } }] }, { text: "60 mph" }]), now: () => new Date("2026-12-15T20:00:00Z") });
    const r = await w.fetch(new Request("https://x.workers.dev/ask", { method: "POST", body: JSON.stringify({ question: "q", lang: "en" }) }), env(await seeded()));
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://markyangl.github.io");
    expect(await r.json()).toMatchObject({ answer: "60 mph", chart: { kind: "hours" } });
  });
  test("GET routes read query parameters; OPTIONS has no body", async () => {
    const w = createWorker({ model: () => new FakeModel([]) });
    const e = env(await seeded());
    const r = await w.fetch(new Request("https://x.workers.dev/stats/hourly?cam=c&from=2026-12-14&to=2026-12-14"), e);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { rows: { windows: number }[] }).rows[17]!.windows).toBe(3);
    const o = await w.fetch(new Request("https://x.workers.dev/ask", { method: "OPTIONS" }), e);
    expect(o.status).toBe(204);
    expect(await o.text()).toBe("");
  });
});

describe("worker scheduled", () => {
  test("the cron run copies the recent day files", async () => {
    const TW = "https://markyangl.github.io/traffic-watch/data/";
    const files: Record<string, unknown> = {
      [`${TW}summary.json`]: { days: ["2026-12-14"], cams: { c: {} } },
      [`${TW}days/2026-12-14.json`]: [rec("2026-12-14T05:00:00.000Z")],
      "https://markyangl.github.io/lens/cameras.json": { cameras: [{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65 }] },
    };
    const db = sqliteD1();
    const w = createWorker({ fetchJson: async (u) => files[u] ?? null, now: () => new Date("2026-12-14T20:00:00Z") });
    await w.scheduled({ scheduledTime: Date.parse("2026-12-14T20:17:00Z") }, env(db));
    expect(await new D1Store(db).records("c", "2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z")).toHaveLength(1);
  });
});

describe("CPU per request (the free plan allows 10 ms)", () => {
  test("a 92-day hourly breakdown and its JSON take well under 5 ms", () => {
    const recs = Array.from({ length: 92 * 24 }, (_, i) => rec(new Date(Date.parse("2026-09-01T00:17:00Z") + i * 3600e3).toISOString()));
    for (let i = 0; i < 20; i++) JSON.stringify(speedByHour(recs)); // warm up
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) JSON.stringify(speedByHour(recs, true));
    expect((performance.now() - t0) / 20).toBeLessThan(5);
  });
});
