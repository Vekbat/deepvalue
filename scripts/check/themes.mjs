// Run against a saved-data build with PORT=3147 node scripts/check/themes.mjs.
// Each test uses a new profile. WebKit simulates phone touch and rotation.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";

const origin = process.argv.includes("--public")
  ? "https://deepvalue-app.vercel.app"
  : "http://127.0.0.1:" + (process.env.PORT || 3147);
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function check(page, theme) {
  const toggle = button(page, theme === "dark" ? "Light theme" : "Dark theme");
  await toggle.waitFor();
  const box = await toggle.boundingBox();
  assert(box.width >= 44 && box.height >= 44, page.url() + " theme target");
  const state = await page.evaluate(() => {
    const root = document.documentElement;
    const surface = document.querySelector(".dv-terminal") ?? document.body;
    return [
      root.dataset.theme,
      getComputedStyle(surface).colorScheme,
      document.querySelector('meta[name="theme-color"]').content,
      root.scrollWidth <= innerWidth,
    ];
  });
  assert.deepEqual(state, [theme, theme, theme === "dark" ? "#101315" : "#f9efe1", true], page.url());
  return toggle;
}

async function exportChart(page) {
  const colors = await page.locator(".dv-plot").evaluate((svg) => [
    getComputedStyle(svg.querySelector("rect")).fill,
    ...Array.from(svg.querySelectorAll(".dv-series-trace"), (path) => getComputedStyle(path).stroke),
  ]);
  assert.equal(new Set(colors).size, 5);
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, "SVG").click()]);
  const svg = await readFile(await file.path(), "utf8");
  assert(!svg.includes("var("));
  for (const color of colors) assert(svg.includes(color), "missing chart color " + color);
  return colors;
}

async function run(engine, mobile) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      colorScheme: "dark",
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    const errors = [];
    context.on("weberror", (e) => errors.push(e.error().message));
    const page = await context.newPage();
    // WebKit reports interrupted route prefetches as access errors on document
    // teardown. Let each route settle before replacing it, including the 404.
    const visit = async (path) => {
      await page.waitForLoadState("networkidle");
      await page.goto(origin + path, { waitUntil: "networkidle" });
    };
    const act = (locator) => (mobile ? locator.tap() : locator.click());
    const command = async (text) => {
      await page.getByLabel("Command or company").fill(text);
      await act(button(page, "Run command"));
    };
    await visit("/terminal");
    await page.locator(".dv-peer-test").first().waitFor({ state: "attached" });
    await check(page, "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await check(page, "light");
    await command("DIS");
    const omit = page.getByLabel("Omit one peer");
    await omit.selectOption("LYV");
    const toggle = await check(page, "light");
    if (mobile) await toggle.tap();
    else await toggle.press("Enter");
    await check(page, "dark");
    assert.equal(await omit.inputValue(), "LYV");
    await page.locator(".dv-peer-test").getByText("$118.05", { exact: true }).waitFor();
    if (mobile) {
      await page.setViewportSize({ width: 844, height: 390 });
      await (await check(page, "dark")).tap();
      await check(page, "light");
      assert.equal(await omit.inputValue(), "LYV");
      await button(page, "Back to list").tap();
      await (await check(page, "light")).tap();
      await page.setViewportSize({ width: 390, height: 844 });
    } else {
      await command("Compare ALB CF DD DOW");
      await page.locator(".dv-comparison-grid").waitFor();
      await button(page.locator(".dv-compare"), "Charts").click();
      await page.locator(".dv-plot").waitFor();
      const dark = await exportChart(page);
      await (await check(page, "dark")).click();
      const light = await exportChart(page);
      assert(light.every((color, i) => color !== dark[i]));
      await (await check(page, "light")).click();
    }
    await page.reload();
    await check(page, "dark");
    const other = await context.newPage();
    await other.goto(origin + "/");
    await (await check(other, "dark")).click();
    await check(page, "light");
    await other.waitForLoadState("networkidle");
    await other.close();
    await page.emulateMedia({ colorScheme: "dark" });
    for (const path of ["/", "/company/APD?view=financials", "/upload", "/upload/example", "/upload/missing", "/privacy", "/terms", "/missing"]) {
      await visit(path);
      await act(await check(page, "light"));
      await act(await check(page, "dark"));
      await check(page, "light");
    }
    await visit("/");
    await act(page.locator(".terminal-link"));
    await page.locator(".dv-header").waitFor();
    await check(page, "light");
    await act(page.locator(".dv-brand"));
    await page.locator(".market-head").waitFor();
    await check(page, "light");
    await visit("/terminal?theme=dark&keep=1");
    await page.locator(".dv-peer-test").first().waitFor({ state: "attached" });
    assert.equal(await page.evaluate(() => localStorage.getItem("theme")), "light");
    await act(await check(page, "dark"));
    await check(page, "light");
    assert.equal(new URL(page.url()).search, "?keep=1");
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
    });
    await visit("/privacy");
    await act(await check(page, "dark"));
    await check(page, "light");
    assert.deepEqual(errors, []);
    console.log(engine.name(), "passed theme, persistence, navigation and storage checks");
  } finally {
    await browser.close();
  }
}

await run(chromium, false);
await run(webkit, true);
