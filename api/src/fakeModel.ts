import { ModelError, type Model, type Turn, type TurnRequest } from "./model.js";

/** A scripted model for tests: returns the turns in order and keeps every request. With delayMs,
 *  each turn takes that long, and fails as a timeout when the request allows less. */
export class FakeModel implements Model {
  requests: TurnRequest[] = [];
  constructor(private script: (Turn | Error)[], private delayMs = 0) {}
  async turn(req: TurnRequest): Promise<Turn> {
    this.requests.push(structuredClone(req));
    if (this.delayMs) {
      if (req.timeoutMs !== undefined && req.timeoutMs < this.delayMs) {
        await new Promise((r) => setTimeout(r, Math.max(0, req.timeoutMs!)));
        throw new ModelError("timed out", true);
      }
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    const next = this.script.shift();
    if (!next) throw new Error("FakeModel: script exhausted");
    if (next instanceof Error) throw next;
    return next;
  }
}
