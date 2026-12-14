import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MemoryStore } from "../src/memoryStore.js";
import { FakeModel } from "../src/fakeModel.js";
import { ModelError } from "../src/model.js";
import { makeHandler } from "../src/handler.js";
import { loadConfig } from "../src/config.js";
import { rec } from "./helpers.js";

const config = { geminiModel: "g", dailyCalls: 50, allowOrigin: "https://markyangl.github.io" };
const ev = (method: string, path: string, o: { body?: unknown; query?: Record<string, string> } = {}) => ({
  rawPath: path, queryStringParameters: o.query, body: o.body === undefined ? undefined : JSON.stringify(o.body), isBase64Encoded: false,
  requestContext: { requestId: "r1", http: { method } },
});
let store: MemoryStore, logs: string[];
beforeEach(async () => {
  store = new MemoryStore();
  await store.putCameras([{ id: "c", name: "C", route: "I-1", direction: "West", postedMph: 65 }]);
  await store.putRecords([rec("2026-12-15T01:05:00.000Z"), rec("2026-12-15T01:25:00.000Z"), rec("2026-12-15T01:45:00.000Z")]);
  logs = [];
  for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a) => { logs.push(a.map(String).join(" ")); });
});
afterEach(() => vi.restoreAllMocks());
const h = (model: FakeModel) => makeHandler({ store, model: async () => model, config, now: () => new Date("2026-12-15T20:00:00Z") });

describe("handler", () => {
  test("POST /ask answers, with the page's origin allowed", async () => {
    const r = await h(new FakeModel([{ calls: [{ name: "speed_by_hour", args: { cam: "c", from: "2026-12-14", to: "2026-12-14" } }] }, { text: "60 mph" }]))(ev("POST", "/ask", { body: { question: "SECRET-PHRASE speed?", lang: "en" } }));
    expect(r.statusCode).toBe(200);
    expect(r.headers["access-control-allow-origin"]).toBe("https://markyangl.github.io");
    expect(JSON.parse(r.body)).toMatchObject({ answer: "60 mph", chart: { kind: "hours" } });
  });
  test("questions and answers never reach the logs; the tools and status do", async () => {
    await h(new FakeModel([{ calls: [{ name: "speed_by_hour", args: { cam: "c", from: "2026-12-14", to: "2026-12-14" } }] }, { text: "ANSWER-TEXT" }]))(ev("POST", "/ask", { body: { question: "SECRET-PHRASE speed?", lang: "en" } }));
    const all = logs.join("\n");
    expect(all).not.toContain("SECRET-PHRASE");
    expect(all).not.toContain("ANSWER-TEXT");
    const line = JSON.parse(logs.at(-1)!);
    expect(line).toMatchObject({ route: "POST /ask", status: 200, tools: ["speed_by_hour"] });
    expect(typeof line.ms).toBe("number");
  });
  test("status codes: bad input 400, quota 429, model failure 502, unknown route 404", async () => {
    expect((await h(new FakeModel([]))(ev("POST", "/ask", { body: { question: "" } }))).statusCode).toBe(400);
    expect((await h(new FakeModel([]))(ev("POST", "/ask", { body: "not json" }))).statusCode).toBe(400);
    const q = makeHandler({ store, model: async () => new FakeModel([]), config: { ...config, dailyCalls: 0 }, now: () => new Date() });
    const qr = await q(ev("POST", "/ask", { body: { question: "hi", lang: "zh" } }));
    expect([qr.statusCode, JSON.parse(qr.body).error]).toEqual([429, "quota"]);
    expect((await h(new FakeModel([new ModelError("boom")]))(ev("POST", "/ask", { body: { question: "hi" } }))).statusCode).toBe(502);
    expect((await h(new FakeModel([]))(ev("GET", "/nope"))).statusCode).toBe(404);
  });
  test("read-only data routes are open to any origin", async () => {
    const cams = await h(new FakeModel([]))(ev("GET", "/cameras"));
    expect(cams.statusCode).toBe(200);
    expect(cams.headers["access-control-allow-origin"]).toBe("*");
    expect(JSON.parse(cams.body).cameras[0].id).toBe("c");
    const hourly = await h(new FakeModel([]))(ev("GET", "/stats/hourly", { query: { cam: "c", from: "2026-12-14", to: "2026-12-14", weekdays: "true" } }));
    expect(JSON.parse(hourly.body).rows[17]).toMatchObject({ windows: 3 });
    expect((await h(new FakeModel([]))(ev("GET", "/stats/daily", { query: { cam: "c", from: "2026-12-14", to: "2026-12-14" } }))).statusCode).toBe(200);
    expect((await h(new FakeModel([]))(ev("GET", "/latest", { query: { cam: "c" } }))).statusCode).toBe(200);
    const bad = await h(new FakeModel([]))(ev("GET", "/stats/daily", { query: { cam: "c", from: "x", to: "y" } }));
    expect(bad.statusCode).toBe(400);
  });
  test("OPTIONS answers the CORS preflight", async () => {
    const r = await h(new FakeModel([]))(ev("OPTIONS", "/ask"));
    expect(r.statusCode).toBe(204);
    expect(r.headers["access-control-allow-methods"]).toContain("POST");
  });
});

describe("config", () => {
  test("reads the Worker's environment, with a default model", () => {
    expect(loadConfig({ DAILY_MODEL_CALLS: "120", ALLOW_ORIGIN: "https://x" })).toEqual({ geminiModel: "gemini-flash-lite-latest", dailyCalls: 120, allowOrigin: "https://x" });
    expect(() => loadConfig({})).toThrow(/DAILY_MODEL_CALLS/);
  });
});

describe("handler: limits and timeouts", () => {
  test("a per-minute limit is 429 rate; a question that runs out of time is 504", async () => {
    const { QuotaError } = await import("../src/model.js");
    const rate = await h(new FakeModel([new QuotaError("429", false)]))(ev("POST", "/ask", { body: { question: "hi" } }));
    expect([rate.statusCode, JSON.parse(rate.body).error]).toEqual([429, "rate"]);
    const slow = await h(new FakeModel([new ModelError("too slow", true)]))(ev("POST", "/ask", { body: { question: "hi" } }));
    expect([slow.statusCode, JSON.parse(slow.body).error]).toEqual([504, "timeout"]);
    expect(slow.headers["access-control-allow-origin"]).toBe("https://markyangl.github.io");
  });
});

describe("handler: protecting 5 read units", () => {
  test("public GET ranges are at most 31 days, and responses may be cached", async () => {
    const long = await h(new FakeModel([]))(ev("GET", "/stats/daily", { query: { cam: "c", from: "2026-11-01", to: "2026-12-14" } }));
    expect(long.statusCode).toBe(400);
    expect(JSON.parse(long.body).message).toMatch(/31/);
    const ok = await h(new FakeModel([]))(ev("GET", "/stats/daily", { query: { cam: "c", from: "2026-11-20", to: "2026-12-14" } }));
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["cache-control"]).toBe("public, max-age=300");
  });
  test("the camera list is read once per request, however many tools run", async () => {
    const spy = vi.spyOn(store, "cameras");
    const calls = Array.from({ length: 3 }, () => ({ name: "speed_by_hour", args: { cam: "c", from: "2026-12-14", to: "2026-12-14" } }));
    await h(new FakeModel([{ calls }, { calls: [{ name: "latest", args: { cam: "c" } }] }, { text: "x" }]))(ev("POST", "/ask", { body: { question: "q" } }));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("handler: input errors carry a code the page translates", () => {
  test("empty, too long, not JSON, too large", async () => {
    const code = async (body: unknown, raw = false) => {
      const e = { ...ev("POST", "/ask"), body: raw ? (body as string) : JSON.stringify(body) };
      const r = await h(new FakeModel([]))(e);
      return [r.statusCode, JSON.parse(r.body).code];
    };
    expect(await code({ question: "  " })).toEqual([400, "empty"]);
    expect(await code({ question: "x".repeat(301) })).toEqual([400, "too_long"]);
    expect(await code("{not json", true)).toEqual([400, "json"]);
    expect(await code(JSON.stringify({ question: "q", pad: "x".repeat(5000) }), true)).toEqual([413, "too_large"]);
  });
});
