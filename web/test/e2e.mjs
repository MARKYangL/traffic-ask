// Browser check of the built page: node test/e2e.mjs after `VITE_API_URL=https://api.test npm run build`.
// Serves dist with vite preview; the API is answered by request routing, never reached.
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { lowContrast } from "./contrast.mjs";

const SHOTS = process.env.SHOTS; // directory for review screenshots (optional)
const PORT = 4181, ROOT = `http://127.0.0.1:${PORT}/`;
// in a process group of its own: npx starts vite as a child, which a plain kill would leave running
const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { stdio: "ignore", detached: true });
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };

const ANSWER = {
  answer: "Weekdays are slowest at 17:00: median 41 mph over 18 windows.",
  calls: [{ ok: true, tool: "speed_by_hour", args: { cam: "d7-301", from: "2026-11-02", to: "2026-11-29", weekdays: true }, data: { rows: Array.from({ length: 24 }, (_, h) => ({ hour: h, medianMph: h === 17 ? 41 : 62, windows: 18, vehicles: 500, enough: true })) } }],
  chart: { kind: "hours", points: Array.from({ length: 24 }, (_, h) => ({ label: String(h).padStart(2, "0"), value: h === 17 ? 41 : 62, windows: 18 })) },
};

try {
  for (let i = 0; i < 50; i++) { try { await fetch(ROOT); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const open = async (path, reply, viewport = { width: 1100, height: 900 }, scheme = "light") => {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, colorScheme: scheme });
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("https://api.test/**", async (r) => {
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204 });
      const [status, body] = reply(JSON.parse(r.request().postData() || "{}"));
      return r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto(ROOT + path);
    return { page, errors };
  };

  let { page, errors } = await open("?lang=en", (b) => [200, { ...ANSWER, _q: b.question }]);
  await page.fill("#q", "When is I-105 slowest on weekdays?");
  await page.click("button[type=submit]");
  await page.waitForSelector(".answer");
  check((await page.locator(".answer").textContent()).includes("17:00: median 41 mph"), "the answer appears");
  {
    const attr = (sel, name = "content") => page.locator(sel).first().getAttribute(name, { timeout: 1000 }).catch(() => null);
    const image = await attr('meta[property="og:image"]'), served = await page.request.get(ROOT + "og.png");
    check(image === "https://markyangl.github.io/traffic-ask/og.png" && served.ok() && served.headers()["content-type"] === "image/png" && (await attr('meta[property="og:title"]')) === "Traffic Ask · ask about freeway traffic" && (await attr('meta[name="twitter:card"]')) === "summary_large_image",
      `a shared link has a preview: title, description and a picture the site serves (${image}, ${served.headers()["content-type"]})`);
    check(/^data:image\/svg\+xml/.test((await attr('link[rel="icon"]', "href")) || "") && (await page.locator('meta[name="theme-color"]').count()) === 2, "the tab has an icon and the browser bar follows the theme");
  }
  check((await page.locator(".chart rect.bar").count()) === 24, "the chart draws the 24 hours");
  check((await page.locator(".chart rect.bar.low").count()) === 1, "the slowest hour stands out");
  check(/speed_by_hour/.test(await page.locator(".calls").textContent()) && /24 hours/.test(await page.locator(".calls").textContent()), "the calls panel lists the tool and a summary");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/answer-en.png`, fullPage: true });
  await page.click(".example >> nth=0");
  check((await page.inputValue("#q")).length > 10, "an example fills the box");
  check(errors.length === 0, `no console errors (${errors.join(" | ")})`);
  await page.close();

  for (const lang of ["en", "zh"]) {
    ({ page, errors } = await open(`?lang=${lang}`, () => [429, { error: "quota" }]));
    await page.fill("#q", "hi");
    await page.click("button[type=submit]");
    await page.waitForSelector(".notice");
    const txt = await page.locator(".notice").textContent();
    check(lang === "en" ? /free quota/.test(txt) : /免费额度/.test(txt), `quota message in ${lang}`);
    await page.close();
  }
  ({ page, errors } = await open("?lang=en", () => [429, { error: "busy" }]));
  await page.fill("#q", "hi"); await page.click("button[type=submit]"); await page.waitForSelector(".notice");
  check(/busy/i.test(await page.locator(".notice").textContent()), "busy message");
  await page.close();
  for (const [lang, re] of [["en", /minute/], ["zh", /一分钟/]]) {
    ({ page, errors } = await open(`?lang=${lang}`, () => [429, { error: "rate" }]));
    await page.fill("#q", "hi"); await page.click("button[type=submit]"); await page.waitForSelector(".notice");
    check(re.test(await page.locator(".notice").textContent()), `a per-minute limit says to wait a minute (${lang})`);
    await page.close();
  }
  ({ page, errors } = await open("?lang=en", () => [504, { error: "timeout" }]));
  await page.fill("#q", "hi"); await page.click("button[type=submit]"); await page.waitForSelector(".notice");
  check(/too long/i.test(await page.locator(".notice").textContent()), "a question that took too long says so");
  await page.close();
  ({ page, errors } = await open("?lang=en", () => [502, { error: "model" }]));
  await page.fill("#q", "hi"); await page.click("button[type=submit]"); await page.waitForSelector(".notice");
  check(/went wrong|try again/i.test(await page.locator(".notice").textContent()), "error message");
  await page.close();

  ({ page, errors } = await open("?lang=zh", () => [400, { error: "input", code: "too_long", message: "questions are at most 300 characters" }]));
  await page.fill("#q", "hi"); await page.click("button[type=submit]"); await page.waitForSelector(".notice");
  check(/300 个字/.test(await page.locator(".notice").textContent()), "input errors are shown in the page's language");
  await page.close();
  const WEEK = { ...ANSWER, chart: { kind: "weekdays", points: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, value: 60 + i, windows: 5 })) } };
  ({ page, errors } = await open("?lang=zh", () => [200, WEEK]));
  await page.fill("#q", "hi"); await page.click("button[type=submit]"); await page.waitForSelector(".chart");
  check(/周一[\s\S]*周日/.test(await page.locator(".chart svg").textContent()), "weekday labels are translated");
  await page.close();
  ({ page, errors } = await open("?lang=en", () => [200, ANSWER]));
  await page.click(".lang");
  check((await page.locator("button[type=submit]").textContent()).includes("提问"), "the language switch changes the strings");
  check(await page.evaluate(() => document.documentElement.lang) === "zh-CN", "and the document language");
  await page.close();

  // every piece of text keeps WCAG AA contrast, in the light and the dark theme
  const FAILED_CALL = { ...ANSWER, calls: [...ANSWER.calls, { ok: false, tool: "daily_summary", args: { cam: "nope" }, error: "unknown camera" }] };
  for (const scheme of ["light", "dark"]) {
    for (const [name, reply, ready] of [["start page", null, ".example"], ["answer with a failed query", [200, FAILED_CALL], ".calls li.bad"], ["quota notice", [429, { error: "quota" }], ".notice"], ["timeout notice", [504, { error: "timeout" }], ".notice"], ["error notice", [502, { error: "model" }], ".notice"]]) {
      ({ page, errors } = await open("?lang=en", () => reply, undefined, scheme));
      if (reply) { await page.fill("#q", "hi"); await page.click("button[type=submit]"); }
      await page.waitForSelector(ready);
      const low = await lowContrast(page);
      check(low.length === 0, `${name}, ${scheme}: all text has AA contrast${low.length ? ` (${low.length}: ${low.slice(0, 4).join("; ")})` : ""}`);
      await page.close();
    }
  }

  ({ page, errors } = await open("?lang=zh", (b) => [200, ANSWER], { width: 390, height: 844 }));
  await page.fill("#q", "工作日哪个小时最慢？"); await page.click("button[type=submit]"); await page.waitForSelector(".answer");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390 px");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/answer-zh-phone.png`, fullPage: true });
  check(errors.length === 0, `phone: no console errors (${errors.join(" | ")})`);
  await browser.close();
} finally {
  try { process.kill(-server.pid); } catch { server.kill(); }
}
process.exit(failed ? 1 : 0);
