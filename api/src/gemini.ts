import { ApiError, GoogleGenAI } from "@google/genai";
import { ModelError, QuotaError, type Model, type Msg, type Turn, type TurnRequest } from "./model.js";

export const TIMEOUT_MS = 20_000;

type Client = { models: { generateContent(req: any): Promise<any> } };

function contents(messages: Msg[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "user") return { role: "user", parts: [{ text: m.text }] };
    if (m.role === "tool") return { role: "user", parts: m.results.map((r) => ({ functionResponse: { name: r.tool, response: r.ok ? { result: r.data } : { error: r.error } } })) };
    if ("calls" in m) return m.raw ?? { role: "model", parts: m.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) };
    return { role: "model", parts: [{ text: m.text }] };
  });
}

export class GeminiModel implements Model {
  private client: Client;
  constructor(apiKey: string, private modelId: string, client?: Client) {
    this.client = client ?? (new GoogleGenAI({ apiKey }) as unknown as Client);
  }

  async turn(req: TurnRequest): Promise<Turn> {
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort.abort(); }, TIMEOUT_MS);
    let res: any;
    try {
      res = await this.client.models.generateContent({
        model: this.modelId,
        contents: contents(req.messages),
        config: {
          systemInstruction: req.system,
          tools: req.tools.length ? [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] : undefined,
          temperature: 0,
          abortSignal: abort.signal,
        },
      });
    } catch (e) {
      if (timedOut) throw new ModelError(`model call timed out after ${TIMEOUT_MS / 1000} s`);
      const msg = e instanceof Error ? e.message : String(e);
      if ((e instanceof ApiError && e.status === 429) || /RESOURCE_EXHAUSTED/.test(msg)) throw new QuotaError(msg);
      throw new ModelError(msg);
    } finally {
      clearTimeout(timer);
    }
    const content = res?.candidates?.[0]?.content;
    const calls = res?.functionCalls as { name?: string; args?: Record<string, unknown> }[] | undefined;
    if (calls?.length) return { calls: calls.map((c) => ({ name: c.name ?? "", args: c.args ?? {} })), raw: content };
    const text = typeof res?.text === "string" ? res.text.trim() : "";
    if (!text) throw new ModelError("the model returned nothing");
    return { text };
  }
}
