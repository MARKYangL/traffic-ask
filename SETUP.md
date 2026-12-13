# Setup

English | [简体中文](SETUP.zh-CN.md)

One-time steps for the owner, about 10 minutes. No payment card anywhere. After this, every push to `main` tests and deploys by itself.

## 1. GitHub Pages

In the repository, **Settings > Pages > Build and deployment > Source: GitHub Actions**.

## 2. Cloudflare (free plan, no card)

1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) with an email address and verify it.
2. Open **Workers & Pages** once. If it asks you to choose a `workers.dev` subdomain, choose one (the API will live at `traffic-ask.<subdomain>.workers.dev`).
3. Note your **Account ID**: it is on the right of the Workers & Pages overview (or in the address bar after `dash.cloudflare.com/`).
4. Create an API token: **My Profile > API Tokens > Create Token**, use the **Edit Cloudflare Workers** template, then **add** the permission **Account > D1 > Edit**. Under *Account Resources* choose your account. Create it and copy the token (it is shown once).

## 3. Gemini (Google AI Studio)

Create a key in [Google AI Studio](https://aistudio.google.com/) without setting up billing, and note the Flash-Lite model name and its daily request limit (RPD).

## 4. Repository secrets and variables

In **Settings > Secrets and variables > Actions**:

| Name | Kind | Value |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | the token from step 2 |
| `CLOUDFLARE_ACCOUNT_ID` | secret | the Account ID from step 2 |
| `GEMINI_API_KEY` | secret | the key from step 3 |
| `GEMINI_MODEL` | variable | the Flash-Lite model name from step 3 (default `gemini-flash-lite-latest`) |
| `DAILY_MODEL_CALLS` | variable | the daily limit from step 3 minus 120, which leaves room for the weekly evaluation (default 200) |
| `DEPLOY` | variable | `true`: turns on automatic deploys and the daily health check (add it last) |

## 5. First deploy

1. **Actions > deploy > Run workflow**, with **backfill** ticked: it creates the database, deploys the Worker and loads all Traffic Watch data.
2. **Actions > eval > Run workflow** runs the evaluation once (23 questions, a few minutes).

If the daily **health** check ever fails (the API is down, or its data has fallen behind Traffic Watch), GitHub emails you about the failed run.
