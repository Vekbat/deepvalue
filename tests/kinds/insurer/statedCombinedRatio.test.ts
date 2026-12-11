// The combined ratio each insurer states in its 10-K (src/data/sector/text/insurer-combined-ratio.json): every entry
// cites its filing, and, where the shared EDGAR cache holds the document, its quote is found word for word in it with
// the heading that names its basis shortly before. On CI, without the cache, the filing checks are skipped.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STATED_COMBINED_RATIOS, statedCombinedRatios } from "@/data/sector/text/insurerCombinedRatio";
import { plain } from "../../../scripts/capture-precedents";

/** The underwriting families' members (P&C, the reinsurer, AIG, Loews for CNA): Assurant and the life insurers state none. */
const STATING = "ACGL ALL CB CINF EG HIG PGR TRV WRB AIG L".split(" ");
/** The basis heading is the nearest before the quote, within this many characters of it. */
const WINDOW = 6000;

describe("the combined ratios insurers state", () => {
  it("holds the latest fiscal year's for every P&C insurer, the reinsurer, AIG and Loews (CNA's), and Hartford's two segments", () => {
    expect([...new Set(STATED_COMBINED_RATIOS.map((e) => e.ticker))].sort()).toEqual([...STATING].sort());
    expect(statedCombinedRatios("HIG").map((e) => e.segment)).toEqual(["Business Insurance", "Personal Insurance"]);
    for (const ticker of ["AFL", "AIZ", "AMP", "GL", "MET", "PFG", "PRU"]) expect(statedCombinedRatios(ticker), ticker).toEqual([]);
  });

  it("cites the filing for each, and its quote states the value", () => {
    for (const e of STATED_COMBINED_RATIOS) {
      const label = `${e.ticker} ${e.segment ?? ""}`;
      expect(e.accession, label).toMatch(/^\d{10}-\d{2}-\d{6}$/);
      expect(e.document, label).toContain(e.accession.replace(/-/g, ""));
      expect(e.form).toBe("10-K");
      expect(e.fiscalYear, label).toBe(2025);
      expect(e.value, label).toBeGreaterThan(0.5);
      expect(e.value, label).toBeLessThan(1.2);
      expect(e.quote, label).toContain((e.value * 100).toFixed(1));
      expect(e.quote, label).toMatch(/combined ratio/i);
      if (e.basis === "segment") expect(e.segment, label).toBeTruthy();
      // The 10-K is the one the saved financials were read from, filed on the date they give.
      const saved = JSON.parse(readFileSync(fileURLToPath(new URL(`../../../src/data/demo/${e.ticker}.json`, import.meta.url)), "utf8")) as {
        financials: { filings: Record<string, { accession: string; form: string; filed: string }> };
      };
      const filing = Object.values(saved.financials.filings).find((f) => f.accession === e.accession);
      expect(filing, label).toMatchObject({ form: "10-K", filed: e.filed });
    }
  });
});

// The filings themselves, from the shared EDGAR cache where this machine has one, as the bank precedents test reads them.
const cacheDirs = [process.env.EDGAR_CACHE_DIR, join(homedir(), "deepvalue-work", "edgar-cache"), join(tmpdir(), "deepvalue-edgar-cache")].filter(
  (dir): dir is string => typeof dir === "string" && dir.length > 0,
);
const cachedFiling = (url: string): string | null => {
  const name = `${createHash("sha256").update(url).digest("hex").slice(0, 32)}.json`;
  for (const dir of cacheDirs) {
    const path = join(dir, name);
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as string;
  }
  return null;
};

describe("the stated combined ratios against the filings", () => {
  for (const e of STATED_COMBINED_RATIOS) {
    const html = cachedFiling(e.document);
    it.skipIf(html === null)(`finds ${e.ticker}'s ${e.segment ?? e.basis} ratio word for word in its 10-K, under the heading that names its basis`, () => {
      const text = plain(html!);
      const at = text.indexOf(e.quote);
      expect(at, `${e.ticker}: ${e.quote}`).toBeGreaterThanOrEqual(0);
      const heading = text.lastIndexOf(e.basisQuote, at);
      expect(heading, `${e.ticker}: ${e.basisQuote}`).toBeGreaterThanOrEqual(0);
      expect(at - heading, e.ticker).toBeLessThan(WINDOW);
    });
  }
});
