// One question: the model may call tools for up to MAX_TOOL_ROUNDS rounds, then must answer. Each
// model call counts against the daily cap; the question holds an in-flight slot until it is done.
import type { Store } from "./store.js";
import type { Model, Msg } from "./model.js";
import { QuotaError } from "./model.js";
import { runTool, TOOL_DECLARATIONS, type ToolResult } from "./tools.js";
import { chartFor, type Chart } from "./chart.js";
import { systemPrompt } from "./prompt.js";
import { localParts } from "./time.js";
import { MAX_IN_FLIGHT, STALE_MS } from "./limits.js";

export const MAX_QUESTION = 300;
export const MAX_TOOL_ROUNDS = 4;

export type AskResult = { answer: string; calls: ToolResult[]; chart: Chart | null };
export class InputError extends Error {}
export class LimitError extends Error {
  constructor(readonly kind: "busy" | "quota") { super(kind); }
}

export async function ask(input: { question: string; lang: "en" | "zh" }, deps: { model: Model; store: Store; now: Date; cap: number; id: string }): Promise<AskResult> {
  const question = typeof input.question === "string" ? input.question.trim() : "";
  if (!question) throw new InputError("empty question");
  if (question.length > MAX_QUESTION) throw new InputError(`questions are at most ${MAX_QUESTION} characters`);
  const lang = input.lang === "zh" ? "zh" : "en";
  const { model, store, now, cap, id } = deps;
  const day = localParts(now.getTime()).day;
  if (!(await store.counter.enter(day, id, now.getTime(), MAX_IN_FLIGHT, STALE_MS))) throw new LimitError("busy");
  try {
    const system = systemPrompt(now, lang, await store.cameras());
    const messages: Msg[] = [{ role: "user", text: question }];
    const calls: ToolResult[] = [];
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      if (!(await store.counter.takeCall(day, cap))) throw new LimitError("quota");
      let turn;
      try {
        turn = await model.turn({ system, messages, tools: round < MAX_TOOL_ROUNDS ? TOOL_DECLARATIONS : [] });
      } catch (e) {
        if (e instanceof QuotaError) throw new LimitError("quota");
        throw e;
      }
      if ("text" in turn) return { answer: turn.text, calls, chart: chartFor(calls) };
      messages.push({ role: "model", calls: turn.calls, raw: turn.raw });
      const results: ToolResult[] = [];
      for (const c of turn.calls) results.push(await runTool(c.name, c.args, store));
      calls.push(...results);
      messages.push({ role: "tool", results });
    }
    throw new Error("the model kept calling tools after they were withdrawn");
  } finally {
    await store.counter.leave(day, id);
  }
}
