import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filingEvidence } from "../../fixtures/filingEvidence";
import type { CompanyFinancials } from "@/data/model";
import { PARTS_TEXT, partsTextFor, partsTextForm, partsTextLatest } from "@/data/sector/text/partsText";
import { partsSpec } from "@/workspace/kinds/parts";
import type { KindContext } from "@/workspace/kinds/types";

const grouped = (value: number): string => Math.round(value).toLocaleString("en-US");

describe("parts text figures", () => {
  it("cite a 10-K's primary document, its accession and the period, with a note", () => {
    expect(PARTS_TEXT.length).toBeGreaterThan(0);
    for (const entry of PARTS_TEXT) {
      expect(entry.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
      const folder = entry.accession.replace(/-/g, "");
      expect(entry.document).toMatch(new RegExp(`^https://www\\.sec\\.gov/Archives/edgar/data/\\d+/${folder}/[a-z0-9-]+\\.htm$`));
      expect(entry.period).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.quote.length).toBeGreaterThan(20);
      expect(entry.note.length).toBeGreaterThan(20);
    }
  });

  it("quote words that state each figure given (in thousands, millions or billions, a count of shares, or in a table's brackets or column), and leave a figure not stated empty", () => {
    for (const entry of PARTS_TEXT) {
      if (entry.value === null) {
        expect(entry.note, entry.figure).toMatch(/states no .*Left empty, not estimated\.$/);
        continue;
      }
      const words = ` ${entry.quote.replace(/\$ /g, "$")} `;
      const stated =
        entry.unit === "shares"
          ? entry.quote.includes(`${(entry.value / 1e6).toFixed(1)} million shares`)
          : [grouped(entry.value / 1e3), grouped(entry.value / 1e6)].some((figure) => words.includes(`$${figure}`) || words.includes(`(${figure})`) || words.includes(` ${figure} `)) ||
            entry.quote.includes(`$${entry.value / 1e9} billion`);
      expect(stated, `${entry.ticker} ${entry.figure}`).toBe(true);
    }
  });

  it("says KKR states neither Global Atlantic's book nor its net accrued carried interest (worked from the gross and the carry pool)", () => {
    expect(partsTextFor("KKR", "ownedInsurerBook")).toMatchObject({ value: null, accession: "0001404912-26-000007", period: "2025-12-31" });
    expect(partsTextFor("kkr", "accruedPerformanceFees")).toMatchObject({ value: null });
    // The latest stated of a figure, and the form it is read from.
    const book = partsTextLatest("KKR", "bookValue")!;
    expect(book).toMatchObject({ period: "2026-09-30", value: 35_512_081_000, accession: "0001404912-26-000034" });
    expect(partsTextForm(book)).toBe("10-Q");
    expect(partsTextForm(PARTS_TEXT.find((e) => e.ticker === "KKR" && e.figure === "bookValue" && e.period === "2025-12-31")!)).toBe("10-K");
    expect(partsTextLatest("BX", "bookValue")).toBeNull();
    expect(partsTextFor("KKR", "accruedPerformanceFees")!.note).toMatch(/the net is worked from those two/);
    expect(partsTextFor("BX", "ownedInsurerBook")).toBeNull();
  });
});

describe("the spec's part notes", () => {
  const company = (JSON.parse(readFileSync(new URL("../../../src/data/demo/KKR.json", import.meta.url), "utf8")) as { financials: CompanyFinancials }).financials;
  const context: KindContext = {
    ticker: "KKR",
    group: "Asset Management & Custody Banks",
    deals: [],
    reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "None", peers: [], peerFigures: {} },
  };
  const defaults = partsSpec.defaults(company, null, context);
  const results = partsSpec.evaluate(company, null, defaults.settings, context);

  it("say why KKR's insurer has no figure, citing the 10-K, and value its carry from the stated gross less the carry pool", () => {
    const insurer = results.valuation.parts.find((p) => p.id === "insurance")!;
    expect(insurer.method).toBe("insurer");
    expect(insurer.metric).toBeNull();
    expect(insurer.included).toBe(false);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/states no book value or equity for Global Atlantic.*0001404912-26-000007/);
    const carry = results.valuation.parts.find((p) => p.id === "performanceFees")!;
    expect(carry.metric!.value).toBe(9_605_000_000 - 6_977_207_000);
    expect(carry.value).toBeCloseTo((9_605_000_000 - 6_977_207_000) * 0.7, 0);
  });
});

describe("parts text figures against the filings", () => {
  for (const [url, entries] of Map.groupBy(PARTS_TEXT, (entry) => entry.document)) {
    const { ticker, accession } = entries[0]!;
    const evidence = filingEvidence({ ticker, accession, url }, "filingWords");
    it(`[${evidence.scope}] verifies every quote in ${url.split("/").at(-1)}`, () => {
      for (const entry of entries) expect([entry.ticker, entry.accession]).toEqual([ticker, accession]);
      evidence.verify(entries.map((entry) => entry.quote));
    });
  }
});
