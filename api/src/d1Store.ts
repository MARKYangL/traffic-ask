// Records, cameras and the usage limits in Cloudflare D1 (SQLite); schema in migrations/.
import type { Camera, Rec } from "./types.js";
import type { CameraInfo, CounterStore, Store } from "./store.js";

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

/** Statements per batch: a batch is one transaction. */
const CHUNK = 100;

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

export class D1Store implements Store {
  counter: CounterStore;
  constructor(private db: D1Like) {
    this.counter = new D1Counter(db);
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

  private async write(stmts: D1Stmt[]) {
    for (let i = 0; i < stmts.length; i += CHUNK) await this.db.batch(stmts.slice(i, i + CHUNK));
  }

  async putRecords(recs: Rec[]): Promise<number> {
    await this.write(recs.map((r) => this.db.prepare("INSERT OR REPLACE INTO records (cam, t, body) VALUES (?1, ?2, ?3)").bind(r.cam, r.t, JSON.stringify(r))));
    return recs.length;
  }

  async putCameras(cams: Camera[]): Promise<void> {
    await this.write(cams.map((c) => this.db.prepare("INSERT OR REPLACE INTO cameras (id, body) VALUES (?1, ?2)").bind(c.id, JSON.stringify(c))));
  }
}
