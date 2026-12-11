// The lines an insurer is valued on (plan section 4, "Statements"). Amounts in dollars; ratios as fractions.
export interface InsurerLines {
  premiumsEarned: unknown;
  /** Losses and loss adjustment expenses incurred (P&C), or policyholder benefits and claims (life). */
  claimsIncurred: unknown;
  /** Policy acquisition costs, including the amortisation of deferred acquisition costs. */
  acquisitionCosts: unknown;
  otherUnderwritingExpense: unknown;
  /** Prior-year reserve development: positive is adverse (a charge), negative favourable. */
  priorYearDevelopment: unknown;
  netInvestmentIncome: unknown;
  netIncomeToCommon: unknown;
  dividendsDeclaredPerShare: unknown;
  /** Total investments. */
  investments: unknown;
  /** Reserves for losses and loss adjustment expenses, or future policy benefits (life). */
  reserves: unknown;
  /** Accumulated other comprehensive income (negative when unrealised losses). */
  aoci: unknown;
  /** Common shareholders' equity. */
  commonEquity: unknown;
  preferredStock: unknown;
  /** Derived: common equity − AOCI. */
  bookValueExcludingAoci: unknown;
  /** Tagged where the filing tags it, else derived: (claims + acquisition + other underwriting expense) ÷ premiums earned. */
  combinedRatio: unknown;
  separateAccountAssets: unknown;
  sharesOutstanding: unknown;
}

export const INSURER_LINES: readonly (keyof InsurerLines)[] = [
  "premiumsEarned", "claimsIncurred", "acquisitionCosts", "otherUnderwritingExpense", "priorYearDevelopment", "netInvestmentIncome",
  "netIncomeToCommon", "dividendsDeclaredPerShare", "investments", "reserves", "aoci", "commonEquity", "preferredStock",
  "bookValueExcludingAoci", "combinedRatio", "separateAccountAssets", "sharesOutstanding",
];
