// The Cloudflare Worker: fetch serves the API (handler.ts), scheduled copies Traffic Watch's recent
// records every hour (ingest.ts). Bindings and settings come from wrangler.toml and Worker secrets.
import { D1Store, type D1Like } from "./d1Store.js";
import { GeminiModel } from "./gemini.js";
import { makeHandler, type UrlEvent } from "./handler.js";
import { httpJson, ingest, type FetchJson } from "./ingest.js";
import { loadConfig } from "./config.js";
import type { Model } from "./model.js";

export type Env = { DB: D1Like; GEMINI_API_KEY: string; GEMINI_MODEL?: string; DAILY_MODEL_CALLS: string; ALLOW_ORIGIN: string };
type Deps = { model?: (env: Env) => Model; fetchJson?: FetchJson; now?: () => Date };

async function toEvent(req: Request): Promise<UrlEvent> {
  const url = new URL(req.url);
  return {
    rawPath: url.pathname,
    queryStringParameters: Object.fromEntries(url.searchParams),
    body: req.method === "GET" || req.method === "OPTIONS" ? undefined : await req.text(),
    isBase64Encoded: false,
    requestContext: { requestId: crypto.randomUUID(), http: { method: req.method } },
  };
}

export function createWorker(deps: Deps = {}) {
  return {
    async fetch(req: Request, env: Env): Promise<Response> {
      const handler = makeHandler({
        store: new D1Store(env.DB),
        config: loadConfig(env),
        model: async () => (deps.model ? deps.model(env) : new GeminiModel(env.GEMINI_API_KEY, loadConfig(env).geminiModel)),
        now: deps.now,
      });
      const r = await handler(await toEvent(req));
      return new Response(r.statusCode === 204 ? null : r.body, { status: r.statusCode, headers: r.headers });
    },
    async scheduled(_event: { scheduledTime: number }, env: Env): Promise<void> {
      const r = await ingest(new D1Store(env.DB), deps.fetchJson ?? httpJson, { now: deps.now ? deps.now() : new Date() });
      console.log(JSON.stringify({ route: "scheduled", ...r }));
    },
  };
}

export default createWorker();
