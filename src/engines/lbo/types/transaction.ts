export type CompanyMode = "public" | "private";

export interface EntryAssumptions {
  premiumPct: number | null;
  offerPrice: number | null;
  entryEnterpriseValue: number | null;
  entryEbitdaMultiple: number | null;
  entryMethod?: "publicPremium" | "publicMultiple" | "multiple" | "direct";
  dilutedShares?: number | null;
  existingNetDebt?: number | null;
  transactionFees?: number | null;
  targetCashBalance?: number | null;
  cashUsedAtClose?: number | null;
  /** Minimum cash balance to retain before sweeping excess to debt repayment ($M raw) */
  minimumCashBalance?: number | null;
}

export type DebtTrancheType =
  | "revolver"
  | "TLA"
  | "TLB"
  | "seniorSecured"
  | "seniorUnsecured"
  | "mezzanine"
  | "sellerNote";

export type InterestRateType = "fixed" | "floating";

export interface DebtTranche {
  name: string;
  type: DebtTrancheType;
  initialBalance: number;
  revolverCommitment?: number | null;
  interestRateType: InterestRateType;
  fixedRate: number | null;
  baseRate: number | null;
  spread: number | null;
  mandatoryAmortPct: number;
  cashSweepPct: number;
  cashSweepPriority: number;
  maturityYears: number;
  callProtectionYears: number;
  prepaymentPenaltyPct: number;
  isPIK: boolean;
  pikRate: number | null;
  commitmentFeePct: number | null;
}

export interface SourceItem {
  name: string;
  amount: number;
}

export interface UseItem {
  name: string;
  amount: number;
}

export interface SourcesAndUses {
  sources: SourceItem[];
  uses: UseItem[];
  totalSources: number;
  totalUses: number;
  excessOrShortfall: number;
}

/** GP / Fund Economics for carried interest and management fee modeling */
export interface GPEconomics {
  /** Annual management fee as % of committed equity (e.g. 0.02 = 2%) */
  managementFeePct: number;
  /** Carried interest rate (e.g. 0.20 = 20%) */
  carriedInterestPct: number;
  /** Preferred return (hurdle rate) per year (e.g. 0.08 = 8%) */
  preferredReturnPct: number;
  /** GP catch-up percentage (e.g. 0.80 = 80% catch-up) */
  catchUpPct: number;
}

export interface TransactionStructure {
  entry: EntryAssumptions;
  sourcesAndUses: SourcesAndUses;
  debtTranches: DebtTranche[];
  equityContribution: number;
  /** Optional GP economics (management fee, carry, hurdle). Defaults applied if absent. */
  gpEconomics?: GPEconomics | null;
}
