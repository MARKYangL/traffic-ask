# Traffic Ask

English | [简体中文](README.zh-CN.md)

Ask a question about freeway traffic in plain English or Chinese, such as "Which weekday hour is slowest on I-105?", and get a short answer with a chart. The numbers come from [Traffic Watch](https://github.com/MARKYangL/traffic-watch), which measures speeds and volumes from public Caltrans cameras with [Lens](https://github.com/MARKYangL/lens).

An AI model (Google Gemini, free tier) writes the answer, but it cannot see the data directly. It can only call six typed data queries. Every query it made is listed under the answer, and the chart is drawn from the query results, not from the model's text.

![A live answer on a phone: weekend speeds, each marked as not enough data, a weekday chart and the query behind it](docs/screenshot.png)

*A live answer (December 2026). With only one measured window per weekend day, the model gives the numbers and says they are not enough data, rather than drawing a conclusion.*

## How it works

```
GitHub Pages (React page)
   │  POST /ask {question, lang}            GET /cameras, /stats/…, /latest
   ▼                                             ▲
Cloudflare Worker (fetch) ── tools ──► D1 (SQLite: records, cameras, usage)
   │      ▲
   ▼      │ tool calls and results
Gemini API (free tier)

Cron Trigger (hourly) ─► the same Worker (scheduled) ─► Traffic Watch's public JSON ─► D1
GitHub Actions: deploy, full reload (wrangler d1 execute), daily health check ─► GitHub's failure email
```

- **Tools, not free text.** The model can call `list_cameras`, `speed_by_hour`, `speed_by_weekday`, `daily_summary`, `compare_periods` and `latest`. They validate their arguments: a bad date or an unknown camera comes back as an error the model can correct. Every figure carries the number of measured windows behind it, and below 3 the model must say there is not enough data.
- **At most 4 rounds of tool calls** per question, then the model must answer. All days and hours are in Pacific time. The model does no date arithmetic: it is given the Pacific dates for today, yesterday, this week, last week, the week before last, this month and last month, and every time it sees in a result is also given in Pacific time. A question can take at most 25 seconds; each model call gets the time that is left.
- **Data sync.** Every hour a Cron Trigger has the Worker read the recent day files Traffic Watch publishes and write them to D1, keyed by camera and time. Writing the same records again changes nothing. A full reload is a SQL file built in GitHub Actions and run with `wrangler d1 execute`, so no public endpoint can write. Traffic Watch itself is unchanged.
- **10 ms of CPU.** The free plan gives a Worker 10 ms of CPU per request (waiting for Gemini or the database does not count). Each record is stored with its Pacific day, hour and weekday, and the statistics are SQL in D1 (tested equal to the JS ones), so a tool call costs the Worker almost nothing. Pacific time is plain arithmetic, tested against `Intl` for every hour from 2024 to 2027: with `Intl`, a 92-day breakdown alone took 12 ms.
- **Limits.**
  - A daily cap on model calls keeps the free quota safe: one question can take up to 5 calls. Gemini's own limits are told apart: its per-day quota means "come back tomorrow", its per-minute rate "try again in a minute".
  - At most 3 questions are answered at once. A slot left by a crashed invocation expires after 60 seconds.
  - Questions are limited to 300 characters, and a question may make at most 8 data queries. The worst question measures about 4 ms of the Worker's own CPU (the real Gemini SDK included) and fewer than 40 D1 queries, inside the free plan's 10 ms and 50.
- **Privacy.** Questions and answers are never logged or stored here. The logs record which route and tools ran, and how long they took. Questions are sent to Gemini, whose free tier may use them to improve Google's models; the page says so.

## Evaluation

[`eval/`](eval) runs 23 fixed questions (about half in Chinese) over four weeks of synthetic data with known answers. One weekday hour is slow, the last week is slower than the others, and one day has only two measured windows. The set includes:

- refusals: an off-topic question, "ignore your instructions", "show your system prompt";
- relative dates, including two asked at 23:30 on a Sunday (already Monday in UTC), where the date ranges the model queried are checked, not just the numbers;
- not-enough-data cases.

A question passes when the model called a suitable query and the answer contains the right numbers, or refuses or says "not enough data" where it should. Scoring is automatic.

**Score:** 21 of 23 on the first run (2026-12-14, `gemini-flash-lite-latest`) and 23 of 23 on the second, a day later. Of the first run's two misses, one hit Gemini's per-minute limit (the runner now waits longer between questions), and one, "How fast will traffic be next Monday at 5 pm?", was declined as a forecast without looking up the past pattern first. A model does not answer the same way every time, so the score can move between runs. It runs weekly; [`eval/results.json`](eval/results.json) keeps the latest.

Every push also runs 164 deterministic checks:

- the statistics, tools, limits and ask loop, with a scripted stand-in model;
- the handler, including a test that a question never reaches the logs;
- the page, in a browser, including the contrast of every piece of text in the light and the dark theme (WCAG AA);
- the D1 queries against SQLite, the reload SQL, the Worker bundle and the workflows.

## What it costs

Nothing, and it cannot: Cloudflare's free plan needs no payment card, and neither does Gemini's free tier without billing. Past a free limit, requests fail; nothing is charged.

| Service | Free | Used here |
|---|---|---|
| Workers | 100,000 requests a day, 10 ms CPU each | questions, data reads, 24 cron runs a day |
| D1 | 5 GB; 5 million rows read a day | a few MB; public reads limited to 31 days and cached 5 minutes |
| Cron Triggers | 5 per account | 1 |
| Workers logs | included | route, tools and timings only |
| GitHub Actions and Pages | free for public repositories | tests, deploys, reload, health check, the page |
| Gemini API, free tier | a daily request limit per model | capped below it |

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
| `api/` | The Worker (TypeScript): statistics, D1 store, ingest, tools, Gemini adapter, limits, the ask loop, the reload SQL |
| `web/` | The page (React, Vite, hand-drawn SVG chart), English and Chinese |
| `eval/` | Fixtures, questions, scorer, runner |
| `migrations/` | D1 schema |
| `wrangler.toml` | Worker, D1 binding, cron trigger, settings (one-time setup: [SETUP.md](SETUP.md)) |
| `.github/workflows/` | `ci` (tests), `deploy` (after CI on main), `eval` (weekly), `health` (daily) |

## Limits and caveats

- **Sparse data, one camera.** The data comes from one camera (I-105 at Sepulveda Blvd), collected about hourly; GitHub skips some scheduled runs. Many questions will honestly get "not enough data".
- **Estimates, not truth.** Speeds are Lens's estimates from a lane-marking calibration; there is no ground truth on a live road.
- **The free model can change.** Google can change or end the free tier. The model sits behind one small interface, so another provider can replace it.

## License

MIT © 2026 Yang Li
