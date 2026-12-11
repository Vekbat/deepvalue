import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dealRows, partsDeals } from "@/components/tabs/parts/tables";
import { kindDeals } from "@/data/precedents/kinds";
import { basisOf, reitFilingText } from "../../../scripts/precedents/reit";
import { CANDIDATES, DROPPED, PARTS_METRICS, checkCandidate, quoteStates } from "../../../scripts/precedents/parts";

const deals = kindDeals("parts");

describe("parts precedents library", () => {
  it("holds verified deals with unique ids, each an asset manager deal from 2015 on", () => {
    expect(deals.length).toBeGreaterThanOrEqual(1);
    expect(new Set(deals.map((deal) => deal.id)).size).toBe(deals.length);
    for (const deal of deals) {
      expect(deal.kind).toBe("parts");
      expect(deal.partsFamily).toBe("altManager");
      expect(deal.announced >= "2015-01-01").toBe(true);
      expect(deal.filing.filed >= deal.announced).toBe(true);
      expect(deal.targetTicker).toMatch(/^[A-Z]{1,5}$/);
      expect(deal.note?.length ?? 0).toBeGreaterThan(0);
      if (deal.equityValue !== null) expect(deal.equityValue).toBeGreaterThan(1e8);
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

  it("quotes every multiple in words that state it, and says what earnings each earnings multiple is on", () => {
    for (const deal of deals) {
      expect(Object.keys(deal.multiples).length, deal.target).toBeGreaterThan(0);
      for (const [metric, value] of Object.entries(deal.multiples)) {
        expect(PARTS_METRICS as string[]).toContain(metric);
        const quotes = deal.quotes.filter((quote) => quote.metric === metric);
        expect(quotes.length, `${deal.target} ${metric}`).toBeGreaterThan(0);
        expect(quotes.some((quote) => quoteStates(metric, value, quote.words)), `${deal.target} ${metric}`).toBe(true);
        if (metric !== "percentOfAum") {
          expect(deal.basis?.[metric], `${deal.target} ${metric}`).toBeDefined();
          expect(basisOf(quotes.map((quote) => quote.words).join(" ")), `${deal.target} ${metric}`).toBe(deal.basis![metric]);
        }
      }
    }
  });

  it("states the price and the equity value in the adviser's words, with no figure derived", () => {
    for (const deal of deals) {
      const price = deal.quotes.find((quote) => quote.metric === "pricePerShare");
      const equity = deal.quotes.find((quote) => quote.metric === "equityValue");
      expect(price, deal.target).toBeTruthy();
      expect(deal.equityValueDerived ?? false).toBe(false);
      expect(equity && deal.equityValue !== null && quoteStates("equityValue", deal.equityValue, equity.words), deal.target).toBe(true);
    }
  });

  it("keeps multiples in the ranges manager deals trade at", () => {
    for (const deal of deals) {
      const { percentOfAum, evEbitda, priceEarnings } = deal.multiples;
      if (percentOfAum !== undefined) expect(percentOfAum).toBeGreaterThan(0.001);
      if (percentOfAum !== undefined) expect(percentOfAum).toBeLessThan(0.2);
      if (evEbitda !== undefined) expect(evEbitda).toBeGreaterThan(3);
      if (evEbitda !== undefined) expect(evEbitda).toBeLessThan(40);
      if (priceEarnings !== undefined) expect(priceEarnings).toBeGreaterThan(3);
      if (priceEarnings !== undefined) expect(priceEarnings).toBeLessThan(60);
    }
  });

  it("is what the builder writes from its candidates", () => {
    expect(deals.length).toBe(CANDIDATES.length);
    for (const deal of deals) {
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target);
      expect(candidate, deal.target).toBeDefined();
      for (const multiple of candidate!.multiples) expect(deal.multiples[multiple.metric]).toBe(multiple.value);
      expect(deal.equityValue).toBe(candidate!.equity.value);
    }
  });

  it("reports why each candidate it left out was dropped, and keeps none of them", () => {
    for (const entry of DROPPED) {
      expect(entry.reason.length, entry.target).toBeGreaterThan(20);
      expect(deals.some((deal) => deal.target === entry.target), entry.target).toBe(false);
    }
  });
});

describe("the parts tab's deals", () => {
  it("lists the manager deals for an alternative manager and none for a conglomerate", () => {
    expect(partsDeals(deals, "altManager").length).toBe(deals.length);
    expect(partsDeals(deals, "conglomerate")).toEqual([]);
    expect(dealRows(deals, "conglomerate")).toEqual([]);
    const rows = dealRows(deals, "altManager");
    expect(rows.map((row) => row.key)).toEqual(deals.map((deal) => deal.id));
    for (const row of rows) expect(row.cells?.length).toBe(6);
  });

  it("opens each figure on the filing it is read from", () => {
    for (const row of dealRows(deals, "altManager")) {
      const deal = deals.find((entry) => entry.id === row.key)!;
      for (const cell of (row.cells ?? []).slice(3)) {
        if (!cell || cell.value === null) continue;
        expect(cell.source?.kind).toBe("reported");
        expect((cell.source as { url?: string }).url).toBe(deal.filing.url);
      }
    }
  });
});

describe("reading the figure a quote states", () => {
  it("matches a figure to its metric's units", () => {
    expect(quoteStates("percentOfAum", 0.016, "EV / AUM 1.6 % 1.6 % 1.5 %")).toBe(true);
    expect(quoteStates("percentOfAum", 0.016, "EV / AUM 1.2 % 1.2 % 1.4 %")).toBe(false);
    expect(quoteStates("evEbitda", 17.3, "Total EV / 2017 Adjusted EBITDA 17.3 x")).toBe(true);
    expect(quoteStates("priceEarnings", 25.7, "Net Income (2) 25.7 x")).toBe(true);
    expect(quoteStates("priceEarnings", 25.9, "Net Income (2) 25.7 x")).toBe(false);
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

describe("parts precedents against the filings", () => {
  for (const deal of deals) {
    const html = cachedFiling(deal.filing.url);
    it.skipIf(html === null)(`finds every quote for ${deal.target} in its merger proxy`, () => {
      const text = reitFilingText(html!);
      for (const quote of deal.quotes) expect(text.includes(quote.words), `${deal.target}: ${quote.words}`).toBe(true);
      const candidate = CANDIDATES.find((entry) => entry.target === deal.target)!;
      expect(checkCandidate(candidate, text)).toEqual(deal);
    });
  }
});
