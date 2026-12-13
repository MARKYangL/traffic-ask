import type { ToolResult } from "./api";
import type { Strings } from "./i18n";

function summary(c: ToolResult, t: Strings): string {
  if (!c.ok) return t.summary.error(c.error);
  const rows = c.data.rows as { windows?: number }[] | undefined;
  const windows = rows ? rows.reduce((a, r) => a + (r.windows ?? 0), 0) : 0;
  switch (c.tool) {
    case "speed_by_hour": return t.summary.hours(windows);
    case "speed_by_weekday": return t.summary.weekdays(windows);
    case "daily_summary": return t.summary.days(rows?.length ?? 0);
    case "compare_periods": return t.summary.compare();
    case "list_cameras": return t.summary.cameras((c.data.cameras as unknown[]).length);
    default: return t.summary.latest();
  }
}

/** The data queries behind an answer: tool, arguments and what came back. */
export default function Calls({ calls, t }: { calls: ToolResult[]; t: Strings }) {
  return (
    <details className="calls" open>
      <summary>{t.callsTitle}</summary>
      {calls.length ? (
        <ol>
          {calls.map((c, i) => (
            <li key={i} className={c.ok ? "" : "bad"}>
              <code>{c.tool}({Object.entries(c.args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")})</code>
              <span className="muted"> → {summary(c, t)}</span>
            </li>
          ))}
        </ol>
      ) : <p className="muted small">{t.callsNone}</p>}
    </details>
  );
}
