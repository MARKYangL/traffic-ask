// A full reload of Traffic Watch's history as a SQL file, for `wrangler d1 execute --remote --file`
// in GitHub Actions: no public endpoint writes, and none of it runs inside the Worker's CPU budget.
// The rows are those D1Store writes (same columns), rendered as text instead of sent.
//   npx tsx api/src/reload.ts reload.sql [--from YYYY-MM-DD]
import { writeFileSync } from "node:fs";
import { D1Store, type D1Like, type D1Stmt } from "./d1Store.js";
import { httpJson, ingest, type FetchJson } from "./ingest.js";

/** A SQL literal: text quoted with '' doubled, numbers as they are, null as NULL. */
function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error(`not a finite number: ${v}`); return String(v); }
  return `'${String(v).replace(/'/g, "''")}'`;
}

/** A D1Like that renders each statement with its parameters (?1, ?2 ...) inlined, into `out`. */
function recorder(out: string[]): D1Like {
  const stmt = (sql: string, args: unknown[] = []): D1Stmt => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => { out.push(render(sql, args)); return {}; },
    _sql: sql, _args: args,
  });
  const render = (sql: string, args: unknown[]) => sql.replace(/\?(\d+)/g, (_, i) => literal(args[Number(i) - 1])) + ";";
  return { prepare: (sql) => stmt(sql), batch: async (stmts) => { for (const s of stmts) out.push(render(s._sql!, s._args ?? [])); return stmts.map(() => ({ results: [] })); } };
}

export async function reloadSql(fetchJson: FetchJson, opts: { now: Date; from?: string }): Promise<string> {
  const out: string[] = [];
  await ingest(new D1Store(recorder(out)), fetchJson, { now: opts.now, backfill: true, from: opts.from });
  return out.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) {
  const [file, flag, from] = process.argv.slice(2);
  if (!file) throw new Error("usage: reload.ts <out.sql> [--from YYYY-MM-DD]");
  const sql = await reloadSql(httpJson, { now: new Date(), from: flag === "--from" ? from : undefined });
  writeFileSync(file, sql);
  console.log(`${file}: ${sql.split("\n").length - 1} statements`);
}
