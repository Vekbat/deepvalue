// FFO as the REITs report it (src/data/sector/text/reit-ffo.json): every entry points at its 10-K, says how its figure
// a share was reached, and quotes the filing for every figure; where the filing is in the shared EDGAR cache, each
// quote is found in it word for word and states its figure (skipped where the cache is absent, as in CI).

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REIT_REPORTED_FFO, reportedFfoAmount, reportedFfoOf, reportedFfoPerShare, type FilingQuote } from "@/data/sector/text/reitFfo";
import { reitFilingText } from "../../../scripts/precedents/reit";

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

const statedValue = (quote: FilingQuote): number => Number(quote.stated.replace(/,/g, "")) * quote.scale;
const quotesOf = (entry: (typeof REIT_REPORTED_FFO)[number]): FilingQuote[] =>
  [entry.quotes.perShare, entry.quotes.ffo, ...(entry.quotes.shares ?? [])].filter((quote): quote is FilingQuote => quote !== undefined);

describe("reported FFO", () => {
  it("covers each REIT once, for fiscal 2025, from its 10-K", () => {
    expect(REIT_REPORTED_FFO).toHaveLength(28);
    expect(new Set(REIT_REPORTED_FFO.map((entry) => entry.ticker)).size).toBe(28);
    for (const entry of REIT_REPORTED_FFO) {
      expect(entry.fiscalYear, entry.ticker).toBe(2025);
      expect(entry.periodEnd).toBe("2025-12-31");
      expect(entry.form).toBe("10-K");
      expect(entry.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
      expect(entry.url.includes(`/${entry.accession.replace(/-/g, "")}/`), entry.ticker).toBe(true);
    }
  });

  it("gives each figure from the words that state it, and computes a share only where the filing prints dollars alone", () => {
    for (const entry of REIT_REPORTED_FFO) {
      for (const quote of quotesOf(entry)) expect(quote.words.includes(quote.stated), `${entry.ticker}: ${quote.words}`).toBe(true);
      if (entry.basis === "none") {
        expect(entry.perShare).toBeNull();
        expect(Object.keys(entry.quotes)).toHaveLength(0);
        continue;
      }
      expect(entry.ffo).toBeCloseTo(statedValue(entry.quotes.ffo!), 0);
      if (entry.basis === "reported") {
        expect(entry.perShare).toBe(statedValue(entry.quotes.perShare!));
        expect(entry.quotes.shares).toBeUndefined();
      } else {
        expect(entry.quotes.perShare).toBeUndefined();
        const shares = entry.quotes.shares!.reduce((sum, quote) => sum + statedValue(quote), 0);
        expect(entry.sharesAndUnits).toBeCloseTo(shares, 0);
        expect(entry.perShare).toBeCloseTo(entry.ffo! / shares, 4);
      }
      // A figure a share in the range REITs report, and FFO in dollars: catches a scale read wrong.
      expect(entry.perShare!, entry.ticker).toBeGreaterThan(0.5);
      expect(entry.perShare!, entry.ticker).toBeLessThan(50);
      expect(entry.ffo!, entry.ticker).toBeGreaterThan(1e8);
    }
  });

  it("names the REITs whose 10-Ks print no FFO", () => {
    expect(REIT_REPORTED_FFO.filter((entry) => entry.basis === "none").map((entry) => entry.ticker)).toEqual(["CCI", "SBAC", "WY"]);
  });

  it("sources a printed figure to the filing's words and a computed one to its formula", () => {
    const printed = reportedFfoPerShare(reportedFfoOf("spg"));
    expect(printed).toMatchObject({ value: 12.34, source: { kind: "document", quote: "Diluted FFO per share $ 12.34" } });
    expect(printed?.source.kind === "document" && printed.source.location).toContain("0001104659-26-019419");
    const computed = reportedFfoPerShare(reportedFfoOf("PLD"));
    expect(computed?.source.kind).toBe("derived");
    expect(computed?.source.kind === "derived" && computed.source.formula).toContain("÷ 956.8m diluted weighted shares and units");
    expect(reportedFfoAmount(reportedFfoOf("PLD"))).toMatchObject({ value: 5_680_000_000, source: { kind: "document", note: "stated in millions; shown in dollars" } });
    expect(reportedFfoPerShare(reportedFfoOf("CCI"))).toBeNull();
    expect(reportedFfoPerShare(reportedFfoOf("ZZZ"))).toBeNull();
  });
});

describe("reported FFO against the filings", () => {
  for (const entry of REIT_REPORTED_FFO) {
    const html = entry.basis === "none" ? null : cachedFiling(entry.url);
    it.skipIf(html === null)(`finds every FFO quote for ${entry.ticker} in its 10-K`, () => {
      const text = reitFilingText(html!);
      for (const quote of quotesOf(entry)) expect(text.includes(quote.words), `${entry.ticker}: ${quote.words}`).toBe(true);
    });
  }
});
