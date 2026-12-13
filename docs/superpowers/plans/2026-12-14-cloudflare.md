# Traffic Ask on Cloudflare Implementation Plan

**Goal:** Move the back end from AWS to Cloudflare's free plan (a Worker, D1, a Cron Trigger), keeping the API, the ask loop, the page and the evaluation as they are.

**Spec:** `docs/superpowers/specs/2026-12-14-cloudflare-design.md` (amends `2026-12-12-traffic-ask-design.md`)

## Global Constraints

- Cloudflare free plan only: no card, nothing billable. 10 ms CPU per request and per cron run; 50 outbound requests per invocation; 1 cron trigger.
- No public endpoint writes records: the full reload runs in GitHub Actions through `wrangler d1 execute`.
- All earlier constraints of the AWS plan that are not about AWS still hold (Pacific time, limits, privacy, owner's rules on READMEs, commits and contact details).

## Tasks

### C1: D1 store and usage limits
- Create `migrations/0001_init.sql`: tables `records(cam, t, body, PRIMARY KEY(cam, t))`, `cameras(id PRIMARY KEY, body)`, `usage(day PRIMARY KEY, calls)`, `inflight(day, id, started, PRIMARY KEY(day, id))`.
- Create `api/src/d1Store.ts`: `D1Store implements Store`, with `D1Counter implements CounterStore`, over a minimal `D1Like` interface (`prepare(sql).bind(...).all()/first()/run()`, `batch(stmts)`).
  - `takeCall`: `INSERT ... ON CONFLICT(day) DO UPDATE SET calls = calls + 1 WHERE calls < ?cap RETURNING calls`; it returns false when nothing comes back.
  - `enter`: delete this day's stale rows, then insert only while the live count is under `max`, in one statement.
  - `leave`: delete the row.
- Tests: `api/test/d1Store.test.ts`, run against `node:sqlite` behind a `D1Like` adapter (`api/test/sqliteD1.ts`). Behaviour matches the memory store's tests: round trip, idempotent writes, camera first/last, the cap, the in-flight limit, stale slots.
- Delete `dynamoStore.ts`, the DynamoDB counter in `limits.ts`, and their tests and dependencies.

### C2: The Worker
- Create `api/src/worker.ts`:
  - `fetch(request, env)` converts the Request into the handler's event and calls `makeHandler` with a `D1Store` and `GeminiModel(env.GEMINI_API_KEY, env.GEMINI_MODEL)`.
  - `scheduled(event, env)` runs `ingest(...)` for the recent days.
- `loadConfig` reads `env` (no `TABLE`/`GEMINI_KEY_PARAM`).
- Delete the Lambda entry points.
- Tests: `api/test/worker.test.ts`. Request → response for `/ask` and `/cameras`, the scheduled run writes records, and CPU: a 92-day `speed_by_hour` over 2,208 records plus JSON encoding stays under 5 ms on this machine.
- Build: `api/build.mjs` bundles `dist/worker.mjs` for the Workers runtime.

### C3: Full reload from GitHub Actions
- Create `scripts/reload.mjs <outfile.sql> [--from YYYY-MM-DD]`. It fetches the Traffic Watch summary and day files and writes `INSERT OR REPLACE` statements in chunks, quoting values safely.
- Tests: `scripts/test/reload.test.mjs`. Run against local fixture files, the SQL loads into `node:sqlite` with the migration and yields the records, and quotes in names are escaped.

### C4: Configuration, workflows, documentation
- Create `wrangler.toml`: the D1 binding `DB`, `[triggers] crons = ["17 * * * *"]`, and vars `GEMINI_MODEL`, `DAILY_MODEL_CALLS`, `ALLOW_ORIGIN`.
- Delete `infra/` and `scripts/bootstrap.sh` with their tests.
- Workflows:
  - `ci`: tests, typecheck, build, browser e2e, `wrangler deploy --dry-run`.
  - `deploy`: runs when `vars.DEPLOY == 'true'`. It creates the D1 database if missing, applies migrations, sets the secret, deploys, optionally reloads, then builds and publishes Pages.
  - `health`: runs daily. It fails when `/cameras` errors or the latest record is over 24 h old.
- READMEs (en/zh): architecture, the cost table (Cloudflare free limits), the API (unchanged), layout.
- SETUP (en/zh): the Cloudflare account, the token with the exact permissions, the secrets, `DEPLOY=true`.
