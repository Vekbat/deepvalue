import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { EdgarNotFoundError } from "@/data/providers/edgar/client";
import { ProviderUnavailableError } from "@/data/providers/types";
import { notAPeer } from "../../scripts/capture-peers";
import * as capture from "../../scripts/capture-precedents";
import { isTransportError, refusals } from "../../scripts/precedents/guard";
import * as bank from "../../scripts/precedents/bank";
import * as insurer from "../../scripts/precedents/insurer";
import * as parts from "../../scripts/precedents/parts";
import * as reit from "../../scripts/precedents/reit";

const dir = mkdtempSync(join(tmpdir(), "precedent-guard-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const deal = (target: string, acquirer = "Buyer") => ({ target, acquirer });
const down = new ProviderUnavailableError("The SEC's data service returned an error (HTTP 503). Try again shortly.");
const failing = (error: Error) => ({ getJson: vi.fn(async () => Promise.reject(error)), getText: vi.fn(async () => Promise.reject(error)) });
const quiet = () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
};

describe("which errors are the SEC not answering", () => {
  it("counts an outage, a rate limit, a timeout and an error page, not a missing document", () => {
    expect(isTransportError(down)).toBe(true);
    expect(isTransportError(new ProviderUnavailableError("limited", true))).toBe(true);
    expect(isTransportError(Object.assign(new Error("timed out"), { name: "TimeoutError" }))).toBe(true);
    expect(isTransportError(new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON"))).toBe(true);
    expect(isTransportError(new EdgarNotFoundError("https://www.sec.gov/Archives/x"))).toBe(false);
    expect(isTransportError(new Error("the filing does not carry the price words"))).toBe(false);
  });
});

describe("when a precedent file may be overwritten", () => {
  const saved = [deal("A"), deal("B"), deal("C")];

  it("refuses after any SEC failure, whatever else the result holds", () => {
    expect(refusals({ saved, deals: [deal("A"), deal("B"), deal("C")], dropped: [], transport: ["A / Buyer: HTTP 503"] })).toHaveLength(1);
  });

  it("allows fewer deals when each lost deal has a verification reason", () => {
    const dropped = [{ ...deal("C"), reason: "the filing does not carry the price words" }];
    expect(refusals({ saved, deals: [deal("A"), deal("B")], dropped, transport: [] })).toEqual([]);
    // A deal in the script's own list of drops counts the same, matched whatever the case.
    expect(refusals({ saved, deals: [deal("a"), deal("b")], dropped: [{ target: "c", acquirer: "BUYER", reason: "ranges only" }], transport: [] })).toEqual([]);
  });

  it("refuses fewer deals with no reason for a lost one, naming it", () => {
    const problems = refusals({ saved, deals: [deal("A")], dropped: [{ ...deal("B"), reason: "ranges only" }], transport: [] });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("C / Buyer");
    expect(problems[0]).not.toContain("B / Buyer");
    expect(refusals({ saved, deals: [deal("A"), deal("B")], dropped: [{ ...deal("C"), reason: " " }], transport: [] })).toHaveLength(1);
  });

  it("refuses an empty result for a saved file even when every deal has a reason", () => {
    const dropped = saved.map((entry) => ({ ...entry, reason: "the filing does not carry the price words" }));
    expect(refusals({ saved, deals: [], dropped, transport: [] }).join(" ")).toContain("no deals");
  });

  it("allows a new file, and added deals that lose nothing", () => {
    expect(refusals({ saved: [], deals: [], dropped: [], transport: [] })).toEqual([]);
    expect(refusals({ saved, deals: [deal("D")], dropped: [], transport: [], replaces: false })).toEqual([]);
  });
});

const scripts = [
  ["parts", parts, "src/data/precedents/kinds/parts.json"],
  ["reit", reit, "src/data/precedents/kinds/reit.json"],
  ["bank", bank, "src/data/precedents/kinds/bank.json"],
  ["insurer", insurer, "src/data/precedents/kinds/insurer.json"],
] as const;

describe.each(scripts)("%s.ts on a SEC failure", (name, script, saved) => {
  const copy = (): string => {
    const path = join(dir, `${name}-${Math.random().toString(36).slice(2)}.json`);
    copyFileSync(saved, path);
    return path;
  };

  it("leaves the saved file as it was and exits non-zero when the SEC is down", async () => {
    const error = quiet();
    const path = copy();
    const before = readFileSync(path, "utf8");
    expect(JSON.parse(before).length).toBeGreaterThan(0);
    const client = failing(down);
    await script.main({ client, path });
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(process.exitCode).toBe(1);
    // It stopped at the first failure instead of asking the SEC for every candidate.
    expect(client.getJson.mock.calls.length + client.getText.mock.calls.length).toBe(1);
    expect(error.mock.calls.flat().join("\n")).toMatch(/Not written: The SEC did not answer/);
  });

  it("does not write a file emptied by candidates that all fail verification either", async () => {
    quiet();
    const path = copy();
    const before = readFileSync(path, "utf8");
    // Every address answers 404: the candidates are dropped as verification failures, not as the SEC being down.
    await script.main({ client: failing(new EdgarNotFoundError("https://efts.sec.gov/x")), path });
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(process.exitCode).toBe(1);
  });

  it("every saved deal is still a candidate, so a run that verifies them all loses none", async () => {
    const names = new Set(script.CANDIDATES.map((candidate) => `${candidate.target}|${candidate.acquirer}`.toLowerCase()));
    const savedDeals = JSON.parse(readFileSync(saved, "utf8")) as { target: string; acquirer: string }[];
    expect(savedDeals.filter((entry) => !names.has(`${entry.target}|${entry.acquirer}`.toLowerCase()))).toEqual([]);
  });
});

describe("capture-precedents.ts", () => {
  const withArgs = async (args: string[], run: () => Promise<void>): Promise<void> => {
    const saved = process.argv;
    process.argv = [saved[0]!, saved[1]!, ...args];
    try {
      await run();
    } finally {
      process.argv = saved;
    }
  };
  const hit = {
    _id: "0001-14-000001:ex99.htm",
    _source: { display_names: ["ZipRealty, Inc.  (ZIPR)  (CIK 0001234567)"], ciks: ["0001234567"], file_date: "2014-07-15", form: "8-K" },
  };

  it("reads every EFTS search and filed document through the EDGAR client, not the network", async () => {
    quiet();
    const fetch = vi.fn(async () => Promise.reject(new Error("the network must not be touched")));
    vi.stubGlobal("fetch", fetch);
    try {
      const client = {
        getJson: vi.fn(async (...call: [string, number]) => {
          const url = call[0];
          if (url.startsWith("https://efts.sec.gov/LATEST/search-index?")) return { hits: { hits: [hit] } };
          throw new Error(`unexpected ${url}`);
        }),
        getText: vi.fn(async (...call: [string, number]) => (call.length ? "<p>ZipRealty will be acquired for $6.75 per share in cash.</p>" : "")),
      };
      await withArgs(["ZipRealty"], () => capture.main({ client: client as never, path: join(dir, "library.json") }));
      expect(fetch).not.toHaveBeenCalled();
      const urls = [...client.getJson.mock.calls, ...client.getText.mock.calls].map((call) => String(call[0]));
      expect(urls.some((url) => url.startsWith("https://efts.sec.gov/LATEST/search-index?"))).toBe(true);
      expect(urls.some((url) => url.startsWith("https://www.sec.gov/Archives/edgar/data/1234567/"))).toBe(true);
      // Every read names how long a cached copy is good for: the client's disk cache is used.
      for (const call of [...client.getJson.mock.calls, ...client.getText.mock.calls]) expect(call[1]).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not take the SEC being down while looking for the proxy as no proxy", async () => {
    const error = quiet();
    const client = {
      getJson: vi.fn(async (...call: [string, number]) => {
          const url = call[0];
        if (url.includes("q=EBITDA")) throw down;
        return { hits: { hits: [hit] } };
      }),
      getText: vi.fn(async (...call: [string, number]) => (call.length ? "<p>ZipRealty will be acquired for $6.75 per share in cash.</p>" : "")),
    };
    await withArgs(["ZipRealty"], () => capture.main({ client: client as never, path: join(dir, "library.json") }));
    expect(process.exitCode).toBe(1);
    expect(client.getJson.mock.calls.some((call) => String(call[0]).includes("q=EBITDA"))).toBe(true);
    // It stopped there: the company's statements were never read as if no proxy existed.
    expect(client.getJson.mock.calls.some((call) => String(call[0]).includes("data.sec.gov"))).toBe(false);
    expect(error.mock.calls.flat().join("\n")).toContain("The SEC did not answer");
  });

  it("leaves the whole library as it was when a full run meets the SEC being down", async () => {
    quiet();
    const path = join(dir, "full-library.json");
    copyFileSync("src/data/precedents/library.json", path);
    const before = readFileSync(path, "utf8");
    await withArgs([], () => capture.main({ client: failing(down) as never, path }));
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(process.exitCode).toBe(1);
  });

  it("with --add, writes nothing after a SEC failure", async () => {
    quiet();
    const path = join(dir, "add-library.json");
    copyFileSync("src/data/precedents/library.json", path);
    const before = readFileSync(path, "utf8");
    await withArgs(["--add", "ZipRealty"], () => capture.main({ client: failing(down) as never, path }));
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(process.exitCode).toBe(1);
  });

  it("has every saved deal among its candidates", () => {
    const library = JSON.parse(readFileSync("src/data/precedents/library.json", "utf8")) as { deals: { target: string; acquirer: string }[] };
    const names = new Set(capture.CANDIDATES.map((candidate) => `${candidate.target}|${candidate.acquirer}`.toLowerCase()));
    expect(library.deals.filter((entry) => !names.has(`${entry.target}|${entry.acquirer}`.toLowerCase()))).toEqual([]);
  });
});

describe("capture-peers.ts: only operating companies are saved as peers", () => {
  it("rejects a bank, a REIT, an insurer and a company valued in parts, by kind", () => {
    expect(notAPeer({ ticker: "ZION", cik: "0000109380", sic: "6021" })).toMatch(/bank/i);
    expect(notAPeer({ ticker: "JPM", cik: "0000019617", sic: "6021" })).toMatch(/bank/i);
    expect(notAPeer({ ticker: "NNN", cik: "0000751364", sic: "6798" })).toMatch(/REIT|real estate/i);
    expect(notAPeer({ ticker: "ZZZZ", cik: "0000000001", sic: "6331" })).toMatch(/insur/i);
  });

  it("accepts an operating company", () => {
    expect(notAPeer({ ticker: "AAPL", cik: "0000320193", sic: "3571" })).toBeNull();
    expect(notAPeer({ ticker: "THC", cik: null, sic: "8062" })).toBeNull();
  });
});
