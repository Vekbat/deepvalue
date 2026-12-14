import { describe, expect, it } from "vitest";
import { filingEvidence } from "../../fixtures/filingEvidence";
import { kindDeals } from "@/data/precedents/kinds";
import { CANDIDATES, REIT_METRICS, basisOf, checkCandidate, equityOf, quoteStates, statedFigures } from "../../../scripts/precedents/reit";

const deals = kindDeals("reit");

describe("REIT precedents library", () => {
  it("holds at least six verified deals, each a US REIT deal from 2015 on over $1 billion", () => {
    expect(deals.length).toBeGreaterThanOrEqual(6);
    expect(new Set(deals.map((deal) => deal.id)).size).toBe(deals.length);
    for (const deal of deals) {
      expect(deal.kind).toBe("reit");
      expect(deal.announced >= "2015-01-01").toBe(true);
      expect(deal.filing.filed >= deal.announced).toBe(true);
      if (deal.equityValue !== null) expect(deal.equityValue).toBeGreaterThan(1e9);
      expect(deal.targetTicker).toMatch(/^[A-Z]{1,5}$/);
    }
  });

  it("points each deal at the target's own merger proxy on EDGAR", () => {
    for (const deal of deals) {
      const { cik, accession, form, url } = deal.filing;
      expect(cik).toMatch(/^\d{10}$/);
      expect(accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
      expect(form).toBe("DEFM14A");
      expect(url.startsWith(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/`)).toBe(true);
    }
  });

  it("quotes every multiple in words that state it, and says what income each cap rate and FFO multiple is on", () => {
    for (const deal of deals) {
      expect(deal.multiples.capRate !== undefined || deal.multiples.priceToFfo !== undefined, deal.target).toBe(true);
      for (const [metric, value] of Object.entries(deal.multiples)) {
        expect(REIT_METRICS as string[]).toContain(metric);
        const quotes = deal.quotes.filter((quote) => quote.metric === metric);
        expect(quotes.length, `${deal.target} ${metric}`).toBeGreaterThan(0);
        expect(quotes.some((quote) => quoteStates(metric, value, quote.words)), `${deal.target} ${metric}`).toBe(true);
        if (metric === "capRate" || metric === "priceToFfo") {
          expect(deal.basis?.[metric], `${deal.target} ${metric}`).toBeDefined();
          expect(basisOf(quotes.map((quote) => quote.words).join(" ")), `${deal.target} ${metric}`).toBe(deal.basis![metric]);
        }
      }
    }
  });

  it("states the equity value, or derives it from the price and the share count the filing states", () => {
    for (const deal of deals) {
      if (deal.equityValue === null) continue;
      if (deal.equityValueDerived) {
        const shares = deal.quotes.find((quote) => quote.metric === "sharesOutstanding");
        const price = deal.quotes.find((quote) => quote.metric === "pricePerShare");
        expect(shares && price, deal.target).toBeTruthy();
        const candidate = CANDIDATES.find((entry) => entry.target === deal.target)!;
        expect(candidate.equity && "shares" in candidate.equity && quoteStates("sharesOutstanding", candidate.equity.shares, shares!.words)).toBe(true);
        expect(deal.equityValue).toBe(Math.round(candidate.price.perShare * (candidate.equity as { shares: number }).shares));
      } else {
        const equity = deal.quotes.find((quote) => quote.metric === "equityValue");
        expect(equity && quoteStates("equityValue", deal.equityValue, equity.words), deal.target).toBe(true);
      }
    }
  });

  it("keeps multiples in the ranges REIT deals trade at", () => {
    for (const deal of deals) {
      const { capRate, priceToFfo, priceToNav } = deal.multiples;
      if (capRate !== undefined) expect(capRate).toBeGreaterThan(0.02);
      if (capRate !== undefined) expect(capRate).toBeLessThan(0.12);
      if (priceToFfo !== undefined) expect(priceToFfo).toBeGreaterThan(5);
      if (priceToFfo !== undefined) expect(priceToFfo).toBeLessThan(40);
      if (priceToNav !== undefined) expect(priceToNav).toBeGreaterThan(0.5);
      if (priceToNav !== undefined) expect(priceToNav).toBeLessThan(1.6);
    }
  });

  it("is what the builder writes from its candidates", () => {
    for (const deal of deals) {
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target);
      expect(candidate, deal.target).toBeDefined();
      for (const multiple of candidate!.multiples) expect(deal.multiples[multiple.metric]).toBe(multiple.value);
      expect(deal.equityValue).toBe(equityOf(candidate!)?.value ?? null);
      expect(deal.equityValueDerived ?? false).toBe(equityOf(candidate!)?.derived ?? false);
    }
  });
});

describe("reading the figure a quote states", () => {
  it("reads percentages, multiples, negatives in brackets, dollar amounts and counts", () => {
    expect(statedFigures("Implied Nominal 2018E Cap Rate 5.73 %")).toContain(5.73);
    expect(statedFigures("Equity Value as a multiple of 2017E FFO 11.1 x 12.6 x")).toContain(12.6);
    expect(statedFigures("NAV Consensus Estimates of $29.25 (13.3 )%")).toContain(-13.3);
    expect(statedFigures("of approximately $21,180 million")).toContain(21_180_000_000);
    expect(statedFigures("there were 157,597,864 Liberty common shares")).toContain(157_597_864);
  });

  it("matches a figure to its metric's units", () => {
    expect(quoteStates("capRate", 0.0573, "Implied Nominal 2018E Cap Rate 5.73 %")).toBe(true);
    expect(quoteStates("capRate", 0.058, "Implied Nominal 2018E Cap Rate 5.73 %")).toBe(false);
    expect(quoteStates("priceToFfo", 16.6, "NTM Period FFO per share diluted (FFO Consensus Estimates) 16.6x")).toBe(true);
    expect(quoteStates("priceToNav", 0.867, "NAV Consensus Estimates of $29.25 (13.3 )%")).toBe(true);
    expect(quoteStates("priceToNav", 1.01, "Company at Merger Consideration 5.8 % 1.0 %")).toBe(true);
  });

  it("tells forward from trailing income", () => {
    expect(basisOf("Total Consideration per share / NTM Period FFO per share diluted 16.6x")).toBe("forward");
    expect(basisOf("Equity Value as a multiple of 2018E FFO IBES Estimates 16.5x 19.1x")).toBe("forward");
    expect(basisOf("applying to the next 12 months estimated same-store net operating income")).toBe("forward");
    expect(basisOf("Price / LTM FFO 14.0x")).toBe("ltm");
    expect(basisOf("an implied cap rate on in-place NOI of 5.5%")).toBe("ltm");
    expect(basisOf("Price / FFO 12.0x")).toBeNull();
  });
});

describe("REIT precedents against the filings", () => {
  for (const deal of deals) {
    const evidence = filingEvidence({ ...deal.filing, ticker: deal.targetTicker! }, "reitFilingText");
    it(`[${evidence.scope}] verifies every quote for ${deal.target} in its merger proxy`, () => {
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target)!;
      const words = deal.quotes.map((quote) => quote.words);
      const { candidateText } = evidence.verify([...new Set(words)]);
      expect(checkCandidate(candidate, candidateText)).toEqual(deal);
    });
  }
});
