const { chromium } = require("playwright-core");
const fs = require("fs");
const path = require("path");
const BASE = process.argv[2] || "http://127.0.0.1:3102";
const OUT = process.env.CHECK_OUT || path.join(require("os").tmpdir(), "deepvalue-check-downloads");
fs.mkdirSync(OUT, { recursive: true });

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = path.join(process.env.HOME, "Library/Caches/ms-playwright");
  for (const d of fs.readdirSync(root)) {
    const p = path.join(root, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
    if (d.startsWith("chromium-") && fs.existsSync(p)) return p;
  }
}

const results = [];
function log(name, ok, detail = "") { results.push({ name, ok, detail }); }

(async () => {
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errs = [];
  ctx.on("page", (p) => {
    p.on("pageerror", (e) => errs.push(p.url() + " pageerror " + e));
    p.on("console", (m) => { if (m.type() === "error") errs.push(p.url() + " console " + m.text().slice(0, 200)); });
  });

  for (const t of ["HCA", "AAPL", "KO", "UNH", "JNJ", "LMT"]) {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/company/${t}?view=precedents`, { waitUntil: "networkidle" });
    const btn = page.getByRole("button", { name: /^Load \d+ real/ });
    if (await btn.count()) {
      const label = await btn.first().innerText();
      await btn.first().click();
      await page.waitForTimeout(800);
      const rows = await page.locator("table tbody tr").count();
      const text = await page.evaluate(() => document.body.innerText);
      const bad = /NaN|Infinity(?! Property and Casualty)|undefined|\[object Object\]/.test(text);
      const gone = (await page.getByRole("button", { name: /^Load \d+ real/ }).count()) === 0;
      log(`${t} library load`, rows > 0 && !bad && gone, `${label}; rows ${rows}; button hidden ${gone}; bad text ${bad}`);
      // CSV download
      const csvBtn = page.getByRole("button", { name: "Download as CSV" });
      if (await csvBtn.count()) {
        const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), csvBtn.click()]);
        const f = path.join(OUT, `${t}-${dl.suggestedFilename()}`);
        await dl.saveAs(f);
        const csv = fs.readFileSync(f, "utf8");
        log(`${t} CSV`, csv.split("\n").length > 2 && !/NaN|undefined/.test(csv), `${dl.suggestedFilename()} ${csv.split("\n").length} lines`);
      } else log(`${t} CSV`, false, "no CSV button");
    } else {
      log(`${t} library load`, false, "no Load button");
    }
    // Excel export
    const ex = page.getByRole("button", { name: /Export to Excel/ });
    if (await ex.count()) {
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), ex.first().click()]);
      const f = path.join(OUT, `${t}-${dl.suggestedFilename()}`);
      await dl.saveAs(f);
      const size = fs.statSync(f).size;
      log(`${t} Excel`, size > 5000, `${dl.suggestedFilename()} ${size} bytes`);
    } else log(`${t} Excel`, false, "no export button");
    await page.close();
  }

  // Overview checkboxes
  {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/company/HCA?view=overview`, { waitUntil: "networkidle" });
    const boxes = page.locator('input[type="checkbox"]');
    const n = await boxes.count();
    let toggled = 0;
    for (let i = 0; i < n; i++) {
      const b = boxes.nth(i);
      if (!(await b.isVisible()) || (await b.isDisabled())) continue;
      const before = await b.isChecked();
      await b.click();
      await page.waitForTimeout(200);
      const after = await b.isChecked();
      if (before !== after) toggled++;
      await b.click();
      await page.waitForTimeout(200);
    }
    const text = await page.evaluate(() => document.body.innerText);
    log("HCA overview checkboxes", toggled > 0 && !/NaN|Infinity(?! Property and Casualty)|undefined/.test(text), `${toggled} of ${n} toggled`);
    await page.close();
  }

  // Comps checkboxes (peer include/exclude)
  {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/company/AAPL?view=comps`, { waitUntil: "networkidle" });
    const boxes = page.locator('input[type="checkbox"]');
    const n = await boxes.count();
    let toggled = 0;
    for (let i = 0; i < Math.min(n, 6); i++) {
      const b = boxes.nth(i);
      if (!(await b.isVisible()) || (await b.isDisabled())) continue;
      const before = await b.isChecked();
      await b.click();
      await page.waitForTimeout(200);
      if ((await b.isChecked()) !== before) toggled++;
    }
    const text = await page.evaluate(() => document.body.innerText);
    log("AAPL comps checkboxes", n === 0 || (toggled > 0 && !/NaN|Infinity(?! Property and Casualty)|undefined/.test(text)), `${toggled} of ${n} toggled`);
    await page.close();
  }

  // Upload example: walk tabs by clicking nav links
  {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/upload/example`, { waitUntil: "networkidle" });
    for (const v of ["Financials", "Comparables", "Precedents", "DCF", "LBO", "Memo", "Overview"]) {
      const l = page.getByRole("link", { name: new RegExp(v, "i") }).or(page.getByRole("tab", { name: new RegExp(v, "i") }));
      if (await l.count()) { await l.first().click(); await page.waitForTimeout(500); }
    }
    const ex = page.getByRole("button", { name: /Export to Excel/ });
    if (await ex.count()) {
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), ex.first().click()]);
      const f = path.join(OUT, `example-${dl.suggestedFilename()}`);
      await dl.saveAs(f);
      log("upload example Excel", fs.statSync(f).size > 5000, `${dl.suggestedFilename()} ${fs.statSync(f).size} bytes`);
    } else log("upload example Excel", false, "no export button");
    await page.close();
  }

  await browser.close();
  console.log(JSON.stringify(results, null, 1));
  console.log("ERRORS", JSON.stringify(errs, null, 1));
})();
