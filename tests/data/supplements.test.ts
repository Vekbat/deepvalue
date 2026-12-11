import { describe, expect, it } from "vitest";
import { applySupplements, ruleValues, type SupplementFiling } from "@/data/mapping/applySupplements";
import { buildCompanyFinancials, type CompanyFactsJson, type RawFact } from "@/data/mapping/build";
import { joinStubs } from "@/data/mapping/successions";
import { SUPPLEMENTS, supplementsFor, type SupplementRule } from "@/data/mapping/supplements";
import type { CompanyIdentity } from "@/data/model";
import type { InstanceFact } from "@/data/providers/edgar/instance";
import manifest from "@/data/universe/manifest.json";

/**
 * A made-up company whose company facts lack a share-class count and state a partial D&A, and made-up filing
 * instances that carry the rest, to check how the registry's rules are applied.
 */

const identity: CompanyIdentity = {
  ticker: "TEST",
  cik: "0000000001",
  name: "Test Company",
  sic: "3711",
  sicDescription: null,
  exchange: "NYSE",
  fiscalYearEnd: "1231",
};

const K25 = { accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY" };
const K24 = { accn: "0000000001-25-000001", form: "10-K", filed: "2025-02-15", fy: 2024, fp: "FY" };
const Q3 = { accn: "0000000001-25-000013", form: "10-Q", filed: "2025-11-01", fy: 2025, fp: "Q3" };

const M = 1_000_000;
const row = (filing: typeof K25, start: string | undefined, end: string, val: number): RawFact => ({ ...(start ? { start } : {}), end, val, ...filing });

function companyFacts(): CompanyFactsJson {
  // Amounts below are in millions, as filings state them.
  const usd = (rows: RawFact[]) => ({ units: { USD: rows.map((r) => ({ ...r, val: r.val * M })) } });
  return {
    facts: {
      "us-gaap": {
        Revenues: usd([row(K24, "2024-01-01", "2024-12-31", 1000), row(K25, "2025-01-01", "2025-12-31", 1200), row(Q3, "2025-01-01", "2025-09-30", 880)]),
        NetIncomeLoss: usd([row(K24, "2024-01-01", "2024-12-31", 100), row(K25, "2025-01-01", "2025-12-31", 120), row(Q3, "2025-01-01", "2025-09-30", 85)]),
        OperatingIncomeLoss: usd([row(K24, "2024-01-01", "2024-12-31", 150), row(K25, "2025-01-01", "2025-12-31", 170)]),
        // The company facts' D&A leaves out the amortization of acquired intangibles in 2025, and has 2024 right.
        DepreciationDepletionAndAmortization: usd([row(K24, "2024-01-01", "2024-12-31", 55), row(K25, "2025-01-01", "2025-12-31", 60), row(Q3, "2025-01-01", "2025-09-30", 45)]),
        EarningsPerShareDiluted: { units: { "USD/shares": [row(K24, "2024-01-01", "2024-12-31", 2.0)] } },
        WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: [row(K24, "2024-01-01", "2024-12-31", 50 * M)] } },
        Assets: usd([row(K24, undefined, "2024-12-31", 2000), row(K25, undefined, "2025-12-31", 2200)]),
        Liabilities: usd([row(K24, undefined, "2024-12-31", 1200), row(K25, undefined, "2025-12-31", 1300)]),
        LiabilitiesAndStockholdersEquity: usd([row(K24, undefined, "2024-12-31", 2000), row(K25, undefined, "2025-12-31", 2200)]),
        StockholdersEquity: usd([row(K24, undefined, "2024-12-31", 800), row(K25, undefined, "2025-12-31", 900)]),
        // Consolidated borrowings, the finance arm's included.
        LongTermDebt: usd([row(K25, undefined, "2025-12-31", 900)]),
        NetCashProvidedByUsedInOperatingActivities: usd([row(K24, "2024-01-01", "2024-12-31", 140), row(K25, "2025-01-01", "2025-12-31", 160)]),
      },
    },
  };
}

const fact = (concept: string, start: string | undefined, end: string, value: number, unit: string, dimensions: Record<string, string> = {}): InstanceFact => ({
  concept,
  value: unit === "USD" ? value * M : value,
  unit,
  ...(start ? { start } : {}),
  end,
  decimals: "-6",
  dimensions,
});

const CLASS_A = { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassAMember" };
const INDUSTRIAL = { "us-gaap:StatementBusinessSegmentsAxis": "test:IndustrialMember" };
const OPERATING = { "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember" };

const filings: SupplementFiling[] = [
  {
    accession: K25.accn,
    form: "10-K",
    filed: K25.filed,
    facts: [
      fact("us-gaap:EarningsPerShareDiluted", "2025-01-01", "2025-12-31", 2.4, "USD/shares", CLASS_A),
      fact("us-gaap:EarningsPerShareDiluted", "2024-01-01", "2024-12-31", 2.0, "USD/shares", CLASS_A),
      fact("us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding", "2025-01-01", "2025-12-31", 50 * M, "shares", CLASS_A),
      fact("us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding", "2025-01-01", "2025-12-31", 5 * M, "shares", { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassBMember" }),
      fact("us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding", "2024-01-01", "2024-12-31", 49 * M, "shares", CLASS_A),
      fact("us-gaap:OtherDepreciationAndAmortization", "2025-01-01", "2025-12-31", 60, "USD"),
      fact("test:AmortizationOfAcquiredIntangibles", "2025-01-01", "2025-12-31", 20, "USD"),
      fact("us-gaap:OtherDepreciationAndAmortization", "2024-01-01", "2024-12-31", 40, "USD"),
      fact("test:AmortizationOfAcquiredIntangibles", "2024-01-01", "2024-12-31", 15, "USD"),
      // The industrial business's debt; the same concept for the finance arm must not be read.
      fact("us-gaap:DebtCurrent", undefined, "2025-12-31", 30, "USD", INDUSTRIAL),
      fact("us-gaap:LongTermDebtNoncurrent", undefined, "2025-12-31", 270, "USD", { ...INDUSTRIAL, ...OPERATING }),
      fact("us-gaap:LongTermDebtNoncurrent", undefined, "2025-12-31", 600, "USD", { "us-gaap:StatementBusinessSegmentsAxis": "test:FinanceMember" }),
    ],
  },
  {
    accession: Q3.accn,
    form: "10-Q",
    filed: Q3.filed,
    facts: [
      fact("us-gaap:OtherDepreciationAndAmortization", "2025-01-01", "2025-09-30", 45, "USD"),
      fact("test:AmortizationOfAcquiredIntangibles", "2025-01-01", "2025-09-30", 15, "USD"),
    ],
  },
];

const rule = (overrides: Partial<SupplementRule> & Pick<SupplementRule, "line" | "read">): SupplementRule => ({
  ticker: "TEST",
  combine: "one",
  mode: "fill",
  label: "a test figure",
  why: "Shown by the test.",
  ...overrides,
});

const build = (facts: CompanyFactsJson) => buildCompanyFinancials({ identity, facts, retrievedAt: "2026-12-07T00:00:00.000Z" });

describe("applying the filing supplements", () => {
  it("fills a share-class count only where the line is missing, with a source naming the filing, concept and dimension", () => {
    const rules = [rule({ line: "weightedAverageSharesOutDiluted", read: [{ concept: "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding", dimensions: CLASS_A }], label: "Class A common stock" })];
    const { facts, applied } = applySupplements(companyFacts(), rules, filings);
    expect(applied[0]!.periods).toEqual(["2025-01-01..2025-12-31"]);
    const company = build(facts);
    const [y2024, y2025] = company.annual.incomeStatements;
    // 2024 was in the company facts (50, as filed then) and is left alone; 2025 (missing) is filled; class B is not read.
    expect(y2024!.weightedAverageSharesOutDiluted).toMatchObject({ value: 50 * M, source: { kind: "reported", taxonomy: "us-gaap", tag: "WeightedAverageNumberOfDilutedSharesOutstanding" } });
    const filled = y2025!.weightedAverageSharesOutDiluted!;
    expect(filled.value).toBe(50 * M);
    expect(filled.source).toMatchObject({
      kind: "reported",
      taxonomy: "filing",
      tag: "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding [StatementClassOfStockAxis = CommonClassAMember]",
      start: "2025-01-01",
      end: "2025-12-31",
    });
    expect(filled.source.kind === "reported" && filled.source.note).toContain("Class A common stock");
    expect(filled.source.kind === "reported" && company.filings[filled.source.filing]).toMatchObject({ accession: K25.accn, form: "10-K" });
  });

  it("replaces a wrong figure with the parts summed, so the fourth quarter is worked out from like figures", () => {
    const rules = [
      rule({
        line: "depreciationAndAmortization",
        read: [{ concept: "us-gaap:OtherDepreciationAndAmortization" }, { concept: "test:AmortizationOfAcquiredIntangibles" }],
        combine: "sum",
        mode: "replace",
      }),
    ];
    const { facts, applied } = applySupplements(companyFacts(), rules, filings);
    expect(applied[0]!.periods).toEqual(["2025-01-01..2025-12-31", "2025-01-01..2025-09-30"]);
    // 2024 already matches (40 + 15 = 55): left as the company facts state it.
    expect(applied[0]!.alreadyRight).toEqual(["2024-01-01..2024-12-31"]);
    const company = build(facts);
    const cash = company.annual.cashFlowStatements;
    expect(cash[0]!.depreciationAndAmortization).toMatchObject({ value: 55 * M, source: { taxonomy: "us-gaap", tag: "DepreciationDepletionAndAmortization" } });
    expect(cash[1]!.depreciationAndAmortization).toMatchObject({
      value: 80 * M,
      source: { taxonomy: "filing", tag: "us-gaap:OtherDepreciationAndAmortization + test:AmortizationOfAcquiredIntangibles" },
    });
    const q4 = company.quarterly.cashFlowStatements.find((s) => s.date === "2025-12-31");
    expect(q4?.depreciationAndAmortization?.value).toBe((80 - 60) * M);
  });

  it("never overrides a figure that already matches the filings", () => {
    const rules = [rule({ line: "epsDiluted", read: [{ concept: "us-gaap:EarningsPerShareDiluted", dimensions: CLASS_A }], mode: "replace" })];
    const { facts, applied } = applySupplements(companyFacts(), rules, filings);
    expect(applied[0]!.alreadyRight).toEqual(["2024-01-01..2024-12-31"]);
    expect(applied[0]!.periods).toEqual(["2025-01-01..2025-12-31"]);
    expect(build(facts).annual.incomeStatements[0]!.epsDiluted).toMatchObject({ value: 2.0, source: { taxonomy: "us-gaap" } });
  });

  it("reads the industrial business's debt and not the finance arm's, replacing the consolidated total", () => {
    const rules: SupplementRule[] = [
      rule({ line: "shortTermDebt", read: [{ concept: "us-gaap:DebtCurrent", dimensions: INDUSTRIAL, mayAlsoCarry: OPERATING }], mode: "replace" }),
      rule({ line: "longTermDebt", read: [{ concept: "us-gaap:LongTermDebtNoncurrent", dimensions: INDUSTRIAL, mayAlsoCarry: OPERATING }], mode: "replace" }),
    ];
    const before = build(companyFacts()).annual.balanceSheets[1]!;
    expect(before.totalDebt?.value).toBe(900 * M);
    const { facts } = applySupplements(companyFacts(), rules, filings);
    const sheet = build(facts).annual.balanceSheets[1]!;
    expect(sheet.shortTermDebt?.value).toBe(30 * M);
    expect(sheet.longTermDebt?.value).toBe(270 * M);
    expect(sheet.totalDebt?.value).toBe(300 * M);
  });

  it("sets a line to 0 only when a total is made up in full of other lines", () => {
    const liabilities = (parts: number[]): SupplementFiling => ({
      accession: K25.accn,
      form: "10-K",
      filed: K25.filed,
      facts: [
        fact("us-gaap:Liabilities", undefined, "2025-12-31", 100, "USD", INDUSTRIAL),
        fact("us-gaap:LiabilitiesCurrent", undefined, "2025-12-31", parts[0]!, "USD", INDUSTRIAL),
        fact("us-gaap:OtherLiabilitiesNoncurrent", undefined, "2025-12-31", parts[1]!, "USD", INDUSTRIAL),
      ],
    });
    const none = rule({
      line: "longTermDebt",
      combine: "none",
      mode: "replace",
      read: ["us-gaap:Liabilities", "us-gaap:LiabilitiesCurrent", "us-gaap:OtherLiabilitiesNoncurrent"].map((concept) => ({ concept, dimensions: INDUSTRIAL })),
    });
    const whole = applySupplements(companyFacts(), [none], [liabilities([60, 40])]);
    expect(build(whole.facts).annual.balanceSheets[1]!.longTermDebt?.value).toBe(0);
    // 20 of the liabilities are on a line not named: it may be debt, so nothing is supplied.
    const short = applySupplements(companyFacts(), [none], [liabilities([60, 20])]);
    expect(short.applied).toEqual([]);
  });

  it("reads another registrant's filings only for a rule that names it, saying whether it is a subsidiary or a spun-off business", () => {
    const other: SupplementFiling = {
      cik: "0000000002",
      accession: "0000000002-26-000001",
      form: "10-K",
      filed: "2026-03-01",
      facts: [fact("test:BookValueExcludingAoci", undefined, "2025-12-31", 25, "USD")],
    };
    const read = [{ concept: "test:BookValueExcludingAoci" }];
    const label = "book value excluding AOCI";
    const subsidiary = rule({ line: "sector:ownedInsurerBook", read, label, from: { cik: "0000000002", name: "Owned Life", relation: "subsidiary" } });
    const spunOff = rule({ line: "sector:ownedInsurerBook", read, label, from: { cik: "0000000002", name: "Owned Life" } });
    const own = rule({ line: "sector:ownedInsurerBook", read, label });
    const rowOf = (r: SupplementRule): RawFact | undefined =>
      applySupplements(companyFacts(), [r], [...filings, other]).facts.facts["us-gaap"]?.DeepValueSector_ownedInsurerBook?.units?.USD?.[0];
    expect(rowOf(subsidiary)).toMatchObject({
      val: 25 * M,
      end: "2025-12-31",
      accn: other.accession,
      cik: "0000000002",
      note: "is the figure of Owned Life, a subsidiary that files its own reports, from Owned Life's own XBRL: book value excluding AOCI",
    });
    // The spin-off wording is as before.
    expect(rowOf(spunOff)?.note).toBe("is Owned Life's figure for the business before it was spun off, from Owned Life's own XBRL: book value excluding AOCI");
    // The company's own filings do not state the figure, and a rule without "from" never reads another registrant's.
    expect(rowOf(own)).toBeUndefined();
  });

  it("keeps the precise statement of a figure a filing also states rounded, and nothing where two statements conflict", () => {
    const stated = (first: [number, string], second: [number, string]): SupplementFiling => ({
      accession: K25.accn,
      form: "10-K",
      filed: K25.filed,
      // A summary in billions (2.0bn, decimals -8) before the note's figure in millions (2,035m), as Apollo's 10-K.
      facts: [first, second].map(([value, decimals]) => ({ ...fact("test:ProfitSharingPayable", undefined, "2025-12-31", value, "USD"), decimals })),
    });
    const payable = rule({ line: "sector:accruedPerformanceFees", read: [{ concept: "test:ProfitSharingPayable" }] });
    const value = (filing: SupplementFiling): number | undefined => ruleValues(payable, filing).get("|2025-12-31")?.value;
    expect(value(stated([2000, "-8"], [2035, "-6"]))).toBe(2035 * M);
    expect(value(stated([2035, "-6"], [2000, "-8"]))).toBe(2035 * M);
    expect(value(stated([2035, "-6"], [2035, "-3"]))).toBe(2035 * M);
    // Two figures to the million that differ, or a rounded one too far from the precise one, conflict.
    expect(value(stated([2000, "-6"], [2035, "-6"]))).toBeUndefined();
    expect(value(stated([2100, "-8"], [2035, "-6"]))).toBeUndefined();
  });

  it("leaves the input facts as they were", () => {
    const input = companyFacts();
    const copy = JSON.parse(JSON.stringify(input)) as CompanyFactsJson;
    applySupplements(input, [rule({ line: "depreciationAndAmortization", read: [{ concept: "us-gaap:OtherDepreciationAndAmortization" }], mode: "replace" })], filings);
    expect(input).toEqual(copy);
  });
});

describe("the registry", () => {
  it("cites, for every rule, the filing that shows it", () => {
    for (const entry of SUPPLEMENTS) {
      expect(entry.why, `${entry.ticker} ${entry.line}`).toMatch(/\d{10}-\d{2}-\d{6}/);
      expect(entry.label.length).toBeGreaterThan(5);
      expect(entry.read.length).toBeGreaterThan(0);
    }
  });

  it("has no rule for a featured company but those named here, each replacing a figure checked against its 10-K", () => {
    const featured = (manifest.entries as { ticker: string; featured?: boolean }[]).filter((entry) => entry.featured).map((entry) => entry.ticker);
    expect(featured).toHaveLength(25);
    // Disney's company facts carry total segment operating income as OperatingIncomeLoss (the fifth review, item 2).
    // Caterpillar tags its current portion of long-term debt, and all its debt in its 10-Qs, only by segment (the S6
    // banker review): 43,330m at 2025-12-31 against its 10-K, 45,201m at 2026-09-30 against its 10-Q.
    // Caterpillar also splits its restructuring costs by type, long-lived asset impairments apart (round 3b): a line no
    // company facts carry, so filled, not replaced.
    const allowed: Record<string, string[]> = { DIS: ["operatingIncome"], CAT: ["shortTermDebt", "longTermDebt", "restructuringWriteDowns"] };
    const filled = new Set(["restructuringWriteDowns", "restructuringWriteDownsInImpairment"]);
    for (const ticker of featured) {
      const rules = supplementsFor(ticker);
      expect(rules.map((rule) => rule.line), ticker).toEqual(allowed[ticker] ?? []);
      for (const rule of rules) expect(rule.mode, ticker).toBe(filled.has(rule.line) ? "fill" : "replace");
    }
  });
});

describe("joining a predecessor's and a successor's stubs", () => {
  const stub = (tag: string, unit: string, start: string, end: string, val: number, accn = "0000000002-26-000001"): [string, string, RawFact] => [
    tag,
    unit,
    { start, end, val, accn, form: "10-K", filed: "2026-02-25", fy: 2025, fp: "FY" },
  ];
  const facts = (rows: [string, string, RawFact][]): CompanyFactsJson => {
    const gaap: CompanyFactsJson["facts"][string] = {};
    for (const [tag, unit, fact] of rows) ((gaap[tag] ??= { units: {} }).units![unit] ??= []).push(fact);
    return { facts: { "us-gaap": gaap } };
  };
  const join = { predecessorEnd: "2025-08-06", successorStart: "2025-08-08", predecessor: "Old Co", successor: "New Co" };

  it("adds amounts, averages share counts by days, and joins only stubs one filing prints side by side", () => {
    const { facts: out, joined } = joinStubs(
      facts([
        stub("Revenues", "USD", "2025-01-01", "2025-08-06", 16_622),
        stub("Revenues", "USD", "2025-08-08", "2025-12-31", 12_269),
        stub("WeightedAverageNumberOfDilutedSharesOutstanding", "shares", "2025-01-01", "2025-08-06", 674),
        stub("WeightedAverageNumberOfDilutedSharesOutstanding", "shares", "2025-08-08", "2025-12-31", 1_102),
        // A successor stub from another filing is not joined to this one.
        stub("NetIncomeLoss", "USD", "2025-01-01", "2025-08-06", -35),
        stub("NetIncomeLoss", "USD", "2025-08-08", "2025-12-31", -586, "0000000002-26-000099"),
      ]),
      join,
    );
    expect(joined).toBe(2);
    const year = (tag: string, unit: string) => out.facts["us-gaap"]![tag]!.units![unit]!.find((row) => row.start === "2025-01-01" && row.end === "2025-12-31");
    expect(year("Revenues", "USD")).toMatchObject({ val: 28_891, accn: "0000000002-26-000001" });
    expect(year("Revenues", "USD")!.note).toContain("Old Co");
    expect(year("WeightedAverageNumberOfDilutedSharesOutstanding", "shares")!.val).toBe(Math.round((674 * 218 + 1_102 * 146) / 364));
    expect(year("NetIncomeLoss", "USD")).toBeUndefined();
  });
});

describe("a current portion larger than the long-term total it is tagged with", () => {
  it("is not turned into negative long-term debt", () => {
    const facts = companyFacts();
    facts.facts["us-gaap"]!.LongTermDebtCurrent = { units: { USD: [row(K25, undefined, "2025-12-31", 1000 * M)] } };
    const sheet = build(facts).annual.balanceSheets[1]!;
    expect(sheet.longTermDebt?.value ?? 0).toBeGreaterThanOrEqual(0);
    expect(sheet.totalDebt?.value ?? 0).toBeGreaterThanOrEqual(0);
  });
});
