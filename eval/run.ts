// Runs every evaluation question through the real ask loop and Gemini (free tier) over the fixtures,
// and writes eval/results.json. Needs GEMINI_API_KEY; GEMINI_MODEL picks the model.
import { readFileSync, writeFileSync } from "node:fs";
import { ask } from "../api/src/ask.js";
import { GeminiModel } from "../api/src/gemini.js";
import { MemoryStore } from "../api/src/memoryStore.js";
import { CAM, makeFixtures } from "./fixtures.js";
import { score, type Item } from "./score.js";

const key = process.env.GEMINI_API_KEY;
if (!key) throw new Error("GEMINI_API_KEY is not set");
const modelId = process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
const items = JSON.parse(readFileSync(new URL("./questions.json", import.meta.url), "utf8")) as Item[];
const model = new GeminiModel(key, modelId);
const out = [];
for (const item of items) {
  const store = new MemoryStore();
  await store.putCameras([CAM]);
  await store.putRecords(makeFixtures(1));
  let row;
  try {
    const r = await ask({ question: item.question, lang: item.lang }, { model, store, now: new Date(item.now), cap: 1000, id: item.id });
    const s = score(item, r);
    row = { id: item.id, pass: s.pass, reasons: s.reasons, tools: r.calls.map((c) => c.tool), answer: r.answer };
  } catch (e) {
    row = { id: item.id, pass: false, reasons: [`error: ${e instanceof Error ? e.message : e}`], tools: [], answer: "" };
  }
  out.push(row);
  console.log(`${row.pass ? "pass" : "FAIL"} ${item.id}${row.pass ? "" : ": " + row.reasons.join("; ")}`);
  await new Promise((r) => setTimeout(r, 15000)); // stay under the free tier's per-minute limit (one question can make 5 calls)
}
const passed = out.filter((r) => r.pass).length;
writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify({ date: new Date().toISOString().slice(0, 10), model: modelId, passed, total: out.length, items: out }, null, 1) + "\n");
console.log(`${passed}/${out.length} passed`);
