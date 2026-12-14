import { describe, expect, it } from "vitest";
import { filingEvidence } from "../fixtures/filingEvidence";
import type { CompanyFactsJson } from "@/data/mapping/build";
import { applyStatedWriteDowns, STATED_WRITE_DOWNS, statedValue, statedWriteDownsFor } from "@/data/mapping/statedWriteDowns";
import { loadSnapshot } from "@/data/providers/demo";

describe("asset write-downs stated in a 10-K's words", () => {
  it("gives each figure as the sum of the passages that state it, each passage stating its figure", () => {
    for (const entry of STATED_WRITE_DOWNS) {
      expect(entry.value, `${entry.ticker} ${entry.fiscalYear}`).toBeCloseTo(statedValue(entry), 0);
      expect(entry.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
      expect(entry.url).toContain(entry.accession.replace(/-/g, ""));
      for (const quote of entry.quotes) expect(quote.words, entry.ticker).toContain(quote.stated);
    }
  });

  it("splits Air Products' business and asset actions into the write-downs its notes state", () => {
    const years = Object.fromEntries(statedWriteDownsFor("APD").map((entry) => [entry.fiscalYear, entry.value / 1e6]));
    expect(years).toEqual({ 2023: 217.6, 2025: 3_282.7, 2026: 2_234.5 + 231.2 });
  });

  it("keeps each figure within the fiscal year's restructuring charge as saved", async () => {
    for (const ticker of [...new Set(STATED_WRITE_DOWNS.map((entry) => entry.ticker))]) {
      const { financials } = await loadSnapshot(ticker);
      for (const entry of statedWriteDownsFor(ticker)) {
        const year = financials.annual.incomeStatements.find((income) => income.date === entry.periodEnd);
        expect(year?.[entry.line]?.value, `${ticker} ${entry.fiscalYear}`).toBe(entry.value);
        expect(entry.value, `${ticker} ${entry.fiscalYear}`).toBeLessThanOrEqual(year!.restructuringCharges!.value);
      }
    }
  });

  it("fills a year only where no tagged split gives one", () => {
    const [entry] = statedWriteDownsFor("APD");
    const tagged: CompanyFactsJson = {
      facts: {
        "us-gaap": {
          DeepValueRestructuringWriteDowns: { units: { USD: [{ start: entry!.periodStart, end: entry!.periodEnd, val: 1, accn: entry!.accession, filed: entry!.filed }] } },
        },
      },
    };
    expect(applyStatedWriteDowns(tagged, [entry!]).applied).toEqual([]);
    const empty: CompanyFactsJson = { facts: { "us-gaap": {} } };
    const { facts, applied } = applyStatedWriteDowns(empty, [entry!]);
    expect(applied).toEqual([entry]);
    expect(facts.facts["us-gaap"]!.DeepValueRestructuringWriteDowns!.units!.USD![0]).toMatchObject({ val: entry!.value, accn: entry!.accession, concept: { taxonomy: "filing" } });
    expect(empty.facts["us-gaap"]).toEqual({});
  });

  for (const entry of STATED_WRITE_DOWNS) {
    const evidence = filingEvidence(entry, "filingWords");
    it(`[${evidence.scope}] verifies every passage for ${entry.ticker}'s fiscal ${entry.fiscalYear} in its ${entry.form}`, () => {
      evidence.verify([...entry.quotes.map((quote) => quote.words), ...(entry.context ?? [])]);
    });
  }
});
