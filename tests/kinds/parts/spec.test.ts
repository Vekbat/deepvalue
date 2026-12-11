// The parts spec's behaviour beyond the BX golden: families and part roles, a Berkshire-like conglomerate (segment
// EBITDA, debt each part carries, the listed equities less tax on the gain, insurance on book net of the float), an
// owned insurer at the life insurers' price to book or at book until they are saved, the saved figures the loader hands
// over (a dated fixture, benchmarkSnapshot.ts), an edited multiple, the cross-check against other managers, the value-to-price check's driver, the
// fallbacks when the corporate lines are not filed, and a company with no parts lines. The conglomerate's lines, the
// owned insurer's book, the peers' figures and the quotes are made up for the test and say so; the base statements are
// Blackstone's saved fixture.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorStatement, SegmentLine } from "@/data/sector";
import {
  BENCHMARK_GROUPS,
  impliedCaveat,
  PARTS_BENCHMARK_TICKERS,
  PARTS_FILING_FIGURES,
  partsFamily,
  partsSegmentFigures,
  partsSpec,
  readBenchmark,
  segmentRole,
  type PartsContext,
  type PartsSettings,
} from "@/workspace/kinds/parts";
import { kindTabs } from "@/workspace/kinds";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import { SNAPSHOT_BENCHMARKS, benchmark } from "./benchmarkSnapshot";
import { bxCompany } from "./engineFixture";

const M = 1e6;
const madeUp = (millions: number): SourcedValue => ({ value: millions * M, source: { kind: "derived", formula: "Made up for the test" } });
const quoteAt = (ticker: string, price: number): MarketQuote => ({ ticker, price, marketCap: null, yearLow: price * 0.8, yearHigh: price * 1.2, asOf: "2026-12-10", source: "Illustrative" });
const bare = (ticker: string, group: string | null): KindContext => ({
  ticker,
  group,
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "None", peers: [], peerFigures: {}, benchmarks: SNAPSHOT_BENCHMARKS },
});
const MANAGER = "Asset Management & Custody Banks";

const run = (company: CompanyFinancials, quote: MarketQuote | null, context: KindContext, edit?: (s: PartsSettings) => PartsSettings) => {
  const defaults = partsSpec.defaults(company, quote, context);
  const settings = edit ? edit(structuredClone(defaults.settings)) : defaults.settings;
  return { defaults, results: partsSpec.evaluate(company, quote, settings, context) };
};

const latestOf = (company: CompanyFinancials): SectorStatement<"parts"> & Record<string, unknown> => {
  const block = company.sector;
  if (block?.kind !== "parts") throw new Error("parts");
  return block.annual.at(-1)! as SectorStatement<"parts"> & Record<string, unknown>;
};

describe("families and roles", () => {
  it("follows the runbook's families, then the GICS sub-industry", () => {
    expect(["BX", "KKR", "APO", "ARES", "BRK-B", "BRK.B"].map((t) => partsFamily(t, null))).toEqual(["altManager", "altManager", "altManager", "altManager", "conglomerate", "conglomerate"]);
    expect(partsFamily("NEWM", MANAGER)).toBe("altManager");
    expect(partsFamily("NEWC", "Multi-Sector Holdings")).toBe("conglomerate");
  });

  it("names the fourth tab for the company: the managers' fee business LBO, Berkshire's holdings and float", () => {
    const tabs = (ticker: string, group: string | null = null) => kindTabs("parts", { ticker, group, reference: { riskFreeRate: 0.04 }, deals: [] } as unknown as KindContext).fourth;
    expect(["BX", "KKR", "APO", "ARES"].map((t) => tabs(t))).toEqual(new Array(4).fill("Fee business LBO"));
    expect(tabs("BRK-B")).toBe("Holdings and float");
    expect(tabs("NEWM", MANAGER)).toBe("Fee business LBO");
    expect(tabs("NEWC", "Multi-Sector Holdings")).toBe("Holdings and float");
  });

  it("reads a segment's role from its measure and name, or as the mapping states it", () => {
    const seg = (id: string, name: string, measure: string, role?: string): SegmentLine => ({ id, name, measure, revenue: null, earnings: null, ...(role ? { role } : {}) }) as SegmentLine;
    expect(segmentRole(seg("credit", "Credit & Insurance", "Fee-related earnings"), "altManager")).toBe("feeEarnings");
    expect(segmentRole(seg("insurance", "Insurance", "Operating earnings"), "altManager")).toBe("ownedInsurer");
    expect(segmentRole(seg("retirement", "Retirement Services", "Spread related earnings"), "altManager")).toBe("ownedInsurer");
    expect(segmentRole(seg("pi", "Principal Investing", "Principal investing income"), "altManager")).toBe("principal");
    expect(segmentRole(seg("bnsf", "BNSF", "Pre-tax earnings"), "conglomerate")).toBe("rail");
    expect(segmentRole(seg("bhe", "Berkshire Hathaway Energy", "Pre-tax earnings"), "conglomerate")).toBe("utility");
    expect(segmentRole(seg("geico", "GEICO", "Underwriting"), "conglomerate")).toBe("insurance");
    expect(segmentRole(seg("mfg", "Manufacturing", "Pre-tax earnings"), "conglomerate")).toBe("manufacturing");
    expect(segmentRole(seg("mclane", "McLane", "Pre-tax earnings"), "conglomerate")).toBe("serviceRetail");
    expect(segmentRole(seg("gains", "Investment and derivative gains", "Pre-tax earnings"), "conglomerate")).toBe("principal");
    expect(segmentRole(seg("pilot", "Pilot", "Pre-tax earnings", "manufacturing"), "conglomerate")).toBe("manufacturing");
  });

  it("lists every benchmark ticker for the loader once", () => {
    // The peers a group names and leaves out (HON) are listed too, so their figure can be shown with why.
    const all = Object.values(BENCHMARK_GROUPS).flatMap((g) => [...g.tickers, ...Object.keys(g.excluded ?? {})]);
    expect(PARTS_BENCHMARK_TICKERS.length).toBe(new Set(all).size);
    expect(PARTS_BENCHMARK_TICKERS).toContain("HON");
    expect(BENCHMARK_GROUPS.industrials.tickers).not.toContain("HON");
    expect(BENCHMARK_GROUPS.utilities.tickers).not.toContain("CEG");
    expect(BENCHMARK_GROUPS.utilities.tickers).not.toContain("VST");
  });
});

/** Blackstone's base statements under Berkshire's ticker, with made-up conglomerate lines. */
function conglomerate(): CompanyFinancials {
  const company = bxCompany();
  const sheet = company.annual.balanceSheets.at(-1)!;
  sheet.totalDebt = madeUp(125_000);
  sheet.minorityInterest = madeUp(5_000);
  const segment = (id: string, name: string, earnings: number, extra: Record<string, SourcedValue> = {}): SegmentLine =>
    ({ id, name, measure: "Pre-tax earnings", revenue: null, earnings: madeUp(earnings), ...extra }) as SegmentLine;
  const statement = {
    ...latestOf(company),
    segments: [
      segment("insurance", "Insurance group", 20_000),
      segment("bnsf", "BNSF", 7_000, { interestExpense: madeUp(1_000), depreciation: madeUp(2_500), debt: madeUp(23_000) }),
      segment("bhe", "Berkshire Hathaway Energy", 2_500, { interestExpense: madeUp(2_600), depreciation: madeUp(4_000), debt: madeUp(50_000) }),
      segment("manufacturing", "Manufacturing", 12_000, { interestExpense: madeUp(1_000), depreciation: madeUp(2_500) }),
      segment("service", "Service and retailing", 4_000),
      segment("gains", "Investment and derivative gains", 30_000),
    ],
    accruedPerformanceFees: null,
    balanceSheetInvestments: null,
    listedHoldings: madeUp(300_000),
    listedHoldingsCost: madeUp(100_000),
    cashAndTreasuries: madeUp(350_000),
    insuranceOtherInvestments: madeUp(80_000),
    insuranceFloat: madeUp(175_000),
    sharesOutstanding: madeUp(2_150),
    segmentEarningsTotal: madeUp(75_500),
    reconciledTo: null,
    corporateDebt: undefined,
    corporateCash: undefined,
    exchangeableUnits: undefined,
  };
  return { ...company, identity: { ...company.identity, ticker: "BRK-B" }, sector: { kind: "parts", annual: [statement as SectorStatement<"parts">], quarterly: [], ltm: null } };
}

describe("a conglomerate", () => {
  const company = conglomerate();
  const context = bare("BRK-B", "Multi-Sector Holdings");
  const { defaults, results } = run(company, quoteAt("BRK-B", 500), context);
  const part = (id: string) => results.valuation.parts.find((p) => p.id === id)!;

  it("has a part for each business, the listed equities and the cash, and none for the investment gains", () => {
    expect(results.valuation.parts.map((p) => [p.id, p.method])).toEqual([
      ["insurance", "bookMultiple"],
      ["bnsf", "multiple"],
      ["bhe", "multiple"],
      ["manufacturing", "multiple"],
      ["service", "multiple"],
      ["listedEquities", "marketValue"],
      ["cashAndTreasuries", "faceValue"],
    ]);
    expect(results.segments.find((s) => s.id === "gains")).toMatchObject({ role: "principal", valuedIn: "listedEquities" });
    expect(defaults.settings.feeLbo).toBeNull();
    expect(results.feeLbo).toBeNull();
  });

  it("values BNSF and BHE on segment EBITDA at the rail and utility medians, less their own debt", () => {
    expect(readBenchmark("rail", context).multiple).toBeCloseTo((15.49 + 15.55) / 2, 12);
    expect(readBenchmark("utilities", context).multiple).toBe(12.79);
    expect(part("bnsf").metric!.value).toBe(10_500 * M);
    expect(part("bnsf").metricLabel).toBe("EBITDA, FY 2025");
    expect(part("bnsf").value!).toBeCloseTo(10_500 * M * 15.52 - 23_000 * M, 0);
    expect(part("bhe").value!).toBeCloseTo(9_100 * M * 12.79 - 50_000 * M, 0);
    expect(part("bhe").claims.map((c) => c.label)).toEqual(["Berkshire Hathaway Energy debt"]);
  });

  it("values manufacturing and service on the operating peers' medians, and says when a segment files no EBITDA pieces", () => {
    // The diversified industrials' median: MMM 16.82, DOV 14.80, ITW 18.87, IR 18.24, FTV 17.55, DD 14.67 → (16.82 + 17.55) / 2.
    expect(part("manufacturing").multiple!.value).toBeCloseTo((16.82 + 17.55) / 2, 9);
    expect(part("manufacturing").value!).toBeCloseTo(15_500 * M * ((16.82 + 17.55) / 2), 0);
    expect(results.peerMultiples.find((p) => p.partId === "manufacturing")!.reading.values.map((v) => v.ticker)).toEqual(["MMM", "DOV", "ITW", "IR", "FTV", "DD"]);
    expect(part("manufacturing").claims).toEqual([]);
    expect(part("service").value!).toBeCloseTo(4_000 * M * 12.72, 0);
    expect(part("service").metricLabel).toMatch(/no interest or depreciation filed/);
  });

  it("takes the tax on the listed gain at the deferred tax filed on it where filed, with 21% the labelled fallback", () => {
    const company = conglomerate();
    (latestOf(company) as Record<string, unknown>).listedGainTaxRate = { value: 0.2279, source: { kind: "derived", formula: "Made up for the test" } };
    const { defaults, results } = run(company, null, bare("BRK-B", "Multi-Sector Holdings"));
    const listed = results.valuation.parts.find((p) => p.id === "listedEquities")!;
    expect(listed.taxRate!.value).toBe(0.2279);
    expect(listed.taxRate!.basis).toBe("the deferred tax filed on the unrealized appreciation, as a share of the gain");
    expect(defaults.fieldNotes!["part:listedEquities"]).toMatch(/deferred tax liability the 10-K files on the investments' unrealized appreciation, 22.8%/);
    const fallback = run(conglomerate(), null, bare("BRK-B", "Multi-Sector Holdings"));
    expect(fallback.results.valuation.parts.find((p) => p.id === "listedEquities")!.taxRate!.basis).toBe("the 21% federal rate (fallback)");
    expect(fallback.defaults.fieldNotes!["part:listedEquities"]).toMatch(/21%, the federal rate: a labelled fallback/);
  });

  it("takes the listed equities at market less 21% on the gain, and the cash at face", () => {
    expect(part("listedEquities").tax!).toBeCloseTo(200_000 * M * 0.21, 0);
    expect(part("listedEquities").value!).toBeCloseTo(258_000 * M, 0);
    expect(part("cashAndTreasuries").value).toBe(350_000 * M);
  });

  it("labels insurance book, no franchise value, and offers the underwriting earnings at 1 ÷ (risk-free + ERP), off by default", () => {
    expect(part("insurance").multiple!.basis).toBe("book, no franchise value");
    const company = conglomerate();
    (latestOf(company) as Record<string, unknown>).underwritingEarnings = madeUp(7_235);
    const off = run(company, null, context);
    const underwriting = off.results.valuation.parts.find((p) => p.id === "underwriting")!;
    expect(underwriting.included).toBe(false);
    expect(underwriting.multiple!.value).toBeCloseTo(1 / (0.0501 + 0.0423), 9);
    expect(underwriting.multiple!.basis).toBe("1 ÷ (risk-free rate + equity risk premium), no growth");
    expect(off.results.valuation.bridge.sumOfParts).toBe(run(conglomerate(), null, context).results.valuation.bridge.sumOfParts);
    const on = run(company, null, context, (s) => ({ ...s, parts: s.parts.map((p) => (p.id === "underwriting" ? { ...p, included: true } : p)) }));
    expect(on.results.valuation.bridge.sumOfParts! - off.results.valuation.bridge.sumOfParts!).toBeCloseTo((7_235 * M) / (0.0501 + 0.0423), 0);
  });

  it("holds insurance at book with the float a claim on it", () => {
    expect(part("insurance").multiple!.value).toBe(1);
    expect(part("insurance").value!).toBeCloseTo(-95_000 * M, 0);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/float is a claim/);
  });

  it("takes off the debt the parts do not carry and the noncontrolling interests, and adds no cash twice", () => {
    const b = results.valuation.bridge;
    expect(b.corporateDebt).toBe((125_000 - 23_000 - 50_000) * M);
    expect(b.noncontrollingInterests).toBe(5_000 * M);
    expect(b.corporateCash).toBe(0);
    expect(b.shares).toBe(2_150 * M);
    expect(b.perShare!).toBeCloseTo((b.sumOfParts - 52_000 * M - 5_000 * M) / (2_150 * M), 9);
    expect(defaults.notes.join(" ")).toMatch(/total debt less the debt the parts carry/);
  });

  it("scales the operating multiples down the grid and moves the tax on the gain across it", () => {
    expect(results.grid!.rows.values).toEqual([0.8, 0.9, 1, 1.1, 1.2]);
    expect(results.grid!.columns.values).toEqual([0.11, 0.16, 0.21, 0.26, 0.31]);
    expect(results.grid!.perShare[2]![2]).toBeCloseTo(results.headline.perShare!, 10);
  });

  it("shows its price to book beside the parts, with no peer range", () => {
    expect(results.crossCheck.method).toBe("priceToBook");
    expect(results.crossCheck.range).toBeNull();
    expect(results.reconciliation.sumOfSegments).toBe(75_500 * M);
  });
});

/** BX with a made-up owned insurer segment and its book excluding AOCI, as KKR and APO report one. */
function withOwnedInsurer(): CompanyFinancials {
  const company = bxCompany();
  const statement = latestOf(company);
  statement.segments.push({ id: "insurance", name: "Insurance", measure: "Operating earnings", revenue: null, earnings: madeUp(1_100) });
  (statement as Record<string, unknown>).ownedInsurerBook = madeUp(20_000);
  return { ...company, identity: { ...company.identity, ticker: "KKR" } };
}

describe("an owned insurer", () => {
  it("falls back to book while fewer than three life insurers' price to book is saved, and says it is the fallback", () => {
    const { defaults, results } = run(withOwnedInsurer(), null, bare("KKR", MANAGER));
    const insurer = results.valuation.parts.find((p) => p.id === "insurance")!;
    expect(insurer.method).toBe("insurer");
    expect(insurer.metric!.value).toBe(20_000 * M);
    expect(insurer.multiple!.value).toBe(1);
    expect(insurer.value).toBe(20_000 * M);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/Fewer than 3 life insurers have a saved P\/B ex-AOCI: the fallback is book, no premium \(1.00x\), until three are saved\./);
    expect(results.valuation.parts.find((p) => p.id === "insurance")!.multiple!.basis).toBe("book, no premium");
    // The earnings view is said to be missing, and why.
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/Earnings view \(beside the book, not added\): the segment's earnings, 1,100m, at the life insurers' P\/E; not shown, as fewer than 3 life insurers have a saved P\/E/);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/book excluding AOCI/);
    expect(results.segments.find((s) => s.id === "insurance")).toMatchObject({ role: "ownedInsurer", valuedIn: "insurance" });
  });

  it("takes the insurer's own preferred off its book first, at its liquidation preference (Athene's 2,283m)", () => {
    const company = withOwnedInsurer();
    (latestOf(company) as Record<string, unknown>).ownedInsurerPreferred = madeUp(2_283);
    const { defaults, results } = run(company, null, bare("KKR", MANAGER));
    const insurer = results.valuation.parts.find((p) => p.id === "insurance")!;
    expect(insurer.metric!.value).toBe((20_000 - 2_283) * M);
    expect(insurer.metricLabel).toMatch(/^Common book value excluding AOCI/);
    expect(insurer.value).toBe((20_000 - 2_283) * M);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/Its own preferred stock \(2,283m at liquidation preference, held outside the company\) is taken off the book first/);
  });

  it("shows the earnings view at the life insurers' median P/E once three are saved, beside the book and not added", () => {
    const context: PartsContext = {
      ...bare("KKR", MANAGER),
      reference: {
        ...bare("KKR", MANAGER).reference,
        benchmarks: {
          ...SNAPSHOT_BENCHMARKS,
          ...Object.fromEntries([["MET", 9], ["PRU", 8], ["AFL", 12]].map(([t, pe]) => [t, benchmark(t as string, { priceEarnings: pe as number }, "2026-12-10")])),
        },
      },
    };
    const { defaults, results } = run(withOwnedInsurer(), null, context);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/1,100m, × 9.00x \(the median P\/E of 3 life insurers, 9.00x.*\) = 9,900m/);
    expect(results.valuation.parts.find((p) => p.id === "insurance")!.value).toBe(20_000 * M);
  });

  it("takes the life insurers' median price to book ex-AOCI once they are saved", () => {
    const context: PartsContext = {
      ...bare("KKR", MANAGER),
      reference: {
        ...bare("KKR", MANAGER).reference,
        benchmarks: {
          ...SNAPSHOT_BENCHMARKS,
          ...Object.fromEntries([["MET", 1.1], ["PRU", 0.9], ["AFL", 1.8], ["PFG", 1.3]].map(([t, pb]) => [t, benchmark(t as string, { priceToBookExAoci: pb as number }, "2026-12-10")])),
        },
      },
    };
    const { results } = run(withOwnedInsurer(), null, context);
    const insurer = results.valuation.parts.find((p) => p.id === "insurance")!;
    expect(insurer.multiple!.value).toBeCloseTo(1.2, 12);
    expect(insurer.value!).toBeCloseTo(24_000 * M, 0);
    expect(results.peerMultiples.find((p) => p.partId === "insurance")!.reading.values.every((v) => v.from === "saved")).toBe(true);
  });
});

describe("saved peer figures and edits", () => {
  it("reads the saved figures the loader hands over, then the kind peers', and sets no multiple without them", () => {
    const saved: PartsContext = {
      ...bare("BX", MANAGER),
      reference: { ...bare("BX", MANAGER).reference, benchmarks: { ...SNAPSHOT_BENCHMARKS, BLK: benchmark("BLK", { evEbitda: 20 }, "2026-12-10") } },
    };
    const reading = readBenchmark("traditionalManagers", saved);
    expect(reading.values.find((v) => v.ticker === "BLK")).toEqual({ ticker: "BLK", value: 20, from: "saved", priceAsOf: "2026-12-10" });
    expect(reading.median).toBeCloseTo((9.61 + 13.3) / 2, 12);
    expect(reading.basis).toMatch(/saved figures at prices of 2026-12-08, 2026-12-10/);
    const withoutTrow = Object.fromEntries(Object.entries(SNAPSHOT_BENCHMARKS).filter(([t]) => t !== "TROW"));
    const viaPeers: KindContext = {
      ...bare("BX", MANAGER),
      reference: {
        ...bare("BX", MANAGER).reference,
        benchmarks: withoutTrow,
        peerFigures: { TROW: { ticker: "TROW", name: "T. Rowe", kind: "operating" as never, price: 100, priceAsOf: "2026-12-10", figures: { evEbitda: 14 } } },
      },
    };
    expect(readBenchmark("traditionalManagers", viaPeers).median).toBeCloseTo((13.3 + 14) / 2, 12);
    const none: KindContext = { ...bare("BX", MANAGER), reference: { ...bare("BX", MANAGER).reference, benchmarks: undefined } };
    const empty = readBenchmark("traditionalManagers", none);
    expect(empty.multiple).toBeNull();
    expect(empty.basis).toMatch(/^Fewer than 3 traditional asset managers have a saved EV\/EBITDA$/);
    expect(partsSpec.defaults(bxCompany(), null, none).fieldNotes!["part:realEstate"]).toMatch(/no multiple is set; enter one/);
  });

  it("names every benchmark peer for the loader", () => {
    expect(partsSpec.benchmarkTickers).toBe(PARTS_BENCHMARK_TICKERS);
    expect(PARTS_BENCHMARK_TICKERS).toEqual(expect.arrayContaining(["BLK", "TROW", "BEN", "IVZ", "AFL", "GL", "MET", "PFG", "PRU", "UNP", "CSX"]));
  });

  it("values an edited multiple as set, and leaves out a part taken out", () => {
    const context = bare("BX", MANAGER);
    const base = run(bxCompany(), null, context).results;
    const { results } = run(bxCompany(), null, context, (s) => ({
      ...s,
      parts: s.parts.map((p) => (p.id === "realEstate" ? { ...p, multiple: 20 } : p.id === "investments" ? { ...p, included: false } : p)),
    }));
    const re = results.valuation.parts.find((p) => p.id === "realEstate")!;
    expect(re.multiple).toEqual({ value: 20, basis: "as set" });
    expect(re.value).toBe(2_211_279_000 * 20);
    expect(results.valuation.bridge.sumOfParts).toBeCloseTo(base.valuation.bridge.sumOfParts + 2_211_279_000 * (20 - 17.1825) - 14_050_876_000, 0);
    expect(results.peerMultiples.find((p) => p.partId === "realEstate")!.used).toBe(20);
  });
});

describe("carried interest", () => {
  it("describes the 70% as tax plus time, and offers realized carry, off by default, where net realized performance revenues are filed", () => {
    const none = run(bxCompany(), null, bare("BX", MANAGER));
    expect(none.results.valuation.parts.find((p) => p.id === "performanceFees")!.haircut!.basis).toBe("counted at 70%: tax due on realization and time to it (this version's default)");
    expect(none.defaults.fieldNotes!["part:performanceFees"]).toMatch(/about 21 points for the tax due when it is realized and 9 for the time and market risk/);
    expect(none.results.valuation.parts.find((p) => p.id === "realizedCarry")).toBeUndefined();
    expect(none.defaults.fieldNotes!["part:performanceFees"]).toMatch(/no realized-carry part is offered/);

    const company = bxCompany();
    (latestOf(company) as Record<string, unknown>).realizedPerformanceFees = madeUp(1_725);
    const off = run(company, null, bare("BX", MANAGER));
    const realized = off.results.valuation.parts.find((p) => p.id === "realizedCarry")!;
    expect(realized.included).toBe(false);
    expect(realized.multiple!.value).toBeCloseTo(1 / (0.0501 + 0.0423), 9);
    expect(off.results.valuation.bridge.perShare).toBeCloseTo(none.results.valuation.bridge.perShare!, 9);
  });
});

describe("the fee multiple: the other alternative managers' price-implied multiples, leaving the company out", () => {
  const implied = { BX: 21.64, KKR: 14.54, APO: 15.79, ARES: 16.23 };
  const withImplied = (ticker: string): PartsContext => ({
    ...bare(ticker, MANAGER),
    reference: {
      ...bare(ticker, MANAGER).reference,
      benchmarks: { ...SNAPSHOT_BENCHMARKS, ...Object.fromEntries(Object.entries(implied).map(([t, x]) => [t, benchmark(t, { impliedFeeMultiple: x }, "2026-12-08")])) },
    },
  });

  it("takes the median of the other three, never the company's own, with the traditional managers' 17.18x beside it", () => {
    const bx = run(bxCompany(), null, withImplied("BX")).results;
    const fee = bx.valuation.parts.find((p) => p.id === "realEstate")!;
    expect(fee.multiple!.value).toBeCloseTo(15.79, 9);
    const readings = bx.peerMultiples.filter((p) => p.partId === "realEstate");
    expect(readings[0]!.reading.values.map((v) => v.ticker)).toEqual(["KKR", "APO", "ARES"]);
    expect(readings[0]!.reading.values.every((v) => v.priceAsOf === "2026-12-08")).toBe(true);
    expect(readings[1]).toMatchObject({ reference: true, used: null });
    expect(readings[1]!.reading.multiple).toBeCloseTo(17.18, 2);
    // KKR's own 14.54x is left out of KKR's: the median of BX, APO and ARES.
    expect(readBenchmark("altManagers", withImplied("KKR")).multiple).toBeCloseTo(16.23, 9);
    // Changing BX's own figure does not move BX's multiple.
    const moved = withImplied("BX");
    moved.reference.benchmarks!.BX = benchmark("BX", { impliedFeeMultiple: 40 }, "2026-12-08");
    expect(readBenchmark("altManagers", moved).multiple).toBeCloseTo(15.79, 9);
  });

  it("leaves out a manager whose owned insurer is valued at nothing (KKR while Global Atlantic is), and says why; KKR's own reads the other three", () => {
    const flagged = (ticker: string): PartsContext => {
      const context = withImplied(ticker);
      context.reference.benchmarks!.KKR = benchmark("KKR", { impliedFeeMultiple: implied.KKR, ownedInsurerAtNothing: 1 }, "2026-12-08");
      return context;
    };
    const bx = readBenchmark("altManagers", flagged("BX"));
    expect(bx.values.map((v) => v.ticker)).toEqual(["APO", "ARES"]);
    // Two are fewer than three: no median (a median of two is a mean), the two as a range.
    expect(bx.multiple).toBeNull();
    expect(bx.range).toEqual({ low: 15.79, high: 16.23, spread: 16.23 / 15.79 - 1 });
    expect(bx.leftOut).toEqual([{ ticker: "KKR", why: expect.stringMatching(/^KKR is left out until its owned insurer is valued: its price includes the insurer.*an upper bound on its own/) }]);
    expect(bx.basis).toMatch(/KKR is left out until its owned insurer is valued/);
    expect(readBenchmark("altManagers", flagged("APO")).multiple).toBeNull();
    expect(readBenchmark("altManagers", flagged("KKR")).multiple).toBeCloseTo(16.23, 9);
  });

  it("needs three others: below three, the traditional managers' 17.18x leads, with the others' implied multiples beside it as a range, each labelled with what it carries", () => {
    const context = withImplied("ARES");
    context.reference.benchmarks!.KKR = benchmark("KKR", { impliedFeeMultiple: implied.KKR, ownedInsurerAtNothing: 1 }, "2026-12-08");
    const { defaults, results } = run(bxCompany(), null, context);
    const fee = results.valuation.parts.find((p) => p.id === "realEstate")!;
    expect(fee.multiple!.value).toBeCloseTo(17.18, 2);
    const readings = results.peerMultiples.filter((p) => p.partId === "realEstate");
    expect(readings.map((r) => [r.reading.group.id, r.reference ?? false])).toEqual([
      ["traditionalManagers", false],
      ["altManagers", true],
    ]);
    expect(readings[1]!.reading.range).toMatchObject({ low: 15.79, high: 21.64 });
    // The note gives the median, the count and the range's ends, each with its caveat; the Comps tab lists every peer (design fix 12).
    expect(defaults.fieldNotes!["part:realEstate"]).toMatch(/FRE multiple 17.18x: fewer than 3 other alternative managers have a saved price-implied FRE multiple(, \w+ left out)?, so 1.5 × the median EV\/EBITDA of \d traditional asset managers, [\d.]+x; see Comps\./);
    expect(defaults.fieldNotes!["part:realEstate"]).toContain(
      "Beside it, not used (fewer than 3): the other alternative managers' price-implied FRE multiples, 15.79x (APO's includes Athene's premium over book) to 21.64x (BX's includes its recurring carry); see Comps.",
    );
  });

  it("saves the flag with a manager's figures while its owned insurer has no book, and not otherwise", () => {
    const kkr = { ...withOwnedInsurer() };
    delete (latestOf(kkr) as Record<string, unknown>).ownedInsurerBook;
    expect(partsSpec.peerFigures(kkr, 100).ownedInsurerAtNothing).toBe(1);
    expect(partsSpec.peerFigures(withOwnedInsurer(), 100).ownedInsurerAtNothing).toBeNull();
    expect(partsSpec.peerFigures(bxCompany(), 100).ownedInsurerAtNothing).toBeNull();
  });

  it("falls back to the traditional managers' 1.5 × EV/EBITDA, and says so, where fewer than three others are saved", () => {
    const { defaults, results } = run(bxCompany(), null, bare("BX", MANAGER));
    expect(results.valuation.parts.find((p) => p.id === "realEstate")!.multiple!.value).toBeCloseTo(17.18, 2);
    expect(defaults.fieldNotes!["part:realEstate"]).toMatch(/fewer than 3 other alternative managers have a saved price-implied FRE multiple, so 1.5 × the median EV\/EBITDA of 4 traditional asset managers/);
    expect(defaults.fieldNotes!["part:realEstate"]).not.toMatch(/shown beside as a range/);
  });

  it("labels a manager's own implied multiple with what it carries, where that holds on the settings in use", () => {
    const valuation = (parts: { id: string; method: string; included: boolean; value: number | null; multiple?: number }[]) =>
      ({ parts: parts.map((p) => ({ ...p, multiple: p.multiple !== undefined ? { value: p.multiple, basis: "" } : null })) }) as never;
    expect(impliedCaveat("KKR", valuation([{ id: "insurance", method: "insurer", included: false, value: null }]))).toMatch(/^an upper bound: its price includes Global Atlantic/);
    expect(impliedCaveat("KKR", valuation([{ id: "insurance", method: "insurer", included: true, value: 1, multiple: 1.1 }]))).toBeNull();
    expect(impliedCaveat("APO", valuation([{ id: "athene", method: "insurer", included: true, value: 1, multiple: 1 }]))).toMatch(/^includes Athene's premium over book: Athene is valued at book, the fallback/);
    // On the life insurers' median, only a premium over that multiple is in the fee multiple.
    expect(impliedCaveat("APO", valuation([{ id: "athene", method: "insurer", included: true, value: 1, multiple: 1.4 }]))).toMatch(/^includes any premium for Athene over 1\.40x book: Athene is valued at the life insurers' median/);
    expect(impliedCaveat("BX", valuation([{ id: "realizedCarry", method: "multiple", included: false, value: 1 }]))).toMatch(/^includes its recurring carry/);
    expect(impliedCaveat("BX", valuation([{ id: "realizedCarry", method: "multiple", included: true, value: 1 }]))).toBeNull();
    expect(impliedCaveat("ARES", valuation([]))).toBeNull();
  });

  it("gives each manager's own implied multiple as a peer figure, at which its parts add to the price", () => {
    const company = bxCompany();
    const x = partsSpec.peerFigures(company, 150).impliedFeeMultiple!;
    expect(x).toBeGreaterThan(0);
    const { results } = run(company, quoteAt("BX", 150), bare("BX", MANAGER), (s) => ({ ...s, parts: s.parts.map((p) => (p.role === "feeEarnings" ? { ...p, multiple: x } : p)) }));
    expect(results.headline.perShare!).toBeCloseTo(150, 6);
    expect(partsSpec.peerFigures(company, null).impliedFeeMultiple).toBeNull();
  });
});

describe("the cross-check against the other managers", () => {
  const peers: KindPeerFigures[] = [
    ["KKR", 24, 30],
    ["APO", 20, 14],
    ["ARES", 28, 40],
    ["BX", 99, 99],
  ].map(([ticker, fre, pe]) => ({ ticker: ticker as string, name: ticker as string, kind: "parts", price: 100, priceAsOf: "2026-12-10", figures: { priceToFre: fre as number, priceEarnings: pe as number } }));
  const context: KindContext = { ...bare("BX", MANAGER), reference: { ...bare("BX", MANAGER).reference, peerFigures: Object.fromEntries(peers.map((p) => [p.ticker, p])) } };

  it("reads the other managers' P/FRE on BX's fee-related earnings a share, leaving BX out", () => {
    const { results } = run(bxCompany(), quoteAt("BX", 150), context);
    const check = results.crossCheck;
    expect(check.method).toBe("priceToFre");
    expect(check.peers.map((p) => p.ticker)).toEqual(["KKR", "APO", "ARES"]);
    expect(check.range!.statistics.median).toBe(24);
    expect(check.range!.mid).toBeCloseTo(24 * results.own.feeEarningsPerShare!, 9);
    const rows = partsSpec.footballRows(results, context, quoteAt("BX", 150));
    // KKR's and APO's prices carry their insurers, so BX's cross-check says so in its note though BX owns none.
    expect(rows.find((r) => r.id === "priceToFre")).toMatchObject({ method: "comps", label: "P / FRE" });
    expect(results.crossCheck.insurers).toMatch(/^APO's price pays for Athene and KKR's for Global Atlantic, as well as their fee businesses/);
  });

  it("falls back to P/E where too few have a P/FRE", () => {
    const fewer: KindContext = {
      ...context,
      reference: { ...context.reference, peerFigures: Object.fromEntries(peers.map((p) => [p.ticker, p.ticker === "APO" ? { ...p, figures: { priceEarnings: 14 } } : p])) },
    };
    const { results } = run(bxCompany(), quoteAt("BX", 150), fewer);
    expect(results.crossCheck.method).toBe("priceEarnings");
    expect(results.crossCheck.range!.statistics.median).toBe(30);
  });
});

describe("the checks", () => {
  it("names the largest part, its multiple and the fee multiple the price implies when the value is far from the price", () => {
    const context = bare("BX", MANAGER);
    const quote = quoteAt("BX", 400);
    const { results } = run(bxCompany(), quote, context);
    const check = partsSpec.outputChecks(results, quote).find((c) => c.id === "valueToPrice")!;
    expect(check.ok).toBe(false);
    const implied = Number(/the price implies ([\d.]+)x on the fee-related earnings/.exec(check.message)![1]);
    expect(check.message).toMatch(/Real Estate is 32% of the parts at 17\.18x FRE multiple/);
    // The check names the spec's own figure, the one the value tab and the workbook show.
    expect(implied).toBeCloseTo(results.priceImplied!.implied, 2);
    // At the implied multiple on every fee part, the value is the price.
    const fee = new Set(results.priceImplied!.parts.map((p) => p.id));
    const at = run(bxCompany(), quote, context, (s) => ({ ...s, parts: s.parts.map((p) => (fee.has(p.id) ? { ...p, multiple: results.priceImplied!.implied } : p)) })).results;
    expect(at.headline.perShare!).toBeCloseTo(400, 6);
  });

  it("returns what the price implies as an output: the fee multiple for a manager, a scale on the operating multiples for a conglomerate", () => {
    const bx = run(bxCompany(), quoteAt("BX", 150), bare("BX", MANAGER)).results;
    expect(bx.priceImplied!.what).toBe("feeMultiple");
    expect(bx.priceImplied!.inUse!).toBeCloseTo(17.18, 2);
    expect(bx.priceImplied!.parts.map((p) => p.id)).toEqual(["realEstate", "privateEquity", "creditAndInsurance", "multiAssetInvesting"]);
    expect(bx.priceImplied!.base).toBe(5_737_537_000);
    const brk = run(conglomerate(), quoteAt("BRK-B", 500), bare("BRK-B", "Multi-Sector Holdings"));
    const implied = brk.results.priceImplied!;
    expect(implied.what).toBe("operatingScale");
    expect(implied.parts.map((p) => p.id)).toEqual(["bnsf", "bhe", "manufacturing", "service"]);
    const ids = new Set(implied.parts.map((p) => p.id));
    const scaled = run(conglomerate(), quoteAt("BRK-B", 500), bare("BRK-B", "Multi-Sector Holdings"), (s) => ({
      ...s,
      parts: s.parts.map((p) => (ids.has(p.id) ? { ...p, multiple: p.multiple! * implied.implied } : p)),
    })).results;
    expect(scaled.headline.perShare!).toBeCloseTo(500, 6);
    expect(run(bxCompany(), null, bare("BX", MANAGER)).results.priceImplied).toBeNull();
  });

  it("flags segments that do not add to the filed total", () => {
    const company = bxCompany();
    latestOf(company).segments.pop();
    const { results } = run(company, null, bare("BX", MANAGER));
    const check = partsSpec.outputChecks(results, null).find((c) => c.id === "segmentsReconcile")!;
    expect(check.ok).toBe(false);
    expect(check.message).toMatch(/a segment is missing or read twice/);
  });
});

describe("a mandatory convertible preferred", () => {
  it("is counted as the shares it converts into and not deducted, with a note", () => {
    const company = bxCompany();
    const statement = latestOf(company);
    const before = run(bxCompany(), null, bare("BX", MANAGER)).results.valuation.bridge;
    statement.preferredStock = madeUp(2_500);
    statement.convertiblePreferredShares = { value: 21_400_000, source: { kind: "derived", formula: "Made up for the test" } };
    const { defaults, results } = run(company, null, bare("BX", MANAGER));
    const b = results.valuation.bridge;
    expect(b.preferred).toBe(0);
    expect(b.shares).toBeCloseTo(before.shares! + 21_400_000, 0);
    expect(defaults.notes.join(" ")).toMatch(/The preferred \(2,500m\) is a mandatory convertible: it is counted as the 21.4m common shares it converts into, not deducted/);
  });
});

describe("fallbacks and gaps", () => {
  it("falls back to the base balance sheet's debt and cash, and to the common shares, with notes", () => {
    const company = bxCompany();
    const statement = latestOf(company);
    delete statement.corporateDebt;
    delete statement.corporateCash;
    delete statement.exchangeableUnits;
    const { defaults, results } = run(company, null, bare("BX", MANAGER));
    expect(results.valuation.bridge.corporateDebt).toBe(12_576_587_000);
    expect(results.valuation.bridge.corporateCash).toBe(2_631_241_000);
    expect(results.valuation.bridge.shares).toBe(783_183_010);
    expect(defaults.notes.join(" ")).toMatch(/may include consolidated funds' borrowings/);
    expect(defaults.notes.join(" ")).toMatch(/Corporate cash is cash and equivalents as the base balance sheet gives it/);
  });

  it("values nothing, and says so, with no parts lines", () => {
    const company = { ...bxCompany(), sector: undefined };
    const { defaults, results } = run(company, quoteAt("BX", 150), bare("BX", MANAGER));
    expect(defaults.notes).toContain("The filings give no segment lines yet: there are no parts to value.");
    const performance = results.valuation.parts.find((p) => p.id === "performanceFees")!;
    expect(performance.value).toBeNull();
    expect(results.valuation.complete).toBe(false);
    expect(partsSpec.outputChecks(results, quoteAt("BX", 150)).find((c) => c.id === "partsValued")!.ok).toBe(false);
    expect(results.grid).toBeNull();
  });
});

describe("the filing check, comparables and memo", () => {
  const company = bxCompany();
  it("reads the 13 figures from the last fiscal year", () => {
    expect(PARTS_FILING_FIGURES).toHaveLength(13);
    const read = Object.fromEntries(PARTS_FILING_FIGURES.map((f) => [f.id, f.read(company)?.value ?? null]));
    expect(read).toMatchObject({
      sumOfSegments: 5_737_537_000,
      segmentEarningsTotal: 5_737_537_000,
      reconciledTo: 7_171_646_000,
      netIncomeToCommon: 3_019_214_000,
      dilutedShares: 780_215_856,
      dilutedEps: 3.87,
      totalAssets: 47_708_975_000,
      totalEquity: 8_665_526_000,
      accruedPerformanceFees: 6_742_522_000,
      balanceSheetInvestments: 14_050_876_000,
      listedHoldings: null,
      insuranceFloat: null,
      sharesOutstanding: 783_183_010,
    });
    expect(partsSegmentFigures(company).map((f) => [f.id, f.value!.value])).toEqual([
      ["segment:realEstate", 2_211_279_000],
      ["segment:privateEquity", 1_875_834_000],
      ["segment:creditAndInsurance", 1_397_350_000],
      ["segment:multiAssetInvesting", 253_074_000],
    ]);
  });

  it("gives its own comparables figures at a price", () => {
    const figures = partsSpec.peerFigures(company, 150);
    expect(figures.priceToFre!).toBeCloseTo(150 / (5_737_537_000 / 1_228_769_322), 9);
    expect(figures.dividendYield!).toBeCloseTo(4.69 / 150, 12);
    expect(partsSpec.compsMultiples.map((m) => m.id)).toEqual(["priceToFre", "priceEarnings", "priceToBook", "dividendYield"]);
  });

  it("writes a memo fact for each part, the bridge, the cross-check, the LBO and each peer multiple", () => {
    const { results } = run(company, quoteAt("BX", 150), bare("BX", MANAGER));
    const facts = partsSpec.memoFacts(results, company, quoteAt("BX", 150));
    const groups = new Set(facts.map((f) => f.group));
    expect([...groups]).toEqual(["Valuation", "Parts", "Bridge", "Cross-check", "Fee business LBO", "Assumptions"]);
    expect(facts.find((f) => f.label === "Real Estate")!.value).toBe("$37,995 million");
    expect(facts.find((f) => f.label === "Real Estate: how it is valued")!.value).toMatch(/^32% of the sum: Fee-related earnings, FY 2025 \$2,211 million × 17\.18x/);
    expect(facts.find((f) => f.label === "Net accrued performance fees: how it is valued")!.value).toMatch(/× 70%/);
    expect(partsSpec.shareFigures(company, results, quoteAt("BX", 150)).priceEarnings!).toBeCloseTo(150 / 3.87, 9);
  });
});

describe("part notes", () => {
  it("never repeat the part's label, which the page shows beside them (KKR's segment is named for its measure)", () => {
    const kkrLike = withOwnedInsurer();
    latestOf(kkrLike).segments[0]!.name = "Asset Management: fee-related earnings";
    const cases = [
      run(bxCompany(), null, bare("BX", MANAGER)),
      run(kkrLike, null, bare("KKR", MANAGER)),
      run(conglomerate(), null, bare("BRK-B", "Multi-Sector Holdings")),
    ];
    for (const { defaults, results } of cases) {
      for (const part of results.valuation.parts) {
        const note = results.partNotes[part.id]!;
        expect(note.startsWith(part.label)).toBe(false);
        expect(note).not.toMatch(/earnings's|fee-related earnings\W+fee-related earnings/i);
      }
      for (const note of defaults.notes) expect(note).not.toMatch(/^(.+?): \1/);
    }
    expect(cases[1]!.results.partNotes.realEstate).toMatch(/^Fee-related earnings, from the segment note, on the median multiple of them the other alternative managers' saved prices imply/);
    expect(cases[1]!.results.partNotes.insurance).toMatch(/^An annuity and life insurer: valued on its book excluding AOCI/);
    expect(cases[2]!.results.partNotes.bnsf).toMatch(/^On EV\/EBITDA against railroads, less its own debt/);
  });
});

describe("memo facts", () => {
  const fact = (facts: { label: string; value: string }[], label: string) => facts.find((f) => f.label === label)!.value;

  it("write amounts with thousands separators, as the app's formatters do", () => {
    const company = conglomerate();
    (latestOf(company) as Record<string, unknown>).listedHoldings = madeUp(1_000_000);
    const { results } = run(company, quoteAt("BRK-B", 500), bare("BRK-B", "Multi-Sector Holdings"));
    const facts = partsSpec.memoFacts(results, company, quoteAt("BRK-B", 500));
    expect(results.valuation.bridge.sumOfParts).toBeGreaterThan(1e12);
    expect(fact(facts, "Sum of the parts")).toMatch(/^\$1,\d{3},\d{3} million$/);
    expect(fact(facts, "Listed equities")).toMatch(/^\$\d{3},\d{3} million$/);
    expect(fact(facts, "Listed equities: how it is valued")).toMatch(/^\d+% of the sum: Listed equity holdings at market, FY 2025 \$1,000,000 million, less \$189,000 million tax on the gain\.$/);
    expect(fact(facts, "Shares")).toBe("2,150.0m");
    expect(partsSpec.outputChecks(results, null).find((c) => c.id === "shares")!.message).toBe("The value is spread over 2,150.0m shares.");
  });

  it("say a bridge line of zero is none, and why, instead of printing a zero", () => {
    const brk = conglomerate();
    const congl = run(brk, quoteAt("BRK-B", 500), bare("BRK-B", "Multi-Sector Holdings")).results;
    const brkFacts = partsSpec.memoFacts(congl, brk, null);
    expect(fact(brkFacts, "Corporate cash")).toBe("None: the cash and Treasuries are a part of their own, so no cash is added twice");
    expect(fact(brkFacts, "Preferred")).toBe("None: no preferred stock is filed");
    expect(fact(brkFacts, "Noncontrolling interests")).toBe("$5,000 million");
    const bx = run(bxCompany(), quoteAt("BX", 150), bare("BX", MANAGER)).results;
    const bxFacts = partsSpec.memoFacts(bx, bxCompany(), null);
    expect(fact(bxFacts, "Preferred")).toBe("None: no preferred stock is filed");
    expect(fact(bxFacts, "Noncontrolling interests")).toMatch(/^None: the segment measures exclude the consolidated funds' outside investors/);
    for (const f of [...brkFacts, ...bxFacts]) expect(f.value).not.toMatch(/\$0(\.00)?(m|bn)?\b/);
  });
});

describe("the company's own shares for book per share", () => {
  it("reads the parts' common line where the base count takes in the exchangeable units' class (Ares's cover page)", () => {
    const company = bxCompany();
    const statement = latestOf(company);
    const common = (statement.sharesOutstanding as SourcedValue).value;
    const units = (statement.exchangeableUnits as SourcedValue).value;
    const sheet = company.annual.balanceSheets.at(-1)!;
    const equity = sheet.totalStockholdersEquity!.value;
    const before = run(company, quoteAt("BX", 150), bare("BX", MANAGER)).results;
    expect(before.own.bookPerShare!).toBeCloseTo(equity / sheet.sharesOutstanding!.value, 9);
    sheet.sharesOutstanding = madeUp((common + units + 30_000) / M);
    const after = run(company, quoteAt("BX", 150), bare("BX", MANAGER)).results;
    expect(after.own.bookPerShare!).toBeCloseTo(equity / common, 9);
    expect(after.crossCheck.own.priceToBook!).toBeCloseTo(150 / (equity / common), 9);
    // The value per share is the parts' own count either way: common shares plus units, never the units twice.
    expect(after.valuation.bridge.shares).toBe(common + units);
    expect(after.headline.perShare).toBe(before.headline.perShare);
    (sheet as unknown as Record<string, unknown>).sharesOutstanding = null;
    expect(run(company, null, bare("BX", MANAGER)).results.own.bookPerShare!).toBeCloseTo(equity / common, 9);
  });
});

describe("earnings per share for P/E", () => {
  it("takes diluted EPS as filed, else net income to common over the diluted shares, else over the company's own common shares", () => {
    const company = bxCompany();
    const filed = run(company, quoteAt("BX", 150), bare("BX", MANAGER)).results.own;
    expect(filed.earningsPerShare).toBe(3.87);
    expect(filed.earningsPerShareBasis).toBe("Diluted earnings per share, as filed");
    const incomes = [...company.annual.incomeStatements, ...company.quarterly.incomeStatements, ...(company.ltm.incomeStatement ? [company.ltm.incomeStatement] : [])] as unknown as Record<string, unknown>[];
    for (const income of incomes) income.epsDiluted = null;
    const weighted = run(company, quoteAt("BX", 150), bare("BX", MANAGER)).results.own;
    expect(weighted.earningsPerShare!).toBeCloseTo(3_019_214_000 / 780_215_856, 9);
    expect(weighted.earningsPerShareBasis).toMatch(/diluted weighted-average shares/);
    for (const income of incomes) income.weightedAverageSharesOutDiluted = null;
    const { results } = run(company, quoteAt("BX", 150), bare("BX", MANAGER));
    const common = company.annual.balanceSheets.at(-1)!.sharesOutstanding!.value;
    expect(results.own.earningsPerShare!).toBeCloseTo(3_019_214_000 / common, 9);
    expect(results.own.earningsPerShareBasis).toMatch(/own common shares at the period end \(no diluted earnings per share or weighted share count is tagged\)/);
    expect(results.crossCheck.own.priceEarnings!).toBeCloseTo(150 / (3_019_214_000 / common), 9);
    expect(partsSpec.shareFigures(company, results, quoteAt("BX", 150)).priceEarnings!).toBeCloseTo(150 / (3_019_214_000 / common), 9);
  });
});
