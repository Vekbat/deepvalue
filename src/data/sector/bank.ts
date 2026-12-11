// The lines a bank, lender or broker-dealer is valued on (plan section 4, "Statements"). Amounts in dollars;
// ratios as fractions (0.114 for 11.4%). Flows cover the period; balances are at its end.
export interface BankLines {
  interestIncome: unknown;
  interestExpense: unknown;
  netInterestIncome: unknown;
  nonInterestIncome: unknown;
  nonInterestExpense: unknown;
  /** Provision for credit losses: a charge, positive. */
  provisionForCreditLosses: unknown;
  /** Charge-offs net of recoveries, positive. */
  netChargeOffs: unknown;
  /** Net income available to common shareholders (after preferred dividends). */
  netIncomeToCommon: unknown;
  /** Dividends declared per common share. */
  dividendsDeclaredPerShare: unknown;
  /** Loans and leases before the allowance. */
  loans: unknown;
  allowanceForCreditLosses: unknown;
  deposits: unknown;
  interestOnDeposits: unknown;
  /** Average interest-earning assets, where tagged. */
  averageEarningAssets: unknown;
  /** Common shareholders' equity: total shareholders' equity less preferred. */
  commonEquity: unknown;
  preferredStock: unknown;
  goodwill: unknown;
  /** Intangible assets other than goodwill (mortgage servicing rights excluded where tagged apart). */
  intangibleAssets: unknown;
  /** Derived: common equity − goodwill − other intangibles. */
  tangibleCommonEquity: unknown;
  /** Common equity tier 1 capital, the parent on the standardised approach. */
  cet1Capital: unknown;
  /** Risk-weighted assets on the same approach. */
  riskWeightedAssets: unknown;
  cet1Ratio: unknown;
  /** The minimum plus buffers the regulator sets for this bank (stress capital buffer, G-SIB surcharge). */
  requiredCet1Ratio: unknown;
  /** Common shares outstanding at the period end (cover page or balance sheet). */
  sharesOutstanding: unknown;
  /**
   * Deferred tax liabilities on goodwill and intangible assets, from the income tax note, where tagged (10-Ks only).
   * Some banks add them back to tangible common equity in the figure they report; tangibleCommonEquity does not.
   */
  deferredTaxOnIntangibles: unknown;
}

export const BANK_LINES: readonly (keyof BankLines)[] = [
  "interestIncome", "interestExpense", "netInterestIncome", "nonInterestIncome", "nonInterestExpense", "provisionForCreditLosses",
  "netChargeOffs", "netIncomeToCommon", "dividendsDeclaredPerShare", "loans", "allowanceForCreditLosses", "deposits", "interestOnDeposits",
  "averageEarningAssets", "commonEquity", "preferredStock", "goodwill", "intangibleAssets", "tangibleCommonEquity", "cet1Capital",
  "riskWeightedAssets", "cet1Ratio", "requiredCet1Ratio", "sharesOutstanding", "deferredTaxOnIntangibles",
];
