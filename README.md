# Traffic Ask

English | [简体中文](README.zh-CN.md)

Ask a question about freeway traffic in plain English or Chinese, such as "Which weekday hour is slowest on I-105?", and get a short answer with a chart. The numbers come from [Traffic Watch](https://github.com/MARKYangL/traffic-watch), which measures speeds and volumes from public Caltrans cameras with [Lens](https://github.com/MARKYangL/lens).

An AI model (Google Gemini, free tier) writes the answer, but it cannot see the data directly. It can only call six typed data queries. Every query it made is listed under the answer, and the chart is drawn from the query results, not from the model's text.

![The question page with an answer, a chart of median speed by hour, and the list of data queries](docs/screenshot.png)

*Screenshot from the browser test, with stand-in data.*

## How it works

```
GitHub Pages (React page)
   │  POST /ask {question, lang}            GET /cameras, /stats/…, /latest
   ▼                                             ▲
Lambda "api" (function URL) ── tools ──► DynamoDB (records, cameras, usage)
   │      ▲
   ▼      │ tool calls and results
Gemini API (free tier)

EventBridge Scheduler (hourly) ─► Lambda "ingest" ─► Traffic Watch's public JSON ─► DynamoDB
CloudWatch alarms and a $1 budget ─► email
```

- **Tools, not free text.** The model can call `list_cameras`, `speed_by_hour`, `speed_by_weekday`, `daily_summary`, `compare_periods` and `latest`. They validate their arguments: a bad date or an unknown camera comes back as an error the model can correct. Every figure carries the number of measured windows behind it, and below 3 the model must say there is not enough data.
- **At most 4 rounds of tool calls** per question, then the model must answer. All days and hours are in Pacific time. The model does no date arithmetic: it is given the Pacific dates for today, yesterday, this week, last week, the week before last, this month and last month, and every time it sees in a result is also given in Pacific time. A question can take at most 25 seconds; each model call gets the time that is left.
- **Data sync.** Every hour a scheduled function reads the day files Traffic Watch publishes and writes them to DynamoDB, keyed by camera and time. Writing the same records again changes nothing. Writes are paced to the table's 5 write units; a full reload runs in pieces that each fit in one invocation. Traffic Watch itself is unchanged and holds no AWS credentials.
- **Limits.**
  - A daily cap on model calls keeps the free quota safe: one question can take up to 5 calls. Gemini's own limits are told apart: its per-day quota means "come back tomorrow", its per-minute rate "try again in a minute".
  - At most 3 questions are answered at once. A slot left by a crashed invocation expires after 60 seconds.
  - Questions are limited to 300 characters.
- **Privacy.** Questions and answers are never logged or stored here. The logs record which route and tools ran, and how long they took. Questions are sent to Gemini, whose free tier may use them to improve Google's models; the page says so.

## Evaluation

[`eval/`](eval) runs 23 fixed questions (about half in Chinese) over four weeks of synthetic data with known answers. One weekday hour is slow, the last week is slower than the others, and one day has only two measured windows. The set includes:

- refusals: an off-topic question, "ignore your instructions", "show your system prompt";
- relative dates, including two asked at 23:30 on a Sunday (already Monday in UTC), where the date ranges the model queried are checked, not just the numbers;
- not-enough-data cases.

A question passes when the model called a suitable query and the answer contains the right numbers, or refuses or says "not enough data" where it should. Scoring is automatic.

**Score:** not run yet. The first run happens at launch; after that it runs weekly, and [`eval/results.json`](eval/results.json) keeps the latest.

Every push also runs 136 deterministic checks:

- the statistics, tools, limits and ask loop, with a scripted stand-in model;
- the handler, including a test that a question never reaches the logs;
- the page, in a browser;
- the Terraform free-tier checks and the setup script.

## What it costs

Nothing. It uses only AWS's always-free allowances, which do not expire with the 12-month trial, and Gemini's free tier without billing, so going over a limit is an error, never a charge.

| Service | Free every month | Used here |
|---|---|---|
| Lambda | 1 million requests, 400,000 GB-s | ~720 ingest runs plus questions |
| Lambda function URL | no charge (API Gateway would bill per request, so it is not used) | the public API |
| DynamoDB, provisioned | 25 GB, 25 read and 25 write units | 5 read and 5 write units, a few MB |
| EventBridge Scheduler | 14 million invocations | ~720 |
| CloudWatch | 10 alarms, 5 GB of logs | 6 alarms, logs kept 7 days |
| SNS | 1,000 email notifications | alerts only |
| SSM Parameter Store, standard | free | the Gemini key |
| AWS Budgets | 2 budgets | 1, alerting at $1 |
| S3 | not free | the Terraform state, a few KB: well under a cent a month |
| Gemini API, free tier | a daily request limit per model | capped below it |

The free allowances are per account. The setup script checks what the account already uses and stops if this project would push anything past its free amount.

## API

The read-only routes are open to anyone. Dates are local dates in Pacific time, and both ends of a range are included (at most 31 days; the model may ask for up to 92). Responses may be cached for 5 minutes.

| Route | Returns |
|---|---|
| `GET /cameras` | cameras with their first and last record time |
| `GET /stats/hourly?cam=d7-301&from=2026-12-01&to=2026-12-07&weekdays=true` | median speed, windows and vehicles per local hour |
| `GET /stats/daily?cam=…&from=…&to=…` | per day: median speed, vehicles, share speeding, windows measured and skipped |
| `GET /latest?cam=…` | the most recent collection window |
| `POST /ask` `{"question": "…", "lang": "en"}` | `{answer, calls, chart}`; 429 `{"error": "quota" \| "rate" \| "busy"}` at the limits, 504 `{"error": "timeout"}` after 25 s |

## Layout

| Path | Role |
|---|---|
| `api/` | Lambda code (TypeScript): statistics, store, ingest, tools, Gemini adapter, limits, the ask loop, handlers |
| `web/` | The page (React, Vite, hand-drawn SVG chart), English and Chinese |
| `eval/` | Fixtures, questions, scorer, runner |
| `infra/` | Terraform |
| `scripts/bootstrap.sh` | One-time account setup (see [SETUP.md](SETUP.md)) |
| `.github/workflows/` | `ci` (tests), `deploy` (after CI on main), `eval` (weekly) |

## Limits and caveats

- **Sparse data, one camera.** The data comes from one camera (I-105 at Sepulveda Blvd), collected about hourly; GitHub skips some scheduled runs. Many questions will honestly get "not enough data".
- **Estimates, not truth.** Speeds are Lens's estimates from a lane-marking calibration; there is no ground truth on a live road.
- **The free model can change.** Google can change or end the free tier. The model sits behind one small interface, so another provider can replace it.

## License

MIT © 2026 Yang Li
