// Run with node scripts/check/audit.cjs http://127.0.0.1:3917 against a production demo build.
const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright-core");
const Excel = require("exceljs");
const base = new URL(process.argv[2] || "http://127.0.0.1:3917");
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname));
// Each journey runs on its usual subject, or on the next published issuer that has what it needs when this release
// withholds that subject pending SEC review (journeySubjects.cjs); a withheld usual subject is checked for its held view.
const { carries, apple, desktop: model, usd, comps, bank, count, touch } = require("./terminalExpected.cjs");
const growth = "assumptions-dcf/revenueGrowth/y1";
const cost = "bank-er-assumptions/costOfEquity/value";
const cell = (p, id) => p.locator('[data-cell-id="' + id + '"]');
const button = (p, name) => p.getByRole("button", { name, exact: true });
const go = (p, path) => p.goto(new URL(path, base).href, { waitUntil: "networkidle" });

async function edit(p, id, text) {
  await cell(p, id).press("Enter");
  const draft = p.locator(".cell-input");
  if (text !== undefined) await draft.fill(text);
  await draft.press("Enter");
}

async function download(p, during) {
  const file = p.waitForEvent("download");
  await button(p, "Export to Excel").first().click();
  if (during) await during();
  const book = new Excel.Workbook();
  await book.xlsx.readFile(await (await file).path());
  return (sheet, address) => {
    const c = book.getWorksheet(sheet).getCell(address);
    const value = c.formula ? c.result : c.value;
    assert.ok(Number.isFinite(value), sheet + "!" + address);
    return value;
  };
}

// A view this release withholds pending SEC or model review (src/data/universe/pending-filings.json): it says so, shows no value
// per share and opens the filed statements, from the keyboard.
async function heldView(p, ticker, view) {
  await go(p, "/company/" + ticker + "?view=" + view);
  const section = p.locator('[data-held-view="' + view + '"]');
  const from = carries.get(ticker)?.from;
  const heading = from ? /as published .+, not rebuilt/ : /withheld pending .+review/;
  await section.getByRole("heading", { name: heading }).waitFor();
  assert.equal(await p.locator('[data-cell-id*="perShare"]').count(), 0, ticker + " " + view);
  await section.getByRole("button", { name: "Open the filed statements" }).press("Enter");
  await section.waitFor({ state: "detached" });
  assert.equal(await p.locator("[data-held-view]").count(), 0);
}

// DCF editing and both workbooks: on Apple, with its Dec 8 exit multiple and its before-SBC comparables, or on the stand-in.
async function dcfModel(p) {
  const { ticker } = model;
  await go(p, "/company/" + ticker + "?view=dcf");
  const price = cell(p, "dcf-summary/perShare/base");
  assert.equal(await price.innerText(), usd(model.base));
  // Force first-export interleaving. The method changes after click, before the import resolves.
  const gate = Promise.withResolvers();
  const started = p.waitForRequest(jsRequest => /\.js(\?|$)/.test(jsRequest.url()));
  const js = /\.js(\?|$)/;
  await p.route(js, async route => {
    await gate.promise;
    await route.continue();
  });
  const read = await download(p, async () => {
    try {
      await started;
      await p.getByText("Exit multiple", { exact: true }).first().click();
      // Only Apple's exit multiple is priced independently; any other issuer's value must still move off the base.
      if (ticker === "AAPL") assert.equal(await price.innerText(), usd(model.exit));
      else assert.notEqual(await price.innerText(), usd(model.base));
    } finally {
      gate.resolve();
    }
  });
  await p.unroute(js);
  for (const [sheet, address] of [["Cover", "C5"], ["Cover", "B12"], ["DCF", "C90"], ["DCF", "C95"]]) {
    assert.equal(read(sheet, address).toFixed(2), model.base.toFixed(2));
  }
  assert.ok(Math.abs(read("DCF", "C96")) < 1e-6);
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: "networkidle" });
  await edit(p, growth);
  assert.equal(await price.innerText(), usd(model.base));
  assert.equal(await p.locator('[data-override="true"]').count(), 0);
  assert.equal(await p.evaluate(key => localStorage.getItem(key), "deepvalue:session:" + ticker), null);
  await button(p, "Financials").click();
  await edit(p, "assumptions-shared/revenueGrowth/y2", "15");
  await button(p, "DCF").click();
  assert.equal(await price.innerText(), usd(model.growth));
  await edit(p, growth, "12");
  await p.reload({ waitUntil: "networkidle" });
  assert.equal(await cell(p, growth).innerText(), "12.0%");
  await button(p, "Start again").click();
  assert.equal(await price.innerText(), usd(model.base));
  if (ticker !== "AAPL") return;
  await button(p, "Comps").click();
  await p.getByText(/EBITDA before stock-based compensation, for Apple/).first().click();
  await p.getByText(Math.round(comps.enterprise).toLocaleString("en-US"), { exact: true }).first().click();
  const source = await p.locator("aside").innerText();
  for (const amount of ["171,486", "13,789", "185,275"]) assert.ok(source.includes(amount), source);
  const comp = await download(p);
  assert.equal(comp("Comps", "H50") + comp("Comps", "I50"), 185275);
  assert.equal(comp("Comps", "C50"), 185275);
  assert.equal(comp("Comps", "C15").toFixed(2), comps.price.toFixed(2));
}

async function bankModel(p, ticker, expected) {
  await go(p, "/company/" + ticker + "?view=dcf");
  await edit(p, cost, "2.999");
  assert.equal(await p.locator(".cell-input").getAttribute("aria-invalid"), "true");
  await p.locator(".cell-input").press("Escape");
  await edit(p, cost, "3");
  assert.equal(await cell(p, cost).innerText(), "3.00%");
  const terminal = "bank-er-assumptions/terminalGrowth/value";
  await edit(p, terminal, "1.5");
  await edit(p, cost, "2.5");
  const stress = await p.locator("#work").innerText();
  assert.doesNotMatch(stress, /\d{1,3}(?:,\d{3}){5,}/);
  await edit(p, cost, "11");
  await p.reload({ waitUntil: "networkidle" });
  assert.equal(await cell(p, cost).innerText(), "11.00%");
  await button(p, "Start again").click();
  await p.reload({ waitUntil: "networkidle" });
  assert.equal(await cell(p, cost).innerText(), expected);
  await p.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("quota"); }; });
  await edit(p, cost, "11");
  await p.getByText(/could not save your latest changes/).waitFor();
}

async function desktop(p) {
  if (apple.held) await heldView(p, "AAPL", "dcf");
  await dcfModel(p);
  const input = p.getByRole("combobox").first();
  await input.focus();
  await p.getByRole("option").first().waitFor();
  for (let i = 0; i < 14; i++) await input.press("ArrowDown");
  await p.waitForFunction(() => {
    const box = document.activeElement;
    const row = document.getElementById(box.getAttribute("aria-activedescendant"))?.getBoundingClientRect();
    const list = document.getElementById(box.getAttribute("aria-controls"))?.getBoundingClientRect();
    return row && list && row.top >= list.top && row.bottom <= list.bottom;
  });
  await input.press("Escape");
  // First visit to deferred views must transfer focus once the heading exists.
  for (const label of ["Precedents", "Memo"]) {
    await button(p, label).press("Enter");
    await p.waitForFunction(() => document.activeElement.matches("#work h2"));
  }
  if (bank.ticker !== "JPM") await heldView(p, "JPM", "dcf");
  await bankModel(p, bank.ticker, bank.cost);
  console.log("Desktop " + (apple.held ? "held Apple view, " + model.ticker : "Apple") +
    " editing, reload, validation, both Excel downloads, search and " + bank.ticker + " editing passed");
}

async function phone(p) {
  // Touch editing runs on Apple unless this release withholds it pending SEC review. A stand-in, like Apple, opens on a
  // figure reported in a 10-K (its latest period is a fiscal year), whose source links to the filing.
  const subject = touch;
  await go(p, "/company/" + subject + "?view=financials");
  await p.getByRole("button", { name: /^Sources/ }).tap();
  await p.setViewportSize({ width: 812, height: 375 });
  const link = p.locator("aside a").first();
  await link.scrollIntoViewIfNeeded();
  await link.tap({ trial: true });
  await button(p, "Clear the selected figure").tap();
  await button(p, "DCF").tap();
  await p.setViewportSize({ width: 375, height: 812 });
  const before = await cell(p, growth).locator(".cell-text").innerText();
  if (subject === "AAPL") assert.equal(before, "5.0%");
  await cell(p, growth).tap();
  await button(p, "Edit").tap();
  const draft = p.locator(".cell-input");
  assert.ok(await draft.evaluate(e => parseFloat(getComputedStyle(e).fontSize) >= 16));
  await draft.fill("5,5");
  await cell(p, "assumptions-dcf/revenueGrowth/y2").tap();
  await p.getByText(/Value unchanged/).waitFor();
  assert.equal(await cell(p, growth).locator(".cell-text").innerText(), before);
  const preloads = [];
  p.on("request", r => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/company/") && url.searchParams.has("_rsc")) preloads.push(url.pathname);
  });
  await go(p, "/");
  await p.getByText("Table", { exact: true }).first().tap();
  const rows = p.locator("table.screen tbody tr");
  assert.equal(await rows.count(), 50);
  await button(p, "Next").tap();
  await p.getByText("51–100 of " + count).waitFor();
  // Allow the browser's idle-time prefetch scheduler to run before navigating away.
  await p.waitForTimeout(750);
  await p.waitForLoadState("networkidle");
  await button(p, "Previous").tap();
  await p.getByText("1–50 of " + count).waitFor();
  assert.deepEqual(preloads, [], "Paging should not speculatively load every visible company");
  await rows.first().getByRole("checkbox").tap();
  await button(p, "Next").tap();
  await rows.first().getByRole("checkbox").tap();
  await p.getByText("2 companies side by side").waitFor();
  await p.locator("th.screen-company button").tap();
  await p.getByText("1–50 of " + count).waitFor();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const first = rows.first().locator("a.screen-name");
  const href = await first.getAttribute("href");
  assert.match(href, /^\/company\//);
  await first.tap();
  await p.waitForURL(new URL(href, base).href);
  await p.locator("#work h2").first().waitFor();
  console.log("Phone Sources, rotation, touch editing, comparison and full-universe sorting passed");
}

(async () => {
  for (const [engine, test] of [[chromium, desktop], [webkit, phone]]) {
    const browser = await engine.launch();
    try {
      const mobile = engine === webkit;
      const p = await browser.newPage({ viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 }, hasTouch: mobile, isMobile: mobile });
      p.setDefaultTimeout(10000);
      const errors = [];
      p.on("pageerror", e => errors.push(e.message));
      await test(p);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
