// Prologis's and Simon Property Group's REIT lines for fiscal 2024 and 2025, entered by hand from their fiscal 2025
// 10-K filings' XBRL (fiscal 2024 from the comparative columns), for the REIT engine's tests until the REIT mapping
// fills them. The base statements are the saved fixtures (tests/fixtures/kinds/PLD.json, SPG.json). Every amount names
// its tag and, for a dimensional fact, the dimension it was read from; derived lines carry their formula. Amounts in
// dollars.
//
// Filings (indexes into each fixture's `filings`):
//   PLD 6   0001193125-26-051453  10-K for fiscal 2025, filed 2026-02-13 (CIK 0001045609)
//   SPG 16  0001104659-26-019419  10-K for fiscal 2025, filed 2026-02-25 (CIK 0001063761)
//
// Lines beside the REIT contract (operatingPartnershipInterest, reportedFfo, reportedFfoPerShare) are the names the
// data builder is adding; the engine reads them by name. Reported FFO is not tagged in either filing's XBRL, so it is
// read from the 10-K's FFO reconciliation in Item 7 (a document source with the passage quoted).

import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { SectorBlockOf, SectorStatement } from "@/data/sector";
import pldBase from "../../fixtures/kinds/PLD.json";
import spgBase from "../../fixtures/kinds/SPG.json";

type ReitStatement = SectorStatement<"reit">;
interface ExtraLines {
  operatingPartnershipInterest: SourcedValue | null;
  reportedFfo: SourcedValue | null;
  reportedFfoPerShare: SourcedValue | null;
}

const K = 1e3;

const flowOf =
  (filing: number) =>
  (year: number, taxonomy: string, tag: string, value: number, note?: string): SourcedValue => ({
    value,
    source: { kind: "reported", taxonomy, tag, filing, start: `${year}-01-01`, end: `${year}-12-31`, ...(note ? { note } : {}) },
  });
const pointOf =
  (filing: number) =>
  (year: number, taxonomy: string, tag: string, value: number, note?: string): SourcedValue => ({
    value,
    source: { kind: "reported", taxonomy, tag, filing, end: `${year}-12-31`, ...(note ? { note } : {}) },
  });
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });
const document = (value: number, label: string, quote: string, note?: string): SourcedValue => ({
  value,
  source: { kind: "document", location: "10-K, Item 7, funds from operations", label, quote, ...(note ? { note } : {}) },
});

const header = (year: number) => ({ date: `${year}-12-31`, period: "FY" as const, fiscalYear: year });
const noBalances = {
  realEstateAtCost: null,
  accumulatedDepreciation: null,
  realEstateNet: null,
  developmentAtCost: null,
  incomeInvestments: null,
  operatingPartnershipUnits: null,
  operatingPartnershipInterest: null,
  preferredStock: null,
  sharesOutstanding: null,
  debtMaturingYear1: null,
  debtMaturingYear2: null,
  debtMaturingYear3: null,
  debtMaturingYear4: null,
  debtMaturingYear5: null,
  debtMaturingAfter: null,
};

// ── Prologis ─────────────────────────────────────────────────────────────────

const pFlow = flowOf(6);
const pPoint = pointOf(6);
const PLD_OP = "srt:ConsolidatedEntitiesAxis=srt:PartnershipInterestMember";

/** Prologis, by hand (thousands of dollars unless named). */
export const PLD_HAND = {
  2025: {
    rentalRevenue: 8_158_904, // pld:RentalRevenue
    rentalExpenses: 1_964_137, // us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment
    depreciation: 2_626_028, // us-gaap:DepreciationAndAmortization (all D&A; PLD's FFO adds back 2,539m of real estate D&A)
    developmentGains: 257_731, // pld:GainsOnDispositionsOfDevelopmentPropertiesAndLandNet
    otherGains: 685_831, // pld:GainsOnOtherDispositionsOfInvestmentsInRealEstateNet
    netIncomeToCommon: 3_322_349, // us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic
    opNetIncomeToCommon: 3_403_353, // the same tag, PLD_OP: the operating partnership's net income to all common unitholders
    straightLineRent: 691_090, // pld:StraightLineRentsAndAmortizationOfAboveAndBelowMarketLeases
    dividendsPerShare: 4.04, // us-gaap:CommonStockDividendsPerShareCashPaid, dollars (the Declared tag carries 0.03, a stray)
    realEstateAtCost: 95_129_356, // us-gaap:RealEstateInvestmentPropertyAtCost
    accumulatedDepreciation: 14_729_149, // us-gaap:RealEstateInvestmentPropertyAccumulatedDepreciation
    prestabilized: 1_026_688, // RealEstateInvestmentPropertyAtCost, development portfolio: prestabilized
    underDevelopment: 1_992_321, // RealEstateInvestmentPropertyAtCost, development portfolio: properties under development
    land: 4_888_153, // RealEstateInvestmentPropertyAtCost, development portfolio: land
    units: 21_758_000, // us-gaap:PartnersCapitalAccountUnits, limited partners' common units (Class A: none), whole units
    unitsAtBook: 1_244_117, // us-gaap:LimitedPartnersCapitalAccount, common
    preferred: 63_948, // us-gaap:PreferredStockValue (1,279 thousand Series Q shares at $50 liquidation)
    shares: 929_153_000, // us-gaap:CommonStockSharesOutstanding, whole shares
    maturities: [1_914_530, 2_087_227, 2_708_088, 3_430_192, 2_883_220, 22_554_789], // us-gaap:LongTermDebtMaturitiesRepaymentsOfPrincipal…, all debt
    reportedFfo: 5_680_000, // NAREIT defined FFO attributable to common stockholders/unitholders, $ millions as printed
  },
  2024: {
    rentalRevenue: 7_514_705,
    rentalExpenses: 1_765_385,
    depreciation: 2_580_519,
    developmentGains: 413_743,
    otherGains: 904_136,
    netIncomeToCommon: 3_725_754,
    opNetIncomeToCommon: 3_818_862,
    straightLineRent: 644_606,
    dividendsPerShare: 3.84,
    reportedFfo: 5_795_000,
  },
} as const;

function pldYear(year: 2024 | 2025): ReitStatement & ExtraLines {
  const h = PLD_HAND[year];
  const noi = h.rentalRevenue - h.rentalExpenses;
  const gains = h.developmentGains + h.otherGains;
  const unitsShare = h.opNetIncomeToCommon - h.netIncomeToCommon;
  const flows = {
    ...header(year),
    rentalRevenue: pFlow(year, "pld", "RentalRevenue", h.rentalRevenue * K),
    propertyOperatingCosts: pFlow(year, "us-gaap", "DirectCostsOfLeasedAndRentedPropertyOrEquipment", h.rentalExpenses * K),
    netOperatingIncome: derived(noi * K, "Rental revenue − rental expenses"),
    realEstateDepreciation: pFlow(year, "us-gaap", "DepreciationAndAmortization", h.depreciation * K, "All depreciation and amortization: no real-estate-only tag"),
    gainsOnSale: derived(gains * K, "pld:GainsOnDispositionsOfDevelopmentPropertiesAndLandNet + pld:GainsOnOtherDispositionsOfInvestmentsInRealEstateNet"),
    impairments: null,
    // The segment note's non-segment items: "General and administrative expenses ( 469,114 ) ( 418,765 )".
    generalAndAdministrative: pFlow(year, "us-gaap", "GeneralAndAdministrativeExpense", (year === 2025 ? 469_114 : 418_765) * K),
    // "Earnings from unconsolidated entities, net 402,531 353,623".
    equityMethodIncome: pFlow(year, "us-gaap", "IncomeLossFromEquityMethodInvestments", (year === 2025 ? 402_531 : 353_623) * K),
    netIncomeToCommon: pFlow(year, "us-gaap", "NetIncomeLossAvailableToCommonStockholdersBasic", h.netIncomeToCommon * K),
    netIncomeToUnits: derived(unitsShare * K, `NetIncomeLossAvailableToCommonStockholdersBasic at ${PLD_OP} − the same for Prologis, Inc.`),
    ffo: null,
    straightLineRent: pFlow(year, "pld", "StraightLineRentsAndAmortizationOfAboveAndBelowMarketLeases", h.straightLineRent * K),
    recurringCapex: null,
    affo: null,
    dividendsDeclaredPerShare: pFlow(year, "us-gaap", "CommonStockDividendsPerShareCashPaid", h.dividendsPerShare),
    reportedFfo: document(h.reportedFfo * K, "NAREIT defined FFO attributable to common stockholders/unitholders", `NAREIT defined FFO attributable to common stockholders/unitholders $ 5,680 $ 5,795`, "In millions"),
    reportedFfoPerShare: null,
  };
  if (year === 2024) return { ...flows, ...noBalances };
  const b = PLD_HAND[2025];
  const [y1, y2, y3, y4, y5, after] = b.maturities;
  return {
    ...flows,
    realEstateAtCost: pPoint(year, "us-gaap", "RealEstateInvestmentPropertyAtCost", b.realEstateAtCost * K),
    accumulatedDepreciation: pPoint(year, "us-gaap", "RealEstateInvestmentPropertyAccumulatedDepreciation", b.accumulatedDepreciation * K),
    realEstateNet: null,
    developmentAtCost: derived(
      (b.prestabilized + b.underDevelopment + b.land) * K,
      "RealEstateInvestmentPropertyAtCost for the development portfolio including land: prestabilized + properties under development + land",
    ),
    incomeInvestments: null,
    operatingPartnershipUnits: pPoint(year, "us-gaap", "PartnersCapitalAccountUnits", b.units, `${PLD_OP}; limited partners' common units`),
    operatingPartnershipInterest: pPoint(year, "us-gaap", "LimitedPartnersCapitalAccount", b.unitsAtBook * K, `${PLD_OP}; common`),
    preferredStock: pPoint(year, "us-gaap", "PreferredStockValue", b.preferred * K),
    sharesOutstanding: pPoint(year, "us-gaap", "CommonStockSharesOutstanding", b.shares),
    debtMaturingYear1: pPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths", y1 * K),
    debtMaturingYear2: pPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo", y2 * K),
    debtMaturingYear3: pPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearThree", y3 * K),
    debtMaturingYear4: pPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFour", y4 * K),
    debtMaturingYear5: pPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFive", y5 * K),
    debtMaturingAfter: pPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive", after * K),
  };
}

// ── Simon Property Group ─────────────────────────────────────────────────────

const sFlow = flowOf(16);
const sPoint = pointOf(16);
const SPG_OP = "dei:LegalEntityAxis=spg:SimonPropertyGroupLimitedPartnershipMember";

/** Simon Property Group, by hand (thousands of dollars unless named). */
export const SPG_HAND = {
  2025: {
    leaseIncome: 5_839_160, // us-gaap:OperatingLeaseLeaseIncome
    propertyCosts: 1_450_050, // property operating 580,975 + real estate taxes 451,128 + repairs 119,915 + advertising 155,826 + other 142,206
    noi: 4_914_715, // spg:NetOperatingIncome (consolidated; includes fees and other income)
    depreciation: 1_426_423, // us-gaap:DepreciationAndAmortization
    gains: 2_887_460, // spg:AcquisitionOfControllingInterest…GainOrLossAndImpairmentNet (gains net of impairments)
    netIncomeToCommon: 4_624_275, // us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic
    opNetIncomeToCommon: 5_354_802, // the same tag, SPG_OP
    straightLineRent: 27_790, // us-gaap:StraightLineRent
    dividendsPerShare: 8.55, // us-gaap:CommonStockDividendsPerShareCashPaid, dollars
    realEstateAtCost: 50_946_067, // us-gaap:RealEstateInvestmentPropertyAtCost
    accumulatedDepreciation: 20_701_510, // us-gaap:RealEstateInvestmentPropertyAccumulatedDepreciation
    development: 813_455, // us-gaap:DevelopmentInProcess
    units: 55_689_714, // us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding, SPG_OP, whole units
    unitsAtBook: 884_913, // us-gaap:MinorityInterestInOperatingPartnerships
    preferred: 39_847, // us-gaap:PreferredStockLiquidationPreferenceValue, Series J (carried at 40,451)
    shares: 325_223_870, // us-gaap:GeneralPartnersCapitalAccountUnitsOutstanding, SPG_OP: Simon's units, one for each share outstanding
    maturities: [5_905_606, 3_936_773, 2_296_651, 2_940_031, 1_657_864, 11_858_614], // us-gaap:LongTermDebtMaturitiesRepaymentsOfPrincipal…
    reportedFfo: 4_663_305, // FFO of the Operating Partnership
    reportedFfoPerShare: 12.34, // Diluted FFO per share
  },
  2024: {
    leaseIncome: 5_389_760,
    propertyCosts: null,
    noi: 4_626_974,
    depreciation: 1_265_340,
    gains: -75_818,
    netIncomeToCommon: 2_367_559,
    opNetIncomeToCommon: 2_725_765,
    straightLineRent: -802,
    dividendsPerShare: 8.1,
    reportedFfo: 4_876_844,
    reportedFfoPerShare: 12.99,
  },
} as const;

function spgYear(year: 2024 | 2025): ReitStatement & ExtraLines {
  const h = SPG_HAND[year];
  const unitsShare = h.opNetIncomeToCommon - h.netIncomeToCommon;
  const flows = {
    ...header(year),
    rentalRevenue: sFlow(year, "us-gaap", "OperatingLeaseLeaseIncome", h.leaseIncome * K),
    propertyOperatingCosts:
      h.propertyCosts !== null
        ? derived(h.propertyCosts * K, "Property operating + real estate taxes + repairs and maintenance + advertising and promotion + other (consolidated statement of operations)")
        : null,
    netOperatingIncome: sFlow(year, "spg", "NetOperatingIncome", h.noi * K),
    realEstateDepreciation: sFlow(year, "us-gaap", "DepreciationAndAmortization", h.depreciation * K, "All depreciation and amortization: no real-estate-only tag"),
    gainsOnSale: sFlow(
      year,
      "spg",
      "AcquisitionOfControllingInterestSaleOrDisposalOfOrRecoveryOnAssetsAndInterestsInUnconsolidatedEntitiesGainOrLossAndImpairmentNet",
      h.gains * K,
      "Gains net of impairments",
    ),
    impairments: null,
    // The NOI reconciliation: "Home and regional office costs 251,748 223,277 General and administrative 60,888 44,743".
    generalAndAdministrative: sFlow(year, "us-gaap", "GeneralAndAdministrativeExpense", (year === 2025 ? 60_888 : 44_743) * K),
    // "Income from unconsolidated entities (504,088) (207,322)", the cash flow statement's add-back.
    equityMethodIncome: sFlow(year, "us-gaap", "IncomeLossFromEquityMethodInvestments", (year === 2025 ? 504_088 : 207_322) * K),
    netIncomeToCommon: sFlow(year, "us-gaap", "NetIncomeLossAvailableToCommonStockholdersBasic", h.netIncomeToCommon * K),
    netIncomeToUnits: derived(unitsShare * K, `NetIncomeLossAvailableToCommonStockholdersBasic at ${SPG_OP} − the same for Simon Property Group, Inc.`),
    ffo: null,
    straightLineRent: sFlow(year, "us-gaap", "StraightLineRent", h.straightLineRent * K),
    recurringCapex: null,
    affo: null,
    dividendsDeclaredPerShare: sFlow(year, "us-gaap", "CommonStockDividendsPerShareCashPaid", h.dividendsPerShare),
    reportedFfo: document(h.reportedFfo * K, "FFO of the Operating Partnership", "FFO of the Operating Partnership | $ | 4,663,305 | $ | 4,876,844", "In thousands"),
    reportedFfoPerShare: document(h.reportedFfoPerShare, "Diluted FFO per share", "Diluted FFO per share | $ | 12.34 | $ | 12.99"),
  };
  if (year === 2024) return { ...flows, ...noBalances };
  const b = SPG_HAND[2025];
  const [y1, y2, y3, y4, y5, after] = b.maturities;
  return {
    ...flows,
    realEstateAtCost: sPoint(year, "us-gaap", "RealEstateInvestmentPropertyAtCost", b.realEstateAtCost * K),
    accumulatedDepreciation: sPoint(year, "us-gaap", "RealEstateInvestmentPropertyAccumulatedDepreciation", b.accumulatedDepreciation * K),
    realEstateNet: null,
    developmentAtCost: sPoint(year, "us-gaap", "DevelopmentInProcess", b.development * K),
    incomeInvestments: null,
    operatingPartnershipUnits: sPoint(year, "us-gaap", "LimitedPartnersCapitalAccountUnitsOutstanding", b.units, SPG_OP),
    operatingPartnershipInterest: sPoint(year, "us-gaap", "MinorityInterestInOperatingPartnerships", b.unitsAtBook * K),
    preferredStock: sPoint(year, "us-gaap", "PreferredStockLiquidationPreferenceValue", b.preferred * K, "Series J"),
    sharesOutstanding: sPoint(year, "us-gaap", "GeneralPartnersCapitalAccountUnitsOutstanding", b.shares, `${SPG_OP}: Simon's units, one per share outstanding`),
    debtMaturingYear1: sPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths", y1 * K),
    debtMaturingYear2: sPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo", y2 * K),
    debtMaturingYear3: sPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearThree", y3 * K),
    debtMaturingYear4: sPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFour", y4 * K),
    debtMaturingYear5: sPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFive", y5 * K),
    debtMaturingAfter: sPoint(year, "us-gaap", "LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive", after * K),
  };
}

// ── The companies ────────────────────────────────────────────────────────────

const block = (years: ReitStatement[]): SectorBlockOf<"reit"> => ({ kind: "reit", annual: years, quarterly: [], ltm: null });

/** The saved base statements with the hand-entered REIT lines for fiscal 2024 and 2025 attached. */
export function pldCompany(): CompanyFinancials {
  const company = structuredClone(pldBase) as unknown as CompanyFinancials;
  return { ...company, kind: "reit", sector: block([pldYear(2024), pldYear(2025)]) };
}

export function spgCompany(): CompanyFinancials {
  const company = structuredClone(spgBase) as unknown as CompanyFinancials;
  return { ...company, kind: "reit", sector: block([spgYear(2024), spgYear(2025)]) };
}

/** A REIT with the base statements only: no REIT lines saved yet. */
export function baseOnlyCompany(): CompanyFinancials {
  const company = structuredClone(pldBase) as unknown as CompanyFinancials;
  return { ...company, kind: "reit", sector: undefined };
}
