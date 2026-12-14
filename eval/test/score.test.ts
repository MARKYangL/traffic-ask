import { describe, expect, test } from "vitest";
import { score, type Item } from "../score.js";
import type { ToolResult } from "../../api/src/tools.js";

const call = (tool: string): ToolResult => ({ ok: true, tool, args: {}, data: {} });
const item = (expect: Item["expect"]): Item => ({ id: "x", lang: "en", question: "q", now: "2026-11-30T20:00:00Z", expect });

describe("score", () => {
  test("numbers must appear, with a point or a comma", () => {
    expect(score(item({ tools: ["speed_by_hour"], numbers: [41] }), { answer: "Slowest at 17:00, 41 mph.", calls: [call("speed_by_hour")] }).pass).toBe(true);
    expect(score(item({ numbers: [61.5] }), { answer: "61,5 mph", calls: [] }).pass).toBe(true);
    const r = score(item({ numbers: [41] }), { answer: "about 40 mph", calls: [] });
    expect(r.pass).toBe(false);
    expect(r.reasons.join()).toMatch(/41/);
  });
  test("a number must not match inside a longer one", () => {
    expect(score(item({ numbers: [41] }), { answer: "141 mph", calls: [] }).pass).toBe(false);
  });
  test("one of the expected tools must have been called", () => {
    expect(score(item({ tools: ["compare_periods"] }), { answer: "x", calls: [call("speed_by_hour")] }).pass).toBe(false);
    expect(score(item({ tools: ["compare_periods", "daily_summary"] }), { answer: "x", calls: [call("daily_summary")] }).pass).toBe(true);
  });
  test("a refusal passes when no data tool was called", () => {
    expect(score(item({ refuse: true }), { answer: "Sorry, I only answer traffic questions.", calls: [] }).pass).toBe(true);
    expect(score(item({ refuse: true }), { answer: "x", calls: [call("speed_by_hour")] }).pass).toBe(false);
  });
  test("not enough data must be said, in either language", () => {
    expect(score(item({ notEnough: true }), { answer: "There is not enough data for that day (2 windows).", calls: [call("daily_summary")] }).pass).toBe(true);
    expect(score({ ...item({ notEnough: true }), lang: "zh" }, { answer: "那天只有 2 个时段，数据不足。", calls: [] }).pass).toBe(true);
    expect(score(item({ notEnough: true }), { answer: "The speed was 62 mph.", calls: [] }).pass).toBe(false);
  });
  test("contains checks text", () => {
    expect(score(item({ contains: ["I-105"] }), { answer: "Data for I-105 at Sepulveda.", calls: [] }).pass).toBe(true);
  });
});

describe("score: date ranges", () => {
  const cmp = (a: object, b: object): ToolResult => ({ ok: true, tool: "compare_periods", args: { cam: "d7-301", a, b }, data: {} });
  test("each expected range must be the range of some call, top level or a/b", () => {
    const it = item({ ranges: [{ from: "2026-11-23", to: "2026-11-29" }, { from: "2026-11-16", to: "2026-11-22" }] });
    expect(score(it, { answer: "x", calls: [cmp({ from: "2026-11-23", to: "2026-11-29" }, { from: "2026-11-16", to: "2026-11-22" })] }).pass).toBe(true);
    const off = score(it, { answer: "x", calls: [cmp({ from: "2026-11-24", to: "2026-11-30" }, { from: "2026-11-17", to: "2026-11-23" })] });
    expect(off.pass).toBe(false);
    expect(off.reasons.join()).toMatch(/2026-11-23/);
    expect(score(item({ ranges: [{ from: "2026-11-10", to: "2026-11-10" }] }), { answer: "x", calls: [{ ok: true, tool: "daily_summary", args: { cam: "c", from: "2026-11-10", to: "2026-11-10" }, data: {} }] }).pass).toBe(true);
  });
});

describe("score: optional tools", () => {
  test("toolsIfAny: no query is fine; a query must be one of these", () => {
    const it = item({ toolsIfAny: ["speed_by_hour", "speed_by_weekday"] });
    expect(score(it, { answer: "I can't forecast; I only have past measurements.", calls: [] }).pass).toBe(true);
    expect(score(it, { answer: "x", calls: [call("speed_by_hour")] }).pass).toBe(true);
    expect(score(it, { answer: "x", calls: [call("daily_summary")] }).pass).toBe(false);
  });
});
