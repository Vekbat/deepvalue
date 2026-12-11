// The lines a real estate investment trust is valued on (plan section 4, "Statements"). Amounts in dollars.
export interface ReitLines {
  rentalRevenue: unknown;
  propertyOperatingCosts: unknown;
  /** Tagged where the filing tags it, else derived: rental revenue − property operating costs. */
  netOperatingIncome: unknown;
  /** Depreciation and amortization of real estate (not of corporate assets). */
  realEstateDepreciation: unknown;
  /** Gains on the sale of real estate (a loss is negative). */
  gainsOnSale: unknown;
  /** Impairments of depreciable real estate. */
  impairments: unknown;
  /** Corporate general and administrative expense: GeneralAndAdministrativeExpense, else selling, general and administrative where only that is tagged. */
  generalAndAdministrative: unknown;
  /** Income (loss) from equity-method investments (joint ventures): taken out of EBITDA, as their debt is not in EV. */
  equityMethodIncome: unknown;
  netIncomeToCommon: unknown;
  /** Net income attributable to the operating partnership's other unitholders. */
  netIncomeToUnits: unknown;
  /** Derived, Nareit definition: net income to common + real-estate D&A − gains on sale + impairments + the units' share. */
  ffo: unknown;
  /** FFO as the company reports it (Nareit-defined, to common shareholders and unitholders), where a filing tags it; null otherwise. */
  reportedFfo: unknown;
  /** Reported FFO per diluted share and unit, where a filing tags it; null otherwise. */
  reportedFfoPerShare: unknown;
  /** Straight-line rent adjustment (positive when rent recognised exceeds cash received). */
  straightLineRent: unknown;
  /** Recurring (maintenance) capital expenditure where tagged. */
  recurringCapex: unknown;
  /** Derived and approximate: FFO − straight-line rent − recurring capex. */
  affo: unknown;
  dividendsDeclaredPerShare: unknown;
  /** Real estate at cost, before accumulated depreciation. */
  realEstateAtCost: unknown;
  accumulatedDepreciation: unknown;
  /**
   * Real estate net of accumulated depreciation at the balance date: tagged (it includes development where the balance
   * sheet's net line does), else cost less accumulated depreciation of the same date. Never a cost of one date against
   * the depreciation of another.
   */
  realEstateNet: unknown;
  /** Construction in progress and development at cost. */
  developmentAtCost: unknown;
  /**
   * Income-earning investments other than real estate at cost, at book: sales-type and direct-financing lease
   * investments, lease financing receivables and loans whose income is in revenue (and so in NOI), and timberland.
   * Net asset value capitalises their income, so it does not also carry them at book among the other assets.
   */
  incomeInvestments: unknown;
  /** Operating partnership units held by others (not the REIT): a unit COUNT, in units (NAV divides by shares plus units). */
  operatingPartnershipUnits: unknown;
  /** The carrying value of those units in the balance sheet (noncontrolling or redeemable interest in the operating partnership), USD. */
  operatingPartnershipInterest: unknown;
  /** Preferred at liquidation value. */
  preferredStock: unknown;
  sharesOutstanding: unknown;
  /** Debt maturing in each of the next five years and after, where tagged (us-gaap LongTermDebtMaturitiesRepaymentsOfPrincipal…). */
  debtMaturingYear1: unknown;
  debtMaturingYear2: unknown;
  debtMaturingYear3: unknown;
  debtMaturingYear4: unknown;
  debtMaturingYear5: unknown;
  debtMaturingAfter: unknown;
}

export const REIT_LINES: readonly (keyof ReitLines)[] = [
  "rentalRevenue", "propertyOperatingCosts", "netOperatingIncome", "realEstateDepreciation", "gainsOnSale", "impairments", "generalAndAdministrative", "equityMethodIncome",
  "netIncomeToCommon", "netIncomeToUnits", "ffo", "reportedFfo", "reportedFfoPerShare", "straightLineRent", "recurringCapex", "affo", "dividendsDeclaredPerShare",
  "realEstateAtCost", "accumulatedDepreciation", "realEstateNet", "developmentAtCost", "incomeInvestments", "operatingPartnershipUnits", "operatingPartnershipInterest", "preferredStock", "sharesOutstanding",
  "debtMaturingYear1", "debtMaturingYear2", "debtMaturingYear3", "debtMaturingYear4", "debtMaturingYear5", "debtMaturingAfter",
];
