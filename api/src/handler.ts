// The public API, behind a Lambda function URL. POST /ask runs the model; the GET routes are the
// same queries as the model's tools, open to anyone. Logs say which route and tools ran and how
// long it took, never what was asked or answered.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { ask, InputError, LimitError } from "./ask.js";
import { loadConfig, type Config } from "./config.js";
import { DynamoStore } from "./dynamoStore.js";
import { GeminiModel } from "./gemini.js";
import { ModelError, type Model } from "./model.js";
import { cachingCameras, type Store } from "./store.js";
import { runTool } from "./tools.js";

export type UrlEvent = {
  rawPath: string;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { requestId: string; http: { method: string } };
};
export type UrlResult = { statusCode: number; headers: Record<string, string>; body: string };
type Deps = { store: Store; model: () => Promise<Model>; config: Config; now?: () => Date };

const json = (statusCode: number, body: unknown, origin: string): UrlResult => ({
  statusCode, body: JSON.stringify(body),
  headers: { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type" },
});
/** Public reads: shorter ranges than the model may ask for, and cacheable for 5 minutes (data changes hourly). */
const GET_MAX_DAYS = 31;
const cached = (r: UrlResult): UrlResult => (r.statusCode === 200 ? { ...r, headers: { ...r.headers, "cache-control": "public, max-age=300" } } : r);

const GETS: Record<string, { tool: string; args: (q: Record<string, string | undefined>) => object }> = {
  "/stats/hourly": { tool: "speed_by_hour", args: (q) => ({ cam: q.cam, from: q.from, to: q.to, weekdays: q.weekdays === "true" }) },
  "/stats/daily": { tool: "daily_summary", args: (q) => ({ cam: q.cam, from: q.from, to: q.to }) },
  "/latest": { tool: "latest", args: (q) => ({ cam: q.cam }) },
};

export function makeHandler(deps: Deps) {
  const { config } = deps;
  const now = deps.now ?? (() => new Date());
  return async (event: UrlEvent): Promise<UrlResult> => {
    const method = event.requestContext.http.method, path = event.rawPath, route = `${method} ${path}`;
    const t0 = Date.now();
    const log: Record<string, unknown> = { route };
    const done = (r: UrlResult) => { console.log(JSON.stringify({ ...log, status: r.statusCode, ms: Date.now() - t0 })); return r; };
    const store = cachingCameras(deps.store);
    try {
      if (method === "OPTIONS") return done({ ...json(204, "", path === "/ask" ? config.allowOrigin : "*"), body: "" });
      if (method === "POST" && path === "/ask") {
        let body: { question?: unknown; lang?: unknown };
        try {
          const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "";
          body = JSON.parse(raw);
          if (!body || typeof body !== "object") throw new Error();
        } catch {
          return done(json(400, { error: "input", message: "body must be JSON: {question, lang}" }, config.allowOrigin));
        }
        try {
          const r = await ask({ question: String(body.question ?? ""), lang: body.lang === "zh" ? "zh" : "en" }, { model: await deps.model(), store, now: now(), cap: config.dailyCalls, id: event.requestContext.requestId });
          log.tools = r.calls.map((c) => c.tool);
          log.toolErrors = r.calls.filter((c) => !c.ok).length;
          return done(json(200, r, config.allowOrigin));
        } catch (e) {
          if (e instanceof InputError) return done(json(400, { error: "input", message: e.message }, config.allowOrigin));
          if (e instanceof LimitError) return done(json(429, { error: e.kind }, config.allowOrigin));
          if (e instanceof ModelError) {
            log.modelError = true;
            return done(e.timeout ? json(504, { error: "timeout" }, config.allowOrigin) : json(502, { error: "model" }, config.allowOrigin));
          }
          throw e;
        }
      }
      if (method === "GET" && path === "/cameras") return done(cached(json(200, { cameras: await store.cameras() }, "*")));
      const g = method === "GET" ? GETS[path] : undefined;
      if (g) {
        const r = await runTool(g.tool, g.args(event.queryStringParameters ?? {}), store, { maxDays: GET_MAX_DAYS });
        return done(r.ok ? cached(json(200, r.data, "*")) : json(400, { error: "input", message: r.error }, "*"));
      }
      return done(json(404, { error: "not found" }, "*"));
    } catch (e) {
      log.error = e instanceof Error ? e.name : "error";
      return done(json(500, { error: "internal" }, path === "/ask" ? config.allowOrigin : "*"));
    }
  };
}

/** The Lambda entry point: wiring from the environment, set up once per cold start. */
let live: ReturnType<typeof makeHandler> | null = null;
export const handler = async (event: UrlEvent): Promise<UrlResult> => {
  if (!live) {
    const config = loadConfig();
    const store = new DynamoStore(config.table, DynamoDBDocumentClient.from(new DynamoDBClient({})));
    let model: Model | null = null;
    live = makeHandler({
      store, config,
      model: async () => {
        if (!model) {
          const p = await new SSMClient({}).send(new GetParameterCommand({ Name: config.keyParam, WithDecryption: true }));
          model = new GeminiModel(p.Parameter?.Value ?? "", config.geminiModel);
        }
        return model;
      },
    });
  }
  return live(event);
};
