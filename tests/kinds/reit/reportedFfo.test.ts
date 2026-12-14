// FFO as the REITs report it (src/data/sector/text/reit-ffo.json): every entry points at its 10-K, says how its figure
// a share was reached, and quotes the filing for every figure; where the filing is in the shared EDGAR cache, each
// quote is found in it word for word and states its figure (skipped where the cache is absent, as in CI).

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REIT_REPORTED_AFFO, reportedAffoOf, reportedAffoPerShare } from "@/data/sector/text/reitAffo";
import { REIT_TEXT_LINES } from "@/data/sector/text/reitTextLines";
import { REIT_REPORTED_FFO, quotedValue, reportedFfoAmount, reportedFfoOf, reportedFfoPerShare, type FilingQuote } from "@/data/sector/text/reitFfo";
import { reitFilingText } from "../../../scripts/precedents/reit";
import { PRO_FORMA_QUARTER } from "@/workspace/kinds/reit";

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

const statedValue = quotedValue;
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
      for (const quote of quotesOf(entry)) {
        expect(quote.words.includes(quote.stated), `${entry.ticker}: ${quote.words}`).toBe(true);
        if (quote.exchangeRatio) expect(Number(quote.exchangeRatio.stated), entry.ticker).toBe(quote.exchangeRatio.ratio);
        if (quote.exchangeRatio) expect(quote.exchangeRatio.words.includes(quote.exchangeRatio.stated), entry.ticker).toBe(true);
      }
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
    // A reverse acquisition's: the accounting acquirer's FFO over its count restated in the company's shares by the exchange ratio.
    const vmrk = reportedFfoPerShare(reportedFfoOf("VMRK"));
    expect(vmrk?.value).toBeCloseTo(1_627_863_000 / (142_826_382 * 2.793), 4);
    expect(vmrk?.source.kind === "derived" && vmrk.source.formula).toContain("× 2.793, the exchange ratio");
    expect(vmrk?.source.kind === "derived" && vmrk.source.formula).toContain("0001193125-26-453735");
    expect(reportedFfoPerShare(reportedFfoOf("CCI"))).toBeNull();
    expect(reportedFfoPerShare(reportedFfoOf("ZZZ"))).toBeNull();
  });
});

describe("REIT lines read from a 10-K's words", () => {
  it("give each figure from the passages that state it, for fiscal 2025, from the REIT's 10-K", () => {
    expect(REIT_TEXT_LINES.map((entry) => `${entry.ticker} ${entry.line} ${entry.fiscalYear}`)).toEqual([
      "DLR dividendsDeclaredPerShare 2025",
      "BXP dividendsDeclaredPerShare 2025",
      "AMT dividendsDeclaredPerShare 2025",
      "IRM propertyOperatingCosts 2025",
      "IRM propertyOperatingCosts 2024",
      "IRM generalAndAdministrative 2025",
      "IRM generalAndAdministrative 2024",
      "HST ebitdare 2025",
      "INVH ebitdare 2025",
      "MAA ebitdare 2025",
      ...["O", "EXR"].flatMap((ticker) => ["Year1", "Year2", "Year3", "Year4", "Year5", "After"].map((year) => `${ticker} debtMaturing${year} 2025`)),
      "WELL oneOffCharge 2025",
      "ARE oneOffGain 2026",
      "VMRK oneOffCharge 2026",
      "VMRK oneOffCharge 2026",
      "HST specialDividend 2025",
      "HST specialDividend 2026",
    ]);
    for (const entry of REIT_TEXT_LINES) {
      expect(entry.url.includes(`/${entry.accession.replace(/-/g, "")}/`), entry.ticker).toBe(true);
      // Every line is the 10-K's, except a one-off item a later 10-Q states (ARE's gain, VMRK's merger costs), which names
      // its own quarter end, and a special dividend a 10-Q declares (HST's), which names the quarter it is declared for.
      if (entry.form === "10-Q") {
        expect(["oneOffGain", "oneOffCharge", "specialDividend"], entry.ticker).toContain(entry.line);
        if (entry.line === "specialDividend") expect(entry.periodEnd).toMatch(new RegExp(`^${entry.fiscalYear}-(03-31|06-30|09-30)$`));
        else expect(entry.periodEnd).toBe(entry.charged!.to);
      } else {
        expect(entry.periodEnd).toBe(`${entry.fiscalYear}-12-31`);
        expect(REIT_REPORTED_FFO.find((ffo) => ffo.ticker === entry.ticker)?.accession).toBe(entry.accession);
      }
      for (const quote of entry.quotes) expect(quote.words.includes(quote.stated), `${entry.ticker}: ${quote.words}`).toBe(true);
      expect(entry.value).toBeCloseTo(entry.quotes.reduce((sum, quote) => sum + statedValue(quote), 0), 6);
      // A one-off item names the months it fell in, inside the filing's period, and the line it sits in.
      expect(entry.line === "oneOffCharge" || entry.line === "oneOffGain", entry.ticker).toBe(entry.charged !== undefined);
      if (entry.charged) {
        expect(entry.charged.from >= `${entry.fiscalYear}-01-01` && entry.charged.to <= entry.periodEnd).toBe(true);
        if (entry.ffoShares) expect(entry.ffoShares.words.includes(entry.ffoShares.stated)).toBe(true);
      }
    }
    // VMRK's merger quarter states two: the compensation inside general and administrative expense, the transaction costs on a line of their own.
    const vmrk = REIT_TEXT_LINES.filter((entry) => entry.ticker === "VMRK");
    expect(vmrk.map((entry) => [entry.line, entry.value, entry.charged, entry.accession])).toEqual([
      ["oneOffCharge", 79_700_000, { from: "2026-07-01", to: "2026-09-30", inLine: "generalAndAdministrative" }, "0001193125-26-453735"],
      ["oneOffCharge", 464_300_000, { from: "2026-07-01", to: "2026-09-30", inLine: "operatingExpenses" }, "0001193125-26-453735"],
    ]);
    const are = REIT_TEXT_LINES.find((entry) => entry.line === "oneOffGain")!;
    expect([are.ticker, are.value, are.charged, are.accession]).toEqual(["ARE", 363_100_000, { from: "2026-01-01", to: "2026-09-30", inLine: "belowOperatingIncome" }, "0001035443-26-000076"]);
    // A special dividend a share: the quarter it is declared for, paid after it, and the words that call it special.
    const specials = REIT_TEXT_LINES.filter((entry) => entry.line === "specialDividend");
    expect(specials.map((entry) => [entry.ticker, entry.value, entry.periodEnd, entry.paid, entry.accession])).toEqual([
      ["HST", 0.15, "2025-12-31", "2026-01-15", "0001070750-26-000054"],
      ["HST", 0.72, "2026-06-30", "2026-07-15", "0001070750-26-000126"],
    ]);
    for (const entry of REIT_TEXT_LINES) expect(entry.paid !== undefined, entry.ticker).toBe(entry.line === "specialDividend");
    for (const entry of specials) {
      expect(entry.paid! > entry.periodEnd).toBe(true);
      expect(entry.quotes[0]!.words).toContain(`special dividend of $${entry.quotes[0]!.words.includes("$ ") ? " " : ""}${entry.quotes[0]!.stated} per share`);
    }
    const well = REIT_TEXT_LINES.find((entry) => entry.ticker === "WELL" && entry.line === "oneOffCharge")!;
    expect([well.ticker, well.value, well.charged, statedValue(well.ffoShares!)]).toEqual(["WELL", 1_408_672_000, { from: "2025-10-01", to: "2025-12-31", inLine: "generalAndAdministrative" }, 679_521_000]);
  });

  for (const entry of REIT_TEXT_LINES) {
    const html = cachedFiling(entry.url);
    it.skipIf(html === null)(`finds every quote for ${entry.ticker}'s ${entry.line} in its ${entry.form}`, () => {
      const text = reitFilingText(html!);
      for (const quote of [...entry.quotes, ...(entry.ffoShares ? [entry.ffoShares] : [])]) expect(text.includes(quote.words), `${entry.ticker}: ${quote.words}`).toBe(true);
    });
  }
});

describe("reported FFO against the filings", () => {
  for (const entry of REIT_REPORTED_FFO) {
    if (entry.basis === "none") {
      it(`withholds unsupported FFO for ${entry.ticker} with an explicit explanation`, () => {
        expect(entry.note.trim().length).toBeGreaterThan(0);
        expect(entry.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
        expect(entry.url).toContain(entry.accession.replaceAll("-", ""));
        expect(entry.quotes).toEqual({});
        expect([entry.perShare, entry.ffo, entry.sharesAndUnits]).toEqual([null,null,null]);
      });
      continue;
    }
    const html = cachedFiling(entry.url);
    it.skipIf(html === null)(`finds every FFO quote for ${entry.ticker} in its 10-K`, () => {
      const text = reitFilingText(html!);
      for (const quote of quotesOf(entry)) expect(text.includes(quote.words), `${entry.ticker}: ${quote.words}`).toBe(true);
    });
  }
  // A count restated by a reverse acquisition's exchange ratio: the ratio's words are found in the filing that states it.
  for (const ratio of REIT_REPORTED_FFO.flatMap((entry) => quotesOf(entry).flatMap((quote) => (quote.exchangeRatio ? [{ ticker: entry.ticker, ...quote.exchangeRatio }] : [])))) {
    const html = cachedFiling(ratio.url);
    it.skipIf(html === null)(`finds the exchange ratio for ${ratio.ticker} in ${ratio.accession}`, () => {
      expect(reitFilingText(html!).includes(ratio.words), ratio.words).toBe(true);
    });
  }
});

describe("pro forma quarters a filing states", () => {
  for (const [ticker, entry] of Object.entries(PRO_FORMA_QUARTER)) {
    const html = cachedFiling(entry.url);
    it.skipIf(html === null)(`finds ${ticker}'s pro forma rental income in ${entry.accession}`, () => {
      expect(entry.url.includes(`/${entry.accession.replace(/-/g, "")}/`)).toBe(true);
      expect(reitFilingText(html!).includes(entry.words), entry.words).toBe(true);
      expect(entry.words.split("$ ")[1]!.trim().replace(/,/g, "") + "000").toBe(String(entry.value));
    });
  }
});

describe("reported AFFO", () => {
  const affoQuotes = (entry: (typeof REIT_REPORTED_AFFO)[number]): FilingQuote[] =>
    [entry.quotes.perShare, entry.quotes.affo, ...(entry.quotes.affoQuarters ?? []), ...(entry.quotes.shares ?? [])].filter((quote): quote is FilingQuote => quote !== undefined);
  /** Where the 10-K prints no AFFO, the fourth-quarter earnings release (8-K, Exhibit 99.1) is read. */
  const RELEASES = ["CCI", "DLR", "IRM", "SBAC"];

  it("covers each REIT once, from the 10-K its FFO is read from, or for CCI, DLR, IRM and SBAC the fourth-quarter release", () => {
    expect(REIT_REPORTED_AFFO).toHaveLength(28);
    for (const entry of REIT_REPORTED_AFFO) {
      if (RELEASES.includes(entry.ticker)) {
        expect(entry.form, entry.ticker).toBe("8-K");
        expect(entry.url.includes(`/${entry.accession.replace(/-/g, "")}/`), entry.ticker).toBe(true);
        expect(entry.periodEnd).toBe("2025-12-31");
      } else expect(REIT_REPORTED_FFO.find((ffo) => ffo.ticker === entry.ticker)?.accession, entry.ticker).toBe(entry.accession);
    }
  });

  it("gives each figure from the words that state it, and divides by the FFO's own diluted count where it computes one", () => {
    for (const entry of REIT_REPORTED_AFFO) {
      for (const quote of affoQuotes(entry)) expect(quote.words.includes(quote.stated), `${entry.ticker}: ${quote.words}`).toBe(true);
      if (entry.basis === "none") {
        expect(entry.perShare).toBeNull();
        continue;
      }
      if (entry.quotes.affo) expect(entry.affo).toBeCloseTo(statedValue(entry.quotes.affo), 0);
      if (entry.quotes.affoQuarters) {
        expect(entry.quotes.affoQuarters).toHaveLength(4);
        expect(entry.affo).toBeCloseTo(entry.quotes.affoQuarters.reduce((sum, quote) => sum + statedValue(quote), 0), 0);
      }
      if (entry.basis === "reported") expect(entry.perShare).toBe(statedValue(entry.quotes.perShare!));
      else {
        if (!RELEASES.includes(entry.ticker)) expect(entry.quotes.shares).toEqual(reportedFfoOf(entry.ticker)!.quotes.shares);
        expect(entry.sharesAndUnits).toBeCloseTo(entry.quotes.shares!.reduce((sum, quote) => sum + statedValue(quote), 0), 0);
        expect(entry.perShare).toBeCloseTo(entry.affo! / entry.sharesAndUnits!, 4);
      }
      expect(entry.perShare!, entry.ticker).toBeGreaterThan(0.5);
      expect(entry.perShare!, entry.ticker).toBeLessThan(60);
    }
    expect(REIT_REPORTED_AFFO.filter((entry) => entry.basis !== "none").map((entry) => entry.ticker)).toEqual(["AMT", "CCI", "CPT", "DLR", "DOC", "EQIX", "INVH", "IRM", "O", "REG", "SBAC", "UDR", "VICI"]);
    // The towers, data centres and storage named by the review, from their releases: as printed, and SBAC's four quarters.
    expect(["CCI", "DLR", "IRM"].map((ticker) => reportedAffoOf(ticker)?.perShare)).toEqual([4.36, 6.55, 5.17]);
    expect(reportedAffoOf("SBAC")!.perShare).toBeCloseTo((343_916 + 342_117 + 354_913 + 340_445) / 107_533, 4);
  });

  it("sources a printed figure to the filing's words and a computed one to its formula", () => {
    expect(reportedAffoPerShare(reportedAffoOf("O"))).toMatchObject({ value: 4.28, source: { kind: "document", quote: "AFFO per common share (1) $ 4.28" } });
    const amt = reportedAffoPerShare(reportedAffoOf("AMT"));
    expect(amt?.value).toBeCloseTo(5_041.6 / 468.757, 4);
    expect(amt?.source.kind === "derived" && amt.source.formula).toContain("÷ 468.8m diluted weighted shares and units");
    expect(reportedAffoPerShare(reportedAffoOf("CCI"))).toMatchObject({ value: 4.36, source: { kind: "document", location: "8-K for fiscal 2025 (0001051470-26-000008)" } });
    const sbac = reportedAffoPerShare(reportedAffoOf("SBAC"));
    expect(sbac?.source.kind === "derived" && sbac.source.formula).toContain("the four quarters' releases added up");
    expect(sbac?.source.kind === "derived" && sbac.source.formula).toContain("0001193125-25-100556");
    expect(reportedAffoPerShare(reportedAffoOf("BXP"))).toBeNull();
  });

  for (const entry of REIT_REPORTED_AFFO) {
    if (entry.basis === "none") {
      it(`withholds unsupported AFFO for ${entry.ticker} with an explicit explanation`, () => {
        expect(entry.note.trim().length).toBeGreaterThan(0);
        expect(entry.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
        expect(entry.url).toContain(entry.accession.replaceAll("-", ""));
        expect(entry.quotes).toEqual({});
        expect([entry.perShare, entry.affo, entry.sharesAndUnits]).toEqual([null,null,null]);
      });
      continue;
    }
    const html = cachedFiling(entry.url);
    it.skipIf(html === null)(`finds every AFFO quote for ${entry.ticker} in its filing`, () => {
      for (const quote of affoQuotes(entry)) {
        const own = quote.url ? cachedFiling(quote.url) : html;
        if (own === null) continue;
        expect(reitFilingText(own).includes(quote.words), `${entry.ticker}: ${quote.words}`).toBe(true);
      }
    });
  }
});
