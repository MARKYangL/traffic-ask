// The back end's /ask contract (api/src/handler.ts).
export type ToolResult = { ok: true; tool: string; args: Record<string, unknown>; data: Record<string, any> } | { ok: false; tool: string; args: Record<string, unknown>; error: string };
export type Chart = { kind: "hours" | "weekdays" | "days" | "compare"; points: { label: string; value: number | null; windows: number }[] };
export type AskResult = { answer: string; calls: ToolResult[]; chart: Chart | null };
export type AskFailure = "quota" | "rate" | "busy" | "timeout" | "input" | "error";

const API = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export type InputCode = "empty" | "too_long" | "json" | "too_large";
export async function askApi(question: string, lang: "en" | "zh"): Promise<{ ok: true; result: AskResult } | { ok: false; why: AskFailure; code?: InputCode }> {
  try {
    const r = await fetch(`${API}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, lang }) });
    const body = await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, result: body as AskResult };
    if (r.status === 429) return { ok: false, why: body.error === "busy" ? "busy" : body.error === "rate" ? "rate" : "quota" };
    if (r.status === 504) return { ok: false, why: "timeout" };
    if (r.status === 400 || r.status === 413) return { ok: false, why: "input", code: body.code };
    return { ok: false, why: "error" };
  } catch {
    return { ok: false, why: "error" };
  }
}
