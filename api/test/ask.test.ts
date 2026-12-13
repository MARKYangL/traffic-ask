import { beforeEach, describe, expect, test } from "vitest";
import { MemoryStore } from "../src/memoryStore.js";
import { FakeModel } from "../src/fakeModel.js";
import { QuotaError } from "../src/model.js";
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
    expect(m.requests.slice(0, 4).every((q) => q.tools.length === 6)).toBe(true);
    expect(m.requests[4]!.tools).toEqual([]);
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
