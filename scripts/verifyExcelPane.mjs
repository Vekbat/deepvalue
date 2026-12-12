// Exercise the actual local API, pane and functions, substituting only the Office host.
import { strict as assert } from "node:assert";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const root = join(process.env.HOME, "Library/Caches/ms-playwright");
const cached = existsSync(root) ? readdirSync(root).filter(d => d.startsWith("chromium-")).map(d =>
  join(root, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")
) : [];
const executablePath = process.env.CHROME_PATH || cached.find(p => existsSync(p));
const origin = process.argv[2] || "http://127.0.0.1:3147";
const browser = await chromium.launch({ executablePath, headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 360, height: 920 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("https://appsforoffice.microsoft.com/**", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.calls = [];
      const cell = { address: "Local!A1", cellCount: 1, load() {}, getCell() { return this; }, calculate() { calls.push("calculate"); }, formulas: [[""]], valueTypes: [["Empty"]], values: [[0]] };
      const sheet = { getUsedRangeOrNullObject() { return cell; }, getRange() { return { format: {font: {}} }; },
        getRangeByIndexes() { return {format: { autofitColumns() {} }}; }, activate() { calls.push("freeze"); } };
      window.Excel = {run: fn => fn({sync: async () => {}, workbook: { getSelectedRange: () => cell, worksheets: { add: () => sheet, getActiveWorksheet: () => sheet, items: [sheet], load() {} }}})};
      window.Office = {onReady: cb => cb({host: "Excel"})};
      window.CustomFunctions = {associate: (id, fn) => window[id] = fn, Error: class {constructor(code) {this.code = code}}, ErrorCode: {notAvailable: "#N/A"}};
    `,
  }));
  await page.goto(origin + "/excel/pane.html");
  await page.locator("#version").filter({ hasText: "Saved snapshot" }).waitFor({timeout: 60000});
  await page.locator("#lookup").press("Enter");
  // APD at the December 8 close, USD millions and shares in millions.
  const multiple = (310.55 * 222.693409 + 13841.9) / 4697.1;
  await page.locator("#result").filter({ hasText: multiple.toFixed(2) }).waitFor();
  const loaded = await page.evaluate(() => window.GET("APD", "EV_EBITDA", "LTM", "LATEST"));
  assert.ok(Math.abs(loaded - multiple) < 0.005);
  await page.locator("#insert").click();
  await page.locator("#freeze").click();
  for (const scope of ["selected", "sheet", "book"]) {
    await page.locator("#scope").selectOption(scope);
    await page.locator("#inspect").click();
    await page.locator("#changes").filter({ hasText: "Local!A1" }).waitFor();
    await page.locator("#refresh").click();
    await page.locator("#status").filter({ hasText: "Recalculation requested" }).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => window.calls), ["freeze", "calculate", "calculate", "calculate"]);
  await page.selectOption("#kind", "TABLE");
  await page.click("#lookup");
  await page.locator("#result").filter({ hasText: "cells" }).waitFor();
  const result = await page.evaluate(async () => Promise.all([
    window.GET("APD", "PRICE", "CLOSE"),
    window.GET("AAPL", "REVENUE", "FY2025", "LATEST"),
    window.GET("MSFT", "EBITDA_MARGIN", "FY2025"),
    window.TABLE("Chemicals", "Trading_Comps"),
    window.HISTORY("NVDA", "PRICE", "2024-01-01", "2025-12-31"),
  ]));
  assert.equal(result[0], 310.55);
  assert.ok(result[1] > 0 && result[2] > 0);
  assert.ok(Array.isArray(result[3]) && result[3].length > 1);
  assert.equal(result[4].code, "#N/A");
  await page.selectOption("#kind","HISTORY");
  await page.locator("#prices").setInputFiles({name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from("date,ticker,close,adjusted,volume\n2025-01-06,DEMO,20,19,100\n2025-01-07,DEMO,21,20,150")});
  await page.locator("#tape").filter({hasText:"Local CSV"}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.HISTORY("DEMO","PRICE","2025-01-01","2025-01-07")), [["Date","Close USD"],["2025-01-06",20],["2025-01-07",21]]);
  assert.equal(await page.evaluate(async()=>(await window.HISTORY("DEMO","ADJUSTED_PRICE","2025-01-01","2025-01-07",window.DeepValue.historyKey()))[1][1]),19);
  assert.equal(await page.evaluate(async()=>(await window.HISTORY("DEMO","PRICE","2025-01-01","2025-01-07","csv-old")).code),"#N/A");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("Excel pane fixture host OK. APD price, AAPL FY2025 sales, MSFT FY2025 margin, comparison rows, NVDA history", ...result.slice(0, 3), result[3].length, result[4].code);
} finally {
  await browser.close();
}
