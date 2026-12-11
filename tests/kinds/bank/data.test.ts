import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import { BANK_LINES } from "@/data/sector/bank";
import { sectorOf } from "@/data/sector";
import { bankLines, BANK_RULES, carryIntoLtm, carryIntoQuarter, yearDividendsFromQuarters, type BankPeriod } from "@/data/mapping/sector/bank";
import { applySupplements, ruleValues, sectorTag, type SupplementFiling } from "@/data/mapping/applySupplements";
import { BANK_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/bank";
import type { InstanceFact } from "@/data/providers/edgar/instance";
import { bankGates, BANK_BASE_GATES } from "../../../scripts/universe/kindGates/bank";

const MEMBERS = "JPM BAC C WFC USB PNC TFC CFG FITB HBAN KEY MTB RF BNY NTRS STT AXP COF SYF GS MS SCHW RJF IBKR HOOD RKT".split(" ");
const M = 1e6;

const reported = (value: number, tag: string): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, end: "2025-12-31" } });
const context = { derived: (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } }) };
const header = { date: "2025-12-31", period: "FY" as const, fiscalYear: 2025 };
const period = (lines: Record<string, number>, base: { netIncome?: number; equity?: number; shares?: number } = {}): BankPeriod => ({
  header,
  lines: Object.fromEntries(Object.entries(lines).map(([line, value]) => [line, reported(value, line)])),
  income: base.netIncome === undefined ? null : { netIncome: reported(base.netIncome, "NetIncomeLoss") },
  balance: { totalStockholdersEquity: base.equity === undefined ? null : reported(base.equity, "StockholdersEquity"), sharesOutstanding: base.shares === undefined ? null : reported(base.shares, "dei") },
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
const filing = (facts: InstanceFact[]): SupplementFiling => ({ accession: "0000000000-26-000001", form: "10-K", filed: "2026-02-20", facts });
const rule = (ticker: string, line: string) => {
  const found = BANK_SUPPLEMENTS.find((r) => r.ticker === ticker && r.line === `sector:${line}`);
  if (!found) throw new Error(`no ${ticker} ${line} rule`);
  return found;
};
const only = (values: Map<string, { value: number }>): number => {
  expect(values.size).toBe(1);
  return [...values.values()][0]!.value;
};

const snapshot = (ticker: string): CompanyFinancials =>
  (JSON.parse(readFileSync(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials }).financials;

describe("bank lines: derivations", () => {
  it("works out net interest income or its missing part, and tangible common equity from equity less preferred, goodwill and intangibles", () => {
    const out = bankLines(period({ interestIncome: 100 * M, interestExpense: 40 * M, preferredStock: 5 * M, goodwill: 10 * M, intangibleAssets: 2 * M }, { equity: 80 * M }), context);
    expect(out.netInterestIncome?.value).toBe(60 * M);
    expect(formula(out.netInterestIncome)).toMatch(/^Interest income .* − interest expense/);
    expect(out.commonEquity?.value).toBe(75 * M);
    expect(out.tangibleCommonEquity?.value).toBe(63 * M);
    const back = bankLines(period({ netInterestIncome: 60 * M, interestExpense: 40 * M }), context);
    expect(back.interestIncome?.value).toBe(100 * M);
  });

  it("takes the provision from net interest income less the figure after it, else from the credit-loss notes", () => {
    const after = bankLines(period({ netInterestIncome: 50 * M, _niiAfterProvision: 45 * M }), context);
    expect(after.provisionForCreditLosses?.value).toBe(5 * M);
    // Bank of America FY2025: loans 5,595m + unfunded commitments 80m.
    const notes = bankLines(period({ _loanCreditLossExpense: 5595 * M, _offBalanceCreditLossExpense: 80 * M }), context);
    expect(notes.provisionForCreditLosses?.value).toBe(5675 * M);
    expect(formula(notes.provisionForCreditLosses)).toContain("unfunded commitments");
  });

  it("leaves a broker's provision out of its operating expenses and adds its other income below the operating line", () => {
    // Robinhood FY2025 (10-K filed 2026): its operating expense total includes the provision.
    const tags: Record<string, [number, string]> = {
      netInterestIncome: [1514, "InterestIncomeExpenseNet"],
      _netRevenue: [4473, "Revenues"],
      _otherNonoperating: [14, "OtherNonoperatingIncomeExpense"],
      _doubtfulAccounts: [114, "ProvisionForDoubtfulAccounts"],
      nonInterestExpense: [2379, "OperatingExpenses"],
    };
    const total = bankLines({ ...period({}), lines: Object.fromEntries(Object.entries(tags).map(([line, [v, tag]]) => [line, reported(v * M, tag)])) }, context);
    expect(total.nonInterestIncome?.value).toBe(2973 * M);
    expect(total.nonInterestExpense?.value).toBe(2265 * M);
    // Robinhood FY2025: 1,514 + 2,973 − 2,265 − 114 = 2,108, its pre-tax income.
    expect(total.netInterestIncome!.value + total.nonInterestIncome!.value - total.nonInterestExpense!.value - total.provisionForCreditLosses!.value).toBe(2108 * M);
  });

  it("derives loans from net loans plus the allowance, deposits from their parts, and net charge-offs from the roll-forward", () => {
    const out = bankLines(period({ _loansNet: 95 * M, allowanceForCreditLosses: 5 * M, _interestBearingDeposits: 300 * M, _noninterestBearingDeposits: 100 * M, _writeOffs: 9 * M, _recoveries: 2 * M }), context);
    expect(out.loans?.value).toBe(100 * M);
    expect(out.deposits?.value).toBe(400 * M);
    expect(out.netChargeOffs?.value).toBe(7 * M);
  });

  it("deducts goodwill and intangibles filed only as one total, and only where neither part is tagged", () => {
    // Rocket's 10-Q for 30 September 2025 (0001805284-25-000136): IntangibleAssetsNetIncludingGoodwill 3,282.9m only.
    const total = bankLines(period({ _goodwillAndIntangibles: 3282.9 * M, preferredStock: 0 }, { equity: 8852 * M }), context);
    expect(total.goodwill?.value).toBe(3282.9 * M);
    expect(total.tangibleCommonEquity!.value / M).toBeCloseTo(8852 - 3282.9, 6);
    expect(formula(total.tangibleCommonEquity)).toContain("filed as one total");
    expect(formula(total.tangibleCommonEquity)).not.toContain("taken as none");
    const parts = bankLines(period({ _goodwillAndIntangibles: 3282.9 * M, goodwill: 3000 * M, preferredStock: 0 }, { equity: 8852 * M }), context);
    expect(parts.goodwill?.value).toBe(3000 * M);
    expect(parts.tangibleCommonEquity?.value).toBe(5852 * M);
  });

  it("works out the third of CET1, risk-weighted assets and the ratio from the other two", () => {
    const out = bankLines(period({ cet1Capital: 36081 * M, cet1Ratio: 0.304 }), context);
    expect(out.riskWeightedAssets!.value / M).toBeCloseTo(36081 / 0.304, 0);
    expect(formula(out.riskWeightedAssets)).toMatch(/CET1/);
  });

  it("takes preferred stock as none only when no preferred dividend was paid, and nets preferred dividends from net income", () => {
    const none = bankLines(period({}, { netIncome: 10 * M, equity: 50 * M }), context);
    expect(none.preferredStock?.value).toBe(0);
    expect(none.netIncomeToCommon?.value).toBe(10 * M);
    const some = bankLines(period({ _preferredDividends: 1 * M }, { netIncome: 10 * M, equity: 50 * M }), context);
    expect(some.preferredStock).toBeNull();
    expect(some.netIncomeToCommon?.value).toBe(9 * M);
  });

  it("gives every bank line a rule or a derivation, each under its own sector tag first", () => {
    const ruled = new Set(BANK_RULES.map((r) => r.line));
    for (const line of BANK_LINES) if (line !== "commonEquity" && line !== "tangibleCommonEquity") expect(ruled.has(line), line).toBe(true);
    for (const r of BANK_RULES) if (!r.line.startsWith("_")) expect(r.candidates[0]!.tag).toBe(`DeepValueSector_${r.line}`);
  });
});

describe("bank lines: a quarter carries what its filing omits", () => {
  const cited = (value: number): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "filing", tag: "us-gaap:PreferredStockValueOutstanding [...]", filing: 0, end: "2024-12-31" } });
  const year = (preferred: SourcedValue) =>
    ({ date: "2024-12-31", period: "FY", fiscalYear: 2024, goodwill: reported(4187 * M, "Goodwill"), intangibleAssets: reported(123 * M, "FiniteLivedIntangibleAssetsNet"), preferredStock: preferred }) as never;
  const quarter = { date: "2025-09-30", period: "Q3" as const, fiscalYear: 2025 };
  const lines = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([line, value]) => [line, reported(value, line === "preferredStock" ? "PreferredStockValue" : line)]));

  it("carries American Express's goodwill, intangibles and cited preferred into a 10-Q that tags none of them (par 0)", () => {
    // AXP's 10-Q for 30 September 2025 (0000004962-25-000222): PreferredStockValue 0, no goodwill or intangibles.
    const out = carryIntoQuarter(lines({ preferredStock: 0 }), year(cited(1584 * M)), quarter, context);
    expect([out.goodwill?.value, out.intangibleAssets?.value, out.preferredStock?.value]).toEqual([4187 * M, 123 * M, 1584 * M]);
    expect(formula(out.goodwill!)).toBe("As at 2024-12-31, from the annual report; the quarterly filing does not state it");
    const tce = bankLines({ ...period({}, { equity: 32417 * M }), header: quarter, lines: out }, context).tangibleCommonEquity!;
    expect(tce.value).toBe((32417 - 1584 - 4187 - 123) * M);
  });

  it("keeps a 0 of preferred where the year's figure is the same tag's (a redemption), and the quarter's own figures", () => {
    // Raymond James redeemed its preferred in fiscal 2026: its 10-Qs' PreferredStockValue 0 is the carrying amount.
    expect(carryIntoQuarter(lines({ preferredStock: 0 }), year(reported(79 * M, "PreferredStockValue")), quarter, context).preferredStock?.value).toBe(0);
    const own = carryIntoQuarter(lines({ goodwill: 4200 * M, _finiteIntangibles: 100 * M }), year(cited(1584 * M)), quarter, context);
    expect(own.goodwill?.value).toBe(4200 * M);
    expect(own.intangibleAssets).toBeUndefined();
    // Goodwill and intangibles filed as one total are read as such, not carried (Rocket's 2025 10-Qs).
    const total = carryIntoQuarter(lines({ _goodwillAndIntangibles: 3283 * M }), year(cited(0)), quarter, context);
    expect(total.goodwill).toBeUndefined();
    expect(total.intangibleAssets).toBeUndefined();
  });
});

describe("bank lines: the last twelve months carry what the latest quarter omits", () => {
  const year = { date: "2025-12-31", period: "FY", fiscalYear: 2025, goodwill: reported(8_465 * M, "Goodwill"), intangibleAssets: reported(64 * M, "IntangibleAssetsNetExcludingGoodwill"), cet1Ratio: reported(0.108, "Ratio") } as never;
  const ltm = { date: "2026-09-30", period: "LTM" as const, fiscalYear: 2026 };
  const lines = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([line, value]) => [line, reported(value, line)]));

  it("keeps the intangibles the quarter files by life: M&T's 41m at 30 September 2026, not the year-end's 64m", () => {
    // M&T's 10-Q tags only FiniteLivedIntangibleAssetsNet (41m); its 10-K the total (64m). The quarter's own figure stands.
    const { lines: out, carried } = carryIntoLtm(lines({ _finiteIntangibles: 41 * M }), year, ltm, context);
    expect(out.intangibleAssets).toBeUndefined();
    expect(carried).toEqual(["cet1Ratio", "goodwill"]);
    const read = bankLines({ ...period({}, { equity: 29_000 * M }), header: ltm, lines: out }, context);
    expect(read.intangibleAssets?.value).toBe(41 * M);
    expect(read.tangibleCommonEquity?.value).toBe((29_000 - 8_465 - 41) * M);
  });

  it("carries the year-end's intangibles where the quarter files none, and nothing over a combined total", () => {
    expect(carryIntoLtm(lines({}), year, ltm, context).lines.intangibleAssets?.value).toBe(64 * M);
    const total = carryIntoLtm(lines({ _goodwillAndIntangibles: 3_283 * M }), year, ltm, context);
    expect([total.lines.goodwill, total.lines.intangibleAssets]).toEqual([undefined, undefined]);
  });
});

describe("bank lines: a year's dividends per share from its quarters", () => {
  // Citigroup's 10-K filed 2026-02-20 (0000831001-26-000011): CommonStockDividendsPerShareDeclared for each quarter only.
  const dps = (value: number) => reported(value, "CommonStockDividendsPerShareDeclared");
  const q = (period: "Q1" | "Q2" | "Q3" | "Q4", date: string, value: number | null, fiscalYear = 2025) => ({ date, period, fiscalYear, dividendsDeclaredPerShare: value === null ? null : dps(value) }) as never;
  const quarters = [q("Q4", "2024-12-31", 0.56, 2024), q("Q1", "2025-03-31", 0.56), q("Q2", "2025-06-30", 0.56), q("Q3", "2025-09-30", 0.6), q("Q4", "2025-12-31", 0.6), q("Q1", "2026-03-31", 0.6, 2026)];

  it("sums the four quarters of the fiscal year where the year has no figure (Citigroup 2025: 2.32)", () => {
    const year = { date: "2025-12-31", period: "FY", fiscalYear: 2025, dividendsDeclaredPerShare: null } as { dividendsDeclaredPerShare: SourcedValue | null };
    yearDividendsFromQuarters(year as never, quarters, context);
    expect(year.dividendsDeclaredPerShare!.value).toBeCloseTo(2.32, 12);
    expect(formula(year.dividendsDeclaredPerShare)).toContain("Q1 0.56 + Q2 0.56 + Q3 0.60 + Q4 0.60");
  });

  it("leaves a year with its own figure, or without all four quarters, as it is", () => {
    const own = { date: "2025-12-31", period: "FY", fiscalYear: 2025, dividendsDeclaredPerShare: dps(2.4) } as { dividendsDeclaredPerShare: SourcedValue | null };
    yearDividendsFromQuarters(own as never, quarters, context);
    expect(own.dividendsDeclaredPerShare!.value).toBe(2.4);
    const short = { date: "2024-12-31", period: "FY", fiscalYear: 2024, dividendsDeclaredPerShare: null } as { dividendsDeclaredPerShare: SourcedValue | null };
    yearDividendsFromQuarters(short as never, quarters, context);
    expect(short.dividendsDeclaredPerShare).toBeNull();
    const gap = { date: "2025-12-31", period: "FY", fiscalYear: 2025, dividendsDeclaredPerShare: null } as { dividendsDeclaredPerShare: SourcedValue | null };
    yearDividendsFromQuarters(gap as never, [...quarters.slice(0, 4), q("Q4", "2025-12-31", null)], context);
    expect(gap.dividendsDeclaredPerShare).toBeNull();
  });
});

describe("bank supplements: cited rules", () => {
  it("cite a filing (an accession and a figure) and read a bank line of a member", () => {
    expect(BANK_SUPPLEMENTS.length).toBeGreaterThan(40);
    for (const r of BANK_SUPPLEMENTS) {
      expect(MEMBERS, r.ticker).toContain(r.ticker);
      expect(BANK_LINES as readonly string[], `${r.ticker} ${r.line}`).toContain(r.line.replace(/^sector:/, ""));
      expect(r.why, `${r.ticker} ${r.line}`).toMatch(/\d{10}-\d{2}-\d{6}/);
      if (r.line === "sector:cet1Ratio" || r.line === "sector:requiredCet1Ratio") expect(r.unit).toBe("pure");
    }
  });

  // Trimmed facts of Bank of America's 10-K filed 2026-02-25 (0000070858-26-000157): the corporation's and the bank's
  // ratios on both approaches; only the corporation's standardised 11.4% is the line.
  it("reads Bank of America's CET1 ratio for the corporation on the standardised approach (11.4%)", () => {
    const facts = [
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.114, { "srt:ConsolidatedEntitiesAxis": "srt:ParentCompanyMember", "us-gaap:RiskWeightedAssetsCalculationMethodologyAxis": "us-gaap:StandardizedApproachMember" }, "pure"),
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.128, { "srt:ConsolidatedEntitiesAxis": "srt:ParentCompanyMember", "us-gaap:RiskWeightedAssetsCalculationMethodologyAxis": "us-gaap:AdvancedApproachMember" }, "pure"),
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.125, { "dei:LegalEntityAxis": "bac:BankOfAmericaNaMember", "us-gaap:RiskWeightedAssetsCalculationMethodologyAxis": "us-gaap:StandardizedApproachMember" }, "pure"),
      fact("us-gaap:CommonEquityTierOneCapital", 201410 * M, { "srt:ConsolidatedEntitiesAxis": "srt:ParentCompanyMember", "us-gaap:RiskWeightedAssetsCalculationMethodologyAxis": "us-gaap:StandardizedApproachMember" }),
    ];
    expect(only(ruleValues(rule("BAC", "cet1Ratio"), filing(facts)))).toBe(0.114);
    expect(only(ruleValues(rule("BAC", "cet1Capital"), filing(facts)))).toBe(201410 * M);
  });

  // Schwab's 10-K filed 2026-02-25 (0000316709-26-000009): the corporation's 30.4%, the bank's 35.9%.
  it("reads Schwab's CET1 ratio for the corporation, not its bank (30.4%)", () => {
    const facts = [
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.304, { "dei:LegalEntityAxis": "schw:CharlesSchwabCorporationMember" }, "pure"),
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.359, { "dei:LegalEntityAxis": "schw:CharlesSchwabBankMember" }, "pure"),
    ];
    expect(only(ruleValues(rule("SCHW", "cet1Ratio"), filing(facts)))).toBe(0.304);
  });

  // Truist's 10-K filed 2026-02-24 (0000092230-26-000030): the corporation's and the bank's ratios, in unit "Rate".
  it("reads Truist's CET1 ratio for the corporation, filed in a Rate unit (10.8%), and works out its risk-weighted assets", () => {
    const corporation = { "srt:ConsolidatedEntitiesAxis": "tfc:TruistFinancialCorporationMember" };
    const facts = [
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.108, corporation, "Rate"),
      fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.118, { "srt:ConsolidatedEntitiesAxis": "tfc:TruistBankMember" }, "Rate"),
      fact("us-gaap:CommonEquityTierOneCapital", 48027 * M, corporation),
    ];
    const ratio = only(ruleValues(rule("TFC", "cet1Ratio"), filing(facts)));
    expect(ratio).toBe(0.108);
    const cet1 = only(ruleValues(rule("TFC", "cet1Capital"), filing(facts)));
    const out = bankLines(period({ cet1Capital: cet1, cet1Ratio: ratio }), context);
    expect(out.riskWeightedAssets!.value / M).toBeCloseTo(444694, 0);
  });

  // American Express: its 10-K filed 2026-02-06 (0000004962-26-000080) tags card member loans, receivables and other
  // loans; its 10-Q for 30 September 2026 (0000004962-26-000409) tags the card balances as one total.
  it("reads American Express's loans as card balances plus other loans, from the parts or from the 2026 total", () => {
    const cls = (member: string) => ({ "us-gaap:FinancingReceivableRecordedInvestmentByClassOfFinancingReceivableAxis": member });
    const [parts, total] = BANK_SUPPLEMENTS.filter((r) => r.ticker === "AXP" && r.line === "sector:loans");
    const tenK = [
      fact("us-gaap:NotesReceivableGross", 151832 * M, cls("axp:CardmemberLoansMember")),
      fact("us-gaap:NotesReceivableGross", 62031 * M, cls("axp:CardMemberReceivablesMember")),
      fact("us-gaap:NotesReceivableGross", 10928 * M, cls("axp:OtherLoansMember")),
    ];
    expect(only(ruleValues(parts!, filing(tenK)))).toBe(224791 * M);
    const tenQ = [
      fact("us-gaap:NotesReceivableGross", 221074 * M, cls("axp:CardBalancesMember"), "USD", "2026-09-30"),
      fact("us-gaap:NotesReceivableGross", 12079 * M, cls("axp:OtherLoansMember"), "USD", "2026-09-30"),
    ];
    expect(only(ruleValues(total!, filing(tenQ)))).toBe(233153 * M);
    // Neither rule reads other loans alone.
    expect(ruleValues(parts!, filing(tenQ)).size).toBe(0);
    expect(ruleValues(total!, filing(tenK.slice(2))).size).toBe(0);
    expect(parts!.label).toBe(total!.label);
  });

  // Citigroup's 10-K filed 2026-02-20 (0000831001-26-000011): intangibles 4,284m include 759m of servicing rights.
  it("reads Citigroup's other intangibles without its mortgage servicing rights", () => {
    const facts = [fact("us-gaap:IntangibleAssetsNetExcludingGoodwill", 4284 * M), fact("c:IntangibleAssetsExcludingMortgageServicingRights", 3525 * M), fact("us-gaap:ServicingAssetAtFairValueAmount", 759 * M)];
    expect(only(ruleValues(rule("C", "intangibleAssets"), filing(facts)))).toBe(3525 * M);
  });

  // Huntington's 10-K filed 2026-02-13 (0000049196-26-000015): "Servicing rights and other intangible assets" 752m holds
  // 593m of mortgage servicing rights; the other intangibles are 145m. Its 2025 10-Qs tag only the line and the MSRs.
  it("reads Huntington's other intangibles without its servicing rights, from the notes or the line less the MSRs", () => {
    const [notes, line] = BANK_SUPPLEMENTS.filter((r) => r.ticker === "HBAN" && r.line === "sector:intangibleAssets");
    const msr = (value: number, end: string) => fact("us-gaap:ServicingAssetAtFairValueAmount", value, { "us-gaap:FinancialInstrumentAxis": "us-gaap:ResidentialMortgageMember" }, "USD", end);
    const tenK = [
      fact("us-gaap:OtherIntangibleAssetsNet", 752 * M),
      msr(593 * M, "2025-12-31"),
      fact("us-gaap:FiniteLivedIntangibleAssetsNet", 145 * M),
      fact("us-gaap:FiniteLivedIntangibleAssetsNet", 138 * M, { "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": "us-gaap:CoreDepositsMember" }),
    ];
    expect(only(ruleValues(notes!, filing(tenK)))).toBe(145 * M);
    const tenQ = [fact("us-gaap:OtherIntangibleAssetsNet", 644 * M, {}, "USD", "2025-09-30"), msr(576 * M, "2025-09-30"), msr(567 * M, "2025-06-30")];
    expect(ruleValues(notes!, filing(tenQ)).size).toBe(0);
    expect(only(ruleValues(line!, filing(tenQ)))).toBe(68 * M);
    // The notes' rule comes first, so it fills a period both give.
    expect(BANK_SUPPLEMENTS.indexOf(notes!)).toBeLessThan(BANK_SUPPLEMENTS.indexOf(line!));
  });

  // Synchrony's 10-K filed 2026-02-06 (0001601712-26-000006): intangible assets, net, 1,255m (software 1,151m, other 104m).
  // Its 10-Q filed 2026-10-22 (0001601712-26-000043) moves the software to premises and recasts 31 December 2025 to 104m.
  it("keeps Synchrony's year-end intangibles as its 10-K filed them, and each quarter's as its own 10-Q shows them", () => {
    const rules = BANK_SUPPLEMENTS.filter((r) => r.ticker === "SYF" && r.line === "sector:intangibleAssets");
    expect(rules.map((r) => r.annualOnly ?? false)).toEqual([true, false]);
    const tenK = filing([fact("us-gaap:FiniteLivedIntangibleAssetsNet", 1255 * M), fact("us-gaap:FiniteLivedIntangibleAssetsNet", 1151 * M, { "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": "us-gaap:ComputerSoftwareIntangibleAssetMember" })]);
    const tenQ: SupplementFiling = {
      accession: "0001601712-26-000043",
      form: "10-Q",
      filed: "2026-10-22",
      facts: [fact("us-gaap:FiniteLivedIntangibleAssetsNet", 147 * M, {}, "USD", "2026-09-30"), fact("us-gaap:FiniteLivedIntangibleAssetsNet", 104 * M)],
    };
    const { facts } = applySupplements({ facts: {} }, rules, [tenK, tenQ]);
    const rows = facts.facts["us-gaap"]![sectorTag("intangibleAssets")]!.units!.USD!;
    expect(rows.filter((r) => r.end === "2025-12-31").map((r) => r.val)).toEqual([1255 * M]);
    expect(rows.filter((r) => r.end === "2026-09-30").map((r) => r.val)).toEqual([147 * M]);
  });

  // Synchrony's 10-K filed 2026-02-06 (0001601712-26-000006): Synchrony Financial's CET1 13,242m, 12.6% (the bank's 13.7%
  // adds the subsidiaries member). Its 10-Q filed 2026-10-22 (0001601712-26-000043) recasts the year-end to 14,290m, 13.5%.
  it("keeps Synchrony Financial's year-end CET1 ratio as its 10-K filed it (12.6%), and each quarter's as its own 10-Q", () => {
    const rules = BANK_SUPPLEMENTS.filter((r) => r.ticker === "SYF" && r.line === "sector:cet1Ratio");
    expect(rules.map((r) => r.annualOnly ?? false)).toEqual([true, false]);
    const basel = { "syf:RegulatoryCapitalRequirementsUnderBankingRegulationsByMeasurementAxis": "syf:BaselIIIMember" };
    const bank = { ...basel, "srt:ConsolidatedEntitiesAxis": "srt:SubsidiariesMember" };
    const tenK = filing([fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.126, basel, "pure"), fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.137, bank, "pure")]);
    const tenQ: SupplementFiling = {
      accession: "0001601712-26-000043",
      form: "10-Q",
      filed: "2026-10-22",
      facts: [fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.129, basel, "pure", "2026-09-30"), fact("us-gaap:CommonEquityTierOneCapitalRatio", 0.135, basel, "pure")],
    };
    const { facts } = applySupplements({ facts: {} }, rules, [tenK, tenQ]);
    const rows = facts.facts["us-gaap"]![sectorTag("cet1Ratio")]!.units!.pure!;
    expect(rows.filter((r) => r.end === "2025-12-31").map((r) => r.val)).toEqual([0.126]);
    expect(rows.filter((r) => r.end === "2026-09-30").map((r) => r.val)).toEqual([0.129]);
  });

  // JPMorgan's 10-K filed 2026-02-13 (0001628280-26-008131): "As of December 31, 2025, the Advanced risk-based ratios became
  // more binding on the Firm than the Standardized risk-based ratios": advanced 14.1%, standardised 14.6%; at 31 December
  // 2024 the standardised 15.7% bound (advanced 15.8%).
  it("reads JPMorgan's CET1 on the approach that binds: standardised to September 2025, advanced from its 2025 year-end", () => {
    const rules = BANK_SUPPLEMENTS.filter((r) => r.ticker === "JPM" && r.line === "sector:cet1Ratio");
    expect(rules.map((r) => r.through ?? null)).toEqual(["2025-09-30", null]);
    expect(rules[1]!.label).toMatch(/advanced approach, the one that binds/);
    expect(rules[1]!.why).toContain("As of December 31, 2025, the Advanced risk-based ratios became more binding on the Firm than the Standardized risk-based ratios");
    const on = (approach: string) => ({ "srt:ConsolidatedEntitiesAxis": "srt:ParentCompanyMember", "us-gaap:RiskWeightedAssetsCalculationMethodologyAxis": approach });
    const ratio = (value: number, approach: string, end: string) => fact("jpm:CommonEquityTier1CapitaltoRiskWeightedAssets", value, on(approach), "pure", end);
    const tenK = filing([
      ratio(0.146, "jpm:BaselIIIStandardizedMember", "2025-12-31"),
      ratio(0.141, "jpm:BaselIIIAdvancedMember", "2025-12-31"),
      ratio(0.157, "jpm:BaselIIIStandardizedMember", "2024-12-31"),
      ratio(0.158, "jpm:BaselIIIAdvancedMember", "2024-12-31"),
    ]);
    const { facts } = applySupplements({ facts: {} }, rules, [tenK]);
    const rows = facts.facts["us-gaap"]![sectorTag("cet1Ratio")]!.units!.pure!;
    expect(rows.filter((r) => r.end === "2025-12-31").map((r) => r.val)).toEqual([0.141]);
    expect(rows.filter((r) => r.end === "2024-12-31").map((r) => r.val)).toEqual([0.157]);
  });

  // Citigroup's binding ratio is its standardised one, as its own footnote says; it stays so, as does every other bank.
  it("keeps every other bank on the standardised approach", () => {
    for (const r of BANK_SUPPLEMENTS.filter((x) => x.ticker !== "JPM" && x.line.startsWith("sector:cet1"))) {
      expect(JSON.stringify(r.read), r.ticker).not.toMatch(/Advanced/);
      expect(r.label, r.ticker).not.toMatch(/advanced/);
    }
  });

  // Citigroup's 10-K filed 2026-02-20 (0000831001-26-000011) shows its provisions by asset with no total of its own;
  // PNC's 10-K filed 2026-02-20 (0000713676-26-000020) tags its total under its own concept.
  it("reads the income statement's whole provision for credit losses: Citigroup's four parts (10,178m), PNC's own total (779m)", () => {
    const year = (concept: string, millions: number) => fact(concept, millions * M, {}, "USD", "2025-12-31", "2025-01-01");
    const citi = [
      year("us-gaap:FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal", 9497),
      year("us-gaap:DebtSecuritiesHeldToMaturityExcludingAccruedInterestCreditLossExpenseReversal", 12),
      year("c:FinancingReceivableOtherAssetsCreditLossExpenseReversal", 467),
      year("us-gaap:OffBalanceSheetCreditLossLiabilityCreditLossExpenseReversal", 202),
      year("c:ProvisionForCreditLossBenefitsAndClaimsExpenseReversal", 10265),
      year("us-gaap:ProvisionForLoanLossesExpensed", 9497),
    ];
    expect(only(ruleValues(rule("C", "provisionForCreditLosses"), filing(citi)))).toBe(10178 * M);
    const pnc = [
      year("pnc:FinancingReceivableCreditLossAndOffBalanceSheetCreditLossLiabilityExpenseRecovery", 779),
      year("us-gaap:FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal", 660),
      year("us-gaap:OffBalanceSheetCreditLossLiabilityCreditLossExpenseReversal", 97),
    ];
    expect(only(ruleValues(rule("PNC", "provisionForCreditLosses"), filing(pnc)))).toBe(779 * M);
    // Without the other assets' own concept, Citigroup's parts give no figure: the loans alone are not the provision.
    expect(ruleValues(rule("C", "provisionForCreditLosses"), filing(citi.filter((f) => !f.concept.startsWith("c:")))).size).toBe(0);
  });

  // Raymond James's 10-K filed 2026-11-24 (0000720005-26-000086): the income statement's bank loan benefit of 32m; the
  // standard total it also tags is the cash flow line with legal and regulatory matters (a 15m benefit).
  it("reads Raymond James's bank loan provision from its income statement, not the cash flow line with legal matters", () => {
    const year = (concept: string, millions: number) => fact(concept, millions * M, {}, "USD", "2026-09-30", "2025-10-01");
    const facts = [year("us-gaap:ProvisionForLoanLossesExpensed", -32), year("us-gaap:ProvisionForLoanLeaseAndOtherLosses", -15)];
    expect(only(ruleValues(rule("RJF", "provisionForCreditLosses"), filing(facts)))).toBe(-32 * M);
  });

  // Raymond James's 10-K filed 2026-11-24 (0000720005-26-000086): bank loans 57,845m to unrelated parties; 2,234m + 9m of
  // loans to financial advisors under its own related-party concepts.
  it("reads Raymond James's bank loans without its loans to financial advisors (57,845m)", () => {
    const party = (member: string) => ({ "us-gaap:RelatedPartyTransactionsByRelatedPartyAxis": member });
    const facts = [
      fact("us-gaap:FinancingReceivableExcludingAccruedInterestBeforeAllowanceForCreditLoss", 57845 * M, party("us-gaap:NonrelatedPartyMember"), "USD", "2026-09-30"),
      fact("rjf:FinancingReceivableCurrentlyAffiliatedBeforeAllowanceForCreditLoss", 2234 * M, party("us-gaap:RelatedPartyMember"), "USD", "2026-09-30"),
      fact("rjf:FinancingReceivableNoLongerAffiliatedBeforeAllowanceForCreditLoss", 9 * M, party("us-gaap:RelatedPartyMember"), "USD", "2026-09-30"),
    ];
    expect(only(ruleValues(rule("RJF", "loans"), filing(facts)))).toBe(57845 * M);
  });

  // Northern Trust's 10-Q filed 2026-10-29 (0000073124-26-000066): intangibles by class; software is not deducted.
  it("reads Northern Trust's other intangibles by class, leaving out capitalised software", () => {
    const cls = (member: string) => ({ "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": member });
    const facts = [
      fact("us-gaap:FiniteLivedIntangibleAssetsNet", 57.3 * M, cls("us-gaap:OtherIntangibleAssetsMember"), "USD", "2026-09-30"),
      fact("us-gaap:FiniteLivedIntangibleAssetsNet", 2201 * M, cls("us-gaap:ComputerSoftwareIntangibleAssetMember"), "USD", "2026-09-30"),
    ];
    expect(only(ruleValues(rule("NTRS", "intangibleAssets"), filing(facts)))).toBe(57.3 * M);
  });

  // Rocket's 10-Q filed 2026-10-30 (0001628280-26-068434): Class A and Class L share in earnings; the count needs both.
  it("counts Rocket's shares as Class A plus Class L", () => {
    const cls = (member: string) => ({ "us-gaap:StatementClassOfStockAxis": member });
    const facts = [
      fact("us-gaap:CommonStockSharesOutstanding", 1_912_084_674, cls("us-gaap:CommonClassAMember"), "shares", "2026-09-30"),
      fact("us-gaap:CommonStockSharesOutstanding", 924_439_745, cls("rkt:CommonClassLMember"), "shares", "2026-09-30"),
    ];
    expect(only(ruleValues(rule("RKT", "sharesOutstanding"), filing(facts)))).toBe(2_836_524_419);
    expect(ruleValues(rule("RKT", "sharesOutstanding"), filing(facts.slice(0, 1))).size).toBe(0);
  });

  // Interactive Brokers' 10-Q filed 2026-11-05 (0001381197-26-000163): Class A; the 400 Class B shares carry votes only.
  it("counts Interactive Brokers' Class A shares only", () => {
    const cls = (member: string) => ({ "us-gaap:StatementClassOfStockAxis": member });
    const facts = [
      fact("us-gaap:CommonStockSharesOutstanding", 453_095_018, cls("us-gaap:CommonClassAMember"), "shares", "2026-09-30"),
      fact("us-gaap:CommonStockSharesOutstanding", 400, cls("us-gaap:CommonClassBMember"), "shares", "2026-09-30"),
    ];
    expect(only(ruleValues(rule("IBKR", "sharesOutstanding"), filing(facts)))).toBe(453_095_018);
  });

  // Robinhood's 10-Q filed 2026-10-28 (0001783879-26-000167): Class A and Class B share in earnings; Class C has none.
  it("counts Robinhood's shares as Class A plus Class B, Class C where tagged", () => {
    const cls = (member: string) => ({ "us-gaap:StatementClassOfStockAxis": member });
    const facts = [
      fact("us-gaap:CommonStockSharesOutstanding", 793 * M, cls("us-gaap:CommonClassAMember"), "shares", "2026-09-30"),
      fact("us-gaap:CommonStockSharesOutstanding", 108 * M, cls("us-gaap:CommonClassBMember"), "shares", "2026-09-30"),
    ];
    expect(only(ruleValues(rule("HOOD", "sharesOutstanding"), filing(facts)))).toBe(901 * M);
    expect(only(ruleValues(rule("HOOD", "sharesOutstanding"), filing([...facts, fact("us-gaap:CommonStockSharesOutstanding", 0, cls("us-gaap:CommonClassCMember"), "shares", "2026-09-30")])))).toBe(901 * M);
  });

  // JPMorgan's 10-K filed 2026-02-13 (0001628280-26-008131): goodwill, servicing rights and other intangibles on one line.
  it("splits JPMorgan's combined line into the other intangibles, leaving out goodwill and mortgage servicing rights", () => {
    const facts = [
      fact("jpm:GoodwillServicingAssetsAtFairValueAndOtherIntangibleAssets", 64458 * M),
      fact("us-gaap:Goodwill", 52731 * M),
      fact("us-gaap:ServicingAssetAtFairValueAmount", 9167 * M),
    ];
    expect(only(ruleValues(rule("JPM", "intangibleAssets"), filing(facts)))).toBe(2560 * M);
  });

  it("reads preferred stock at the amount paid in where the balance sheet tags par (PNC)", () => {
    const facts = [
      fact("us-gaap:PreferredStockValue", 0),
      fact("us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", 5758 * M, { "us-gaap:StatementEquityComponentsAxis": "us-gaap:PreferredStockIncludingAdditionalPaidInCapitalMember" }),
      fact("us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", 13164 * M, { "us-gaap:StatementEquityComponentsAxis": "us-gaap:CommonStockIncludingAdditionalPaidInCapitalMember" }),
    ];
    expect(only(ruleValues(rule("PNC", "preferredStock"), filing(facts)))).toBe(5758 * M);
  });

  it("nets Synchrony's retailer share arrangements from its other income", () => {
    const facts = [fact("us-gaap:NoninterestIncome", 520 * M, {}, "USD", "2025-12-31", "2025-01-01"), fact("syf:RetailerShareArrangements", 4005 * M, {}, "USD", "2025-12-31", "2025-01-01")];
    expect(only(ruleValues(rule("SYF", "nonInterestIncome"), filing(facts)))).toBe(-3485 * M);
  });
});

describe("bank supplements: net charge-offs for the credit stress", () => {
  const year = (concept: string, value: number, dimensions: Record<string, string> = {}) => fact(concept, value * M, dimensions, "USD", "2025-12-31", "2025-01-01");
  const CLASS = "us-gaap:FinancingReceivableRecordedInvestmentByClassOfFinancingReceivableAxis";
  const SEGMENT = "us-gaap:FinancingReceivablePortfolioSegmentAxis";
  const WRITE_OFFS = "us-gaap:FinancingReceivableAllowanceForCreditLossesWriteOffs";
  const RECOVERY = "us-gaap:FinancingReceivableExcludingAccruedInterestAllowanceForCreditLossRecovery";

  // American Express's 10-K filed 2026-02-06 (0000004962-26-000080): net write-offs by class, already less recoveries.
  it("adds American Express's net write-offs on card loans, receivables and other loans (4,820m), not the gross or the recoveries", () => {
    const principal = { "axp:NetWriteOffsAxis": "axp:ProvisionsForFinancingReceivableDeductionsNetWriteOffsPrincipalMember" };
    const interest = { "axp:NetWriteOffsAxis": "axp:ProvisionsForFinancingReceivableDeductionsNetWriteOffsInterestAndFeesMember" };
    const facts = [
      year(WRITE_OFFS, 3176, { ...principal, [CLASS]: "axp:CardmemberLoansMember" }),
      year(WRITE_OFFS, 692, { ...interest, [CLASS]: "axp:CardmemberLoansMember" }),
      year(WRITE_OFFS, 745, { [CLASS]: "axp:CardMemberReceivablesMember" }),
      year(WRITE_OFFS, 198, { ...principal, [CLASS]: "axp:OtherLoansMember" }),
      year(WRITE_OFFS, 9, { ...interest, [CLASS]: "axp:OtherLoansMember" }),
      year(WRITE_OFFS, 242, { [CLASS]: "axp:OtherLoansMember" }),
      year("us-gaap:FinancingReceivableAllowanceForCreditLossesRecovery", 988, { [CLASS]: "axp:CardmemberLoansMember" }),
    ];
    expect(only(ruleValues(rule("AXP", "netChargeOffs"), filing(facts)))).toBe(4820 * M);
  });

  // Wells Fargo's 10-K filed 2026-02-24 (0000072971-26-000133): charge-offs 5,195m less recoveries 1,201m.
  it("reads Wells Fargo's net loan charge-offs from its own concept (3,994m)", () => {
    const facts = [
      year("wfc:FinancingReceivableAndNetInvestmentInLeaseExcludingAccruedInterestAllowanceForCreditLossWriteoff", 5195),
      year("wfc:FinancingReceivableAndNetInvestmentInLeaseExcludingAccruedInterestAllowanceForCreditLossWriteoffRecoveryTotal", 3994),
    ];
    expect(only(ruleValues(rule("WFC", "netChargeOffs"), filing(facts)))).toBe(3994 * M);
  });

  // Truist's 10-K filed 2026-02-24 (0000092230-26-000030): total charge-offs 2,108m, recoveries 403m by class, net 1,705m.
  it("takes Truist's recoveries by class off its total charge-offs (1,705m), with no student loans that year", () => {
    const commercial = (member: string) => ({ [SEGMENT]: "us-gaap:CommercialPortfolioSegmentMember", [CLASS]: member });
    const consumer = (member: string) => ({ [SEGMENT]: "us-gaap:ConsumerPortfolioSegmentMember", [CLASS]: member });
    const facts = [
      year(WRITE_OFFS, 2108),
      year(WRITE_OFFS, 461, commercial("tfc:CommercialAndIndustrialMember")),
      year(RECOVERY, 98, commercial("tfc:CommercialAndIndustrialMember")),
      year(RECOVERY, 18, commercial("us-gaap:CommercialRealEstateMember")),
      year(RECOVERY, 2, commercial("us-gaap:ConstructionLoansMember")),
      year(RECOVERY, 5, consumer("us-gaap:ResidentialMortgageMember")),
      year(RECOVERY, 16, consumer("tfc:HomeEquityLendingMember")),
      year(RECOVERY, 102, consumer("us-gaap:AutomobileLoanMember")),
      year(RECOVERY, 120, consumer("tfc:OtherConsumerLendingMember")),
      year(RECOVERY, 42, { [SEGMENT]: "us-gaap:CreditCardReceivablesMember" }),
    ];
    expect(only(ruleValues(rule("TFC", "netChargeOffs"), filing(facts)))).toBe(1705 * M);
  });
});

describe("bank data: goldens from the saved snapshots", () => {
  it("JPMorgan: tangible book value per share and ROTCE, worked by hand from its 10-K", () => {
    // 10-K filed 2026-02-13 (0001628280-26-008131), at 31 December 2025: stockholders' equity 362,438m, preferred
    // 20,045m, goodwill 52,731m, other intangibles 64,458m − 52,731m − 9,167m (servicing rights) = 2,560m;
    // so TCE = 362,438 − 20,045 − 52,731 − 2,560 = 287,102m. At 31 December 2024 (the same 10-K's comparatives,
    // from the 2024 10-K's own lines): 269,269m. Net income to common 2025: 55,681m.
    // JPMorgan's own TCE adds back about 2.9bn of deferred tax on intangibles it does not tag (TBVPS 107.56 reported).
    const bank = sectorOf(snapshot("JPM").sector, "bank")!;
    const fy25 = bank.annual.find((s) => s.fiscalYear === 2025)!;
    const fy24 = bank.annual.find((s) => s.fiscalYear === 2024)!;
    expect(fy25.tangibleCommonEquity!.value).toBe((362438 - 20045 - 52731 - 2560) * M);
    expect(fy24.tangibleCommonEquity!.value).toBe(269269 * M);
    const tbvps = fy25.tangibleCommonEquity!.value / fy25.sharesOutstanding!.value;
    expect(tbvps).toBeCloseTo(287102 / 2696.2, 1);
    expect(tbvps).toBeCloseTo(106.48, 1);
    const rotce = fy25.netIncomeToCommon!.value / ((fy24.tangibleCommonEquity!.value + fy25.tangibleCommonEquity!.value) / 2);
    expect(rotce).toBeCloseTo(55681 / ((269269 + 287102) / 2), 6);
    expect(rotce).toBeCloseTo(0.2002, 3);
  });

  it("Bank of America's CET1 ratio is 11.4% and Schwab's 30.4% at 31 December 2025, read by the cited rules", () => {
    const bac = sectorOf(snapshot("BAC").sector, "bank")!.annual.find((s) => s.fiscalYear === 2025)!;
    expect(bac.cet1Ratio!.value).toBe(0.114);
    expect(bac.cet1Ratio!.source.kind).toBe("reported");
    expect(bac.riskWeightedAssets!.value).toBe(1773000 * M);
    const schw = snapshot("SCHW");
    const schwYear = sectorOf(schw.sector, "bank")!.annual.find((s) => s.fiscalYear === 2025)!;
    expect(schwYear.cet1Ratio!.value).toBe(0.304);
    const source = schwYear.cet1Ratio!.source;
    expect(source.kind === "reported" && schw.filings[source.filing]).toBeTruthy();
  });

  it("every saved member passes the bank gates", () => {
    expect(BANK_BASE_GATES).not.toContain("keyLines");
    const expected: Record<string, string[]> = {};
    for (const ticker of MEMBERS) {
      const gates = bankGates(snapshot(ticker));
      const failed = Object.entries(gates).filter(([, g]) => !g.pass).map(([name]) => name);
      expect(failed, ticker).toEqual(expected[ticker] ?? []);
    }
  });
});

describe("bank gates", () => {
  const jpm = snapshot("JPM");
  it("fail a negative tangible common equity and a net interest income that does not add up", () => {
    const broken = structuredClone(jpm);
    const block = sectorOf(broken.sector, "bank")!;
    const year = block.annual.at(-1)!;
    year.tangibleCommonEquity = { value: -1 * M, source: { kind: "derived", formula: "test: a negative figure" } };
    year.netInterestIncome = { value: year.netInterestIncome!.value * 1.1, source: year.netInterestIncome!.source };
    const gates = bankGates(broken);
    expect(gates.tce?.pass).toBe(false);
    expect(gates.nii?.pass).toBe(false);
  });

  it("fail a CET1 ratio that does not match CET1 over risk-weighted assets", () => {
    const broken = structuredClone(jpm);
    const ltm = sectorOf(broken.sector, "bank")!.ltm!;
    ltm.cet1Ratio = { value: ltm.cet1Ratio!.value + 0.01, source: ltm.cet1Ratio!.source };
    expect(bankGates(broken).cet1?.pass).toBe(false);
  });

  it("fail a missing share count at the latest balance", () => {
    const broken = structuredClone(jpm);
    sectorOf(broken.sector, "bank")!.ltm!.sharesOutstanding = null;
    const gates = bankGates(broken);
    const lines = gates.bankLines!;
    expect(lines.pass || lines.detail).toContain("LTM shares outstanding");
  });

  it("set no CET1 gate for a broker that takes no deposits and reports no CET1 (Robinhood)", () => {
    expect(bankGates(snapshot("HOOD")).cet1).toBeUndefined();
  });
});
