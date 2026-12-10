// =============================================================================
// CHECKED STATEMENTS → CANONICAL COMPANY FINANCIALS
// Builds the same model the SEC path builds, from the figures Claude read out
// of an uploaded report and code confirmed. Only confirmed figures are used.
// The lines a report does not print are derived by the same rules as for an
// SEC filer, and the same checks are run: the balance sheet balances, the cash
// flow adds up, nothing a valuation needs is missing.
//
// Pure: no network, no clock (the time is passed in).
// =============================================================================

import type { CheckedStatements } from "@/ai/statementExtraction";
import { isOutflow, LINES, SCALE_FACTOR } from "@/ai/statementExtraction";

const STATEMENT_NAMES = new Set(["income", "balance", "cashFlow"]);
const LINE_NAMES = new Set(LINES.map((spec) => `${spec.statement}.${spec.line}`));
import { localRiskFree } from "@/data/reference";
import {
  BALANCE_KEYS,
  CASH_FLOW_KEYS,
  checkStatements,
  deriveBalance,
  deriveCashFlow,
  deriveIncome,
  finish,
  INCOME_KEYS,
  latestYearWarnings,
  type Header,
  type Lines,
  type ShareScale,
  type Warn,
  type WarningWording,
  derived,
} from "../mapping/build";
import type {
  CompanyFinancials,
  DataWarning,
  SourcedBalanceSheet,
  SourcedCashFlowStatement,
  SourcedIncomeStatement,
  UploadedReport,
} from "../model";

/** Fiscal years kept: the engines read up to five. */
const MAX_YEARS = 5;

const REPORT_WORDING: WarningWording = {
  lineMissing: "is not stated in the report, and could not be derived,",
  longTermDebtMissing:
    "No borrowings due after more than a year were read from the report. Total debt shows borrowings due within a year only and may be understated.",
};

export interface ReportCompanyOptions {
  checked: CheckedStatements;
  report: UploadedReport;
  /** The ticker to file the company under. */
  ticker: string;
  /** When the report was read, ISO timestamp. */
  readAt: string;
  /**
   * A diluted share count the analyst entered, in whole shares, for the latest
   * year. Null or absent: the report's own count, or notional shares when it
   * states none (a private company).
   */
  shares?: number | null;
}

/** Shares used when a report states no share count, so a value per share reads as the equity value in millions. */
export const NOTIONAL_SHARES = 1_000_000;
const NOTIONAL_FORMULA =
  "Notional: the report states no share count, so 1 million notional shares are used. A value per share reads as the equity value in millions.";

/** A short code for a company that has no ticker in its report: the initials of its name. */
export function tickerFor(checked: CheckedStatements): string {
  const given = checked.ticker?.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, "");
  if (given && /^[A-Z][A-Z0-9.-]{0,9}$/.test(given)) return given;
  const words = (checked.companyName ?? "Report")
    .replace(/\b(plc|inc|corp|corporation|ltd|limited|group|holdings|sa|ag|nv|se|co|company|the)\b\.?/gi, " ")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const initials = words.map((word) => word[0]!.toUpperCase()).join("").slice(0, 5);
  return initials.length >= 2 ? initials : (words[0] ?? "REPORT").toUpperCase().slice(0, 6);
}

export function companyFromReport(options: ReportCompanyOptions): CompanyFinancials {
  const { checked, report, ticker, readAt, shares } = options;

  // The confirmed figures, by year, statement and line, in whole currency units.
  const lines = new Map<number, Record<"income" | "balance" | "cashFlow", Lines>>();
  const linesFor = (year: number): Record<"income" | "balance" | "cashFlow", Lines> => {
    let entry = lines.get(year);
    if (!entry) lines.set(year, (entry = { income: {}, balance: {}, cashFlow: {} }));
    return entry;
  };
  for (const row of checked.rows) {
    if (!row.location) continue;
    // Only the app's own statements and lines: never a name that reaches an object's prototype.
    if (!STATEMENT_NAMES.has(row.statement) || !LINE_NAMES.has(`${row.statement}.${row.line}`) || !Object.hasOwn(SCALE_FACTOR, row.scale)) continue;
    for (const entry of row.values) {
      if (entry.status !== "verified") continue;
      let value = entry.value * SCALE_FACTOR[row.scale];
      // Outflows are negative whichever way the answer signed them; the passage confirms the size, not the sign.
      if (isOutflow(row.key)) value = -Math.abs(value);
      linesFor(entry.fiscalYear)[row.statement][row.line] = {
        value,
        source: {
          kind: "document",
          location: row.location,
          label: row.printedLabel,
          quote: row.quote,
          ...(row.scale === "hundredths" ? { note: "stated in hundredths of the currency (pence or cents); shown in whole units" } : {}),
        },
      };
    }
  }

  // The years shown: those with an income statement, latest last.
  const years = checked.fiscalYears.filter((year) => {
    const income = lines.get(year.fiscalYear)?.income;
    return income && Object.keys(income).length > 0;
  });
  const shown = years.slice(-MAX_YEARS);
  if (shown.length === 0) {
    throw new Error("No income statement figures from the report could be confirmed, so the company cannot be opened.");
  }

  const warnings: DataWarning[] = [];
  const latest = shown[shown.length - 1]!;
  const latestLabel = `FY${latest.fiscalYear}`;
  const seen = new Set<string>();
  const warnLatest: Warn = (code, severity, message, line) => {
    if (seen.has(code)) return;
    seen.add(code);
    warnings.push({ code, severity, message, ...(line ? { line } : {}), period: latestLabel });
  };
  const quiet: Warn = () => undefined;
  const shareScale: ShareScale = { factor: null };

  const income: SourcedIncomeStatement[] = [];
  const balance: SourcedBalanceSheet[] = [];
  const cashFlow: SourcedCashFlowStatement[] = [];
  let latestLines: Record<"income" | "balance" | "cashFlow", Lines> = { income: {}, balance: {}, cashFlow: {} };

  const balanceOf = (year: number | undefined): Lines | null => {
    if (year === undefined) return null;
    const found = lines.get(year)?.balance;
    if (!found || Object.keys(found).length === 0) return null;
    const copy = { ...found };
    deriveBalance(copy);
    return copy;
  };

  for (const year of shown) {
    const header: Header = { date: year.end, period: "FY", fiscalYear: year.fiscalYear };
    const own = lines.get(year.fiscalYear)!;
    const isLatest = year === latest;

    const incomeLines: Lines = { ...own.income };
    // Depreciation is usually printed on the cash flow statement only; the income statement reads the same figure.
    if (!incomeLines.depreciationAndAmortization && own.cashFlow.depreciationAndAmortization) {
      incomeLines.depreciationAndAmortization = own.cashFlow.depreciationAndAmortization;
    }
    for (const part of ["_depreciation", "_amortizationOfIntangibles"]) {
      if (!incomeLines[part] && own.cashFlow[part]) incomeLines[part] = own.cashFlow[part]!;
    }
    deriveIncome(incomeLines, isLatest ? warnLatest : quiet, shareScale);
    // A report that gives only the basic count (common for a private company) is valued on it.
    if (!incomeLines.weightedAverageSharesOutDiluted && incomeLines.weightedAverageSharesOut) {
      incomeLines.weightedAverageSharesOutDiluted = derived(
        incomeLines.weightedAverageSharesOut.value,
        "Basic weighted average shares: the report states no diluted count.",
      );
    }
    if (isLatest && shares && shares > 0) {
      const read = incomeLines.weightedAverageSharesOutDiluted?.value;
      incomeLines.weightedAverageSharesOutDiluted = derived(
        shares,
        read
          ? `Entered on the upload page in place of the ${Math.round(read).toLocaleString("en-US")} shares read from the report.`
          : "Entered on the upload page: the report states no share count.",
      );
    }
    income.push(finish(header, incomeLines, INCOME_KEYS));

    const balanceLines = balanceOf(year.fiscalYear) ?? {};
    // A count entered on the upload page replaces the report's shares outstanding too, so every model uses it.
    if (isLatest && shares && shares > 0) {
      balanceLines.sharesOutstanding = derived(shares, "Entered on the upload page.");
    }
    balance.push(finish(header, balanceLines, BALANCE_KEYS));

    const index = checked.fiscalYears.findIndex((entry) => entry.fiscalYear === year.fiscalYear);
    const before = balanceOf(checked.fiscalYears[index - 1]?.fiscalYear);
    const cashFlowLines: Lines = { ...own.cashFlow };
    deriveCashFlow(cashFlowLines, Object.keys(balanceLines).length > 0 ? balanceLines : null, before);
    cashFlow.push(finish(header, cashFlowLines, CASH_FLOW_KEYS));

    warnings.push(...checkStatements(balanceLines, cashFlowLines, `FY${year.fiscalYear}`));
    if (isLatest) latestLines = { income: incomeLines, balance: balanceLines, cashFlow: cashFlowLines };
  }
  // With no share count at all, the company is valued on notional shares rather than left with no value per share.
  if (!latestLines.income.weightedAverageSharesOutDiluted) {
    for (const statement of income) statement.weightedAverageSharesOutDiluted ??= derived(NOTIONAL_SHARES, NOTIONAL_FORMULA);
    latestLines.income.weightedAverageSharesOutDiluted = derived(NOTIONAL_SHARES, NOTIONAL_FORMULA);
    warnings.push({
      code: "notional-shares",
      severity: "warning",
      message:
        "The report states no share count, as is usual for a private company, so 1 million notional shares are used: every value per share reads as the equity value in millions. Enter the real count on the upload page to change it.",
      line: "weightedAverageSharesOutDiluted",
      period: latestLabel,
    });
  }
  warnings.push(...latestYearWarnings(latestLines, latestLabel, REPORT_WORDING));

  if (shareScale.factor !== null) {
    warnings.push({
      code: "share-count-rescaled",
      severity: "info",
      message: `The report states share counts in ${shareScale.factor === 1_000 ? "thousands" : "millions"} without saying so where they were read. They are shown here in whole shares, checked against net income ÷ earnings per share.`,
      line: "weightedAverageSharesOutDiluted",
    });
  }

  const leftOut = checked.figures - checked.verified;
  if (leftOut > 0) {
    warnings.push({
      code: "figures-left-out",
      severity: "info",
      message: `${leftOut} of the ${checked.figures} figures Claude read could not be confirmed in the report's text and were left out. The lines they would have filled are derived where they can be, or shown as missing.`,
    });
  }

  const currency = checked.currency ?? "USD";
  if (!checked.currency) {
    warnings.push({ code: "currency-unknown", severity: "warning", message: "The report's currency could not be read, so US dollars are assumed." });
  } else if (currency !== "USD") {
    warnings.push({
      code: "currency-not-usd",
      severity: "warning",
      message: `The statements are in ${currency}. Every amount is shown in ${currency}, except the comparable companies' own figures and share prices, which are in US dollars (their multiples are unaffected). ${
        localRiskFree(currency)
          ? `The risk-free rate starts from the ${localRiskFree(currency)!.bond}; the equity risk premium adds Damodaran's country risk premium, and the industry beta and multiple come from his regional tables. Check them against what you know of the company.`
          : "The cost of capital uses US reference rates (the Treasury yield and a US equity risk premium), which you may want to change for a company outside the US."
      }`,
    });
  }

  const relabel = <T extends Header>(statement: T): T => ({ ...statement, period: "LTM" });
  const monthDay = latest.end.slice(5).replace("-", "");

  return {
    identity: {
      ticker,
      cik: "",
      name: checked.companyName?.trim() || report.fileName,
      sic: checked.sic,
      sicDescription: checked.business || null,
      exchange: checked.exchange,
      fiscalYearEnd: monthDay,
    },
    report,
    currency,
    filings: [],
    annual: { incomeStatements: income, balanceSheets: balance, cashFlowStatements: cashFlow },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    // An annual report's latest year is the last twelve months.
    ltm: {
      incomeStatement: relabel(income[income.length - 1]!),
      balanceSheet: relabel(balance[balance.length - 1]!),
      cashFlowStatement: relabel(cashFlow[cashFlow.length - 1]!),
    },
    warnings,
    source: { provider: "uploaded-report", retrievedAt: readAt },
  };
}
