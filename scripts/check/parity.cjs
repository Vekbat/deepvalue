// Run against a local demo build. Compare the browser download with the displayed scenario.
const { chromium, webkit } = require("playwright-core");
const Excel = require("exceljs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function audit(sheet, displayed) {
  assert.ok(sheet, "Missing DCF sheet");
  function value(row) {
    const cell = sheet.getCell("C" + row);
    if ([80, 88, 90, 96].includes(row)) assert.ok(cell.formula, cell.address + " lost its formula");
    const number = cell.formula ? cell.result : cell.value;
    assert.ok(Number.isFinite(number), cell.address + " missing or invalid");
    return number;
  }
  // Independent bridge from projected flows and discounted terminal value, in millions.
  const ev = value(78) + value(79);
  const strategic = sheet.getCell("A99").value === "Plus: strategic investments (estimate)";
  if (!strategic) assert.equal(sheet.getCell("C99").value, null, "Unlabelled strategic investments");
  const investments = strategic ? value(99) : 0;
  assert.equal(sheet.getCell("C88").formula, "C80-C81-C82-C83+C84+C85" + (strategic ? "+C99" : "") + "-C86-C87",
    "DCF!C88 must include each applicable equity adjustment exactly once");
  const equity = ev - value(81) - value(82) - value(83) + value(84) + value(85) + investments - value(86) - value(87);
  assert.ok(value(89) > 0, "Invalid diluted share count");
  for (const [row, expected] of [[80, ev], [88, equity], [90, equity / value(89)], [95, value(90)], [96, 0]]) {
    assert.ok(Math.abs(value(row) - expected) < 1e-6, "DCF!C" + row + " does not reconcile");
  }
  assert.ok(Math.abs(displayed - value(90)) <= 0.005001, 'UI and workbook differ by more than half a cent');
}

async function run() {
  const base = new URL(process.argv[2] || "http://127.0.0.1:3917");
  assert.ok(["localhost", "127.0.0.1"].includes(base.hostname));
  const dir = process.env.CHECK_OUT;
  if (dir) fs.mkdirSync(dir, { recursive: true });
  for (const [engine, sizes] of [[chromium, [[1366, 900], [390, 844], [844, 390]]], [webkit, [[390, 844], [844, 390], [932, 430]]]]) {
    const browser = await engine.launch();
    try {
      const mobile = engine === webkit;
      const page = await browser.newPage({ hasTouch: true, isMobile: mobile, viewport: { width: sizes[0][0], height: sizes[0][1] } });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(new URL("/company/HCA?view=dcf", base).href);
      const button = name => page.getByRole("button", { name, exact: true });
      let last;
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const scenario = width === 390 ? "Downside" : width === 844 ? "Upside" : "Base";
        const radio = name => page.getByRole("radio", { name, exact: true });
        if (last) assert.equal(await radio(last).getAttribute("aria-checked"), "true");
        await radio(scenario).tap();
        await page.getByRole("radio", { name: scenario, checked: true }).waitFor();
        const text = await page.locator('[data-cell-id="dcf-summary/perShare/' + scenario.toLowerCase() + '"]').innerText();
        const price = text.match(/\$([\d,]+\.\d\d)/);
        assert.ok(price, "Missing DCF price");
        const headline = await page.locator("#work h2").first().innerText();
        assert.ok(headline.includes(price[0] + " a share in the " + scenario.toLowerCase() + " case"), headline);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Page overflow");
        if (dir) await page.screenshot({ path: path.join(dir, engine.name() + "-" + width + ".png") });
        const [file] = await Promise.all([page.waitForEvent("download"), button("Export to Excel").tap()]);
        const book = new Excel.Workbook();
        await book.xlsx.readFile(await file.path());
        audit(book.getWorksheet("DCF"), Number(price[1].replaceAll(",", "")));
        assert.deepEqual(errors, []);
        console.log(engine.name(), width, height, scenario, price[1], "reconciled");
        last = scenario;
      }
    } finally { await browser.close(); }
  }
}
module.exports = { audit };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
