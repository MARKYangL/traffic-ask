import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const deploy = read(".github/workflows/deploy.yml");
const jobs = Object.fromEntries(deploy.split(/\njobs:\n/)[1].split(/\n(?=  [a-z][\w-]*:\n)/).map((b) => [b.match(/^\s*([\w-]+):/)[1], b]));

test("deploy runs only once the owner turns it on", () => {
  assert.match(deploy, /vars\.DEPLOY == 'true'/);
});
test("the Worker job applies the migrations before deploying, and reloads only through wrangler", () => {
  const w = jobs.worker;
  assert.ok(w, "a worker job");
  const order = ["d1 migrations apply", "secret put GEMINI_API_KEY", "npx wrangler deploy --var"].map((s) => w.indexOf(s));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], `order ${order}`);
  assert.match(w, /d1 execute traffic-ask --remote --file/);
  assert.doesNotMatch(deploy, /aws|terraform/i);
});
test("deploy stops early on missing values instead of shipping something broken", () => {
  const w = jobs.worker;
  assert.match(w, /\[ -n "\$KEY" \] \|\| \{/, "an empty Gemini key stops the deploy");
  assert.ok(w.indexOf("secret put GEMINI_API_KEY") < w.indexOf("npx wrangler deploy --var"), "the key is in place before the Worker goes live");
  assert.match(w, /\[ -n "\$id" \] \|\| \{/, "an empty database id stops the deploy");
  assert.match(w, /"\$sub" != null/, "a missing workers.dev subdomain stops the deploy");
});
test("Pages is published from its own job with the github-pages environment", () => {
  const pages = Object.values(jobs).find((b) => b.includes("deploy-pages"));
  assert.match(pages, /\n    environment:\n      name: github-pages/);
});
test("actions are pinned by commit", () => {
  for (const f of ["ci.yml", "deploy.yml", "eval.yml", "health.yml"]) {
    const y = read(`.github/workflows/${f}`);
    for (const m of y.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]}`);
  }
});
test("the daily health check compares the API with Traffic Watch", () => {
  const h = read(".github/workflows/health.yml");
  assert.match(h, /schedule:/);
  assert.match(h, /\/cameras/);
  assert.match(h, /traffic-watch\/data\/summary\.json/);
  // it reads the API address from the published page, so it needs no Cloudflare token
  assert.doesNotMatch(h, /CLOUDFLARE_API_TOKEN/);
  assert.match(h, /markyangl\.github\.io\/traffic-ask\//);
  // the hourly copy runs at :17 like Traffic Watch's own collection, so up to two hours behind is normal
  assert.match(h, /-le 21600/);
});
test("Cloudflare configuration stays inside the free plan", () => {
  const w = read("wrangler.toml");
  assert.equal((w.match(/crons\s*=\s*\[([^\]]*)\]/)[1].match(/"/g) || []).length / 2, 1, "one cron trigger");
  assert.match(w, /binding = "DB"/);
  assert.doesNotMatch(w, /usage_model|durable_objects|\[limits\]|queues/);
  // request metadata (URLs, headers, location) is not logged: only the handler's own lines
  assert.match(w, /\[observability\.logs\][\s\S]*invocation_logs = false/);
  assert.ok(existsSync(new URL("../../migrations/0001_init.sql", import.meta.url)));
  assert.ok(!existsSync(new URL("../../infra", import.meta.url)), "no AWS infrastructure left");
});
