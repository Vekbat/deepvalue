import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { kindDeals } from "@/data/precedents/kinds";
import { insurerDeal } from "@/workspace/kinds/insurer";
import { CANDIDATES, DROPPED, INSURER_METRICS, SMALLEST_DEAL, checkCandidate, earningsBasis, insurerFilingText, quoteStates, statedFigures } from "../../../scripts/precedents/insurer";

const deals = kindDeals("insurer");

describe("insurer precedents library", () => {
  it("holds at least six verified deals, each a US insurer deal from 2015 on", () => {
    expect(deals.length).toBeGreaterThanOrEqual(6);
    expect(new Set(deals.map((deal) => deal.id)).size).toBe(deals.length);
    for (const deal of deals) {
      expect(deal.kind).toBe("insurer");
      expect(deal.announced >= "2015-01-01").toBe(true);
      expect(deal.filing.filed >= deal.announced).toBe(true);
      if (deal.equityValue !== null) expect(deal.equityValue).toBeGreaterThanOrEqual(SMALLEST_DEAL);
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
      expect(deal.multiples.priceToBook ?? deal.multiples.priceToBookExAoci, deal.target).toBeGreaterThan(0);
      for (const [metric, value] of Object.entries(deal.multiples)) {
        expect(INSURER_METRICS as string[]).toContain(metric);
        const quotes = deal.quotes.filter((quote) => quote.metric === metric);
        expect(quotes.length, `${deal.target} ${metric}`).toBeGreaterThan(0);
        expect(quotes.some((quote) => quoteStates(metric, value, quote.words)), `${deal.target} ${metric}`).toBe(true);
      }
      const earnings = deal.quotes.find((quote) => quote.metric === "priceEarnings");
      if (earnings) expect(earningsBasis(earnings.words), deal.target).not.toBeNull();
      if (earnings) expect(deal.basis?.priceEarnings, deal.target).toBe(earningsBasis(earnings.words) === "LTM" ? "ltm" : "forward");
      const equity = deal.quotes.find((quote) => quote.metric === "equityValue");
      if (deal.equityValue !== null) expect(equity && quoteStates("equityValue", deal.equityValue, equity.words), deal.target).toBe(true);
    }
  });

  it("names each deal's line, what its P/E's earnings are and any flag, in the filing's words (K10 round 3)", () => {
    for (const deal of deals.map(insurerDeal)) {
      expect(["life", "pc"], deal.target).toContain(deal.family);
      if (deal.multiples.priceEarnings !== undefined) expect(deal.earningsOn?.words.length, deal.target).toBeGreaterThan(20);
      else expect(deal.earningsOn, deal.target).toBeUndefined();
      if (deal.flag) expect(deal.multiples[deal.flag.metric], deal.target).toBeDefined();
    }
    const byTarget = (target: string) => insurerDeal(deals.find((deal) => deal.target === target)!);
    expect(byTarget("Bowhead Specialty Holdings").earningsOn!.label).toBe("LTM adjusted");
    expect(byTarget("Phoenix Companies").flag).toMatchObject({ metric: "priceToBookExAoci", label: "A distressed sale" });
    expect(deals.filter((deal) => insurerDeal(deal).flag).map((deal) => deal.target)).toEqual(["Phoenix Companies"]);
  });

  it("keeps multiples in the ranges insurer deals trade at", () => {
    for (const deal of deals) {
      const { priceToBook, priceToBookExAoci, priceEarnings } = deal.multiples;
      for (const pb of [priceToBook, priceToBookExAoci]) if (pb !== undefined) expect(pb).toBeGreaterThan(0.3);
      for (const pb of [priceToBook, priceToBookExAoci]) if (pb !== undefined) expect(pb).toBeLessThan(4);
      if (priceEarnings !== undefined) expect(priceEarnings).toBeGreaterThan(5);
      if (priceEarnings !== undefined) expect(priceEarnings).toBeLessThan(40);
    }
  });

  it("is what the builder writes from its candidates, and says why each other deal read was left out", () => {
    for (const deal of deals) {
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target);
      expect(candidate, deal.target).toBeDefined();
      for (const multiple of candidate!.multiples) expect(deal.multiples[multiple.metric]).toBe(multiple.value);
      expect(deal.equityValue).toBe(candidate!.equity?.value ?? null);
      expect(candidate!.adviser.length, deal.target).toBeGreaterThan(10);
    }
    for (const entry of DROPPED) {
      expect(entry.reason.length, entry.target).toBeGreaterThan(20);
      expect(entry.filing?.startsWith("https://www.sec.gov/Archives/edgar/data/"), entry.target).toBe(true);
      expect(deals.some((deal) => deal.target === entry.target), entry.target).toBe(false);
    }
  });
});

describe("reading the figure a quote states", () => {
  it("reads multiples, spaced multiples and dollar amounts", () => {
    expect(statedFigures("Q4 2017 BV (including AOCI) 1.85 x")).toContain(1.85);
    expect(statedFigures("P/BV Multiple (excluding AOCI) 2.00x")).toContain(2);
    expect(statedFigures("the aggregate purchase price for all Company common shares to be $337,621,660")).toContain(337_621_660);
    expect(statedFigures("as equal to $2.15 billion")).toContain(2_150_000_000);
    expect(statedFigures("an aggregate equity value of $217.2 million")).toContain(217_200_000);
  });

  it("matches a figure to its metric's units", () => {
    expect(quoteStates("priceToBook", 1.74, "Q2 2018 BV incl. AOCI (fully diluted shares) 1.74x")).toBe(true);
    expect(quoteStates("priceToBookExAoci", 1.91, "Book Value (ex AOCI) 1.94 1.91")).toBe(true);
    expect(quoteStates("priceToBook", 1.73, "Q2 2018 BV incl. AOCI (fully diluted shares) 1.74x")).toBe(false);
    expect(quoteStates("priceEarnings", 16, "2015E 17.3x 17.0x 2016E 16.2 16.0")).toBe(true);
    expect(quoteStates("dividendYield", 0.02, "2.0%")).toBe(false);
  });

  it("tells LTM from forward earnings, the next twelve months included", () => {
    expect(earningsBasis("Price / LTM GAAP Net Income 17.9x (1)")).toBe("LTM");
    expect(earningsBasis("NTM EPS (IBES Median) 20.8x")).toBe("forward");
    expect(earningsBasis("2018E EPS (IBES Median) 20.7 x")).toBe("forward");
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

describe("insurer precedents against the filings", () => {
  for (const deal of deals) {
    const html = cachedFiling(deal.filing.url);
    it.skipIf(html === null)(`finds every quote for ${deal.target} in its merger proxy`, () => {
      const text = insurerFilingText(html!);
      for (const quote of deal.quotes) expect(text.includes(quote.words), `${deal.target}: ${quote.words}`).toBe(true);
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target)!;
      expect(text.includes(candidate.price.words), `${deal.target}: price`).toBe(true);
      expect(checkCandidate(candidate, text)).toEqual(deal);
    });
  }
});
