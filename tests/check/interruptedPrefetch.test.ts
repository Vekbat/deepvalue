import { describe, expect, it } from "vitest";
import { interruptedPrefetch } from "../../scripts/check/interruptedPrefetch.mjs";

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
