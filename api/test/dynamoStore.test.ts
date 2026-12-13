import { beforeEach, describe, expect, test } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { BatchWriteCommand, DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoStore } from "../src/dynamoStore.js";
import { rec } from "./helpers.js";

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-west-2" }));
const mock = mockClient(DynamoDBDocumentClient);
beforeEach(() => mock.reset());

describe("DynamoStore", () => {
  test("queries one camera's range and follows pagination", async () => {
    const a = rec("2026-12-10T01:00:00.000Z"), b = rec("2026-12-10T02:00:00.000Z");
    mock.on(QueryCommand).resolvesOnce({ Items: [{ pk: "rec#c", sk: a.t, ...a }], LastEvaluatedKey: { pk: "rec#c", sk: a.t } }).resolvesOnce({ Items: [{ pk: "rec#c", sk: b.t, ...b }] });
    const s = new DynamoStore("t", doc);
    const got = await s.records("c", "2026-12-10T00:00:00.000Z", "2026-12-11T00:00:00.000Z");
    expect(got).toEqual([a, b]);
    const calls = mock.commandCalls(QueryCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.args[0].input).toMatchObject({ TableName: "t", KeyConditionExpression: "pk = :pk AND sk BETWEEN :a AND :b", ExpressionAttributeValues: { ":pk": "rec#c", ":a": "2026-12-10T00:00:00.000Z", ":b": "2026-12-11T00:00:00.000Z" } });
    expect(calls[1]!.args[0].input.ExclusiveStartKey).toEqual({ pk: "rec#c", sk: a.t });
  });
  test("writes in batches of 25 and retries unprocessed items", async () => {
    const rs = Array.from({ length: 30 }, (_, i) => rec(new Date(Date.parse("2026-12-10T00:00:00Z") + i * 3600e3).toISOString()));
    let first = true;
    mock.on(BatchWriteCommand).callsFake((input) => {
      if (first) { first = false; return { UnprocessedItems: { t: input.RequestItems.t.slice(0, 2) } }; }
      return {};
    });
    const n = await new DynamoStore("t", doc).putRecords(rs);
    expect(n).toBe(30);
    const sizes = mock.commandCalls(BatchWriteCommand).map((c) => c.args[0].input.RequestItems!.t!.length);
    expect(sizes).toEqual([25, 2, 5]);
  });
});

describe("DynamoStore write pacing", () => {
  test("writes stay within the provisioned write units: 30 items at 5 a second wait about 6 s", async () => {
    mock.on(BatchWriteCommand).resolves({});
    const waits: number[] = [];
    const rs = Array.from({ length: 30 }, (_, i) => rec(new Date(Date.parse("2026-12-10T00:00:00Z") + i * 3600e3).toISOString()));
    await new DynamoStore("t", doc, { writesPerSecond: 5, sleep: async (ms) => { waits.push(ms); } }).putRecords(rs);
    expect(waits.reduce((a, b) => a + b, 0)).toBe(6000);
  });
});
