// Exercise the actual local API, pane and functions, substituting only the Office host.
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
      const cell = window.cell = { address: "Local!A1", cellCount: 1, load() {}, getCell() { return this; }, calculate() { calls.push("calculate"); }, formulas: [[""]], valueTypes: [["Empty"]], values: [[0]] };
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
  // Rebuild APD from the same checkout's raw quote, shares, claims and EBITDA.
  const saved = path => JSON.parse(readFileSync(new URL("../src/data/" + path + ".json", import.meta.url), "utf8"));
  const { quote } = saved("demo/APD");
  const { companies: { APD }, priceDate } = saved("reference/peer-multiples");
  assert.ok(quote.price > 0 && APD.dilutedShares > 0 && Number.isFinite(APD.netDebtAndOtherClaims) && APD.ebitda > 0);
  assert.equal(APD.price, quote.price);
  assert.equal(quote.asOf, priceDate);
  assert.equal(APD.priceAsOf, priceDate);
  const multiple = (quote.price * APD.dilutedShares + APD.netDebtAndOtherClaims) / APD.ebitda;
  const preview = page.locator("#result").filter({ hasText: priceDate });
  await preview.waitFor();
  assert.ok(Math.abs(parseFloat(await preview.innerText()) - multiple) < 1e-9);
  // Simulate a deployment before the first insertion. A preview must neither
  // pin the workbook runtime nor reuse an earlier preview's cached value.
  const original = (await page.locator("#version").innerText()).split(" ").at(-1);
  const earlier = (original.startsWith("a") ? "b" : "a").repeat(16);
  const newer = "d".repeat(16);
  let deployed = earlier;
  let unavailable = false;
  await page.route("**/api/terminal*", async route => {
    const post = route.request().method() === "POST";
    if (unavailable && post) return route.fulfill({status:503,json:{error:"fixture"}});
    const response = await route.fetch();
    const data = await response.json();
    data.key = deployed;
    if (post) {
      const { requests } = route.request().postDataJSON();
      data.results = data.results.map((row, i) => {
        if (requests[i].snapshot !== "LATEST" && requests[i].snapshot !== deployed)
          return { error: "Snapshot unavailable" };
        if (row.snapshot) row.snapshot = deployed;
        if (row.source) row.source = row.source.replace(original, deployed);
        return row;
      });
    }
    return route.fulfill({response,json:data});
  });
  const lookup = page.locator("#lookup");
  const version = page.locator("#version");
  const resultText = page.locator("#result");
  await lookup.click();
  await page.waitForFunction(() => !document.querySelector("#result").textContent.startsWith("Checking"));
  assert.equal(await version.innerText(), "Saved snapshot " + earlier);
  assert.equal(await page.locator("#insert").isDisabled(), true);
  assert.equal(await page.locator("#freeze").isDisabled(), true);
  await page.selectOption("#scope", "book");
  await page.click("#inspect");
  await page.locator("#status").filter({hasText:"0 DeepValue formulas"}).waitFor();
  assert.equal(await page.locator("#refresh").isDisabled(), true);
  await lookup.click();
  await resultText.filter({hasText:earlier}).waitFor();
  assert.ok(Math.abs(parseFloat(await preview.innerText()) - multiple) < 1e-9);
  await page.locator("#insert").click();
  await resultText.filter({hasText:"Formula inserted"}).waitFor();
  assert.equal(await page.evaluate(() => window.cell.formulas[0][0]), '=DV.GET("APD","EV_EBITDA","LTM","LATEST")');
  const loaded = await page.evaluate(() => window.GET("APD", "EV_EBITDA", "LTM", "LATEST"));
  assert.ok(Math.abs(loaded - multiple) < 1e-9);
  await page.locator("#freeze").click();
  for (const scope of ["selected", "sheet", "book"]) {
    await page.locator("#scope").selectOption(scope);
    await page.locator("#inspect").click();
    await page.locator("#changes").filter({ hasText: "Local!A1" }).waitFor();
    await page.locator("#refresh").click();
    await page.locator("#status").filter({ hasText: "Recalculation requested" }).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => window.calls), ["freeze", "calculate", "calculate", "calculate"]);
  // Once Excel owns the key, a pane preview must leave that generation
  // intact until the existing formulas have been reviewed and refreshed.
  deployed = "c".repeat(16);
  await lookup.click();
  await version.filter({hasText:deployed}).waitFor();
  await lookup.click();
  await resultText.filter({hasText:deployed}).waitFor();
  assert.equal(await page.locator("#insert").isDisabled(), true);
  assert.equal(await page.evaluate(async () => (await window.GET("APD", "PRICE", "CLOSE")).code), "#N/A");
  // Another roll between the builder preview and a scoped refresh.
  deployed = newer;
  unavailable = true;
  await page.locator("#inspect").click();
  await page.locator("#status").filter({hasText:"could not be verified"}).waitFor();
  assert.equal(await page.locator("#refresh").isDisabled(),true);
  unavailable=false;
  await page.locator("#inspect").click();
  await page.locator("#changes").filter({hasText:newer}).waitFor();
  await page.locator("#refresh").click();
  await page.locator("#status").filter({hasText:"Recalculation requested"}).waitFor();
  assert.equal(await page.locator("#version").innerText(),"Saved snapshot "+newer);
  assert.equal(await page.locator("#snapshot option").count(),2);
  assert.equal(await page.locator("#snapshot option").last().getAttribute("value"),newer);
  assert.equal(await page.locator("#insert").isDisabled(),true);
  assert.equal(await page.locator("#freeze").isDisabled(),true);
  await page.locator("#lookup").click();
  await page.locator("#result").filter({hasText:newer}).waitFor();
  assert.equal(await page.locator("#insert").isEnabled(),true);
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
  assert.equal(result[0], quote.price);
  assert.ok(result[1] > 0 && result[2] > 0);
  assert.ok(Array.isArray(result[3]) && result[3].length > 1);
  assert.equal(result[4].code, "#N/A");
  await page.selectOption("#kind","HISTORY");
  await page.locator("#prices").setInputFiles({name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from("date,ticker,close,adjusted,volume\n2025-01-06,DEMO,20,19,100\n2025-01-07,DEMO,21,20,150")});
  await page.locator("#tape").filter({hasText:"Local CSV"}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.HISTORY("DEMO","PRICE","2025-01-01","2025-01-07")), [["Date","Close USD"],["2025-01-06",20],["2025-01-07",21]]);
  assert.equal(await page.evaluate(async()=>(await window.HISTORY("DEMO","ADJUSTED_PRICE","2025-01-01","2025-01-07",window.DeepValue.historyKey()))[1][1]),19);
  assert.equal(await page.evaluate(async()=>(await window.HISTORY("DEMO","PRICE","2025-01-01","2025-01-07","csv-old")).code),"#N/A");
  // Deleting the last DV formula must not leave the workbook locked. Only a
  // verified whole-book review can release the former generation.
  await page.selectOption("#kind", "GET");
  await page.selectOption("#snapshot", newer);
  deployed = "e".repeat(16);
  await lookup.click();
  await version.filter({ hasText: deployed }).waitFor();
  assert.equal(await page.locator("#snapshot").inputValue(), "LATEST");
  await lookup.click();
  await resultText.filter({ hasText: deployed }).waitFor();
  assert.equal(await page.locator("#insert").isDisabled(), true);
  const setFormula = formula => page.evaluate(value => { window.cell.formulas = [[value]]; }, formula);
  await setFormula("");
  await page.selectOption("#scope", "selected");
  await page.click("#inspect");
  await page.locator("#status").filter({ hasText: "0 DeepValue formulas" }).waitFor();
  assert.equal(await page.locator("#refresh").isDisabled(), true);
  await page.selectOption("#scope", "book");
  await page.click("#inspect");
  await page.locator("#status").filter({ hasText: deployed }).waitFor();
  await setFormula('=DV.GET("APD","PRICE","CLOSE")');
  await page.click("#refresh");
  await page.locator("#status").filter({ hasText: "formulas changed" }).waitFor();
  assert.equal(await page.locator("#insert").isDisabled(), true);
  await setFormula("");
  await page.click("#inspect");
  await page.locator("#status").filter({ hasText: deployed }).waitFor();
  await page.click("#refresh");
  await page.locator("#status").filter({ hasText: "Saved snapshot updated" }).waitFor();
  await lookup.click();
  await resultText.filter({ hasText: deployed }).waitFor();
  assert.equal(await page.locator("#insert").isEnabled(), true);
  assert.equal(await page.evaluate(() => window.GET("APD", "PRICE", "CLOSE")), quote.price);
  assert.equal(await page.evaluate(async () => (await window.HISTORY("DEMO", "PRICE", "2025-01-01", "2025-01-07"))[1][1]), 20);
  // Do not write a stale preview if the catalog changes at insertion time.
  deployed = "f".repeat(16);
  await page.click("#insert");
  await version.filter({ hasText: deployed }).waitFor();
  assert.equal(await page.evaluate(() => window.cell.formulas[0][0]), "");
  assert.equal(await page.locator("#insert").isDisabled(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("Excel pane fixture host OK. APD price, AAPL FY2025 sales, MSFT FY2025 margin, comparison rows, NVDA history", ...result.slice(0, 3), result[3].length, result[4].code);
} finally {
  await browser.close();
}
