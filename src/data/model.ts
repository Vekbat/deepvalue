// =============================================================================
// CANONICAL COMPANY FINANCIALS
// The data layer's model: the same statements the engines read, with every
// number carrying where it came from.
//
// A value is either reported (a tag in a specific filing, for a specific
// period) or derived (computed here from other values, with the formula
// stated). That is what lets the interface answer "where does this number come
// from" for any figure it shows.
// =============================================================================

import type {
  BalanceSheet,
  CashFlowStatement,
  HistoricalFinancials,
  IncomeStatement,
  StatementSet,
} from "@/engines/shared/financials";
import { NET_INTEREST_FORMULA } from "@/data/mapping/formulas";

/** A filing a value was read from. Stored once per company and referenced by index. */
export interface FilingRef {
  /** SEC accession number, e.g. "0001193125-26-044769". */
  accession: string;
  /** Form type, e.g. "10-K" or "10-Q". */
  form: string;
  /** Date the filing was made, ISO format. */
  filed: string;
  /** The registrant that made it, when not the company itself (a parent whose segment stands in for its history). */
  cik?: string;
}

export interface ReportedSource {
  kind: "reported";
  /** XBRL taxonomy, e.g. "us-gaap". */
  taxonomy: string;
  /** XBRL tag, e.g. "Revenues". */
  tag: string;
  /** Index into `CompanyFinancials.filings`. */
  filing: number;
  /** Period start, for values that cover a period. Absent for point-in-time values. */
  start?: string;
  /** Period end, or the date of a point-in-time value. */
  end: string;
  /** Set when the tag is a near match rather than an exact one, e.g. "includes restricted cash". */
  note?: string;
}

export interface DerivedSource {
  kind: "derived";
  /** How the value was computed, in words a reader can check, e.g. "Operating income + D&A". */
  formula: string;
}

/** A figure read from a report the analyst uploaded, by Claude, and checked against the report's text by code. */
export interface DocumentSource {
  kind: "document";
  /** Where in the report: "Page 87", or a worksheet's name. */
  location: string;
  /** The line as the report prints it, e.g. "Turnover" or "Purchase of property, plant and equipment". */
  label: string;
  /** The passage the figure was read from. Confirmed to be in the report and to contain the figure. */
  quote: string;
  /** Set when the figure is restated from how the report prints it, e.g. "stated in thousands; shown in whole units". */
  note?: string;
}

export type ValueSource = ReportedSource | DerivedSource | DocumentSource;

export interface SourcedValue {
  value: number;
  source: ValueSource;
}

type HeaderKey = "date" | "period" | "fiscalYear";

/** A statement with each amount replaced by the amount plus its source. */
export type Sourced<T> = {
  [K in keyof T]: K extends HeaderKey ? T[K] : SourcedValue | null;
};

export type SourcedIncomeStatement = Sourced<IncomeStatement>;
export type SourcedBalanceSheet = Sourced<BalanceSheet>;
export type SourcedCashFlowStatement = Sourced<CashFlowStatement>;

export interface SourcedStatementSet {
  incomeStatements: SourcedIncomeStatement[];
  balanceSheets: SourcedBalanceSheet[];
  cashFlowStatements: SourcedCashFlowStatement[];
}

export interface CompanyIdentity {
  ticker: string;
  /** SEC central index key, ten digits with leading zeros. Empty for a company read from an uploaded report. */
  cik: string;
  name: string;
  /** Standard Industrial Classification code, used to pick peers and to spot banks and insurers. */
  sic: string | null;
  sicDescription: string | null;
  exchange: string | null;
  /** Month and day the fiscal year ends, "MMDD". */
  fiscalYearEnd: string | null;
}

export type WarningSeverity = "info" | "warning";

export interface DataWarning {
  /** Stable identifier, e.g. "line-missing" or "balance-sheet-does-not-balance". */
  code: string;
  severity: WarningSeverity;
  message: string;
  /** The line the warning is about, when it is about one. */
  line?: string;
  /** The period the warning is about, e.g. "FY2025". */
  period?: string;
}

/** The report a company's statements were read from, when they came from an upload rather than the SEC. */
export interface UploadedReport {
  fileName: string;
  /** "PDF", "Web page", "Spreadsheet" or "CSV". */
  format: string;
  /** Pages, or worksheets, in the file. */
  parts: number;
  /** How many of them were sent to Claude to read. */
  partsRead: number;
  /** SHA-256 of the file, so the same report is recognised again. */
  sha256: string;
  /** The model that read the statements. */
  model: string;
}

export interface CompanyFinancials {
  identity: CompanyIdentity;
  /** Set when the statements were read from an uploaded report. */
  report?: UploadedReport;
  /** ISO 4217 code of the reporting currency. */
  currency: string;
  filings: FilingRef[];
  /** Fiscal years, oldest first. */
  annual: SourcedStatementSet;
  /** Fiscal quarters, oldest first. */
  quarterly: SourcedStatementSet;
  ltm: {
    incomeStatement: SourcedIncomeStatement | null;
    balanceSheet: SourcedBalanceSheet | null;
    cashFlowStatement: SourcedCashFlowStatement | null;
  };
  warnings: DataWarning[];
  source: {
    provider: string;
    /** When the underlying data was fetched, ISO timestamp. */
    retrievedAt: string;
    /** The latest period end of the company's own 10-K and 10-Q filings, from the SEC's list of them. */
    latestFiledPeriod?: string;
  };
}

// ── Reading values back out ─────────────────────────────────────────────────

const HEADER_KEYS: readonly string[] = ["date", "period", "fiscalYear"];

/** Strips the sources from one statement, leaving the plain amounts the engines read. */
function plain<T>(statement: Sourced<T>): T {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(statement)) {
    out[key] = HEADER_KEYS.includes(key) ? entry : ((entry as SourcedValue | null)?.value ?? null);
  }
  return out as T;
}

/** An income statement's plain amounts, marking interest expense filled from a net figure. */
function plainIncome(statement: Sourced<IncomeStatement>): IncomeStatement {
  const out = plain<IncomeStatement>(statement);
  delete (out as Partial<IncomeStatement>).interestExpenseNet;
  const source = (statement.interestExpense as SourcedValue | null | undefined)?.source;
  if (source?.kind === "derived" && source.formula.startsWith(NET_INTEREST_FORMULA)) out.interestExpenseNet = true;
  return out;
}

function plainSet(set: SourcedStatementSet): StatementSet {
  return {
    incomeStatements: set.incomeStatements.map(plainIncome),
    balanceSheets: set.balanceSheets.map((s) => plain<BalanceSheet>(s)),
    cashFlowStatements: set.cashFlowStatements.map((s) => plain<CashFlowStatement>(s)),
  };
}

/** The engine-facing view of a company: the same statements without their sources. */
export function toHistoricalFinancials(company: CompanyFinancials): HistoricalFinancials {
  return {
    symbol: company.identity.ticker,
    currency: company.currency,
    annual: plainSet(company.annual),
    quarterly: plainSet(company.quarterly),
    ltm: {
      incomeStatement: company.ltm.incomeStatement ? plainIncome(company.ltm.incomeStatement) : null,
      balanceSheet: company.ltm.balanceSheet ? plain<BalanceSheet>(company.ltm.balanceSheet) : null,
      cashFlowStatement: company.ltm.cashFlowStatement
        ? plain<CashFlowStatement>(company.ltm.cashFlowStatement)
        : null,
    },
  };
}

/** The SEC page listing every document in a filing. */
export function filingUrl(cik: string, accession: string): string {
  const cikNumber = String(Number(cik));
  return `https://www.sec.gov/Archives/edgar/data/${cikNumber}/${accession.replace(/-/g, "")}/`;
}

/** The filing a reported value came from, or null for a derived value. */
export function filingFor(company: CompanyFinancials, value: SourcedValue): FilingRef | null {
  return value.source.kind === "reported" ? (company.filings[value.source.filing] ?? null) : null;
}

// ── Companies the valuation methods here do not fit ─────────────────────────

/**
 * Banks, brokers, insurers and REITs are valued on different measures (book
 * value, net interest margin, embedded value, funds from operations), so a
 * DCF or LBO built on EBITDA and net debt does not apply to them. Returns the
 * reason when a company falls in one of those groups, otherwise null.
 */
export function unsupportedIndustry(sic: string | null): string | null {
  const code = Number(sic);
  if (!sic || !Number.isFinite(code)) return null;
  if (code >= 6000 && code <= 6199) return "bank or lender";
  if (code >= 6200 && code <= 6299) return "broker, dealer or asset manager";
  // 6324 is hospital and medical service plans (managed care), which run as
  // operating businesses and are kept.
  if (code >= 6300 && code <= 6411 && code !== 6324) return "insurer";
  if (code === 6798) return "real estate investment trust";
  return null;
}
