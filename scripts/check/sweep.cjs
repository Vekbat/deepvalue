const { chromium } = require("playwright-core");
const fs = require("fs");
const path = require("path");

// node scripts/check/sweep.cjs BASE TICKERS [--concurrency N] [--sample N] [--views overview,dcf]
// TICKERS is a comma list, or @file for a file with one ticker per line.
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf("--" + name); return i >= 0 ? args[i + 1] : fallback; };
const VALUED = new Set(["--concurrency", "--sample", "--views"]);
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && VALUED.has(args[i - 1])));
const hasFlag = (name) => args.includes("--" + name);
const BASE = positional[0] || "http://127.0.0.1:3102";
let tickers = (positional[1] || "").startsWith("@")
  ? fs.readFileSync(positional[1].slice(1), "utf8").split(/\s+/).filter(Boolean)
  : (positional[1] || "").split(",").filter(Boolean);
const sample = Number(flag("sample", 0));
if (sample > 0 && tickers.length > sample) {
  // A spread sample, the same every run: every k-th ticker.
  const step = tickers.length / sample;
  tickers = Array.from({ length: sample }, (_, i) => tickers[Math.floor(i * step)]);
}
const CONCURRENCY = Number(flag("concurrency", 4));
const views = flag("views", "overview,financials,comps,precedents,dcf,lbo,memo").split(",");
const urls = hasFlag("no-pages") ? [] : ["/", "/upload", "/privacy", "/terms"];
if (!hasFlag("no-pages")) for (const v of views) urls.push(`/upload/example?view=${v}`);
for (const t of tickers) for (const v of views) urls.push(`/company/${t}?view=${v}`);

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = path.join(process.env.HOME, "Library/Caches/ms-playwright");
  for (const d of fs.readdirSync(root)) {
    if (!d.startsWith("chromium-")) continue;
    const p = path.join(root, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
    if (fs.existsSync(p)) return p;
  }
  throw new Error("no chromium");
}

(async () => {
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  const problems = [];
  const queue = [...urls];
  async function worker() {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    while (queue.length) {
      const u = queue.shift();
      const page = await ctx.newPage();
      const errs = [];
      page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 300)); });
      page.on("pageerror", (e) => errs.push("pageerror: " + String(e).slice(0, 300)));
      const bad = [];
      try {
        const r = await page.goto(BASE + u, { waitUntil: "networkidle", timeout: 60000 });
        if (!r || r.status() >= 400) bad.push("status " + (r && r.status()));
        await page.waitForTimeout(800);
        const text = await page.evaluate(() => document.body.innerText);
        // Table cells, figures, headings and labels: where a leaked null or undefined would show. Prose such as a
        // quoted Claude reading ("...so it is left null") may use the words.
        const cells = await page.evaluate(() =>
          [...document.querySelectorAll("td, th, .figures, h1, h2, h3, label, button, [role=cell], [role=option]")].map((e) => e.innerText).join("\n"),
        );
        if (/Application error/.test(text)) bad.push("Application error");
        for (const [re, where] of [[/\bNaN\b/, text], [/\bInfinity\b(?! Property and Casualty)/, text], [/\[object Object\]/, text], [/\bundefined\b/, cells], [/\bnull\b/, cells]]) {
          const m = where.match(new RegExp(".{0,60}" + re.source + ".{0,60}"));
          if (m) bad.push("text: " + m[0]);
        }
        if (text.trim().length < 200) bad.push("near-empty page (" + text.trim().length + " chars)");
      } catch (e) {
        bad.push("load failed " + String(e).slice(0, 200));
      }
      if (bad.length || errs.length) problems.push({ url: u, bad, errs });
      process.stdout.write(".");
      await page.close();
    }
    await ctx.close();
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  await browser.close();
  console.log("\nchecked", urls.length, "problems", problems.length);
  console.log(JSON.stringify(problems, null, 1));
})();
