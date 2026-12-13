import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../bootstrap.sh", import.meta.url));
const fake = fileURLToPath(new URL("./fake-aws.mjs", import.meta.url));
chmodSync(fake, 0o755);

const clean = {
  "sts get-caller-identity": { Account: "123456789012" },
  "ec2 describe-regions": { Regions: [{ RegionName: "us-west-2" }, { RegionName: "us-east-1" }] },
  "dynamodb list-tables us-west-2": { TableNames: ["old"] },
  "dynamodb list-tables us-east-1": { TableNames: [] },
  tables: { old: { Table: { BillingModeSummary: { BillingMode: "PROVISIONED" }, ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 } } } },
  "cloudwatch describe-alarms": { MetricAlarms: [{}, {}] },
  "budgets describe-budgets": { Budgets: [] },
  "lambda get-account-settings": { AccountLimit: { ConcurrentExecutions: 10 } },
  "s3api head-bucket": { $error: "Not Found" },
  "iam list-open-id-connect-providers": { OpenIDConnectProviderList: [] },
  "iam get-role": { $error: "NoSuchEntity" },
  "iam create-role": { Role: { Arn: "arn:aws:iam::123456789012:role/traffic-ask-deploy" } },
};

function run(fixture) {
  const dir = mkdtempSync(join(tmpdir(), "boot-"));
  symlinkSync(fake, join(dir, "aws"));
  writeFileSync(join(dir, "fx.json"), JSON.stringify(fixture));
  const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_AWS_FIXTURE: join(dir, "fx.json"), FAKE_AWS_LOG: join(dir, "log") } });
  let log = "";
  try { log = readFileSync(join(dir, "log"), "utf8"); } catch {}
  return { ...r, log };
}

test("a clean account: state bucket, OIDC provider and deploy role are created, and the secrets printed", () => {
  const r = run(clean);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.log, /s3api create-bucket --bucket traffic-ask-tfstate-123456789012 --region us-west-2/);
  assert.match(r.log, /s3api put-bucket-versioning/);
  assert.match(r.log, /s3api put-public-access-block/);
  assert.match(r.log, /iam create-open-id-connect-provider --url https:\/\/token.actions.githubusercontent.com/);
  assert.match(r.log, /iam create-role --role-name traffic-ask-deploy/);
  assert.match(r.log, /iam put-role-policy --role-name traffic-ask-deploy/);
  assert.match(r.stdout, /AWS_DEPLOY_ROLE=arn:aws:iam::123456789012:role\/traffic-ask-deploy/);
  assert.match(r.stdout, /TF_STATE_BUCKET=traffic-ask-tfstate-123456789012/);
  assert.match(r.stdout, /concurrency.*10/i);
});
test("the deploy role trusts only this repository's main branch", () => {
  const r = run(clean);
  const line = r.log.split("\n").find((l) => l.startsWith("iam create-role"));
  assert.match(line, /repo:MARKYangL\/traffic-ask:ref:refs\/heads\/main/);
});
for (const [what, change, msg] of [
  ["too much DynamoDB capacity already", { tables: { old: { Table: { BillingModeSummary: { BillingMode: "PROVISIONED" }, ProvisionedThroughput: { ReadCapacityUnits: 21, WriteCapacityUnits: 1 } } } } }, /DynamoDB/],
  ["more than 4 alarms", { "cloudwatch describe-alarms": { MetricAlarms: [{}, {}, {}, {}, {}] } }, /alarm/i],
  ["two budgets", { "budgets describe-budgets": { Budgets: [{}, {}] } }, /budget/i],
]) {
  test(`stops when there is ${what}, before creating anything`, () => {
    const r = run({ ...clean, ...change });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, msg);
    assert.doesNotMatch(r.log, /create-bucket|create-role/);
  });
}

test("the deploy role can manage only the project's service roles, never itself", () => {
  const r = run(clean);
  const line = r.log.split("\n").find((l) => l.startsWith("iam put-role-policy"));
  const policy = JSON.parse(line.slice(line.indexOf("--policy-document ") + "--policy-document ".length));
  const iam = policy.Statement.filter((s) => [].concat(s.Action).some((a) => a.startsWith("iam:")) && s.Resource !== "*");
  const resources = iam.flatMap((s) => [].concat(s.Resource));
  assert.ok(resources.length > 0);
  for (const res of resources) {
    assert.doesNotMatch(res, /\*/, `wildcard IAM resource ${res}`);
    assert.doesNotMatch(res, /traffic-ask-deploy/);
  }
  assert.deepEqual(resources.map((x) => x.split("/").pop()).sort(), ["traffic-ask-api", "traffic-ask-ingest", "traffic-ask-scheduler"]);
});
