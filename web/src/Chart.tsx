import type { Chart as ChartData } from "./api";
import type { Strings } from "./i18n";

const W = 640, H = 220, PAD = { l: 34, r: 8, t: 10, b: 26 };

/** Bars drawn from the tool's numbers. The lowest bar is highlighted; bars from fewer than 3 windows are pale. */
export default function Chart({ chart, t }: { chart: ChartData; t: Strings }) {
  const vals = chart.points.map((p) => p.value).filter((v): v is number => v !== null);
  if (!vals.length) return null;
  const top = Math.ceil(Math.max(...vals) / 10) * 10 || 10, min = Math.min(...vals);
  const n = chart.points.length, slot = (W - PAD.l - PAD.r) / n, bw = Math.max(4, slot * 0.7);
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);
  const ticks = [0, top / 2, top];
  const every = n > 12 ? 3 : 1;
  // weekday labels come from the API in English (Mon ... Sun); show them in the page's language
  const EN_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const label = (l: string) => (chart.kind === "weekdays" && EN_DAYS.includes(l) ? t.weekdays[EN_DAYS.indexOf(l)]! : chart.kind === "days" ? l.slice(5) : l);
  return (
    <figure className="chart">
      <figcaption className="small muted">{t.chartTitle} · {t.thin}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chart.points.map((p) => `${p.label}: ${p.value ?? "–"}`).join(", ")}>
        {ticks.map((v) => (
          <g key={v}>
            <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
            <text className="tick" x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{v}</text>
          </g>
        ))}
        {chart.points.map((p, i) => {
          const x = PAD.l + i * slot + (slot - bw) / 2;
          return (
            <g key={p.label}>
              {p.value !== null && (
                <rect className={`bar${p.value === min && vals.length > 1 ? " low" : ""}${p.windows < 3 ? " thin" : ""}`} x={x} width={bw} y={y(p.value)} height={y(0) - y(p.value)} rx={2}>
                  <title>{`${label(p.label)}: ${p.value} mph (${p.windows})`}</title>
                </rect>
              )}
              {i % every === 0 && <text className="tick" x={x + bw / 2} y={H - 8} textAnchor="middle">{label(p.label)}</text>}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
