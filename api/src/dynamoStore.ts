// One table. Records: pk "rec#<cam>", sk = record time. Cameras: pk "camera", sk = id.
// Usage counter: pk "usage", sk = Pacific date (see limits.ts).
import { BatchWriteCommand, QueryCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { Camera, Rec } from "./types.js";
import { DynamoCounter } from "./limits.js";
import { type CameraInfo, type CounterStore, type Store } from "./store.js";

const strip = <T>(item: Record<string, unknown>): T => {
  const { pk: _pk, sk: _sk, ttl: _ttl, ...rest } = item;
  return rest as T;
};

/** writesPerSecond: pace writes to the table's provisioned write units (one item under 1 KB is one unit). */
export type DynamoStoreOptions = { writesPerSecond?: number; sleep?: (ms: number) => Promise<void> };
const RETRIES = 8;

export class DynamoStore implements Store {
  counter: CounterStore;
  private sleep: (ms: number) => Promise<void>;
  constructor(readonly table: string, readonly doc: DynamoDBDocumentClient, private opts: DynamoStoreOptions = {}) {
    this.counter = new DynamoCounter(table, doc);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private async query(input: Omit<ConstructorParameters<typeof QueryCommand>[0], "TableName">): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await this.doc.send(new QueryCommand({ TableName: this.table, ...input, ExclusiveStartKey: start }));
      out.push(...(r.Items ?? []));
      start = r.LastEvaluatedKey;
    } while (start);
    return out;
  }

  async records(cam: string, fromIso: string, toIso: string): Promise<Rec[]> {
    const items = await this.query({ KeyConditionExpression: "pk = :pk AND sk BETWEEN :a AND :b", ExpressionAttributeValues: { ":pk": `rec#${cam}`, ":a": fromIso, ":b": toIso } });
    return items.map((i) => strip<Rec>(i));
  }

  private async edge(cam: string, forward: boolean): Promise<string | null> {
    const r = await this.doc.send(new QueryCommand({ TableName: this.table, KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": `rec#${cam}` }, ScanIndexForward: forward, Limit: 1, ProjectionExpression: "sk" }));
    return (r.Items?.[0]?.sk as string | undefined) ?? null;
  }

  async cameras(): Promise<CameraInfo[]> {
    const cams = (await this.query({ KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": "camera" } })).map((i) => strip<Camera>(i));
    return Promise.all(cams.map(async (c) => ({ ...c, first: await this.edge(c.id, true), last: await this.edge(c.id, false) })));
  }

  private async write(items: Record<string, unknown>[]): Promise<void> {
    for (let i = 0; i < items.length; i += 25) {
      let req: { PutRequest: { Item: Record<string, unknown> } }[] | undefined = items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
      for (let attempt = 0; req && req.length; attempt++) {
        if (attempt >= RETRIES) throw new Error("DynamoDB kept items unprocessed");
        const n = req.length;
        const r = await this.doc.send(new BatchWriteCommand({ RequestItems: { [this.table]: req } }));
        req = r.UnprocessedItems?.[this.table] as typeof req;
        const done = n - (req?.length ?? 0);
        if (this.opts.writesPerSecond && done) await this.sleep((done * 1000) / this.opts.writesPerSecond);
        if (req?.length) await this.sleep(Math.min(3000, 100 * 2 ** attempt));
      }
    }
  }

  async putRecords(recs: Rec[]): Promise<number> {
    await this.write(recs.map((r) => ({ pk: `rec#${r.cam}`, sk: r.t, ...r })));
    return recs.length;
  }
  async putCameras(cams: Camera[]): Promise<void> {
    await this.write(cams.map((c) => ({ pk: "camera", sk: c.id, ...c })));
  }
}
