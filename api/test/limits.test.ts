import { describe, expect, test } from "vitest";
import { admit, MAX_IN_FLIGHT, MemoryCounter, STALE_MS } from "../src/limits.js";

const D = "2026-12-13";

describe("limits (memory)", () => {
  test("constants", () => { expect(MAX_IN_FLIGHT).toBe(3); expect(STALE_MS).toBe(60_000); });
  test("takeCall allows cap calls a day and refuses the next; a new day starts over", async () => {
    const c = new MemoryCounter();
    for (let i = 0; i < 3; i++) expect(await c.takeCall(D, 3)).toBe(true);
    expect(await c.takeCall(D, 3)).toBe(false);
    expect(await c.takeCall("2026-12-14", 3)).toBe(true);
  });
  test("a fourth question in flight is refused; leaving frees a slot", async () => {
    const c = new MemoryCounter();
    for (const id of ["a", "b", "c"]) expect(await c.enter(D, id, 1000, 3, STALE_MS)).toBe(true);
    expect(await c.enter(D, "d", 1000, 3, STALE_MS)).toBe(false);
    await c.leave(D, "a");
    expect(await c.enter(D, "d", 1000, 3, STALE_MS)).toBe(true);
  });
  test("a slot older than 60 s (a crashed invocation) no longer counts", async () => {
    const c = new MemoryCounter();
    for (const id of ["a", "b", "c"]) await c.enter(D, id, 0, 3, STALE_MS);
    expect(await c.enter(D, "d", 60_001, 3, STALE_MS)).toBe(true);
  });
  test("admit drops stale entries and adds the new one", () => {
    expect(admit({ a: 0, b: 50_000 }, "c", 70_000, 3, STALE_MS)).toEqual({ b: 50_000, c: 70_000 });
    expect(admit({ a: 1, b: 2, c: 3 }, "d", 10, 3, STALE_MS)).toBeNull();
  });
});
