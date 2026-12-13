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
export type TurnRequest = { system: string; messages: Msg[]; tools: typeof TOOL_DECLARATIONS };

export interface Model {
  turn(req: TurnRequest): Promise<Turn>;
}

/** The provider's free quota is used up (HTTP 429). */
export class QuotaError extends Error {}
/** Anything else the model call did wrong, including a timeout. */
export class ModelError extends Error {}
