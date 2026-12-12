# Traffic Ask: design

Ask a question about freeway traffic in plain English or Chinese ("Which weekday hour is
slowest on I-105?") and get an answer with a chart, computed from the speeds and volumes
that Traffic Watch measures. One project that shows an AI feature (a model that calls typed
data tools), a back end and a front end, running on AWS at no cost.

## Intent

The owner is job hunting for full-stack and cloud roles. Their own projects (Lens, Traffic
Watch) show front end, graphics, automation and testing, but nothing of the back end, the
database and AWS work that their resume claims, and nothing of building with large language
models, which employers now ask about. This project fills those gaps in one piece that a
recruiter can open, use and read.

Success: a public page anyone can use; a repository whose README explains the architecture,
the trade-offs and how it costs nothing; the system keeps working unattended for months,
since nobody knows when a recruiter will look.

## Goals

- A public web page: type a question, get a short answer, a chart and the list of data
  queries the model made (transparent, not a black box). English and Chinese.
- A back end on AWS that the page calls: a question endpoint that runs the model with tools,
  and read-only data endpoints (documented) that anyone can call directly.
- The model never invents numbers: it can only answer from tool results, and the chart is
  drawn from the tool results, not from the model's text.
- An evaluation suite: fixed questions over fixed data with known answers, scored
  automatically, with the score in the README.
- Infrastructure as code (Terraform), deployment by GitHub Actions, monitoring and alerts.
- Zero monthly cost, and it says how.

## Non-goals

- No accounts, no saved conversations, no follow-up questions in the first version (each
  question stands alone).
- No new measurements: the data is what Traffic Watch already publishes.
- No general chat: questions off the topic of the traffic data get a polite refusal.

## Anti-goals (failure even if it works)

- **Any charge** on the AWS account or the Gemini account. Every service used must sit in a
  free allowance that does not expire, and a budget alert catches anything else.
- **A wrong number stated with confidence.** A short honest "not enough data" beats a
  plausible guess.
- **Collecting visitors' data.** The text of questions is not stored or logged; nothing that
  identifies a visitor is kept.
- **A public endpoint that writes.** Visitors cannot change stored data. (The only write a
  visitor causes is an anonymous daily usage counter.)

## Constraints

- **AWS account:** the owner's existing account, whose 12-month free trial has ended. Only
  "always free" allowances apply, so the design uses only these:
  - Lambda: 1 million requests and 400,000 GB-seconds a month.
  - DynamoDB: 25 GB and 25 read plus 25 write capacity units, **provisioned mode only**
    (on-demand mode is billed per request and is not free).
  - CloudWatch: basic metrics, 10 alarms, 5 GB of logs a month.
  - SNS: 1,000 email notifications a month.
  - EventBridge Scheduler, and AWS Budgets (two budgets free).

  Not used because they bill from the first request: API Gateway (Lambda function URLs
  instead), EC2, RDS, NAT gateways. S3 holds only the Terraform state (a few kilobytes,
  well under a cent a month); this is the one known non-zero item and the README says so.
- **Gemini:** the free tier of the Gemini API, with no billing set up on the project, so
  going over a limit returns an error (HTTP 429) and never a charge. Free-tier inputs may be
  used by Google to improve its models; the questions are about public traffic data and the
  page says so. The free limits can change at any time and have been cut before (late 2025,
  community reports: Flash from 250 to 20 requests a day; Flash-Lite kept a much higher
  limit). So the project uses a **Flash-Lite** model, reads the key's real daily limit in
  AI Studio at setup, and sets its own cap below it (see Limits). The model is behind one
  interface so another provider (for example Cloudflare's free Workers AI) can replace it;
  only the interface is built now, not the second provider.
- **Data:** Traffic Watch publishes static JSON on GitHub Pages:
  `https://markyangl.github.io/traffic-watch/data/summary.json` and
  `data/days/YYYY-MM-DD.json` (an array of records: `t`, `cam`, `status`, `reason`,
  `seconds`, `tracks`, `vehicles`, `speedMph {p10,p50,p90,mean}`, `speeding`,
  `postedMph`, `flags`, `detector`, `calibration`). Collection runs about hourly but GitHub
  skips runs, so data is sparse; today there is one camera (d7-301, I-105 at Sepulveda Blvd).
  Answers must cope with gaps and say how much data stands behind them.
- **Owner's rules** (apply to this repository as to their others): README.md in English and
  README.zh-CN.md in Chinese, linking each other and updated together; code comments,
  design docs and commit messages in English; commits authored as the owner
  (MARKYangL), with no AI attribution anywhere; LinkedIn is the only contact; no email,
  phone or exact city.

## Approaches considered

Where the model runs was the open question:

1. **Back end calls the Gemini API free tier** (chosen). Strong model, good tool calling,
   closest to how companies build these features; no charge without billing. Risk: Google
   changes the free tier. Mitigated by a provider interface and a daily cap.
2. Cloudflare Workers AI free allowance. Also never bills on the free plan, but smaller
   models answer worse, and it splits the project over two clouds. Kept as the fallback.
3. A small model in the visitor's browser (WebGPU). No server cost at all, but about a
   gigabyte to download, poor on phones, weak tool calling, and it leaves the back end thin.

The owner chose 1.

## How it works

```
GitHub Pages (static page, React)
   │  POST /ask {question, lang}            GET /cameras, /stats ...
   ▼                                             ▲
Lambda "api" (function URL) ── tools ──► DynamoDB "records" (read)
   │      ▲
   ▼      │ tool calls / results
Gemini API (free tier)

EventBridge Scheduler (hourly) ─► Lambda "ingest" ─► reads Traffic Watch JSON ─► DynamoDB (upsert)
CloudWatch alarms ─► SNS email to the owner;  AWS Budget $1 ─► email
```

### Data and ingest

- A scheduled Lambda (`ingest`), hourly via EventBridge Scheduler, reads `summary.json`
  and the day files for the last 3 days (to pick up late or rewritten days) and writes the
  records to DynamoDB. Writes are idempotent (the key is the record's identity), so
  re-reading a day changes nothing. A one-off backfill (same code, all days listed in
  `summary.days`) loads the history.
- Traffic Watch is not changed and holds no AWS credentials: the data flows one way, by
  reading its public files.
- Table `records`: partition key `cam`, sort key `t` (ISO time). Every query the tools need
  is "one camera, a time range", so a single query per tool call is enough and no secondary
  index is needed. The table also keeps a small item per camera (name, route, posted limit)
  from Lens's `cameras.json`, refreshed by `ingest`.
- The usage counter lives in the same table under a reserved partition key, with a TTL so
  old days disappear.

### Tools the model can call

Typed, validated functions; the model cannot run arbitrary queries. All times are read and
reported in Pacific time (`America/Los_Angeles`); the current date and time are given to the
model in its instructions so "this week" and "yesterday" resolve.

- `list_cameras()` → id, name, route, direction, posted limit, first and last record time.
- `speed_by_hour(cam, from, to, weekdays?)` → for each local hour: median of the windows'
  median speed, number of windows, vehicles.
- `speed_by_weekday(cam, from, to)` → the same per weekday.
- `daily_summary(cam, from, to)` → per local day: median speed, vehicles, share over the
  threshold, windows measured and skipped (with reasons).
- `compare_periods(cam, a: {from,to}, b: {from,to})` → median speed, vehicles and share
  speeding for each period, with the number of windows behind each.
- `latest(cam)` → the most recent window and its status.

Each result carries the number of measured windows behind every figure. Flagged windows
(`few-vehicles`, `implausible`, as Traffic Watch defines them) are left out of speeds, as on
the Traffic Watch dashboard.

### The question endpoint

- `POST /ask {question, lang: "en"|"zh"}`. The Lambda runs a loop: send the question, the
  instructions and the tool declarations to Gemini; run any tool calls it asks for; send the
  results back; repeat up to 4 rounds; return `{answer, calls: [{tool, args, result}], chart}`.
- **Chart:** chosen from the last tool result by type (hourly or weekday bars, daily line,
  comparison pair) and drawn from that result's numbers.
- **Instructions to the model:** answer only from tool results; quote numbers as returned;
  always say how many windows a figure rests on; below 3 measured windows, say there is not
  enough data; refuse questions that are not about this traffic data; answer in the
  question's language.
- **Limits:** a global daily cap on **Gemini calls** (not questions: one question can take
  up to 5 calls), counted in DynamoDB. It is a setting, set at deploy to the key's daily
  limit minus a margin for the weekly evaluation (about 100 calls). Question length up to
  300 characters. Bursts are limited in code (at most 3 questions in flight, tracked with a
  conditional update on the same counter item), not with Lambda reserved concurrency,
  which accounts with a low concurrency quota cannot set; the read-only data endpoints are
  not limited this way. Gemini's own 429 shows as "today's free quota is used up, try
  tomorrow". CORS on the function URL allows only the page's origin (direct API use stays
  possible for the read-only data endpoints, which need no model).
- **Logging:** tool names, arguments, timings, token counts and errors; never the question
  or answer text. Log retention 7 days.

### Read-only data API

`GET /cameras`, `GET /stats/hourly?cam=&from=&to=`, `GET /stats/daily?...`, `GET /latest?cam=`:
the same functions as the tools, documented in the README, so the back end stands on its own
and the tools are tested through it.

### Front end

- A single page (React, TypeScript, Vite) on GitHub Pages, styled like Traffic Watch (same
  look and charting approach: hand-drawn SVG), English and Chinese with the same
  `EN | 中` switch.
- A question box with a few example questions to tap; the answer; the chart; a "how this
  was answered" panel listing the tool calls with their arguments and a short result
  summary; a footer line on data source, the free model and the daily limit.
- States: loading (with which tool is running if available), quota used up, error,
  not-enough-data.

### Evaluation

- A fixture dataset (a few weeks of synthetic records for one camera, with known patterns,
  for example a clear slow hour) and about 20 questions in English and Chinese with
  expected tool choices and expected numbers.
- Scored automatically: did the model call a suitable tool with sensible arguments, and do
  the numbers in the answer match the expected values (within rounding)? Also refusal cases
  (off-topic, not enough data).
- Run by hand or weekly in GitHub Actions against the real Gemini free tier (it spends free
  quota, so not on every push); the latest score and date go in the README.
- Ordinary CI (every push) runs unit tests with a fake model that returns scripted tool
  calls, so the loop, the tools and the chart choice are tested deterministically.

### Infrastructure and operations

- Region: `us-west-2` (builder's call; nothing depends on it).
- The always-free allowances are per account, shared with anything already there. The
  bootstrap script first lists existing DynamoDB tables and their capacity, CloudWatch
  alarms, budgets and the Lambda concurrency quota, and stops with an explanation if this
  project would push any of them past its free amount (it needs 5 read and 5 write
  capacity units, 6 alarms and 1 budget).
- Terraform for everything: table, both Lambdas, the function URL, scheduler, alarms, SNS
  topic and subscription, budget, IAM roles, the GitHub deploy role, the Gemini key's
  parameter. State in an S3 bucket.
- **One-time steps for the owner** (they cannot be done from here):
  1. In AWS CloudShell (free), run a short bootstrap script from the repository that
     creates the state bucket and the GitHub OIDC deploy role.
  2. Create a Gemini API key in Google AI Studio without setting up billing, and add it
     as a GitHub Actions secret; the deploy writes it to SSM Parameter Store (standard
     tier, free) and the Lambda reads it at cold start.
  3. Confirm the SNS subscription email.
- GitHub Actions: on push to main, test, build, `terraform plan` and `apply`, deploy the
  page to Pages. Authentication by OIDC, no stored AWS keys.
- Alarms (email): Lambda errors, throttles, ingest not having run for 6 hours, Gemini
  failures above a threshold; budget alert at $1 actual spend.

### Repository

- New public repository `traffic-ask` (name: builder's proposal, owner may rename).
  Layout: `api/` (Lambda code, TypeScript, Node.js 22), `web/` (page), `infra/`
  (Terraform), `eval/` (fixtures, questions, scorer), `scripts/bootstrap.sh`.
- README in English and Chinese: what it is, architecture diagram, the zero-cost table
  (each service, its free allowance, expected monthly use), evaluation score, the one-time
  setup, limits and honest caveats (free model terms, sparse data, one camera).
- Last task of the same plan, once the page is live: a card on the personal site (both
  languages, both READMEs where they describe the projects) and a link from Traffic
  Watch's READMEs.

## Left to the builder

Library choices within the stack named above (the Gemini SDK, the test runner, the Terraform
module structure), exact schema of tool results, chart styling details, the wording of the
model's instructions, the fixture dataset's contents, how the bootstrap script is written,
and the exact alarm thresholds.
