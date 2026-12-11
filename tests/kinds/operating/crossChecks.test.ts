// The two cross-checks offered to operating companies on a different lens (src/workspace/kinds/operating.ts): the
// captives' sum of the parts and the utilities' dividend discount. The parts add to the bridge, the bridge to the
// value; the dividend discount is Gordon's formula at one growth rate; each grid's centre is the value in use and the
// grid moves the way its axes say; and neither touches the model's inputs, so no headline moves.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { adjustedFinancials } from "@/workspace/adjustments";
import {
  ARM_BOOK_MULTIPLE,
  captiveFiguresFor,
  captiveMultiple,
  captiveParts,
  discountDividends,
  dividendDefaults,
  STALE_YEAR_DAYS,
  utilityDividendDiscount,
  utilityFiguresFor,
  type UtilityFigures,
} from "@/workspace/kinds/operating";
import { evaluate } from "@/workspace/model";

vi.mock("server-only", () => ({}));
const { assembleWorkspace } = await import("@/workspace/load");

const snapshotOf = (ticker: string) =>
  JSON.parse(readFileSync(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials; quote: MarketQuote | null };

async function workspace(ticker: string) {
  const snapshot = snapshotOf(ticker);
  const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
  const financials = adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments);
  const results = evaluate(financials, snapshot.quote, data.defaults);
  return { snapshot, data, financials, results, price: snapshot.quote?.price ?? null };
}

describe("the captives' sum of the parts", () => {
  it.each(["DE", "GM", "CAT"])("%s: industrial EBITDA is the consolidated less the arm's own, and the parts tie to the value", async (ticker) => {
    const { snapshot, data, financials, price } = await workspace(ticker);
    const figures = captiveFiguresFor(ticker)!;
    const before = JSON.stringify(data.defaults);
    const view = captiveParts({ company: snapshot.financials, financials, price, dcf: data.defaults.dcf }, figures)!;
    expect(JSON.stringify(data.defaults)).toBe(before);

    const e = view.ebitda;
    expect(e.industrial.value).toBeCloseTo(e.consolidated.value - e.arm.reduce((s, t) => s + t.figure.value, 0), 3);
    // Deere's operating income here is pre-tax income plus interest expense, John Deere Capital's included: its interest comes off too.
    expect(e.arm.some((t) => /interest/.test(t.label))).toBe(ticker === "DE");

    const b = view.result.bridge;
    const sum = view.result.parts.filter((p) => p.included && p.value !== null).reduce((s, p) => s + p.value!, 0);
    expect(b.sumOfParts).toBeCloseTo(sum, 3);
    expect(b.equityValue).toBeCloseTo(b.sumOfParts - b.corporateDebt - b.preferred - b.noncontrollingInterests + b.corporateCash, 3);
    expect(b.perShare!).toBeCloseTo(b.equityValue / b.shares!, 6);
    expect(view.result.parts.find((p) => p.id === "industrial")!.value).toBeCloseTo(e.industrial.value * view.settings.industrialMultiple, 3);
    expect(view.result.parts.find((p) => p.id === "arm")!.value).toBeCloseTo(figures.equity.value * ARM_BOOK_MULTIPLE, 3);
    // The arm's cash is not the industrial business's.
    const sheet = snapshot.financials.ltm.balanceSheet!;
    expect(view.cash.value).toBeCloseTo((sheet.cashAndCashEquivalents?.value ?? 0) + (sheet.shortTermInvestments?.value ?? 0) - figures.cash.value, 3);

    // Every figure that enters carries a filing or a formula.
    for (const part of view.input.parts) expect(part.metric.figure?.source.kind).toMatch(/reported|derived|model|estimated/);
    expect(view.debt.source.kind).toMatch(/derived/);

    // The grid's centre is the value in use; value rises with either multiple.
    const g = view.grid.perShare;
    expect(g[2]![2]).toBeCloseTo(b.perShare!, 6);
    for (let r = 1; r < g.length; r += 1) expect(g[r]![2]!).toBeGreaterThan(g[r - 1]![2]!);
    for (let c = 1; c < g[2]!.length; c += 1) expect(g[2]![c]!).toBeGreaterThan(g[2]![c - 1]!);
  });

  it("moves with the settings the analyst sets, and back", async () => {
    const { snapshot, data, financials, price } = await workspace("CAT");
    const figures = captiveFiguresFor("CAT")!;
    const context = { company: snapshot.financials, financials, price, dcf: data.defaults.dcf };
    const base = captiveParts(context, figures)!;
    const higher = captiveParts(context, figures, { ...base.settings, industrialMultiple: base.settings.industrialMultiple + 1 })!;
    expect(higher.result.bridge.perShare! - base.result.bridge.perShare!).toBeCloseTo(base.ebitda.industrial.value / base.result.bridge.shares!, 6);
    expect(captiveParts(context, figures, base.defaults)!.result.bridge.perShare).toBe(base.result.bridge.perShare);
  });

  it("defends each default in words, with the figures behind it", () => {
    const de = captiveMultiple(captiveFiguresFor("DE")!);
    expect(de.value).toBeCloseTo((10.84 + 20.51) / 2, 2);
    expect(de.basis).toMatch(/CMI 10\.84x, WAB 20\.51x/);
    expect(de.basis).toMatch(/CAT is left out/);
    const cat = captiveMultiple(captiveFiguresFor("CAT")!);
    expect(cat.basis).toMatch(/HON is left out: it spun off/);
    const gm = captiveMultiple(captiveFiguresFor("GM")!);
    expect(gm.value).toBe(6.43);
    expect(gm.basis).toMatch(/Damodaran/);
  });
});

describe("the utilities' dividend discount", () => {
  it("is Gordon's formula when the growth is the same throughout", () => {
    const r = discountDividends({ dividend: 4, growth: 0.03, terminalGrowth: 0.03, costOfEquity: 0.08 });
    expect(r.perShare!).toBeCloseTo((4 * 1.03) / (0.08 - 0.03), 9);
    expect(discountDividends({ dividend: 4, growth: 0.03, terminalGrowth: 0.08, costOfEquity: 0.08 }).viewReason).toMatch(/above the terminal growth/);
    expect(discountDividends({ dividend: 0, growth: 0.03, terminalGrowth: 0.02, costOfEquity: 0.08 }).viewReason).toMatch(/No dividend/);
  });

  it.each(["DUK", "SO", "NEE", "ED", "PCG", "ES"])("%s: starts from the filed dividend and the DCF's own rates", async (ticker) => {
    const { snapshot, data, results, price } = await workspace(ticker);
    const figures = utilityFiguresFor(ticker)!;
    const before = JSON.stringify(data.defaults);
    const costOfEquity = results.dcf.base.wacc.costOfEquity;
    const view = utilityDividendDiscount({ company: snapshot.financials, price, costOfEquity, terminalGrowth: data.defaults.dcf.terminalGrowthRate }, figures)!;
    expect(JSON.stringify(data.defaults)).toBe(before);
    expect(view.settings.costOfEquity).toBe(costOfEquity);
    expect(view.settings.terminalGrowth).toBe(data.defaults.dcf.terminalGrowthRate);
    expect(view.result.ok).toBe(true);
    expect(view.defaults.dividendSource.kind).toMatch(/reported|derived/);
    expect(view.defaults.growth).toBeGreaterThanOrEqual(0);
    const g = view.grid.perShare;
    expect(g[2]![2]).toBeCloseTo(view.result.perShare!, 4);
    // A higher cost of equity lowers the value; faster growth raises it.
    for (let r = 1; r < g.length; r += 1) expect(g[r]![2]!).toBeLessThan(g[r - 1]![2]!);
    for (let c = 1; c < g[2]!.length; c += 1) expect(g[2]![c]!).toBeGreaterThan(g[2]![c - 1]!);
  });

  it("takes the twelve months where filed, the quarter × 4 where the 10-K's year is stale, and the fiscal year otherwise", async () => {
    const duk = utilityFiguresFor("DUK")!;
    const { snapshot } = await workspace("DUK");
    const context = { company: snapshot.financials, price: 100, costOfEquity: 0.08, terminalGrowth: 0.025 };
    expect(dividendDefaults(context, duk)!.dividend).toBe(duk.ltm!.value);
    const noLtm: UtilityFigures = { ...duk, ltm: null };
    const year = duk.years.at(-1)!;
    const recent = { ...year, start: "2026-01-01", end: "2026-03-31", value: 1.065 };
    expect(dividendDefaults(context, { ...noLtm, quarter: recent })!.dividend).toBe(year.value);
    const stale = { ...noLtm, quarter: { ...recent, end: new Date(Date.parse(year.end) + (STALE_YEAR_DAYS + 30) * 86_400_000).toISOString().slice(0, 10) } };
    expect(dividendDefaults(context, stale)!.dividend).toBeCloseTo(1.065 * 4, 9);
    // Growth over the 10-K's years, 4.06 → 4.22 over two years.
    expect(dividendDefaults(context, duk)!.growth).toBeCloseTo(Math.sqrt(4.22 / 4.06) - 1, 9);
  });

  it("floors a falling dividend's growth at nil and says why", async () => {
    const { snapshot } = await workspace("DUK");
    const duk = utilityFiguresFor("DUK")!;
    const falling: UtilityFigures = { ...duk, years: [{ ...duk.years[0]!, value: 5 }, ...duk.years.slice(1)] };
    const d = dividendDefaults({ company: snapshot.financials, price: 100, costOfEquity: 0.08, terminalGrowth: 0.025 }, falling)!;
    expect(d.growth).toBe(0);
    expect(d.growthBasis).toMatch(/^Nil/);
  });
});
