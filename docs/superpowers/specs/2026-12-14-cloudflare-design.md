# Traffic Ask on Cloudflare: design change

Amends `2026-12-12-traffic-ask-design.md`. Everything there stands except where to run the back end.

## Why

The owner's AWS account is closed, and AWS (like Google Cloud and Azure) requires a payment card to
open or reopen one. The owner does not want to give a card. Cloudflare's free plan needs no card and
cannot bill: past a free limit, requests fail. It has everything the back end needs. The owner knows
neither platform well, so AWS's name on the resume is not a reason to stay.

## What changes

| Part | Before (AWS) | Now (Cloudflare free plan) |
|---|---|---|
| Back end | Lambda + function URL | one Worker (`fetch` for the API, `scheduled` for the hourly sync) |
| Database | DynamoDB, provisioned 5/5 | D1 (SQLite): tables `records`, `cameras`, `usage`, `inflight` |
| Hourly sync | EventBridge Scheduler | a Cron Trigger (`17 * * * *`), recent days only |
| Full reload | ingest Lambda in resumable pieces | a GitHub Actions job that reads Traffic Watch's files and writes them with `wrangler d1 execute` (no public write endpoint) |
| Secret | SSM parameter | Worker secret `GEMINI_API_KEY` |
| Infrastructure | Terraform, S3 state, OIDC role, bootstrap script | `wrangler.toml` and SQL migrations in the repository; GitHub Actions deploys with a Cloudflare API token |
| Monitoring | CloudWatch alarms + SNS, $1 budget | Workers logs (free; the Worker's own lines only, not request metadata) and a daily GitHub Actions health check that fails, and so emails the owner through GitHub's own notifications, when the API is down or its data is more than 6 hours behind Traffic Watch's (both copy at :17, so 1–2 hours is normal; compared with Traffic Watch rather than the clock because Traffic Watch itself skips hours). No budget: nothing can be billed |

## Free-plan limits and how the design meets them

- **10 ms of CPU per request and per cron run.** Waiting for Gemini or D1 does not count, but
  parsing, statistics and JSON do. The statistics work on at most a few thousand records (92 days,
  hourly), and the cron run parses only 3 small day files. A test measures CPU-heavy paths in Node
  and keeps them well under 10 ms; the full reload runs in GitHub Actions, not in the Worker.
- **50 outbound requests per invocation** (D1 and other Cloudflare services count separately).
  One question makes at most 5 Gemini calls; the cron run fetches at most 5 files.
- **100,000 requests a day; D1 5 GB, 5 million rows read a day.** Public GET ranges stay at 31
  days with a 5-minute cache, as before.
- **5 cron triggers per account:** this uses 1.

## What stays

Statistics, the six tools, the ask loop (4 tool rounds, 6 calls a turn, 25 s deadline), the Gemini
adapter and its rate/quota handling, the daily cap on model calls and the in-flight limit (now SQL
in D1), privacy (no question text in logs), the evaluation, the page, both READMEs and SETUP.

## Owner's steps (replacing the AWS ones)

1. Sign up for Cloudflare (email only, no card).
2. Create an API token from the "Edit Cloudflare Workers" template, with D1 edit added.
3. Add the GitHub secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `GEMINI_API_KEY`,
   then set `DEPLOY=true`.
