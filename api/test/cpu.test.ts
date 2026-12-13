// The free plan gives a Worker 10 ms of CPU per request. Waiting for D1 or Gemini does not count, so
// this measures the Worker's own work on the worst question: the real Gemini SDK building and reading
// every round (fetch stubbed), the tool results, the chart and the response JSON.
import { afterEach, describe, expect, test, vi } from "vitest";
import { ask } from "../src/ask.js";
import { GeminiModel } from "../src/gemini.js";
import { MemoryCounter } from "../src/limits.js";
import type { Store } from "../src/store.js";
import { localParts } from "../src/time.js";

const days = Array.from({ length: 92 }, (_, i) => localParts(Date.parse("2026-09-14T20:00:00Z") + i * 86400e3).day);
const store: Store = {
  records: async () => [],
  cameras: async () => [{ id: "c", name: "I-105", route: "I-105", direction: "West", postedMph: 65, first: "2026-09-01T00:00:00.000Z", last: "2026-12-15T00:00:00.000Z" }],
  putRecords: async () => 0,
  putCameras: async () => {},
  counter: new MemoryCounter(),
  // what D1 returns: the rows arrive ready (query time is not Worker CPU)
  stats: {
    byHour: async () => Array.from({ length: 24 }, (_, hour) => ({ hour, medianMph: 61.2, windows: 80, vehicles: 2000, enough: true })),
    byWeekday: async () => Array.from({ length: 7 }, (_, weekday) => ({ weekday, medianMph: 61.2, windows: 300, vehicles: 9000, enough: true })),
    byDay: async () => days.map((day) => ({ day, medianMph: 61.2, vehicles: 400, speedingShare: 0.04, measured: 20, skipped: { stream: 2, moved: 1 }, enough: true })),
    period: async () => ({ medianMph: 61.2, windows: 2000, vehicles: 40000, speedingShare: 0.04, enough: true }),
  },
};
const greedy = { name: "daily_summary", args: { cam: "c", from: days[0], to: days.at(-1) } };
const reply = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("CPU on the worst question", () => {
  test("well under 10 ms of the Worker's own work", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async () => (++n % 5 === 0
      ? reply({ candidates: [{ content: { role: "model", parts: [{ text: "done" }] } }] })
      : reply({ candidates: [{ content: { role: "model", parts: Array(6).fill({ functionCall: greedy }) } }] })));
    const model = new GeminiModel("k", "g");
    const run = (i: number) => ask({ question: "every daily summary you can", lang: "en" }, { model, store, now: new Date("2026-12-15T20:00:00Z"), cap: 1e9, id: `q${i}` }).then((r) => JSON.stringify(r));
    for (let i = 0; i < 10; i++) await run(i); // warm up
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) await run(100 + i);
    const ms = (performance.now() - t0) / 20;
    console.log(`worst question: ${ms.toFixed(2)} ms`);
    expect(ms).toBeLessThan(6);
  });
});
