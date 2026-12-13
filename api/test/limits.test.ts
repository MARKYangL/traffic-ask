import { beforeEach, describe, expect, test } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { admit, DynamoCounter, MAX_IN_FLIGHT, MemoryCounter, STALE_MS } from "../src/limits.js";

const D = "2026-12-13";

describe("limits (memory)", () => {
  test("constants", () => { expect(MAX_IN_FLIGHT).toBe(3); expect(STALE_MS).toBe(60_000); });
  test("takeCall allows cap calls a day and refuses the next; a new day starts over", async () => {
    const c = new MemoryCounter();
    for (let i = 0; i < 3; i++) expect(await c.takeCall(D, 3)).toBe(true);
    expect(await c.takeCall(D, 3)).toBe(false);
    expect(await c.takeCall("2026-12-14", 3)).toBe(true);
  });
  test("a fourth question in flight is refused; leaving frees a slot", async () => {
    const c = new MemoryCounter();
    for (const id of ["a", "b", "c"]) expect(await c.enter(D, id, 1000, 3, STALE_MS)).toBe(true);
    expect(await c.enter(D, "d", 1000, 3, STALE_MS)).toBe(false);
    await c.leave(D, "a");
    expect(await c.enter(D, "d", 1000, 3, STALE_MS)).toBe(true);
  });
  test("a slot older than 60 s (a crashed invocation) no longer counts", async () => {
    const c = new MemoryCounter();
    for (const id of ["a", "b", "c"]) await c.enter(D, id, 0, 3, STALE_MS);
    expect(await c.enter(D, "d", 60_001, 3, STALE_MS)).toBe(true);
  });
  test("admit drops stale entries and adds the new one", () => {
    expect(admit({ a: 0, b: 50_000 }, "c", 70_000, 3, STALE_MS)).toEqual({ b: 50_000, c: 70_000 });
    expect(admit({ a: 1, b: 2, c: 3 }, "d", 10, 3, STALE_MS)).toBeNull();
  });
});

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-west-2" }));
const mock = mockClient(DynamoDBDocumentClient);
beforeEach(() => mock.reset());
const condFail = () => new ConditionalCheckFailedException({ message: "cond", $metadata: {} });

describe("limits (DynamoDB)", () => {
  test("takeCall is one conditional increment; a failed condition means the cap is reached", async () => {
    mock.on(UpdateCommand).resolvesOnce({}).rejectsOnce(condFail());
    const c = new DynamoCounter("t", doc);
    expect(await c.takeCall(D, 5)).toBe(true);
    expect(await c.takeCall(D, 5)).toBe(false);
    const input = mock.commandCalls(UpdateCommand)[0]!.args[0].input;
    expect(input).toMatchObject({ TableName: "t", Key: { pk: "usage", sk: D }, ConditionExpression: "attribute_not_exists(calls) OR calls < :cap", ExpressionAttributeValues: expect.objectContaining({ ":cap": 5, ":one": 1 }) });
    expect(input.UpdateExpression).toContain("ADD calls :one");
    expect(input.ExpressionAttributeValues![":ttl"]).toBe(Date.parse("2026-12-16T00:00:00Z") / 1000);
  });
  test("enter writes the new map guarded by the version, and retries when another writer won", async () => {
    mock.on(GetCommand).resolves({ Item: { inflight: { a: 1000 }, version: 4 } });
    mock.on(UpdateCommand).rejectsOnce(condFail()).resolves({});
    const c = new DynamoCounter("t", doc);
    expect(await c.enter(D, "b", 2000, 3, STALE_MS)).toBe(true);
    const ups = mock.commandCalls(UpdateCommand);
    expect(ups).toHaveLength(2);
    expect(ups[1]!.args[0].input).toMatchObject({ ConditionExpression: "attribute_not_exists(version) OR version = :v", ExpressionAttributeValues: expect.objectContaining({ ":m": { a: 1000, b: 2000 }, ":v": 4, ":nv": 5 }) });
  });
  test("enter refuses when full, without writing", async () => {
    mock.on(GetCommand).resolves({ Item: { inflight: { a: 1, b: 2, c: 3 }, version: 1 } });
    expect(await new DynamoCounter("t", doc).enter(D, "d", 10, 3, STALE_MS)).toBe(false);
    expect(mock.commandCalls(UpdateCommand)).toHaveLength(0);
  });
  test("leave removes the slot under the same version guard", async () => {
    mock.on(GetCommand).resolves({ Item: { inflight: { a: 1, b: 2 }, version: 7 } });
    mock.on(UpdateCommand).resolves({});
    await new DynamoCounter("t", doc).leave(D, "a");
    expect(mock.commandCalls(UpdateCommand)[0]!.args[0].input.ExpressionAttributeValues).toMatchObject({ ":m": { b: 2 }, ":v": 7, ":nv": 8 });
  });
});
