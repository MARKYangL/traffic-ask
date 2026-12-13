import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { DynamoStore } from "./dynamoStore.js";
import { httpJson, ingest } from "./ingest.js";

/** Scheduled hourly; `{ "backfill": true }` reloads every day on record. */
export const handler = async (event: { backfill?: boolean } = {}) => {
  const table = process.env.TABLE;
  if (!table) throw new Error("TABLE is not set");
  const store = new DynamoStore(table, DynamoDBDocumentClient.from(new DynamoDBClient({})));
  const r = await ingest(store, httpJson, { now: new Date(), backfill: event?.backfill === true });
  console.log(JSON.stringify({ route: "ingest", ...r }));
  return r;
};
