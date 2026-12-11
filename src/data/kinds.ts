// =============================================================================
// COMPANY KINDS
// Which family of valuation methods a company is valued with. Decided from its
// GICS sub-industry, which separates insurance brokers from insurers and
// exchanges from brokers where the SEC's industry code does not; the code is
// the fallback for a company with no GICS label (a report the analyst
// uploaded). Pure.
// =============================================================================

/**
 * operating: valued on cash flow and EBITDA (DCF, comparables, precedents, LBO).
 * bank: banks, lenders and broker-dealers, valued on tangible book and return on equity.
 * insurer: underwriters, valued on book value and underwriting results.
 * reit: real estate investment trusts, valued on funds from operations and net asset value.
 * parts: holding companies and alternative asset managers, valued as a sum of their parts.
 */
export type CompanyKind = "operating" | "bank" | "insurer" | "reit" | "parts";

/** The kinds the app has methods for today. A company of any other kind is listed, with the reason, but does not open. */
export const BUILT_KINDS: readonly CompanyKind[] = ["operating", "bank", "reit", "insurer", "parts"];

export const isBuiltKind = (kind: CompanyKind): boolean => BUILT_KINDS.includes(kind);

const BANK_GROUPS = new Set([
  "diversified banks",
  "regional banks",
  "consumer finance",
  "commercial & residential mortgage finance",
  "investment banking & brokerage",
]);
const INSURER_GROUPS = new Set(["property & casualty insurance", "life & health insurance", "multi-line insurance", "reinsurance"]);
const PARTS_GROUPS = new Set(["multi-sector holdings"]);

/**
 * Companies whose GICS sub-industry does not name their method. The custody banks are filed under asset management
 * but hold deposits and regulatory capital as banks do; the alternative managers carry performance fees, their own
 * investments and (KKR, Apollo) an insurer, so they are valued in parts; Ameriprise earns much of its profit from its
 * life and annuity business.
 */
const KIND_OVERRIDES: Record<string, CompanyKind> = {
  BNY: "bank",
  NTRS: "bank",
  STT: "bank",
  BX: "parts",
  KKR: "parts",
  APO: "parts",
  ARES: "parts",
  AMP: "insurer",
};

/** The kind from the SEC's industry code alone, for a company with no GICS label. */
export function kindFromSic(sic: string | null | undefined): CompanyKind {
  const code = Number(sic);
  if (!sic || !Number.isFinite(code)) return "operating";
  if (code >= 6000 && code <= 6299) return "bank";
  // 6324 is hospital and medical service plans (managed care), which run as operating businesses.
  if (code >= 6300 && code <= 6411 && code !== 6324) return "insurer";
  if (code === 6798) return "reit";
  return "operating";
}

/** A company's kind: a named exception, else its GICS sub-industry, else its SEC industry code. */
export function companyKind(company: { ticker?: string | null; group?: string | null; sic?: string | null }): CompanyKind {
  const override = company.ticker ? KIND_OVERRIDES[company.ticker.trim().toUpperCase()] : undefined;
  if (override) return override;
  const group = company.group?.trim().toLowerCase();
  if (!group) return kindFromSic(company.sic);
  if (BANK_GROUPS.has(group)) return "bank";
  if (INSURER_GROUPS.has(group)) return "insurer";
  if (PARTS_GROUPS.has(group)) return "parts";
  if (/\breits?\b/.test(group)) return "reit";
  return "operating";
}

/** The kind in a few words, for a sentence: "a bank or lender". */
export const KIND_LABEL: Record<CompanyKind, string> = {
  operating: "an operating company",
  bank: "a bank, lender or broker-dealer",
  insurer: "an insurer",
  reit: "a real estate investment trust",
  parts: "a holding company or alternative asset manager",
};

/** Why a company of a kind not yet built does not open, in a sentence. */
export const KIND_NOT_COVERED_REASON: Record<Exclude<CompanyKind, "operating">, string> = {
  bank: "A bank, lender or broker-dealer: valued on tangible book value, return on equity and capital, not on the cash flow and EBITDA these models use.",
  insurer: "An insurer: valued on book value, embedded value and underwriting results, not on the cash flow and EBITDA these models use.",
  reit: "A real estate investment trust: valued on funds from operations and net asset value, not on EBITDA and unlevered cash flow.",
  parts: "A holding company or alternative asset manager: valued as the sum of its businesses, performance fees and investments, not on one cash flow and EBITDA.",
};
