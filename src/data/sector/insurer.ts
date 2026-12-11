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
  /**
   * Total underwriting expense: acquisition costs + other underwriting expense, or the filer's one line for both
   * (Cincinnati Financial's "underwriting, acquisition and insurance expenses"). The combined ratio's expense part.
   */
  underwritingExpenses: unknown;
  /** Net realized and unrealized investment gains (losses) through net income, as the income statement shows them. */
  realizedGains: unknown;
  /**
   * Income (loss) from discontinued operations, net of tax, the parent's share: inside net income to common. Present
   * only in a period with a non-zero result (a business held for sale or sold); absent otherwise.
   */
  discontinuedOperations?: unknown;
}

/** The warning code the mapping adds for a company whose combined ratio it leaves empty (Loews, Assurant, the life insurers, Ameriprise): the views and checks follow it. */
export const NO_COMBINED_RATIO_WARNING = "insurer-no-combined-ratio";

export const INSURER_LINES: readonly (keyof InsurerLines)[] = [
  "premiumsEarned", "claimsIncurred", "acquisitionCosts", "otherUnderwritingExpense", "priorYearDevelopment", "netInvestmentIncome",
  "netIncomeToCommon", "dividendsDeclaredPerShare", "investments", "reserves", "aoci", "commonEquity", "preferredStock",
  "bookValueExcludingAoci", "combinedRatio", "separateAccountAssets", "sharesOutstanding",
  "underwritingExpenses", "realizedGains", "discontinuedOperations",
];
