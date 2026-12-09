import { describe, expect, it } from "vitest";
import { TARGETS } from "@/data/mapping/applySupplements";
import { buildCompanyFinancials, type CompanyFactsJson, type RawFact } from "@/data/mapping/build";
import {
  applyCashFlowStatement,
  cashFlowFigures,
  cashFlowNeeds,
  cashFlowStructure,
  NO_CAPEX_TAG,
  type MetaLinks,
} from "@/data/mapping/cashFlowStatement";
import type { InstanceFact } from "@/data/providers/edgar/instance";

/** A MetaLinks.json with one statement role whose calculation lines are given as [name, parent, weight, label]. */
function metaLinks(lines: [string, string, number, string?][], role = "http://example.com/role/ConsolidatedStatementsOfCashFlows"): MetaLinks {
  const tag: NonNullable<NonNullable<MetaLinks["instance"]>[string]["tag"]> = {};
  for (const [name, parent, weight, label] of lines) {
    tag[name] = {
      calculation: { [role]: { parentTag: parent, weight, order: 1 } },
      lang: { "en-us": { role: { label: name, ...(label ? { terseLabel: label } : {}) } } },
    };
  }
  return { instance: { "x.htm": { report: { R6: { role, groupType: "statement", menuCat: "Statements" } }, tag } } };
}

const OPERATING = "us-gaap_NetCashProvidedByUsedInOperatingActivities";
const INVESTING = "us-gaap_NetCashProvidedByUsedInInvestingActivities";
const CHANGE = "us-gaap_CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect";

const fact = (concept: string, start: string, end: string, value: number, dimensions: Record<string, string> = {}): InstanceFact => ({
  concept,
  value,
  unit: "USD",
  start,
  end,
  decimals: "-6",
  dimensions,
});

describe("the cash flow statement's structure", () => {
  // Microsoft's: one add-back under its own tag, and purchases of property; the note's parts are not lines.
  const microsoft = metaLinks([
    [OPERATING, CHANGE, 1],
    [INVESTING, CHANGE, 1],
    ["us-gaap_NetIncomeLoss", OPERATING, 1],
    ["msft_DepreciationAmortizationAndOther", OPERATING, 1, "Depreciation, amortization, and other"],
    ["us-gaap_AmortizationOfDebtDiscountPremium", OPERATING, 1],
    ["us-gaap_OperatingLeaseRightOfUseAssetAmortizationExpense", OPERATING, 1],
    ["us-gaap_PaymentsToAcquirePropertyPlantAndEquipment", INVESTING, -1, "Additions to property and equipment"],
    ["us-gaap_PaymentsToAcquireBusinessesNetOfCashAcquired", INVESTING, -1],
    ["us-gaap_PaymentsToAcquireInvestments", INVESTING, -1],
  ]);

  it("finds the add-back and the purchases of property, and nothing else", () => {
    const structure = cashFlowStructure(microsoft)!;
    expect(structure.depreciation.map((line) => line.concept)).toEqual(["msft:DepreciationAmortizationAndOther"]);
    expect(structure.capitalExpenditure.map((line) => line.concept)).toEqual(["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment"]);
    expect(structure.depreciation[0]!.label).toBe("Depreciation, amortization, and other");
  });

  it("reads each column's figures with the calculation's sign", () => {
    const structure = cashFlowStructure(microsoft)!;
    const figures = cashFlowFigures(structure, [
      fact("us-gaap:NetCashProvidedByUsedInOperatingActivities", "2025-07-01", "2026-06-30", 136_000),
      fact("us-gaap:NetCashProvidedByUsedInInvestingActivities", "2025-07-01", "2026-06-30", -120_000),
      fact("msft:DepreciationAmortizationAndOther", "2025-07-01", "2026-06-30", 38_534),
      fact("us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "2025-07-01", "2026-06-30", 115_948),
      // A quarter's figure from the income statement is not a column of the cash flow statement.
      fact("msft:DepreciationAmortizationAndOther", "2026-04-01", "2026-06-30", 11_000),
    ]);
    expect(figures.depreciation).toMatchObject([{ start: "2025-07-01", end: "2026-06-30", value: 38_534 }]);
    expect(figures.capitalExpenditure).toMatchObject([{ value: -115_948 }]);
  });

  it("leaves out contract costs, outage deferrals and nuclear fuel, but reads a name past its 'Excluding'", () => {
    const structure = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["crwd_DepreciationAndAmortizationExcludingIntangibleAssetsAndDeferredContractAcquisitionCosts", OPERATING, 1],
        ["crwd_AmortizationOfDeferredContractAcquisitionCosts", OPERATING, 1],
        ["us-gaap_AmortizationOfIntangibleAssets", OPERATING, 1],
        ["aep_AmortizationOfNuclearFuel", OPERATING, 1],
        ["aep_AmortizationDeferralOfIncrementalNuclearRefuelingOutageExpensesNet", OPERATING, -1],
        ["us-gaap_PaymentsToAcquirePropertyPlantAndEquipment", INVESTING, -1],
      ]),
    )!;
    expect(structure.depreciation.map((line) => line.concept)).toEqual([
      "crwd:DepreciationAndAmortizationExcludingIntangibleAssetsAndDeferredContractAcquisitionCosts",
      "us-gaap:AmortizationOfIntangibleAssets",
    ]);
  });

  it("takes the line named for property and equipment, not an acquisition or assets built for others beside it", () => {
    const structure = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["us-gaap_PaymentsForConstructionInProcess", INVESTING, -1, "Construction Expenditures"],
        ["us-gaap_PaymentsToAcquireProductiveAssets", INVESTING, -1, "Acquisitions of Generation Facilities"],
        ["us-gaap_PaymentsToAcquireOtherProductiveAssets", INVESTING, -1, "Payment for purchase of plant and assets"],
      ]),
    )!;
    expect(structure.capitalExpenditure.map((line) => line.concept)).toEqual(["us-gaap:PaymentsForConstructionInProcess"]);
    const southwest = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["us-gaap_PaymentsForConstructionInProcess", INVESTING, -1, "Assets constructed for others"],
        ["us-gaap_PaymentsToAcquireProductiveAssets", INVESTING, -1, "Capital expenditures"],
      ]),
    )!;
    expect(southwest.capitalExpenditure.map((line) => line.concept)).toEqual(["us-gaap:PaymentsToAcquireProductiveAssets"]);
  });

  it("reads a company's own label over the standard one, and counts a line beside the main one that it calls capital spending", () => {
    // Trane: the productive-assets tag with the standard label as its terse label and "Capital expenditures" as its own.
    const trane = metaLinks([
      [OPERATING, CHANGE, 1],
      [INVESTING, CHANGE, 1],
      ["us-gaap_NetCashProvidedByUsedInInvestingActivitiesContinuingOperations", INVESTING, 1],
      ["us-gaap_PaymentsToAcquireProductiveAssets", "us-gaap_NetCashProvidedByUsedInInvestingActivitiesContinuingOperations", -1],
    ]);
    trane.instance!["x.htm"]!.tag!["us-gaap_PaymentsToAcquireProductiveAssets"]!.lang = {
      "en-us": { role: { label: "Payments to Acquire Productive Assets", terseLabel: "Payments to Acquire Productive Assets", negatedLabel: "Capital expenditures" } },
    };
    const structure = cashFlowStructure(trane)!;
    expect(structure.capitalExpenditure.map((line) => line.label)).toEqual(["Capital expenditures"]);
    expect(structure.noCapitalExpenditureLine).toBe(false);
    // Alliant: utility construction under the property tag, other construction under the productive-assets tag.
    const alliant = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["us-gaap_PaymentsToAcquireOtherPropertyPlantAndEquipment", INVESTING, -1, "Utility construction and acquisition expenditures"],
        ["us-gaap_PaymentsToAcquireOtherProductiveAssets", INVESTING, -1, "Other construction and acquisition expenditures"],
      ]),
    )!;
    expect(alliant.capitalExpenditure).toHaveLength(2);
  });

  it("sums a line split by one axis (CMS Energy), and an entity split only into the company without and with its VIEs (Valero)", () => {
    const structure = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["us-gaap_PaymentsToAcquirePropertyPlantAndEquipment", INVESTING, -1],
      ]),
    )!;
    const year = ["2025-01-01", "2025-12-31"] as const;
    const total = fact("us-gaap:NetCashProvidedByUsedInInvestingActivities", ...year, -4_000);
    const capex = "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment";
    const cms = cashFlowFigures(structure, [
      total,
      fact(capex, ...year, 3_824, { "us-gaap:PropertyPlantAndEquipmentByTypeAxis": "cms:OngoingCapitalExpendituresMember" }),
      fact(capex, ...year, 0, { "us-gaap:PropertyPlantAndEquipmentByTypeAxis": "cms:CovertPlantAcquisitionMember" }),
      // The co-registrant's own figure is not the company's.
      fact(capex, ...year, 3_314, { "dei:LegalEntityAxis": "cms:ConsumersEnergyCompanyMember" }),
    ]);
    expect(cms.capitalExpenditure).toMatchObject([{ value: -3_824 }]);
    const valero = cashFlowFigures(structure, [
      total,
      fact(capex, ...year, 719, { "srt:ConsolidatedEntitiesAxis": "srt:ConsolidatedEntityExcludingVariableInterestEntitiesVIEMember" }),
      fact(capex, ...year, 71, { "srt:ConsolidatedEntitiesAxis": "vlo:VariableInterestEntityPrimaryBeneficiaryDiamondGreenDieselHoldingsLLCMember" }),
    ]);
    expect(valero.capitalExpenditure).toMatchObject([{ value: -790 }]);
    const parentOnly = cashFlowFigures(structure, [total, fact(capex, ...year, 1, { "srt:ConsolidatedEntitiesAxis": "srt:ParentCompanyMember" })]);
    expect(parentOnly.capitalExpenditure).toEqual([]);
  });

  it("says when the investing section has no purchase of property at all (AppLovin), and uses capitalized software when it is the only one (Veeva)", () => {
    const applovin = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["us-gaap_PaymentsForProceedsFromOtherInvestingActivities", INVESTING, -1],
      ]),
    )!;
    expect(applovin.noCapitalExpenditureLine).toBe(true);
    const figures = cashFlowFigures(applovin, [fact("us-gaap:NetCashProvidedByUsedInInvestingActivities", "2025-01-01", "2025-12-31", 358)]);
    expect(figures.noCapitalExpenditure).toEqual([{ start: "2025-01-01", end: "2025-12-31" }]);
    const veeva = cashFlowStructure(
      metaLinks([
        [OPERATING, CHANGE, 1],
        [INVESTING, CHANGE, 1],
        ["us-gaap_PaymentsForSoftware", INVESTING, -1, "Long-term assets"],
        ["us-gaap_PaymentsToAcquireAvailableForSaleSecuritiesDebt", INVESTING, -1],
      ]),
    )!;
    expect(veeva.capitalExpenditure.map((line) => line.concept)).toEqual(["us-gaap:PaymentsForSoftware"]);
    expect(veeva.noCapitalExpenditureLine).toBe(false);
  });

  it("finds no statement in a MetaLinks without calculations", () => {
    expect(cashFlowStructure({ instance: { "x.htm": { tag: { [INVESTING]: {} } } } })).toBeNull();
  });
});

// ── Applying the figures to a company's facts ────────────────────────────────

const identity = { ticker: "TEST", cik: "0000000001", name: "Test", sic: null, sicDescription: null, exchange: null, fiscalYearEnd: "1231" };
const row = (start: string, end: string, val: number, form: string, filed: string, accn: string): RawFact => ({ start, end, val, accn, form, filed, fy: null, fp: null });

/** A company whose 10-K tags capital expenditure one way and whose 10-Q another, with a note's rounded D&A parts. */
function facts(): CompanyFactsJson {
  const k = (start: string, end: string, val: number) => row(start, end, val, "10-K", "2026-02-15", "0000000001-26-000001");
  const q = (start: string, end: string, val: number) => row(start, end, val, "10-Q", "2026-11-01", "0000000001-26-000009");
  const fy24 = ["2024-01-01", "2024-12-31"] as const;
  const fy25 = ["2025-01-01", "2025-12-31"] as const;
  const ytd25 = ["2025-01-01", "2025-09-30"] as const;
  const ytd26 = ["2026-01-01", "2026-09-30"] as const;
  return {
    facts: {
      "us-gaap": {
        Revenues: { units: { USD: [k(...fy24, 1_000e6), k(...fy25, 1_200e6), q(...ytd25, 900e6), q(...ytd26, 1_000e6)] } },
        NetIncomeLoss: { units: { USD: [k(...fy24, 100e6), k(...fy25, 120e6), q(...ytd25, 90e6), q(...ytd26, 100e6)] } },
        NetCashProvidedByUsedInOperatingActivities: { units: { USD: [k(...fy24, 300e6), k(...fy25, 320e6), q(...ytd25, 240e6), q(...ytd26, 250e6)] } },
        PaymentsToAcquireProductiveAssets: { units: { USD: [k(...fy24, 150e6), k(...fy25, 160e6)] } },
        PaymentsToAcquirePropertyPlantAndEquipment: { units: { USD: [q(...ytd25, 110e6), q(...ytd26, 130e6)] } },
        Depreciation: { units: { USD: [k(...fy24, 1_100e6), k(...fy25, 1_300e6)] } },
        AmortizationOfIntangibleAssets: { units: { USD: [k(...fy24, 200e6), k(...fy25, 300e6)] } },
      },
    },
  };
}

describe("applying the statement's figures", () => {
  it("asks for the statements when a line is missing, tagged inconsistently, or added from rounded parts", () => {
    const before = buildCompanyFinancials({ identity, facts: facts(), retrievedAt: "2026-12-09T00:00:00Z" });
    // Capital expenditure for the last twelve months cannot be built across two tags; D&A is 1,100 + 200 and 1,300 + 300.
    expect(before.ltm.cashFlowStatement!.capitalExpenditure).toBeNull();
    expect(before.annual.cashFlowStatements.at(-1)!.depreciationAndAmortization).toMatchObject({ value: 1_600e6, source: { kind: "derived" } });
    expect(cashFlowNeeds(before, new Set())).toEqual({ capitalExpenditure: true, depreciation: true });
    // A supplement that already reads the line leaves it to the supplement.
    expect(cashFlowNeeds(before, new Set(["capitalExpenditure", "depreciationAndAmortization"]))).toEqual({ capitalExpenditure: false, depreciation: false });
  });

  it("files every period under one tag, so the last twelve months work, and the add-back replaces the note's parts", () => {
    const tenK = { accession: "0000000001-26-000001", form: "10-K", filed: "2026-02-15" };
    const tenQ = { accession: "0000000001-26-000009", form: "10-Q", filed: "2026-11-01" };
    const part = (value: number) => [{ concept: "x:DepreciationAmortizationAndOther", label: "Depreciation, amortization, and other", value }];
    const { facts: out, applied } = applyCashFlowStatement(
      facts(),
      [
        {
          ...tenK,
          figures: {
            depreciation: [
              { start: "2024-01-01", end: "2024-12-31", value: 1_234e6, parts: part(1_234e6) },
              { start: "2025-01-01", end: "2025-12-31", value: 1_456e6, parts: part(1_456e6) },
            ],
            capitalExpenditure: [
              { start: "2024-01-01", end: "2024-12-31", value: -150e6, parts: [{ concept: "us-gaap:PaymentsToAcquireProductiveAssets", label: "Capital expenditures", value: -150e6 }] },
              { start: "2025-01-01", end: "2025-12-31", value: -160e6, parts: [{ concept: "us-gaap:PaymentsToAcquireProductiveAssets", label: "Capital expenditures", value: -160e6 }] },
            ],
            noCapitalExpenditure: [],
          },
        },
        {
          ...tenQ,
          figures: {
            depreciation: [
              { start: "2025-01-01", end: "2025-09-30", value: 1_000e6, parts: part(1_000e6) },
              { start: "2026-01-01", end: "2026-09-30", value: 1_100e6, parts: part(1_100e6) },
            ],
            capitalExpenditure: [
              { start: "2025-01-01", end: "2025-09-30", value: -110e6, parts: [{ concept: "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", label: "Capital expenditures", value: -110e6 }] },
              { start: "2026-01-01", end: "2026-09-30", value: -130e6, parts: [{ concept: "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", label: "Capital expenditures", value: -130e6 }] },
            ],
            noCapitalExpenditure: [],
          },
        },
      ],
      { capitalExpenditure: true, depreciation: true },
      TARGETS,
    );
    const company = buildCompanyFinancials({ identity, facts: out, retrievedAt: "2026-12-09T00:00:00Z" });
    // 160 + 130 − 110
    expect(company.ltm.cashFlowStatement!.capitalExpenditure!.value).toBe(-180e6);
    const da = company.annual.cashFlowStatements.at(-1)!.depreciationAndAmortization!;
    expect(da).toMatchObject({ value: 1_456e6, source: { kind: "reported", taxonomy: "filing", tag: "x:DepreciationAmortizationAndOther" } });
    expect(company.ltm.cashFlowStatement!.depreciationAndAmortization!.value).toBe(1_456e6 + 1_100e6 - 1_000e6);
    expect(applied.find((entry) => entry.line === "depreciationAndAmortization")!.labels).toEqual(["Depreciation, amortization, and other"]);
    // The capital expenditure figures the company facts already state are kept, refiled under one tag.
    expect(applied.find((entry) => entry.line === "capitalExpenditure")!.alreadyRight).toHaveLength(4);
  });

  it("files 0 where the statement has no purchase line", () => {
    const { facts: out, applied } = applyCashFlowStatement(
      facts(),
      [
        {
          accession: "0000000001-26-000001",
          form: "10-K",
          filed: "2026-02-15",
          figures: { depreciation: [], capitalExpenditure: [], noCapitalExpenditure: [{ start: "2025-01-01", end: "2025-12-31" }] },
        },
      ],
      { capitalExpenditure: true, depreciation: false },
      TARGETS,
    );
    expect(applied[0]!.zero).toEqual(["2025-01-01..2025-12-31"]);
    const company = buildCompanyFinancials({ identity, facts: out, retrievedAt: "2026-12-09T00:00:00Z" });
    expect(company.annual.cashFlowStatements.at(-1)!.capitalExpenditure).toMatchObject({ value: -0, source: { tag: NO_CAPEX_TAG } });
  });
});
