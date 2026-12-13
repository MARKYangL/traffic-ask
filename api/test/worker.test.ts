import { describe, expect, test } from "vitest";
import { createWorker } from "../src/worker.js";
import { FakeModel } from "../src/fakeModel.js";
import { D1Store } from "../src/d1Store.js";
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

describe("the worst question stays within the free plan", () => {
  // every round asks for as much data as it can: 92-day daily summaries
  const greedy = { name: "daily_summary", args: { cam: "c", from: "2026-09-14", to: "2026-12-14" } };
  const script = () => new FakeModel([{ calls: Array(6).fill(greedy) }, { calls: Array(6).fill(greedy) }, { calls: Array(6).fill(greedy) }, { calls: Array(6).fill(greedy) }, { text: "done" }]);
  test("at most 8 data queries run per question; the rest get an error result", async () => {
    const db = await seeded();
    const w = createWorker({ model: script, now: () => new Date("2026-12-15T20:00:00Z") });
    const r = await w.fetch(new Request("https://x.workers.dev/ask", { method: "POST", body: JSON.stringify({ question: "q" }) }), env(db));
    const calls = ((await r.json()) as { calls: { ok: boolean }[] }).calls;
    expect(calls.filter((c) => c.ok)).toHaveLength(8);
  });
  test("and it makes fewer than 50 D1 queries", async () => {
    const db = await seeded();
    db.queries = 0;
    const w = createWorker({ model: script, now: () => new Date("2026-12-15T20:00:00Z") });
    await w.fetch(new Request("https://x.workers.dev/ask", { method: "POST", body: JSON.stringify({ question: "q" }) }), env(db));
    expect(db.queries).toBeLessThan(40);
  });
});
