// Copies Traffic Watch's published records into the store. Traffic Watch is not changed and holds no
// credentials: its data is read from the public files it already publishes. Writes are idempotent.
import type { Camera, Rec } from "./types.js";
import type { Store } from "./store.js";

export const TW_DATA = "https://markyangl.github.io/traffic-watch/data/";
export const LENS_CAMERAS = "https://markyangl.github.io/lens/cameras.json";
/** Day files to re-read on a normal run: today and the two days before (UTC, as the files are named). */
const RECENT_DAYS = 3;

/** Fetches JSON; null for a file that does not exist. */
export type FetchJson = (url: string) => Promise<unknown | null>;

export async function ingest(store: Store, fetchJson: FetchJson, opts: { now: Date; backfill?: boolean }): Promise<{ days: string[]; written: number }> {
  const summary = (await fetchJson(`${TW_DATA}summary.json`)) as { days: string[]; cams: Record<string, unknown> } | null;
  if (!summary) throw new Error("Traffic Watch summary not found");
  const recent = Array.from({ length: RECENT_DAYS }, (_, i) => new Date(opts.now.getTime() - i * 86400e3).toISOString().slice(0, 10));
  const wanted = summary.days.filter((d) => opts.backfill || recent.includes(d)).sort();
  const days: string[] = [];
  let written = 0;
  for (const d of wanted) {
    const recs = (await fetchJson(`${TW_DATA}days/${d}.json`)) as Rec[] | null;
    if (!recs) continue; // listed but not published (yet): the next run picks it up
    written += await store.putRecords(recs);
    days.push(d);
  }
  const reg = (await fetchJson(LENS_CAMERAS)) as { cameras: Camera[] } | null;
  if (reg) {
    const ids = Object.keys(summary.cams);
    await store.putCameras(reg.cameras.filter((c) => ids.includes(c.id)).map(({ id, name, route, direction, postedMph }) => ({ id, name, route, direction, postedMph })));
  }
  return { days, written };
}

/** fetch-based FetchJson for the Lambda: 404 is null, anything else not ok is an error. */
export const httpJson: FetchJson = async (url) => {
  const r = await fetch(url, { headers: { "cache-control": "no-cache" } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};
