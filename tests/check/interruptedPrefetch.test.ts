import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { interruptedPrefetch, leavingWindow, reloadWindow } from "../../scripts/check/interruptedPrefetch.mjs";

const origin = "https://deepvalue-app.vercel.app";
const chunk = "    at z (" + origin + "/_next/static/immutable/chunks/04d2wb7dua06w.js:1:36369)";
const stack = (url: string, ...frames: string[]) =>
  ["Fetch API cannot load " + url + " due to access control checks.", ...frames].join("\n");
// Recorded from WebKit on production: the same-tab goto off /research/HCA.
const recorded = {
  name: "Fetch API cannot load https",
  message: "/deepvalue-app.vercel.app/?_rsc=w7slKlIka3hylXKy due to access control checks.",
  stack: stack(origin + "/?_rsc=w7slKlIka3hylXKy", chunk),
};

describe("interrupted RSC prefetch", () => {
  it("recognises the recorded WebKit error and its sibling prefetch", () => {
    expect(interruptedPrefetch(recorded, origin)).toBe(true);
    expect(interruptedPrefetch({ stack: stack(origin + "/upload?_rsc=w7slKlIka3hylXKy", chunk) }, origin)).toBe(true);
  });

  it.each([
    ["another origin", stack("https://example.com/?_rsc=w7", chunk)],
    ["the local check origin", stack("http://127.0.0.1:3917/?_rsc=w7", chunk)],
    ["a fetch that is not an RSC request", stack(origin + "/api/market-status", chunk)],
    ["an API route with an RSC parameter", stack(origin + "/api/market-status?_rsc=w7", chunk)],
    ["a different WebKit failure", "TypeError: Load failed\n" + chunk],
    ["a cross-origin style wording", stack(origin + "/?_rsc=w7", chunk).replace("access control checks.", "access control checks. Origin denied")],
    ["no stack frames", stack(origin + "/?_rsc=w7")],
    ["an application frame", stack(origin + "/?_rsc=w7", chunk, "    at load (" + origin + "/research/HCA:12:4)")],
    ["a frame from a static path on another origin", stack(origin + "/?_rsc=w7", "    at z (https://example.com/_next/static/a.js:1:2)")],
    ["a frame that is not a call site", stack(origin + "/?_rsc=w7", origin + "/_next/static/a.js")],
    ["a malformed URL", stack("https//:/?_rsc=w7", chunk)],
  ])("fails %s", (_, text) => {
    expect(interruptedPrefetch({ name: "Error", message: "", stack: text }, origin)).toBe(false);
  });

  it("fails without a stack", () => {
    expect(interruptedPrefetch({ name: recorded.name, message: recorded.message }, origin)).toBe(false);
    expect(interruptedPrefetch(undefined, origin)).toBe(false);
  });
});

describe("same-tab navigation window", () => {
  const left = origin + "/research/HCA";
  // A tab whose main frame records the URL it last committed, as Playwright's does.
  function tab(url: string) {
    const main = { url: () => url };
    const page = Object.assign(new EventEmitter(), { url: () => main.url(), mainFrame: () => main });
    const navigate = (to: string, frame: { url: () => string } = main) => {
      if (frame === main) url = to;
      page.emit("framenavigated", frame);
    };
    return { page, navigate };
  }

  it("excuses the left page's prefetch only until the destination commits", () => {
    const { page, navigate } = tab(left);
    const window = leavingWindow(page, origin, origin + "/");
    expect(window.excuses(page, recorded)).toBe(true);
    expect(window.excuses(tab(left).page, recorded)).toBe(false);
    // A child frame, or Next replacing the left page's history state in place, keeps the window.
    navigate(origin + "/frame", { url: () => origin + "/frame" });
    navigate(left);
    expect(window.excuses(page, recorded)).toBe(true);
    // The destination document's errors are its own, even if it later returns to the left URL.
    navigate(origin + "/");
    expect(window.excuses(page, recorded)).toBe(false);
    navigate(left);
    expect(window.excuses(page, recorded)).toBe(false);
    window.close();
    expect(page.listenerCount("framenavigated")).toBe(0);
  });

  it("never opens for a fresh tab or a goto to the same page, and shuts when the goto ends", () => {
    const blank = tab("about:blank").page;
    expect(leavingWindow(blank, origin, origin + "/").excuses(blank, recorded)).toBe(false);
    const same = tab(left).page;
    expect(leavingWindow(same, origin, left).excuses(same, recorded)).toBe(false);
    const { page, navigate } = tab(origin + "/");
    const window = leavingWindow(page, origin, left);
    window.close();
    expect(window.excuses(page, recorded)).toBe(false);
    navigate(left);
    expect(page.listenerCount("framenavigated")).toBe(0);
  });

  it("still requires the recorded error shape", () => {
    const { page } = tab(left);
    const other = { stack: stack(origin + "/api/market-status?_rsc=w7", chunk) };
    expect(leavingWindow(page, origin, origin + "/").excuses(page, other)).toBe(false);
  });
});

describe("reload window", () => {
  const terminal = origin + "/terminal";
  type Frame = { url: () => string };
  // A tab as Playwright reports a reload: responses name their request and frame, and every main-frame commit or
  // history update emits framenavigated with the URL it now shows.
  function tab(url: string) {
    const main: Frame = { url: () => url };
    const page = Object.assign(new EventEmitter(), { url: () => main.url(), mainFrame: () => main });
    const respond = (navigation: boolean, frame: Frame = main) =>
      page.emit("response", { request: () => ({ isNavigationRequest: () => navigation, frame: () => frame }) });
    const navigate = (to: string, frame: Frame = main) => {
      if (frame === main) url = to;
      page.emit("framenavigated", frame);
    };
    return { page, respond, navigate, child: { url: () => origin + "/frame" } };
  }
  const events = ["response", "framenavigated", "domcontentloaded"];

  it("excuses the left page's prefetch until the reloaded document commits", () => {
    const { page, respond, navigate, child } = tab(terminal);
    const window = reloadWindow(page, origin);
    expect(window.excuses(page, recorded)).toBe(true);
    expect(window.excuses(tab(terminal).page, recorded)).toBe(false);
    // Same-document updates at the same URL, a subresource response and a child frame's document keep the window.
    navigate(terminal);
    respond(false);
    respond(true, child);
    navigate(origin + "/frame", child);
    expect(window.excuses(page, recorded)).toBe(true);
    // The reload's own response, then its commit at the same URL: everything after is the new document's.
    respond(true);
    expect(window.excuses(page, recorded)).toBe(true);
    navigate(terminal);
    expect(window.excuses(page, recorded)).toBe(false);
    window.close();
    for (const event of events) expect(page.listenerCount(event)).toBe(0);
  });

  it("shuts early rather than late", () => {
    // A same-document update between the response and the commit shuts it: a later prefetch error fails the check.
    const early = tab(terminal);
    const first = reloadWindow(early.page, origin);
    early.respond(true);
    early.navigate(terminal);
    expect(first.excuses(early.page, recorded)).toBe(false);
    // The left page moving to another URL before the response (dropping a ?screen= link) shuts it.
    const moved = tab(terminal + "?screen=%7B%7D");
    const second = reloadWindow(moved.page, origin);
    moved.navigate(terminal);
    expect(second.excuses(moved.page, recorded)).toBe(false);
    // The new document's DOMContentLoaded shuts it even if no navigation response was reported.
    const quiet = tab(terminal);
    const third = reloadWindow(quiet.page, origin);
    quiet.page.emit("domcontentloaded");
    expect(third.excuses(quiet.page, recorded)).toBe(false);
  });

  it("never opens on a fresh tab, shuts when the reload ends and still requires the recorded error", () => {
    const blank = tab("about:blank").page;
    expect(reloadWindow(blank, origin).excuses(blank, recorded)).toBe(false);
    const { page } = tab(terminal);
    const window = reloadWindow(page, origin);
    expect(window.excuses(page, { stack: stack(origin + "/api/terminal?detail=1", chunk) })).toBe(false);
    expect(window.excuses(page, { stack: stack("http://127.0.0.1:3917/?_rsc=w7", chunk) })).toBe(false);
    window.close();
    expect(window.excuses(page, recorded)).toBe(false);
  });
});
