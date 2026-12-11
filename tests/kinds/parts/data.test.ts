import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import { sectorOf, type SectorStatement } from "@/data/sector";
import { PARTS_LINES } from "@/data/sector/parts";
import { partsLines, PARTS_RULES, segmentRules, segmentsOf, withStatedLines } from "@/data/mapping/sector/parts";
import { ruleValues, sectorTag, type SupplementFiling } from "@/data/mapping/applySupplements";
import { PARTS_SEGMENTS, PARTS_SUPPLEMENTS, segmentLine } from "@/data/mapping/sectorSupplements/parts";
import type { InstanceFact } from "@/data/providers/edgar/instance";
import { partsGates, PARTS_BASE_GATES } from "../../../scripts/universe/kindGates/parts";

const MEMBERS = ["BX", "KKR", "APO", "ARES", "BRK-B"];
const M = 1e6;

const SEGMENT = "us-gaap:StatementBusinessSegmentsAxis";
const OPERATING = { "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember" };
const PRODUCT = "srt:ProductOrServiceAxis";
const CLASS = "us-gaap:StatementClassOfStockAxis";

const reported = (value: number, tag: string): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, end: "2025-12-31" } });
const context = { derived: (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } }) };

const fact = (concept: string, value: number, dimensions: Record<string, string> = {}, unit = "USD", end = "2025-12-31", start?: string): InstanceFact => ({
  concept,
  value,
  unit,
  end,
  ...(start ? { start } : {}),
  decimals: "-3",
  dimensions,
});
const year = (concept: string, value: number, dimensions: Record<string, string> = {}): InstanceFact => fact(concept, value, dimensions, "USD", "2025-12-31", "2025-01-01");
const filing = (facts: InstanceFact[]): SupplementFiling => ({ accession: "0000000000-26-000001", form: "10-K", filed: "2026-02-27", facts });
const rule = (ticker: string, line: string, index = 0) => {
  const found = PARTS_SUPPLEMENTS.filter((r) => r.ticker === ticker && r.line === `sector:${line}`)[index];
  if (!found) throw new Error(`no ${ticker} ${line} rule`);
  return found;
};
const only = (values: Map<string, { value: number }>): number => {
  expect(values.size).toBe(1);
  return [...values.values()][0]!.value;
};

const snapshot = (ticker: string): CompanyFinancials =>
  (JSON.parse(readFileSync(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials }).financials;
const lastYear = (company: CompanyFinancials): SectorStatement<"parts"> => sectorOf(company.sector, "parts")!.annual.at(-1)!;
const accessionOf = (company: CompanyFinancials, value: SourcedValue | null | undefined): string | null =>
  value?.source.kind === "reported" ? (company.filings[value.source.filing]?.accession ?? null) : null;
const segment = (statement: SectorStatement<"parts">, id: string) => statement.segments.find((s) => s.id === id)!;

describe("parts supplements: cited rules", () => {
  it("cite a filing (an accession) and read a parts line, a segment figure or a helper of a member", () => {
    const lines = new Set<string>(PARTS_LINES);
    for (const r of PARTS_SUPPLEMENTS) {
      expect(MEMBERS, r.ticker).toContain(r.ticker);
      expect(r.why, `${r.ticker} ${r.line}`).toMatch(/\d{10}-\d{2}-\d{6}/);
      const name = r.line.replace(/^sector:/, "");
      const ok = lines.has(name) || name.startsWith("_") || PARTS_SEGMENTS[r.ticker]!.some((s) => name.startsWith(`segment_${s.id}_`));
      expect(ok, `${r.ticker} ${name}`).toBe(true);
    }
    // Every member's segments, its segment total and its shares are read by a rule or a standard tag.
    for (const ticker of MEMBERS) {
      expect(PARTS_SEGMENTS[ticker]!.length, ticker).toBeGreaterThan(1);
      expect(PARTS_SUPPLEMENTS.some((r) => r.ticker === ticker && r.line === "sector:segmentEarningsTotal"), ticker).toBe(true);
    }
  });

  it("reads Blackstone's fee-related earnings by segment, in the operating segments' column (FY2025: 5,737.5m)", () => {
    const facts = [
      year("bx:FeeRelatedEarnings", 2_211_279_000, { ...OPERATING, [SEGMENT]: "bx:RealEstateSegmentMember" }),
      year("bx:FeeRelatedEarnings", 1_875_834_000, { ...OPERATING, [SEGMENT]: "bx:PrivateEquitySegmentMember" }),
      year("bx:FeeRelatedEarnings", 1_397_350_000, { ...OPERATING, [SEGMENT]: "bx:CreditAndInsuranceMember" }),
      year("bx:FeeRelatedEarnings", 253_074_000, { ...OPERATING, [SEGMENT]: "bx:MultiAssetsInvestingMember" }),
      year("bx:FeeRelatedEarnings", 5_737_537_000, OPERATING),
      // The same segment without the operating segments' column is another table's: not read.
      year("bx:FeeRelatedEarnings", 1, { [SEGMENT]: "bx:RealEstateSegmentMember" }),
    ];
    const ids = ["realEstate", "privateEquity", "creditInsurance", "multiAsset"];
    const values = ids.map((id) => only(ruleValues(rule("BX", segmentLine(id, "earnings")), filing(facts))));
    expect(values).toEqual([2_211_279_000, 1_875_834_000, 1_397_350_000, 253_074_000]);
    expect(only(ruleValues(rule("BX", "segmentEarningsTotal"), filing(facts)))).toBe(5_737_537_000);
    expect(values.reduce((a, b) => a + b, 0)).toBe(5_737_537_000);
  });

  it("reads Blackstone's net accrued performance allocations, own investments and shares and units", () => {
    const facts = [
      fact("us-gaap:Investments", 12_980_356_000, { "us-gaap:InvestmentTypeAxis": "bx:AccruedPerformanceAllocationsMember" }),
      fact("us-gaap:EmployeeRelatedLiabilitiesCurrentAndNoncurrent", 6_411_389_000),
      fact("us-gaap:Investments", 6_546_190_000, { "us-gaap:InvestmentTypeAxis": "bx:PartnershipInvestmentsMember" }),
      fact("us-gaap:Investments", 7_145_029_000, { "us-gaap:InvestmentTypeAxis": "bx:InvestmentAssetOtherMember" }),
      fact("us-gaap:Investments", 359_657_000, { "bx:InvestmentsIssuerAxis": "bx:CorporateTreasuryInvestmentsMember" }),
      fact("us-gaap:Investments", 5_180_879_000, { "bx:InvestmentsIssuerAxis": "bx:ConsolidatedBlackstoneFundsMember" }),
      fact("bx:CommonStockEligibleForDividendsAndDistributions", 783_183_010, {}, "shares"),
      fact("bx:PartnershipUnitsEligibleForDividendsAndDistributions", 445_586_312, { [CLASS]: "bx:ParticipatingPartnershipUnitsMember" }, "shares"),
    ];
    expect(only(ruleValues(rule("BX", "accruedPerformanceFees"), filing(facts)))).toBe(12_980_356_000 - 6_411_389_000);
    expect(only(ruleValues(rule("BX", "balanceSheetInvestments"), filing(facts)))).toBe(14_050_876_000);
    expect(only(ruleValues(rule("BX", "sharesOutstanding"), filing(facts)))).toBe(783_183_010);
    expect(only(ruleValues(rule("BX", "exchangeableUnits"), filing(facts)))).toBe(445_586_312);
  });

  it("deducts Blackstone's tax receivable agreements' liability with its senior notes (FY2025 12,318.7m + 2,076.2m)", () => {
    const notes = fact("us-gaap:DebtInstrumentCarryingAmount", 12_318_653_000, { "us-gaap:LongtermDebtTypeAxis": "us-gaap:SeniorNotesMember" });
    const tra = fact("bx:DueToCertainNonControllingInterestHoldersInConnectionWithTaxReceivableAgreements", 2_076_205_000);
    expect(only(ruleValues(rule("BX", "corporateDebt"), filing([notes, tra])))).toBe(12_318_653_000 + 2_076_205_000);
    // Without the liability filed, no debt is read rather than the notes alone.
    expect(ruleValues(rule("BX", "corporateDebt"), filing([notes])).size).toBe(0);
    expect(rule("BX", "corporateDebt").why).toMatch(/tax receivable agreements \(2,076.2m/);
  });

  it("reads Blackstone's debt for 2021 and 2022, whose 10-Ks tag the senior notes without a member, as the debt note's total + the TRA liability, only to 2022", () => {
    const early = PARTS_SUPPLEMENTS.filter((r) => r.ticker === "BX" && r.line === "sector:corporateDebt")[1]!;
    expect(early.through).toBe("2022-12-31");
    const notes = fact("us-gaap:DebtInstrumentCarryingAmount", 10_899_584_000);
    const member = fact("us-gaap:DebtInstrumentCarryingAmount", 1, { "us-gaap:LongtermDebtTypeAxis": "us-gaap:SeniorNotesMember" });
    const tra = fact("bx:DueToCertainNonControllingInterestHoldersInConnectionWithTaxReceivableAgreements", 1_602_933_000);
    expect(only(ruleValues(early, filing([notes, member, tra])))).toBe(10_899_584_000 + 1_602_933_000);
    expect(ruleValues(early, filing([notes])).size).toBe(0);
  });

  it("reads Ares's mandatory convertible as its shares outstanding and its maximum conversion rate (30m x 0.3260 = 9.78m)", () => {
    const series = { [CLASS]: "ares:SeriesBMandatoryConvertiblePreferredStockMember" };
    const facts = [
      fact("us-gaap:PreferredStockSharesOutstanding", 30_000_000, series, "shares"),
      fact("us-gaap:PreferredStockConvertibleConversionRatio", 0.2717, { ...series, "srt:RangeAxis": "srt:MinimumMember" }, "pure"),
      fact("us-gaap:PreferredStockConvertibleConversionRatio", 0.326, { ...series, "srt:RangeAxis": "srt:MaximumMember" }, "pure"),
    ];
    const outstanding = only(ruleValues(rule("ARES", "_convertiblePreferredOutstanding"), filing(facts)));
    const rate = only(ruleValues(rule("ARES", "_convertiblePreferredRate"), filing(facts)));
    expect([outstanding, rate]).toEqual([30_000_000, 0.326]);
    const lines = partsLines(
      { _convertiblePreferredOutstanding: reported(outstanding, "PreferredStockSharesOutstanding"), _convertiblePreferredRate: reported(rate, "PreferredStockConvertibleConversionRatio") },
      context,
    );
    expect(lines.convertiblePreferredShares!.value).toBeCloseTo(9_780_000, 0);
  });

  it("adds up Athene's preferred stock by series as its 10-K states it (2,283m at 2025-12-31), and carries it to the latest quarter", () => {
    const fy = withStatedLines("APO", "2025-12-31", {}, context).lines.ownedInsurerPreferred!;
    expect(fy.value).toBe(2_283 * M);
    expect((fy.source as { formula: string }).formula).toMatch(/^Series A 863m \+ Series B 345m \+ Series D 575m \+ Series E 500m, as stated at 2025-12-31 \(0001527469-26-000013\)$/);
    expect(withStatedLines("APO", "2026-09-30", {}, context).lines.ownedInsurerPreferred).toBeUndefined();
  });

  it("turns Berkshire's filed deferred tax on unrealized appreciation into a rate on the listed gain at the same date (48,411m ÷ 212,389m)", () => {
    const lines = partsLines(
      {
        listedGainDeferredTax: reported(48_411 * M, "DeferredTaxLiabilitiesUnrealizedGainsLossesOnAvailableForSaleSecuritiesAndOtherComprehensiveIncome"),
        listedHoldings: reported(297_778 * M, "EquitySecuritiesFvNi"),
        listedHoldingsCost: reported(85_389 * M, "EquitySecuritiesFvNiCost"),
      },
      context,
    );
    expect(lines.listedGainTaxRate!.value).toBeCloseTo(48_411 / (297_778 - 85_389), 12);
    // A rate already carried from the annual report is kept, not worked again against a later date's holdings.
    const carried = partsLines(
      { listedGainTaxRate: context.derived(0.2279, "As at 2025-12-31"), listedGainDeferredTax: reported(48_411 * M, "x"), listedHoldings: reported(335_515 * M, "x"), listedHoldingsCost: reported(108_462 * M, "x") },
      context,
    );
    expect(carried.listedGainTaxRate!.value).toBe(0.2279);
    const tagged = fact("brka:DeferredTaxLiabilitiesUnrealizedGainsLossesOnAvailableForSaleSecuritiesAndOtherComprehensiveIncome", 48_411 * M);
    expect(only(ruleValues(rule("BRK-B", "listedGainDeferredTax"), filing([tagged])))).toBe(48_411 * M);
  });

  it("takes Berkshire's float as its MD&A states it at the date stated, over the float worked from the tagged lines", () => {
    const fy = withStatedLines("BRK-B", "2025-12-31", { insuranceFloat: reported(164_455 * M, "x") }, context).lines.insuranceFloat!;
    expect(fy.value).toBe(176_000 * M);
    expect((fy.source as { formula: string }).formula).toMatch(/\$176 billion at December 31, 2025.*0001193125-26-083899.*the lines tagged give 164,455m$/);
    expect(withStatedLines("BRK-B", "2026-09-30", {}, context).lines.insuranceFloat!.value).toBe(178_500 * M);
    expect(withStatedLines("BRK-B", "2025-06-30", { insuranceFloat: reported(160_000 * M, "x") }, context).lines.insuranceFloat!.value).toBe(160_000 * M);
  });

  it("sources a stated figure as read from the filing's text when the filing is the company's own (banker item b)", () => {
    const base = { annual: [], quarterly: [], ltm: null, filings: [{ accession: "0000950170-24-019719", form: "10-K", filed: "2024-02-26" }, { accession: "0001193125-26-083899", form: "10-K", filed: "2026-02-28" }] };
    const float = withStatedLines("BRK-B", "2025-12-31", { insuranceFloat: reported(164_455 * M, "x") }, { ...context, base } as never).lines.insuranceFloat!;
    expect(float.value).toBe(176_000 * M);
    expect(float.source).toEqual({
      kind: "reported",
      taxonomy: "filing",
      tag: 'text: "Float was approximately $176 billion at December 31, 2025, $171 billion at December 31, 2024 and $169 billion at December 31, 2023."',
      filing: 1,
      end: "2025-12-31",
      note: "is the filing's text, as it states the figure at 2025-12-31; the lines tagged give 164,455m",
    });
    // A filing not among the company's own leaves it derived, with the passage in its formula.
    expect(withStatedLines("BRK-B", "2026-09-30", {}, { ...context, base } as never).lines.insuranceFloat!.source.kind).toBe("derived");
  });

  it("takes Berkshire's stated float for every year an annual report states it (2021 147bn, 2022 164bn from the FY2023 10-K; 2023 169bn, 2024 171bn from the FY2025 10-K)", () => {
    const stated = { "2021-12-31": [147, "0000950170-24-019719"], "2022-12-31": [164, "0000950170-24-019719"], "2023-12-31": [169, "0001193125-26-083899"], "2024-12-31": [171, "0001193125-26-083899"] } as const;
    for (const [date, [billions, accession]] of Object.entries(stated)) {
      const float = withStatedLines("BRK-B", date, { insuranceFloat: reported(158_900 * M, "x") }, context).lines.insuranceFloat!;
      expect(float.value, date).toBe(billions * 1e9);
      expect((float.source as { formula: string }).formula, date).toMatch(new RegExp(`\\$${billions} billion at December 31, ${date.slice(0, 4)}.*${accession}.*the lines tagged give 158,900m$`));
    }
  });

  it("averages Berkshire's net underwriting earnings over the three years to a year-end the MD&A states (2023-2025: 7,235.3m)", () => {
    const fy = withStatedLines("BRK-B", "2025-12-31", {}, context).lines.underwritingEarnings!;
    expect(fy.value).toBeCloseTo(((7_258 + 9_020 + 5_428) / 3) * M, 0);
    expect((fy.source as { formula: string }).formula).toMatch(/^Average of net underwriting earnings 2025 7,258m, 2024 9,020m, 2023 5,428m/);
    expect(withStatedLines("BRK-B", "2024-12-31", {}, context).lines.underwritingEarnings).toBeUndefined();
  });

  it("takes KKR's mandatory convertible as the shares its filings state it converts into (20.8m at 2025-12-31, 21.4m at 2026-09-30)", () => {
    expect(withStatedLines("KKR", "2025-12-31", {}, context).lines.convertiblePreferredShares!.value).toBe(20_800_000);
    const q3 = withStatedLines("KKR", "2026-09-30", {}, context).lines.convertiblePreferredShares!;
    expect(q3.value).toBe(21_400_000);
    expect((q3.source as { formula: string }).formula).toMatch(/21.4 million shares.*0001404912-26-000034/);
    expect(withStatedLines("APO", "2026-09-30", {}, context).lines.convertiblePreferredShares).toBeUndefined();
  });

  it("reads Blackstone's net realized performance revenues in the operating segments' column (FY2025 2,815.5m − 1,090.6m)", () => {
    const facts = [year("bx:PerformanceRevenueRealized", 2_815_529_000, OPERATING), year("bx:RealizedPerformanceCompensation", 1_090_595_000, OPERATING)];
    expect(only(ruleValues(rule("BX", "realizedPerformanceFees"), filing(facts)))).toBe(2_815_529_000 - 1_090_595_000);
  });

  it("splits KKR's Asset Management into fee-related earnings and the rest of its operating earnings (834.7m)", () => {
    const am = { ...OPERATING, [SEGMENT]: "kkr:AssetManagementSegmentMember" };
    const facts = [year("kkr:OperatingIncomeLossNetOfTaxAndNoncontrollingInterest", 4_548_984_000, am), year("kkr:FeeRelatedIncomeLoss", 3_714_313_000, am)];
    expect(only(ruleValues(rule("KKR", segmentLine("assetManagementFre", "earnings")), filing(facts)))).toBe(3_714_313_000);
    expect(only(ruleValues(rule("KKR", segmentLine("assetManagementRealized", "earnings")), filing(facts)))).toBe(834_671_000);
  });

  it("reads KKR's investments with the consolidated VIEs' and the VIEs' own, for the bridge (FY2025 127,948.3m and 108,001.5m)", () => {
    const amSh = { [SEGMENT]: "kkr:AssetManagementAndStrategicHoldingsSegmentsMember" };
    const vie = { "srt:ConsolidatedEntitiesAxis": "us-gaap:VariableInterestEntityPrimaryBeneficiaryMember", ...amSh };
    const facts = [fact("us-gaap:Investments", 127_948_305_000, amSh), fact("us-gaap:Investments", 108_001_498_000, vie)];
    expect(only(ruleValues(rule("KKR", "investmentsConsolidated"), filing(facts)))).toBe(127_948_305_000);
    expect(only(ruleValues(rule("KKR", "investmentsOfConsolidatedFunds"), filing(facts)))).toBe(108_001_498_000);
    expect(only(ruleValues(rule("KKR", "balanceSheetInvestments"), filing(facts)))).toBe(127_948_305_000 - 108_001_498_000);
  });

  it("reads Ares's economic shares (Class A + non-voting) and its AOG units (one Class C share each)", () => {
    const facts = [
      fact("us-gaap:CommonStockSharesOutstanding", 218_465_429, { [CLASS]: "us-gaap:CommonClassAMember" }, "shares"),
      fact("us-gaap:CommonStockSharesOutstanding", 3_489_911, { [CLASS]: "us-gaap:NonvotingCommonStockMember" }, "shares"),
      fact("us-gaap:CommonStockSharesOutstanding", 105_079_121, { [CLASS]: "us-gaap:CommonClassCMember" }, "shares"),
      fact("us-gaap:CommonStockSharesOutstanding", 1000, { [CLASS]: "us-gaap:CommonClassBMember" }, "shares"),
    ];
    expect(only(ruleValues(rule("ARES", "sharesOutstanding"), filing(facts)))).toBe(221_955_340);
    expect(only(ruleValues(rule("ARES", "exchangeableUnits"), filing(facts)))).toBe(105_079_121);
  });

  it("reads BHE's debt as the railroad, utilities and energy group's less BNSF's, under either spelling of BNSF's member", () => {
    const rue = { [PRODUCT]: "brka:RailroadUtilitiesAndEnergyMember" };
    const bnsf = (member: string) => ({ "srt:ConsolidatedEntitiesAxis": "srt:SubsidiariesMember", ...rue, "dei:LegalEntityAxis": member });
    const tenK = [
      fact("us-gaap:DebtAndCapitalLeaseObligations", 83_318 * M, rue),
      fact("us-gaap:DebtAndCapitalLeaseObligations", 24_062 * M, bnsf("brka:BurlingtonNorthernSantaFeAndSubsidiariesMember")),
    ];
    const tenQ = [
      fact("us-gaap:DebtAndCapitalLeaseObligations", 85_016 * M, rue, "USD", "2026-09-30"),
      fact("us-gaap:DebtAndCapitalLeaseObligations", 23_527 * M, bnsf("brka:BurlingtonNorthernSantaFeLLCAndSubsidiariesMember"), "USD", "2026-09-30"),
    ];
    const bhe = PARTS_SUPPLEMENTS.filter((r) => r.ticker === "BRK-B" && r.line === "sector:segment_bhe_debt");
    expect(bhe).toHaveLength(2);
    expect(bhe.map((r) => ruleValues(r, filing(tenK)).get("|2025-12-31")?.value ?? null)).toEqual([59_256 * M, null]);
    expect(bhe.map((r) => ruleValues(r, filing(tenQ)).get("|2026-09-30")?.value ?? null)).toEqual([null, 61_489 * M]);
    expect(only(ruleValues(rule("BRK-B", segmentLine("bnsf", "debt")), filing(tenQ)))).toBe(23_527 * M);
  });
});

describe("parts lines: the mapping", () => {
  it("nets KKR's stated gross accrued carry of the carry pool, and takes the gross out of its own investments (FY2025 4,189.5m and 9,881.8m)", () => {
    const fy = withStatedLines("KKR", "2025-12-31", { balanceSheetInvestments: reported(19_946_807_000, "Investments"), accruedPerformanceFees: null }, context);
    // 7,948 + 1,817 + 300 = 10,065m gross (10-K MD&A fund tables) − 5,875.527m payable to the carry pool.
    expect(fy.lines.accruedPerformanceFees!.value).toBeCloseTo(10_065 * M - 5_875_527_000, 0);
    expect(fy.lines.balanceSheetInvestments!.value).toBeCloseTo(19_946_807_000 - 10_065 * M, 0);
    expect(fy.lines.accruedPerformanceFees!.source).toMatchObject({ kind: "derived" });
    expect((fy.lines.accruedPerformanceFees!.source as { formula: string }).formula).toMatch(/Private Equity 7,948m \+ Real Assets 1,817m \+ Credit and Liquid Strategies 300m.*carry pool 5,875.5m.*0001404912-26-000007/);
    const q3 = withStatedLines("KKR", "2026-09-30", { balanceSheetInvestments: reported(23_915_700_000, "Investments") }, context);
    expect(q3.lines.accruedPerformanceFees!.value).toBeCloseTo(9_605 * M - 6_977_207_000, 0);
    expect(q3.lines.balanceSheetInvestments!.value).toBeCloseTo(23_915_700_000 - 9_605 * M, 0);
    // A date with no stated gross: the investments still hold the carry, so they are left empty and the date is named.
    const q1 = withStatedLines("KKR", "2026-03-31", { balanceSheetInvestments: reported(22_000 * M, "Investments") }, context);
    expect(q1.lines.balanceSheetInvestments).toBeNull();
    expect(q1.unsplit).toEqual(["2026-03-31"]);
    // Another manager's lines are left as read.
    const bx = withStatedLines("BX", "2025-12-31", { balanceSheetInvestments: reported(14_050 * M, "Investments") }, context);
    expect(bx.lines.balanceSheetInvestments!.value).toBe(14_050 * M);
    expect(bx.unsplit).toEqual([]);
  });

  it("gives every parts line a rule under its own sector tag first, and each segment figure its own", () => {
    for (const line of PARTS_LINES) {
      const found = PARTS_RULES.find((r) => r.line === line);
      expect(found, line).toBeDefined();
      expect(found!.candidates[0]!.tag).toBe(sectorTag(line));
    }
    const rules = segmentRules(PARTS_SEGMENTS["BRK-B"]!);
    expect(rules.find((r) => r.line === "segment_bnsf_debt")?.statement).toBe("balance");
    expect(rules.find((r) => r.line === "segment_bnsf_interestExpense")?.additive).toBe(true);
    expect(rules.some((r) => r.line === "segment_insurance_debt")).toBe(false);
  });

  it("counts Berkshire's shares in Class B equivalents (Class A × 1,500 + Class B)", () => {
    const out = partsLines({ _classAShares: reported(515_835, "a"), _classBShares: reported(1_383_582_639, "b"), sharesOutstanding: reported(1, "x") }, context);
    expect(out.sharesOutstanding?.value).toBe(2_157_335_139);
    expect(out.sharesOutstanding?.source.kind).toBe("derived");
  });

  it("lists the layout's segments with their role, and only the figures the layout reads", () => {
    const lines = { [segmentLine("bnsf", "earnings")]: reported(7_175 * M, "e"), [segmentLine("bnsf", "debt")]: reported(24_062 * M, "d") };
    const out = segmentsOf(PARTS_SEGMENTS["BRK-B"]!, lines);
    const bnsf = out.find((s) => s.id === "bnsf")!;
    expect(bnsf.role).toBe("rail");
    expect(bnsf.debt?.value).toBe(24_062 * M);
    expect(bnsf.interestExpense).toBeNull();
    expect("debt" in out.find((s) => s.id === "mclane")!).toBe(false);
  });
});

describe("parts: saved members", () => {
  it("Blackstone FY2025: fee-related earnings by segment, read from its 10-K, add up to the note's 5,737.5m", () => {
    const company = snapshot("BX");
    const fy = lastYear(company);
    expect(fy.date).toBe("2025-12-31");
    const expected: Record<string, number> = { privateEquity: 1_875_834_000, realEstate: 2_211_279_000, creditInsurance: 1_397_350_000, multiAsset: 253_074_000 };
    for (const [id, value] of Object.entries(expected)) {
      const earnings = segment(fy, id).earnings;
      expect(earnings?.value, id).toBe(value);
      expect(earnings?.source.kind === "reported" && earnings.source.tag, id).toMatch(/^bx:FeeRelatedEarnings \[ConsolidationItemsAxis = OperatingSegmentsMember/);
      expect(accessionOf(company, earnings), id).toBe("0001193125-26-082531");
    }
    expect(fy.segmentEarningsTotal?.value).toBe(5_737_537_000);
    expect(fy.segments.reduce((sum, s) => sum + s.earnings!.value, 0)).toBe(5_737_537_000);
    expect(fy.exchangeableUnits?.value).toBe(445_586_312);
  });

  it("Berkshire FY2025: segments with interest, depreciation and debt, listed holdings at market and cost, cash and Treasuries, float", () => {
    const company = snapshot("BRK-B");
    const fy = lastYear(company);
    const bnsf = segment(fy, "bnsf");
    expect([bnsf.earnings?.value, bnsf.interestExpense?.value, bnsf.depreciation?.value, bnsf.debt?.value]).toEqual([7_175 * M, 1_098 * M, 2_722 * M, 24_062 * M]);
    expect(segment(fy, "bhe").debt?.value).toBe(59_256 * M);
    expect(segment(fy, "insurance").role).toBe("insurance");
    expect(fy.segments.reduce((sum, s) => sum + s.earnings!.value, 0)).toBe(51_714 * M);
    expect(fy.listedHoldings?.value).toBe(297_778 * M);
    expect(fy.listedHoldingsCost?.value).toBe(85_389 * M);
    expect(fy.cashAndTreasuries?.value).toBe(369_153 * M);
    // The float as the 10-K states it ($176 billion), read from its text; the tagged lines give 164,455m, named in the note.
    expect(fy.insuranceFloat?.value).toBe(176_000 * M);
    expect(fy.insuranceFloat!.source).toMatchObject({ kind: "reported", tag: expect.stringMatching(/^text: "Float was approximately \$176 billion/) });
    expect((fy.insuranceFloat!.source as { note: string }).note).toMatch(/the lines tagged give 164,455m$/);
    expect(fy.listedGainTaxRate?.value).toBeCloseTo(48_411 / (297_778 - 85_389), 12);
    expect(fy.underwritingEarnings?.value).toBeCloseTo(((7_258 + 9_020 + 5_428) / 3) * M, 0);
    expect(fy.insuranceOtherInvestments?.value).toBe(37_794 * M);
    expect(fy.sharesOutstanding?.value).toBe(2_157_335_139);
    // The year-end balance as the latest filing states it: the 10-K's, or the 10-Q's comparative column.
    expect(accessionOf(company, fy.listedHoldings)).toMatch(/^0001193125-26-(083899|452412)$/);
    expect(accessionOf(company, bnsf.earnings)).toBe("0001193125-26-083899");
  });

  it("Apollo's owned insurer: Athene's book excluding AOCI from Athene Holding's own filings (FY2025 23,133m; 2026-09-30 20,454m)", () => {
    const r = rule("APO", "ownedInsurerBook");
    expect(r.from).toEqual({ cik: "0001527469", name: "Athene Holding", relation: "subsidiary" });
    expect(r.why).toMatch(/0001527469-26-000013/);
    const values = ruleValues(
      r,
      filing([
        fact("us-gaap:StockholdersEquity", 20_492 * M),
        fact("us-gaap:AccumulatedOtherComprehensiveIncomeLossNetOfTax", -2_641 * M),
        fact("us-gaap:AccumulatedOtherComprehensiveIncomeLossNetOfTax", -112 * M, { "srt:ConsolidatedEntitiesAxis": "srt:AffiliatedEntityMember" }),
        fact("us-gaap:MinorityInterest", 15_146 * M),
      ]),
    );
    expect(only(values)).toBe(23_133 * M);
    const company = snapshot("APO");
    const block = sectorOf(company.sector, "parts")!;
    expect(block.annual.at(-1)!.ownedInsurerBook?.value).toBe(23_133 * M);
    expect(block.ltm?.ownedInsurerBook?.value).toBe(20_454 * M);
    const source = block.ltm?.ownedInsurerBook?.source;
    expect(source?.kind === "reported" && company.filings[source.filing]).toMatchObject({ accession: "0001527469-26-000085", cik: "0001527469" });
    expect(source?.kind === "reported" && source.note).toMatch(/Athene Holding, a subsidiary that files its own reports/);
  });

  it("every saved member passes the parts gates, but for KKR's Global Atlantic book, which no filing states (its investments bridge is a review driver, not a gate)", () => {
    expect(PARTS_BASE_GATES).toContain("traceable");
    const expected: Record<string, string[]> = { KKR: ["partsMetrics"] };
    for (const ticker of MEMBERS) {
      const gates = partsGates(snapshot(ticker));
      expect(Object.keys(gates).sort(), ticker).toEqual(["partsMetrics", "partsReconcile", "partsShares", "partsTraceable"]);
      const failed = Object.entries(gates).filter(([, g]) => !g.pass).map(([name]) => name);
      expect(failed, ticker).toEqual(expected[ticker] ?? []);
    }
    expect(JSON.stringify(partsGates(snapshot("KKR")).partsMetrics)).toMatch(/ownedInsurerBook/);
  });

  it("fails the reconciliation where a segment's earnings stray from the note's total by more than 0.5%", () => {
    const company = snapshot("BX");
    const block = sectorOf(company.sector, "parts")!;
    const fy = block.annual.at(-1)!;
    const changed = { ...fy, segments: fy.segments.map((s, i) => (i === 0 ? { ...s, earnings: reported(s.earnings!.value + 100 * M, "x") } : s)) };
    const broken: CompanyFinancials = { ...company, sector: { ...block, annual: [...block.annual.slice(0, -1), changed] } };
    const gate = partsGates(broken).partsReconcile!;
    expect(gate.pass).toBe(false);
    expect(JSON.stringify(gate)).toMatch(/FY2025: segments 5,838m against the total 5,738m/);
  });
});
