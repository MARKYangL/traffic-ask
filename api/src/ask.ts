// One question: the model may call tools for up to MAX_TOOL_ROUNDS rounds, then must answer. Each
// model call counts against the daily cap; the question holds an in-flight slot until it is done.
import type { Store } from "./store.js";
import type { Model, Msg } from "./model.js";
import { CALL_TIMEOUT_MS, ModelError, QuotaError } from "./model.js";
import { runTool, TOOL_DECLARATIONS, type ToolResult } from "./tools.js";
import { chartFor, type Chart } from "./chart.js";
import { systemPrompt } from "./prompt.js";
import { localParts } from "./time.js";
import { MAX_IN_FLIGHT, STALE_MS } from "./limits.js";

export const MAX_QUESTION = 300;
export const MAX_TOOL_ROUNDS = 4;
/** Calls of one turn beyond this get an error result instead of running. */
export const MAX_CALLS_PER_TURN = 6;
/** Data queries per question: keeps a Worker invocation inside the free plan (10 ms of CPU, 50 D1 queries). */
export const MAX_CALLS_PER_QUESTION = 8;
/** The whole question must finish in this time (an in-flight slot goes stale after 60 s). */
export const DEADLINE_MS = 25_000;

export type AskResult = { answer: string; calls: ToolResult[]; chart: Chart | null };
/** code: what the page shows, translated (empty, too_long, json, too_large). */
export class InputError extends Error {
  constructor(readonly code: "empty" | "too_long" | "json" | "too_large", message: string) { super(message); }
}
export class LimitError extends Error {
  constructor(readonly kind: "busy" | "quota" | "rate") { super(kind); }
}

export async function ask(input: { question: string; lang: "en" | "zh" }, deps: { model: Model; store: Store; now: Date; cap: number; id: string; deadlineMs?: number }): Promise<AskResult> {
  const question = typeof input.question === "string" ? input.question.trim() : "";
  if (!question) throw new InputError("empty", "empty question");
  if (question.length > MAX_QUESTION) throw new InputError("too_long", `questions are at most ${MAX_QUESTION} characters`);
  const lang = input.lang === "zh" ? "zh" : "en";
  const { model, store, now, cap, id } = deps;
  const end = Date.now() + (deps.deadlineMs ?? DEADLINE_MS);
  const day = localParts(now.getTime()).day;
  if (!(await store.counter.enter(day, id, now.getTime(), MAX_IN_FLIGHT, STALE_MS))) throw new LimitError("busy");
  try {
    const system = systemPrompt(now, lang, await store.cameras());
    const messages: Msg[] = [{ role: "user", text: question }];
    const calls: ToolResult[] = [];
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const left = end - Date.now();
      if (left <= 0) throw new ModelError("the question took too long", true);
      if (!(await store.counter.takeCall(day, cap))) throw new LimitError("quota");
      const last = round === MAX_TOOL_ROUNDS;
      let turn;
      try {
        turn = await model.turn({ system, messages, tools: TOOL_DECLARATIONS, allowTools: !last, timeoutMs: Math.min(CALL_TIMEOUT_MS, left) });
      } catch (e) {
        if (e instanceof QuotaError) throw new LimitError(e.daily ? "quota" : "rate");
        throw e;
      }
      if ("text" in turn) return { answer: turn.text, calls, chart: chartFor(calls) };
      if (last) throw new ModelError("the model asked for data after the last round");
      messages.push({ role: "model", calls: turn.calls, raw: turn.raw });
      const results: ToolResult[] = [];
      for (const [i, c] of turn.calls.entries()) {
        const ran = calls.filter((x) => x.ok).length + results.filter((x) => x.ok).length;
        if (i >= MAX_CALLS_PER_TURN) results.push({ ok: false, tool: c.name, args: c.args, error: `at most ${MAX_CALLS_PER_TURN} queries at once` });
        else if (ran >= MAX_CALLS_PER_QUESTION) results.push({ ok: false, tool: c.name, args: c.args, error: `at most ${MAX_CALLS_PER_QUESTION} queries per question: answer from the results you have` });
        else results.push(await runTool(c.name, c.args, store));
      }
      calls.push(...results);
      messages.push({ role: "tool", results });
    }
    throw new ModelError("no answer"); // not reached: the last round either answers or throws
  } finally {
    await store.counter.leave(day, id);
  }
}
