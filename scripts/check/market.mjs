// DATA_MODE=demo PORT=3917 CHECK_OUT=/tmp/screens node scripts/check/market.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, webkit } from "playwright-core";
import { journeySubjects, read } from "./journeySubjects.cjs";

const origin = "http://127.0.0.1:" + Number(process.env.PORT || 3917);
const endpoint = origin + "/api/market-status";
const response = await fetch(endpoint, { redirect: "error" });
assert.equal(response.status, 200);
assert.match(response.headers.get("cache-control"), /no-store/);
const published = await response.json();
const out = process.env.CHECK_OUT;
if (out) mkdirSync(out, { recursive: true });
const date = iso => new Date(iso).toLocaleDateString("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});
const button = (parent, name) => parent.getByRole("button", { name, exact: true });
// Saved cases run on Apple unless this release withholds it pending SEC review (src/data/universe/pending-filings.json),
// then on the next published issuer with the same saved data (journeySubjects.cjs).
const subjects = journeySubjects(read("src/data/universe/pending-filings.json"), read(".generated/terminal.json").rows);
const subject = subjects.touch();
const key = "deepvalue:session:" + subject;

async function check(browser, touch, width, height) {
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: touch, hasTouch: touch, reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const activate = locator => touch ? locator.tap() : locator.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Market data dates", exact: true });
  const stamp = page.getByRole("button", { name: /Market data dates$/ });
  const close = button(dialog, "Close");
  const size = width + "x" + height;
  const dcf = !touch || width === 390;
  async function capture(name, region) {
    await page.evaluate(() => document.fonts.ready);
    const actual = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
    assert.deepEqual(actual, [width, width], size + " " + name + " page width");
    assert.ok(await region.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= -1 && rect.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
    }), size + " " + name + " horizontal overflow");
    if (out) await page.screenshot({ path: join(out, "market-" + size + "-" + name + ".png"), animations: "disabled" });
  }

  async function dates(name) {
    await activate(stamp);
    await dialog.locator("dd").first().waitFor();
    assert.ok((await stamp.innerText()).includes(date(published.date)));
    const state = { current: "Saved prices", overdue: "Update overdue", unknown: "Status unavailable" };
    assert.ok((await stamp.getAttribute("aria-label")).includes(state[published.status]));
    await dialog.getByText("Prices on this page reflect the " + date(published.date) + " close.").waitFor();
    assert.deepEqual(await dialog.locator("dt,dd").allInnerTexts(), [
      "Last published close", date(published.date), "US Treasury", date(published.treasury),
      "Index membership", date(published.membership), "Latest beta week starts", date(published.betaWeek),
      "Terminal snapshot", published.key,
    ]);
    await capture(name, dialog);
    if (touch) await close.tap();
    else {
      assert.ok(await close.evaluate(el => el === document.activeElement), "Close should receive keyboard focus");
      await page.keyboard.press("Escape");
    }
    await dialog.waitFor({ state: "hidden" });
    if (!touch) await stamp.and(page.locator(":focus")).waitFor();
  }

  // Emulate a tab reappearing while the server's publication status changes.
  async function freshness() {
    const expected = new Date(Date.parse(published.date) + 7 * 86400000).toISOString().slice(0, 10);
    let reply = { json: { ...published, status: "overdue", expected } };
    await page.route(endpoint, route => route.fulfill(reply));
    const resume = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await resume();
    await activate(stamp);
    await dialog.getByText("The " + date(expected) + " close has yet to publish.", { exact: false }).waitFor();
    assert.match(await stamp.getAttribute("aria-label"), /Update overdue/);
    await capture("overdue", dialog);

    reply = { status: 503, json: { error: "Market status unavailable" } };
    await resume();
    await dialog.getByText(/Freshness unavailable/).waitFor();
    assert.match(await stamp.getAttribute("aria-label"), /Status unavailable/);
    await capture("unavailable", dialog);
    await page.unroute(endpoint);
    await activate(button(dialog, "Try again"));
    await dialog.locator("dd").first().waitFor();
    await activate(close);

    // Same date and Terminal key, different snapshot ID. Only the ID can detect this revision.
    const id = (published.id[0] === "0" ? "1" : "0") + published.id.slice(1);
    await page.route(endpoint, route => route.fulfill({ json: { ...published, id } }));
    await resume();
    await page.getByRole("button", { name: /Reload for update/ }).waitFor();
    await activate(stamp);
    await dialog.getByText(/published snapshot changed/).waitFor();
    await capture("changed", dialog);
    await page.unroute(endpoint);
    await Promise.all([page.waitForEvent("domcontentloaded"), activate(button(dialog, "Reload page"))]);
    await page.waitForLoadState("networkidle");
    await dates("reload");
  }

  async function savedCase() {
    const scope = dcf ? "dcf" : "shared";
    const growth = page.locator('[data-cell-id="assumptions-' + scope + '/revenueGrowth/y1"]');
    const read = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
    async function edit(value) {
      await activate(growth);
      if (touch) await activate(button(page, "Edit"));
      const draft = page.locator(".cell-input");
      await draft.fill(value);
      await draft.press("Enter");
      await growth.getByText(value + "%", { exact: true }).waitFor();
    }
    const initial = await growth.innerText();
    const saved = initial === "12.3%" ? "11.3" : "12.3";
    const current = initial === "14.7%" ? "13.7" : "14.7";
    await edit(saved);
    const prior = await read();
    const inputs = dcf ? prior.inputs.overrides.dcf : prior.inputs.shared;
    assert.equal(inputs.revenueGrowth[0], Number(saved) / 100);
    // Change just one compatibility condition on a genuine local edit.
    if (touch && width > height) prior.identity = JSON.stringify(["other-issuer", "different-period", "USD"]);
    else prior.dataAsOf = new Date(Date.parse(prior.dataAsOf) - 86400000).toISOString();
    await page.evaluate(([k, row]) => localStorage.setItem(k, JSON.stringify(row)), [key, prior]);
    await page.reload({ waitUntil: "networkidle" });
    const summary = page.locator("summary").filter({ hasText: "Compare saved inputs" });
    await summary.waitFor();
    assert.equal(await growth.innerText(), initial);
    assert.deepEqual(await read(), prior);
    await edit(current);
    assert.deepEqual((await read()).previousCases, [prior]);
    await page.reload({ waitUntil: "networkidle" });
    await growth.getByText(current + "%", { exact: true }).waitFor();
    await activate(summary);
    const table = page.getByRole("table", { name: /Selected model inputs/ });
    const label = (dcf ? "DCF override" : "Shared") + " · Revenue growth · year 1";
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
    assert.deepEqual(await row.locator("td").allInnerTexts(), [saved + "%", current + "%"]);
    await row.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await capture("comparison", table);
    assert.deepEqual((await read()).previousCases, [prior]);
  }

  try {
    await page.goto(origin, { waitUntil: "networkidle" });
    await dates("home");
    await freshness();
    await page.goto(origin + "/terminal", { waitUntil: "networkidle" });
    if (await button(page, "More").isVisible()) {
      await activate(button(page, "More"));
      await activate(button(page, "Sources and dates"));
    } else await activate(button(page, "Sources"));
    await dates("terminal");
    await activate(button(page, "Close dialog"));
    await page.goto(origin + "/company/" + subject + "?view=" + (dcf ? "dcf" : "financials"), { waitUntil: "networkidle" });
    await dates("company");
    await savedCase();
    if (width === 360 || !touch) {
      const other = await page.context().newPage();
      try {
        await other.goto(page.url(), { waitUntil: "networkidle" });
        await activate(other.getByRole("radio", {name: "Upside", exact: true}));
        await other.getByRole("radio", {name:"Upside", checked:true}).waitFor();
        const saved = await page.evaluate(k => localStorage.getItem(k), key);
        const input = page.locator('[data-cell-id="assumptions-' + (dcf ? "dcf" : "shared") + '/revenueGrowth/y1"]');
        await activate(input);
        if (touch) await activate(button(page, "Edit"));
        await page.locator(".cell-input").fill("15.5");
        await page.locator(".cell-input").press("Enter");
        await input.getByText("15.5%", {exact:true}).waitFor();
        await stamp.getByText("Changes unsaved").waitFor();
        assert.equal(await page.evaluate(k => localStorage.getItem(k), key),saved);
        const id = (published.id[0] === "0" ? "1" : "0") + published.id.slice(1);
        await page.route(endpoint, route => route.fulfill({json:{...published,id}}));
        await activate(stamp);
        await dialog.getByRole("alert").getByText("Changes unsaved.").waitFor();
        await dialog.getByText(/published snapshot changed/).waitFor();
        assert.equal(await button(dialog,"Reload page").count(),0);
        await capture("conflict",dialog);
        const selected=await page.locator('.cell[aria-pressed="true"]').first().getAttribute("data-cell-id");
        await page.keyboard.press("Control+z");
        assert.ok(await dialog.isVisible());
        await page.keyboard.press("Escape");
        await dialog.waitFor({state:"hidden"});
        assert.equal(await input.innerText(),"15.5%");
        assert.equal(await page.locator('.cell[aria-pressed="true"]').first().getAttribute("data-cell-id"),selected);
        assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),saved);
        await page.unroute(endpoint);
      } finally {
        await other.close();
      }
    }
    // Specialist companies have a separate header and source context.
    const preferred = width === 568 ? "HST" : width === 844 ? "HIG" : width === 932 ? "APO" : "JPM";
    const specialist = subjects.carries.has(preferred) ? subjects.bank() : preferred;
    await page.goto(origin + "/company/" + specialist + "?view=memo", { waitUntil: "networkidle" });
    await dates("specialist");
    if (published.status === "overdue") assert.match(await stamp.innerText(), /Update overdue/);
    assert.deepEqual(errors, []);
    console.log(size, touch ? "WebKit touch" : "Chromium keyboard", published.date, "market dates and saved cases passed");
  } finally {
    await context.close();
  }
}

async function largeText(browser) {
  const page = await browser.newPage({ viewport:{width:320,height:568}, isMobile:true, hasTouch:true, reducedMotion:"reduce" });
  try {
    await page.goto(origin, { waitUntil:"networkidle" });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    for (const [width,height] of [[320,568],[390,844],[568,320]]) {
      await page.setViewportSize({width,height});
      const stamp = page.getByRole("button", {name:/Market data dates$/});
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const read = loc => loc.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1);
      assert(await read(stamp), "Date or freshness clipped at 200% text");
      await stamp.tap();
      const dialog=page.getByRole("dialog",{name:"Market data dates"});
      await dialog.locator("dd").last().waitFor();
      assert(await read(dialog), "Date dialog wider than viewport");
      await dialog.getByText(published.key,{exact:true}).scrollIntoViewIfNeeded();
      assert(await read(dialog));
      if (out) await page.screenshot({path:join(out,"large-text-"+width+".png")});
      await button(dialog,"Close").tap();
      await dialog.waitFor({state:"hidden"});
    }
    console.log("WebKit touch dates at 200% text passed in portrait and landscape");
  } finally { await page.close(); }
}

for (const [engine, sizes] of [
  [chromium, [[1440, 900]]],
  [webkit, [[360, 760], [390, 844], [568, 320], [844, 390], [932, 430]]],
]) {
  const browser = await engine.launch();
  try {
    for (const [width, height] of sizes) await check(browser, engine === webkit, width, height);
    if (engine === webkit) await largeText(browser);
  } finally {
    await browser.close();
  }
}
