// Run against the local demo. Block generation even if a provider is configured.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";

const origin = "http://127.0.0.1:" + (process.env.PORT || 3147);
const errors = [];
// An issuer with a memo reviewed on the current evidence opens on it; any other opens on the model brief.
const briefs = JSON.parse(readFileSync("src/data/briefs.json", "utf8"));
// An issuer this release withholds pending SEC review keeps no reviewed memo and states no value per share
// (src/data/universe/pending-filings.json); its page cites each filing it waits on instead.
const register = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8"));
const held = new Map(register.issuers.map(i => [i.ticker, i.events.map(e => e.event.accession)]));
const archive = new Map(readFileSync("src/ai/saved/research-2026-12-08.jsonl", "utf8")
  .trimEnd().split("\n").map(line => { const row = JSON.parse(line); return [row.ticker, row]; }));
// Apollo's owned-insurer cross-check uses the current life insurers' median
// and the parent's reported effective tax rate. Keep the archived basis separate.
function atheneCrossCheck(row, asOf) {
  const label = "Retirement Services (Athene): earnings view after tax, a cross-check (not added)";
  assert.equal(row.facts.find(f => f.label === label)?.value, "$31,799 million");
  const { financials } = JSON.parse(readFileSync("src/data/demo/APO.json", "utf8"));
  const earnings = financials.sector.ltm.segments.find(s => s.name === "Retirement Services (Athene)").earnings.value;
  const annual = financials.annual.incomeStatements.at(-1);
  const rate = annual.incomeTaxExpense.value / annual.incomeBeforeTax.value;
  const snapshot = JSON.parse(readFileSync(".generated/terminal.json", "utf8"));
  assert.equal(snapshot.date, asOf);
  const life = ["AFL", "GL", "MET", "PFG", "PRU"];
  const ratios = life.map(ticker => snapshot.rows.find(r => r.ticker === ticker).priceEarnings)
    .sort((a, b) => a - b);
  assert(ratios.every(v => Number.isFinite(v) && v > 0));
  assert(Number.isFinite(earnings) && rate >= 0 && rate < 1);
  const millions = Math.round(earnings * (1 - rate) * ratios[2] / 1e6);
  return label + " $" + millions.toLocaleString("en-US") + " million";
}
const date = iso => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
for (const [driver, width, height, ticker] of [
  [chromium, 1440, 950, "APD"],
  [chromium, 1440, 950, "HIG"],
  [chromium, 1440, 950, "APO"],
  [webkit, 360, 760, "JPM"],
  [webkit, 390, 844, "APD"],
  [webkit, 844, 390, "NVDA"],
  [webkit, 932, 430, "HCA"],
  [webkit, 568, 320, "HST"],
  [webkit, 430, 932, "Q"],
  [webkit, 768, 1024, "PLD"],
  [chromium, 1280, 820, "AIG"],
  [chromium, 1920, 1080, "BRK-B"],
]) {
  const touch = driver === webkit;
  const browser = await driver.launch(!touch && !process.env.CI ? { channel: "chrome" } : {});
  try {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: touch, hasTouch: touch });
    page.setDefaultTimeout(9000);
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/ai/**", route => {
      if (route.request().method() !== "POST") return route.continue();
      errors.push("Unexpected AI request for " + ticker);
      return route.abort();
    });
    const press = async button => {
      await button.evaluate(el => el.scrollIntoView({ block: "center" }));
      if (touch) await button.tap();
      else await button.press("Enter");
    };
    const fits = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const response = await page.goto(origin + "/company/" + ticker + "?view=memo");
    assert.equal(response.status(), 200);
    const current = JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).quote;
    const row = archive.get(ticker);
    const reviewed = "reviewDigest" in briefs[ticker];
    const byline = page.getByText((reviewed ? "Saved AI memo · Reviewed by AI" : "Current model brief") + " · Price on " + date(current.asOf), { exact: true });
    await byline.waitFor();
    await page.getByRole("button", { name: "Memo", exact: true }).first().waitFor();
    // An operating company's tab remounts once during hydration, so wait for the article rather than count it at once.
    await page.locator("article section").first().waitFor({state:"visible"});
    if (reviewed) await page.waitForFunction(() => document.querySelectorAll("article section").length === 5);
    else assert.doesNotMatch(await page.locator("body").innerText(), /Reviewed by AI/);
    await byline.waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /\b(?:Claude|Sonnet|Haiku|GPT[- ]?\d+|Gemini|OpenAI)\b/i);
    assert.equal(await page.locator(".memo-unsupported").count(), 0);
    let count = 0;
    if (held.has(ticker)) {
      assert(!reviewed && briefs[ticker].model === null, ticker + " keeps a reviewed memo while withheld");
      await page.getByText("Valuation held at last published values", { exact: true }).first().waitFor();
      await page.getByText(/No current value per share is stated until a reviewer records a decision/).first().waitFor();
      const body = await page.locator("body").innerText();
      for (const accession of held.get(ticker).slice(0, 3)) assert(body.includes(accession), ticker + " " + accession);
      assert.equal(await page.locator('article [data-cell-id^="memo/"]').count(), 0);
      await fits();
    } else {
      const panel = page.locator("[data-memo-evidence]");
      const cited = panel.getByRole("button", { name: /Cited figures/ });
      const all = panel.getByRole("button", { name: /Full model evidence/ });
      const cells = panel.locator("[data-cell-id]:visible");
      assert.equal(await cells.count(), 0);
      await fits();
      await press(cited);
      assert.equal(await cited.getAttribute("aria-expanded"), "true");
      count = await cells.count();
      // A withheld local valuation can have only a warning and no figures.
      const figure = page.locator('article [data-cell-id^="memo/"]').first();
      if (!count) {
        assert(!reviewed && briefs[ticker].model === null);
        assert.equal(await figure.count(), 0);
        await panel.getByText("No figures in this memo match the current model.").waitFor();
      }
      const citedLabels = [...new Set((await cells.locator("span:first-child").allTextContents()).map(label => label.replace(/\s+/g, " ").trim()))];
      assert.equal(await panel.locator("table:visible").count(), 0);
      const prose = (await page.locator("article").textContent()).replace(/\s+/g, " ");
      for (const amount of await cells.locator(".figures").allTextContents()) {
        assert(prose.includes(amount), ticker + " cited an amount outside its prose");
      }
      await fits();
      await press(all);
      assert.equal(await cited.getAttribute("aria-expanded"), "false");
      assert(await cells.count() > 0);
      const expanded = (await panel.innerText()).replace(/\s+/g, " ");
      // A reviewed memo can cite more amounts than the model has facts (one fact can hold a range),
      // so the full evidence must contain every cited fact rather than outnumber the citations.
      // A specialist memo can also cite the dated quote, which the page header shows instead.
      for (const label of citedLabels) if (label !== "Share price") assert(expanded.includes(label), ticker + " cites " + label + " outside the full evidence");
      if (ticker === "HIG") assert(expanded.includes("Combined ratio the 10-K states, Personal Insurance"));
      if (ticker === "APO") assert(expanded.includes(atheneCrossCheck(row, current.asOf)));
      await fits();
      await press(all);
      assert.equal(await cells.count(), 0);
      if (count) {
        await press(figure);
        assert.equal(await figure.getAttribute("aria-pressed"), "true");
      }
    }
    await press(page.getByRole("link", { name: "Reviewed research · " + date(row.asOf) }));
    await page.getByText(/Saved AI memo · Reviewed by AI/).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /\b(?:Claude|Sonnet|Haiku|GPT[- ]?\d+|Gemini|OpenAI)\b/i);
    assert.equal(await page.locator("article section").count(), 5);
    assert.equal(await page.locator("#research ol li").count(), row.citations.length);
    assert((await page.locator("#research").innerText()).includes("Price on " + date(row.asOf)));
    await fits();
    const amounts = await page.locator("#research ol li a").evaluateAll(links =>
      links.map(el => [el.hash, el.lastElementChild.textContent]));
    assert.deepEqual(amounts, row.citations.map(({fact, amount}) => ["#fact-" + fact, amount]));
    const first = page.locator('#research article a').first();
    const id = await first.getAttribute("href");
    await press(first);
    await page.locator(id + ":target").waitFor();
    const original = row.facts[Number(id.split("-")[1])];
    assert.equal(await page.locator(id + " dt").textContent(), original.label);
    assert.equal(await page.locator(id + " dd").first().textContent(), original.value);
    await fits();
    await press(page.getByRole("link", { name: "Current memo", exact: true }));
    await byline.waitFor();
    console.log(ticker, width, held.has(ticker) ? "withheld," : count + " current and", row.citations.length, "archived citations verified");
  } finally {
    await browser.close();
  }
}
assert.deepEqual(errors, []);
