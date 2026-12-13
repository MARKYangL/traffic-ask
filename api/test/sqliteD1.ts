// A stand-in for Cloudflare D1 in Node tests: the same small API (prepare/bind/all/first/run/batch)
// over node:sqlite, with the repository's migrations applied.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { D1Like, D1Stmt } from "../src/d1Store.js";

/** queries: how many statements ran (D1's free plan allows 50 per Worker invocation). */
export function sqliteD1(): D1Like & { db: DatabaseSync; queries: number } {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const count = () => { self.queries++; };
  const stmt = (sql: string, args: unknown[] = []): D1Stmt => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async <T>() => { count(); return { results: db.prepare(sql).all(...(args as never[])) as T[] }; },
    first: async <T>() => { count(); return (db.prepare(sql).get(...(args as never[])) as T | undefined) ?? null; },
    run: async () => { count(); return { meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }; },
    _sql: sql, _args: args,
  });
  const self = {
    db,
    queries: 0,
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: D1Stmt[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) { count(); out.push({ results: db.prepare(s._sql!).all(...((s._args ?? []) as never[])) }); }
        db.exec("COMMIT");
        return out;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  return self;
}
