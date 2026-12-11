// The REITs' cited rules of K5 round 2: each reads the filing's own lines, checked against its fiscal 2025 10-K.
import { describe, expect, it } from "vitest";
import { applySupplements, ruleValues, type SupplementFiling } from "@/data/mapping/applySupplements";
import type { CompanyFactsJson, RawFact } from "@/data/mapping/build";
import { REIT_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/reit";
import type { InstanceFact } from "@/data/providers/edgar/instance";

const M = 1e6;
const fact = (concept: string, value: number, end: string, start?: string, extra: Partial<InstanceFact> = {}): InstanceFact =>
  ({ concept, value, unit: "USD", end, ...(start ? { start } : {}), decimals: "-5", dimensions: {}, ...extra }) as InstanceFact;
const tenK = (facts: InstanceFact[]): SupplementFiling => ({ accession: "0000000000-26-000001", form: "10-K", filed: "2026-02-20", facts });
const ruleFor = (ticker: string, line: string) => {
  const found = REIT_SUPPLEMENTS.filter((rule) => rule.ticker === ticker && rule.line === line);
  expect(found, `${ticker} ${line}`).toHaveLength(1);
  return found[0]!;
};
const byEnd = (values: Map<string, { end: string; value: number }>): Record<string, number> => Object.fromEntries([...values.values()].map((v) => [v.end, v.value]));
const YEAR = ["2025-12-31", "2025-01-01"] as const;

describe("WY: its real estate is its timberlands", () => {
  it("reads the gain on sale of timberlands, not the lumber mill's, and the timberlands as its real estate", () => {
    const gains = ruleValues(
      ruleFor("WY", "sector:gainsOnSale"),
      tenK([
        fact("us-gaap:GainLossOnSaleOfProperty", 266 * M, ...YEAR),
        fact("us-gaap:GainLossOnDispositionOfAssets", 29 * M, ...YEAR),
        fact("us-gaap:GainLossOnSaleOfProperty", 84 * M, "2023-12-31", "2023-01-01"),
      ]),
    );
    expect(byEnd(gains)).toEqual({ "2025-12-31": 266 * M, "2023-12-31": 84 * M });
    const cost = ruleValues(
      ruleFor("WY", "sector:realEstateAtCost"),
      tenK([fact("wy:TimberAndTimberLandsAtCostLessDepletion", 11_533 * M, "2025-12-31"), fact("us-gaap:PropertyPlantAndEquipmentGross", 6_578 * M, "2025-12-31")]),
    );
    expect(byEnd(cost)).toEqual({ "2025-12-31": 11_533 * M });
    expect(ruleFor("WY", "sector:gainsOnSale").mode).toBe("fill");
  });
});

describe("REG: cash without restricted cash", () => {
  it("takes the restricted cash off the total, and gives nothing where the filing does not tag it apart", () => {
    const rule = ruleFor("REG", "cashAndCashEquivalents");
    expect(rule.mode).toBe("replace");
    const TOTAL = "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
    const values = ruleValues(
      rule,
      tenK([fact(TOTAL, 120.7 * M, "2025-12-31"), fact("us-gaap:RestrictedCashAndCashEquivalents", 16.0 * M, "2025-12-31"), fact(TOTAL, 91.4 * M, "2023-12-31")]),
    );
    expect(Object.keys(byEnd(values))).toEqual(["2025-12-31"]);
    expect(byEnd(values)["2025-12-31"]).toBeCloseTo(104.7 * M, 0);
  });
});

describe("Debt as the balance sheet states it: O, KIM, EQIX, VMRK", () => {
  const at = (concept: string, value: number, end = "2025-12-31") => fact(concept, value * M, end);
  const debt = (ticker: string, facts: InstanceFact[]) => {
    const rule = ruleFor(ticker, "longTermDebt");
    expect(rule.mode).toBe("replace");
    return byEnd(ruleValues(rule, tenK(facts)));
  };

  it("adds O's four lines and takes off the commercial paper the short-term debt carries; nothing where the paper is not tagged", () => {
    const values = debt("O", [
      at("us-gaap:NotesPayable", 25_031.9),
      at("us-gaap:LoansPayable", 1_701.6),
      at("us-gaap:SecuredDebt", 37.8),
      at("o:RevolvingCreditFacilityAndCommercialPaper", 2_023.4),
      at("us-gaap:CommercialPaper", 516.8),
      at("us-gaap:NotesPayable", 22_657.6, "2024-12-31"),
      at("o:RevolvingCreditFacilityAndCommercialPaper", 1_130.2, "2024-12-31"),
    ]);
    expect(Object.keys(values)).toEqual(["2025-12-31"]);
    // With the commercial paper as short-term debt: the balance sheet's 28,794.7m.
    expect(values["2025-12-31"]! + 516.8 * M).toBeCloseTo(28_794.7 * M, -4);
  });

  it("adds KIM's mortgages payable to its notes", () => {
    expect(debt("KIM", [at("us-gaap:NotesPayable", 7_718.7), at("us-gaap:SecuredDebt", 467.2), at("us-gaap:LongTermDebt", 7_718.7)])["2025-12-31"]).toBeCloseTo(8_185.9 * M, -4);
  });

  it("adds EQIX's mortgage and loans payable to its senior notes, and leaves its finance leases out", () => {
    const values = debt("EQIX", [at("us-gaap:SeniorLongTermNotes", 16_910), at("us-gaap:LongTermLoansPayable", 686), at("us-gaap:FinanceLeaseLiabilityNoncurrent", 2_355)]);
    // With the current portions (1,316m) as short-term debt: 18,912m.
    expect(values["2025-12-31"]! + 1_316 * M).toBeCloseTo(18_912 * M, -4);
    expect(ruleFor("EQIX", "longTermDebt").why).toContain("finance lease liabilities (2,355m) are left out");
  });

  it("gives VMRK the balance sheet's debt, commercial paper apart: 17,002.0m at September 2026, AvalonBay's 9,328.6m at its 2025 year end", () => {
    const values = debt("VMRK", [
      at("us-gaap:LongTermDebt", 17_002.008, "2026-09-30"),
      at("us-gaap:CommercialPaper", 1_021.255, "2026-09-30"),
      at("us-gaap:LongTermDebt", 9_328.552),
      at("us-gaap:CommercialPaper", 739.608),
    ]);
    // With the commercial paper as short-term debt, the balance sheet's total.
    expect(values["2026-09-30"]! + 1_021.255 * M).toBeCloseTo(17_002.008 * M, -4);
    expect(values["2025-12-31"]! + 739.608 * M).toBeCloseTo(9_328.552 * M, -4);
  });
});

describe("SBAC: dividends per share tagged only by dividend", () => {
  it("adds the four of fiscal 2025, per share", () => {
    const rule = ruleFor("SBAC", "sector:dividendsDeclaredPerShare");
    expect(rule).toMatchObject({ unit: "USD/shares", annualOnly: true, combine: "sum" });
    const facts = ["Q1", "Q2", "Q3", "Q4"].map((quarter) =>
      fact("us-gaap:CommonStockDividendsPerShareCashPaid", 1.11, ...YEAR, { unit: "USD/shares", dimensions: { "us-gaap:DividendsAxis": `sbac:O2025${quarter}DividendsMember` } }),
    );
    expect(byEnd(ruleValues(rule, tenK(facts)))["2025-12-31"]).toBeCloseTo(4.44, 6);
    // Three of the four is not the year.
    expect(byEnd(ruleValues(rule, tenK(facts.slice(1))))).toEqual({});
  });
});

describe("FRT and UDR: preferred stock from the equity statement's column", () => {
  it("reads the preferred column's balance, not the series one at a time", () => {
    const column = { "us-gaap:StatementEquityComponentsAxis": "us-gaap:PreferredStockMember" };
    const TOTAL = "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest";
    for (const [ticker, amount] of [["FRT", 159.8], ["UDR", 43.2]] as const) {
      const values = ruleValues(
        ruleFor(ticker, "sector:preferredStock"),
        tenK([fact(TOTAL, amount * M, "2025-12-31", undefined, { dimensions: column }), fact(TOTAL, 3_319 * M, "2025-12-31"), fact("us-gaap:PreferredStockValue", 150 * M, "2025-12-31", undefined, { dimensions: { "us-gaap:StatementClassOfStockAxis": "x:SeriesMember" } })]),
      );
      expect(byEnd(values), ticker).toEqual({ "2025-12-31": amount * M });
    }
  });
});

describe("CCI: financing payments as payments, whichever sign the 10-K gave them", () => {
  it("files each year's payment positive: 2022 to 2025 from the 10-Ks that tag them negative, 2021 from the one that tags it positive", () => {
    const CONCEPT = "us-gaap:PaymentsOfDividendsCommonStock";
    const year = (y: number, value: number) => fact(CONCEPT, value * M, `${y}-12-31`, `${y}-01-01`);
    const annual = (filed: string, accession: string, facts: InstanceFact[]): SupplementFiling => ({ accession, form: "10-K", filed, facts });
    const filings = [
      annual("2026-02-23", "0001051470-26-000016", [year(2025, -2_080), year(2024, -2_729), year(2023, -2_723)]),
      annual("2025-03-14", "0001051470-25-000089", [year(2024, -2_729), year(2023, -2_723), year(2022, -2_602)]),
      annual("2024-02-23", "0001051470-24-000062", [year(2023, 2_723), year(2022, 2_602), year(2021, 2_373)]),
      annual("2023-02-24", "0001051470-23-000041", [year(2022, 2_602), year(2021, 2_373), year(2020, 2_183)]),
      { accession: "0001051470-26-000090", form: "10-Q", filed: "2026-11-04", facts: [fact(CONCEPT, 1_384 * M, "2026-09-30", "2026-01-01")] },
    ];
    // The company facts as the SEC gives them: each year as its latest 10-K tagged it.
    const row = (y: number, value: number, filed: string): RawFact => ({ start: `${y}-01-01`, end: `${y}-12-31`, val: value * M, accn: "x", form: "10-K", filed });
    const ytd = (value: number, filed: string): RawFact => ({ start: "2026-01-01", end: "2026-09-30", val: value * M, accn: "q", form: "10-Q", filed });
    const facts: CompanyFactsJson = {
      facts: {
        "us-gaap": {
          PaymentsOfDividendsCommonStock: {
            units: { USD: [row(2021, 2_373, "2024-02-23"), row(2022, -2_602, "2025-03-14"), row(2023, -2_723, "2026-02-23"), row(2024, -2_729, "2026-02-23"), row(2025, -2_080, "2026-02-23"), ytd(1_384, "2026-11-04")] },
          },
        },
      },
    };
    const rules = REIT_SUPPLEMENTS.filter((rule) => rule.ticker === "CCI" && rule.line === "dividendsPaid");
    expect(rules).toHaveLength(3);
    const { facts: out } = applySupplements(facts, rules, filings);
    // The line reads its first tag, where every year now sits: each year's rows must agree on the sign (build.ts takes
    // the sign most filings give), and give the payment positive.
    const rows = out.facts["us-gaap"]!.PaymentsOfDividends!.units!.USD!;
    const signs: Record<string, number[]> = {};
    for (const r of rows) (signs[`${r.start}..${r.end}`] ??= []).push(r.val / M);
    const majority = (values: number[]) => values.filter((v) => v > 0).length > values.filter((v) => v < 0).length;
    for (const [y, amount] of [[2020, 2_183], [2021, 2_373], [2022, 2_602], [2023, 2_723], [2024, 2_729], [2025, 2_080]] as const) {
      const values = signs[`${y}-01-01..${y}-12-31`]!;
      expect(majority(values), `${y}: ${values.join(", ")}`).toBe(true);
      expect(values.every((v) => Math.abs(v) === amount)).toBe(true);
    }
    // The year to date sits under the same tag, as the 10-Q tagged it, so the twelve months subtract like from like.
    expect(signs["2026-01-01..2026-09-30"]).toEqual([1_384]);
    for (const line of ["debtRepayment", "commonStockRepurchased"]) expect(REIT_SUPPLEMENTS.filter((rule) => rule.ticker === "CCI" && rule.line === line)).toHaveLength(2);
  });
});

describe("Real estate depreciation where the filing separates it: UDR, INVH, EQIX, IRM", () => {
  const line = (ticker: string, facts: InstanceFact[]) => byEnd(ruleValues(ruleFor(ticker, "sector:realEstateDepreciation"), tenK(facts)))["2025-12-31"];
  it("reads each REIT's real estate depreciation, or its total less a tagged part that is not real estate's", () => {
    expect(line("UDR", [fact("us-gaap:DepreciationNonproduction", 654.1 * M, ...YEAR), fact("us-gaap:DepreciationDepletionAndAmortization", 680.0 * M, ...YEAR)])).toBeCloseTo(654.1 * M, -4);
    const homes = { "us-gaap:PropertyPlantAndEquipmentByTypeAxis": "invh:ComponentsOfPropertiesMember" };
    expect(line("INVH", [fact("us-gaap:Depreciation", 728.7 * M, ...YEAR, { dimensions: homes }), fact("us-gaap:Depreciation", 746.9 * M, ...YEAR)])).toBeCloseTo(728.7 * M, -4);
    expect(line("EQIX", [fact("us-gaap:DepreciationDepletionAndAmortization", 2_050 * M, ...YEAR), fact("us-gaap:AmortizationOfIntangibleAssets", 200 * M, ...YEAR)])).toBeCloseTo(1_850 * M, -4);
    const leases = { "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": "irm:LeasesAcquiredInPlaceandTenantRelationshipsMember" };
    const customers = { "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": "irm:CustomerAndSupplierRelationshipsMember" };
    expect(
      line("IRM", [
        fact("us-gaap:Depreciation", 730.9 * M, ...YEAR),
        fact("us-gaap:AmortizationOfIntangibleAssets", 7.4 * M, ...YEAR, { dimensions: leases }),
        fact("us-gaap:AmortizationOfIntangibleAssets", 163.6 * M, ...YEAR, { dimensions: customers }),
      ]),
    ).toBeCloseTo(738.3 * M, -4);
    // Only these four REITs separate it.
    expect(new Set(REIT_SUPPLEMENTS.filter((rule) => rule.line === "sector:realEstateDepreciation").map((rule) => rule.ticker))).toEqual(new Set(["UDR", "INVH", "EQIX", "IRM"]));
  });
});

describe("IRM: property revenue is storage rental", () => {
  it("reads the storage rental on the product axis alone, not the service revenue or a segment's part", () => {
    const product = (member: string, extra: Record<string, string> = {}) => ({ dimensions: { "srt:ProductOrServiceAxis": member, ...extra } });
    const CONCEPT = "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax";
    const values = ruleValues(
      ruleFor("IRM", "sector:rentalRevenue"),
      tenK([
        fact(CONCEPT, 4_052.5 * M, ...YEAR, product("irm:StorageRentalMember")),
        fact(CONCEPT, 2_849.2 * M, ...YEAR, product("irm:ServiceMember")),
        fact(CONCEPT, 797.0 * M, ...YEAR, product("irm:StorageRentalMember", { "us-gaap:StatementBusinessSegmentsAxis": "irm:GlobalDataCenterBusinessMember" })),
        fact(CONCEPT, 6_901.7 * M, ...YEAR),
      ]),
    );
    expect(byEnd(values)).toEqual({ "2025-12-31": 4_052.5 * M });
  });
});
