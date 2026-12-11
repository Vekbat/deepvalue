import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { kindDeals } from "@/data/precedents/kinds";
import { BANK_METRICS, CANDIDATES, bankFilingText, checkCandidate, earningsBasis, quoteStates, statedFigures } from "../../../scripts/precedents/bank";

const deals = kindDeals("bank");

describe("bank precedents library", () => {
  it("holds at least six verified deals, each a US bank deal from 2015 on over $1 billion", () => {
    expect(deals.length).toBeGreaterThanOrEqual(6);
    expect(new Set(deals.map((deal) => deal.id)).size).toBe(deals.length);
    for (const deal of deals) {
      expect(deal.kind).toBe("bank");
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

  it("quotes every multiple in words that state it, and says what earnings each P/E is on", () => {
    for (const deal of deals) {
      expect(deal.multiples.priceToTangibleBook).toBeGreaterThan(0);
      for (const [metric, value] of Object.entries(deal.multiples)) {
        expect(BANK_METRICS as string[]).toContain(metric);
        const quotes = deal.quotes.filter((quote) => quote.metric === metric);
        expect(quotes.length, `${deal.target} ${metric}`).toBeGreaterThan(0);
        expect(quotes.some((quote) => quoteStates(metric, value, quote.words)), `${deal.target} ${metric}`).toBe(true);
      }
      const earnings = deal.quotes.find((quote) => quote.metric === "priceEarnings");
      if (earnings) expect(earningsBasis(earnings.words), deal.target).not.toBeNull();
      const equity = deal.quotes.find((quote) => quote.metric === "equityValue");
      if (deal.equityValue !== null) expect(equity && quoteStates("equityValue", deal.equityValue, equity.words), deal.target).toBe(true);
    }
  });

  it("keeps multiples in the ranges bank deals trade at", () => {
    for (const deal of deals) {
      const { priceToTangibleBook, priceEarnings, coreDepositPremium } = deal.multiples;
      expect(priceToTangibleBook).toBeGreaterThan(0.3);
      expect(priceToTangibleBook).toBeLessThan(4);
      if (priceEarnings !== undefined) expect(priceEarnings).toBeGreaterThan(3);
      if (priceEarnings !== undefined) expect(priceEarnings).toBeLessThan(60);
      if (coreDepositPremium !== undefined) expect(Math.abs(coreDepositPremium)).toBeLessThan(0.4);
    }
  });

  it("is what the builder writes from its candidates", () => {
    for (const deal of deals) {
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target);
      expect(candidate, deal.target).toBeDefined();
      for (const multiple of candidate!.multiples) expect(deal.multiples[multiple.metric]).toBe(multiple.value);
      expect(deal.equityValue).toBe(candidate!.equity?.value ?? null);
    }
  });
});

describe("reading the figure a quote states", () => {
  it("reads percentages, multiples, negatives in brackets and dollar amounts", () => {
    expect(statedFigures("Tangible Book Value Per Share 271 %")).toContain(271);
    expect(statedFigures("Price / Forward EPS 14.1x")).toContain(14.1);
    expect(statedFigures("Core Deposits (Excluding CDs $100K) (4) (7.2%)")).toContain(-7.2);
    expect(statedFigures("approximately $5,975.9 million in the aggregate")).toContain(5_975_900_000);
    expect(statedFigures("approximately $4.653 billion")).toContain(4_653_000_000);
  });

  it("matches a figure to its metric's units", () => {
    expect(quoteStates("priceToTangibleBook", 2.71, "Tangible Book Value Per Share 271 %")).toBe(true);
    expect(quoteStates("priceToTangibleBook", 1.48, "Price / Tangible Book Value per Share 1.48x")).toBe(true);
    expect(quoteStates("coreDepositPremium", 0.224, "Core Deposit Premium 22.4 %")).toBe(true);
    expect(quoteStates("coreDepositPremium", 0.224, "Core Deposit Premium 2.2 %")).toBe(false);
    expect(quoteStates("priceEarnings", 19.2, "2018E Earnings Per Share 19.2 x")).toBe(true);
  });

  it("tells LTM from forward earnings", () => {
    expect(earningsBasis("Transaction Price Per Share / LTM EPS 4.2 x")).toBe("LTM");
    expect(earningsBasis("Price / Forward EPS 13.7x")).toBe("forward");
    expect(earningsBasis("Implied Transaction Price / 2018E Earnings Per Share: 15.7 x")).toBe("forward");
    expect(earningsBasis("Price / Earnings 12.0x")).toBeNull();
  });
});

// The filings themselves, from the shared EDGAR cache where this machine has one (the builder fills it through the
// lock). Where a filing is not cached (on CI), its check is skipped: the library's own tests above still run.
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

describe("bank precedents against the filings", () => {
  for (const deal of deals) {
    const html = cachedFiling(deal.filing.url);
    it.skipIf(html === null)(`finds every quote for ${deal.target} in its merger proxy`, () => {
      const text = bankFilingText(html!);
      for (const quote of deal.quotes) expect(text.includes(quote.words), `${deal.target}: ${quote.words}`).toBe(true);
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target)!;
      expect(text.includes(candidate.price.words), `${deal.target}: price`).toBe(true);
      expect(checkCandidate(candidate, text)).toEqual(deal);
    });
  }
});
