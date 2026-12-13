// Pacific time, where the cameras are: days, hours and weekdays are all read there.
export const TZ = "America/Los_Angeles";

const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short", hourCycle: "h23" });

function parts(ms: number) {
  return Object.fromEntries(fmt.formatToParts(ms).map((p) => [p.type, p.value])) as Record<string, string>;
}

/**
 * Pacific time offset by the US rule (since 2007): daylight time (UTC-7) from 2 a.m. on the second
 * Sunday of March to 2 a.m. on the first Sunday of November, standard time (UTC-8) otherwise. Plain
 * arithmetic: Intl is far too slow for the free plan's 10 ms of CPU per request. Tested against Intl.
 */
function pacificOffsetMs(ms: number): number {
  const y = new Date(ms).getUTCFullYear();
  const sunday = (month: number, nth: number) => { const first = new Date(Date.UTC(y, month, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + 7 * (nth - 1); };
  const start = Date.UTC(y, 2, sunday(2, 2), 10); // 2:00 PST = 10:00 UTC
  const end = Date.UTC(y, 10, sunday(10, 1), 9); // 2:00 PDT = 09:00 UTC
  return ms >= start && ms < end ? -7 * 3600e3 : -8 * 3600e3;
}

/** Local calendar parts of an instant; weekday 0 = Monday. */
export function localParts(t: string | number): { day: string; hour: number; weekday: number } {
  const ms = typeof t === "number" ? t : Date.parse(t);
  const d = new Date(ms + pacificOffsetMs(ms));
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), weekday: (d.getUTCDay() + 6) % 7 };
}

/** Milliseconds the local wall clock is ahead of UTC at an instant (negative in Pacific time). */
function offset(ms: number): number {
  const p = parts(ms);
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour! % 24, +p.minute!, +p.second!) - Math.floor(ms / 1000) * 1000;
}

/** The instant a local date starts. DST changes happen at 2 a.m., so the offset a few hours in is the midnight one. */
function startOf(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d);
  return wall - offset(wall + 3600e3); // 01:00 UTC is still the previous evening in Pacific time
}

export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** The UTC instants a local date range covers, both ends included. */
export function rangeToUtc(r: { from: string; to: string }): { fromIso: string; toIso: string } {
  return { fromIso: new Date(startOf(r.from)).toISOString(), toIso: new Date(startOf(nextDay(r.to)) - 1).toISOString() };
}

/** A date plus n days (YYYY-MM-DD, calendar arithmetic). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const zone = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "2026-12-08 17:17 PST": an instant as Pacific local time, for people and for the model. */
export function formatLocal(t: string | number): string {
  const ms = typeof t === "number" ? t : Date.parse(t);
  const p = Object.fromEntries(zone.formatToParts(ms).map((x) => [x.type, x.value])) as Record<string, string>;
  return `${localParts(ms).day} ${String(Number(p.hour) % 24).padStart(2, "0")}:${p.minute} ${p.timeZoneName}`;
}
