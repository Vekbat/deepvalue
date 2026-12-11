// The filed figures the operating companies' cross-checks read (src/data/reference/lens-figures.json, written by
// scripts/universe/lens-figures.ts): the three consolidated captives' finance arms from the arms' own filings or, for
// Deere, its segment tags and its supplemental consolidating data; the industrial multiples' inputs; and the regulated
// utilities' dividends per share and plant. Every figure names its tag (or the row it is read from), form, filing and
// period; every worked figure equals its terms; the set of companies is the one the rules name, and no other.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import { CONSOLIDATED_CAPTIVES, isUtility } from "@/workspace/lens";
import {
  CAPTIVE_RULES,
  captiveFiguresFor,
  FINANCE_ARM_PEER_REASON,
  lensViewFor,
  ONE_OFF_THRESHOLD,
  oneOffAfterTax,
  PLANT_TAGS,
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
const DAY = 86_400_000;

function expectFiled(figure: LensFiledFigure): void {
  expect(figure.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
  expect(figure.form).toMatch(/^10-[KQ]/);
  expect(figure.cik).toMatch(/^\d{10}$/);
  expect(figure.filed >= figure.end).toBe(true);
  expect(Number.isFinite(figure.value)).toBe(true);
  expect(figure.tag.length).toBeGreaterThan(3);
}

/** A figure read from an untagged row: the row, the document, and the number as the row prints it, in millions. */
function expectRead(figure: LensFiledFigure): void {
  expectFiled(figure);
  expect(figure.document).toMatch(/\.htm$/);
  expect(figure.reading!.length).toBeGreaterThan(20);
  const shown = (figure.value / 1e6).toLocaleString("en-US");
  expect(figure.quote!.split(/[ $]+/)).toContain(shown);
}

function expectWorked(figure: LensWorkedFigure): void {
  for (const t of figure.terms) expectFiled(t.figure);
  const sum = figure.terms.reduce((total, t) => (t.op === "−" ? total - t.figure.value : total + t.figure.value), 0);
  expect(figure.value).toBeCloseTo(sum, 6);
}

describe("the saved lens figures", () => {
  it("covers exactly the consolidated captives and the utilities the universe puts on a different lens", () => {
    expect(Object.keys(FILE.captives).sort()).toEqual([...CONSOLIDATED_CAPTIVES].sort());
    expect(Object.keys(CAPTIVE_RULES).sort()).toEqual([...CONSOLIDATED_CAPTIVES].sort());
    const utilities = MANIFEST.entries.filter((e) => e.state === "covered-different-lens" && isUtility(e.gicsSector)).map((e) => e.ticker).sort();
    expect(utilities).toHaveLength(27);
    expect(Object.keys(FILE.utilities).sort()).toEqual(utilities);
  });

  it("offers each company one view, and an operating company outside the two groups none", () => {
    expect(lensViewFor("DE")).toBe("captiveParts");
    expect(lensViewFor("duk")).toBe("dividendDiscount");
    for (const ticker of ["AAPL", "F", "PCAR", "TXT", "UNH", "JPM"]) expect(lensViewFor(ticker)).toBeNull();
  });

  it("takes GM Financial's and Cat Financial's figures from their own filings, at the parent's balance sheet date", () => {
    for (const ticker of ["GM", "CAT"] as const) {
      const c = captiveFiguresFor(ticker)!;
      const parent = snapshot(ticker);
      expect(c.date).toBe((parent.ltm.balanceSheet ?? parent.annual.balanceSheets.at(-1))!.date);
      expect(c.arm.cik).toBe(CAPTIVE_RULES[ticker].arm.cik);
      for (const figure of [c.equity, c.armCash!]) {
        expectFiled(figure);
        expect(figure.cik).toBe(c.arm.cik);
        expect(figure.end).toBe(c.date);
      }
      expectFiled(c.equityYearEarlier);
      expect(Math.abs(Date.parse(c.date) - Date.parse(c.equityYearEarlier.end) - 365 * DAY)).toBeLessThanOrEqual(10 * DAY);
      for (const figure of [c.netIncome, ...c.contribution]) {
        expectWorked(figure);
        expect(figure.terms.every((t) => t.figure.cik === c.arm.cik)).toBe(true);
      }
      expect(c.contribution.map((x) => x.label)).toEqual(["Pre-tax income", "Depreciation and amortization"]);
      expect(c.interestAddedBack).toBe(false);
      expect(c.industrialCash).toBeNull();
      expectWorked(c.industrialDebt);
      expect(c.industrialDebt.terms.every((t) => t.figure.cik === parent.identity.cik.padStart(10, "0"))).toBe(true);
    }
    const gm = captiveFiguresFor("GM")!;
    expect(gm.equity.value).toBe(16_163_000_000);
    expect(gm.equity.accession).toBe("0000804269-26-000029");
    // GM's 10-Q tags its Automotive debt by business group: 529m current + 15,270m long-term.
    expect(gm.industrialDebt.value).toBe(15_799_000_000);
    expect(gm.industrialDebt.terms.every((t) => t.figure.dimensions?.["gm:BusinessGroupAxis"] === "gm:AutomotiveMember")).toBe(true);
    const cat = captiveFiguresFor("CAT")!;
    expect(cat.equity.value).toBe(3_694_000_000);
    expect(cat.industrialDebt.value).toBe(10_650_000_000);
  });

  it("saves each arm's last five fiscal years, each year's net income with its opening and closing equity, the years running on", () => {
    for (const ticker of ["DE", "GM", "CAT"] as const) {
      const c = captiveFiguresFor(ticker)!;
      expect(c.years).toHaveLength(5);
      c.years.forEach((y, i) => {
        for (const figure of [y.netIncome, y.equityStart, y.equityEnd]) (figure.quote ? expectRead : expectFiled)(figure);
        expect(y.netIncome.form).toMatch(/^10-K/);
        // A fiscal year: its net income runs about a year, and ends at its closing equity.
        expect((Date.parse(y.netIncome.end) - Date.parse(y.netIncome.start!)) / DAY).toBeGreaterThan(350);
        expect(Math.abs(Date.parse(y.equityEnd.end) - Date.parse(y.netIncome.end))).toBeLessThanOrEqual(3 * DAY);
        expect(Math.abs(Date.parse(y.equityStart.end) - Date.parse(y.netIncome.start!))).toBeLessThanOrEqual(10 * DAY);
        // Each year opens on the equity the year before closed on.
        if (i > 0) expect(y.equityStart.value).toBe(c.years[i - 1]!.equityEnd.value);
      });
      if (c.arm.cik) for (const y of c.years) expect([y.netIncome.cik, y.equityStart.cik, y.equityEnd.cik]).toEqual([c.arm.cik, c.arm.cik, c.arm.cik]);
    }
    // Deere's Financial Services, from three 10-Ks' supplemental consolidating data: net income 881, 880, 619, 696, 890.
    const de = captiveFiguresFor("DE")!;
    expect(de.years.map((y) => y.netIncome.value / 1e6)).toEqual([881, 880, 619, 696, 890]);
    expect(de.years.map((y) => y.equityEnd.value / 1e6)).toEqual([5_591, 5_799, 7_082, 7_454, 7_069]);
    expect(de.years[0]!.equityStart.value / 1e6).toBe(5_231);
    expect(new Set(de.years.flatMap((y) => [y.netIncome.accession, y.equityStart.accession, y.equityEnd.accession]))).toEqual(
      new Set(["0001558370-21-016864", "0001558370-23-019812", "0001104659-25-122321"]),
    );
  });

  it("saves each utility's equity a year before its earliest saved balance sheet, on the saved sheet's basis", () => {
    for (const [ticker, u] of Object.entries(FILE.utilities)) {
      const o = u.openingEquity!;
      expect(o, ticker).not.toBeNull();
      const sheets = snapshot(ticker).annual.balanceSheets;
      expectFiled(o.equity);
      expect(Math.abs(Date.parse(sheets[0]!.date) - Date.parse(o.equity.end) - 365 * DAY)).toBeLessThanOrEqual(7 * DAY);
      const source = sheets[0]!.totalStockholdersEquity!.source;
      expect(o.equity.tag).toBe(source.kind === "reported" ? source.tag : "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest");
      if (o.preferred) expect(sheets.some((s) => s.preferredStock?.value)).toBe(true);
    }
    // WEC's saved equity is total equity less noncontrolling interests: its opening is worked the same way.
    expect(FILE.utilities.WEC!.openingEquity!.minority!.value).toBe(162_400_000);
  });

  it("takes Deere's Financial Services from its segment tags and its supplemental consolidating data, never consolidated less JDCC", () => {
    const de = captiveFiguresFor("DE")!;
    expect(de.arm.cik).toBeNull();
    expect(de.date).toBe("2026-08-02");
    expect(de.interestAddedBack).toBe(true);
    // Equity, a year earlier, and net income: read from the supplemental data, each with its row.
    for (const figure of [de.equity, de.equityYearEarlier, ...de.netIncome.terms.map((t) => t.figure)]) expectRead(figure);
    expect(de.equity.value).toBe(6_953_000_000);
    expect(de.equityYearEarlier.value).toBe(7_058_000_000);
    expect(de.equityYearEarlier.end).toBe("2025-07-27");
    expectWorked(de.netIncome);
    expect(de.netIncome.value).toBe((890 + 653 - 597) * 1e6);
    // What it puts into EBITDA: tagged by segment, the fiscal year plus nine months less the nine months a year earlier.
    for (const c of de.contribution) {
      expectWorked(c);
      for (const t of c.terms) expect(t.figure.dimensions).toEqual(CAPTIVE_RULES.DE.arm.dimensions);
    }
    expect(de.contribution.map((c) => Math.round(c.value / 1e6))).toEqual([1_197, 2_690, 1_099]);
    // The equipment operations' own borrowings and cash, from the supplemental balance sheet: 417 + 1 + 8,907 and 6,607 + 155.
    expectWorked(de.industrialDebt);
    for (const t of de.industrialDebt.terms) expectRead(t.figure);
    expect(de.industrialDebt.value).toBe(9_325_000_000);
    expect(de.industrialDebt.terms.every((t) => /^Equipment operations'/.test(t.figure.label))).toBe(true);
    expect(de.industrialCash!.value).toBe(6_762_000_000);
    for (const t of de.industrialCash!.terms) expectRead(t.figure);
    expect(de.armCash).toBeNull();
  });

  it("sorts each captive's starting peers into those that set the multiple, those left out and why, and the dominance test's set", () => {
    for (const ticker of CONSOLIDATED_CAPTIVES) {
      const { multiple } = captiveFiguresFor(ticker)!;
      for (const peer of multiple.eligible) expect(["DE", "GM", "CAT", "PCAR", "TXT"]).not.toContain(peer.ticker);
      for (const out of multiple.excluded) expect(out.reason.length).toBeGreaterThan(10);
      for (const p of multiple.exCaptive) expect(multiple.excluded.some((e) => e.ticker === p.ticker && e.reason === FINANCE_ARM_PEER_REASON)).toBe(false);
    }
    const de = captiveFiguresFor("DE")!.multiple;
    // SIC 3523 maps to Machinery in the app's table; Farming/Agriculture is shown beside it.
    expect(de.sic).toBe("3523");
    expect(de.industry.name).toBe("Machinery");
    expect(de.alsoShown.map((i) => i.name)).toEqual(["Farming/Agriculture"]);
    expect(de.excluded.filter((e) => e.reason === FINANCE_ARM_PEER_REASON).map((e) => e.ticker).sort()).toEqual(["CAT", "PCAR"]);
    const cat = captiveFiguresFor("CAT")!.multiple;
    expect(cat.industry.name).toBe("Machinery");
    // Honeywell's saved figure is distorted by its spin-off: out of the multiple and out of the test.
    expect(cat.excluded.map((e) => e.ticker).sort()).toEqual(["DE", "HON", "PCAR"]);
    expect(cat.exCaptive.map((p) => p.ticker)).not.toContain("HON");
    const gm = captiveFiguresFor("GM")!.multiple;
    expect(gm.industry.name).toBe("Auto & Truck");
    expect(gm.alsoShown.map((i) => [i.name, i.evEbitda])).toEqual([["Auto Parts", 6.43]]);
    // Ford, the like-for-like automaker, without Ford Credit; the makers of other things left out, but kept in the test.
    expect(gm.eligible.map((p) => p.ticker)).toEqual(["F"]);
    expect(gm.eligible[0]!.exArm).toMatch(/without Ford Credit, split the same way/);
    expect(gm.eligible[0]!.exArm).toMatch(/0000038009-26-/);
    expect(gm.excluded.map((e) => e.ticker).sort()).toEqual(["APTV", "CMI", "ETN", "TSLA", "WAB"]);
    expect(gm.exCaptive.map((p) => p.ticker).sort()).toEqual(["APTV", "CMI", "ETN", "TSLA", "WAB"]);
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

  it("states each utility's plant at its fiscal year ends, by candidate tag in order, from 10-Ks", () => {
    for (const ticker of Object.keys(FILE.utilities)) {
      const u = utilityFiguresFor(ticker)!;
      expect(u.plant.length).toBeGreaterThan(0);
      const order = u.plant.map((p) => PLANT_TAGS.indexOf(p.tag));
      expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]!))).toBe(true);
      for (const series of u.plant) {
        expect(series.values.length).toBeLessThanOrEqual(7);
        expect(series.values.every((v, i) => i === 0 || v.end > series.values[i - 1]!.end)).toBe(true);
        for (const v of series.values) {
          expectFiled(v);
          expect(v.form).toMatch(/^10-K/);
          expect(v.tag).toBe(series.tag);
        }
      }
    }
    const ed = utilityFiguresFor("ED")!.plant[0]!;
    expect(ed.tag).toBe("PublicUtilitiesPropertyPlantAndEquipmentNet");
    expect(ed.values.at(-1)!.end).toBe("2025-12-31");
  });

  it("states each utility's one-offs in the filing's words: each a tenth of its fiscal year's net income after tax, its amount the sum of terms in the quote", () => {
    const amount = (text: string): number => {
      const match = text.replace(/^[+−] /, "").replace(/^\([a-z]\) /, "").match(/(\d[\d,]*(?:\.\d+)?)( billion)?/)!;
      return Number(match[1]!.replace(/,/g, "")) * (match[2] ? 1e9 : 1e6);
    };
    let count = 0;
    for (const ticker of Object.keys(FILE.utilities)) {
      const items = utilityFiguresFor(ticker)!.oneOffs ?? [];
      const statements = snapshot(ticker).annual.incomeStatements;
      for (const item of items) {
        count++;
        expect(item.quote.length).toBeGreaterThan(0);
        expect(item.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
        expect(item.form).toMatch(/^10-[KQ]$/);
        expect(item.document).toMatch(/\.htm$/);
        for (const term of item.terms) expect(item.quote.some((q) => q.includes(term.slice(2)))).toBe(true);
        expect(item.stated).toBe(Math.round(item.terms.reduce((total, t) => total + (t.startsWith("+") ? 1 : -1) * amount(t), 0)));
        if (item.window === "year") {
          const netIncome = statements.find((st) => st.date === item.end)!.netIncome!.value;
          expect(Math.abs(oneOffAfterTax(item))).toBeGreaterThanOrEqual(ONE_OFF_THRESHOLD * Math.abs(netIncome));
        }
      }
    }
    expect(count).toBe(49);
    // EIX's TKM recovery: four amounts, stated after tax, in the 2025 10-K.
    const tkm = utilityFiguresFor("EIX")!.oneOffs!.find((i) => i.window === "year" && i.label.includes("TKM"))!;
    expect(tkm).toMatchObject({ basis: "after tax", stated: 964e6, accession: "0000827052-26-000012", terms: ["+ $966 million", "+ $40 million", "− $36 million", "− $6 million"] });
    // Utilities whose filings state none at the threshold.
    for (const ticker of ["AEE", "ATO", "DTE", "EVRG", "LNT", "NI", "PNW"]) expect(utilityFiguresFor(ticker)!.oneOffs).toEqual([]);
  });
});
