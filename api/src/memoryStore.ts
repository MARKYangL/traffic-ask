import type { Camera, Rec } from "./types.js";
import { MemoryCounter } from "./limits.js";
import { jsStats, type CameraInfo, type CounterStore, type Store, type StatsStore } from "./store.js";

export class MemoryStore implements Store {
  private recs = new Map<string, Rec>();
  private cams = new Map<string, Camera>();
  counter: CounterStore = new MemoryCounter();
  stats: StatsStore = jsStats((cam, a, b) => this.records(cam, a, b));

  async records(cam: string, fromIso: string, toIso: string): Promise<Rec[]> {
    return [...this.recs.values()].filter((r) => r.cam === cam && r.t >= fromIso && r.t <= toIso).sort((a, b) => a.t.localeCompare(b.t));
  }
  async cameras(): Promise<CameraInfo[]> {
    return [...this.cams.values()].map((c) => {
      const ts = [...this.recs.values()].filter((r) => r.cam === c.id).map((r) => r.t).sort();
      return { ...c, first: ts[0] ?? null, last: ts.at(-1) ?? null };
    });
  }
  async putRecords(recs: Rec[]): Promise<number> {
    for (const r of recs) this.recs.set(`${r.cam}|${r.t}`, structuredClone(r));
    return recs.length;
  }
  async putCameras(cams: Camera[]): Promise<void> {
    for (const c of cams) this.cams.set(c.id, { ...c });
  }
}
