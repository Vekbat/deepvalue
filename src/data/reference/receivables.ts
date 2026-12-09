// =============================================================================
// FINANCE RECEIVABLES OF CAPTIVE FINANCE ARMS
// For a company whose saved debt includes its finance arm's borrowings (Deere,
// GM, Caterpillar), what that arm has lent: its loans and leases to customers
// and dealers, net of allowances, from the company's latest filing. Written by
// scripts/universe/receivables.ts. Net debt is then debt less these receivables,
// as the arm's borrowing is matched by its lending and its interest is already
// inside operating costs.
// =============================================================================

import file from "./finance-receivables.json";

export interface FinanceReceivables {
  /** Balance sheet date, ISO. */
  date: string;
  /** In dollars. */
  current: number;
  nonCurrent: number;
  total: number;
  /** What the lines are, as the balance sheet names them. */
  label: string;
  form: string;
  filed: string;
  accession: string;
  url: string;
}

const COMPANIES = (file as { companies: Record<string, FinanceReceivables> }).companies;

/** The finance arm's receivables for a company whose saved debt is consolidated, or null. */
export function financeReceivablesFor(ticker: string | null | undefined): FinanceReceivables | null {
  return (ticker && COMPANIES[ticker.trim().toUpperCase()]) || null;
}
