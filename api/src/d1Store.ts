// Records, cameras and the usage limits in Cloudflare D1 (SQLite); schema in migrations/.
import type { Camera, Rec } from "./types.js";
import type { CameraInfo, CounterStore, StatsStore, Store } from "./store.js";
import { MIN_WINDOWS, shareOf, trusted, type DayRow, type HourRow, type PeriodStats, type WeekdayRow } from "./stats.js";
import { localParts } from "./time.js";

/** The part of the D1 API used here (Cloudflare's D1Database fits it). */
export interface D1Stmt {
  bind(...args: unknown[]): D1Stmt;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
  _sql?: string;
  _args?: unknown[];
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(stmts: D1Stmt[]): Promise<{ results?: unknown[] }[]>;
}

/** Records per write statement, by size: each D1 statement may be up to 100 KB (the reload file inlines them). */
const CHUNK_BYTES = 60_000;

/** Splits rows into groups whose JSON stays under CHUNK_BYTES. */
function chunks<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [], size = 2;
  for (const r of rows) {
    const n = JSON.stringify(r).length + 1;
    if (cur.length && size + n > CHUNK_BYTES) { out.push(cur); cur = []; size = 2; }
    cur.push(r); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

class D1Counter implements CounterStore {
  constructor(private db: D1Like) {}

  async takeCall(day: string, cap: number) {
    if (cap <= 0) return false;
    const row = await this.db.prepare(
      "INSERT INTO usage (day, calls) VALUES (?1, 1) ON CONFLICT (day) DO UPDATE SET calls = calls + 1 WHERE usage.calls < ?2 RETURNING calls",
    ).bind(day, cap).first();
    return row !== null;
  }

  /** Drops slots older than staleMs (crashed invocations), then takes one only while fewer than max are live; one transaction. */
  async enter(day: string, id: string, now: number, max: number, staleMs: number) {
    const [, taken] = await this.db.batch([
      this.db.prepare("DELETE FROM inflight WHERE started <= ?1").bind(now - staleMs),
      this.db.prepare("INSERT INTO inflight (day, id, started) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM inflight WHERE day = ?1) < ?4 RETURNING id").bind(day, id, now, max),
    ]);
    return (taken?.results?.length ?? 0) > 0;
  }

  async leave(day: string, id: string) {
    await this.db.prepare("DELETE FROM inflight WHERE day = ?1 AND id = ?2").bind(day, id).run();
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Per group g: the median of the trusted measured windows' p50 (the mean of the middle one or two,
 * as stats.ts), their count, and the vehicles and speeding of all measured windows. `filter` narrows
 * the rows (weekdays only). Parameters: ?1 cam, ?2 from, ?3 to.
 */
const groupSql = (g: string, filter = "") => `
WITH base AS (SELECT ${g} AS g, ok, trusted, p50, vehicles, speeding FROM records WHERE cam = ?1 AND t BETWEEN ?2 AND ?3 ${filter}),
sp AS (SELECT g, p50, ROW_NUMBER() OVER (PARTITION BY g ORDER BY p50) AS rn, COUNT(*) OVER (PARTITION BY g) AS n FROM base WHERE ok = 1 AND trusted = 1 AND p50 IS NOT NULL),
med AS (SELECT g, AVG(p50) AS med, MAX(n) AS n FROM sp WHERE rn IN ((n + 1) / 2, (n + 2) / 2) GROUP BY g),
agg AS (SELECT g, SUM(CASE WHEN ok = 1 THEN vehicles ELSE 0 END) AS v, SUM(CASE WHEN ok = 1 THEN speeding ELSE 0 END) AS s, SUM(ok) AS measured FROM base GROUP BY g)
SELECT agg.g AS g, med.med AS med, COALESCE(med.n, 0) AS n, agg.v AS v, agg.s AS s, agg.measured AS measured FROM agg LEFT JOIN med ON med.g = agg.g ORDER BY agg.g`;
type GroupRow = { g: string | number; med: number | null; n: number; v: number; s: number; measured: number };
const groupStats = (r: GroupRow | undefined) => ({ medianMph: r?.med == null ? null : round1(r.med), windows: r?.n ?? 0, vehicles: r?.v ?? 0, enough: (r?.n ?? 0) >= MIN_WINDOWS });

class D1Stats implements StatsStore {
  constructor(private db: D1Like) {}
  private async groups(g: string, cam: string, a: string, b: string, filter = "") {
    return (await this.db.prepare(groupSql(g, filter)).bind(cam, a, b).all<GroupRow>()).results;
  }
  async byHour(cam: string, a: string, b: string, weekdaysOnly: boolean): Promise<HourRow[]> {
    const rows = await this.groups("hour", cam, a, b, weekdaysOnly ? "AND weekday < 5" : "");
    return Array.from({ length: 24 }, (_, hour) => ({ hour, ...groupStats(rows.find((r) => r.g === hour)) }));
  }
  async byWeekday(cam: string, a: string, b: string): Promise<WeekdayRow[]> {
    const rows = await this.groups("weekday", cam, a, b);
    return Array.from({ length: 7 }, (_, weekday) => ({ weekday, ...groupStats(rows.find((r) => r.g === weekday)) }));
  }
  async byDay(cam: string, a: string, b: string): Promise<DayRow[]> {
    const [rows, skips] = await Promise.all([
      this.groups("day", cam, a, b),
      this.db.prepare("SELECT day, COALESCE(reason, 'error') AS reason, COUNT(*) AS n FROM records WHERE cam = ?1 AND t BETWEEN ?2 AND ?3 AND ok = 0 GROUP BY day, COALESCE(reason, 'error')").bind(cam, a, b).all<{ day: string; reason: string; n: number }>(),
    ]);
    return rows.map((r) => {
      const g = groupStats(r), skipped: Record<string, number> = {};
      for (const x of skips.results) if (x.day === r.g) skipped[x.reason] = x.n;
      return { day: String(r.g), medianMph: g.medianMph, vehicles: g.vehicles, speedingShare: shareOf(r.s, r.v), measured: r.measured, skipped, enough: g.enough };
    });
  }
  async period(cam: string, a: string, b: string): Promise<PeriodStats> {
    const [r] = await this.groups("0", cam, a, b);
    return { ...groupStats(r), speedingShare: r ? shareOf(r.s, r.v) : null };
  }
}

export class D1Store implements Store {
  counter: CounterStore;
  stats: StatsStore;
  constructor(private db: D1Like) {
    this.counter = new D1Counter(db);
    this.stats = new D1Stats(db);
  }

  async records(cam: string, fromIso: string, toIso: string): Promise<Rec[]> {
    const { results } = await this.db.prepare("SELECT body FROM records WHERE cam = ?1 AND t BETWEEN ?2 AND ?3 ORDER BY t").bind(cam, fromIso, toIso).all<{ body: string }>();
    return results.map((r) => JSON.parse(r.body) as Rec);
  }

  async cameras(): Promise<CameraInfo[]> {
    const { results } = await this.db.prepare(
      "SELECT body, (SELECT min(t) FROM records WHERE cam = cameras.id) AS first, (SELECT max(t) FROM records WHERE cam = cameras.id) AS last FROM cameras ORDER BY id",
    ).all<{ body: string; first: string | null; last: string | null }>();
    return results.map((r) => ({ ...(JSON.parse(r.body) as Camera), first: r.first, last: r.last }));
  }

  /** One statement per chunk of rows (bound as one JSON array, unpacked with json_each): D1's free plan
   *  allows 50 queries per invocation, and the hourly sync writes about 75 records. */
  async putRecords(recs: Rec[]): Promise<number> {
    const rows = recs.map((r) => {
      const p = localParts(r.t);
      return { cam: r.cam, t: r.t, body: JSON.stringify(r), day: p.day, hour: p.hour, weekday: p.weekday, ok: r.status === "ok" ? 1 : 0, trusted: trusted(r) ? 1 : 0, p50: r.speedMph?.p50 ?? null, vehicles: r.vehicles ?? 0, speeding: r.speeding ?? 0, reason: r.reason ?? null };
    });
    for (const c of chunks(rows)) {
      await this.db.prepare(`INSERT OR REPLACE INTO records (cam, t, body, day, hour, weekday, ok, trusted, p50, vehicles, speeding, reason)
SELECT j.value ->> 'cam', j.value ->> 't', j.value ->> 'body', j.value ->> 'day', j.value ->> 'hour', j.value ->> 'weekday', j.value ->> 'ok', j.value ->> 'trusted', j.value ->> 'p50', COALESCE(j.value ->> 'vehicles', 0), COALESCE(j.value ->> 'speeding', 0), j.value ->> 'reason'
FROM json_each(?1) AS j`).bind(JSON.stringify(c)).run();
    }
    return recs.length;
  }

  async putCameras(cams: Camera[]): Promise<void> {
    for (const c of chunks(cams.map((x) => ({ id: x.id, body: JSON.stringify(x) })))) {
      await this.db.prepare("INSERT OR REPLACE INTO cameras (id, body) SELECT j.value ->> 'id', j.value ->> 'body' FROM json_each(?1) AS j").bind(JSON.stringify(c)).run();
    }
  }
}
