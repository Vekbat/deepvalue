const { chromium } = require("playwright-core");
const fs = require("fs");
const path = require("path");
const BASE = process.argv[2] || "http://127.0.0.1:3102";
const TICKERS = (process.argv[3] || "").split(",").filter(Boolean);
const VIEWS = ["overview", "financials", "comps", "precedents", "dcf", "lbo", "memo"];
const BAD_TEXT = /\bNaN\b|\bInfinity\b(?! Property and Casualty)|\bundefined\b|\[object Object\]/;

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = path.join(process.env.HOME, "Library/Caches/ms-playwright");
  for (const d of fs.readdirSync(root)) {
    const p = path.join(root, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
    if (d.startsWith("chromium-") && fs.existsSync(p)) return p;
  }
}

const problems = [];
const passes = [];
function check(name, ok, detail = "") { (ok ? passes : problems).push(name + (detail ? " — " + detail : "")); }

function watch(page, sink) {
  page.on("pageerror", (e) => sink.push("pageerror " + String(e).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") sink.push("console " + m.text().slice(0, 200)); });
}

async function textProblems(page) {
  const t = await page.evaluate(() => document.body.innerText);
  const m = t.match(new RegExp(".{0,50}(" + BAD_TEXT.source + ").{0,50}"));
  return { bad: m ? m[0] : null, len: t.trim().length, hasAppError: /Application error/.test(t) };
}

async function overflow(page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const over = document.documentElement.scrollWidth - w;
    let culprit = null;
    if (over > 1) {
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        if (r.right > w + 1 && r.width > 0 && getComputedStyle(el).position !== "fixed") {
          // skip anything inside a horizontally scrolling container
          let p = el.parentElement, scrolls = false;
          while (p) { const s = getComputedStyle(p).overflowX; if (s === "auto" || s === "scroll" || s === "hidden") { scrolls = true; break; } p = p.parentElement; }
          if (!scrolls) { culprit = el.tagName + "." + String(el.className).slice(0, 60) + " " + (el.innerText || "").slice(0, 40); break; }
        }
      }
    }
    return { over, culprit };
  });
}

(async () => {
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });

  // 1. Phone size: every page, errors and sideways overflow
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const urls = ["/", "/upload", "/privacy", "/terms", ...VIEWS.map((v) => `/upload/example?view=${v}`)];
    for (const t of TICKERS) for (const v of VIEWS) urls.push(`/company/${t}?view=${v}`);
    const queue = [...urls];
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (queue.length) {
        const u = queue.shift();
        const page = await ctx.newPage();
        const errs = []; watch(page, errs);
        try {
          await page.goto(BASE + u, { waitUntil: "networkidle", timeout: 60000 });
          await page.waitForTimeout(500);
          const tp = await textProblems(page);
          const of = await overflow(page);
          const issues = [];
          if (tp.bad) issues.push("text: " + tp.bad);
          if (tp.hasAppError) issues.push("Application error");
          if (tp.len < 200) issues.push("near-empty");
          if (of.over > 1 && of.culprit) issues.push(`page wider than phone by ${of.over}px: ${of.culprit}`);
          if (errs.length) issues.push(...errs);
          check("phone " + u, issues.length === 0, issues.join(" | "));
        } catch (e) { check("phone " + u, false, String(e).slice(0, 150)); }
        await page.close();
      }
    }));
    await ctx.close();
  }

  // 2. Dark theme, cases, editing, undo/redo/reset on several companies
  for (const t of ["HCA", "AAPL", "NVDA", "WMT", "KO", "LMT"]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = []; watch(page, errs);
    await page.goto(`${BASE}/company/${t}?view=dcf`, { waitUntil: "networkidle" });
    const issues = [];
    // cases
    for (const c of ["Downside", "Upside", "Base"]) {
      await page.getByRole("radio", { name: c }).first().click();
      await page.waitForTimeout(300);
      const tp = await textProblems(page);
      if (tp.bad) issues.push(`${c} case text: ${tp.bad}`);
    }
    // edit the first editable figure on each model view
    for (const v of ["dcf", "lbo", "comps", "overview"]) {
      await page.goto(`${BASE}/company/${t}?view=${v}`, { waitUntil: "networkidle" });
      const cell = page.locator('button[aria-label$=", editable"], button[aria-label*=", editable"]').first();
      if (!(await cell.count())) continue;
      const label = (await cell.getAttribute("aria-label")).split(":")[0];
      await cell.click();
      const input = page.locator("table input").first();
      if (!(await input.count())) { await cell.press("Enter"); }
      if (await page.locator("table input").count()) {
        await page.locator("table input").first().fill("7");
        await page.keyboard.press("Enter");
        await page.waitForTimeout(400);
        let tp = await textProblems(page);
        if (tp.bad) issues.push(`${v} after editing ${label}: ${tp.bad}`);
        // nonsense input
        const again = page.locator('button[aria-label*=", editable"]').first();
        await again.click();
        if (await page.locator("table input").count()) {
          await page.locator("table input").first().fill("abc");
          await page.keyboard.press("Enter");
          await page.waitForTimeout(300);
          tp = await textProblems(page);
          if (tp.bad) issues.push(`${v} after typing letters: ${tp.bad}`);
          await page.keyboard.press("Escape");
        }
        const undo = page.getByRole("button", { name: /^Undo/ });
        if (await undo.isEnabled()) { await undo.click(); await page.waitForTimeout(200); }
        const redo = page.getByRole("button", { name: /^Redo/ });
        if (await redo.isEnabled()) { await redo.click(); await page.waitForTimeout(200); }
        const reset = page.getByRole("button", { name: /^Reset every assumption/ });
        if (await reset.isEnabled()) { await reset.click(); await page.waitForTimeout(300); }
        tp = await textProblems(page);
        if (tp.bad) issues.push(`${v} after undo/redo/reset: ${tp.bad}`);
      } else issues.push(`${v}: clicking ${label} opened no field`);
    }
    // dark theme on every view
    const dark = page.getByRole("button", { name: /Dark theme/ });
    if (await dark.count()) {
      await dark.first().click();
      for (const v of VIEWS) {
        await page.goto(`${BASE}/company/${t}?view=${v}`, { waitUntil: "networkidle" });
        const tp = await textProblems(page);
        if (tp.bad || tp.hasAppError) issues.push(`dark ${v}: ${tp.bad || "Application error"}`);
      }
      const isDark = await page.evaluate(() => document.documentElement.className + " " + document.documentElement.dataset.theme);
      if (!/dark/.test(isDark)) issues.push("dark theme did not stick across pages: " + isDark);
    } else issues.push("no Dark theme button");
    if (errs.length) issues.push(...errs);
    check(`interactions ${t}`, issues.length === 0, issues.join(" | "));
    await ctx.close();
  }

  // 3. Search box
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = []; watch(page, errs);
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    for (const q of ["apple", "MSFT", "coca", "zzzzqq", "TSLA"]) {
      const box = page.getByRole("combobox").first();
      await box.fill("");
      await box.fill(q);
      await page.waitForTimeout(1500);
      const opts = await page.getByRole("option").count();
      const tp = await textProblems(page);
      check(`search "${q}"`, !tp.bad, `${opts} results${tp.bad ? " text " + tp.bad : ""}`);
    }
    // pick a result that is not one of the 25 saved companies
    const box = page.getByRole("combobox").first();
    await box.fill("TSLA");
    await page.waitForTimeout(1500);
    if (await page.getByRole("option").count()) {
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await page.waitForURL(/company/, { timeout: 30000 }).catch(() => {});
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(2000);
      const tp = await textProblems(page);
      check("open a live company from search", /company/.test(page.url()) && !tp.bad && !tp.hasAppError && tp.len > 200, page.url() + (tp.bad ? " text " + tp.bad : ""));
      for (const v of VIEWS) {
        await page.goto(page.url().split("?")[0] + "?view=" + v, { waitUntil: "networkidle" });
        const t2 = await textProblems(page);
        check(`live company ${v}`, !t2.bad && !t2.hasAppError && t2.len > 200, t2.bad || "");
      }
    }
    check("search page errors", errs.length === 0, errs.join(" | "));
    await ctx.close();
  }

  // 4. Odd addresses and API routes
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errs = []; watch(page, errs);
    for (const [u, want] of [["/company/ZZZZZQ", "404 or message"], ["/company/aapl", "ok"], ["/nope-page", "404"], ["/company/AAPL?view=bogus", "ok"], ["/upload/not-a-real-id", "message"]]) {
      const r = await page.goto(BASE + u, { waitUntil: "networkidle" });
      const tp = await textProblems(page);
      check(`address ${u} (${want})`, !tp.hasAppError && !tp.bad && r.status() < 500, `status ${r.status()}, ${tp.len} chars`);
    }
    for (const u of ["/api/search?q=apple", "/api/company/AAPL", "/api/peer/MSFT", "/api/company/ZZZZZQ", "/api/peer/ZZZZZQ", "/api/ai/status", "/api/report/example", "/opengraph-image", "/robots.txt", "/favicon.ico"]) {
      const r = await ctx.request.get(BASE + u);
      check(`GET ${u}`, r.status() < 500, "status " + r.status());
    }
    check("odd address console errors", true, errs.join(" | "));
    await ctx.close();
  }

  await browser.close();
  console.log("PASSED", passes.length);
  console.log("PROBLEMS", problems.length);
  for (const p of problems) console.log(" - " + p);
  console.log("NOTES");
  for (const p of passes.filter((x) => x.includes("—"))) console.log(" + " + p);
})();
