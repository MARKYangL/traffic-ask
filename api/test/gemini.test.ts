import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "@google/genai";
import { GeminiModel } from "../src/gemini.js";
import { ModelError, QuotaError } from "../src/model.js";
import { FakeModel } from "../src/fakeModel.js";
import { TOOL_DECLARATIONS } from "../src/tools.js";

const fakeClient = (impl: (req: any) => Promise<any>) => ({ models: { generateContent: vi.fn(impl) } });
afterEach(() => vi.useRealTimers());

describe("GeminiModel", () => {
  test("maps the conversation to Gemini contents, with tools and the system prompt", async () => {
    const raw = { role: "model", parts: [{ functionCall: { name: "list_cameras", args: {} }, thoughtSignature: "sig" }] };
    const client = fakeClient(async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Hi" }] } }], text: "Hi", functionCalls: undefined }));
    const m = new GeminiModel("k", "gemini-x", client);
    const turn = await m.turn({
      system: "SYS",
      tools: TOOL_DECLARATIONS,
      messages: [
        { role: "user", text: "q" },
        { role: "model", calls: [{ name: "list_cameras", args: {} }], raw },
        { role: "tool", results: [{ ok: true, tool: "list_cameras", args: {}, data: { cameras: [] } }, { ok: false, tool: "latest", args: {}, error: "unknown camera" }] },
      ],
    });
    expect(turn).toEqual({ text: "Hi" });
    const req = client.models.generateContent.mock.calls[0]![0];
    expect(req.model).toBe("gemini-x");
    expect(req.config.systemInstruction).toBe("SYS");
    expect(req.config.tools[0].functionDeclarations.map((d: any) => d.name)).toContain("speed_by_hour");
    expect(req.config.tools[0].functionDeclarations[1].parametersJsonSchema.required).toEqual(["cam", "from", "to"]);
    expect(req.contents).toEqual([
      { role: "user", parts: [{ text: "q" }] },
      raw, // replayed as received, so signatures survive
      { role: "user", parts: [{ functionResponse: { name: "list_cameras", response: { result: { cameras: [] } } } }, { functionResponse: { name: "latest", response: { error: "unknown camera" } } }] },
    ]);
  });
  test("function calls come back as calls, with the raw content kept", async () => {
    const content = { role: "model", parts: [{ functionCall: { name: "latest", args: { cam: "c" } } }] };
    const m = new GeminiModel("k", "g", fakeClient(async () => ({ candidates: [{ content }], functionCalls: [{ name: "latest", args: { cam: "c" } }] })));
    expect(await m.turn({ system: "s", tools: TOOL_DECLARATIONS, messages: [{ role: "user", text: "q" }] })).toEqual({ calls: [{ name: "latest", args: { cam: "c" } }], raw: content });
  });
  test("no tools offered: the request has none", async () => {
    const client = fakeClient(async () => ({ candidates: [{ content: { parts: [{ text: "a" }] } }], text: "a" }));
    await new GeminiModel("k", "g", client).turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] });
    expect(client.models.generateContent.mock.calls[0]![0].config.tools).toBeUndefined();
  });
  test("429 and RESOURCE_EXHAUSTED are quota errors; others are model errors", async () => {
    const q = new GeminiModel("k", "g", fakeClient(async () => { throw new ApiError({ status: 429, message: "quota" }); }));
    await expect(q.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] })).rejects.toBeInstanceOf(QuotaError);
    const r = new GeminiModel("k", "g", fakeClient(async () => { throw new Error("got status: RESOURCE_EXHAUSTED"); }));
    await expect(r.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] })).rejects.toBeInstanceOf(QuotaError);
    const e = new GeminiModel("k", "g", fakeClient(async () => { throw new ApiError({ status: 500, message: "boom" }); }));
    await expect(e.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] })).rejects.toBeInstanceOf(ModelError);
  });
  test("a call that hangs fails after 20 s", async () => {
    vi.useFakeTimers();
    const m = new GeminiModel("k", "g", fakeClient((req) => new Promise((_res, rej) => req.config.abortSignal.addEventListener("abort", () => rej(new Error("aborted"))))));
    const p = m.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] });
    const check = expect(p).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(20_000);
    await check;
  });
  test("an empty reply is a model error", async () => {
    const m = new GeminiModel("k", "g", fakeClient(async () => ({ candidates: [] })));
    await expect(m.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] })).rejects.toBeInstanceOf(ModelError);
  });
});

describe("FakeModel", () => {
  test("returns scripted turns in order and records requests", async () => {
    const f = new FakeModel([{ calls: [{ name: "list_cameras", args: {} }] }, { text: "done" }]);
    const req = { system: "s", tools: [], messages: [{ role: "user" as const, text: "q" }] };
    expect(await f.turn(req)).toEqual({ calls: [{ name: "list_cameras", args: {} }] });
    expect(await f.turn(req)).toEqual({ text: "done" });
    expect(f.requests).toHaveLength(2);
    await expect(f.turn(req)).rejects.toThrow(/script/);
  });
});

describe("GeminiModel limits and rounds", () => {
  const perMinute = new ApiError({ status: 429, message: '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"23s"}]}}' });
  const perDay = new ApiError({ status: 429, message: '{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}' });
  test("a per-minute 429 is not the daily quota; a per-day one is", async () => {
    const m1 = new GeminiModel("k", "g", fakeClient(async () => { throw perMinute; }));
    await expect(m1.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] })).rejects.toMatchObject({ daily: false });
    const m2 = new GeminiModel("k", "g", fakeClient(async () => { throw perDay; }));
    await expect(m2.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] })).rejects.toMatchObject({ daily: true });
  });
  test("with tools not allowed, they stay declared and function calling is switched off", async () => {
    const client = fakeClient(async () => ({ candidates: [{ content: { parts: [{ text: "a" }] } }], text: "a" }));
    await new GeminiModel("k", "g", client).turn({ system: "s", tools: TOOL_DECLARATIONS, allowTools: false, messages: [{ role: "user", text: "q" }] });
    const cfg = client.models.generateContent.mock.calls[0]![0].config;
    expect(cfg.tools[0].functionDeclarations).toHaveLength(6);
    expect(cfg.toolConfig).toEqual({ functionCallingConfig: { mode: "NONE" } });
  });
  test("the per-call timeout can be shortened by the caller", async () => {
    vi.useFakeTimers();
    const m = new GeminiModel("k", "g", fakeClient((req) => new Promise((_res, rej) => req.config.abortSignal.addEventListener("abort", () => rej(new Error("aborted"))))));
    const p = m.turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }], timeoutMs: 3000 });
    const check = expect(p).rejects.toMatchObject({ timeout: true });
    await vi.advanceTimersByTimeAsync(3000);
    await check;
  });
});

describe("GeminiModel API version", () => {
  test("calls v1beta, where the -latest aliases and function calling live", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    try {
      await new GeminiModel("k", "gemini-flash-lite-latest").turn({ system: "s", tools: [], messages: [{ role: "user", text: "q" }] });
    } finally { vi.unstubAllGlobals(); }
    expect(seen[0]).toContain("/v1beta/models/gemini-flash-lite-latest:generateContent");
  });
});
