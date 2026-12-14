import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { filingEvidence } from "../../fixtures/filingEvidence";
import { STATED_COMBINED_RATIOS, statedCombinedRatios } from "@/data/sector/text/insurerCombinedRatio";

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

describe("the stated combined ratios against the filings", () => {
  for (const e of STATED_COMBINED_RATIOS) {
    const evidence = filingEvidence({ ...e, url: e.document }, "plain");
    it(`[${evidence.scope}] verifies ${e.ticker}'s ${e.segment ?? e.basis} ratio under its 10-K basis heading`, () => {
      const { full, offsets } = evidence.verify([e.quote, e.basisQuote]);
      const [at, heading] = offsets;
      if (full !== null) {
        expect(full.indexOf(e.quote)).toBe(at);
        expect(full.lastIndexOf(e.basisQuote, at)).toBe(heading);
      }
      expect(at).toBeGreaterThanOrEqual(0);
      expect(heading).toBeGreaterThanOrEqual(0);
      expect(heading).toBeLessThanOrEqual(at);
      expect(at - heading, e.ticker).toBeLessThan(WINDOW);
    });
  }
});
