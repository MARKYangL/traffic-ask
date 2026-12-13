import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { DynamoStore } from "./dynamoStore.js";
import { httpJson, ingest } from "./ingest.js";

/** Scheduled hourly. `{ "backfill": true }` reloads every day on record, as far as one invocation's time
 *  allows; the result's `next` is passed back as `from` to continue (the deploy workflow loops). */
export const handler = async (event: { backfill?: boolean; from?: string } = {}, context?: { getRemainingTimeInMillis(): number }) => {
  const table = process.env.TABLE;
  if (!table) throw new Error("TABLE is not set");
  const store = new DynamoStore(table, DynamoDBDocumentClient.from(new DynamoDBClient({})), { writesPerSecond: 5 });
  const r = await ingest(store, httpJson, { now: new Date(), backfill: event?.backfill === true, from: event?.from, timeLeft: context && (() => context.getRemainingTimeInMillis()) });
  console.log(JSON.stringify({ route: "ingest", ...r }));
  return r;
};
