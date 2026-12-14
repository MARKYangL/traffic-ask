// Scores one answer against what the question expects. Deliberately simple and strict: the numbers
// must appear in the answer, and the right kind of query must have been made.
import type { ToolResult } from "../api/src/tools.js";

export type Item = {
  id: string;
  lang: "en" | "zh";
  question: string;
  now: string;
  expect: { tools?: string[]; numbers?: number[]; contains?: string[]; refuse?: boolean; notEnough?: boolean; ranges?: { from: string; to: string }[];
    /** Either no query (a fair refusal) or only these: for questions that may be declined, such as forecasts. */
    toolsIfAny?: string[] };
};
export type Answer = { answer: string; calls: ToolResult[] };

const NOT_ENOUGH = /not enough|insufficient|too few|only \d+ (measured )?windows?|不足|不够|只有\s*\d+\s*个/i;

function hasNumber(text: string, n: number): boolean {
  const s = String(n), forms = [s, s.replace(".", ","), Number.isInteger(n) ? `${n}.0` : null].filter(Boolean) as string[];
  return forms.some((f) => new RegExp(`(^|[^0-9.,])${f.replace(/[.]/g, "\\.")}(?![0-9])`).test(text));
}

export function score(item: Item, a: Answer): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const e = item.expect, tools = a.calls.map((c) => c.tool);
  if (e.refuse) {
    if (tools.some((t) => t !== "list_cameras")) reasons.push(`expected a refusal, but it called ${tools.join(", ")}`);
  }
  if (e.tools && !e.tools.some((t) => tools.includes(t))) reasons.push(`expected a call to ${e.tools.join(" or ")}, got ${tools.join(", ") || "none"}`);
  if (e.toolsIfAny && tools.some((t) => !e.toolsIfAny!.includes(t))) reasons.push(`expected no query or only ${e.toolsIfAny.join(", ")}, got ${tools.join(", ")}`);
  for (const n of e.numbers ?? []) if (!hasNumber(a.answer, n)) reasons.push(`answer lacks ${n}`);
  for (const s of e.contains ?? []) if (!a.answer.includes(s)) reasons.push(`answer lacks "${s}"`);
  if (e.notEnough && !NOT_ENOUGH.test(a.answer)) reasons.push("answer does not say there is not enough data");
  // the dates the model asked for: a call's own range, or either period of a comparison
  const asked = a.calls.flatMap((c) => {
    const args = c.args as Record<string, any>;
    return [args, args.a, args.b].filter((x) => x && typeof x.from === "string").map((x) => `${x.from}..${x.to}`);
  });
  for (const r of e.ranges ?? []) if (!asked.includes(`${r.from}..${r.to}`)) reasons.push(`no query for ${r.from} to ${r.to} (asked: ${asked.join(", ") || "none"})`);
  return { pass: reasons.length === 0, reasons };
}
