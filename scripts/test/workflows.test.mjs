import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(new URL("../../.github/workflows/deploy.yml", import.meta.url), "utf8");
// split into jobs: two-space-indented keys under "jobs:"
const jobs = Object.fromEntries(deploy.split(/\njobs:\n/)[1].split(/\n(?=  [a-z][\w-]*:\n)/).map((b) => [b.match(/^\s*([\w-]+):/)[1], b]));

test("the job that signs in to AWS names no environment (the OIDC subject must stay ref:refs/heads/main)", () => {
  const aws = Object.entries(jobs).filter(([, b]) => b.includes("configure-aws-credentials"));
  assert.equal(aws.length, 1);
  assert.doesNotMatch(aws[0][1], /\n    environment:/);
});
test("Pages is published from a job with the github-pages environment", () => {
  const pages = Object.values(jobs).find((b) => b.includes("deploy-pages"));
  assert.match(pages, /\n    environment:\n      name: github-pages/);
  assert.doesNotMatch(pages, /configure-aws-credentials/);
});
test("third-party actions are pinned by commit", () => {
  for (const f of ["ci.yml", "deploy.yml", "eval.yml"]) {
    const y = readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), "utf8");
    for (const m of y.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]}`);
  }
});
