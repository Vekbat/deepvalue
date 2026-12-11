// =============================================================================
// STATEMENT TABLES
// Turns a company's sourced statements into the rows the Financials tab shows.
// Pure: the same input always gives the same table.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import {
  filingUrl,
  type CompanyFinancials,
  type DataWarning,
  type SourcedBalanceSheet,
  type SourcedCashFlowStatement,
  type SourcedIncomeStatement,
  type SourcedValue,
} from "@/data/model";
import { carriedDebtCaveat, estimateCaveat, type Caveat } from "@/workspace/caveats";
import type { FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";

const MILLION = 1_000_000;

export type StatementView = "annual" | "quarterly";

interface Header {
  date: string;
  period: string;
  fiscalYear: number;
}

/** "FY2025", "Q3 FY26", or "LTM Sep 2026". */
export function periodLabel(header: Header): string {
  if (header.period === "FY") return `FY${header.fiscalYear}`;
  if (header.period === "LTM") {
    const date = new Date(`${header.date}T00:00:00Z`);
    return `LTM ${date.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${date.getUTCFullYear()}`;
  }
  return `${header.period} FY${String(header.fiscalYear).slice(2)}`;
}

/** What the sources panel shows for one sourced value. */
export function figureSource(
  company: CompanyFinancials,
  value: SourcedValue | null,
  missingReason: string,
  /** Set when the line rests on an estimate: what was estimated, and how. */
  estimate: string | null = null,
): FigureSource {
  if (!value) return { kind: "missing", reason: missingReason };
  if (value.source.kind === "derived") {
    return estimate
      ? { kind: "estimated", formula: value.source.formula, caveat: estimate }
      : { kind: "derived", formula: value.source.formula };
  }
  if (value.source.kind === "document") {
    return {
      kind: "document",
      fileName: company.report?.fileName ?? "the uploaded report",
      location: value.source.location,
      label: value.source.label,
      quote: value.source.quote,
      ...(value.source.note ? { note: value.source.note } : {}),
    };
  }
  const filing = company.filings[value.source.filing];
  return {
    kind: "reported",
    // A standard tag by its name alone; another taxonomy's (dei) with its prefix. A figure from the filing's own
    // XBRL already names its concepts with theirs.
    tag: ["us-gaap", "filing"].includes(value.source.taxonomy) ? value.source.tag : `${value.source.taxonomy}:${value.source.tag}`,
    form: filing?.form ?? "",
    filed: filing?.filed ?? "",
    accession: filing?.accession ?? "",
    url: filing ? filingUrl(filing.cik ?? company.identity.cik, filing.accession) : "https://www.sec.gov/edgar/search/",
    ...(value.source.start ? { start: value.source.start } : {}),
    end: value.source.end,
    ...(value.source.note ? { note: value.source.note } : {}),
  };
}

type Scale = "millions" | "shares" | "perShare";

interface LineSpec {
  key: string;
  label: string;
  style?: SheetRow["style"];
  scale?: Scale;
  /** Shown even when no period has a value, so its absence is visible. */
  always?: boolean;
}

interface RatioSpec {
  ratio: true;
  key: string;
  label: string;
  numerator: string;
  denominator: string;
  formula: string;
}

interface SectionSpec {
  section: string;
}

type RowSpec = LineSpec | RatioSpec | SectionSpec;

const INCOME_ROWS: RowSpec[] = [
  { key: "revenue", label: "Revenue", always: true },
  { key: "costOfRevenue", label: "Cost of revenue", always: true },
  { key: "grossProfit", label: "Gross profit", style: "total" },
  { ratio: true, key: "grossMargin", label: "Gross margin", numerator: "grossProfit", denominator: "revenue", formula: "Gross profit ÷ revenue" },
  { key: "researchAndDevelopmentExpenses", label: "Research and development" },
  { key: "sellingGeneralAndAdministrativeExpenses", label: "Selling, general and administrative" },
  { key: "operatingIncome", label: "Operating income", style: "total", always: true },
  { ratio: true, key: "operatingMargin", label: "Operating margin", numerator: "operatingIncome", denominator: "revenue", formula: "Operating income ÷ revenue" },
  { key: "depreciationAndAmortization", label: "Depreciation and amortization", always: true },
  { key: "ebitda", label: "EBITDA", style: "total", always: true },
  { ratio: true, key: "ebitdaMargin", label: "EBITDA margin", numerator: "ebitda", denominator: "revenue", formula: "EBITDA ÷ revenue" },
  { key: "restructuringCharges", label: "Restructuring charges, within operating income" },
  { key: "impairmentCharges", label: "Impairment charges, within operating income" },
  { key: "restructuringWriteDowns", label: "Asset write-downs, within restructuring charges" },
  { key: "restructuringWriteDownsInImpairment", label: "Asset write-downs, within restructuring and impairment charges" },
  { key: "gainOnDisposal", label: "Gains on disposals, within operating income" },
  { key: "acquiredResearchAndDevelopment", label: "Acquired in-process R&D, within operating income" },
  { key: "rightOfUseDepreciation", label: "Depreciation of leased assets, within D&A" },
  { key: "amortizationOfIntangibles", label: "Amortization of intangibles, within D&A" },
  { key: "interestExpense", label: "Interest expense" },
  { key: "leaseInterest", label: "Interest on leases, within interest expense" },
  { key: "interestIncome", label: "Interest income" },
  { key: "incomeBeforeTax", label: "Pre-tax income", always: true },
  { key: "incomeTaxExpense", label: "Income tax expense", always: true },
  { ratio: true, key: "effectiveTaxRate", label: "Effective tax rate", numerator: "incomeTaxExpense", denominator: "incomeBeforeTax", formula: "Income tax expense ÷ pre-tax income" },
  { key: "netIncome", label: "Net income", style: "total", always: true },
  { ratio: true, key: "netMargin", label: "Net margin", numerator: "netIncome", denominator: "revenue", formula: "Net income ÷ revenue" },
  { key: "epsDiluted", label: "Diluted earnings per share ($)", scale: "perShare" },
  { key: "weightedAverageSharesOutDiluted", label: "Diluted shares (millions)", scale: "shares", always: true },
];

const BALANCE_ROWS: RowSpec[] = [
  { section: "Assets" },
  { key: "cashAndCashEquivalents", label: "Cash and cash equivalents", always: true },
  { key: "shortTermInvestments", label: "Short-term investments" },
  { key: "accountsReceivable", label: "Accounts receivable" },
  { key: "inventory", label: "Inventory" },
  { key: "otherCurrentAssets", label: "Other current assets" },
  { key: "totalCurrentAssets", label: "Total current assets", style: "total", always: true },
  { key: "propertyPlantEquipmentNet", label: "Property, plant and equipment" },
  { key: "goodwill", label: "Goodwill" },
  { key: "intangibleAssets", label: "Intangible assets" },
  { key: "longTermInvestments", label: "Long-term investments" },
  { key: "equityMethodInvestments", label: "Equity-method stakes (associates, joint ventures)" },
  { key: "otherNonCurrentAssets", label: "Other non-current assets" },
  { key: "totalAssets", label: "Total assets", style: "total", always: true },
  { section: "Liabilities" },
  { key: "accountsPayable", label: "Accounts payable" },
  { key: "shortTermDebt", label: "Short-term debt" },
  { key: "deferredRevenue", label: "Deferred revenue" },
  { key: "otherCurrentLiabilities", label: "Other current liabilities" },
  { key: "totalCurrentLiabilities", label: "Total current liabilities", style: "total", always: true },
  { key: "longTermDebt", label: "Long-term debt" },
  { key: "otherNonCurrentLiabilities", label: "Other non-current liabilities" },
  { key: "totalLiabilities", label: "Total liabilities", style: "total", always: true },
  { key: "temporaryEquity", label: "Redeemable preferred and other temporary equity" },
  { section: "Equity" },
  { key: "preferredStock", label: "Preferred stock" },
  { key: "totalStockholdersEquity", label: "Shareholders' equity", always: true },
  { key: "minorityInterest", label: "Noncontrolling interests" },
  { section: "Debt" },
  { key: "totalDebt", label: "Total debt", always: true },
  { key: "netDebt", label: "Net debt", style: "total", always: true },
  { section: "Other claims and shares" },
  { key: "pensionDeficit", label: "Pension deficit" },
  { key: "leaseLiabilities", label: "Lease liabilities, outside debt" },
  { key: "sharesOutstanding", label: "Shares outstanding (millions)", scale: "shares" },
  { key: "optionsOutstanding", label: "Share options outstanding (millions)", scale: "shares" },
  { key: "optionsExercisePrice", label: "Their average exercise price ($)", scale: "perShare" },
  { key: "unvestedShareAwards", label: "Unvested share awards (millions)", scale: "shares" },
];

const CASH_FLOW_ROWS: RowSpec[] = [
  { section: "Operating" },
  { key: "netIncome", label: "Net income, including noncontrolling interests" },
  { key: "depreciationAndAmortization", label: "Depreciation and amortization" },
  { key: "stockBasedCompensation", label: "Stock-based compensation", always: true },
  { key: "changeInWorkingCapital", label: "Change in working capital" },
  { key: "otherOperatingActivities", label: "Other operating items" },
  { key: "operatingCashFlow", label: "Operating cash flow", style: "total", always: true },
  { section: "Investing" },
  { key: "capitalExpenditure", label: "Capital expenditure", always: true },
  { key: "acquisitionsNet", label: "Acquisitions" },
  { key: "otherInvestingActivities", label: "Other investing items" },
  { key: "investingCashFlow", label: "Investing cash flow", style: "total" },
  { section: "Financing" },
  { key: "debtIssued", label: "Debt issued" },
  { key: "debtRepayment", label: "Debt repaid" },
  { key: "commonStockIssued", label: "Stock issued" },
  { key: "commonStockRepurchased", label: "Stock repurchased" },
  { key: "dividendsPaid", label: "Dividends paid" },
  { key: "otherFinancingActivities", label: "Other financing items" },
  { key: "financingCashFlow", label: "Financing cash flow", style: "total" },
  { section: "Summary" },
  { key: "netChangeInCash", label: "Net change in cash" },
  { key: "freeCashFlow", label: "Free cash flow", style: "total", always: true },
];

type Statement = Record<string, unknown>;

export type StatementName = "income" | "balance" | "cashFlow";

/**
 * Which of the base lines a kind's statements show, by row key, statement by statement: a bank, insurer or REIT leaves
 * out the operating company's lines its own statements do not carry (cost of revenue, EBITDA, current totals) and may
 * rename a shared line so it does not read against its own (a REIT's "Total revenue (rental revenue and all other)").
 * Omitted: every line, under its own name, as an operating company's statements show them.
 */
export interface StatementLines {
  /** Only these lines are shown, in the shared order; a statement not named shows every line. */
  only?: Partial<Record<StatementName, readonly string[]>>;
  /** These lines are left out. */
  omit?: Partial<Record<StatementName, readonly string[]>>;
  /** Lines shown under another name, by row key. */
  labels?: Partial<Record<StatementName, Readonly<Record<string, string>>>>;
}

/** Whether a line is shown, and under what name. A ratio goes with the lines it divides: one left out takes it too. */
function lineRule(lines: StatementLines | undefined, statement: StatementName): { shows: (key: string) => boolean; label: (key: string, label: string) => string } {
  const only = lines?.only?.[statement];
  const omit = new Set(lines?.omit?.[statement] ?? []);
  const keep = only ? new Set(only) : null;
  const labels = lines?.labels?.[statement] ?? {};
  return { shows: (key) => !omit.has(key) && (keep === null || keep.has(key)), label: (key, label) => labels[key] ?? label };
}

/**
 * What makes a derived figure an estimate, if anything: it is built on an
 * estimated operating income, or it is debt carried forward from an earlier
 * balance sheet. Null for a figure that is simply derived from stated ones.
 */
export function estimateNote(
  caveats: Caveat[],
  line: string,
  value: SourcedValue | null | undefined,
  income: { operatingIncome?: unknown } | null | undefined,
): string | null {
  if (!value || value.source.kind !== "derived") return null;
  if (/carried forward/i.test(value.source.formula)) return carriedDebtCaveat(caveats, line) ?? value.source.formula;
  // A share count the report does not state: notional, or entered by the analyst.
  if (/^(Notional|Entered on the upload page)/.test(value.source.formula)) return value.source.formula;
  const estimate = estimateCaveat(caveats, line);
  return estimate && restsOnEstimate(income) ? estimate : null;
}

/** True when the period's operating income was estimated rather than read from a filing. */
export function restsOnEstimate(statement: { operatingIncome?: unknown } | null | undefined): boolean {
  return (statement?.operatingIncome as SourcedValue | null | undefined)?.source.kind === "derived";
}

const KIND: Record<Scale, FigureKind> = { millions: "millions", shares: "shares", perShare: "perShare" };
const DIVISOR: Record<Scale, number> = { millions: MILLION, shares: MILLION, perShare: 1 };

function buildRows(
  company: CompanyFinancials,
  statements: Statement[],
  specs: RowSpec[],
  warningsByLine: Map<string, DataWarning>,
  caveats: Caveat[],
  rule: ReturnType<typeof lineRule>,
): SheetRow[] {
  const sourced = (statement: Statement, key: string): SourcedValue | null =>
    (statement[key] as SourcedValue | null | undefined) ?? null;
  const rows: SheetRow[] = [];

  for (const spec of specs) {
    if ("section" in spec) {
      rows.push({ key: `section-${spec.section}`, label: spec.section });
      continue;
    }

    if (!rule.shows(spec.key)) continue;
    const label = rule.label(spec.key, spec.label);

    if ("ratio" in spec) {
      if (!rule.shows(spec.numerator) || !rule.shows(spec.denominator)) continue;
      const cells = statements.map((statement): SheetCell => {
        const numerator = sourced(statement, spec.numerator)?.value ?? null;
        const denominator = sourced(statement, spec.denominator)?.value ?? null;
        const available = numerator !== null && denominator !== null && denominator !== 0;
        return {
          value: available ? numerator / denominator : null,
          kind: "percent",
          source: available
            ? { kind: "derived", formula: spec.formula }
            : { kind: "missing", reason: `${spec.formula} cannot be computed: one of the two figures is not available.` },
        };
      });
      if (cells.every((cell) => cell.value === null)) continue;
      rows.push({ key: spec.key, label, style: "ratio", cells });
      continue;
    }

    const scale = spec.scale ?? "millions";
    const values = statements.map((statement) => sourced(statement, spec.key));
    if (!spec.always && values.every((value) => value === null)) continue;

    const warning = warningsByLine.get(spec.key);
    const reason =
      warning?.message ?? `${label} is not reported in the company's filings for this period, and could not be derived.`;
    rows.push({
      key: spec.key,
      label,
      style: spec.style,
      cells: values.map(
        (value, i): SheetCell => ({
          value: value ? value.value / DIVISOR[scale] : null,
          kind: KIND[scale],
          decimals: scale === "millions" ? 0 : undefined,
          source: figureSource(company, value, reason, estimateNote(caveats, spec.key, value, statements[i])),
        }),
      ),
    });
  }

  // A section heading with nothing under it is dropped.
  return rows.filter((row, i) => row.cells || rows[i + 1]?.cells);
}

export interface StatementTables {
  columns: SheetColumn[];
  income: SheetRow[];
  balance: SheetRow[];
  cashFlow: SheetRow[];
}

/** The three base statements as tables. A kind other than operating passes the lines its statements show (lines). */
export function statementTables(company: CompanyFinancials, view: StatementView, caveats: Caveat[] = [], lines?: StatementLines): StatementTables {
  const set = view === "annual" ? company.annual : company.quarterly;
  // The annual view ends with the last twelve months, unless that is the same period as the last year.
  const lastAnnual = company.annual.incomeStatements.at(-1);
  const showLtm = view === "annual" && company.ltm.incomeStatement && company.ltm.incomeStatement.date !== lastAnnual?.date;

  const income: SourcedIncomeStatement[] = [...set.incomeStatements, ...(showLtm ? [company.ltm.incomeStatement!] : [])];
  const balance: SourcedBalanceSheet[] = [...set.balanceSheets, ...(showLtm ? [company.ltm.balanceSheet!] : [])];
  const cashFlow: SourcedCashFlowStatement[] = [
    ...set.cashFlowStatements,
    ...(showLtm ? [company.ltm.cashFlowStatement!] : []),
  ];

  const warningsByLine = new Map<string, DataWarning>();
  for (const warning of company.warnings) {
    if (warning.line && warning.code === "line-missing") warningsByLine.set(warning.line, warning);
  }

  return {
    columns: income.map((statement) => ({ key: `${statement.period}-${statement.date}`, label: periodLabel(statement) })),
    income: buildRows(company, income as unknown as Statement[], INCOME_ROWS, warningsByLine, caveats, lineRule(lines, "income")),
    balance: buildRows(company, balance as unknown as Statement[], BALANCE_ROWS, warningsByLine, caveats, lineRule(lines, "balance")),
    cashFlow: buildRows(company, cashFlow as unknown as Statement[], CASH_FLOW_ROWS, warningsByLine, caveats, lineRule(lines, "cashFlow")),
  };
}
