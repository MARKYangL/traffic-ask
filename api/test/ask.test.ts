import { beforeEach, describe, expect, test } from "vitest";
import { MemoryStore } from "../src/memoryStore.js";
import { FakeModel } from "../src/fakeModel.js";
import { ModelError, QuotaError } from "../src/model.js";
import { ask, InputError, LimitError } from "../src/ask.js";
import { systemPrompt } from "../src/prompt.js";
import { rec } from "./helpers.js";

let store: MemoryStore;
const now = new Date("2026-12-15T20:00:00Z");
beforeEach(async () => {
  store = new MemoryStore();
  await store.putCameras([{ id: "c", name: "I-1 at Main", route: "I-1", direction: "West", postedMph: 65 }]);
  await store.putRecords([rec("2026-12-15T01:05:00.000Z", { speedMph: { p10: 30, p50: 40, p90: 50, mean: 40 } }), rec("2026-12-15T01:25:00.000Z"), rec("2026-12-15T01:45:00.000Z")]);
});
const hourCall = { name: "speed_by_hour", args: { cam: "c", from: "2026-12-14", to: "2026-12-14" } };
const deps = (model: FakeModel, o: Partial<Parameters<typeof ask>[1]> = {}) => ({ model, store, now, cap: 100, id: "q1", ...o });

describe("ask", () => {
  test("a tool call then an answer: the answer, the call and a chart drawn from the tool's numbers", async () => {
    const m = new FakeModel([{ calls: [hourCall] }, { text: "Slowest at 17:00 (60 mph, 3 windows)." }]);
    const r = await ask({ question: "When is it slowest?", lang: "en" }, deps(m));
    expect(r.answer).toBe("Slowest at 17:00 (60 mph, 3 windows).");
    expect(r.calls).toHaveLength(1);
    expect(r.chart!.kind).toBe("hours");
    expect(r.chart!.points[17]).toEqual({ label: "17", value: 60, windows: 3 });
    // the tool result went back to the model
    expect(m.requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", results: [{ ok: true, tool: "speed_by_hour" }] });
  });
  test("after 4 tool rounds the model is asked for an answer with no tools", async () => {
    const m = new FakeModel([{ calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }, { text: "final" }]);
    const r = await ask({ question: "q", lang: "en" }, deps(m));
    expect(r.answer).toBe("final");
    expect(m.requests).toHaveLength(5);
    expect(m.requests.slice(0, 4).every((q) => q.allowTools === true)).toBe(true);
    expect(m.requests[4]!.allowTools).toBe(false);
  });
  test("empty and over-300-character questions are input errors", async () => {
    await expect(ask({ question: "  ", lang: "en" }, deps(new FakeModel([])))).rejects.toBeInstanceOf(InputError);
    await expect(ask({ question: "x".repeat(301), lang: "en" }, deps(new FakeModel([])))).rejects.toBeInstanceOf(InputError);
  });
  test("with the daily cap used up, no model call is made", async () => {
    const m = new FakeModel([{ text: "x" }]);
    await expect(ask({ question: "q", lang: "en" }, deps(m, { cap: 0 }))).rejects.toMatchObject({ kind: "quota" });
    expect(m.requests).toHaveLength(0);
  });
  test("the cap counts model calls, not questions", async () => {
    const m = new FakeModel([{ calls: [hourCall] }, { text: "x" }]);
    await expect(ask({ question: "q", lang: "en" }, deps(m, { cap: 1 }))).rejects.toMatchObject({ kind: "quota" });
  });
  test("the provider's quota error becomes a quota limit, and the slot is released", async () => {
    const m = new FakeModel([new QuotaError("429")]);
    await expect(ask({ question: "q", lang: "en" }, deps(m))).rejects.toBeInstanceOf(LimitError);
    // three more questions can still enter: the failed one left
    for (const id of ["a", "b", "c"]) expect(await store.counter.enter("2026-12-15", id, now.getTime(), 3, 60_000)).toBe(true);
  });
  test("a fourth question at once is busy", async () => {
    for (const id of ["a", "b", "c"]) await store.counter.enter("2026-12-15", id, now.getTime(), 3, 60_000);
    await expect(ask({ question: "q", lang: "en" }, deps(new FakeModel([{ text: "x" }])))).rejects.toMatchObject({ kind: "busy" });
  });
  test("the slot is released after a successful answer too", async () => {
    await ask({ question: "q", lang: "en" }, deps(new FakeModel([{ text: "x" }])));
    for (const id of ["a", "b", "c"]) expect(await store.counter.enter("2026-12-15", id, now.getTime(), 3, 60_000)).toBe(true);
  });
  test("a bad tool argument goes back to the model as an error result", async () => {
    const m = new FakeModel([{ calls: [{ name: "speed_by_hour", args: { cam: "zz", from: "2026-12-14", to: "2026-12-14" } }] }, { text: "No such camera." }]);
    const r = await ask({ question: "q", lang: "en" }, deps(m));
    expect(r.calls[0]).toMatchObject({ ok: false });
    expect(r.chart).toBeNull();
  });
});

describe("system prompt", () => {
  test("names the current Pacific date and weekday, the cameras and the rules", () => {
    const s = systemPrompt(new Date("2026-12-14T07:30:00Z"), "zh", [{ id: "c", name: "I-1 at Main", route: "I-1", direction: "West", postedMph: 65, first: null, last: null }]);
    expect(s).toContain("Sunday, 2026-12-13, 23:30");
    expect(s).toContain("c: I-1 at Main");
    expect(s).toMatch(/only from tool results/i);
    expect(s).toMatch(/fewer than 3/i);
    expect(s).toMatch(/Chinese/);
  });
});

describe("ask: rounds, rate limits and the overall deadline", () => {
  test("the final round keeps the tool declarations but does not allow calls", async () => {
    const m = new FakeModel([{ calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }, { text: "final" }]);
    await ask({ question: "q", lang: "en" }, deps(m));
    expect(m.requests.slice(0, 4).every((q) => q.allowTools !== false)).toBe(true);
    expect(m.requests[4]!.allowTools).toBe(false);
    expect(m.requests[4]!.tools).toHaveLength(6);
  });
  test("calls on the final round are a model error, not an internal one", async () => {
    const m = new FakeModel([{ calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }, { calls: [hourCall] }]);
    await expect(ask({ question: "q", lang: "en" }, deps(m))).rejects.toBeInstanceOf(ModelError);
  });
  test("at most 6 calls of one turn run; the rest get an error result", async () => {
    const m = new FakeModel([{ calls: Array.from({ length: 8 }, () => hourCall) }, { text: "x" }]);
    const r = await ask({ question: "q", lang: "en" }, deps(m));
    expect(r.calls.filter((c) => c.ok)).toHaveLength(6);
    expect(r.calls.filter((c) => !c.ok)).toHaveLength(2);
  });
  test("a per-minute limit is a rate limit, not today's quota", async () => {
    const m = new FakeModel([new QuotaError("429", false)]);
    await expect(ask({ question: "q", lang: "en" }, deps(m))).rejects.toMatchObject({ kind: "rate" });
    const d = new FakeModel([new QuotaError("429", true)]);
    await expect(ask({ question: "q", lang: "en" }, deps(d))).rejects.toMatchObject({ kind: "quota" });
  });
  test("each call gets the time left, and a question that runs out of time is a timeout", async () => {
    const m = new FakeModel([{ calls: [hourCall] }, { calls: [hourCall] }, { text: "x" }], 60);
    await expect(ask({ question: "q", lang: "en" }, deps(m, { deadlineMs: 100 }))).rejects.toMatchObject({ timeout: true });
    expect(m.requests[0]!.timeoutMs).toBeLessThanOrEqual(100);
    expect(m.requests[1]!.timeoutMs).toBeLessThan(m.requests[0]!.timeoutMs!);
    // the slot was released
    for (const id of ["a", "b", "c"]) expect(await store.counter.enter("2026-12-15", id, now.getTime(), 3, 60_000)).toBe(true);
  });
});

describe("system prompt: dates are worked out for the model", () => {
  // Sunday 23:30 in Los Angeles is already Monday in UTC
  const s = systemPrompt(new Date("2026-12-14T07:30:00Z"), "en", [{ id: "c", name: "I-1", route: "I-1", direction: "West", postedMph: 65, first: "2026-11-02T08:17:00.000Z", last: "2026-12-09T01:17:00.000Z" }]);
  test.each([
    "today: 2026-12-13 (Sunday)",
    "yesterday: 2026-12-12",
    "this week: 2026-12-07 to 2026-12-13",
    "last week: 2026-11-30 to 2026-12-06",
    "the week before last: 2026-11-23 to 2026-11-29",
    "this month: 2026-12-01 to 2026-12-13",
    "last month: 2026-11-01 to 2026-11-30",
  ])("%s", (line) => expect(s).toContain(line));
  test("camera data times are Pacific, not UTC", () => {
    expect(s).toContain("2026-11-02 00:17 PST");
    expect(s).toContain("2026-12-08 17:17 PST");
    expect(s).not.toMatch(/T\d\d:\d\d:\d\d/);
  });
});
