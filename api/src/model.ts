// The model behind one small interface, so the provider can change (Gemini now; e.g. Cloudflare
// Workers AI if Gemini's free tier goes) without touching the ask loop.
import type { ToolResult, TOOL_DECLARATIONS } from "./tools.js";

export type Call = { name: string; args: Record<string, unknown> };
export type Msg =
  | { role: "user"; text: string }
  | { role: "model"; calls: Call[]; raw?: unknown } // raw: the provider's own message, replayed as is
  | { role: "model"; text: string }
  | { role: "tool"; results: ToolResult[] };
export type Turn = { calls: Call[]; raw?: unknown } | { text: string };
/** allowTools false: the tools stay declared (the history refers to them) but no call may be made.
 *  timeoutMs: how long this call may take (the question's time left, at most CALL_TIMEOUT_MS). */
export type TurnRequest = { system: string; messages: Msg[]; tools: typeof TOOL_DECLARATIONS; allowTools?: boolean; timeoutMs?: number };
export const CALL_TIMEOUT_MS = 20_000;

export interface Model {
  turn(req: TurnRequest): Promise<Turn>;
}

/** The provider's free limit was hit (HTTP 429): the daily quota, or a per-minute rate when not daily. */
export class QuotaError extends Error {
  constructor(message: string, readonly daily = true) { super(message); }
}
/** Anything else the model call did wrong; timeout: it ran out of time. */
export class ModelError extends Error {
  constructor(message: string, readonly timeout = false) { super(message); }
}
