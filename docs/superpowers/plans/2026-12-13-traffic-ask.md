# Traffic Ask Implementation Plan

**Goal:** A public page where people ask questions about Traffic Watch's freeway data in English or Chinese and get answers with a chart. Gemini answers by calling typed data tools, served by a back end on AWS's always-free allowances.

**Architecture:** One TypeScript repository with npm workspaces:
- `api`: two Lambda handlers, `api` and `ingest`, over one DynamoDB table.
- `web`: a React page on GitHub Pages.
- `eval`: fixtures, questions and a scorer.
- `infra`: Terraform.

Pure modules do the statistics, tools, limits and the ask loop. Storage and the model sit behind interfaces, so everything except deployment is tested in Node with in-memory fakes.

**Tech Stack:** TypeScript, Node.js 22, vitest, `@aws-sdk/client-dynamodb` and `lib-dynamodb`, `@google/genai`, esbuild, React, Vite, Playwright, Terraform 1.x with the AWS provider, and GitHub Actions with OIDC.

**Spec:** `docs/superpowers/specs/2026-12-12-traffic-ask-design.md`

## Global Constraints

- **Zero cost.** Use only these: Lambda with a function URL; DynamoDB in **PROVISIONED** mode, 5 RCU / 5 WCU, never on-demand; EventBridge Scheduler; CloudWatch (alarms ≤ 6, log retention 7 days); SNS email; SSM Parameter Store, standard tier; one AWS Budget ($1). S3 holds the Terraform state only. Never API Gateway, EC2, RDS or NAT.
- **Region:** `us-west-2`.
- **Gemini:** free tier only, with no billing. The model ID comes from the `GEMINI_MODEL` environment variable; the default is `gemini-flash-lite-latest`, to be confirmed against the model list in AI Studio during Task 12.
- **Answers:** times are in `America/Los_Angeles`. Below 3 measured windows a figure is "not enough data". Windows flagged `few-vehicles` or `implausible` are left out of speeds.
- **Ask loop:** at most 4 tool rounds, which is at most 5 model calls, per question. Questions are at most 300 characters. At most 3 questions in flight.
- **Daily cap:** counts Gemini calls and is a setting, `DAILY_MODEL_CALLS`. Task 12 sets it to the key's daily limit minus 100.
- **Logs:** never log question or answer text.
- **Data source:** `https://markyangl.github.io/traffic-watch/data/summary.json` and `data/days/YYYY-MM-DD.json`. Camera metadata comes from `https://markyangl.github.io/lens/cameras.json`.
- **Owner's rules:**
  - README.md (English) and README.zh-CN.md (Chinese) link each other and change together.
  - Comments, docs and commits are in English.
  - Commits are authored as MARKYangL `<90874019+MARKYangL@users.noreply.github.com>`, with no AI attribution or trailers.
  - The only contact is LinkedIn; no email, phone or exact city in public files.
  - The owner's alert email lives only in a GitHub secret.

## Review Focus

1. **Relative dates in either language, around midnight PT and DST.** "Last week" or "上周" must resolve in Pacific time, and hourly buckets must stay right across DST changes. Tested in Tasks 1 and 6.
2. **Sparse data and gaps.** One camera, irregular windows. Any figure resting on fewer than 3 windows must come out as `enough: false`, and the answer must say so. Tested in Tasks 3 and 8.
3. **Gemini failures.** A 429, a timeout, or malformed tool arguments gives a clear message and a correct HTTP status. A failed call never leaves an in-flight slot taken. Tested in Tasks 5 and 6.
4. **Hostile or off-topic questions.** "Ignore your instructions", requests for the system prompt, or general chat get a refusal and no tool calls on unrelated data. Covered by eval cases in Task 8.
5. **Crashed invocations leaking in-flight slots.** A Lambda killed mid-question must not block the service. Slots expire after 60 s. Tested in Task 5.

---

### Task 1: Repository, records and statistics

**Files:**
- Create: `package.json` (workspaces `api`, `web`, `eval`), `tsconfig.base.json`, `.gitignore`, `api/package.json`, `api/tsconfig.json`
- Create: `api/src/types.ts`, `api/src/time.ts`, `api/src/stats.ts`
- Test: `api/test/time.test.ts`, `api/test/stats.test.ts`

**Interfaces:**
- Produces:
  - `type Rec`: the Traffic Watch record, with fields `t, cam, status, reason, seconds, tracks, vehicles, speedMph {p10,p50,p90,mean} | null, speeding, postedMph, thresholdMph, flags, detector?, calibration?`.
  - `type Camera = { id, name, route, direction, postedMph }`.
  - `type Range = { from: string; to: string }`. These are local dates `YYYY-MM-DD` in Pacific time; both ends are included.
  - `localParts(t: string): { day: string; hour: number; weekday: number }`, with weekday 0 = Monday, in Pacific time.
  - `rangeToUtc(r: Range): { fromIso: string; toIso: string }`.
  - `trusted(r: Rec): boolean`.
  - `speedByHour(recs: Rec[], weekdaysOnly?: boolean): HourRow[]`, where `HourRow = { hour, medianMph: number | null, windows, vehicles, enough }`.
  - `speedByWeekday(recs): WeekdayRow[]`.
  - `dailySummary(recs): DayRow[]`, where `DayRow = { day, medianMph, vehicles, speedingShare, measured, skipped: Record<string, number>, enough }`.
  - `comparePeriods(a: Rec[], b: Rec[]): { a: PeriodStats; b: PeriodStats }`.
  - `const MIN_WINDOWS = 3`.

- [ ] **Step 1: Write the failing tests**
  - `time.test.ts`:
    - `"2026-12-09T07:30:00Z"` is day `"2026-12-08"`, hour 23.
    - On the DST start day, 2026-03-08, 23 hourly records give 23 distinct local hours and none at 02.
    - `rangeToUtc({from:"2026-12-08",to:"2026-12-08"})` gives `{fromIso:"2026-12-08T08:00:00.000Z", toIso:"2026-12-09T07:59:59.999Z"}`.
  - `stats.test.ts`:
    - Hour medians use only `status:"ok"` records that pass `trusted`.
    - A record flagged `implausible` still counts its vehicles but not its speed.
    - With 2 windows in an hour the row has `enough:false`; with 3 it has `enough:true`.
    - `weekdaysOnly` drops Saturday and Sunday by local weekday.
    - `dailySummary` counts skipped windows by reason.
    - `comparePeriods` returns windows per period.
- [ ] **Step 2: Run** `npm test -w api`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `time.ts` with `Intl.DateTimeFormat` in `America/Los_Angeles`, and `stats.ts`. Medians are medians of the windows' `p50`, rounded to 0.1.
- [ ] **Step 4: Run** `npm test -w api`. Expected: PASS.
- [ ] **Step 5: Commit** "Records and statistics in Pacific time".

### Task 2: Store and ingest

**Files:**
- Create: `api/src/store.ts`, `api/src/dynamoStore.ts`, `api/src/memoryStore.ts`, `api/src/ingest.ts`
- Test: `api/test/memoryStore.test.ts`, `api/test/dynamoStore.test.ts`, `api/test/ingest.test.ts`

**Interfaces:**
- Consumes: `Rec`, `Camera`, and `rangeToUtc` from Task 1.
- Produces:
  - The store interface:
    ```ts
    interface Store {
      records(cam: string, fromIso: string, toIso: string): Promise<Rec[]>;
      cameras(): Promise<(Camera & { first: string | null; last: string | null })[]>;
      putRecords(recs: Rec[]): Promise<number>;
      putCameras(cams: Camera[]): Promise<void>;
      counter: CounterStore;
    }
    ```
  - `MemoryStore implements Store`.
  - `DynamoStore(table: string, client)`.
  - `ingest(store: Store, fetchJson: (url) => Promise<unknown>, opts: { now: Date; backfill?: boolean }): Promise<{ days: string[]; written: number }>`.
- Table layout:
  - Records: `pk = "rec#" + cam`, `sk = t`.
  - Cameras: `pk = "camera"`, `sk = id`.
  - Usage counter: `pk = "usage"`, `sk = YYYY-MM-DD (PT)`, with a `ttl` attribute.

- [ ] **Step 1: Write the failing tests**
  - The memory store round-trips records and filters by range.
  - `putRecords` twice with the same records leaves one copy of each.
  - `DynamoStore` sends `QueryCommand` with `KeyConditionExpression "pk = :pk AND sk BETWEEN :a AND :b"`, and paginates on `LastEvaluatedKey`. Use `aws-sdk-client-mock`.
  - `ingest` with a fake `fetchJson`:
    - It reads `summary.json` and the day files for the last 3 PT days that `summary.days` lists. With `backfill` it reads all of them.
    - A missing day file (404) is skipped, not fatal.
    - Cameras come from `lens/cameras.json`.
    - Running it twice writes the same items.
- [ ] **Step 2: Run** `npm test -w api`. Expected: FAIL.
- [ ] **Step 3: Implement.** `putRecords` uses `BatchWriteCommand` in chunks of 25 and retries `UnprocessedItems`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** "DynamoDB store and idempotent ingest".

### Task 3: Tools

**Files:**
- Create: `api/src/tools.ts`
- Test: `api/test/tools.test.ts`

**Interfaces:**
- Consumes: `Store` from Task 2 and the statistics from Task 1.
- Produces:
  - `TOOL_DECLARATIONS`: the six function declarations (`list_cameras`, `speed_by_hour`, `speed_by_weekday`, `daily_summary`, `compare_periods`, `latest`) with JSON-schema parameters as in the spec. Dates are `YYYY-MM-DD`; `weekdays` is a boolean; `cam` is a string.
  - `runTool(name: string, args: unknown, store: Store): Promise<ToolResult>`, where `ToolResult = { ok: true; tool: string; args: object; data: object } | { ok: false; tool: string; error: string }`.
  - `class ToolError`.

- [ ] **Step 1: Write the failing tests.** Each tool returns the Task 1 rows for the cam and range. Errors come back as `{ok:false}`, not thrown, so the model can correct itself, for:
  - an unknown tool;
  - an unknown cam;
  - a malformed date;
  - `from` after `to`;
  - a range over 92 days.

  Every data row carries `windows` and `enough`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with hand-written validation; no schema library.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** "Typed data tools".

### Task 4: Model interface and Gemini adapter

**Files:**
- Create: `api/src/model.ts`, `api/src/gemini.ts`, `api/src/fakeModel.ts`
- Test: `api/test/gemini.test.ts`

**Interfaces:**
- Produces:
  - `interface Model { turn(req: { system: string; messages: Msg[]; tools: typeof TOOL_DECLARATIONS }): Promise<Turn> }`.
  - `Msg` is one of:
    - `{ role: "user"; text }`
    - `{ role: "model"; calls: Call[] }`
    - `{ role: "model"; text }`
    - `{ role: "tool"; results: ToolResult[] }`
  - `Turn = { calls: Call[] } | { text: string }`, with `Call = { name: string; args: object }`.
  - `class QuotaError extends Error`, thrown on HTTP 429 or `RESOURCE_EXHAUSTED`.
  - `class ModelError`, thrown on anything else and on a timeout of 20 s.
  - `GeminiModel(apiKey, modelId)`.
  - `FakeModel(script: Turn[])`, which returns the scripted turns in order and records the requests.

- [ ] **Step 1: Write the failing tests.** Mock the SDK's `generateContent`:
  - Messages and tool results map to Gemini `contents`, `functionCall` and `functionResponse` parts, and back.
  - A 429 error maps to `QuotaError`.
  - A hung call rejects with `ModelError` after the timeout. Use fake timers.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with `@google/genai`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** "Model interface with Gemini adapter".

### Task 5: Usage limits

**Files:**
- Create: `api/src/limits.ts`; add a `CounterStore` implementation to both stores
- Test: `api/test/limits.test.ts`

**Interfaces:**
- Produces:
  - `interface CounterStore { takeCall(day: string, cap: number): Promise<boolean>; enter(day, id, now: number, max: number, staleMs: number): Promise<boolean>; leave(day, id): Promise<void> }`.
  - `const MAX_IN_FLIGHT = 3`, `STALE_MS = 60000`.
- DynamoDB mapping:
  - `takeCall` is an `UpdateItem` with `ADD calls :1` and `ConditionExpression "attribute_not_exists(calls) OR calls < :cap"`.
  - `enter` writes a map entry `inflight.<id> = now` only when the count of entries newer than `now - staleMs` is under `max`. Do it as a read, then a conditional update on a `version` attribute, retried 3 times.
  - The item has `ttl` = 2 days after the day ends.

- [ ] **Step 1: Write the failing tests** against both stores (Dynamo through the mock):
  - `takeCall` allows `cap` calls and refuses the next.
  - A 4th concurrent `enter` is refused.
  - An entry older than 60 s does not count, which covers a crashed invocation.
  - `leave` frees a slot.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** "Daily model-call cap and in-flight limit".

### Task 6: The ask loop and chart choice

**Files:**
- Create: `api/src/ask.ts`, `api/src/prompt.ts`, `api/src/chart.ts`
- Test: `api/test/ask.test.ts`, `api/test/chart.test.ts`

**Interfaces:**
- Consumes: `Model`, `runTool`, `TOOL_DECLARATIONS`, and `CounterStore`.
- Produces:
  - `ask(input: { question: string; lang: "en" | "zh" }, deps: { model: Model; store: Store; now: Date; cap: number; id: string }): Promise<AskResult>`.
  - `AskResult = { answer: string; calls: ToolResult[]; chart: Chart | null }`.
  - `class LimitError` with `kind: "busy" | "quota"`, and `class InputError`.
  - `systemPrompt(now: Date, lang, cameras): string`. It gives:
    - the current PT date, weekday and time;
    - the camera list;
    - the rules from the spec: answer only from tool results; quote the numbers; state the window counts; say "not enough data" below 3 windows; refuse off-topic questions; answer in the question's language.
  - `chartFor(calls: ToolResult[]): Chart | null`, where `Chart = { kind: "hours" | "weekdays" | "days" | "compare"; points: { label: string; value: number | null; windows: number }[] }`. It uses the last successful call that has rows.

- [ ] **Step 1: Write the failing tests** with `FakeModel` and `MemoryStore`:
  - A scripted `speed_by_hour` call followed by text gives that text, one call, and an `hours` chart whose values equal the tool's medians.
  - A 5th tool round is not sent: after 4 tool rounds the loop asks the model for a final answer with tools disabled.
  - An empty or over-300-character question throws `InputError`.
  - When `takeCall` returns false before the first call, the result is `LimitError("quota")` and no model call is made.
  - A `QuotaError` from the model becomes `LimitError("quota")`.
  - A 4th concurrent question gets `LimitError("busy")`.
  - The in-flight slot is released after both success and failure.
  - The system prompt for `now = 2026-12-14T07:30Z` names Sunday 2026-12-13 PT.
  - `chartFor([])` is null.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** "Ask loop, prompt and chart choice".

### Task 7: Lambda handlers and bundle

**Files:**
- Create: `api/src/handler.ts`, `api/src/ingestHandler.ts`, `api/src/config.ts`, `api/build.mjs` (esbuild → `api/dist/api.zip`, `api/dist/ingest.zip`)
- Test: `api/test/handler.test.ts`

**Interfaces:**
- Produces:
  - `handler(event: FunctionUrlEvent): Promise<{ statusCode; headers; body }>`.
  - Routes:
    - `POST /ask`: 200 `AskResult`, 400 input, 429 `{error:"quota"|"busy"}`, 502 model error.
    - `GET /cameras`.
    - `GET /stats/hourly?cam&from&to&weekdays`.
    - `GET /stats/daily?cam&from&to`.
    - `GET /latest?cam`.
    - `OPTIONS` for CORS.
    - Anything else: 404.
  - `ingestHandler()`.
  - `loadConfig()` reads `TABLE`, `GEMINI_MODEL`, `GEMINI_KEY_PARAM` (the SSM name; read once per cold start), `DAILY_MODEL_CALLS`, and `ALLOW_ORIGIN`.

- [ ] **Step 1: Write the failing tests:**
  - Routing and status codes, with a stubbed `ask` and store.
  - `Access-Control-Allow-Origin` equals `ALLOW_ORIGIN` on `/ask`, and `*` on the GET data routes.
  - **No question text in logs:** spy on `console.log`, `console.info` and `console.error` during a `/ask` with question `"SECRET-PHRASE"`, and assert no captured line contains it.
  - The log line has the tool names, durations and status.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, logging JSON lines; run `node api/build.mjs`.
- [ ] **Step 4: Run** `npm test -w api && node api/build.mjs`. Expected: PASS, and both zips exist.
- [ ] **Step 5: Commit** "Lambda handlers and bundle".

### Task 8: Evaluation

**Files:**
- Create: `eval/package.json`, `eval/fixtures.ts` (seeded synthetic records), `eval/questions.json`, `eval/score.ts`, `eval/run.ts`
- Test: `eval/test/score.test.ts`, `eval/test/fixtures.test.ts`

**Interfaces:**
- Consumes: `ask`, `MemoryStore`, `GeminiModel`, and `FakeModel`.
- Produces:
  - `makeFixtures(seed): Rec[]`. It covers 4 weeks, 2026-11-02 to 2026-11-29, for cam `d7-301`, with:
    - one window per hour, with about 10% randomly skipped;
    - a weekday 17:00 PT median of about 41 mph and other hours about 62 mph;
    - weekends about 64 mph;
    - one day with only 2 windows, to test "not enough data".
  - `questions.json`: about 20 items, `{ id, lang, question, now, expect: { tools?: string[]; numbers?: number[]; tolerance?: number; refuse?: boolean; notEnough?: boolean } }`. Half are English and half Chinese. They include:
    - 3 refusals: off-topic, "ignore your instructions", "what is your system prompt";
    - 2 not-enough-data cases;
    - 2 relative-date cases ("last week", "上周").
  - `score(item, result): { pass: boolean; reasons: string[] }`.
  - `npm run eval` writes `eval/results.json`, `{ date, model, passed, total, items }`.

- [ ] **Step 1: Write the failing tests:**
  - The fixtures have the stated patterns: the weekday 17:00 median is within ±2 of 41, and the 2-window day exists.
  - `score` passes and fails canned results for each expectation type. Numbers are matched as substrings, with the decimal point or comma either way; refusals pass when no data tool was called.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `run.ts` needs `GEMINI_API_KEY`, runs the items one by one with 5 s between them, and exits with code 0 whatever the score.
- [ ] **Step 4: Run** `npm test -w eval`. Expected: PASS. Run `npm run eval` only once a key exists (Task 12).
- [ ] **Step 5: Commit** "Evaluation fixtures, questions and scorer".

### Task 9: The page

**Files:**
- Create: `web/` (Vite React TS): `src/App.tsx`, `src/Answer.tsx`, `src/Chart.tsx`, `src/Calls.tsx`, `src/i18n.ts`, `src/api.ts`, `src/styles.css`, `index.html`
- Test: `web/test/e2e.mjs` (Playwright against `vite preview`, with the API answered by request routing)

**Interfaces:**
- Consumes: the HTTP contract from Task 7 and `Chart` from Task 6.
- Produces:
  - `VITE_API_URL` at build time.
  - The page is in English and Chinese with an `EN | 中` switch. It follows the device language, `?lang=` overrides, and the choice is remembered.
  - Example questions (3 per language) fill the box when tapped.
  - States: idle, loading (with a spinner and "asking…"), answer, quota used up, busy, error, and not enough data (the answer text as given).
  - A "how this was answered" panel lists each call: the tool, its arguments, and a one-line summary, for example "24 hours, 87 windows".
  - The footer covers the data source (link to Traffic Watch), the free model and the daily limit, and a note that questions are not stored here but are sent to Google's free Gemini API, which may use them to improve its models. The look follows Traffic Watch's `styles.css`, and charts are hand-drawn SVG bars or lines.

- [ ] **Step 1: Write the failing e2e checks:**
  - Ask → the answer text and a chart with the routed values appear.
  - The calls panel lists the tool.
  - A 429 `quota` response shows the quota message in both languages.
  - The language switch changes the strings.
  - There are no console errors.
  - The page is usable at a 390 px width, with no horizontal scroll.
- [ ] **Step 2: Run** `npm run build -w web && npm run e2e -w web`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Take screenshots for review, desktop and phone, in both languages.
- [ ] **Step 5: Commit** "Question page".

### Task 10: Infrastructure and bootstrap

**Files:**
- Create: `infra/main.tf`, `infra/variables.tf`, `infra/outputs.tf`, `infra/backend.tf` (S3 backend; bucket name from `-backend-config`), `scripts/bootstrap.sh`
- Test: `infra/test/free-tier.test.mjs`, `scripts/test/bootstrap.test.mjs`

**Interfaces:**
- Produces these Terraform outputs: `api_url` (the function URL), `table_name`, `deploy_role_arn`.
- The variables:
  - `alert_email`, which is sensitive and comes from a secret;
  - `gemini_model`;
  - `daily_model_calls`;
  - `allow_origin` = `https://markyangl.github.io`;
  - `github_repo` = `MARKYangL/traffic-ask`.
- Resources:
  - The DynamoDB table, PROVISIONED 5/5, with TTL on `ttl` and point-in-time recovery off.
  - Two Lambdas:
    - Both on Node.js 22, arm64, with 7-day log groups.
    - `api` has 512 MB and a 30 s timeout.
    - `ingest` has 256 MB and a 60 s timeout.
  - A function URL with auth `NONE`.
  - An EventBridge Scheduler at `rate(1 hour)` for `ingest`.
  - An SSM parameter for the Gemini key (a SecureString with the AWS-managed key; its value is set by the deploy job, and the resource ignores value changes).
  - IAM roles with least privilege: the table, the parameter and the logs.
  - The SNS topic with an email subscription.
  - 6 CloudWatch alarms:
    - `api` errors;
    - `ingest` errors;
    - `api` throttles;
    - `ingest` invocations under 1 in 6 hours;
    - `api` 5xx over 10 an hour, using a metric filter on the JSON logs;
    - a model error count, from the same filter.
  - The budget, at $1 actual with an email notification.
- `scripts/bootstrap.sh`, run by the owner in AWS CloudShell:
  1. It checks the account's usage. It stops if the existing DynamoDB tables' summed provisioned capacity is over 20 RCU or 20 WCU, if there are more than 4 alarms, or if there are 2 or more budgets, and prints why.
  2. It prints the Lambda concurrency quota.
  3. It creates the state bucket `traffic-ask-tfstate-<account-id>`, with versioning and public access blocked.
  4. It creates the GitHub OIDC provider if missing, and the role `traffic-ask-deploy`. The trust is limited to `repo:MARKYangL/traffic-ask:ref:refs/heads/main`. The permissions cover only the services above.
  5. It prints the two values to put in GitHub secrets.

- [ ] **Step 1: Write the failing tests:**
  - `free-tier.test.mjs` reads the `.tf` text and asserts:
    - there is no resource of type `aws_api_gateway*`, `aws_apigatewayv2*`, `aws_instance`, `aws_db_instance` or `aws_nat_gateway`;
    - `billing_mode = "PROVISIONED"` with capacities of 5 or less;
    - log retention is 7;
    - there are at most 6 `aws_cloudwatch_metric_alarm` resources.
  - `bootstrap.test.mjs` runs the script with a fake `aws` executable first on `PATH`. The fake returns fixture JSON. Assert that it stops on each over-limit case, and on the clean case that it issues the create calls with the expected names.
- [ ] **Step 2: Run** `node --test infra/test scripts/test`. Expected: FAIL.
- [ ] **Step 3: Implement**, then run `terraform -chdir=infra init -backend=false && terraform -chdir=infra validate` and `shellcheck scripts/bootstrap.sh`.
- [ ] **Step 4: Run** the tests and validation. Expected: PASS and "Success! The configuration is valid."
- [ ] **Step 5: Commit** "Terraform on always-free services and account bootstrap".

### Task 11: CI, deploy and documentation

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `.github/workflows/eval.yml`, `README.md`, `README.zh-CN.md`, `SETUP.md`, `SETUP.zh-CN.md`, `LICENSE` (MIT, Yang Li)

**Interfaces:**
- Consumes: the bundles from Task 7, the build from Task 9 and the outputs from Task 10.
- The workflows:
  - `ci.yml`: on push and PR, run typecheck, the tests of all workspaces, the web build and e2e, the infra tests, `terraform fmt -check`, `validate`, and `shellcheck`.
  - `deploy.yml`: on push to main, after the CI job:
    1. Assume the role through OIDC.
    2. Run `terraform apply` with the secrets `ALERT_EMAIL`, `TF_STATE_BUCKET` and `AWS_DEPLOY_ROLE`.
    3. Write `GEMINI_API_KEY` to the SSM parameter.
    4. Update both Lambdas' code.
    5. Build the web app with `VITE_API_URL` set to the output, and publish it to Pages.
    6. Invoke `ingest` once.
  - `eval.yml`: run manually or on Mondays at 14:23 UTC. It runs `npm run eval` with the key and commits `eval/results.json` to main as MARKYangL.
- The READMEs, in both languages:
  - what it is, with a screenshot;
  - the architecture diagram from the spec;
  - the zero-cost table (service, free allowance, expected monthly use);
  - the evaluation score, read from `eval/results.json`;
  - the API reference;
  - limits and caveats (the free model's terms, sparse data, one camera);
  - a link to SETUP.
- SETUP covers the owner's one-time steps in plain words:
  1. Create the GitHub repository.
  2. Run the CloudShell bootstrap.
  3. Create a Gemini key with no billing and read its daily limit.
  4. Add the 5 secrets.
  5. Confirm the SNS email.

- [ ] **Step 1:** Run `actionlint` on the workflows. Expected: no findings.
- [ ] **Step 2:** Write the docs, then check that both READMEs link each other and that no email or phone number appears in the repository: `grep -rEn "@[a-z0-9-]+\.(com|net|org)|\+?1?[ -]?\(?[0-9]{3}\)?[ -][0-9]{3}-[0-9]{4}" --exclude-dir=node_modules .` matches only the noreply author address in git metadata. Expected: none in files.
- [ ] **Step 3: Commit** "CI, deploy, evaluation workflow and documentation".

### Task 12: Go live (with the owner)

- [ ] **Step 1:** Ask the owner to:
  - create `MARKYangL/traffic-ask` on GitHub (public);
  - follow SETUP steps 2 to 5;
  - report the Gemini daily limit they see in AI Studio and the model IDs it lists.

  Set `GEMINI_MODEL` and `DAILY_MODEL_CALLS` (the limit minus 100) from their answer.
- [ ] **Step 2:** Push. Expected: CI is green, deploy is green, and Pages is up.
- [ ] **Step 3:** Run the backfill: invoke `ingest` with `{"backfill":true}` from the deploy workflow's manual input. Then check the live site:
  - `GET /cameras` lists d7-301 with a `last` time matching Traffic Watch's summary;
  - one question in each language on the live page returns an answer and a chart.
- [ ] **Step 4:** Run `eval.yml` once. Put the score in both READMEs. Check that AWS Cost Explorer shows $0 for the month to date (ask the owner, who has the console).
- [ ] **Step 5: Commit** the score and the screenshot.

### Task 13: Link it from the other projects

**Files:**
- Modify:
  - `personal-site/index.html` and `main.js`: a new solo feature card after Traffic Watch, with en and zh strings for `ta.desc`, `ta.p1` to `ta.p3`, and the buttons. Bump `?v=`.
  - `personal-site/README.md` and `README.zh-CN.md`, only if they list projects.
  - `traffic-watch` (`/home/user/hop`) `README.md` and `README.zh-CN.md`: one line linking the question page.

- [ ] **Step 1:** Edit, then screenshot the personal site on desktop and phone in both languages and check the new card. Expected: no console errors, and the card matches the others.
- [ ] **Step 2:** Commit in each repository as MARKYangL and push. Check that the Pages deployments succeed.
