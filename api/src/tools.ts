// The only ways the model can read the data: typed, validated queries. A bad argument comes back as
// an error result (not an exception), so the model can correct itself and try again.
import type { Store } from "./store.js";
import type { Range } from "./types.js";
import { formatLocal, rangeToUtc } from "./time.js";

const MAX_DAYS = 92;
/** Weekday names next to the index (0 = Monday), so answers name the day. */
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DATE = { type: "string", description: "Local date in Pacific time, YYYY-MM-DD" } as const;
const CAM = { type: "string", description: "Camera id, from list_cameras" } as const;
const RANGE = { cam: CAM, from: { ...DATE, description: "First day, YYYY-MM-DD (Pacific time)" }, to: { ...DATE, description: "Last day, included, YYYY-MM-DD (Pacific time)" } };
const PERIOD = { type: "object", properties: { from: DATE, to: DATE }, required: ["from", "to"] } as const;

type Decl = { name: string; description: string; parameters: { type: "object"; properties: Record<string, unknown>; required: string[] } };

export const TOOL_DECLARATIONS: Decl[] = [
  { name: "list_cameras", description: "The cameras with data: id, name, route, direction, posted limit, and the first and last record time (UTC).", parameters: { type: "object", properties: {}, required: [] } },
  { name: "speed_by_hour", description: "For each local hour 0-23: median speed (mph) over the measured windows, the number of windows and vehicles, and whether there are enough windows (3 or more).", parameters: { type: "object", properties: { ...RANGE, weekdays: { type: "boolean", description: "Only Monday to Friday" } }, required: ["cam", "from", "to"] } },
  { name: "speed_by_weekday", description: "For each weekday (0 = Monday ... 6 = Sunday): median speed, windows, vehicles, enough.", parameters: { type: "object", properties: RANGE, required: ["cam", "from", "to"] } },
  { name: "daily_summary", description: "For each local day: median speed, vehicles, share of vehicles over the speeding threshold, windows measured and skipped (by reason), enough.", parameters: { type: "object", properties: RANGE, required: ["cam", "from", "to"] } },
  { name: "compare_periods", description: "Median speed, vehicles, share speeding and windows for two periods of the same camera.", parameters: { type: "object", properties: { cam: CAM, a: PERIOD, b: PERIOD }, required: ["cam", "a", "b"] } },
  { name: "latest", description: "The most recent collection window of a camera: time, status (ok or skipped with a reason), speeds and vehicles.", parameters: { type: "object", properties: { cam: CAM }, required: ["cam"] } },
];

export type ToolResult = { ok: true; tool: string; args: object; data: object } | { ok: false; tool: string; args: object; error: string };

class ToolError extends Error {}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function date(v: unknown, name: string): string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ToolError(`${name} must be a date YYYY-MM-DD, got ${JSON.stringify(v)}`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new ToolError(`${name} is not a real date: ${v}`);
  return v;
}
function range(v: Record<string, unknown>, label = "", maxDays = MAX_DAYS): Range {
  const from = date(v.from, `${label}from`), to = date(v.to, `${label}to`);
  if (from > to) throw new ToolError(`${label}from (${from}) is after ${label}to (${to})`);
  if ((Date.parse(to) - Date.parse(from)) / 86400e3 + 1 > maxDays) throw new ToolError(`a range can cover at most ${maxDays} days`);
  return { from, to };
}
async function cam(v: unknown, store: Store): Promise<string> {
  const ids = (await store.cameras()).map((c) => c.id);
  if (typeof v !== "string" || !ids.includes(v)) throw new ToolError(`unknown camera ${JSON.stringify(v)}; cameras: ${ids.join(", ")}`);
  return v;
}
/** The statistics come from the store (SQL in D1), so the Worker does almost no computing. */
const utc = (r: Range) => { const u = rangeToUtc(r); return [u.fromIso, u.toIso] as const; };

/** maxDays: the longest range accepted (the public GET routes allow less than the model). */
export async function runTool(name: string, rawArgs: unknown, store: Store, opts: { maxDays?: number } = {}): Promise<ToolResult> {
  const args = obj(rawArgs);
  const range_ = (v: Record<string, unknown>, label = "") => range(v, label, opts.maxDays);
  try {
    let data: object;
    switch (name) {
      case "list_cameras":
        data = { cameras: (await store.cameras()).map((c) => ({ ...c, firstLocal: c.first && formatLocal(c.first), lastLocal: c.last && formatLocal(c.last) })) };
        break;
      case "speed_by_hour": {
        const c = await cam(args.cam, store), r = range_(args);
        data = { cam: c, ...r, weekdays: args.weekdays === true, rows: await store.stats.byHour(c, ...utc(r), args.weekdays === true) };
        break;
      }
      case "speed_by_weekday": {
        const c = await cam(args.cam, store), r = range_(args);
        data = { cam: c, ...r, rows: (await store.stats.byWeekday(c, ...utc(r))).map((x) => ({ ...x, name: DAY_NAMES[x.weekday] })) };
        break;
      }
      case "daily_summary": {
        const c = await cam(args.cam, store), r = range_(args);
        data = { cam: c, ...r, rows: await store.stats.byDay(c, ...utc(r)) };
        break;
      }
      case "compare_periods": {
        const c = await cam(args.cam, store), a = range_(obj(args.a), "a."), b = range_(obj(args.b), "b.");
        data = { cam: c, a: { ...a, ...(await store.stats.period(c, ...utc(a))) }, b: { ...b, ...(await store.stats.period(c, ...utc(b))) } };
        break;
      }
      case "latest": {
        const c = await cam(args.cam, store);
        const last = (await store.cameras()).find((x) => x.id === c)!.last;
        const record = last ? (await store.records(c, last, last))[0] ?? null : null;
        data = { cam: c, note: "one collection window: the latest, not a statistic", record: record && { ...record, local: formatLocal(record.t) } };
        break;
      }
      default:
        throw new ToolError(`unknown tool ${name}`);
    }
    return { ok: true, tool: name, args, data };
  } catch (e) {
    if (e instanceof ToolError) return { ok: false, tool: name, args, error: e.message };
    throw e;
  }
}
