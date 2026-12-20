// Local-only checks. This browser profile is temporary and starts without personal data.
import expected from "./terminalExpected.cjs";
import { chromium } from "playwright-core";
import { existsSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
const { universe, chemicalCount, count, apd, dis, specialty, terminalSubject } = expected;
// Air Products demonstrates the peer and stress tools. If this release withholds it pending SEC review
// (src/data/universe/pending-filings.json), the next published issuer whose estimates the check prices on its own does
// (journeySubjects.cjs), and a withheld Air Products or Disney is checked for its held presentation instead.
const lead = { ...terminalSubject, scope: terminalSubject.ticker === "APD" ? /^Chemicals/ : /^All companies/ };
const heldSubjects = Object.entries({ APD: apd, DIS: dis }).filter(([, e]) => e.held).map(([ticker]) => ticker);
const disagreements = universe.tickers.length + " of " + universe.eligible + " eligible companies";
const root = join(process.env.HOME, "Library/Caches/ms-playwright");
const install =
  existsSync(root) &&
  readdirSync(root)
    .filter((d) => d.startsWith("chromium-"))
    .map((d) =>
      join(root, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    )
    .find((p) => existsSync(p));
const out = process.env.TERMINAL_CHECK_DIR || mkdtempSync(join(tmpdir(), "deepvalue-terminal-"));
console.log("Terminal checks", out);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || install || undefined });
const origin = "http://127.0.0.1:" + (process.env.PORT || 3147);
const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
page.setDefaultTimeout(9000);
const errors = [],
  checks = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text().slice(0, 250));
});
page.on("response", (r) => {
  if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname);
});
page.on("requestfailed", (r) => {
  if (!r.failure()?.errorText?.includes("ABORTED"))
    errors.push(r.failure()?.errorText + " " + new URL(r.url()).pathname);
});
const button = (name, parent = page) => parent.getByRole("button", { name, exact: true });
const nav = async (name) => {
  const mobile = page.viewportSize().width <= 928;
  const menu = page.locator(mobile ? ".dv-mobile-nav" : ".dv-desktop-nav");
  if (mobile && !["Monitor", "Compare"].includes(name)) {
    await button("More", menu).click();
    await button(name, page.getByRole("dialog")).click();
  } else if (name === "Compare") await menu.getByRole("button", { name: /^Compare\b/ }).click();
  else await button(name, menu).click();
};
const list = async (name) => {
  await page.getByRole("button", { name: /^Coverage list/ }).click();
  await page.locator(".dv-lists button").filter({ hasText: name }).first().click();
};
const command = async (q) => {
  await page.keyboard.press("Control+k");
  const input = page.getByLabel("Command or company");
  await page.waitForFunction(() => document.activeElement?.ariaLabel === "Command or company");
  assert(await input.evaluate((el) => el === document.activeElement));
  await input.fill(q);
  await input.press("Enter");
};
const shot = (name) => page.screenshot({ path: out + "/" + name + ".png", animations: "disabled" });
async function check(width, name) {
  await page.evaluate(() => document.fonts.ready);
  const values = await page.evaluate(() => ({
    width: innerWidth,
    content: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll(".dv-terminal button,.dv-terminal a")]
      .filter(
        (el) =>
          el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3 && getComputedStyle(el).overflow === "visible",
      )
      .slice(0, 6)
      .map((el) => el.innerText.slice(0, 32)),
  }));
  checks.push({ name, ...values });
  if (values.content > width) errors.push(name + " overflow " + JSON.stringify(values));
}
try {
  await page.goto(origin + "/terminal", { waitUntil: "domcontentloaded", timeout: 100000 });
  await page.locator(".dv-chart").first().waitFor({ timeout: 90000 });
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.locator(".dv-peer-test").first().waitFor();
  assert.equal(await page.locator(".dv-ticker").count(), universe.tickers.length);
  await page.getByText(disagreements).waitFor();
  assert.equal(await page.locator("tr[aria-selected=true]").getAttribute("data-ticker"), universe.tickers[0]);
  await page.evaluate(() => document.fonts.ready);
  await shot("monitor-1440");
  await list(/^Chemicals/);
  await page.getByLabel("Sort companies").selectOption("ticker");
  assert.equal(await page.locator(".dv-ticker").count(), chemicalCount);
  await command("APD");
  await page.locator('tr[aria-selected=true][data-ticker="APD"]').waitFor();
  await page.locator("tr[aria-selected=true]").first().focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  assert(await page.getByLabel("Compare CF").isChecked());
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await command("Show valuation disagreements");
  await page.getByText(disagreements).waitFor();
  assert.equal(await page.locator(".dv-ticker").count(), universe.tickers.length);
  await command(
    "Find US specialty chemicals companies trading below 15x EV/EBITDA with positive revenue growth, EBITDA margins above 15% and net leverage below 3x.",
  );
  assert.deepEqual(
    await page.locator(".dv-coverage tbody tr").evaluateAll((a) => a.map((r) => r.dataset.ticker).sort()),
    specialty,
  );
  await button("Filters").click();
  assert.equal(await page.getByLabel("Screen field").count(), 4);
  await button("Clear filters").click();
  await button("Show " + count + " results").click();
  await page.getByLabel("Filter list").fill("zzzzzz");
  await page
    .locator(".dv-empty")
    .getByText(/No matching companies/)
    .waitFor();
  await button("Clear search", page.locator(".dv-empty")).click();
  assert.equal(await page.locator(".dv-ticker").count(), count);
  // A withheld subject's inspector cites each filing it waits on, reachable from the keyboard, and tests no peers.
  for (const ticker of heldSubjects) {
    await command(ticker);
    const warning = page.locator(".dv-issuer-warning");
    await warning.locator("summary").focus();
    await page.keyboard.press("Enter");
    const carry = expected.carries.get(ticker);
    if (carry) assert.equal(await warning.locator("[data-carried-reasons] li").count(), carry.reasons.length);
    if (expected.heldFilings[ticker].length) {
      const filing = warning.locator(".dv-held-filings a").first();
      await filing.waitFor();
      assert.match(await filing.getAttribute("href"), /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//);
      await page.keyboard.press("Tab");
      assert(await filing.evaluate((el) => el === document.activeElement));
    }
    assert.equal(await page.getByLabel("Omit one peer").count(), 0);
    assert.equal(await page.locator(".dv-base-chart").count(), carry?.from ? 1 : 0);
    await shot("held-" + ticker.toLowerCase());
    await page.keyboard.press("Escape");
  }
  await list(lead.scope);
  await command(lead.ticker);
  await page.getByLabel("Omit one peer").locator(`option[value="${lead.omit}"]`).waitFor({ state: "attached" });
  for (const width of [1440, 1280, 1920, 768, 430, 390, 360]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 960 });
    await nav("Monitor");
    await page.locator(".dv-ticker").first().waitFor();
    await page.evaluate(() => scrollTo(0, 0));
    await check(width, "Monitor");
    if (width === 390) await shot("monitor-" + width);
    await page
      .getByRole("button", { name: new RegExp(`^Inspect ${lead.ticker} .*${lead.name}`) })
      .first()
      .click();
    await page.getByLabel("Omit one peer").selectOption(lead.omit);
    await page.locator(".dv-peer-result").getByText(lead.without, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Peers", exact: true }).click();
    await page.getByRole("heading", { name: "Peer sensitivity" }).waitFor();
    await page.getByText(lead.without, { exact: true }).first().waitFor();
    await check(width, "Peers");
    if (width === 390 || width === 1440) await shot("peers-" + width);
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    if (width === 360 || width === 390 || width === 1440) {
      await page.getByText("DCF scenario attribution").click();
      await page.getByRole("button", { name: "Bull", exact: true }).click();
      await page.getByText("Stress both operating cases").click();
      await page.locator("input[name=wacc]").fill("25");
      await page.getByText("Recalculate stress").click();
      await page.getByText(/Applied changes/).waitFor();
      if (width === 1440) {
        await page.getByText(/Valuation versions ·/).click();
        await page.getByLabel("Version name").fill("Test stress");
        await page.getByText("Save version", { exact: true }).click();
        await page.getByText("Reapply to current data").waitFor();
      }
      await check(width, "Valuation attribution");
      await page.locator(".dv-attribution > summary").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot("stress-" + width);
      await page.getByText("DCF scenario attribution").click();
    }
    if (width <= 928) await button("Back to list").click();
    else await page.keyboard.press("Escape");
    for (const [desk, title] of [
      ["Charts", "Historical series"],
      ["Deals", "Deal book"],
      ["Research", "Compare company disclosures"],
      ["Portfolio", "Portfolio"],
      ["Inbox", "Research inbox"],
    ]) {
      await nav(desk);
      await page.getByRole("heading", { name: title, exact: true }).first().waitFor();
      if (desk === "Deals" && width === 1440) {
        await page.getByText("Use verified completions").click();
        await page
          .locator(".deal-caption")
          .getByText(/25.10%/)
          .waitFor();
        await page.locator(".deal-book").getByText(/14.99/).first().waitFor();
        await page.getByText("Select results").click();
        await page.getByLabel("New group name").fill("Closed chemicals");
        await page.getByText("Save group", { exact: true }).click();
      }
      if (desk === "Charts") await page.locator(".dv-plot").waitFor();
      if (desk === "Portfolio" && !expected.exposure) {
        await page.getByText(/Example unavailable/).waitFor();
        continue;
      }
      if (desk === "Portfolio" && width === 1440)
        await page
          .getByText(/Try one share/)
          .first()
          .click();
      if (desk === "Research" && [1440, 390].includes(width)) {
        await page.getByText("Run review").click();
        await page.getByRole("heading", { name: "Operating comparison" }).waitFor();
      }
      if (desk === "Portfolio" && [1440, 390].includes(width)) {
        const fixture = [
          "date,ticker,close,adjusted,volume",
          ...["APD", "LIN", "PPG", "IDX"].flatMap((t, i) =>
            [6, 7, 8].map((day, j) => "2025-01-0" + day + "," + t + ",," + (100 + j * (i + 1)) + ","),
          ),
        ].join("\n");
        await page
          .getByLabel("Price history")
          .setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer: Buffer.from(fixture) });
        await page.getByLabel("Weight date").selectOption("2025-01-06");
        await page.getByLabel("Benchmark").selectOption("IDX");
        await page.getByText("Calculate performance").click();
        await page.getByText("Return correlations").click();
        await check(width, "Returns");
        await nav("Inbox");
        await nav("Portfolio");
        await page.getByText("Rebalance at saved closes").waitFor();
      }
      await page.evaluate(() => scrollTo(0, 0));
      await check(width, desk);
      if ([390, 1440].includes(width)) await shot(desk.toLowerCase() + "-" + width);
      if (desk === "Charts" && [360, 1440].includes(width)) {
        await page.getByText("Daily", { exact: true }).click();
        const fixture = [
          "date,ticker,close,adjusted,volume,ev,ltm_ebitda,published,source,event",
          ...Array.from(
            { length: 20 },
            (_, i) =>
              "2025-01-" +
              String(i + 1).padStart(2, "0") +
              ",TEST,5,5,1," +
              (i + 1) * 100 +
              ",100,2024-12-31,fixture," +
              (i === 19 ? "earnings" : ""),
          ),
        ].join("\n");
        await page
          .locator(".dv-charts input[type=file]")
          .setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer: Buffer.from(fixture) });
        await page.getByLabel("Series", { exact: true }).selectOption("EV / EBITDA bands");
        await page.getByText("Median · 10.5", { exact: true }).first().waitFor();
        await page.locator(".dv-charts p").filter({ hasText: "2025-01-20 · earnings" }).first().waitFor();
        await check(width, "Rolling multiples");
      }
    }
    console.log(width, checks.length, "checks", errors.length, "errors");
  }
  await nav("Monitor");
  await command(lead.ticker);
  await page.getByLabel("Omit one peer").locator(`option[value="${lead.omit}"]`).waitFor({ state: "attached" });
  await page.getByLabel("Question", { exact: true }).fill("Review close assumptions");
  await button("Save to Inbox").click();
  await button("Back to list").click();
  await nav("Inbox");
  await page.getByText("Review close assumptions").waitFor();
  await page.getByText("Freeze current results").click();
  await page.getByText(/0 changes/).waitFor();
  await page.reload();
  await page.locator(".dv-ticker").first().waitFor();
  await nav("Inbox");
  await page.getByText("Review close assumptions").waitFor();
  await command("APD financials");
  await page.waitForURL("**/company/APD?view=financials");
  await page.getByText("Financials", { exact: true }).first().waitFor({ state: "attached" });
  await check(360, "Financials");
  assert.deepEqual(errors, []);
} catch (e) {
  await page.screenshot({ path: join(out, "failure.png") });
  console.error(errors.slice(0, 6));
  throw e;
} finally {
  writeFileSync(out + "/checks.json", JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
}
