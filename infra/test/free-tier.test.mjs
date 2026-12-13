// The infrastructure must stay inside AWS's always-free allowances (see the design's Constraints).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("..", import.meta.url);
const tf = readdirSync(dir).filter((f) => f.endsWith(".tf")).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
const resources = [...tf.matchAll(/^resource\s+"([^"]+)"\s+"([^"]+)"/gm)].map((m) => m[1]);

test("there is infrastructure to check", () => assert.ok(resources.length > 10));
test("no service that bills from the first request", () => {
  const banned = resources.filter((r) => /^aws_api_gateway|^aws_apigatewayv2|^aws_instance$|^aws_db_instance$|^aws_rds_|^aws_nat_gateway$|^aws_eip$|^aws_lb$|^aws_cloudfront_distribution$/.test(r));
  assert.deepEqual(banned, []);
});
test("DynamoDB is provisioned (on-demand is not free), at most 5 read and 5 write units", () => {
  const tables = [...tf.matchAll(/resource\s+"aws_dynamodb_table"[\s\S]*?\n}/g)].map((m) => m[0]);
  assert.equal(tables.length, 1);
  assert.match(tables[0], /billing_mode\s*=\s*"PROVISIONED"/);
  const r = Number(tables[0].match(/read_capacity\s*=\s*(\d+)/)[1]), w = Number(tables[0].match(/write_capacity\s*=\s*(\d+)/)[1]);
  assert.ok(r <= 5 && w <= 5, `capacity ${r}/${w}`);
  assert.doesNotMatch(tables[0], /global_secondary_index/);
});
test("logs are kept 7 days", () => {
  const groups = [...tf.matchAll(/resource\s+"aws_cloudwatch_log_group"[\s\S]*?\n}/g)].map((m) => m[0]);
  assert.equal(groups.length, 2);
  for (const g of groups) assert.match(g, /retention_in_days\s*=\s*7/);
});
test("at most 6 alarms and 1 budget", () => {
  assert.ok(resources.filter((r) => r === "aws_cloudwatch_metric_alarm").length <= 6);
  assert.equal(resources.filter((r) => r === "aws_budgets_budget").length, 1);
});
test("the Gemini key parameter is standard tier", () => {
  const p = tf.match(/resource\s+"aws_ssm_parameter"[\s\S]*?\n}/)[0];
  assert.doesNotMatch(p, /tier\s*=\s*"Advanced"/);
});

const block = (type, name) => tf.match(new RegExp(`resource\\s+"${type}"\\s+"${name}"[\\s\\S]*?\\n}`))?.[0] ?? "";
test("the public api function cannot write records: reads, plus its own usage counter", () => {
  const p = block("aws_iam_role_policy", "api");
  assert.ok(p, "api has its own role policy");
  assert.doesNotMatch(p, /PutItem|BatchWriteItem|DeleteItem/);
  assert.match(p, /dynamodb:UpdateItem[\s\S]*dynamodb:LeadingKeys[\s\S]*"usage"/);
  assert.match(block("aws_lambda_function", "api"), /role\s*=\s*aws_iam_role\.api\.arn/);
});
test("the ingest function writes but cannot read the Gemini key", () => {
  const p = block("aws_iam_role_policy", "ingest");
  assert.match(p, /BatchWriteItem/);
  assert.doesNotMatch(p, /ssm:GetParameter/);
  assert.match(block("aws_lambda_function", "ingest"), /role\s*=\s*aws_iam_role\.ingest\.arn/);
});
