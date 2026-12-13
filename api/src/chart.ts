// The chart under an answer is drawn from a tool's numbers, never from the model's text.
import type { ToolResult } from "./tools.js";

export type Chart = { kind: "hours" | "weekdays" | "days" | "compare"; points: { label: string; value: number | null; windows: number }[] };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type Row = Record<string, any>;

function chartOf(r: ToolResult): Chart | null {
  if (!r.ok) return null;
  const d = r.data as Row;
  switch (r.tool) {
    case "speed_by_hour":
      return { kind: "hours", points: (d.rows as Row[]).map((x) => ({ label: String(x.hour).padStart(2, "0"), value: x.medianMph, windows: x.windows })) };
    case "speed_by_weekday":
      return { kind: "weekdays", points: (d.rows as Row[]).map((x) => ({ label: WEEKDAYS[x.weekday]!, value: x.medianMph, windows: x.windows })) };
    case "daily_summary":
      return (d.rows as Row[]).length ? { kind: "days", points: (d.rows as Row[]).map((x) => ({ label: x.day, value: x.medianMph, windows: x.measured })) } : null;
    case "compare_periods":
      return { kind: "compare", points: [d.a, d.b].map((p: Row) => ({ label: `${p.from} – ${p.to}`, value: p.medianMph, windows: p.windows })) };
    default:
      return null;
  }
}

/** The chart of the last call that has one. */
export function chartFor(calls: ToolResult[]): Chart | null {
  for (let i = calls.length - 1; i >= 0; i--) {
    const c = chartOf(calls[i]!);
    if (c) return c;
  }
  return null;
}
