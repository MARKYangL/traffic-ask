// Two limits keep the free Gemini quota safe: a daily cap on model calls, and at most MAX_IN_FLIGHT
// questions being answered at once. A slot is timestamped, so one left by a crashed invocation stops
// counting after STALE_MS. Stored per Pacific day in one item (pk "usage", sk day), with a TTL.
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { CounterStore } from "./store.js";

export const MAX_IN_FLIGHT = 3;
export const STALE_MS = 60_000;
const RETRIES = 3;

type Slots = Record<string, number>;

/** The in-flight map with stale entries dropped and `id` added, or null when it is full. */
export function admit(slots: Slots, id: string, now: number, max: number, staleMs: number): Slots | null {
  const live = Object.fromEntries(Object.entries(slots).filter(([, t]) => t > now - staleMs));
  if (Object.keys(live).length >= max) return null;
  return { ...live, [id]: now };
}

/** Expiry of a day's usage item: two days after the day ends. */
const ttlOf = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000 + 3 * 86400;

export class MemoryCounter implements CounterStore {
  private calls = new Map<string, number>();
  private slots = new Map<string, Slots>();
  async takeCall(day: string, cap: number) {
    const n = this.calls.get(day) ?? 0;
    if (n >= cap) return false;
    this.calls.set(day, n + 1);
    return true;
  }
  async enter(day: string, id: string, now: number, max: number, staleMs: number) {
    const next = admit(this.slots.get(day) ?? {}, id, now, max, staleMs);
    if (next) this.slots.set(day, next);
    return next !== null;
  }
  async leave(day: string, id: string) {
    const s = { ...(this.slots.get(day) ?? {}) };
    delete s[id];
    this.slots.set(day, s);
  }
}

export class DynamoCounter implements CounterStore {
  constructor(private table: string, private doc: DynamoDBDocumentClient) {}
  private key = (day: string) => ({ pk: "usage", sk: day });

  async takeCall(day: string, cap: number) {
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table, Key: this.key(day),
        UpdateExpression: "ADD calls :one SET #ttl = :ttl",
        ConditionExpression: "attribute_not_exists(calls) OR calls < :cap",
        ExpressionAttributeNames: { "#ttl": "ttl" },
        ExpressionAttributeValues: { ":one": 1, ":cap": cap, ":ttl": ttlOf(day) },
      }));
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }

  /** Read the slots, change them, write them back if nobody else wrote in between. */
  private async change(day: string, f: (s: Slots) => Slots | null): Promise<boolean> {
    for (let i = 0; i < RETRIES; i++) {
      const got = await this.doc.send(new GetCommand({ TableName: this.table, Key: this.key(day), ConsistentRead: true }));
      const version = (got.Item?.version as number | undefined) ?? 0;
      const next = f((got.Item?.inflight as Slots | undefined) ?? {});
      if (!next) return false;
      try {
        await this.doc.send(new UpdateCommand({
          TableName: this.table, Key: this.key(day),
          UpdateExpression: "SET inflight = :m, version = :nv, #ttl = :ttl",
          ConditionExpression: "attribute_not_exists(version) OR version = :v",
          ExpressionAttributeNames: { "#ttl": "ttl" },
          ExpressionAttributeValues: { ":m": next, ":v": version, ":nv": version + 1, ":ttl": ttlOf(day) },
        }));
        return true;
      } catch (e) {
        if (!(e instanceof ConditionalCheckFailedException)) throw e;
      }
    }
    return false; // contended: treat as busy
  }

  enter(day: string, id: string, now: number, max: number, staleMs: number) {
    return this.change(day, (s) => admit(s, id, now, max, staleMs));
  }
  async leave(day: string, id: string) {
    await this.change(day, (s) => { const n = { ...s }; delete n[id]; return n; });
  }
}
