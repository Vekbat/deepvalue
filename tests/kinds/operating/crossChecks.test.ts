// The two cross-checks offered to operating companies on a different lens (src/workspace/kinds/operating.ts): the
// captives' sum of the parts and the utilities' three-stage dividend discount. The parts add to the bridge, the bridge
// to the value; the finance arm is at its justified price to book, held within its bounds; the industrial multiple is
// the peers', the industry's or, where one company dominates the industry, the like-for-like peer's, indicative. The
// dividend discount is Gordon's formula at one growth rate and the long-run payout; stage one is the rate base's
// growth, capped, or the dividend's own with a warning; a small payout is not meaningful. Each grid's centre is the
// value in use; neither view touches the model's inputs, so no headline moves.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { adjustedFinancials } from "@/workspace/adjustments";
import {
  ARM_BOOK_MAX,
  ARM_BOOK_MIN,
  captiveContextFrom,
  captiveFiguresFor,
  captiveMultiple,
  captiveParts,
  dividendDefaults,
  DRIVER_BAND,
  FADE_YEARS,
  justifiedBook,
  LONG_RUN_GROWTH,
  ltmOneOffTerms,
  oneOffAfterTax,
  oneOffSource,
  plantGrowth,
  plantNoteWords,
  STAGE_ONE_CAP,
  STAGE_ONE_YEARS,
  STALE_YEAR_DAYS,
  STATUTORY_TAX_RATE,
  threeStageDividends,
  ROE_BAND,
  ROE_YEARS,
  utilityContextFrom,
  utilityDividendDiscount,
  utilityEarnings,
  utilityFiguresFor,
  type CaptiveFigures,
  type LensFiledFigure,
  type UtilityFigures,
} from "@/workspace/kinds/operating";
import { evaluate } from "@/workspace/model";
import { dec8, median } from "../../helpers/specialist";
import { carriedIssuer } from "@/data/universe/carried";
import { publishedPeers } from "../../helpers/publishedPeers";
import peerFile from "@/data/reference/peer-multiples.json";
import { marketFor } from "../../fixtures/dec2026";

vi.mock("server-only", () => ({}));
const formulaText = (source: { kind: string; formula?: string }): string => source.formula ?? "";
const { assembleWorkspace } = await import("@/workspace/load");

const snapshotOf = (ticker: string) =>
  JSON.parse(readFileSync(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials; quote: MarketQuote | null };

async function workspace(ticker: string, asPeer = false) {
  const carried = asPeer ? await carriedIssuer(ticker) : null;
  const snapshot = carried?.snapshot ?? snapshotOf(ticker);
  const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true }, { carriedRate: carried?.riskFree });
  const financials = adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments);
  const results = evaluate(financials, snapshot.quote, data.defaults);
  const price = snapshot.quote?.price ?? null;
  const wacc = results.dcf.base.wacc;
  return {
    snapshot,
    carriedRate: carried?.riskFree,
    data,
    results,
    price,
    captive: () => captiveContextFrom(snapshot.financials, financials, price, data.defaults.dcf, wacc, data.defaults.ebitdaAdjustments),
    utility: () => utilityContextFrom(snapshot.financials, price, data.defaults.dcf, wacc),
  };
}

// September 2026 EV bridge in millions. Ford Credit is removed from Ford's
// equity and earnings. The justified multiple hits the 1.6x ceiling in these cases.
function autoMultiples(prices: { TSLA: number; APTV: number; BWA: number; F: number }) {
  const round = (v: number) => Number(v.toFixed(2));
  return {
    TSLA: round((prices.TSLA * 3952.757946 - 35346.666666666664) / 9526),
    APTV: round((prices.APTV * 202.430074 + 3417) / 3067),
    BWA: round((prices.BWA * 200.81406 + 1839) / 1994),
    F: round((prices.F * 3993.217466 - 862 - 14538 * 1.6) / 4293),
  };
}

function decemberGm() {
  const gm = structuredClone(captiveFiguresFor("GM")!);
  const values: Record<string, number> = { ...autoMultiples(dec8.prices), PCAR: dec8.evEbitda.PCAR };
  gm.multiple.priceDate = dec8.asOf;
  for (const peer of [...gm.multiple.eligible, ...gm.multiple.excluded, ...gm.multiple.exCaptive]) {
    peer.evEbitda = values[peer.ticker];
  }
  return captiveMultiple(gm);
}

describe("the captives' sum of the parts", () => {
  it.each(["DE", "GM", "CAT"])("%s: industrial EBITDA is the consolidated less the arm's own, and the parts tie to the value", async (ticker) => {
    const { snapshot, data, results, captive } = await workspace(ticker);
    const figures = captiveFiguresFor(ticker)!;
    const before = JSON.stringify(data.defaults);
    const view = captiveParts(captive(), figures)!;
    expect(JSON.stringify(data.defaults)).toBe(before);

    const e = view.ebitda;
    expect(e.industrial.value).toBeCloseTo(e.consolidated.value - e.arm.reduce((s, t) => s + t.figure.value, 0), 3);
    // Deere's operating income here is pre-tax income plus interest expense, Financial Services' included: its interest comes off too.
    expect(e.arm.some((t) => /interest/i.test(t.label))).toBe(ticker === "DE");

    const b = view.result.bridge;
    const sum = view.result.parts.filter((p) => p.included && p.value !== null).reduce((s, p) => s + p.value!, 0);
    expect(b.sumOfParts).toBeCloseTo(sum, 3);
    expect(b.equityValue).toBeCloseTo(b.sumOfParts - b.corporateDebt - b.preferred - b.noncontrollingInterests + b.corporateCash, 3);
    expect(b.perShare!).toBeCloseTo(b.equityValue / b.shares!, 6);
    expect(view.result.parts.find((p) => p.id === "industrial")!.value).toBeCloseTo(e.industrial.value * view.settings.industrialMultiple, 3);
    expect(view.result.parts.find((p) => p.id === "arm")!.value).toBeCloseTo(figures.equity.value * view.armBook.value, 3);
    expect(b.corporateDebt).toBe(figures.industrialDebt.value);
    // The industrial cash: the parent's own where it states it (Deere), else the consolidated less the arm's.
    const sheet = snapshot.financials.ltm.balanceSheet!;
    const cash = figures.industrialCash ? figures.industrialCash.value : (sheet.cashAndCashEquivalents?.value ?? 0) + (sheet.shortTermInvestments?.value ?? 0) - figures.armCash!.value;
    expect(b.corporateCash).toBeCloseTo(cash, 3);

    // The arm at its justified price to book: the median of its last five fiscal years' ROE, the parent's ke in the DCF,
    // the DCF's terminal growth.
    const a = view.armBook;
    expect(a.costOfEquity).toBe(results.dcf.base.wacc.costOfEquity);
    expect(a.growth).toBe(data.defaults.dcf.terminalGrowthRate);
    expect(a.years).toHaveLength(ROE_YEARS);
    a.years.forEach((y, i) => {
      const year = figures.years[i]!;
      expect(y.roe).toBeCloseTo(year.netIncome.value / ((year.equityStart.value + year.equityEnd.value) / 2), 12);
      expect(y.source.kind).toBe("derived");
    });
    const sorted = a.years.map((y) => y.roe).sort((x, y) => x - y);
    expect(a.roe).toBe(sorted[2]);
    expect(a.basis).toMatch(/median of its last 5 fiscal years' returns/);
    expect(a.justified!).toBeCloseTo((a.roe - a.growth) / (a.costOfEquity - a.growth), 12);
    expect(view.defaults.armBookMultiple).toBe(Math.round(Math.min(Math.max(a.justified!, ARM_BOOK_MIN), ARM_BOOK_MAX) * 100) / 100);

    // Every figure that enters carries a filing or a formula.
    for (const part of view.input.parts) expect(part.metric.figure?.source.kind).toMatch(/reported|derived|model|estimated/);
    expect(view.input.bridge.corporateDebt!.source.kind).toBe("derived");

    // The grid's centre is the value in use; value rises with either multiple.
    const g = view.grid.perShare;
    expect(g[2]![2]).toBeCloseTo(b.perShare!, 6);
    for (let r = 1; r < g.length; r += 1) expect(g[r]![2]!).toBeGreaterThan(g[r - 1]![2]!);
    for (let c = 1; c < g[2]!.length; c += 1) expect(g[2]![c]!).toBeGreaterThan(g[2]![c - 1]!);
  });

  it("holds Cat Financial at the ceiling where its justified multiple is above it", async () => {
    const { captive } = await workspace("CAT");
    const view = captiveParts(captive(), captiveFiguresFor("CAT")!)!;
    expect(view.armBook.justified!).toBeGreaterThan(ARM_BOOK_MAX);
    expect(view.armBook.value).toBe(ARM_BOOK_MAX);
    expect(view.armBook.basis).toMatch(/held at the 1\.6x ceiling/);
    expect(view.armBook.held).toBe("ceiling");
  });

  it("GM: says GM Financial is held at the ceiling, and names Tesla as the one company that drives the dominance test", async () => {
    const { captive } = await workspace("GM");
    const view = captiveParts(captive(), captiveFiguresFor("GM")!)!;
    expect(view.armBook.justified!).toBeGreaterThan(ARM_BOOK_MAX);
    expect(view.armBook.held).toBe("ceiling");
    const old = decemberGm();
    expect(old.dominant).toEqual([{ ticker: "TSLA", evEbitda: 147.62 }]);
    expect(old.basis).toMatch(/so one company dominates it: TSLA, at 147\.62x the only starting peer above 2 times their median, drives the test alone/);
  });

  it("reconciles Ford Credit's stated justification and ceiling with Ford's own DCF", async () => {
    // FY2021–25 Ford Credit NetIncomeLoss / average StockholdersEquity, USD m.
    // The saved worked example lists each 10-K and 10-Q accession (GM, lens-figures.json).
    const roe = [[4521,15567,12376], [1989,12376,11877], [1324,11877,13389], [1256,13389,13757], [2175,13757,14804]]
      .map(([income, start, end]) => 2 * income / (start + end)).sort((a, b) => a - b)[2];
    const tax = 0.1851237384211254;
    // The old Dec 8 example (c8c27f48) included APTV and unfinished beta bars.
    // Its rounded Blume beta and target debt weight reproduce the old 1.88x only.
    const oldKe = 0.0501 + 0.0423 * 0.861 * (1 + (1 - tax) * 0.176 / 0.824);
    expect((100 * oldKe).toFixed(2)).toBe("9.29");
    const old = justifiedBook(roe, oldKe, 0.025);
    expect(old.justified!.toFixed(2)).toBe("1.88");
    expect(old.value).toBe(1.6);

    const { results, data, snapshot, carriedRate } = await workspace("F", true);
    const market = marketFor("F", tax);
    const { beta, premium } = market;
    const riskFree = carriedRate?.value ?? market.riskFree;
    const growth = Math.max(0, Math.min(0.025, riskFree));
    const ke = Math.max(riskFree + beta * premium, riskFree + 0.007 + 0.02);
    expect(results.dcf.base.wacc.costOfEquity).toBeCloseTo(ke, 12);
    expect(data.defaults.dcf.terminalGrowthRate).toBe(growth);
    const multiple = captiveFiguresFor("GM")!.multiple;
    expect(multiple.priceDate).toBe(peerFile.priceDate);
    expect(publishedPeers(peerFile).F.priceAsOf).toBe(snapshot.quote!.asOf);
    const ford = multiple.eligible.find(peer => peer.ticker === "F")!;
    const justified = (roe - growth) / (ke - growth);
    const book = Math.min(1.6, Math.max(0.8, justified));
    const bound = justified > 1.6 ? "held at the 1.6x ceiling" : justified < 0.8 ? "held at the 0.8x floor" : "within 0.8–1.6x";
    expect(ford.exArm).toContain(`Ford Credit at ${book.toFixed(2)}x its equity of 14,538 million`);
    expect(ford.exArm).toContain(`(ke ${(100 * ke).toFixed(2)}% − g) = ${justified.toFixed(2)}x, ${bound};`);
  });

  it("GM: the industry figure fails the dominance test, so Ford without Ford Credit leads, indicative, with the range beside it", async () => {
    const { captive } = await workspace("GM");
    const view = captiveParts(captive(), captiveFiguresFor("GM")!)!;
    const mult = view.multiple;
    expect(mult.kind).toBe("indicative");
    expect(mult.dominated).toBe(true);
    // BorgWarner's claims at the Dec 8 close, its minority interest valued as an in-index peer's is (1,839m, not the 195m of book
    // the unpriced capture kept), put its EV / EBITDA at 5.89x, not 5.69x.
    const old = decemberGm();
    expect(old.exCaptiveMedian).toBe(5.89);
    const { TSLA, APTV, BWA, F } = publishedPeers(peerFile);
    const now = autoMultiples({ TSLA: TSLA.price, APTV: APTV.price, BWA: BWA.price, F: F.price });
    expect(mult.exCaptiveMedian).toBe(median([now.TSLA, now.APTV, now.BWA]));
    expect(mult.value).toBe(now.F);
    expect(mult.dominant).toEqual([{ ticker: "TSLA", evEbitda: now.TSLA }]);
    expect(mult.basis).toContain(`so one company dominates it: TSLA, at ${now.TSLA.toFixed(2)}x the only starting peer above 2 times their median, drives the test alone`);
    expect(mult.basis).toContain(`TSLA (${now.TSLA.toFixed(2)}x), which is priced on growth beyond making cars`);
    expect(mult.basis).toContain(`APTV (${now.APTV.toFixed(2)}x), which is not an automaker`);
    expect(mult.value).toBe(captiveFiguresFor("GM")!.multiple.eligible[0]!.evEbitda);
    expect(mult.basis).toMatch(/one peer, indicative/);
    expect(mult.basis).toMatch(/Auto & Truck figure, 47\.76x .* is not used: it is more than 2 times the median/);
    expect(old.basis).toMatch(/TSLA \(147\.62x\), which is priced on growth beyond making cars/);
    // Aptiv's claims no longer capitalise the earlier minority profit of an interest its latest balance sheet no longer carries (3.59x to 3.51x).
    expect(old.basis).toMatch(/APTV \(3\.51x\), which is not an automaker/);
    expect(mult.range.map((r) => r.label)).toEqual(expect.arrayContaining(["F without its finance arm", "Damodaran Auto Parts", "Starting peers less finance arms, median"]));
    expect(mult.range.map((r) => r.label)).not.toContain("Damodaran Auto & Truck");
    // The 8.1bn of restructuring and impairment the models add back, named, and the view on filed EBITDA as a sensitivity.
    expect(view.ebitda.addBacks.map((a) => [a.label, a.value / 1e6])).toEqual([
      ["Restructuring charges", 6_564],
      ["Impairment charges", 1_512],
    ]);
    expect(view.ebitda.filed!.value + 8_076e6).toBeCloseTo(view.ebitda.consolidated.value, 0);
    const filed = view.onFiledEbitda!;
    expect(filed.industrialEbitda).toBeCloseTo(view.ebitda.industrial.value - 8_076e6, 0);
    expect(filed.perShare!).toBeCloseTo(view.result.bridge.perShare! - (8_076e6 * view.settings.industrialMultiple) / view.result.bridge.shares!, 6);
  });

  it("DE and CAT: fewer than three peers without a finance arm, so Damodaran's Machinery figure leads, the peers beside it", async () => {
    for (const ticker of ["DE", "CAT"]) {
      const mult = captiveMultiple(captiveFiguresFor(ticker)!);
      expect(mult.kind).toBe("industry");
      expect(mult.value).toBe(16.22);
      expect(mult.dominated).toBe(false);
      expect(mult.basis).toMatch(/Machinery figure, 16\.22x \(105 firms, January 2026\), the industry the company's SIC code \(35\d\d\) maps to/);
    }
    expect(captiveMultiple(captiveFiguresFor("DE")!).range.map((r) => r.label)).toEqual(expect.arrayContaining(["CMI", "WAB", "Damodaran Machinery", "Damodaran Farming/Agriculture"]));
  });

  it("chooses the multiple by rule: three peers, else the industry, else the like-for-like peer when one company dominates", () => {
    const de = captiveFiguresFor("DE")!;
    const peer = (ticker: string, evEbitda: number) => ({ ticker, name: ticker, period: "LTM", evEbitda });
    const at = (eligible: ReturnType<typeof peer>[], exCaptive: { ticker: string; evEbitda: number }[], industry = 16): CaptiveFigures => ({
      ...de,
      multiple: { ...de.multiple, eligible, exCaptive, excluded: [], alsoShown: [], industry: { ...de.multiple.industry, evEbitda: industry } },
    });
    const three = [peer("A", 10), peer("B", 12), peer("C", 20)];
    expect(captiveMultiple(at(three, three)).kind).toBe("peers");
    expect(captiveMultiple(at(three, three)).value).toBe(12);
    expect(captiveMultiple(at(three.slice(0, 2), three)).value).toBe(16);
    // 16 against twice a median of 7: dominated; one peer leads, indicative.
    const low = [peer("A", 6), peer("B", 7), peer("C", 8)];
    expect(captiveMultiple(at([peer("A", 6)], low)).kind).toBe("indicative");
    expect(captiveMultiple(at([peer("A", 6)], low)).value).toBe(6);
    expect(captiveMultiple(at([], low)).value).toBeNull();
  });

  it("holds the justified price to book within 0.8–1.6x, and at book where ke is not above g", () => {
    expect(justifiedBook(0.12, 0.09, 0.025).value).toBeCloseTo((0.12 - 0.025) / (0.09 - 0.025), 2);
    expect(justifiedBook(0.3, 0.09, 0.025).value).toBe(ARM_BOOK_MAX);
    expect(justifiedBook(0.03, 0.09, 0.025).value).toBe(ARM_BOOK_MIN);
    expect(justifiedBook(0.12, 0.02, 0.025)).toEqual({ value: 1, justified: null });
  });

  it("moves with the settings the analyst sets, and back", async () => {
    const { captive } = await workspace("CAT");
    const figures = captiveFiguresFor("CAT")!;
    const base = captiveParts(captive(), figures)!;
    const higher = captiveParts(captive(), figures, { ...base.settings, industrialMultiple: base.settings.industrialMultiple + 1 })!;
    expect(higher.result.bridge.perShare! - base.result.bridge.perShare!).toBeCloseTo(base.ebitda.industrial.value / base.result.bridge.shares!, 6);
    expect(captiveParts(captive(), figures, base.defaults)!.result.bridge.perShare).toBe(base.result.bridge.perShare);
  });
});

describe("the utilities' three-stage dividend discount", () => {
  it("is Gordon's formula when growth and the payout are at their long-run levels throughout", () => {
    const eps = 5;
    const payout = 1 - 0.035 / 0.1;
    const r = threeStageDividends({ dividend: eps * payout, eps, growth: 0.035, terminalGrowth: 0.035, costOfEquity: 0.085, terminalPayout: payout });
    expect(r.perShare!).toBeCloseTo((eps * 1.035 * payout) / (0.085 - 0.035), 9);
    expect(threeStageDividends({ dividend: 3, eps, growth: 0.06, terminalGrowth: 0.085, costOfEquity: 0.085, terminalPayout: 0.6 }).reason).toMatch(/above the long-run growth/);
    expect(threeStageDividends({ dividend: 0, eps, growth: 0.06, terminalGrowth: 0.035, costOfEquity: 0.085, terminalPayout: 0.6 }).reason).toMatch(/No dividend/);
    expect(threeStageDividends({ dividend: 3, eps, growth: 0.06, terminalGrowth: 0.035, costOfEquity: 0.085, terminalPayout: -0.1 }).reason).toMatch(/payout is not positive/);
  });

  it("holds stage one for five years, then fades growth and the payout in a straight line over five", () => {
    const r = threeStageDividends({ dividend: 3, eps: 5, growth: 0.07, terminalGrowth: 0.035, costOfEquity: 0.085, terminalPayout: 0.65 });
    expect(r.years).toHaveLength(STAGE_ONE_YEARS + FADE_YEARS);
    for (const y of r.years.slice(0, STAGE_ONE_YEARS)) {
      expect(y.growth).toBeCloseTo(0.07, 12);
      expect(y.payout).toBeCloseTo(0.6, 12);
    }
    expect(r.years[STAGE_ONE_YEARS]!.growth).toBeCloseTo(0.07 - 0.035 / FADE_YEARS, 12);
    expect(r.years.at(-1)!.growth).toBeCloseTo(0.035, 12);
    expect(r.years.at(-1)!.payout).toBeCloseTo(0.65, 12);
    expect(r.terminalDividend!).toBeCloseTo(r.years.at(-1)!.eps * 1.035 * 0.65, 9);
  });

  it.each(["DUK", "SO", "NEE", "ED", "ES", "D", "AEP"])("%s: starts from the filed dividend, the rate base's growth and the DCF's cost of equity", async (ticker) => {
    const { data, results, utility, price } = await workspace(ticker);
    const figures = utilityFiguresFor(ticker)!;
    const before = JSON.stringify(data.defaults);
    const view = utilityDividendDiscount(utility(), figures)!;
    expect(JSON.stringify(data.defaults)).toBe(before);
    expect(view.settings.costOfEquity).toBe(results.dcf.base.wacc.costOfEquity);
    expect(view.settings.terminalGrowth).toBe(Math.min(LONG_RUN_GROWTH, data.defaults.dcf.riskFreeRate));
    expect(view.result.ok).toBe(true);
    expect(view.defaults.dividendSource.kind).toMatch(/reported|derived/);
    expect(view.defaults.growth).toBeGreaterThanOrEqual(0);
    expect(view.defaults.growth).toBeLessThanOrEqual(STAGE_ONE_CAP);
    // The long-run payout: 1 − g ÷ ROE, ROE the median of the last five fiscal years' net income over average common
    // equity, held within the band.
    const e = view.earnings!;
    expect(view.terminalPayout!).toBeCloseTo(1 - view.settings.terminalGrowth / e.roe, 12);
    expect(e.roeSource.kind).toBe("derived");
    expect(e.roeYears).toHaveLength(ROE_YEARS);
    expect(e.roeYears.map((y) => y.end)).toEqual(snapshotOf(ticker).financials.annual.incomeStatements.map((s) => s.date));
    expect(e.roeMedian).toBe(e.roeYears.map((y) => y.roe).sort((x, y) => x - y)[2]);
    expect(e.roe).toBe(Math.min(Math.max(e.roeMedian, ROE_BAND.low), ROE_BAND.high));
    const g = view.grid.perShare;
    expect(g[2]![2]).toBeCloseTo(view.result.perShare!, 4);
    for (let r = 1; r < g.length; r += 1) expect(g[r]![2]!).toBeLessThan(g[r - 1]![2]!);
    for (let c = 1; c < g[2]!.length; c += 1) expect(g[2]![c]!).toBeGreaterThan(g[2]![c - 1]!);
    // The return the price implies gives the price back.
    const atImplied = utilityDividendDiscount(utility(), figures, { ...view.settings, costOfEquity: view.impliedReturn! })!;
    expect(atImplied.result.perShare!).toBeCloseTo(price!, 4);
  });

  it("measures stage one by the tag each company files, and warns where none measures it", async () => {
    const tags: Record<string, string | null> = {
      ED: "PublicUtilitiesPropertyPlantAndEquipmentNet",
      DUK: "PublicUtilitiesPropertyPlantAndEquipmentNet",
      SO: "PublicUtilitiesPropertyPlantAndEquipmentPlantInService",
      DTE: "PropertyPlantAndEquipmentNet",
      AEP: null,
      FE: null,
      SRE: null,
    };
    for (const [ticker, tag] of Object.entries(tags)) {
      const { utility } = await workspace(ticker);
      const d = dividendDefaults(utility(), utilityFiguresFor(ticker)!)!;
      expect(d.plant?.tag ?? null).toBe(tag);
      expect(d.growthWarning === null).toBe(tag !== null);
    }
    // ED like the rest: its net utility plant over five years, 2020 to 2025.
    const { utility } = await workspace("ED");
    const ed = dividendDefaults(utility(), utilityFiguresFor("ED")!)!;
    expect(ed.plant!.from.end).toBe("2020-12-31");
    expect(ed.growth).toBeCloseTo((ed.plant!.to.value / ed.plant!.from.value) ** (1 / 5) - 1, 12);
  });

  it("measures plant growth after a fall, passes over a stale or short tag, and caps it", () => {
    const value = (tag: string, end: string, v: number): LensFiledFigure => ({ value: v * 1e9, label: tag, tag, cik: "0000000001", form: "10-K", filed: "2026-02-20", accession: "0000000001-26-000001", end });
    const series = (tag: string, values: [string, number][]) => ({ tag, values: values.map(([end, v]) => value(tag, end, v)) });
    const base: UtilityFigures = { ticker: "X", years: [], ltm: null, quarter: null, commonDividends: null, plant: [], openingEquity: null };
    const fall = plantGrowth({ ...base, plant: [series("A", [["2020-12-31", 80], ["2021-12-31", 64], ["2022-12-31", 66], ["2023-12-31", 68], ["2024-12-31", 70], ["2025-12-31", 72]])] })!;
    expect(fall.from.end).toBe("2021-12-31");
    expect(fall.years).toBe(4);
    expect(fall.breakNote).toMatch(/fell from 80,000 million/);
    const next = plantGrowth({
      ...base,
      plant: [series("A", [["2023-12-31", 10], ["2024-12-31", 11], ["2025-12-31", 12]]), series("B", [["2019-12-31", 5], ["2020-12-31", 6], ["2021-12-31", 7], ["2022-12-31", 8], ["2023-12-31", 9]]), series("C", [["2020-12-31", 10], ["2025-12-31", 20]])],
    })!;
    expect(next.tag).toBe("C");
    expect(next.passedOver).toEqual(["A (2 years filed)", "B (last filed for 2023-12-31)"]);
    expect(next.measured).toBeCloseTo(2 ** (1 / 5) - 1, 12);
    expect(next.growth).toBe(STAGE_ONE_CAP);
  });

  it("names what the capped plant measure includes: PPL's Rhode Island Energy, bought; NEE's NEER, outside rate regulation", async () => {
    const ppl = await workspace("PPL");
    const pplBasis = dividendDefaults(ppl.utility(), utilityFiguresFor("PPL")!)!.growthBasis;
    expect(pplBasis).toMatch(/held at the 7% cap/);
    expect(pplBasis).toMatch(/includes plant bought, not built: Rhode Island Energy \(Narragansett Electric\), which PPL bought on 2022-05-25 \(“On May 25, 2022, .*”, 10-K 0000922224-23-000010\); so part of the growth measured was bought rather than built\./);
    const nee = await workspace("NEE");
    const neeBasis = dividendDefaults(nee.utility(), utilityFiguresFor("NEE")!)!.growthBasis;
    expect(neeBasis).toMatch(/plant outside rate regulation: NEER, the competitive energy arm, which held \$74,287 million of the \$156,197 million of plant/);
    expect(neeBasis).toMatch(/so part of the growth measured is not rate base\./);
    expect(plantNoteWords([])).toBe("");
    for (const ticker of ["ATO", "LNT", "NI", "XEL"]) expect(utilityFiguresFor(ticker)!.plantNotes).toEqual([]);
  });

  it("names the driver beside a value far from the price: AWK's implied return against its cost of equity, with the cap binding", async () => {
    const { utility, price } = await workspace("AWK");
    const figures = utilityFiguresFor("AWK")!;
    // December 8 AWK quote, starting dividend and DCF assumptions from 682cdeea3.
    const fixed = { dividend: 3.31, growth: 0.07, terminalGrowth: 0.035, costOfEquity: 0.0501 + 0.0423 * 0.739436199881075 };
    const historical = utilityDividendDiscount({ ...utility(), price: 157.53, riskFreeRate: 0.0501 }, figures, fixed)!;
    expect(historical.driver).toMatch(/^Why the value is 35% below the price: the price gives the same three stages a 6\.5\d% return, against the 8\.14% cost of equity in use; /);
    expect(historical.driver).toMatch(/stage one is held at the 7% cap on the rate base's measured 8\.2% a year, a measure that counts plant bought \(note 2\)\.$/);

    const view = utilityDividendDiscount(utility(), figures)!;
    const { riskFree, beta, premium } = marketFor("AWK", 0.2186818740722818);
    const ke = Math.max(riskFree + beta * premium, riskFree + 0.0089 + 0.02);
    expect(view.settings.costOfEquity).toBeCloseTo(ke, 12);
    const g = Math.min(0.035, riskFree);
    const dividends = view.result.years.map(y => y.dividend);
    expect(dividends).toHaveLength(10);
    const pv = (k: number) => dividends.reduce((sum, d, i) => sum + d / (1 + k) ** (i + 1), 0)
      + dividends[9] * (1 + g) / (k - g) / (1 + k) ** 10;
    const ratio = pv(ke) / price!;
    expect(view.toPrice).toBeCloseTo(ratio - 1, 10);
    expect(pv(view.impliedReturn!)).toBeCloseTo(price!, 4);
    if (ratio < DRIVER_BAND.low || ratio > DRIVER_BAND.high) {
      const direction = ratio < 1 ? "below" : "above";
      expect(view.driver).toContain(`Why the value is ${(100 * Math.abs(ratio - 1)).toFixed(0)}% ${direction} the price: the price gives the same three stages a ${(100 * view.impliedReturn!).toFixed(2)}% return, against the ${(100 * ke).toFixed(2)}% cost of equity in use; `);
      if (ratio < 1) expect(view.driver).toContain("stage one is held at the 7% cap on the rate base's measured 8.2% a year");
    } else {
      expect(view.driver).toBeNull();
    }
    // Above the price, the one-offs EIX's EPS is read without lower the value, so they are not named as its driver.
    const eix = await workspace("EIX");
    const high = utilityDividendDiscount(eix.utility(), utilityFiguresFor("EIX")!)!;
    expect(1 + high.toPrice!).toBeGreaterThan(DRIVER_BAND.high);
    expect(high.driver).toMatch(/above the price: .*; no default held at a bound, and not the one-offs, pushes the value up: the gap is the return the price asks/);
    // Inside the band, nothing is said.
    const aee = await workspace("AEE");
    const near = utilityDividendDiscount(aee.utility(), utilityFiguresFor("AEE")!)!;
    expect(1 + near.toPrice!).toBeGreaterThan(DRIVER_BAND.low);
    expect(near.driver).toBeNull();
  });

  it("PCG: a dividend under a fifth of earnings is not meaningful, with the reason and no value", async () => {
    const { utility } = await workspace("PCG");
    const view = utilityDividendDiscount(utility(), utilityFiguresFor("PCG")!)!;
    expect(view.notMeaningful).toBe(true);
    expect(view.payout!).toBeLessThan(0.2);
    expect(view.result.perShare).toBeNull();
    expect(view.toPrice).toBeNull();
    expect(view.reason).toMatch(/^Not meaningful: .* under the 20% a steady-state payout needs/);
    expect(view.grid.perShare.flat().every((v) => v === null)).toBe(true);
  });

  it("prints which set the cost of equity, and adds the value at CAPM alone where the floor set it", async () => {
    for (const ticker of ["CMS", "DUK"]) {
      const { utility, results } = await workspace(ticker);
      const context = utility();
      const view = utilityDividendDiscount(context, utilityFiguresFor(ticker)!)!;
      const floored = Boolean(results.dcf.base.wacc.costOfEquityFloored);
      expect(context.costOfEquityFloored).toBe(floored);
      expect(view.defaults.costOfEquityBasis).toMatch(floored ? /set by its floor at the pre-tax cost of debt plus 2%.*CAPM alone gives/ : /set by CAPM; its floor .* does not bind/);
      if (floored) {
        expect(context.capmCostOfEquity).toBeLessThan(context.costOfEquity);
        expect(view.atCapm!.perShare!).toBeGreaterThan(view.result.perShare!);
      } else {
        expect(view.atCapm).toBeNull();
      }
    }
  });

  it("rests the long-run payout on five years' ROE, not one: as filed, EIX's 2025 does not set it, and the warning names the years outside the band", async () => {
    const { utility } = await workspace("EIX");
    const saved = utilityFiguresFor("EIX")!;
    // The years as filed (no one-offs taken out): fiscal 2025's ROE is 26.9% on a wildfire recovery; the median is 7.7%.
    const figures: UtilityFigures = { ...saved, oneOffs: [] };
    const view = utilityDividendDiscount(utility(), figures)!;
    const e = view.earnings!;
    expect(e.roeYears.at(-1)!.roe).toBeGreaterThan(0.25);
    expect(e.roeMedian).toBeCloseTo(0.0769, 3);
    expect(e.roeHeld).toBeNull();
    expect(view.terminalPayout!).toBeCloseTo(1 - view.settings.terminalGrowth / e.roeMedian, 12);
    expect(view.roeWarning).toMatch(/^3 years' return on equity are far from the returns regulators allow a utility/);
    expect(view.roeWarning).toMatch(/fiscal 2025 26\.9%/);
    expect(view.roeWarning).toMatch(/rests on the median of the 5 years, 7\.7%/);
    // The first year opens on the equity the 10-K states a year before the earliest saved balance sheet.
    const first = e.roeYears[0]!;
    const sheets = snapshotOf("EIX").financials.annual.balanceSheets;
    expect(first.averageEquity).toBe((figures.openingEquity!.equity.value + sheets[0]!.totalStockholdersEquity!.value) / 2);
    expect(formulaText(first.source)).toMatch(/StockholdersEquity, 10-K 0000827052-22-000006/);
    // A utility whose five years all sit inside the band carries no warning.
    const { utility: lnt } = await workspace("LNT");
    expect(utilityDividendDiscount(lnt(), utilityFiguresFor("LNT")!)!.roeWarning).toBeNull();
  });

  it("reads EIX's earnings without the wildfire one-offs its filings state after tax: the Woolsey recovery comes off the EPS, each year's charges go back on", async () => {
    const { utility } = await workspace("EIX");
    const figures = utilityFiguresFor("EIX")!;
    const company = snapshotOf("EIX").financials;
    const view = utilityDividendDiscount(utility(), figures)!;
    const e = view.earnings!;
    // The twelve months to 2026-09-30: fiscal 2025's TKM and Woolsey recoveries, less the TKM one already in the nine
    // months to 2025-09-30, leaves Woolsey's 1,154 + 25 − 7 = 1,172 million, all stated after tax.
    expect(e.oneOffTerms.map((t) => `${t.op} ${t.item.end} ${t.item.stated / 1e6}`)).toEqual(["+ 2025-12-31 964", "+ 2025-12-31 1172", "− 2025-09-30 964"]);
    expect(e.oneOffTerms.every((t) => t.item.basis === "after tax")).toBe(true);
    expect(e.oneOffNet).toBe(1172e6);
    const netIncome = company.ltm.incomeStatement!.netIncome!.value;
    expect(e.epsFiled).toBe(company.ltm.incomeStatement!.epsDiluted!.value);
    expect(e.eps).toBeCloseTo((netIncome - 1172e6) / (netIncome / e.epsFiled), 10);
    expect(e.eps).toBeCloseTo(6.37, 2);
    expect(view.payout!).toBeCloseTo(view.settings.dividend / e.eps, 12);
    expect(formulaText(e.epsSource)).toMatch(/less the one-offs in it after tax, 1,172 million net/);
    // Each year's ROE is on net income without the year's one-offs: 2021–2024's charges back on (2023 and 2024 with the
    // Other Wildfire Events' 25 and 117 million), 2025's recoveries off.
    expect(e.roeYears.map((y) => y.oneOff / 1e6)).toEqual([-919, -899, -482, -472, 2136]);
    const last = e.roeYears.at(-1)!;
    expect(last.netIncome).toBe(company.annual.incomeStatements.at(-1)!.netIncome!.value - 2136e6);
    expect(e.roeYears.every((y) => y.roe >= ROE_BAND.low && y.roe <= ROE_BAND.high)).toBe(true);
    expect(e.roeMedian).toBeCloseTo(0.1121, 3);
    expect(view.roeWarning).toBeNull();
    expect(formulaText(last.source)).toMatch(/less the year's one-offs after tax, 2,136 million net \(TKM settlement recovery, net \(fiscal year to 2025-12-31\), 964 million \+ Woolsey settlement recovery, net \(fiscal year to 2025-12-31\), 1,172 million\), = 2,323 million/);
    // The Woolsey item: the filing's words, its accession, after tax as stated.
    const woolsey = figures.oneOffs!.find((i) => i.label.includes("Woolsey"))!;
    const source = oneOffSource(woolsey);
    expect(source.kind).toBe("reported");
    expect(source.kind === "reported" && source.accession).toBe("0000827052-26-000012");
    expect(source.kind === "reported" && source.note).toMatch(/"Net earnings recorded in 2025 related to the Woolsey Settlement Agreement, including ongoing legal expenses: \$1,603 million \(\$1,154 million after-tax\)/);
    expect(woolsey.terms).toEqual(["+ $1,154 million", "+ $25 million", "− $7 million"]);
  });

  it("takes a one-off stated only pre-tax at the federal statutory rate, and nets a year's one-off against the year to date that already held it", async () => {
    expect(STATUTORY_TAX_RATE).toBe(0.21);
    const xel = utilityFiguresFor("XEL")!;
    const marshall = xel.oneOffs!.find((i) => i.window === "year" && i.label === "Marshall wildfire settlement")!;
    expect(marshall.basis).toBe("pre-tax");
    expect(oneOffAfterTax(marshall)).toBeCloseTo(-287e6 * 0.79, 0);
    expect(formulaText(oneOffSource(marshall))).toMatch(/× \(1 − 21%, the US federal statutory rate, the filing stating no after-tax figure\) = -227 million after tax/);
    // The Marshall charge fell in the third quarter of 2025: in fiscal 2025 and in the year to date a year before the
    // twelve months' end, so the twelve months carry none of it; the 12 million more in the fourth quarter stay in.
    // Fiscal 2025's ROE carries both.
    const { utility } = await workspace("XEL");
    const e = utilityDividendDiscount(utility(), xel)!.earnings!;
    expect(e.oneOffNet).toBeCloseTo(-12e6 * 0.79, 0);
    expect(e.oneOffTerms.map((t) => `${t.op} ${t.item.window} ${t.item.stated / 1e6}`)).toEqual(["+ year -287", "+ year -12", "− year to date -287"]);
    expect(e.roeYears.at(-1)!.oneOff).toBeCloseTo(-299e6 * 0.79, 0);
    // Where the twelve months are the fiscal year, its own one-offs only.
    const item = { ...marshall, window: "year" as const, end: "2026-09-30" };
    expect(ltmOneOffTerms([item, { ...marshall, window: "year to date", end: "2025-09-30" }], "2026-09-30", "2026-09-30")).toEqual([{ op: "+", item }]);
    // A utility with no saved one-offs reads its EPS as filed.
    const { utility: aee } = await workspace("AEE");
    const plain = utilityDividendDiscount(aee(), utilityFiguresFor("AEE")!)!.earnings!;
    expect(plain.oneOffTerms).toEqual([]);
    expect(plain.eps).toBe(plain.epsFiled);
  });

  it("holds the five-year median within 6–15%: PPL's 5.5% at the floor, and a run of high returns at the ceiling", async () => {
    const { utility } = await workspace("PPL");
    const ppl = utilityDividendDiscount(utility(), utilityFiguresFor("PPL")!)!.earnings!;
    expect(ppl.roeMedian).toBeLessThan(ROE_BAND.low);
    expect(ppl.roe).toBe(ROE_BAND.low);
    expect(ppl.roeHeld).toBe("floor");
    expect(formulaText(ppl.roeSource)).toMatch(/below the 6–15% band regulators' allowed returns sit in, so held at its floor, 6%/);
    // Every year's net income four times as filed: all five above the band, so the median is held at the ceiling.
    const company = structuredClone(snapshotOf("DUK").financials);
    for (const statement of company.annual.incomeStatements) statement.netIncome = { ...statement.netIncome!, value: statement.netIncome!.value * 4 };
    const high = utilityEarnings(company, utilityFiguresFor("DUK")!.openingEquity)!;
    expect(high.roeYears.every((y) => y.roe > ROE_BAND.high)).toBe(true);
    expect(high.roe).toBe(ROE_BAND.high);
    expect(high.roeHeld).toBe("ceiling");
    // With no opening equity, the first year has no average and four years are used, said as such.
    const four = utilityEarnings(snapshotOf("DUK").financials, null)!;
    expect(four.roeYears).toHaveLength(4);
    expect(formulaText(four.roeSource)).toMatch(/last 4 fiscal years' returns on equity \(4 years: the saved statements and filings give no more\)/);
  });

  it("takes the twelve months where filed, the quarter × 4 where the 10-K's year is stale, and the fiscal year otherwise", async () => {
    const duk = utilityFiguresFor("DUK")!;
    const { utility } = await workspace("DUK");
    const context = utility();
    expect(dividendDefaults(context, duk)!.dividend).toBe(duk.ltm!.value);
    const noLtm: UtilityFigures = { ...duk, ltm: null };
    const year = duk.years.at(-1)!;
    const recent = { ...year, start: "2026-01-01", end: "2026-03-31", value: 1.065 };
    expect(dividendDefaults(context, { ...noLtm, quarter: recent })!.dividend).toBe(year.value);
    const stale = { ...noLtm, quarter: { ...recent, end: new Date(Date.parse(year.end) + (STALE_YEAR_DAYS + 30) * 86_400_000).toISOString().slice(0, 10) } };
    expect(dividendDefaults(context, stale)!.dividend).toBeCloseTo(1.065 * 4, 9);
  });

  it("falls back to the dividend's own growth, floored at nil, as a warning", async () => {
    const { utility } = await workspace("DUK");
    const duk = utilityFiguresFor("DUK")!;
    const falling: UtilityFigures = { ...duk, plant: [], years: [{ ...duk.years[0]!, value: 5 }, ...duk.years.slice(1)] };
    const d = dividendDefaults(utility(), falling)!;
    expect(d.growth).toBe(0);
    expect(d.growthSource.kind === "derived" && d.growthSource.formula).toMatch(/floored at nil/);
    expect(d.growthWarning).toMatch(/^Stage one is not the rate base's growth/);
  });
});
