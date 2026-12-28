// Isolated demo profiles only. The WebKit checks simulate touch and rotation, not a physical phone.
import expected from "./terminalExpected.cjs";
import { chromium, webkit } from "playwright-core";
import excel from "exceljs";
import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leavingWindow, reloadWindow } from "./interruptedPrefetch.mjs";

const url = "http://127.0.0.1:" + (process.env.PORT || 3147) + "/terminal";
const origin = new URL(url).origin;
const output = process.env.TERMINAL_CHECK_DIR || mkdtempSync(join(tmpdir(), "deepvalue-flows-"));
mkdirSync(output, { recursive: true });
const storage = "deepvalue:terminal:v1";
const basket = "deepvalue:holdings:tab:v1";
const { carries, usd, day, date, universe, count, chemicalCount, chemical, dis, apd, prices, ordered, exposure, heldFilings, heldChecks,
  flowsSubject: subject } = expected;
// Disney carries the peer test and Air Products the estimate steps. This release may withhold either pending SEC review
// (src/data/universe/pending-filings.json): a withheld subject's steps check its held inspector instead, and the peer
// test runs on the next published issuer whose estimates the check prices on its own (journeySubjects.cjs).
const withoutPeer = new RegExp("Without " + subject.omit + ".*" + RegExp.escape(subject.without), "s");
const button = (root, name) => root.getByRole("button", { name, exact: true });
const grid = ".dv-coverage";

async function profile(browser, width, height, mobile) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  const excused = [];
  // As in public.mjs: excuse only WebKit's RSC prefetch that our own goto, reload or back navigation interrupts, on the
  // page being left and before the next document commits (interruptedPrefetch.mjs). Every other error fails.
  let leaving = null;
  page.on("pageerror", (e) => (leaving?.excuses(page, e) ? excused : errors).push(e.message));
  const leave = async (window, go) => {
    leaving = window;
    try {
      return await go();
    } finally {
      window.close();
      leaving = null;
    }
  };
  const goto = (to, options) => leave(leavingWindow(page, origin, to), () => page.goto(to, options));
  const reload = () => leave(reloadWindow(page, origin), () => page.reload({ waitUntil: "domcontentloaded" }));
  await page.route("**/api/ai/**", (route) => {
    if (route.request().method() !== "GET") {
      errors.push("Unexpected paid request");
      return route.abort();
    }
    return route.continue();
  });
  const act = (locator) => (mobile ? locator.tap() : locator.click());
  const press = (name, root = page) => act(button(root, name));
  const workbook = async (name, root = page) => {
    const [file] = await Promise.all([page.waitForEvent("download"), press(name, root)]);
    const book = new excel.Workbook();
    await book.xlsx.readFile(await file.path());
    return book;
  };
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      name + " page overflow",
    );
    await page.screenshot({ path: join(output, width + "-" + name + ".png"), animations: "disabled" });
  };
  const nav = async (name) => {
    const bar = page.locator(mobile ? ".dv-mobile-nav" : ".dv-desktop-nav");
    if (mobile && !["Monitor", "Compare", "Saved"].includes(name)) {
      await press("More", bar);
      await press(name, page.getByRole("dialog"));
    } else if (name === "Compare") await act(bar.getByRole("button", { name: /^Compare\b/ }));
    else await press(name, bar);
  };
  const dialog = page.getByRole("dialog");
  const command = async (q, shortcut = "/") => {
    const field = page.getByLabel("Command or company");
    if (mobile) await act(field);
    else {
      await page.keyboard.press(shortcut);
      await page.waitForFunction(() => document.activeElement?.ariaLabel === "Command or company");
    }
    await field.fill(q);
    if (mobile) await press("Run command");
    else await field.press("Enter");
  };
  const close = async () => {
    if (mobile) await press("Back to list");
    else {
      await page.keyboard.press("Escape");
      await page.locator(".dv-coverage :focus").waitFor();
    }
  };
  const scrollTop = () => page.locator(grid).evaluate((el) => el.scrollTop);
  const visible = () =>
    page.waitForFunction(() => {
      const box = document.querySelector(".dv-coverage");
      const rect = box?.querySelector("tr[aria-selected=true]")?.getBoundingClientRect();
      if (!rect || rect.height === 0) return false;
      return (
        rect.top >= box.getBoundingClientRect().top + box.querySelector("thead").offsetHeight - 1 &&
        rect.bottom <= box.getBoundingClientRect().bottom + 1
      );
    });
  const read = async () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storage);
  const inspect = async (ticker) => {
    await command(ticker);
    await page.locator(".dv-inspector-pin .dv-name small").filter({ hasText: ticker }).waitFor();
  };
  const returnFromCompany = async (ticker, name) => {
    await page.waitForURL((location) => location.pathname === "/company/" + ticker);
    await page.getByText(name, { exact: true }).first().waitFor({ state: "attached" });
    await leave(leavingWindow(page, origin, url), () => page.goBack());
    await page.waitForURL(url);
  };
  const checked = (t) => page.getByLabel("Compare " + t, { exact: true });
  const omit = page.getByLabel("Omit one peer");
  // A withheld issuer's inspector: each filing it waits on, linked and reachable, each failed check it is contained for
  // (plan P4), and no peer test or estimate.
  const heldInspector = async (ticker) => {
    await inspect(ticker);
    const warning = page.locator(".dv-inspector .dv-issuer-warning");
    await act(warning.locator("summary"));
    const links = warning.locator(".dv-held-filings:not([data-carried-reasons]) a");
    if (heldFilings[ticker].length) await links.first().waitFor();
    const hrefs = await links.evaluateAll((a) => a.map((el) => el.getAttribute("href")));
    assert.equal(hrefs.length, heldFilings[ticker].length, ticker);
    heldFilings[ticker].forEach((accession, i) => assert.ok(hrefs[i].includes(accession.replaceAll("-", "")), ticker));
    const reasons = warning.locator("[data-contained-reasons] li");
    if (heldChecks[ticker].length) await reasons.first().waitFor();
    assert.equal(await reasons.count(), heldChecks[ticker].length, ticker);
    assert.equal(await omit.count(), 0);
    const carry = carries.get(ticker);
    if (carry) assert.equal(await warning.locator("[data-carried-reasons] li").count(), carry.reasons.length);
    assert.equal(await page.locator(".dv-inspector .dv-base-chart").count(), carry?.from ? 1 : 0);
  };
  const checkNames = async (expected) =>
    assert.deepEqual(
      await page
        .locator(".dv-comparison-grid thead button > span:last-child")
        .allTextContents()
        .then((t) => t.map((s) => s.trim())),
      expected,
    );
  async function rowCount() {
    return page.locator(grid).evaluate((box) => {
      const y = box.getBoundingClientRect().top + box.querySelector("thead").offsetHeight;
      return [...box.querySelectorAll("tbody tr")].filter((r) => {
        const b = r.getBoundingClientRect();
        return b.height > 0 && b.bottom <= box.getBoundingClientRect().bottom + 0.5 && b.top >= y - 1;
      }).length;
    });
  }
  const start = async () => {
    await goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForFunction((key) => localStorage.getItem(key) !== null, storage);
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    await page.locator(".dv-peer-test").waitFor({ state: "attached" });
  };
  try {
    await start();
    await shot("overview");
    assert.deepEqual(
      await page.locator(grid + " tbody tr").evaluateAll(rows => rows.map(r => r.dataset.ticker)),
      universe.tickers,
    );
    await page.getByText("Saved close " + day, { exact: true }).first().waitFor();
    const minimumRows = !mobile ? 10 : height <= 320 ? 3 : width > height ? 4 : 6;
    assert.ok((await rowCount()) >= minimumRows);
    const dimensions = await page.evaluate(() => {
      const band = document.querySelector(".dv-bands");
      const row = document.querySelector("tr[aria-selected=true]");
      const controls = [
        ...band.querySelectorAll("button"),
        row.querySelector(".dv-check"),
        row.querySelector(".dv-ticker button"),
      ];
      return {
        chart: band.scrollWidth - band.clientWidth,
        cut:
          row.querySelector(".dv-visual").getBoundingClientRect().right -
          document.querySelector(".dv-coverage").getBoundingClientRect().right,
        minTap: Math.min(
          ...controls.flatMap((el) => [el.getBoundingClientRect().height, el.getBoundingClientRect().width]),
        ),
      };
    });
    assert.ok(dimensions.chart < 2 && dimensions.cut < 2, JSON.stringify(dimensions));
    // A price roll may move Disney off the disagreement screen. Exercise
    // keyboard navigation, peer comparison and restoration on a visible row.
    if (!universe.tickers.includes(subject.ticker)) {
      await command("All companies");
      await page.locator(`tr[data-ticker="${subject.ticker}"]`).waitFor();
    }
    if (mobile) {
      assert.ok(dimensions.minTap >= 44);
      await press("Full columns");
      assert.ok(
        await page.locator(".dv-full").evaluate((el) => el.scrollWidth > el.clientWidth || innerWidth >= 700),
      );
      await press("Summary");
    } else {
      const activeCell = page.locator(".dv-coverage tr[aria-selected=true] td").first();
      const activeColor = await activeCell.evaluate((el) => getComputedStyle(el).backgroundColor);
      await activeCell.hover();
      assert.equal(await activeCell.evaluate((el) => getComputedStyle(el).backgroundColor), activeColor);
      await press("Collapse valuation overview");
      assert.ok((await rowCount()) >= 10);
      await shot("compact");
      await press("Expand valuation overview");
      await command(subject.ticker);
      await page.locator(`tr[data-ticker="${subject.ticker}"]:focus`).waitFor();
      await visible();
      await page.keyboard.press("Space");
      assert.ok(await checked(subject.ticker).isChecked());
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowDown");
      assert.notEqual(await page.locator(".dv-coverage tr:focus").getAttribute("data-ticker"), subject.ticker);
      await page.keyboard.press("ArrowUp");
      await page.locator(`tr[data-ticker="${subject.ticker}"]:focus`).waitFor();
      await close();
    }

    const field = page.getByLabel("Command or company");
    await act(field);
    await field.fill("zzzzzzzzz");
    assert.equal(await field.getAttribute("aria-controls"), null);
    await field.fill(subject.search);
    await act(page.getByRole("option", { name: new RegExp(subject.ticker + ".*" + subject.name) }));
    await page.locator(".dv-side h2").getByText(subject.name).waitFor();
    await omit.selectOption(subject.omit);
    const test = page.locator(".dv-peer-result");
    await test.getByText(subject.without, { exact: true }).waitFor();
    assert.ok((await test.innerText()).includes(subject.message));
    const comparison = page.locator(".dv-saved-comparison");
    for (const price of [usd(subject.price), subject.dcf, usd(subject.peer)])
      assert.ok((await comparison.innerText()).includes(price));
    await shot("disney");
    await act(page.locator(".dv-method-peers"));
    const source = page.locator(".dv-issuer-evidence");
    assert.match(await source.locator(".dv-evidence-focus").innerText(), new RegExp(RegExp.escape(usd(subject.peer) + " per share")));
    await act(page.locator(".dv-peer-total"));
    assert.match(await source.locator(".dv-evidence-focus").innerText(), new RegExp(withoutPeer.source + " per share", "s"));
    await shot("peer-evidence");
    await act(source.locator(":scope > summary"));
    await press("Peers");
    await page.getByRole("heading", { name: "Peer sensitivity" }).waitFor();
    if (mobile) {
      await page.setViewportSize(width > height ? { width: 390, height: 844 } : { width: 844, height: 390 });
      await page
        .locator(".dv-case-line")
        .getByText(withoutPeer)
        .waitFor();
      await page.waitForFunction(() => {
        const heading = document.querySelector(".dv-peer-table thead")?.getBoundingClientRect();
        const pin = document.querySelector(".dv-inspector-pin")?.getBoundingClientRect();
        const result = document.querySelector(".dv-peer-table tr[aria-current=true]")?.getBoundingClientRect();
        const tabs = document.querySelector(".dv-issuer-tabs").getBoundingClientRect();
        return (
          heading &&
          result &&
          pin &&
          heading.top >= pin.bottom - 1 &&
          result.bottom <= innerHeight + 1 &&
          tabs.top >= pin.bottom - 1 &&
          tabs.top <= pin.bottom + 3
        );
      });
      await shot("rotation");
      assert.equal(await omit.inputValue(), subject.omit);
    }
    await press("Reset peer test");
    await test.getByText(usd(subject.peer), { exact: true }).waitFor();
    await close();
    await visible();
    if (mobile) await page.setViewportSize({ width, height });
    if (!mobile) {
      await command(subject.ticker + " filings");
      const selectedTab = (name) => page.locator(".dv-issuer-tabs button[aria-pressed=true]").getByText(name);
      await selectedTab("Filings").waitFor();
      await press("Overview", page.locator(".dv-issuer-tabs"));
      await omit.selectOption(subject.omit);
      await act(page.getByRole("button", { name: new RegExp("^" + subject.ticker + " Market value,") }));
      await page
        .locator(".dv-issuer-evidence[open] .dv-evidence-focus")
        .getByText(/Market value/)
        .waitFor();
      await test.getByText(subject.without, { exact: true }).waitFor();
      await command(subject.ticker + " filings");
      await selectedTab("Filings").waitFor();
      await close();
      assert.equal(await omit.inputValue(), subject.omit);
      await press("Reset peer test");
      await page.keyboard.press("Escape");
      await page.locator(`tr[data-ticker=${subject.ticker}]`).focus();
    }
    if (dis.held) {
      await heldInspector("DIS");
      await close();
    }
    for (const [ticker, check] of [
      ["JPM", "Excess return"],
      ["PLD", "Net asset value (NAV)"],
      ["IFF", "Valuation withheld"],
    ]) {
      if (carries.has(ticker)) continue;
      await inspect(ticker);
      assert.ok((await comparison.innerText()).includes(check), ticker);
      await close();
    }
    // Restoring a valid public screen should reveal its selected issuer even below the fold.
    await command("Chemicals");
    await page.getByRole("button", { name: "Coverage list, Chemicals" }).waitFor();
    const shared = url + "?screen=" + encodeURIComponent(JSON.stringify({ selected: subject.ticker }));
    const openShared = async () => {
      await goto(shared);
      await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
      await page.locator(`.dv-coverage tr[data-ticker=${subject.ticker}][aria-selected=true]`).waitFor();
      await visible();
      assert.equal((await read()).filter.scope, "Chemicals");
    };
    await openShared();
    if (width === 1280 || width === 390) {
      // Changing a figure inside the inspector must supersede the original table cell.
      await act(page.getByRole("button", { name: new RegExp("^" + subject.ticker + " saved close") }));
      await omit.selectOption(subject.omit);
      await act(page.locator(".dv-peer-total"));
      await act(page.getByRole("link", { name: /Trace statement lines/ }));
      await returnFromCompany(subject.ticker, subject.name);
      await page.locator(".dv-issuer-evidence[open] summary:focus").waitFor();
      await page
        .locator(".dv-evidence-focus")
        .getByText(withoutPeer)
        .first()
        .waitFor();
      assert.equal(await omit.inputValue(), subject.omit);
      assert.equal((await read()).filter.scope, "Chemicals");
      await close();
    }
    await press("Restore previous view");
    await page.getByRole("button", { name: "Coverage list, Chemicals" }).waitFor();
    await openShared();
    await press("Keep this view");
    await page.waitForFunction(([key, ticker]) => JSON.parse(localStorage.getItem(key)).selected === ticker, [storage, subject.ticker]);
    await act(page.getByRole("button", { name: /^Coverage list/ }));
    await act(dialog.locator(".dv-lists button").filter({ hasText: /^Chemicals/ }));
    if (apd.held) await heldInspector("APD");
    else {
      await inspect("APD");
      await omit.selectOption("LIN");
      await test.getByText(apd.without, { exact: true }).waitFor();
    }
    await shot("apd");
    await close();
    assert.equal(await page.locator("tr[aria-selected=true]").getAttribute("data-ticker"), "APD");
    for (const t of ordered) await act(checked(t));
    const fifth = page.locator('tr[data-ticker="ECL"]');
    if (mobile) await act(checked("ECL"));
    else {
      await fifth.focus();
      await page.keyboard.press("Space");
    }
    await dialog.getByText(/Four companies are checked/).waitFor();
    await press("Cancel", dialog);
    for (const t of ordered) assert(await checked(t).isChecked());
    assert(!(await checked("ECL").isChecked()));
    await act(checked("ECL"));
    await press("Replace CF", dialog);
    assert(await checked("ECL").isChecked());
    assert(!(await checked("CF").isChecked()));
    await act(checked("CF"));
    await press("Replace ECL", dialog);
    if (width === 1280 || width === 390) {
      await inspect("APD");
      if (mobile) await act(page.getByRole("link", { name: /Open company model/ }));
      else {
        await close();
        await page.keyboard.press("Enter");
      }
      await returnFromCompany("APD", "Air Products");
      await page.locator(".dv-coverage tr[data-ticker=APD][aria-selected=true]:focus").waitFor();
      await visible();
      for (const t of ordered) assert(await checked(t).isChecked());
      assert.equal(await page.evaluate(() => history.state?.dvMonitor), undefined);
      assert.equal((await read()).checked, undefined);
    }
    const offset = await scrollTop();
    await nav("Compare");
    await page.locator(".dv-comparison-grid").waitFor();
    await checkNames(ordered);
    await shot("compare");
    const table = page.locator(".dv-comparison-grid");
    const wholePrices = () =>
      table.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const nav = document.querySelector(".dv-mobile-nav")?.getBoundingClientRect();
        const top = el.querySelector("thead").getBoundingClientRect().bottom;
        const left = el.querySelector("thead th").getBoundingClientRect().right;
        return [...el.querySelectorAll("tbody:first-of-type tr:first-child td button")]
          .filter((cell) => {
            const b = cell.getBoundingClientRect();
            return (
              b.left >= left - 1 &&
              b.right <= rect.right + 1 &&
              b.top >= top - 1 &&
              b.bottom <= Math.min(rect.bottom, nav?.height ? nav.top : innerHeight) + 1 &&
              cell.scrollWidth <= cell.clientWidth + 1
            );
          })
          .map((cell) => cell.innerText.trim());
      });
    if (width < 700) {
      assert.deepEqual(await wholePrices(), prices.slice(0, 2));
      await table.evaluate((el) => (el.scrollLeft = el.scrollWidth));
      assert.deepEqual(await wholePrices(), prices.slice(-2));
      await shot("compare-end");
      await table.evaluate((el) => (el.scrollLeft = 0));
    } else assert.deepEqual(await wholePrices(), prices);
    if (mobile) {
      await press("Edit 4");
      await page.getByLabel("Find a comparison company").waitFor();
      await press("Done");
    }
    if (width === 844) {
      await page.setViewportSize({ width: 932, height: 430 });
      await button(page, "Edit 4").waitFor();
      assert.ok((await table.boundingBox()).y < 160);
      assert.deepEqual(await wholePrices(), prices);
      await shot("large-landscape-compare");
      await page.setViewportSize({ width, height });
    }
    await press("Charts", page.locator(".dv-compare"));
    await page.locator(".dv-plot").waitFor();
    assert.deepEqual(
      (await page.locator(".dv-overlays button").allTextContents()).map((t) => t.trim()),
      ordered,
    );
    await shot("linked-charts");
    assert.ok(
      await page.locator(".dv-plot").evaluate((svg) => {
        const ticks = [...svg.querySelectorAll("g > text[text-anchor=end]")];
        const bottom = ticks.map((t) => t.getBoundingClientRect().bottom);
        const period = svg.querySelector("text[text-anchor=middle]").getBoundingClientRect();
        return (
          ticks.length > 0 && !ticks.some((t) => /^[-−]/.test(t.textContent)) && Math.max(...bottom) < period.top
        );
      }),
      "Revenue should have no negative ticks or overlapping dates",
    );
    const chart = (await workbook("Excel", page.locator(".dv-chart-top"))).getWorksheet("Chart");
    const revenue = [5142.733, 7084, 6849, 39968]; // Saved FY2025 filings in USD millions.
    const latest = chart.lastRow;
    assert.equal(latest.getCell(1).text, "FY2025");
    ordered.forEach((t, i) => {
      const col = 2 + i * 4;
      assert.equal(chart.getRow(1).getCell(col).text, t + " · USD m");
      assert.equal(latest.getCell(col).value, revenue[i]);
      assert.equal(latest.getCell(col + 1).text, "2025-12-31");
      assert.match(latest.getCell(col + 3).text, /sec\.gov\/Archives\//i);
    });
    await command("NVDA chart");
    await page.getByLabel("Overlay", { exact: true }).selectOption("AMD");
    const overlay = async () => (await page.locator(".dv-overlays button").allTextContents()).map((t) => t.trim());
    assert.deepEqual(await overlay(), ["NVDA", "AMD"]);
    await press("Daily");
    assert.equal(await button(page, "Use as comparison").count(), 0);
    await page.locator('.dv-charts input[type="file"]').setInputFiles({
      name: "private.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("date,ticker,close,adjusted,volume\n2025-01-06,TEST,,100,\n2025-01-07,TEST,,105,"),
    });
    await page.locator(".dv-overlays button").getByText("TEST", { exact: true }).waitFor();
    assert.equal(await button(page, "Use as comparison").count(), 0);
    await press("Annual");
    assert.deepEqual(await overlay(), ["NVDA", "AMD"]);
    await press("Return to comparison");
    assert.deepEqual(await overlay(), ordered);
    await nav("Research");
    await page.locator("#rd-inputs a").first().waitFor();
    assert.equal(await page.getByLabel("Tickers", { exact: true }).inputValue(), ordered.join(" "));
    const fiscal = page.getByRole("table", { name: "Fiscal comparison" }).locator("tbody tr");
    assert.deepEqual(await fiscal.locator("td button b").allTextContents(), ordered);
    assert.ok(
      await fiscal
        .last()
        .locator("td:last-child")
        .evaluate((el) => {
          const box = el.closest(".dv-scroll").getBoundingClientRect();
          return el.getBoundingClientRect().right <= box.right + 1 && el.scrollWidth <= el.clientWidth + 1;
        }),
      "Free cash flow should be fully visible",
    );
    assert.equal(await fiscal.last().locator("td:last-child").innerText(), "(1,417.0)");
    await act(fiscal.nth(2).getByRole("button"));
    assert.match(await page.locator("#rd-inputs").innerText(), /DD · FY2025/);
    assert.match(await page.locator("#rd-inputs a").first().getAttribute("href"), /\/1666700\//);
    await shot("linked-research");
    const research = await workbook("Export Excel");
    const annual = research
      .getWorksheet("Research")
      .getSheetValues()
      .filter((row) => row?.[2] === "2025-12-31");
    assert.deepEqual(
      annual.map((row) => row[1]),
      ordered,
    );
    assert.deepEqual(
      annual.map((row) => row[4]),
      revenue,
    );
    // Operating cash flow plus signed capex. DOW's free cash flow stays negative in Excel.
    assert.deepEqual(
      annual.map((row) => Number(row[8].toFixed(3))),
      [692.466, 1802, 227, -1417],
    );
    assert.match(research.getWorksheet("Sources").getColumn(1).values.join(" "), /\/1666700\//);
    await nav("Monitor");
    assert.equal(await scrollTop(), offset);
    assert.equal(await page.locator("tr[aria-selected=true]").getAttribute("data-ticker"), "APD");
    assert.equal(new URL(page.url()).pathname, "/terminal");
    await nav("Research");
    const tickers = page.getByLabel("Tickers", { exact: true });
    const prepend = async () => {
      await tickers.fill("APD " + ordered.join(" "));
      await press("Run review");
      await dialog.getByRole("heading", { name: /should APD replace/ }).waitFor();
      assert.equal(await button(dialog, "Replace APD").count(), 0);
    };
    await prepend();
    await press("Cancel", dialog);
    await fiscal.first().waitFor();
    assert.deepEqual(await fiscal.locator("td button b").allTextContents(), ordered);
    await prepend();
    await press("Replace CF", dialog);
    await fiscal.locator("td button b").getByText("APD").waitFor();
    assert.deepEqual(await fiscal.locator("td button b").allTextContents(), ["ALB", "APD", "DD", "DOW"]);
    await nav("Monitor");
    await command("Compare PLD APD");
    await page.locator(".dv-comparison-grid").waitFor();
    // A withheld issuer compares on its filed figures; it has no value gap or cash flow estimate to open.
    if (apd.held && !apd.carriedAsOf)
      for (const name of [/^APD Value gap .*\d/, /^APD Cash flows .*\d/])
        assert.equal(await page.getByRole("button", { name }).count(), 0);
    for (const [match, unit] of [
      ...(apd.held ? [] : [[/^APD Value gap /, /^[+−(\-]?[\d.,]+%\)?$/]]),
      ...(apd.price == null ? [] : [
        [/^APD EV \/ EBITDA /, /^[\d.]+x$/],
        [/^APD Market cap /, /^\$[\d.,]+bn$/],
      ]),
      [/^APD EBITDA \$m /, /^[\d.,]+\s*USD m$/],
      ...(apd.held ? [] : [[/^APD Cash flows /, new RegExp("^" + RegExp.escape(apd.dcf) + "\\s*USD/share$")]]),
    ]) {
      await act(page.getByRole("button", { name: match }));
      assert.match((await dialog.locator(".dv-figure").innerText()).trim(), unit);
      await press("Close dialog", dialog);
    }
    if (carries.get("PLD")?.from !== null) {
      await act(page.getByRole("button", { name: /^PLD P \/ FFO / }));
      assert.match(await dialog.innerText(), /2025-12-31/);
      assert.match(await dialog.getByRole("link").first().getAttribute("href"), /000119312526051453/);
      await press("Close dialog", dialog);
    }
    await act(page.getByRole("button", { name: /^APD EBITDA YoY / }));
    await dialog.locator('a[href*="000000296926000050"]').first().waitFor();
    assert.match(await dialog.innerText(), /1,545.2m USD/);
    await shot("year-source");
    await press("Close dialog", dialog);
    await press("Back to list", page.locator(".dv-compare"));

    if (mobile) await press("Screen tools");
    await press("Configure columns", mobile ? dialog : page);
    await press("Debt & coverage", dialog);
    await press("Show full table", dialog);
    const credit = ["price", "leverage", "coverage", "workingCapital", "ebitda", "fcfYield"];
    assert.deepEqual((await read()).columns, credit);
    if (apd.held && !apd.carriedAsOf) assert.equal(await page.getByRole("button", { name: /^APD DCF estimate .*\d/ }).count(), 0);
    else {
      const apdEstimate = page.getByRole("button", { name: "APD DCF estimate " + apd.dcf });
      // Scroll inside the table explicitly so the frozen ticker stays visible.
      await apdEstimate.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "end" }));
      await act(apdEstimate);
      await page
        .locator(".dv-issuer-evidence .dv-evidence-focus")
        .getByText(apd.dcf + " per share")
        .waitFor();
      await close();
    }
    if (mobile) await press("Summary");
    if (mobile) await nav("Saved");
    else await press("Save screen");
    await dialog.getByLabel("Screen name").fill("Chemicals review");
    await press("Save locally", dialog);
    await press("Dismiss");
    assert.equal((await read()).screens.at(-1).selected, "APD");
    if (mobile) await press("Screen tools");
    const book = await workbook("Export frozen screen to Excel", mobile ? dialog : page);
    const coverage = book.getWorksheet("Coverage");
    const headers = coverage.getRow(1).values;
    assert.deepEqual(headers.slice(5, 11), [
      "Price (USD/share)",
      "Net leverage (x)",
      "Coverage (x)",
      "WC ($m)",
      "EBITDA ($m)",
      "FCF yield (%)",
    ]);
    const visibleRows = await page
      .locator(".dv-coverage tbody tr")
      .evaluateAll((rows) => rows.map((r) => r.dataset.ticker));
    assert.deepEqual(coverage.getColumn(1).values.slice(2), visibleRows);
    const exported = coverage.getRow(2 + visibleRows.indexOf("APD"));
    assert.equal(exported.getCell(headers.indexOf("Price (USD/share)")).value, apd.price);
    if (apd.held && !apd.carriedAsOf) {
      assert.equal(exported.getCell(headers.indexOf("Peer EV / EBITDA USD/share")).value, null);
      if (heldFilings.APD.length) {
        const cited = exported.getCell(headers.indexOf("Withheld pending SEC review")).text;
        for (const accession of heldFilings.APD.slice(0, 1)) assert.ok(cited.includes(accession), cited);
      }
    } else
      assert.equal(exported.getCell(headers.indexOf("Peer EV / EBITDA USD/share")).value.toFixed(2), apd.peer.toFixed(2));
    assert.equal(exported.getCell(headers.indexOf("Close date")).value, apd.price == null ? null : apd.carriedAsOf ?? date);
    assert.ok(book.getWorksheet("Sources").getColumn(1).values.join(" ").includes(
      " · " + chemical.tickers.length + " crossings of " + chemical.eligible + " eligible · ",
    ));
    await nav("Deals");
    await page
      .locator(".deal-caption")
      .getByText(/29.05%/)
      .waitFor();
    await act(page.getByText("Use verified completions", { exact: true }));
    await page
      .locator(".deal-caption")
      .getByText(/25.10%/)
      .waitFor();
    await shot("completions");
    const deals = await workbook("Export frozen Excel");
    assert.equal(deals.getWorksheet("Transactions").rowCount, 7);
    assert.equal(deals.getWorksheet("Exclusions").rowCount, 6);
    assert.equal(deals.getWorksheet("Cohorts").getCell("A2").text, "Completed");
    await press("Select results");
    await page.getByLabel("New group name").fill("Completed sample");
    await press("Save group");
    await press("Remove group");
    await press("Cancel", dialog);
    assert.equal(await page.getByLabel("Saved group", { exact: true }).inputValue(), "Completed sample");
    await press("Remove group");
    await press("Confirm removal", dialog);
    assert.equal(await page.getByLabel("Saved group", { exact: true }).inputValue(), "");
    await nav("Portfolio");
    if (exposure) {
      await page.locator(".pf-example").waitFor();
      assert.equal(await page.evaluate((key) => sessionStorage.getItem(key), basket), null);
      await shot("example");
      await act(page.getByRole("button", { name: /Try one share/ }));
      await page.locator(".pf-market").getByText(exposure.total, { exact: true }).waitFor();
      assert.equal(await page.locator(".pf-exposure .pf-risk b").last().innerText(), exposure.review);
      await shot("positions");
    } else await page.getByText(/Example unavailable/).waitFor();
    await nav("Inbox");
    await page.getByText(/No baseline yet/).waitFor();
    await page.getByLabel("Question ticker").selectOption("DIS");
    await page.getByLabel("Inbox question").fill("How sensitive is the peer estimate?");
    await press("Save question");
    await page.getByLabel("Alert ticker").selectOption(subject.ticker);
    await page.getByLabel("Alert threshold").fill("140");
    await press("Watch");
    await page.getByText(/0 crossed · 1 saved/).waitFor();
    await press("Freeze current results");
    await page.getByText(/0 changes/).waitFor();
    await shot("inbox");
    await reload();
    await page.locator(".dv-coverage tr[data-ticker=APD][aria-selected=true]").waitFor();
    assert.equal(await page.locator(".dv-ticker").count(), chemicalCount);
    assert.deepEqual((await read()).columns, credit);
    await goto(shared);
    await button(page, "Restore previous view").waitFor();
    await act(page.getByRole("button", { name: /^Coverage list/ }));
    await press("Chemicals review", dialog);
    await page.locator(".dv-coverage tr[data-ticker=APD][aria-selected=true]").waitFor();
    assert.equal(await button(page, "Restore previous view").count(), 0);
    await reload();
    await page.locator(".dv-coverage tr[data-ticker=APD][aria-selected=true]").waitFor();
    assert.deepEqual((await read()).columns, credit);
    await nav("Portfolio");
    if (exposure) await page.locator(".pf-market").getByText(exposure.total, { exact: true }).waitFor();
    await nav("Inbox");
    await page.getByText("How sensitive is the peer estimate?").waitFor();
    await press("Chemicals review →");
    await page.locator(".dv-coverage tr[data-ticker=APD][aria-selected=true]").waitFor();
    // Deleting the active list should leave a usable universe. Its saved screens remain recoverable.
    const manage = async () => {
      if (mobile) await nav("Saved");
      else await press("Save screen");
      await act(dialog.getByText("Manage watchlists", { exact: true }));
    };
    await manage();
    await dialog.getByLabel("Watchlist name").fill("Study");
    await dialog.getByLabel("Symbols", { exact: true }).fill("DIS APD");
    await press("Create list", dialog);
    await press("Close dialog", dialog);
    await act(page.getByRole("button", { name: /^Coverage list/ }));
    await act(dialog.locator(".dv-lists button").filter({ hasText: /^List · Study/ }));
    assert.equal(await page.locator(".dv-ticker").count(), 2);
    if (mobile) await nav("Saved");
    else await press("Save screen");
    await dialog.getByLabel("Screen name").fill("Watchlist study");
    await press("Save locally", dialog);
    await press("Dismiss");
    await manage();
    await press("Remove list", dialog);
    assert.ok(await button(dialog, "Watchlist study · Watchlist unavailable").isDisabled());
    await press("Close dialog", dialog);
    assert.equal(await page.locator(".dv-ticker").count(), count);
    assert.equal((await read()).filter.scope, "All companies");
    await nav("Inbox");
    assert.ok(await button(page, "Watchlist study").isDisabled());
    await press("Chemicals review →");
    await page.locator(".dv-coverage tr[data-ticker=APD][aria-selected=true]").waitFor();
    if (!mobile) {
      await act(checked("CF"));
      await act(checked("ALB"));
      await page.getByLabel("Filter list").fill("nomatchxyz");
      await page.locator(".dv-empty").waitFor();
      await command("DIS financials", "Control+k");
      await returnFromCompany("DIS", "Walt Disney");
      await page.locator(".dv-empty button:focus").waitFor();
      assert.deepEqual(
        (await page.locator(".dv-selection button[aria-label]").allTextContents()).map((t) => t.trim()),
        ["CF", "ALB"],
      );
      await press("Clear search", page.locator(".dv-empty"));
      assert.equal(await page.locator(".dv-ticker").count(), chemicalCount);
      await command("unsupported period tomorrow");
      await page.getByText(/Unrecognized command/).waitFor();
      await press("Dismiss");
      await page.route("**/api/terminal?**", async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get("symbols") === subject.ticker) return route.fulfill({ status: 503, json: { error: "unavailable" } });
        return route.continue();
      });
      // The selected issuer's details are already loaded (Air Products when it stands in for Disney): reload so the
      // request that fails is this one. The screen, selection and checks are restored from storage.
      const selected = page.locator(`.dv-coverage tr[data-ticker=${subject.ticker}][aria-selected=true]`);
      if (await selected.count()) {
        await reload();
        await selected.waitFor();
      }
      await inspect(subject.ticker);
      await page
        .locator(".dv-inspector")
        .getByText(new RegExp("Could not load verified details for " + subject.ticker))
        .waitFor();
      assert.equal(await page.locator(".dv-peer-result").count(), 0);
      await page.unroute("**/api/terminal?**");
      await press("Retry");
      await omit.selectOption(subject.omit);
      await test.getByText(subject.without, { exact: true }).waitFor();
      await close();
      // Malformed storage must survive reload unchanged, even after switching a screen.
      await page.evaluate((key) => localStorage.setItem(key, "{broken"), storage);
      await reload();
      await page.getByText(/Saved work could not be read/).waitFor();
      await command("Chemicals");
      await page.getByRole("button", { name: "Coverage list, Chemicals" }).waitFor();
      await act(checked("ALB"));
      await inspect("APD");
      await page.locator("tr[data-ticker=APD]:focus").press("Enter");
      await returnFromCompany("APD", "Air Products");
      await page.locator("tr[data-ticker=APD][aria-selected=true]:focus").waitFor();
      assert(await checked("ALB").isChecked());
      assert.equal(await page.locator(".dv-ticker").count(), chemicalCount);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), storage), "{broken");
    }
    assert.deepEqual(errors, []);
    console.log(
      mobile ? "WebKit touch" : "Chromium",
      width,
      height,
      "passed" + (excused.length ? "; excused interrupted prefetch: " + excused.join("; ") : ""),
    );
  } catch (error) {
    console.error(width, errors);
    await page.screenshot({ path: join(output, width + "-failure.png") });
    throw error;
  } finally {
    await page.close();
  }
}
// WebKit stops a document's loads as soon as a navigation away starts, and reports each fetch it stops as "Fetch API
// cannot load … due to access control checks." It did so for the Inspector's detail read during a reload in main's CI.
// The Terminal now cancels its reads first (usePageRequest.ts). Hold the selected company's detail read in flight,
// leave by reload and by goto, and require that the page itself aborted every detail read still pending when the
// navigation began, which it never did before. Then abandon a navigation (an empty response) and require the read to
// start again at the next keypress and finish. The page is left only once nothing else is in flight or starting:
// beforeunload cannot cancel a read that a still-hydrating page begins after the navigation has started. The record is
// kept in the page because Playwright reports a held read as cancelled either way.
async function leavingReads(browser, mobile) {
  const label = mobile ? "WebKit touch" : "Chromium";
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  let leaving = null;
  // In WebKit the fetch wrapper below is the first frame of every fetch's stack (web-inspector://bootstrap.js, where
  // Playwright runs init scripts). Drop that frame only, so an interrupted RSC prefetch is judged on Next's own frames.
  const unwrapped = (e) => ({
    stack: String(e.stack)
      .split("\n")
      .filter((line) => !line.includes("web-inspector://bootstrap.js"))
      .join("\n"),
  });
  page.on("pageerror", (e) => {
    if (!leaving?.excuses(page, unwrapped(e))) errors.push(e.message);
  });
  const leave = async (window, go) => {
    leaving = window;
    try {
      return await go();
    } finally {
      window.close();
      leaving = null;
    }
  };
  try {
    await page.route("**/api/ai/**", (route) => {
      if (route.request().method() === "GET") return route.continue();
      errors.push("Unexpected paid request");
      return route.abort();
    });
    const held = [];
    let arrived = () => {};
    await page.route("**/api/terminal?**", async (route) => {
      if (new URL(route.request().url()).searchParams.get("detail") !== "1") return route.continue();
      await new Promise((go) => {
        held.push(go);
        arrived();
      });
      await route.continue().catch(() => {});
    });
    // Take the reads held so far (to let them go later) and wait for the next one.
    const take = () => held.splice(0);
    const resume = (reads) => reads.forEach((go) => go());
    const read = () => new Promise((resolve) => (held.length ? resolve() : (arrived = resolve)));
    await page.addInitScript(() => {
      const reads = [];
      const native = window.fetch;
      window.fetch = (input, init) => {
        const promise = native(input, init);
        const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const entry = {
          detail: /\/api\/terminal\?.*detail=1/.test(href),
          stamp: /\/api\/market-status$/.test(href),
          signal: init?.signal ?? null,
          settled: false,
        };
        reads.push(entry);
        const done = () => (entry.settled = true);
        promise.then(done, done);
        return promise;
      };
      // Registered before the app's own listener, so this sees the reads as they were when the navigation began.
      let pending = [];
      addEventListener("beforeunload", () => (pending = reads.filter((r) => r.detail && !r.settled)), { capture: true });
      addEventListener("pagehide", () => {
        const log = JSON.parse(sessionStorage.getItem("dv-check:leaving") ?? "[]");
        log.push({ pending: pending.length, aborted: pending.filter((r) => r.signal?.aborted).length });
        sessionStorage.setItem("dv-check:leaving", JSON.stringify(log));
      });
      let quietSince = null;
      // True once the page has loaded and, for 300 ms, no read but a detail read has been in flight. A page that shows the
      // market date (the home page) checks it once React takes over, which can come more than 300 ms after the load on a
      // slow machine. Wait for that read too: one that starts as the page is left cannot be cancelled in time.
      const quiet = () => {
        const inFlight = reads.some((r) => !r.detail && !r.settled);
        const starting = document.querySelector(".market-stamp") !== null && !reads.some((r) => r.stamp && r.settled);
        if (document.readyState !== "complete" || inFlight || starting) quietSince = null;
        else quietSince ??= performance.now();
        return quietSince !== null && performance.now() - quietSince > 300;
      };
      window.checkLeaving = { reads, quiet };
    });
    const log = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("dv-check:leaving") ?? "[]"));
    const settle = () => page.waitForFunction(() => window.checkLeaving.quiet(), null, { polling: 50 });
    let reading = read();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await reading;
    for (const [kind, go] of [
      ["reload", () => leave(reloadWindow(page, origin), () => page.reload({ waitUntil: "domcontentloaded" }))],
      ["goto", () => leave(leavingWindow(page, origin, origin + "/"), () => page.goto(origin + "/", { waitUntil: "domcontentloaded" }))],
    ]) {
      await settle();
      const before = (await log()).length;
      const inFlight = take();
      assert(inFlight.length > 0, kind + ": a detail read is held");
      reading = read();
      await go();
      resume(inFlight);
      const entries = await log();
      assert.equal(entries.length, before + 1, kind + ": one page left");
      const { pending, aborted } = entries.at(-1);
      assert(pending > 0, kind + ": a detail read was in flight when the navigation began");
      assert.equal(aborted, pending, kind + ": the page cancels its detail reads before WebKit stops them");
      if (kind === "reload") await reading;
    }
    // A navigation that is abandoned after beforeunload leaves the page as it was, with its read cancelled.
    await settle();
    reading = read();
    await leave(leavingWindow(page, origin, url), () => page.goto(url, { waitUntil: "domcontentloaded" }));
    await reading;
    await settle();
    const left = (await log()).length;
    const cancelled = take();
    const away = origin + "/check-abandoned";
    await page.route(away, (route) => route.fulfill({ status: 204 }));
    await leave(leavingWindow(page, origin, away), async () => {
      const [abandoned] = await Promise.all([
        page.waitForResponse((r) => r.url() === away),
        page.evaluate((to) => location.assign(to), away),
      ]);
      assert.equal(abandoned.status(), 204);
      await page.waitForFunction(() => window.checkLeaving.reads.every((r) => r.settled));
    });
    const latest = () =>
      page.evaluate(() => {
        const last = window.checkLeaving.reads.findLast((r) => r.detail);
        return { settled: last.settled, aborted: last.signal?.aborted ?? null };
      });
    assert.deepEqual(await latest(), { settled: true, aborted: true }, "abandoned: read cancelled");
    assert.equal((await log()).length, left, "abandoned: the page stayed");
    assert.equal(held.length, 0, "abandoned: no read until the visitor is back");
    const restarted = page.waitForResponse((r) => r.url().includes("detail=1") && r.status() === 200);
    reading = read();
    await page.keyboard.press("Shift");
    await reading;
    resume(take());
    resume(cancelled);
    await restarted;
    await page.waitForFunction(() => window.checkLeaving.reads.findLast((r) => r.detail).settled);
    assert.deepEqual(await latest(), { settled: true, aborted: false }, "restarted read finished");
    assert.equal(await page.getByText(/Could not load verified details/).count(), 0);
    assert.deepEqual(errors, []);
    console.log(label, "reads cancelled on leaving and restarted after an abandoned navigation");
  } catch (error) {
    console.error(label, "leaving reads", errors);
    throw error;
  } finally {
    await page.close();
  }
}

console.log("Acceptance captures", output);
const sizes = [
  [1280, 800],
  [360, 760],
  [390, 844],
  [568, 320],
  [844, 390],
  [932, 430],
];
const [desktop, phone] = await Promise.all([chromium.launch(), webkit.launch()]);
try {
  const selected = sizes.filter(([w]) => process.argv.length <= 2 || process.argv.slice(2).includes(String(w)));
  assert.ok(selected.length, "Pass a supported viewport width");
  const results = await Promise.allSettled([
    ...selected.map(([w, h]) => profile(w > 950 ? desktop : phone, w, h, w < 950)),
    ...(process.argv.length <= 2 ? [leavingReads(desktop, false), leavingReads(phone, true)] : []),
  ]);
  for (const result of results)
    if (result.status === "rejected") {
      console.error(result.reason);
      process.exitCode = 1;
    }
} finally {
  await Promise.all([desktop.close(), phone.close()]);
}
