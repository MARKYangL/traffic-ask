import type { Model, Turn, TurnRequest } from "./model.js";

/** A scripted model for tests: returns the turns in order and keeps every request. */
export class FakeModel implements Model {
  requests: TurnRequest[] = [];
  constructor(private script: (Turn | Error)[]) {}
  async turn(req: TurnRequest): Promise<Turn> {
    this.requests.push(structuredClone(req));
    const next = this.script.shift();
    if (!next) throw new Error("FakeModel: script exhausted");
    if (next instanceof Error) throw next;
    return next;
  }
}
