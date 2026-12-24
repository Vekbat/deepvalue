// Run against the local demo. Block generation even if a provider is configured.
// MEMO_SHOTS=<dir> also saves a screenshot of each Memo tab as checked.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { journeySubjects } from "./journeySubjects.cjs";
import { chromium, webkit } from "playwright-core";

const origin = "http://127.0.0.1:" + (process.env.PORT || 3147);
const errors = [];
// An issuer with a memo reviewed on the current evidence opens on it; any other opens on the model brief.
const briefs = JSON.parse(readFileSync("src/data/briefs.json", "utf8"));
// An issuer this release withholds pending SEC or model review keeps no reviewed memo and states no value per share
// (src/data/universe/pending-filings.json); its page cites each filing it waits on, or the checks it failed, instead.
const register = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8"));
const { carries } = journeySubjects(register, []);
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
// After a refresh moves the evidence, a reviewed memo is dated research beneath the live brief, or withdrawn by a rule
// (src/workspace/datedMemo.ts). The committed snapshot pins every memo, so these journeys run only on a refreshed one.
const pinOf = ticker => held.has(ticker) ? undefined : briefs[ticker].dated;
const datedTickers = Object.keys(briefs).filter(t => pinOf(t) && !pinOf(t).stale);
const staleTickers = Object.keys(briefs).filter(t => pinOf(t)?.stale);
const operating = t => !JSON.parse(readFileSync("src/data/demo/" + t + ".json", "utf8")).financials.kind;
const pick = (list, test) => list.find(test) ?? list[0];
const refreshed = [
  ...(datedTickers.length ? [
    [chromium, 1366, 900, pick(datedTickers, operating)],
    [webkit, 390, 844, pick(datedTickers, t => !operating(t))],
    [webkit, 844, 390, pick(datedTickers.slice(1), operating)],
  ] : []),
  ...(staleTickers.length ? [
    [chromium, 1366, 900, staleTickers[0]],
    [webkit, 390, 844, pick(staleTickers, t => !operating(t))],
  ] : []),
].filter(([, , , t]) => t);
// A memo the lane wrote marks its own figures (src/workspace/slotMemo.ts). Once some are published, two current ones are
// read, at desktop and phone width, and two dated ones.
const REWRITTEN = "src/ai/saved/memos-rewritten.json";
const rewritten = existsSync(REWRITTEN) ? JSON.parse(readFileSync(REWRITTEN, "utf8")) : {};
const inSlots = (t, digest) => Boolean(rewritten[t]?.slots) && rewritten[t].digest === digest;
const slotCurrent = Object.keys(briefs).filter(t => "reviewDigest" in briefs[t] && !held.has(t) && inSlots(t, briefs[t].digest));
const slotDated = datedTickers.filter(t => inSlots(t, pinOf(t).digest));
const slotted = [slotCurrent, slotDated].flatMap(list => [[chromium, 1366, 900, list[0]], [webkit, 390, 844, list.at(-1)]]).filter(([, , , t]) => t);
const shots = process.env.MEMO_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const seen = { dated: 0, stale: 0, scaled: 0 };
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
  ...refreshed,
  ...slotted,
].filter(([, , , ticker]) => !carries.has(ticker))) {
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
    // A figure written with a scale ("$1,340 million") keeps it when selected inline, as Cited figures lists it.
    const SCALED = /^\S+ (?:thousand|million|billion|trillion)\b/i;
    const keepsScale = async (cells) => {
      const labels = await cells.evaluateAll(els => els.map(el => el.getAttribute("aria-label")));
      const at = labels.findIndex(text => SCALED.test(text.slice(0, text.indexOf(": "))));
      if (at < 0) return 0;
      const amount = labels[at].slice(0, labels[at].indexOf(": "));
      await press(cells.nth(at));
      await page.locator("#source-anchor").filter({ hasText: amount }).first().waitFor();
      assert.equal((await page.locator("#source-anchor").first().innerText()).trim(), amount, ticker + " selected " + amount);
      return 1;
    };
    const response = await page.goto(origin + "/company/" + ticker + "?view=memo");
    assert.equal(response.status(), 200);
    const current = JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).quote;
    const row = archive.get(ticker);
    const reviewed = "reviewDigest" in briefs[ticker];
    const pin = pinOf(ticker);
    const close = pin ? date(pin.asOf) + " close" : null;
    // The memo's byline, in the workspace (#work), shown. A streamed part of the page waits in a hidden
    // <div hidden id="S:n"> outside #work until React's batched reveal moves it into place, up to 2.3 seconds after the
    // first paint. A page whose scripts are cached can hydrate and render the tab before then, so for that time the
    // document holds the byline twice, one copy hidden (CI on main at b5f4940e and on 7290d3c3: "resolved to 2
    // elements", both hidden). Once the reveal has run, the page holds it exactly once.
    const bylineText = (reviewed ? "Saved AI memo · Reviewed by AI" : "Current model brief") + " · Price on " + date(current.asOf);
    const byline = page.locator("#work").getByText(bylineText, { exact: true });
    const shown = async () => {
      await byline.waitFor();
      await page.waitForFunction(text => [...document.querySelectorAll("p")].filter(p => p.textContent === text).length === 1, bylineText);
    };
    await shown();
    await page.getByRole("button", { name: "Memo", exact: true }).first().waitFor();
    // An operating company's tab remounts once during hydration, so wait for the article rather than count it at once.
    // The live brief's article comes first; a dated memo's follows it in its own section.
    await page.locator("article section").first().waitFor({state:"visible"});
    if (reviewed) await page.waitForFunction(() => document.querySelector("article")?.querySelectorAll("section").length === 5);
    // A dated memo carries its own attribution, inside its own section only.
    else if (pin && !pin.stale) assert.doesNotMatch(await page.locator("article").first().innerText(), /Reviewed by AI/);
    else assert.doesNotMatch(await page.locator("body").innerText(), /Reviewed by AI/);
    await shown();
    assert.doesNotMatch(await page.locator("body").innerText(), /\b(?:Claude|Sonnet|Haiku|GPT[- ]?\d+|Gemini|OpenAI)\b/i);
    assert.equal(await page.locator(".memo-unsupported").count(), 0);
    let count = 0;
    if (held.has(ticker)) {
      assert(!reviewed && briefs[ticker].model === null, ticker + " keeps a reviewed memo while withheld");
      await page.getByText("Valuation held at last published values", { exact: true }).first().waitFor();
      await page.getByText(/No current value per share is stated until (?:a reviewer records a decision|the hold ends)/).first().waitFor();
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
      const prose = (await page.locator("article").first().textContent()).replace(/\s+/g, " ");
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
      if (ticker === "APO" && !["AFL", "GL", "MET", "PFG", "PRU"].some(t => carries.get(t)?.from === null)) assert(expanded.includes(atheneCrossCheck(row, current.asOf)));
      await fits();
      await press(all);
      assert.equal(await cells.count(), 0);
      if (count) {
        await press(figure);
        assert.equal(await figure.getAttribute("aria-pressed"), "true");
        seen.scaled += await keepsScale(page.locator('article').first().locator('[data-cell-id^="memo/"]'));
      }
    }
    const notice = page.getByText(/has been withdrawn since the /);
    const section = page.locator("#reviewed-memo");
    if (pin && !pin.stale) {
      seen.dated++;
      // The close is named before the memo's first figure, and every figure opens its stored fact at that close.
      await section.getByText("Reviewed memo · " + close, { exact: true }).waitFor();
      assert.equal(await notice.count(), 0);
      const label = await section.locator("p").first().textContent();
      assert.equal(label, "Reviewed memo · " + close, ticker + " dated memo must open with its close");
      const cells = section.locator('article [data-cell-id^="dated/"], h2 [data-cell-id^="dated/"]');
      const labels = await cells.evaluateAll(els => els.map(el => el.getAttribute("aria-label")));
      assert(labels.length > 0, ticker + " dated memo states no figures");
      for (const text of labels) assert(text.endsWith(", at the " + close + ". Show the stored evidence."), ticker + " " + text);
      assert.equal(await section.locator('[data-cell-id^="memo/"]').count(), 0, ticker + " dated memo cites the live model");
      seen.scaled += await keepsScale(cells);
      const jump = page.getByRole("link", { name: date(pin.asOf).split(",")[0] + " memo · Jump to reviewed memo from the " + close, exact: true });
      const archiveLink = page.getByRole("link", { name: date(row.asOf).split(",")[0] + " archive · Open research from " + date(row.asOf), exact: true });
      assert.equal(await archiveLink.getAttribute("href"), "/research/" + ticker);
      if (width === 1366) {
        const fitsHeader = await jump.evaluate(el => {
          const header = el.closest("header");
          const title = header.querySelector("h2").getBoundingClientRect();
          const links = [...header.querySelectorAll("a")].map(a => a.getBoundingClientRect());
          return links.every(link => Math.abs(link.top - title.top) < 2 && link.left >= title.right);
        });
        assert(fitsHeader, ticker + " wraps the memo links below the title");
      }
      await press(jump);
      await page.waitForFunction(() => location.hash === "#reviewed-memo");
      const first = section.locator('article [data-cell-id^="dated/"]').first();
      await press(first);
      assert.equal(await first.getAttribute("aria-pressed"), "true");
      await page.getByText("Stored with the reviewed memo at the " + close, { exact: false }).first().waitFor();
      await page.getByText("Stored with a dated memo", { exact: true }).first().waitFor();
      assert.equal(await page.getByText("Entered by you", { exact: true }).count(), 0, ticker + " dated figure reads as entered by the analyst");
      const stored = section.locator("[data-dated-memo-evidence]");
      const evidence = stored.getByRole("button", { name: "Stored evidence · " + close });
      await press(evidence);
      assert.equal(await evidence.getAttribute("aria-expanded"), "true");
      const listed = (await stored.innerText()).replace(/\s+/g, " ");
      for (const text of labels.slice(0, 12)) {
        const fact = text.slice(text.indexOf(": ") + 2, text.lastIndexOf(", at the "));
        assert(listed.includes(fact), ticker + " cites " + fact + " outside its stored evidence");
      }
      await press(evidence);
      if (!touch) {
        // Keyboard order: the live brief's links and figures, its evidence, then the dated memo's figures and evidence.
        await archiveLink.focus();
        await page.keyboard.press("Tab");
        assert(await jump.evaluate(el => el === document.activeElement), ticker + " archive must precede the memo jump");
        const order = [];
        // Stop on leaving the dated memo: past it, focus can wrap round the page to the live brief again.
        for (let i = 0; i < 400; i++) {
          await page.keyboard.press("Tab");
          const at = await page.evaluate(() => {
            const el = document.activeElement;
            return el?.closest("#reviewed-memo") ? "dated:" + (el.getAttribute("data-cell-id") ?? el.textContent.trim())
              : el?.closest("[data-memo-evidence]") ? "live-evidence" : el?.getAttribute("data-cell-id")?.startsWith("memo/") ? "live" : "other";
          });
          if (!at.startsWith("dated:") && order.at(-1)?.startsWith("dated:")) break;
          order.push(at);
        }
        const firstDated = order.findIndex(x => x.startsWith("dated:"));
        assert(firstDated > 0 && order.lastIndexOf("live-evidence") < firstDated && order.lastIndexOf("live") < firstDated, ticker + " focus order " + order.slice(0, 40));
        assert(order.slice(firstDated).some(x => x.startsWith("dated:Stored evidence")), ticker + " stored evidence unreachable by keyboard");
        assert(order.filter(x => x.startsWith("dated:dated/")).length >= labels.length, ticker + " dated figures unreachable by keyboard");
      }
      // The close stays in view for as long as any of the dated memo is: deep in its last section the label is still
      // on screen, under the company bar where that sticks, and nothing covers it.
      await page.keyboard.press("Escape");
      await section.locator("article > section").last().locator("p").last().scrollIntoViewIfNeeded();
      const stuck = await page.evaluate(() => {
        const label = document.querySelector("[data-dated-memo-label]");
        const box = label.getBoundingClientRect();
        const bar = parseFloat(getComputedStyle(label).getPropertyValue("--sheet-sticky-top")) || 0;
        const hit = document.elementFromPoint(box.left + 8, box.top + box.height / 2);
        const article = label.parentElement.querySelector("article").getBoundingClientRect();
        return { top: Math.round(box.top), bottom: Math.round(box.bottom), bar, height: innerHeight, covered: !label.contains(hit),
          articleTop: Math.round(article.top) };
      });
      assert(stuck.top >= stuck.bar - 1 && stuck.bottom <= stuck.height && !stuck.covered, ticker + " dated label out of view " + JSON.stringify(stuck));
      if (shots) await page.screenshot({ path: join(shots, ticker + "-" + width + "x" + height + "-dated-deep.png") });
      await section.scrollIntoViewIfNeeded();
      await fits();
    } else {
      assert.equal(await section.count(), 0, ticker + " shows a dated memo");
      if (pin?.stale) {
        seen.stale++;
        await notice.waitFor();
        const text = (await notice.first().innerText()).replace(/\s+/g, " ");
        assert(text.startsWith("The reviewed memo from the " + close + " has been withdrawn since the " + date(pin.withdrawn) + " close, "
          + "until a new memo is reviewed: "), text);
        assert.doesNotMatch(text, /\$/);
      } else assert.equal(await notice.count(), 0, ticker + " shows a refresh notice");
    }
    if (shots) await page.screenshot({ path: join(shots, ticker + "-" + width + "x" + height + (pin ? pin.stale ? "-stale" : "-dated" : "") + ".png") });
    await press(pin && !pin.stale ? page.locator('a[href="/research/' + ticker + '"]') : page.getByRole("link", { name: "Reviewed research · " + date(row.asOf) }));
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
    await shown();
    console.log(ticker, width, held.has(ticker) ? "withheld," : count + " current and", row.citations.length, "archived citations verified",
      pin ? pin.stale ? "· reviewed memo withdrawn: " + pin.stale.join(", ") : "· dated memo of the " + close + " verified" : "");
  } finally {
    await browser.close();
  }
}
assert.deepEqual(errors, []);
// On a refreshed snapshot, both paths were walked: a dated memo shown and, when any rule fired, one withdrawn.
assert(seen.scaled > 0, "No figure written with a scale was selected inline");
assert.equal(seen.dated > 0, datedTickers.length > 0);
assert.equal(seen.stale > 0, staleTickers.length > 0);
