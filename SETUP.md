# Setup

English | [简体中文](SETUP.zh-CN.md)

One-time steps for the account owner, about 15 minutes. After this, every push to `main` tests and deploys by itself.

## 1. GitHub

1. Create the public repository `MARKYangL/traffic-ask` and push this code to `main`.
2. **Settings > Pages > Build and deployment > Source: GitHub Actions.**

## 2. AWS (CloudShell, free)

1. Sign in to the AWS console, choose the **US West (Oregon) us-west-2** region, and open **CloudShell** (the `>_` icon at the top).
2. Run:
   ```bash
   git clone https://github.com/MARKYangL/traffic-ask.git && bash traffic-ask/scripts/bootstrap.sh
   ```
3. The script first checks how much of the free allowances the account already uses (DynamoDB capacity, alarms, budgets). If this project would push anything past its free amount, it stops and says why, and nothing is created.
4. At the end it prints two lines, `AWS_DEPLOY_ROLE=…` and `TF_STATE_BUCKET=…`. Keep them for step 4.

## 3. Gemini (Google AI Studio)

1. Open [Google AI Studio](https://aistudio.google.com/), sign in with any Google account, and choose **Get API key > Create API key**.
2. **Do not set up billing.** Without billing, going over the free limit only returns an error, never a charge.
3. In AI Studio, look up the **daily request limit (RPD)** for the Flash-Lite model, and note the model name it shows.

## 4. Repository secrets and variables

In **Settings > Secrets and variables > Actions**:

| Name | Kind | Value |
|---|---|---|
| `AWS_DEPLOY_ROLE` | secret | from step 2 |
| `TF_STATE_BUCKET` | secret | from step 2 |
| `GEMINI_API_KEY` | secret | from step 3 |
| `ALERT_EMAIL` | secret | where alarms and the budget alert go (kept only as a secret) |
| `GEMINI_MODEL` | variable | the Flash-Lite model name from step 3 (default `gemini-flash-lite-latest`) |
| `DEPLOY` | variable | `true`: turns on automatic deploys (add it last) |
| `DAILY_MODEL_CALLS` | variable | the daily limit from step 3 minus 120, which leaves room for the weekly evaluation (default 200) |

## 5. First deploy

1. **Actions > deploy > Run workflow**, with **backfill** ticked, to load all Traffic Watch data.
2. AWS sends a **"Subscription Confirmation"** email to `ALERT_EMAIL`. Click the link, or alarms cannot reach you.
3. **Actions > eval > Run workflow** runs the evaluation once (23 questions, a few minutes).

## Checking it costs nothing

In the AWS console, **Billing > Bills** should show $0.00 for the month (or a fraction of a cent for the S3 state file). The budget emails `ALERT_EMAIL` if spending ever passes $1.
