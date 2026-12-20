// Anonymous verification for a local production build, or for this project's
// public alias after promotion. Never follow a sign-in redirect or submit data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, webkit } from "playwright-core";
import Excel from "exceljs";
import parity from "./parity.cjs";
import { checkHeld } from "./journeySubjects.cjs";
import { leavingWindow } from "./interruptedPrefetch.mjs";

const { values: flags } = parseArgs({ options: { public: { type: "boolean" }, receipt: { type: "string" } } });
const port = Number(process.env.PORT || 3917);
assert(Number.isInteger(port) && port > 0 && port < 65536);
const origin = flags.public ? "https://deepvalue-app.vercel.app" : "http://127.0.0.1:" + port;
const read = path => JSON.parse(readFileSync(path, "utf8"));
const expected = read(".generated/market.json");
const { rows, ...version } = read(".generated/terminal.json");
const { peers } = read("src/data/demo/peers.json");
const company = ticker => rows.find(row => row.ticker === ticker);
const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const out = process.env.CHECK_OUT;
if (out) mkdirSync(out, { recursive: true });
if (flags.public) {
  assert.equal(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }), "", "A clean verified release checkout is required");
}
assert.equal(version.key, expected.key);
assert.equal(version.date, expected.date);
assert.equal(rows.length, expected.companies);
assert.equal(new Set(rows.map(row => row.ticker)).size, rows.length);
assert.equal(Object.keys(peers).length, expected.outsidePeers);
const wrong = id => (id[0] === "f" ? "e" : "f") + id.slice(1);
async function request(path, code = 200, peer = false) {
  const response = await fetch(origin + "/api/" + path, { redirect: "error", signal: AbortSignal.timeout(45000) });
  assert.equal(response.status, code, path.split("?")[0] + " status " + response.status);
  assert.match(response.headers.get("content-type"), /application\/json/);
  if (peer) {
    assert.equal(response.headers.get("x-market-snapshot"), expected.id);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  const body = await response.text();
  if (path === "market-status") {
    assert(Buffer.byteLength(body) <= 2048);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert(!["HIT", "STALE"].includes(response.headers.get("x-vercel-cache")));
  }
  const value = JSON.parse(body);
  if (code === 409) assert.deepEqual(Object.keys(value), ["error"]);
  return value;
}

async function health() {
  const { status, expected: due, revision, carried, ...actual } = await request("market-status");
  assert.deepEqual(actual, expected);
  // Carried issuers (scripts/refresh/carried.ts): exactly the Terminal rows flagged with the date their values are from.
  const flagged = rows.filter(row => row.carriedAsOf).map(row => row.ticker).sort();
  // The status counts and names the first few; its full list gives every carried issuer with its reasons, none left out.
  const list = await request("carried");
  assert(carried && carried.list === "/api/carried" && carried.count === list.count && list.issuers.length === list.count,
    "Carried issuers missing from the status");
  assert.deepEqual(carried.issuers, list.issuers.slice(0, carried.issuers.length).map(({ ticker, asOf, since }) => ({ ticker, asOf, since })));
  for (const { ticker, asOf, reasons } of list.issuers) {
    assert(reasons.length && reasons.every(r => typeof r === "string" && r.length), ticker + " carried without its reasons");
    if (asOf) assert.equal(company(ticker)?.carriedAsOf, asOf, ticker + " carried date");
  }
  assert.deepEqual(list.issuers.filter(c => c.asOf).map(c => c.ticker).sort(), flagged, "Carried rows differ from the status");
  assert.match(due, /^\d{4}-\d{2}-\d{2}$/);
  // The pinned Dec 18 fixture can be rehearsed before that close. The app
  // must explicitly withhold freshness until 4pm ET. Public verification
  // never accepts a future close or unknown freshness.
  const futureFixture = !flags.public && process.env.DEEP_REHEARSAL &&
    actual.date === "2026-12-18" && Date.now() < Date.parse("2026-12-18T21:00:00Z");
  assert.equal(status, futureFixture ? "unknown" : actual.date < due ? "overdue" : "current");
  if (flags.public || revision !== null) assert.equal(revision, sha);
  return { revision, status, due };
}

const first = await health();
const query = "terminal?symbols=" + rows.map(row => row.ticker).join(",") + "&snapshot=";
const { results, metrics, units, ...server } = await request(query + expected.key);
assert(metrics && units);
assert.deepEqual(server, version);
assert.equal(results.length, rows.length);
for (const [index, row] of rows.entries()) assert.deepEqual(results[index], row, "Terminal mismatch at " + row.ticker);
for (const [ticker, { quote, figures }] of Object.entries(peers)) {
  const { peer } = await request("peer/" + ticker + "?snapshot=" + expected.id, 200, true);
  assert.deepEqual(peer, { ...figures, price: quote.price, priceSource: quote.source, priceAsOf: quote.asOf }, "Peer mismatch at " + ticker);
  assert.equal(peer.priceAsOf, expected.date);
}
// Withheld issuers as served: a member's row masked and citing its filing, an outside peer served above as a peer at
// this close and never as a row of its own. A carried issuer's row is its last good release's, flagged and dated.
const register = read("src/data/universe/pending-filings.json"), store = read("src/data/universe/carried.json");
assert.deepEqual(checkHeld(register, results, expected.date, store), []);
// Every API serves a carried issuer (scripts/refresh/carried.ts) exactly as its last good release published it: that
// release's statements and close, dated, with its flag, never this week's close.
for (const { ticker, carry } of register.issuers.filter(i => i.carry?.from)) {
  const carried = JSON.parse(store.issuers[ticker].company);
  const co = await request("company/" + ticker + "?snapshot=" + expected.id);
  assert.deepEqual([co.quote, co.financials], [carried.quote, carried.financials], ticker + " company API is not its carried release's");
  assert.equal(co.carried?.asOf, carry.from.asOf, ticker + " company API carried date");
  assert.equal(co.carried?.note, company(ticker).note, ticker + " company API carried flag");
  const endpoint = company(ticker).kind === "operating" ? "peer/" : "kind-peer/";
  const { peer } = await request(endpoint + ticker + "?snapshot=" + expected.id, 200, true);
  assert.deepEqual([peer.price, peer.priceAsOf, peer.carriedAsOf, peer.carried], [carried.quote.price, carry.from.asOf, carry.from.asOf, company(ticker).note],
    ticker + " peer API is not its carried release's");
}
// One carried with no good values to keep is withheld with no close at all: none in its row (checkHeld) or its APIs.
for (const { ticker } of register.issuers.filter(i => i.carry && !i.carry.from && company(i.ticker))) {
  const co = await request("company/" + ticker + "?snapshot=" + expected.id);
  assert(co.quote === null && co.carried?.asOf === null, ticker + " company API serves a close for an issuer withheld without values");
  const endpoint = company(ticker).kind === "operating" ? "peer/" : "kind-peer/";
  const { peer } = await request(endpoint + ticker + "?snapshot=" + expected.id, 200, true);
  assert(peer.price === null && peer.priceAsOf === null, ticker + " peer API serves a close for an issuer withheld without values");
}
// The rest are served at this close (a carried one was checked above).
for (const ticker of ["HCA", "APD", "JPM", "HST"].filter(t => !register.issuers.some(i => i.ticker === t && i.carry))) {
  const co = await request("company/" + ticker + "?snapshot=" + expected.id);
  assert.equal(co.sources.marketID, expected.id);
  assert(co.sources.demoFinancials && co.sources.demoPrices);
  assert.equal(co.financials.identity.ticker, ticker);
  assert.equal(co.quoteError, null);
  assert.deepEqual(co.quote, read("src/data/demo/" + ticker + ".json").quote);
  assert.equal(co.quote.price, company(ticker).price);
  assert.equal(co.quote.asOf, expected.date);
}
for (const ticker of ["JPM", "HST"]) {
  const row = company(ticker);
  const { peer } = await request("kind-peer/" + ticker + "?kind=" + row.kind + "&snapshot=" + expected.id, 200, true);
  assert.equal(peer.price, row.price);
  assert.equal(peer.priceAsOf, row.price === null ? null : row.carriedAsOf ?? expected.date);
  assert.equal(peer.carriedAsOf, row.carriedAsOf);
  assert.equal(peer.kind, row.kind);
}
const attribution = await request("terminal/attribution?ticker=HCA&snapshot=" + expected.key);
for (const scenario of ["downside", "upside"]) {
  const item = attribution[scenario];
  assert.equal(item.start, company("HCA").valuation.dcf);
  assert(Math.abs(item.end - item.start - item.effects.reduce((sum, effect) => sum + effect.delta, 0)) < 1e-7);
}
for (const path of ["company/HCA", "peer/ACHC", "kind-peer/JPM"]) await request(path + "?snapshot=" + wrong(expected.id), 409);
for (const path of ["terminal?symbols=HCA", "terminal/attribution?ticker=HCA"]) await request(path + "&snapshot=" + wrong(expected.key), 409);
console.log(rows.length, "Terminal rows,", expected.outsidePeers, "outside peers and 5 stale-version checks passed");

const stampDate = iso => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const archive = JSON.parse(readFileSync("src/ai/saved/research-2026-12-08.jsonl", "utf8").split("\n")
  .find(line => line && JSON.parse(line).ticker === "HCA"));
const sizes = [[chromium, 1366, 900], [webkit, 390, 844], [webkit, 844, 390]];
for (const [driver, width, height] of sizes) {
  const touch = driver === webkit;
  const browser = await driver.launch();
  try {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, reducedMotion: "reduce" });
    context.setDefaultTimeout(30000);
    let page;
    let sameTab = false;
    const errors = [];
    const excused = [];
    // Excuse only an RSC prefetch interrupted by our own same-tab goto, on the
    // tab being left and before the destination commits. Every other error fails.
    let leaving = null;
    context.on("page", tab => tab.on("pageerror", error => {
      const text = new URL(tab.url()).pathname + " " + error.name + " " + error.message;
      (leaving?.excuses(tab, error) ? excused : errors).push(text);
    }));
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/ai/") && route.request().method() === "POST") {
        errors.push("Unexpected AI call");
        return route.abort();
      }
      return route.continue();
    });
    const activate = locator => touch ? locator.tap() : locator.press("Enter");
    const button = name => page.getByRole("button", { name, exact: true });
    async function visit(path) {
      if (!sameTab || !page) page = await context.newPage();
      leaving = leavingWindow(page, origin, origin + path);
      let response;
      try {
        response = await page.goto(origin + path, { waitUntil: "networkidle" });
      } finally {
        leaving.close();
        leaving = null;
      }
      assert.equal(response.status(), 200);
      assert.equal(new URL(page.url()).pathname, path.split("?")[0]);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path + " page overflow");
    }
    async function inspect(name) {
      if (out) await page.screenshot({ path: join(out, "release-" + width + "-" + name + ".png"), animations: "disabled" });
    }
    async function checkDate() {
      await activate(page.getByRole("button", { name: /Market data dates$/ }));
      const dialog = page.getByRole("dialog", { name: "Market data dates" });
      await dialog.getByText(stampDate(expected.date), { exact: true }).first().waitFor();
    }
    async function journey() {
      await visit("/");
      // Keep the refresh in flight across the navigation. The dialog already
      // has the first verified status. Never suppress an error from either page.
      let release, requested;
      if (sameTab) {
        const pending = Promise.withResolvers();
        release = pending.resolve;
        requested = page.waitForRequest(origin + "/api/market-status");
        await page.route(origin + "/api/market-status", async route => {
          await pending.promise;
          await route.continue();
        }, { times: 1 });
      }
      await checkDate();
      if (sameTab) await requested;
      if (!sameTab) await inspect("dates");
      await activate(button("Close"));
      try {
        await visit("/terminal");
      } finally {
        release?.();
      }
      if (await button("More").isVisible()) {
        await activate(button("More"));
        await activate(button("Sources and dates"));
      } else await activate(button("Sources"));
      await checkDate();
      if (!sameTab) await inspect("terminal");
      await visit("/company/HCA?view=memo");
      const archiveLink = page.locator('a[href="/research/HCA"]');
      assert((await archiveLink.getAttribute("aria-label") ?? await archiveLink.innerText()).includes(stampDate(archive.asOf)));
      await activate(archiveLink);
      await page.locator("#research ol li").first().waitFor();
      assert.equal(new URL(page.url()).pathname, "/research/HCA");
      assert.equal(await page.locator("#research ol li").count(), archive.citations.length);
      if (!sameTab) await inspect("archive");
      await visit("/company/HCA?view=dcf");
      const result = page.locator('[data-cell-id="dcf-summary/perShare/base"]');
      const displayed = Number((await result.innerText()).match(/\$([\d,]+\.\d\d)/)[1].replaceAll(",", ""));
      assert(Math.abs(displayed - company("HCA").valuation.dcf) <= 0.005001);
      if (!sameTab) await inspect("dcf");
      const [download] = await Promise.all([page.waitForEvent("download"), activate(button("Export to Excel"))]);
      const book = new Excel.Workbook();
      await book.xlsx.readFile(await download.path());
      const sheet = book.getWorksheet("DCF");
      parity.audit(sheet, displayed);
      assert(Math.abs(sheet.getCell("C90").result - company("HCA").valuation.dcf) < 1e-7);
      assert.deepEqual(errors, []);
      return displayed;
    }
    // Exercise both independent entry points and full document transitions
    // in a single WebKit tab. The reviewed research link is a real tap.
    const displayed = await journey();
    if (touch) {
      sameTab = true;
      page = await context.newPage();
      const start = page;
      assert.equal(await journey(), displayed);
      assert.equal(page, start);
      console.log("WebKit", width, height, "same-tab navigation passed" +
        (excused.length ? "; excused interrupted prefetch: " + excused.join("; ") : ""));
    }
    console.log(driver.name(), width, height, "dates, Terminal, research and HCA workbook passed");
  } finally {
    await browser.close();
  }
}
const last = await health();
assert.equal(last.revision, first.revision);
const receipt = { verified: new Date().toISOString(), origin, sha, ...expected, ...last, staleChecks: 5,
  browsers: sizes.map(([driver, w, h]) => [driver.name(), w, h]) };
if (flags.receipt) writeFileSync(flags.receipt, JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
console.log("Verified", origin, sha, expected.id, expected.date, expected.key, last.status);
