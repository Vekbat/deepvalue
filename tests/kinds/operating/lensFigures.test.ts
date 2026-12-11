// The filed figures the operating companies' cross-checks read (src/data/reference/lens-figures.json, written by
// scripts/universe/lens-figures.ts): the three consolidated captives' finance arms from the arms' own filings, and the
// regulated utilities' dividends per share. Every figure names its tag, form, filing and period; every worked figure
// equals its terms; the set of companies is the one the rules name, and no other.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import { CONSOLIDATED_CAPTIVES, isUtility } from "@/workspace/lens";
import {
  CAPTIVE_ARMS,
  captiveFiguresFor,
  FINANCE_ARM_PEER_REASON,
  lensViewFor,
  utilityFiguresFor,
  type LensFiledFigure,
  type LensFiguresFile,
  type LensWorkedFigure,
} from "@/workspace/kinds/operating";

const FILE = JSON.parse(readFileSync(new URL("../../../src/data/reference/lens-figures.json", import.meta.url), "utf8")) as LensFiguresFile;
const MANIFEST = JSON.parse(readFileSync(new URL("../../../src/data/universe/manifest.json", import.meta.url), "utf8")) as {
  entries: { ticker: string; state: string; gicsSector?: string | null }[];
};
const snapshot = (ticker: string): CompanyFinancials =>
  (JSON.parse(readFileSync(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials }).financials;

function expectFiled(figure: LensFiledFigure): void {
  expect(figure.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
  expect(figure.form).toMatch(/^10-[KQ]/);
  expect(figure.cik).toMatch(/^\d{10}$/);
  expect(figure.filed >= figure.end).toBe(true);
  expect(Number.isFinite(figure.value)).toBe(true);
  expect(figure.tag.length).toBeGreaterThan(3);
}

function expectWorked(figure: LensWorkedFigure): void {
  for (const t of figure.terms) expectFiled(t.figure);
  const sum = figure.terms.reduce((total, t) => (t.op === "−" ? total - t.figure.value : total + t.figure.value), 0);
  expect(figure.value).toBeCloseTo(sum, 6);
}

describe("the saved lens figures", () => {
  it("covers exactly the consolidated captives and the utilities the universe puts on a different lens", () => {
    expect(Object.keys(FILE.captives).sort()).toEqual([...CONSOLIDATED_CAPTIVES].sort());
    expect(Object.keys(CAPTIVE_ARMS).sort()).toEqual([...CONSOLIDATED_CAPTIVES].sort());
    const utilities = MANIFEST.entries.filter((e) => e.state === "covered-different-lens" && isUtility(e.gicsSector)).map((e) => e.ticker).sort();
    expect(utilities).toHaveLength(27);
    expect(Object.keys(FILE.utilities).sort()).toEqual(utilities);
  });

  it("offers each company one view, and an operating company outside the two groups none", () => {
    expect(lensViewFor("DE")).toBe("captiveParts");
    expect(lensViewFor("duk")).toBe("dividendDiscount");
    for (const ticker of ["AAPL", "F", "PCAR", "TXT", "UNH", "JPM"]) expect(lensViewFor(ticker)).toBeNull();
  });

  it("takes each finance arm's figures from its own filings, at the parent's balance sheet date", () => {
    for (const ticker of CONSOLIDATED_CAPTIVES) {
      const c = captiveFiguresFor(ticker)!;
      const parent = snapshot(ticker);
      expect(c.date).toBe((parent.ltm.balanceSheet ?? parent.annual.balanceSheets.at(-1))!.date);
      expect(c.arm.cik).toBe(CAPTIVE_ARMS[ticker as keyof typeof CAPTIVE_ARMS].cik);
      for (const figure of [c.equity, c.cash]) {
        expectFiled(figure);
        expect(figure.cik).toBe(c.arm.cik);
        expect(figure.end).toBe(c.date);
      }
      for (const figure of [c.pretax, c.interest, c.depreciation]) {
        expectWorked(figure);
        expect(figure.terms.every((t) => t.figure.cik === c.arm.cik)).toBe(true);
        expect(figure.terms.at(-1)!.figure.end <= c.date).toBe(true);
      }
      expect(Boolean(c.industrialDebt) !== Boolean(c.armDebt)).toBe(true);
      expectWorked((c.industrialDebt ?? c.armDebt)!);
    }
  });

  it("holds the arms' figures as their filings state them", () => {
    const gm = captiveFiguresFor("GM")!;
    expect(gm.equity.value).toBe(16_163_000_000);
    expect(gm.equity.accession).toBe("0000804269-26-000029");
    // GM's 10-Q tags its Automotive debt by business group: 529m current + 15,270m long-term.
    expect(gm.industrialDebt!.value).toBe(15_799_000_000);
    expect(gm.industrialDebt!.terms.every((t) => t.figure.dimensions?.["gm:BusinessGroupAxis"] === "gm:AutomotiveMember")).toBe(true);
    const cat = captiveFiguresFor("CAT")!;
    expect(cat.equity.value).toBe(3_694_000_000);
    expect(cat.industrialDebt!.value).toBe(10_650_000_000);
    const de = captiveFiguresFor("DE")!;
    expect(de.equity.value).toBe(5_815_700_000);
    // John Deere Capital's borrowings: 18,344.7m short-term (with the current long-term and securitization) + 28,638.4m long-term.
    expect(de.armDebt!.value).toBe(46_983_100_000);
  });

  it("sets each captive's industrial multiple from peers without a finance arm, or names the industry figure and why", () => {
    for (const ticker of CONSOLIDATED_CAPTIVES) {
      const { multiple } = captiveFiguresFor(ticker)!;
      expect(multiple.peers.length > 0 || multiple.industry !== null).toBe(true);
      for (const peer of multiple.peers) expect(["DE", "GM", "CAT", "F", "PCAR", "TXT"]).not.toContain(peer.ticker);
      for (const out of multiple.excluded) expect(out.reason.length).toBeGreaterThan(10);
    }
    expect(captiveFiguresFor("DE")!.multiple.excluded.filter((e) => e.reason === FINANCE_ARM_PEER_REASON).map((e) => e.ticker).sort()).toEqual(["CAT", "PCAR"]);
    expect(captiveFiguresFor("CAT")!.multiple.excluded.map((e) => e.ticker).sort()).toEqual(["DE", "HON", "PCAR"]);
    expect(captiveFiguresFor("GM")!.multiple.industry?.name).toBe("Auto Parts");
  });

  it("states each utility's dividends per share by fiscal year from one 10-K, with a twelve months where the 10-Qs allow", () => {
    for (const ticker of Object.keys(FILE.utilities)) {
      const u = utilityFiguresFor(ticker)!;
      if (!u.years.length) {
        expect(u.commonDividends).not.toBeNull();
        expectFiled(u.commonDividends!);
        continue;
      }
      for (const y of u.years) expectFiled(y);
      expect(new Set(u.years.map((y) => y.accession)).size).toBe(1);
      expect(u.years.every((y, i) => i === 0 || y.end > u.years[i - 1]!.end)).toBe(true);
      if (u.ltm) {
        expectWorked(u.ltm);
        expect(u.ltm.terms[0]!.figure.end).toBe(u.years.at(-1)!.end);
      }
    }
    // PG&E tags no dividend per share for a recent year: its dividends to common stand in.
    expect(utilityFiguresFor("PCG")!.years).toHaveLength(0);
    expect(utilityFiguresFor("DUK")!.years.map((y) => y.value)).toEqual([4.06, 4.14, 4.22]);
  });
});
