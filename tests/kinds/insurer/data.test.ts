import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import { INSURER_LINES } from "@/data/sector/insurer";
import { sectorOf, type SectorStatement } from "@/data/sector";
import {
  CLAIMS_INSIDE_POLICY_BENEFITS,
  DERIVED_ONLY,
  INSURER_RULES,
  insurerFamily,
  insurerLines,
  issuedLessTreasury,
  ltmDividendsFallback,
  NO_COMBINED_RATIO,
  NO_COMBINED_RATIO_FAMILY,
  noCombinedRatioReason,
  type InsurerFamily,
  type InsurerPeriod,
} from "@/data/mapping/sector/insurer";
import { ruleValues, type SupplementFiling } from "@/data/mapping/applySupplements";
import { INSURER_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/insurer";
import type { InstanceFact } from "@/data/providers/edgar/instance";
import { insurerGates, INSURER_BASE_GATES, workedCombinedRatio } from "../../../scripts/universe/kindGates/insurer";

const MEMBERS = "ACGL AFL AIG AIZ ALL AMP CB CINF EG GL HIG L MET PFG PGR PRU TRV WRB".split(" ");
const M = 1e6;

const reported = (value: number, tag: string): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, end: "2025-12-31" } });
const context = { derived: (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } }) };
const FY = { date: "2025-12-31", period: "FY" as const, fiscalYear: 2025 };
const LTM = { date: "2026-09-30", period: "LTM" as const, fiscalYear: 2026 };
interface Base {
  netIncome?: number;
  diluted?: number;
  equity?: number;
  shares?: number;
  cash?: number;
}
const period = (lines: Record<string, number>, base: Base = {}, family: InsurerFamily = "pc", header: InsurerPeriod["header"] = FY): InsurerPeriod => ({
  header,
  lines: Object.fromEntries(Object.entries(lines).map(([line, value]) => [line, reported(value, line)])),
  family,
  income: {
    netIncome: base.netIncome === undefined ? null : reported(base.netIncome, "NetIncomeLoss"),
    weightedAverageSharesOutDiluted: base.diluted === undefined ? null : reported(base.diluted, "WeightedAverageNumberOfDilutedSharesOutstanding"),
  },
  balance: {
    totalStockholdersEquity: base.equity === undefined ? null : reported(base.equity, "StockholdersEquity"),
    sharesOutstanding: base.shares === undefined ? null : reported(base.shares, "dei"),
    cashAndCashEquivalents: base.cash === undefined ? null : reported(base.cash, "CashAndCashEquivalentsAtCarryingValue"),
  },
});
const formula = (value: SourcedValue | null): string => (value?.source.kind === "derived" ? value.source.formula : "");

const fact = (concept: string, value: number, dimensions: Record<string, string> = {}, unit = "USD", end = "2025-12-31", start?: string): InstanceFact => ({
  concept,
  value,
  unit,
  end,
  ...(start ? { start } : {}),
  decimals: "-6",
  dimensions,
});
const year = (concept: string, value: number, dimensions: Record<string, string> = {}, unit = "USD"): InstanceFact => fact(concept, value, dimensions, unit, "2025-12-31", "2025-01-01");
const filing = (facts: InstanceFact[]): SupplementFiling => ({ accession: "0000000000-26-000001", form: "10-K", filed: "2026-02-20", facts });
const rule = (ticker: string, line: string) => {
  const found = INSURER_SUPPLEMENTS.find((r) => r.ticker === ticker && r.line === `sector:${line}`);
  if (!found) throw new Error(`no ${ticker} ${line} rule`);
  return found;
};
const only = (values: Map<string, { value: number }>): number => {
  expect(values.size).toBe(1);
  return [...values.values()][0]!.value;
};

const snapshot = (ticker: string): CompanyFinancials =>
  (JSON.parse(readFileSync(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials }).financials;

describe("insurer families", () => {
  it("map the universe's groups to the underwriting and the other families", () => {
    expect(insurerFamily("Property & Casualty Insurance")).toBe("pc");
    expect(insurerFamily("Reinsurance")).toBe("reinsurer");
    expect(insurerFamily("Multi-line Insurance")).toBe("multiline");
    expect(insurerFamily("Life & Health Insurance")).toBe("life");
    expect(insurerFamily("Asset Management & Custody Banks")).toBe("assetManager");
  });
});

describe("insurer lines: derivations", () => {
  it("works out underwriting expenses and the combined ratio from claims, acquisition costs and other expenses", () => {
    // Progressive FY2025 before its policyholder credit and fees: (53,959 + 6,096 + 11,329) ÷ 81,661 = 87.4%.
    const out = insurerLines(period({ premiumsEarned: 81661 * M, claimsIncurred: 53959 * M, acquisitionCosts: 6096 * M, otherUnderwritingExpense: 11329 * M }), context);
    expect(out.underwritingExpenses?.value).toBe(17425 * M);
    expect(out.combinedRatio!.value).toBeCloseTo((53959 + 17425) / 81661, 10);
    expect(formula(out.combinedRatio)).toBe("(Claims 53,959m + underwriting expenses 17,425m) ÷ premiums earned 81,661m = 87.4%");
  });

  it("adds a filer's own underwriting charge and nets the fees it sets against its expenses (Progressive)", () => {
    const lines = { premiumsEarned: 81661 * M, claimsIncurred: 53959 * M, acquisitionCosts: 6096 * M, otherUnderwritingExpense: 11329 * M };
    const out = insurerLines(period({ ...lines, _underwritingCharges: 1224 * M, _underwritingFeesNetted: 1196 * M }), context);
    expect(out.underwritingExpenses?.value).toBe((6096 + 11329 + 1224 - 1196) * M);
    expect(formula(out.underwritingExpenses)).toContain("fees netted against expenses");
    expect(out.combinedRatio!.value).toBeCloseTo(0.8745, 4);
  });

  it("keeps a tagged combined ratio for a year, derives the twelve months' always, and gives none to a life insurer or a noted company", () => {
    const lines = { premiumsEarned: 100 * M, claimsIncurred: 60 * M, acquisitionCosts: 20 * M, otherUnderwritingExpense: 10 * M, combinedRatio: 0.9 };
    const tagged = insurerLines(period(lines), context);
    expect(tagged.combinedRatio?.source.kind).toBe("reported");
    const ltm = insurerLines(period(lines, {}, "pc", LTM), context);
    expect(ltm.combinedRatio?.source.kind).toBe("derived");
    expect(insurerLines(period(lines, {}, "life"), context).combinedRatio).toBeNull();
    expect(insurerLines(period(lines, {}, "assetManager"), context).combinedRatio).toBeNull();
    expect(insurerLines({ ...period(lines, {}, "multiline"), noCombinedRatio: true }, context).combinedRatio).toBeNull();
    expect(Object.keys(NO_COMBINED_RATIO).sort()).toEqual(["AIZ", "L"]);
    expect(NO_COMBINED_RATIO.L).toMatch(/CNA/);
  });

  it("gives the reason a combined ratio is left empty: the company's note, else its family's (life, Ameriprise)", () => {
    expect(noCombinedRatioReason("L", "multiline")).toMatch(/CNA/);
    expect(noCombinedRatioReason("AFL", "life")).toMatch(/^A life insurer's benefits/);
    expect(noCombinedRatioReason("AMP", "assetManager")).toMatch(/^Ameriprise earns mostly/);
    for (const [ticker, family] of [["PGR", "pc"], ["EG", "reinsurer"], ["AIG", "multiline"]] as const) expect(noCombinedRatioReason(ticker, family), ticker).toBeNull();
    expect(Object.keys(NO_COMBINED_RATIO_FAMILY).sort()).toEqual(["assetManager", "life"]);
  });

  it("replaces a general expense tag that does not fit inside the filer's one underwriting line (Cincinnati)", () => {
    // Cincinnati FY2025: underwriting, acquisition and insurance expenses 2,924m; acquisition costs 1,851m; its
    // OtherCostAndExpenseOperating of 34m is a non-insurance line.
    const out = insurerLines(period({ underwritingExpenses: 2924 * M, acquisitionCosts: 1851 * M, otherUnderwritingExpense: 34 * M }), context);
    expect(out.underwritingExpenses?.source.kind).toBe("reported");
    expect(out.otherUnderwritingExpense?.value).toBe(1073 * M);
    const none = insurerLines(period({ underwritingExpenses: 3614 * M, otherUnderwritingExpense: 4018 * M }), context);
    expect(none.otherUnderwritingExpense).toBeNull();
  });

  it("adds policy benefits tagged apart to the claims, and takes premiums and claims by line where no total is tagged", () => {
    const out = insurerLines(period({ claimsIncurred: 30 * M, _policyBenefits: 5 * M }), context);
    expect(out.claimsIncurred?.value).toBe(35 * M);
    // Allstate's third quarter of 2026: premiums tagged only by line.
    const byLine = insurerLines(period({ _premiumsByLine: (15856 + 136) * M, _claimsByLine: 9943 * M }), context);
    expect(byLine.premiumsEarned?.value).toBe(15992 * M);
    expect(byLine.claimsIncurred?.value).toBe(9943 * M);
  });

  it("works out investments from investments and cash, and reserves from loss reserves and future policy benefits", () => {
    const out = insurerLines(period({ _investmentsAndCash: 100 * M, _lossReserves: 30 * M, _futurePolicyBenefits: 50 * M }, { cash: 4 * M }), context);
    expect(out.investments?.value).toBe(96 * M);
    expect(out.reserves?.value).toBe(80 * M);
    expect(formula(out.reserves)).toMatch(/future policy benefits/);
    const combined = insurerLines(period({ _lossReserves: 30 * M, _futurePolicyBenefits: 50 * M, _benefitsAndClaims: 85 * M }), context);
    expect(combined.reserves?.value).toBe(85 * M);
    expect(insurerLines(period({ _lossReserves: 30 * M }), context).reserves?.value).toBe(30 * M);
  });

  it("takes the future policy benefits alone where the unpaid claims sit inside them (MetLife; Aflac from its restated 2022 balances)", () => {
    // MetLife FY2025: future policy benefits 208,855m; unpaid claims 17,130m, of which 8.3bn inside the future policy
    // benefits and 8.8bn inside other policy-related balances (10-K 0001099219-26-000013, note 4).
    const lines = { _lossReserves: 17130 * M, _futurePolicyBenefits: 208855 * M };
    const inside = insurerLines({ ...period(lines, {}, "life"), claimsInsideBenefits: true }, context);
    expect(inside.reserves?.value).toBe(208855 * M);
    expect(inside.reserves?.source.kind).toBe("reported");
    expect(insurerLines(period(lines, {}, "life"), context).reserves?.value).toBe((208855 + 17130) * M);
    // A filer's one line for both still stands where it tags one.
    expect(insurerLines({ ...period({ ...lines, _benefitsAndClaims: 230000 * M }, {}, "life"), claimsInsideBenefits: true }, context).reserves?.value).toBe(230000 * M);
    expect(Object.keys(CLAIMS_INSIDE_POLICY_BENEFITS).sort()).toEqual(["AFL", "MET"]);
    expect(CLAIMS_INSIDE_POLICY_BENEFITS.MET!.from).toBeNull();
    expect(CLAIMS_INSIDE_POLICY_BENEFITS.AFL!.from).toBe("2022-12-31");
    for (const rule of Object.values(CLAIMS_INSIDE_POLICY_BENEFITS)) expect(rule.why).toMatch(/\d{10}-\d{2}-\d{6}/);
  });

  it("nets preferred stock from equity and preferred dividends from net income, and takes AOCI out of book value", () => {
    const out = insurerLines(period({ preferredStock: 2 * M, _preferredDividends: 1 * M, aoci: -5 * M }, { netIncome: 10 * M, equity: 50 * M }), context);
    expect(out.netIncomeToCommon?.value).toBe(9 * M);
    expect(out.commonEquity?.value).toBe(48 * M);
    expect(out.bookValueExcludingAoci?.value).toBe(53 * M);
    const none = insurerLines(period({ aoci: 3 * M }, { netIncome: 10 * M, equity: 50 * M }), context);
    expect(none.preferredStock?.value).toBe(0);
    expect(none.netIncomeToCommon?.value).toBe(10 * M);
    expect(none.bookValueExcludingAoci?.value).toBe(47 * M);
  });

  it("takes MetLife's preferred at its liquidation value where par is nil and shares are outstanding", () => {
    const out = insurerLines(period({ preferredStock: 0, _preferredShares: 24.57 * M, _preferredLiquidation: 2905 * M }, { equity: 28398 * M }), context);
    expect(out.preferredStock?.value).toBe(2905 * M);
    expect(out.commonEquity?.value).toBe((28398 - 2905) * M);
  });

  it("works out shares as issued less treasury where the filer tags its issued count as outstanding", () => {
    // Everest at 31 December 2024: 74.3m tagged outstanding, 31.3m in treasury, diluted shares 42.7m for the year.
    const eg = insurerLines(period({ sharesOutstanding: 74.3 * M, _treasuryShares: 31.3 * M }, { diluted: 42.7 * M }), context);
    expect(eg.sharesOutstanding?.value).toBeCloseTo(43.0 * M, -3);
    expect(formula(eg.sharesOutstanding)).toMatch(/treasury/);
    // Hartford at 31 December 2025: no count outstanding tagged; 326.96m issued, 50.04m in treasury.
    const hig = insurerLines(period({ _sharesIssued: 326.960228 * M, _treasuryShares: 50.036826 * M }, { diluted: 285 * M }), context);
    expect(hig.sharesOutstanding?.value).toBe(326960228 - 50036826);
    // Berkley tags its count outstanding as issued, with more in treasury: left alone.
    const wrb = insurerLines(period({ sharesOutstanding: 377.155799 * M, _sharesIssued: 377.155799 * M, _treasuryShares: 416.36601 * M }, { diluted: 380 * M }), context);
    expect(wrb.sharesOutstanding?.value).toBe(377155799);
    expect(issuedLessTreasury(100, 120, null)).toBeNull();
    expect(issuedLessTreasury(100, 20, 50)).toBeNull();
    expect(issuedLessTreasury(100, 20, 79)).toBe(80);
  });

  it("keeps discontinued operations only for a fiscal year or the twelve months with a result", () => {
    const tag = "IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity";
    expect(INSURER_RULES.find((r) => r.line === "discontinuedOperations")!.candidates.map((c) => c.tag).slice(1)).toEqual([tag, "IncomeLossFromDiscontinuedOperationsNetOfTax"]);
    // Allstate 2021: a 3,612m loss on selling its life business.
    expect(insurerLines(period({ discontinuedOperations: -3612 * M }), context).discontinuedOperations?.value).toBe(-3612 * M);
    expect(insurerLines(period({ discontinuedOperations: 61 * M }, {}, "pc", LTM), context).discontinuedOperations?.value).toBe(61 * M);
    // A nil figure, none, or a quarter's (restated into earlier quarters by later 10-Qs): no line at all.
    expect("discontinuedOperations" in insurerLines(period({ discontinuedOperations: 0 }), context)).toBe(false);
    expect("discontinuedOperations" in insurerLines(period({}), context)).toBe(false);
    const quarter = { date: "2025-06-30", period: "Q2" as const, fiscalYear: 2025 };
    expect("discontinuedOperations" in insurerLines(period({ discontinuedOperations: 57 * M }, {}, "pc", quarter), context)).toBe(false);
  });

  it("forms the twelve months' dividends per share from the quarters, else from dividends paid, where the year is not tagged (Travelers)", () => {
    type Statement = SectorStatement<"insurer">;
    const at = (date: string, period: Statement["period"], fiscalYear: number, dps: number | null): Statement =>
      ({ date, period, fiscalYear, dividendsDeclaredPerShare: dps === null ? null : reported(dps, "CommonStockDividendsPerShareDeclared") }) as Statement;
    // Travelers: 1.05, 1.10, 1.10 for 2025's first three quarters and 1.10, 1.25, 1.25 for 2026's, none for 2025's fourth
    // or for the year (its 10-K tags none).
    const quarters = (q4: number | null): Statement[] => [
      at("2025-03-31", "Q1", 2025, 1.05),
      at("2025-06-30", "Q2", 2025, 1.1),
      at("2025-09-30", "Q3", 2025, 1.1),
      at("2025-12-31", "Q4", 2025, q4),
      at("2026-03-31", "Q1", 2026, 1.1),
      at("2026-06-30", "Q2", 2026, 1.25),
      at("2026-09-30", "Q3", 2026, 1.25),
    ];
    const base = { dividendsPaid: reported(-1001 * M, "PaymentsOfDividendsCommonStock"), weightedAverageSharesOut: reported(206.9 * M, "WeightedAverageNumberOfSharesOutstandingBasic") };
    const year = at("2025-12-31", "FY", 2025, null);
    const paid = at("2026-09-30", "LTM", 2026, null);
    ltmDividendsFallback(paid, year, quarters(null), base, context);
    expect(paid.dividendsDeclaredPerShare!.value).toBeCloseTo(1001 / 206.9, 12);
    expect(formula(paid.dividendsDeclaredPerShare)).toMatch(/^Dividends paid to common shareholders over the last twelve months \(1,001m: PaymentsOfDividendsCommonStock\) ÷ weighted average shares .*206\.9m\): paid, not declared.*or for Q4 2025/);
    // All four quarters tagged: their sum.
    const summed = at("2026-09-30", "LTM", 2026, null);
    ltmDividendsFallback(summed, year, quarters(1.1), base, context);
    expect(summed.dividendsDeclaredPerShare!.value).toBeCloseTo(1.1 + 1.1 + 1.25 + 1.25, 12);
    // Left alone where the twelve months or the last year has a figure, or the filer tags none in any quarter (Ameriprise).
    const tagged = at("2026-09-30", "LTM", 2026, 4.7);
    ltmDividendsFallback(tagged, year, quarters(null), base, context);
    expect(tagged.dividendsDeclaredPerShare!.value).toBe(4.7);
    const withYear = at("2026-09-30", "LTM", 2026, null);
    ltmDividendsFallback(withYear, at("2025-12-31", "FY", 2025, 4.4), quarters(null), base, context);
    expect(withYear.dividendsDeclaredPerShare).toBeNull();
    const none = at("2026-09-30", "LTM", 2026, null);
    ltmDividendsFallback(none, year, quarters(null).map((q) => ({ ...q, dividendsDeclaredPerShare: null })), base, context);
    expect(none.dividendsDeclaredPerShare).toBeNull();
  });

  it("gives every insurer line a rule or a derivation, each under its own sector tag first", () => {
    const ruled = new Set(INSURER_RULES.map((r) => r.line));
    for (const line of INSURER_LINES) if (!DERIVED_ONLY.has(line)) expect(ruled.has(line), line).toBe(true);
    for (const r of INSURER_RULES) expect(r.candidates[0]!.tag).toBe(`DeepValueSector_${r.line}`);
    expect(INSURER_RULES.find((r) => r.line === "combinedRatio")).toMatchObject({ unit: "pure", additive: false });
  });
});

describe("insurer supplements: cited rules", () => {
  const lines = new Set<string>([...INSURER_LINES, ...INSURER_RULES.map((r) => r.line)]);
  it("cite a filing (an accession and a figure) and read an insurer line of a member", () => {
    expect(INSURER_SUPPLEMENTS.length).toBeGreaterThanOrEqual(12);
    for (const r of INSURER_SUPPLEMENTS) {
      expect(MEMBERS, r.ticker).toContain(r.ticker);
      expect(r.line, `${r.ticker} ${r.line}`).toMatch(/^sector:/);
      expect(lines.has(r.line.replace(/^sector:/, "")), `${r.ticker} ${r.line}`).toBe(true);
      expect(r.why, `${r.ticker} ${r.line}`).toMatch(/\d{10}-\d{2}-\d{6}/);
      expect(r.mode).toBe("fill");
    }
  });

  // Trimmed facts of Progressive's 10-K filed 2026-03-02 (0000080661-26-000086) and 10-Q filed 2026-11-02
  // (0000080661-26-000379): the underwriting operations' ratio, and the segments' beside it.
  it("reads Progressive's combined ratio for its underwriting operations, in the 10-K's and the 10-Q's dimensions", () => {
    const product = "srt:ProductOrServiceAxis";
    const operations = "pgr:UnderwritingOperationsMember";
    const tenK = [
      year("us-gaap:CombinedRatio", 0.874, { [product]: operations, "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember" }, "pure"),
      year("us-gaap:CombinedRatio", 0.875, { [product]: operations, "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember", "us-gaap:StatementBusinessSegmentsAxis": "pgr:PersonalLinesSegmentMember" }, "pure"),
    ];
    expect(only(ruleValues(rule("PGR", "combinedRatio"), filing(tenK)))).toBe(0.874);
    const tenQ = [fact("us-gaap:CombinedRatio", 0.887, { [product]: operations }, "pure", "2026-09-30", "2026-07-01")];
    expect(only(ruleValues(rule("PGR", "combinedRatio"), filing(tenQ)))).toBe(0.887);
    expect(rule("PGR", "combinedRatio").unit).toBe("pure");
  });

  it("adds up Allstate's premiums by line and its claims with its accident and health benefits", () => {
    const product = "srt:ProductOrServiceAxis";
    const facts = [
      year("us-gaap:PremiumsEarnedNet", 60503 * M, { [product]: "us-gaap:PropertyLiabilityAndCasualtyInsuranceSegmentMember" }),
      year("us-gaap:PremiumsEarnedNet", 946 * M, { [product]: "all:AccidentHealthAndLifeInsuranceProductLineMember" }),
      year("us-gaap:PolicyholderBenefitsAndClaimsIncurredNet", 37454 * M, { [product]: "us-gaap:PropertyLiabilityAndCasualtyInsuranceSegmentMember" }),
      year("all:AccidentAndHealthInsuranceContractBenefitsNetOfReinsuranceRecoveries", 656 * M),
    ];
    expect(only(ruleValues(rule("ALL", "_premiumsByLine"), filing(facts)))).toBe(61449 * M);
    expect(only(ruleValues(rule("ALL", "_claimsByLine"), filing(facts)))).toBe(38110 * M);
  });

  it("reads Aflac's AOCI from the equity statement and turns Travelers' favourable development negative", () => {
    const aoci = [fact("us-gaap:StockholdersEquity", 1452 * M, { "us-gaap:StatementEquityComponentsAxis": "us-gaap:AccumulatedOtherComprehensiveIncomeMember" }), fact("us-gaap:StockholdersEquity", 29490 * M)];
    expect(only(ruleValues(rule("AFL", "aoci"), filing(aoci)))).toBe(1452 * M);
    const trv = [year("trv:NetFavorablePriorYearReserveDevelopmentImpactingResultsOfOperations", 1036 * M, { "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember" })];
    expect(only(ruleValues(rule("TRV", "priorYearDevelopment"), filing(trv)))).toBe(-1036 * M);
  });

  it("reads Ameriprise's own investments, not those of the investment entities it consolidates", () => {
    const facts = [
      fact("us-gaap:Investments", 58406 * M, { "srt:ConsolidatedEntitiesAxis": "srt:ConsolidatedEntityExcludingVariableInterestEntitiesVIEMember" }),
      fact("us-gaap:Investments", 2500 * M, { "srt:ConsolidatedEntitiesAxis": "srt:VariableInterestEntityPrimaryBeneficiaryMember" }),
    ];
    expect(only(ruleValues(rule("AMP", "investments"), filing(facts)))).toBe(58406 * M);
  });

  it("reads Ameriprise's amortization of deferred acquisition costs from its face line, not its product-line breakdown", () => {
    // 10-K filed 2026-02-19 (0000820027-26-000011): the income statement's 242m for 2025, tagged AmortizationOfDeferredCharges;
    // the policy acquisition costs tag appears only by product (variable annuities 112m, ...).
    const facts = [
      year("us-gaap:AmortizationOfDeferredCharges", 242 * M),
      year("us-gaap:DeferredPolicyAcquisitionCostAmortizationExpense", 112 * M, { "srt:ProductOrServiceAxis": "us-gaap:VariableAnnuityMember" }),
    ];
    expect(only(ruleValues(rule("AMP", "acquisitionCosts"), filing(facts)))).toBe(242 * M);
    expect(rule("AMP", "acquisitionCosts").why).toContain("0000820027-26-000011");
  });
});

describe("insurer data: goldens from the saved snapshots", () => {
  it("Progressive's combined ratio: the tagged 87.4% for 2025 and its lines worked by hand from the 10-K", () => {
    // 10-K filed 2026-03-02 (0000080661-26-000086), 2025: net premiums earned 81,661m; losses and loss adjustment
    // expenses 53,959m; policy acquisition costs 6,096m; other underwriting expenses 11,329m; policyholder credit
    // expense 1,224m; fees and other revenues 1,196m (Progressive's expense ratio is net of them). So
    // (53,959 + 6,096 + 11,329 + 1,224 − 1,196) ÷ 81,661 = 71,412 ÷ 81,661 = 87.45%, the 87.4% it tags for its
    // underwriting operations. The 87.5% in the brief is the nine months to 30 September 2026 (10-Q filed
    // 2026-11-02, 0000080661-26-000379), and 2025's Personal Lines alone; the consolidated year is 87.4%.
    const pgr = sectorOf(snapshot("PGR").sector, "insurer")!;
    const fy25 = pgr.annual.find((s) => s.fiscalYear === 2025)!;
    expect(fy25.combinedRatio!.value).toBe(0.874);
    expect(fy25.combinedRatio!.source.kind).toBe("reported");
    expect(fy25.premiumsEarned!.value).toBe(81661 * M);
    expect(fy25.claimsIncurred!.value).toBe(53959 * M);
    expect(fy25.underwritingExpenses!.value).toBe((6096 + 11329 + 1224 - 1196) * M);
    expect(workedCombinedRatio(fy25)).toBeCloseTo(71412 / 81661, 10);
    expect(Math.round(workedCombinedRatio(fy25)! * 1000) / 10).toBe(87.4);
    // 2024: (49,060 + 5,383 + 9,462 − 1,064) ÷ 70,799 = 88.8%, as tagged.
    const fy24 = pgr.annual.find((s) => s.fiscalYear === 2024)!;
    expect(fy24.combinedRatio!.value).toBe(0.888);
    expect(workedCombinedRatio(fy24)).toBeCloseTo((49060 + 5383 + 9462 - 1064) / 70799, 10);
    // The quarters: the third of 2026 tagged 88.7%; the third of 2025, with its 950m Florida credit, 89.5%.
    expect(pgr.quarterly.find((s) => s.date === "2026-09-30")!.combinedRatio!.value).toBe(0.887);
    const q325 = pgr.quarterly.find((s) => s.date === "2025-09-30")!;
    expect(q325.combinedRatio!.value).toBe(0.895);
    expect(workedCombinedRatio(q325)).toBeCloseTo(0.895, 3);
    // The twelve months to 30 September 2026 are derived from their sums.
    expect(pgr.ltm!.combinedRatio!.source.kind).toBe("derived");
  });

  it("life insurers and Ameriprise carry no combined ratio; Loews and Assurant carry none, with a note", () => {
    for (const ticker of ["AFL", "GL", "MET", "PFG", "PRU", "AMP", "L", "AIZ"]) {
      const block = sectorOf(snapshot(ticker).sector, "insurer")!;
      expect([...block.annual, ...block.quarterly, block.ltm!].every((s) => s.combinedRatio === null), ticker).toBe(true);
    }
    const loews = snapshot("L");
    expect(loews.warnings.some((w) => w.code === "insurer-no-combined-ratio" && /CNA/.test(w.message))).toBe(true);
    for (const ticker of ["AFL", "GL", "MET", "PFG", "PRU", "AMP"]) {
      expect(snapshot(ticker).warnings.some((w) => w.code === "insurer-no-combined-ratio"), ticker).toBe(true);
    }
  });

  it("MetLife's and Aflac's reserves are their future policy benefits alone; Ameriprise's acquisition costs are its face line", () => {
    const met = sectorOf(snapshot("MET").sector, "insurer")!;
    // 10-K 0001099219-26-000013: future policy benefits 208,855m and 193,646m (the 17,130m of unpaid claims are inside
    // them and other policy-related balances, not added).
    expect(met.annual.find((s) => s.fiscalYear === 2025)!.reserves!.value).toBe(208855 * M);
    expect(met.annual.find((s) => s.fiscalYear === 2024)!.reserves!.value).toBe(193646 * M);
    expect([...met.annual, ...met.quarterly, met.ltm!].every((s) => s.reserves?.source.kind === "reported")).toBe(true);
    // Aflac: the restated 2022 future policy benefits (88,241m) without the pre-LDTI unpaid claims; 2021 adds the two
    // lines of the same pre-LDTI balance sheet, as before.
    const afl = sectorOf(snapshot("AFL").sector, "insurer")!;
    expect(afl.annual.find((s) => s.fiscalYear === 2022)!.reserves!.value).toBe(88241 * M);
    expect(afl.annual.find((s) => s.fiscalYear === 2021)!.reserves!.source.kind).toBe("derived");
    // Ameriprise: 242m in 2025 (10-K 0000820027-26-000011), and the twelve months to 2026-09-30 from the quarters.
    const amp = sectorOf(snapshot("AMP").sector, "insurer")!;
    expect(amp.annual.find((s) => s.fiscalYear === 2025)!.acquisitionCosts!.value).toBe(242 * M);
    expect(amp.ltm!.acquisitionCosts!.value).toBe(245 * M);
  });

  it("life insurers' investments leave out their separate accounts (MetLife, Prudential, Principal)", () => {
    for (const ticker of ["MET", "PRU", "PFG"]) {
      const company = snapshot(ticker);
      const year = sectorOf(company.sector, "insurer")!.annual.at(-1)!;
      const assets = company.annual.balanceSheets.find((s) => s.date === year.date)!.totalAssets!.value;
      expect(year.separateAccountAssets!.value, ticker).toBeGreaterThan(0);
      expect(year.investments!.value + year.separateAccountAssets!.value, ticker).toBeLessThan(assets);
    }
  });

  it("every saved member passes the insurer gates", () => {
    expect(INSURER_BASE_GATES).not.toContain("keyLines");
    for (const ticker of MEMBERS) {
      const gates = insurerGates(snapshot(ticker));
      const failed = Object.entries(gates).filter(([, g]) => !g.pass).map(([name, g]) => `${name}: ${g.pass ? "" : g.detail}`);
      expect(failed, ticker).toEqual([]);
      expect(gates.insurerLines, ticker).toBeDefined();
    }
  });
});

describe("insurer gates", () => {
  const pgr = snapshot("PGR");
  it("fail a tagged combined ratio far from its lines, and one out of range", () => {
    const broken = structuredClone(pgr);
    const year = sectorOf(broken.sector, "insurer")!.annual.at(-1)!;
    year.combinedRatio = { value: 0.95, source: year.combinedRatio!.source };
    expect(insurerGates(broken).combinedRatio?.pass).toBe(false);
    year.combinedRatio = { value: 1.9, source: year.combinedRatio.source };
    expect(insurerGates(broken).combinedRatio?.pass).toBe(false);
  });

  it("fail a book value that is not equity less AOCI, investments that take in separate accounts, and an EPS that does not add up", () => {
    const broken = structuredClone(snapshot("MET"));
    const block = sectorOf(broken.sector, "insurer")!;
    const year = block.annual.at(-1)!;
    year.bookValueExcludingAoci = { value: year.bookValueExcludingAoci!.value + 1000 * M, source: year.bookValueExcludingAoci!.source };
    year.investments = { value: year.investments!.value + year.separateAccountAssets!.value * 2, source: year.investments!.source };
    year.netIncomeToCommon = { value: year.netIncomeToCommon!.value * 1.2, source: year.netIncomeToCommon!.source };
    const gates = insurerGates(broken);
    expect(gates.bookValue?.pass).toBe(false);
    expect(gates.investments?.pass).toBe(false);
    expect(gates.eps?.pass).toBe(false);
  });

  it("fail a missing key line, and set no combined-ratio gate for a life insurer", () => {
    const broken = structuredClone(pgr);
    sectorOf(broken.sector, "insurer")!.ltm!.reserves = null;
    expect(insurerGates(broken).insurerLines).toMatchObject({ pass: false, detail: expect.stringContaining("LTM reserves") });
    expect(insurerGates(snapshot("MET")).combinedRatio).toBeUndefined();
  });
});
