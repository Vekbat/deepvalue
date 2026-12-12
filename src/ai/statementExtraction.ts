// =============================================================================
// READING FINANCIAL STATEMENTS OUT OF A REPORT: WHAT IS ASKED, AND THE CHECKS
// The schema Claude fills when it reads an annual report, the instructions it
// is given, which pages it is sent, and the check that every figure it returns
// is backed by a passage that is really in the report and states the figure.
// Pure: no network, so all of it can be tested without a key.
// =============================================================================

import { z } from "zod";
import type { ReportPart, ReportText } from "@/data/documents/text";
import { normalise } from "./dealExtraction";

// ── The lines asked for ─────────────────────────────────────────────────────

type Statement = "income" | "balance" | "cashFlow";

interface LineSpec {
  statement: Statement;
  /** The line in the app's statements. Lines starting "_" are used to derive or check others. */
  line: string;
  /** What the line is, as Claude is told. */
  guide: string;
}

/**
 * The lines Claude is asked to find. Lines the app computes itself (EBITDA,
 * net debt, free cash flow, total debt) are not asked for: they are derived
 * from these, with the formula shown, exactly as for a company read from the SEC.
 */
export const LINES: LineSpec[] = [
  { statement: "income", line: "revenue", guide: "Total revenue: turnover, net sales, total revenues." },
  { statement: "income", line: "costOfRevenue", guide: "Cost of sales, cost of revenue, cost of goods sold." },
  { statement: "income", line: "grossProfit", guide: "Gross profit, when printed." },
  { statement: "income", line: "researchAndDevelopmentExpenses", guide: "Research and development expense." },
  { statement: "income", line: "sellingGeneralAndAdministrativeExpenses", guide: "Selling, general and administrative expense as one line; or administrative expenses when that is the report's only overhead line." },
  { statement: "income", line: "_generalAndAdministrative", guide: "General and administrative expense, when printed apart from selling expense." },
  { statement: "income", line: "_sellingAndMarketing", guide: "Selling, marketing or distribution expense, when printed apart from administrative expense." },
  { statement: "income", line: "operatingExpenses", guide: "Total operating expenses excluding cost of sales, only when the statement prints such a total." },
  { statement: "income", line: "operatingIncome", guide: "Operating profit or income (EBIT), as printed. Not an adjusted or underlying measure." },
  { statement: "income", line: "depreciationAndAmortization", guide: "Depreciation and amortisation, when the income statement prints it." },
  { statement: "income", line: "interestExpense", guide: "Interest expense or finance costs." },
  { statement: "income", line: "leaseInterest", guide: "Interest on lease liabilities, usually in the finance costs note (IFRS 16)." },
  { statement: "income", line: "rightOfUseDepreciation", guide: "Depreciation of right-of-use assets, usually in the leases or property note (IFRS 16)." },
  { statement: "income", line: "restructuringCharges", guide: "Restructuring or reorganisation costs charged in operating profit, often among exceptional or adjusting items. As a positive number when a cost." },
  { statement: "income", line: "impairmentCharges", guide: "Impairment of goodwill, intangibles or property charged in operating profit, often among exceptional or adjusting items. As a positive number when a cost." },
  { statement: "income", line: "gainOnDisposal", guide: "Profit on disposal of property or businesses within operating profit. Positive for a profit, negative for a loss." },
  { statement: "income", line: "interestIncome", guide: "Interest income or finance income." },
  { statement: "income", line: "incomeBeforeTax", guide: "Profit or income before tax." },
  { statement: "income", line: "incomeTaxExpense", guide: "Income tax expense or taxation." },
  { statement: "income", line: "netIncome", guide: "Net income or profit attributable to the owners or shareholders of the parent." },
  { statement: "income", line: "_profitLoss", guide: "Profit for the year including noncontrolling interests, when printed apart from the parent's share." },
  { statement: "income", line: "minorityShareOfProfit", guide: "Profit attributable to noncontrolling (minority) interests, when printed." },
  { statement: "income", line: "eps", guide: "Basic earnings per share." },
  { statement: "income", line: "epsDiluted", guide: "Diluted earnings per share." },
  { statement: "income", line: "weightedAverageSharesOut", guide: "Weighted average number of shares, basic." },
  { statement: "income", line: "weightedAverageSharesOutDiluted", guide: "Weighted average number of shares, diluted." },

  { statement: "balance", line: "cashAndCashEquivalents", guide: "Cash and cash equivalents." },
  { statement: "balance", line: "shortTermInvestments", guide: "Short-term investments, marketable securities or deposits held as current assets." },
  { statement: "balance", line: "accountsReceivable", guide: "Trade receivables, or trade and other receivables, current." },
  { statement: "balance", line: "inventory", guide: "Inventories." },
  { statement: "balance", line: "totalCurrentAssets", guide: "Total current assets." },
  { statement: "balance", line: "propertyPlantEquipmentNet", guide: "Property, plant and equipment, net." },
  { statement: "balance", line: "goodwill", guide: "Goodwill." },
  { statement: "balance", line: "intangibleAssets", guide: "Intangible assets other than goodwill." },
  { statement: "balance", line: "longTermInvestments", guide: "Long-term investments, including investments in associates and joint ventures." },
  { statement: "balance", line: "equityMethodInvestments", guide: "Investments in associates and joint ventures, when printed as their own line." },
  { statement: "balance", line: "_leaseLiabilitiesCurrent", guide: "Lease liabilities due within a year." },
  { statement: "balance", line: "_leaseLiabilitiesNoncurrent", guide: "Lease liabilities due after more than a year." },
  { statement: "balance", line: "pensionDeficit", guide: "Retirement benefit obligations net of plan assets; a surplus as a negative number." },
  { statement: "balance", line: "sharesOutstanding", guide: "Number of ordinary shares in issue at the balance sheet date, excluding treasury shares." },
  { statement: "balance", line: "totalNonCurrentAssets", guide: "Total non-current assets." },
  { statement: "balance", line: "totalAssets", guide: "Total assets." },
  { statement: "balance", line: "accountsPayable", guide: "Trade payables, or trade and other payables, current." },
  { statement: "balance", line: "shortTermDebt", guide: "Borrowings, loans, notes and bonds due within a year, including the current portion of long-term debt. Not lease liabilities." },
  { statement: "balance", line: "deferredRevenue", guide: "Deferred revenue or contract liabilities, current." },
  { statement: "balance", line: "totalCurrentLiabilities", guide: "Total current liabilities." },
  { statement: "balance", line: "longTermDebt", guide: "Borrowings, loans, notes and bonds due after more than a year. Not lease liabilities." },
  { statement: "balance", line: "_debtCombined", guide: "Total borrowings (loans, notes and bonds) excluding lease liabilities, when printed as one figure, often in a note on borrowings or net debt. Only when the current and non-current amounts are not each printed as one figure." },
  { statement: "balance", line: "totalNonCurrentLiabilities", guide: "Total non-current liabilities." },
  { statement: "balance", line: "totalLiabilities", guide: "Total liabilities." },
  { statement: "balance", line: "_liabilitiesAndEquity", guide: "Total liabilities and equity, when printed." },
  { statement: "balance", line: "preferredStock", guide: "Preferred or preference shares held in equity." },
  { statement: "balance", line: "retainedEarnings", guide: "Retained earnings or accumulated deficit." },
  { statement: "balance", line: "totalStockholdersEquity", guide: "Equity attributable to the owners or shareholders of the parent." },
  { statement: "balance", line: "minorityInterest", guide: "Noncontrolling or minority interests." },
  { statement: "balance", line: "_equityIncludingNci", guide: "Total equity including noncontrolling interests." },

  { statement: "cashFlow", line: "netIncome", guide: "The profit figure the operating section starts from." },
  { statement: "cashFlow", line: "depreciationAndAmortization", guide: "Depreciation and amortisation added back, as one line; including impairment when the statement prints them together." },
  { statement: "cashFlow", line: "_depreciation", guide: "Depreciation added back, when printed apart from amortisation." },
  { statement: "cashFlow", line: "_amortizationOfIntangibles", guide: "Amortisation of intangible assets added back, when printed apart from depreciation." },
  { statement: "cashFlow", line: "stockBasedCompensation", guide: "Share-based payment or stock-based compensation expense added back." },
  { statement: "cashFlow", line: "changeInWorkingCapital", guide: "The change in working capital, only when printed as one total." },
  { statement: "cashFlow", line: "operatingCashFlow", guide: "Net cash from operating activities." },
  { statement: "cashFlow", line: "capitalExpenditure", guide: "Purchases of property, plant and equipment." },
  { statement: "cashFlow", line: "acquisitionsNet", guide: "Acquisitions of businesses or subsidiaries, net of cash acquired." },
  { statement: "cashFlow", line: "investingCashFlow", guide: "Net cash from investing activities." },
  { statement: "cashFlow", line: "debtIssued", guide: "Proceeds from borrowings or from issuing debt." },
  { statement: "cashFlow", line: "debtRepayment", guide: "Repayment of borrowings or debt. Not lease payments." },
  { statement: "cashFlow", line: "commonStockIssued", guide: "Proceeds from issuing shares." },
  { statement: "cashFlow", line: "commonStockRepurchased", guide: "Purchase of own shares, share buybacks." },
  { statement: "cashFlow", line: "dividendsPaid", guide: "Dividends paid to the company's shareholders." },
  { statement: "cashFlow", line: "financingCashFlow", guide: "Net cash from financing activities." },
  { statement: "cashFlow", line: "netChangeInCash", guide: "Net increase or decrease in cash and cash equivalents." },
  { statement: "cashFlow", line: "_fxEffectOnCash", guide: "Effect of exchange rate changes on cash." },
];

const keyOf = (spec: LineSpec): string => `${spec.statement}.${spec.line}`;
export const LINE_KEYS = LINES.map(keyOf) as [string, ...string[]];
const SPEC_BY_KEY = new Map(LINES.map((spec) => [keyOf(spec), spec]));
export const lineSpec = (key: string): LineSpec | undefined => SPEC_BY_KEY.get(key);

/** Lines that are cash outflows, so negative in the app's convention. */
const OUTFLOWS = new Set(["cashFlow.capitalExpenditure", "cashFlow.acquisitionsNet", "cashFlow.debtRepayment", "cashFlow.commonStockRepurchased", "cashFlow.dividendsPaid"]);
export const isOutflow = (key: string): boolean => OUTFLOWS.has(key);

// ── The schema ──────────────────────────────────────────────────────────────

export const SCALES = ["units", "hundredths", "thousands", "millions", "billions"] as const;
export type Scale = (typeof SCALES)[number];
export const SCALE_FACTOR: Record<Scale, number> = { units: 1, hundredths: 0.01, thousands: 1e3, millions: 1e6, billions: 1e9 };

const Row = z.object({
  line: z.enum(LINE_KEYS).describe("Which line this row is."),
  printedLabel: z.string().describe("The row's label as the report prints it."),
  part: z.number().int().describe("The number in the PART marker the row sits under."),
  quote: z
    .string()
    .describe("The row as it appears in the text, copied character for character: its label and its figures. At most 300 characters."),
  scale: z
    .enum(SCALES)
    .describe('The unit the row\'s figures are printed in: "millions" when the statement is headed "in millions", "hundredths" for pence or cents, "units" for whole currency units or a per-share amount in whole units.'),
  values: z
    .array(
      z.object({
        fiscalYear: z.number().int().describe("One of the fiscal years listed in fiscalYears."),
        value: z.number().describe("The figure as printed, in the row's scale, with its sign set by the convention in the instructions."),
      }),
    )
    .describe("One entry for each fiscal year column the row has a figure in."),
});

export const StatementExtractionSchema = z.object({
  companyName: z.string().nullable().describe("The company's name as the report gives it."),
  ticker: z.string().nullable().describe("The company's share ticker, only when the report prints it. Null otherwise."),
  exchange: z.string().nullable().describe("The stock exchange the shares are listed on, when the report says. Null otherwise."),
  currency: z.string().nullable().describe("ISO 4217 code of the currency the statements are presented in, e.g. USD, GBP, EUR."),
  business: z.string().describe('What the company does, in a few words, e.g. "Grocery retailer" or "Aircraft engine maker".'),
  sic: z.string().nullable().describe("The four-digit US Standard Industrial Classification code that best fits the company's main business."),
  fiscalYears: z
    .array(
      z.object({
        fiscalYear: z.number().int().describe("The fiscal year as the report names it; if it does not, the calendar year the year ends in."),
        start: z.string().nullable().describe("First day of the year, YYYY-MM-DD, when it can be told."),
        end: z.string().describe("Last day of the year, YYYY-MM-DD: the balance sheet date."),
      }),
    )
    .describe("The full fiscal years the primary statements show, latest first."),
  rows: z.array(Row).describe("One entry for each line found on the primary statements, or in the notes where the statements do not print it."),
  notes: z.string().describe("What the analyst should know before using these figures: restatements, discontinued operations, a figure found only in the notes, anything ambiguous. Empty when there is nothing."),
});

export type StatementExtraction = z.infer<typeof StatementExtractionSchema>;
export type ExtractedRow = z.infer<typeof Row>;

// ── The instructions ────────────────────────────────────────────────────────

const lineList = LINES.map((spec) => `${keyOf(spec)}: ${spec.guide}`).join("\n");

/** The standing instructions. Free of anything that changes between requests, so they are cached. */
export const STATEMENT_SYSTEM = `You read company annual reports and accounts (10-K filings, IFRS annual reports, a private company's statutory or audited accounts, annual financial statements) and record the primary financial statements for an analyst, who will value the company on them.

The analyst's models compute from your figures, so a wrong figure is worse than a missing one. Record only figures the report prints. Never compute one: no total added up from its parts, no gross profit worked out from revenue and cost of sales. The app derives such lines itself, and shows how.

Read the consolidated statements: income statement (or statement of operations, or profit and loss account), balance sheet (or statement of financial position) and cash flow statement. Use the group's figures, not the parent company's own statements, and not a segment's. Where the statements do not print a line you need (diluted share count, depreciation, borrowings), you may take it from the notes to the accounts, and say so in the notes. Two common cases:
- A cash flow statement that starts from "cash generated from operations" leaves the profit, depreciation and amortisation it starts from to a reconciliation note. Record those lines from that note.
- A balance sheet that prints borrowings and lease liabilities together (as "financial liabilities", say) leaves the split to a note. Record the borrowings from that note: as shortTermDebt and longTermDebt when it prints each as one figure, or as balance._debtCombined when it prints only the total excluding leases. When no such note is in the text you have, record the combined lines as shortTermDebt and longTermDebt and say so: a valuation with no debt at all is further from the truth than one that counts leases as debt.
- A report under IFRS 16 prints lease liabilities apart from borrowings. Record them as balance._leaseLiabilitiesCurrent and balance._leaseLiabilitiesNoncurrent, and from the leases or finance costs note record income.rightOfUseDepreciation and income.leaseInterest. The analyst needs all four to put the company on the same footing as one that reports rent as an operating cost.
- Depreciation and amortisation must be recorded every year: from the cash flow statement, or from its reconciliation note, or from the property and intangible assets notes, as cashFlow._depreciation and cashFlow._amortizationOfIntangibles when printed apart.

A total printed without a label (a figure under a rule that closes a section, such as current assets) is printed all the same: record it, with the section's name as its label.

Record every full fiscal year the primary statements show, usually two or three. Skip interim periods, quarters and pro forma columns. When a year is restated, use the figures as the latest report presents them.

The lines, by key:
${lineList}

For each line you find, give one row: the label as printed, the number of the PART marker it sits under, and the row copied character for character from the text, label and figures together, so the analyst can find it. The figures you record must appear in the passage you copy. Copy the text exactly, including its spacing and the " | " that separates spreadsheet cells; do not tidy it.

Figures: give each as printed, in the row's printed unit, and say the unit in the scale. A statement headed "in millions, except per share amounts" has amounts in millions and per-share figures in units; a share count stated in thousands has the scale thousands. Earnings per share printed in pence or cents has the scale hundredths.

Signs, whatever the report's own convention:
- Revenue, income and profit are positive; a loss is negative.
- Costs and expenses are positive (cost of sales, operating expenses, interest expense, tax). A tax credit is negative.
- Balance sheet amounts are positive, except an accumulated deficit, which is negative.
- On the cash flow statement, cash coming in is positive and cash going out is negative: capital expenditure, acquisitions, debt repaid, shares bought back and dividends paid are negative. Section totals keep their sign.
- A figure printed as a dash or "nil" is zero.

Give the company's name, and its ticker and exchange only if the report states them; a private company has neither. A private company's accounts often print no share count or earnings per share: leave those lines out rather than guess them. Give the currency the statements are presented in. Say in a few words what the business does, and give the US SIC code that best fits it: the analyst uses it to choose an industry beta, and it is the one thing here that is your judgement rather than the report's.

If the text is not a company's annual report or annual financial statements, return no rows and say so in the notes.`;

// ── What Claude is sent ─────────────────────────────────────────────────────

/** The most report text sent in one request, in characters: about 100,000 tokens. */
export const READ_BUDGET_CHARACTERS = 400_000;

const STATEMENT_TITLES = [
  "balance sheet",
  "statement of financial position",
  "statements of financial position",
  "income statement",
  "statement of income",
  "statements of income",
  "statement of operations",
  "statements of operations",
  "statement of earnings",
  "statements of earnings",
  "profit and loss",
  "statement of comprehensive income",
  "statement of cash flows",
  "statements of cash flows",
  "cash flow statement",
];
const LINE_WORDS = [
  "revenue",
  "turnover",
  "cost of sales",
  "gross profit",
  "operating profit",
  "operating income",
  "before tax",
  "earnings per share",
  "diluted",
  "weighted average",
  "depreciation",
  "amortisation",
  "amortization",
  "borrowings",
  "total assets",
  "total liabilities",
  "total equity",
  "operating activities",
  "investing activities",
  "financing activities",
  "cash and cash equivalents",
  "property, plant and equipment",
];

/** How strongly a part looks like it holds a primary statement or a note the statements need. */
export function partScore(part: ReportPart): number {
  const text = part.text.toLowerCase();
  const titles = STATEMENT_TITLES.filter((title) => text.includes(title)).length;
  const words = LINE_WORDS.filter((word) => text.includes(word)).length;
  const lines = Math.max(1, text.split("\n").length);
  const figures = text.match(/\(?\d{1,3}(?:,\d{3})+(?:\.\d+)?\)?|\b\d{4,}\b/g)?.length ?? 0;
  return titles * 6 + words + Math.min(figures / lines, 4) * 3;
}

/**
 * The parts sent to Claude. A report that fits the budget is sent whole.
 * A longer one is sent its most statement-like pages, each with the pages
 * either side, best first, until the budget is spent; always in page order.
 */
export function selectParts(report: ReportText, budget = READ_BUDGET_CHARACTERS): ReportPart[] {
  const total = report.parts.reduce((sum, part) => sum + part.text.length, 0);
  if (total <= budget) return report.parts;

  const byNumber = new Map(report.parts.map((part) => [part.number, part]));
  const chosen = new Set<number>();
  let used = 0;
  const take = (number: number): void => {
    const part = byNumber.get(number);
    if (!part || chosen.has(number) || used + part.text.length > budget) return;
    chosen.add(number);
    used += part.text.length;
  };
  const ranked = [...report.parts].filter((part) => partScore(part) > 4).sort((a, b) => partScore(b) - partScore(a) || a.number - b.number);
  for (const part of ranked) {
    take(part.number);
    take(part.number + 1);
    take(part.number - 1);
    if (used >= budget) break;
  }
  return report.parts.filter((part) => chosen.has(part.number));
}

const marker = (part: ReportPart): string => `<<<PART ${part.number} | ${part.location}>>>`;

export function statementUserMessage(report: ReportText, parts: ReportPart[]): string {
  const coverage =
    parts.length === report.parts.length
      ? `The whole report is below: ${report.parts.length} ${report.parts.length === 1 ? "part" : "parts"}.`
      : `The report has ${report.parts.length} parts; the ${parts.length} most likely to hold the financial statements and the notes they need are below.`;
  return `Record the financial statements in this ${report.format === "PDF" ? "PDF" : report.format.toLowerCase()} report. ${coverage} Each part starts with a marker giving its number.\n\n${parts
    .map((part) => `${marker(part)}\n${part.text}`)
    .join("\n\n")}`;
}

// ── Checking the answer against the report ──────────────────────────────────

export type RowValueStatus =
  /** The passage is in the report and states this figure. */
  | "verified"
  /** The passage was not found in the report's text. */
  | "quote-not-found"
  /** The passage is in the report but this figure is not in it. */
  | "number-not-in-quote"
  /** The figure is for a year the answer did not list. */
  | "year-unknown"
  /** Another row already gave this line for this year. */
  | "duplicate"
  /** The figure is in the passage, but in another year's column: the years run the other way in the statement's header. */
  | "wrong-column";

export interface CheckedValue {
  fiscalYear: number;
  value: number;
  status: RowValueStatus;
}

export interface CheckedRow {
  key: string;
  statement: Statement;
  line: string;
  printedLabel: string;
  quote: string;
  scale: Scale;
  /** Where the passage was found, by code: the part's number, or null when it was not found. */
  part: number | null;
  location: string | null;
  values: CheckedValue[];
}

export interface CheckedStatements {
  companyName: string | null;
  ticker: string | null;
  exchange: string | null;
  currency: string | null;
  business: string;
  sic: string | null;
  fiscalYears: { fiscalYear: number; start: string | null; end: string }[];
  rows: CheckedRow[];
  notes: string;
  /** Figures returned, and how many of them passed every check. */
  figures: number;
  verified: number;
}

/** Text as it is compared: folded, lower case, one space between words, plain quotes and dashes. */
const matchable = (text: string): string => normalise(text.normalize("NFKC"));
/** The same with no spaces and no cell separators, for a passage copied with its spacing changed. */
const compact = (text: string): string => matchable(text).replace(/[\s|]/g, "");

function statesFigure(printed: number[], value: number): boolean {
  return printed.some((n) => Math.abs(n - value) <= Math.max(Math.abs(value) * 1e-9, 1e-9));
}

/** Keep the printed sign unless this line is stated as a magnitude. */
export function passageStates(quote: string, value: number, line = ""): boolean {
  const printed = figuresIn(quote);
  return magnitudeLine(line) ? statesFigure(printed.map(Math.abs), Math.abs(value)) : statesFigure(printed, value);
}

// Liability and expense rows are commonly printed as deductions. Earnings, EPS, changes
// in cash and equity balances must retain their printed sign, including parentheses.
const EXPENSES = new Set([
  "costOfRevenue", "researchAndDevelopmentExpenses", "sellingGeneralAndAdministrativeExpenses",
  "_generalAndAdministrative", "_sellingAndMarketing", "operatingExpenses", "interestExpense",
  "incomeTaxExpense", "impairmentCharges", "restructuringCharges", "leaseInterest", "depreciationAndAmortization",
]);
function magnitudeLine(key: string): boolean {
  const [statement, line] = key.split(".");
  return isOutflow(key) || (statement === "income" && EXPENSES.has(line!)) ||
    (statement === "balance" && /liabilit|payable|debt|borrow|deferredRevenue/i.test(line!));
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A year a header names: 2025, FY2025, or FY25 / FY 25. */
const HEADER_YEAR = /(?<![\dA-Za-z])(?:FY\s?(\d{2})(?!\d)|(?:FY\s?)?((?:19|20)\d{2})(?!\d))/gi;

/** The years a line names, in order, when every number on it is a year: a header row, not a figure row or prose. */
function headerYears(text: string, low: number, high: number): number[] | null {
  // A period end written out ("December 31, 2025", "31 Dec 2025", "2025-12-31") is a year in a header, not a figure.
  const line = text
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?(?=\s+(?:19|20)\d{2})/gi, " ")
    .replace(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?=\s+(?:19|20)\d{2})/gi, " ")
    .replace(/\b((?:19|20)\d{2})-\d{2}-\d{2}\b/g, "$1");
  const years: number[] = [];
  let rest = line;
  for (const match of line.matchAll(HEADER_YEAR)) {
    const year = match[1] !== undefined ? 2000 + Number(match[1]) : Number(match[2]);
    if (year < low || year > high) return null;
    years.push(year);
    rest = rest.replace(match[0], " ");
  }
  // Any other number on the line (a figure, a note) makes it a row of the statement, not its header.
  if (years.length === 0 || /\d/.test(rest)) return null;
  return years;
}

/**
 * The statement's year columns where a passage sits, left to right: the header rows above it (or the passage's own
 * first line) whose only numbers are years: "2025 2024", "FY25 FY24", or a header split one year to a line. Every such
 * header within reach must agree, or none is taken (a label "2024 and 2025 plan" beneath the real header); null when
 * none is found.
 */
export function columnYears(partText: string, quote: string, years: readonly number[]): number[] | null {
  if (!years.length) return null;
  const low = Math.min(...years) - 1;
  const high = Math.max(...years) + 1;
  const lines = partText.split(/\r?\n/);
  // The passage's first line locates it: a passage copied across lines spans more than one.
  const first = quote.split(/\r?\n/).find((line) => compact(line).length >= 4) ?? quote;
  const probe = compact(first).slice(0, 24);
  const at = probe.length < 4 ? -1 : lines.findIndex((line) => compact(line).includes(probe));
  if (at < 0) return null;
  const headers: number[][] = [];
  for (let index = at - 1; index >= Math.max(at - 80, 0); index -= 1) {
    const named = headerYears(lines[index]!, low, high);
    if (!named) continue;
    if (named.length === 1) {
      // A header split one year to a line: the run of such lines, read top to bottom.
      const run = [named[0]!];
      let above = index - 1;
      for (let next = above >= 0 ? headerYears(lines[above]!, low, high) : null; next && next.length === 1; next = above >= 0 ? headerYears(lines[above]!, low, high) : null) {
        run.unshift(next[0]!);
        above -= 1;
      }
      index = above + 1;
      if (run.length >= 2) headers.push(run);
      continue;
    }
    headers.push(named);
  }
  const distinct = headers.map((list) => list.filter((year, i) => list.indexOf(year) === i)).filter((list) => list.length >= 2);
  if (distinct.length === 0) return null;
  const runs = (list: number[]) => (list[0]! > list[1]! ? "newest" : "oldest");
  if (distinct.some((list) => runs(list) !== runs(distinct[0]!))) return null;
  return distinct[0]!;
}

/** Which way the year columns run where a passage sits: "newest" when the latest year comes first. */
export function columnDirection(partText: string, quote: string, years: readonly number[]): "newest" | "oldest" | null {
  const columns = columnYears(partText, quote, years);
  return columns === null ? null : columns[0]! > columns[1]! ? "newest" : "oldest";
}

/** A figure's token in a statement row: 1,234, (1,234), -1,234, or a dash for nil; signed. */
const FIGURE = /\(\s*[$£€]?\s*\d[\d,]*(?:\.\d+)?\s*\)|-?[$£€]?\d[\d,]*(?:\.\d+)?|(?<=^|[\s|])[-–—](?=$|[\s|])/g;
function figuresIn(quote: string): number[] {
  return [...matchable(quote).replace(/([$£€])-(?=\d)/g, "-$1").replace(/\bnil\b/g, "0").matchAll(FIGURE)].map(([token]) => {
    if (/^[-–—]$/.test(token)) return 0;
    const bare = Number(token.replace(/[(),$£€\s-]/g, ""));
    return token.startsWith("(") || token.startsWith("-") ? -bare : bare;
  });
}

/**
 * The years of a row whose figures sit in columns its header gives other years. The row's last figures are its year
 * columns, as many as the header names (a notes column, to their left, is passed over); each value must sit in its own
 * year's column, including its sign unless the field is conventionally stated as a magnitude.
 */
function misplacedYears(quote: string, values: readonly { fiscalYear: number; value: number }[], columns: number[] | null, normalize: (n: number) => number): Set<number> {
  if (columns === null) return new Set();
  const figures = figuresIn(quote);
  if (figures.length < columns.length) return new Set(values.map((v) => v.fiscalYear));
  const row = figures.slice(-columns.length);
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(b) * 1e-9, 1e-9);
  const misplaced = new Set<number>();
  for (const entry of values) {
    const column = columns.indexOf(entry.fiscalYear);
    if (column < 0 || !same(normalize(row[column]!), normalize(entry.value))) misplaced.add(entry.fiscalYear);
  }
  return misplaced;
}

export function checkStatementExtraction(answer: StatementExtraction, report: ReportText): CheckedStatements {
  const indexed = report.parts.map((part) => ({ part, exact: matchable(part.text), squeezed: compact(part.text) }));
  const findPart = (quote: string, hint: number): ReportPart | null => {
    const exact = matchable(quote);
    const squeezed = compact(quote);
    if (squeezed.length < 4) return null;
    const holds = (entry: (typeof indexed)[number]): boolean => entry.exact.includes(exact) || entry.squeezed.includes(squeezed);
    const hinted = indexed.find((entry) => entry.part.number === hint);
    if (hinted && holds(hinted)) return hinted.part;
    return indexed.find(holds)?.part ?? null;
  };

  const fiscalYears = answer.fiscalYears
    .filter((year) => ISO_DATE.test(year.end))
    .filter((year, index, all) => all.findIndex((other) => other.fiscalYear === year.fiscalYear) === index)
    .map((year) => ({ ...year, start: year.start && ISO_DATE.test(year.start) ? year.start : null }))
    .sort((a, b) => a.end.localeCompare(b.end));
  const knownYears = new Set(fiscalYears.map((year) => year.fiscalYear));

  const taken = new Set<string>();
  const rows: CheckedRow[] = [];
  for (const row of answer.rows) {
    const spec = lineSpec(row.line);
    if (!spec) continue;
    const found = findPart(row.quote, row.part);
    // Figures stated in the passage but in each other's columns (FY2025 given the FY2024 figure): left out, not swapped.
    const normalize = magnitudeLine(row.line) ? Math.abs : (n: number) => n;
    const printed = figuresIn(row.quote).map(normalize);
    const stated = (value: number) => statesFigure(printed, normalize(value));
    const misplaced = found ? misplacedYears(row.quote, row.values, columnYears(found.text, row.quote, [...knownYears]), normalize) : new Set<number>();
    const values = row.values.map((entry): CheckedValue => {
      let status: RowValueStatus;
      if (!knownYears.has(entry.fiscalYear)) status = "year-unknown";
      else if (!found) status = "quote-not-found";
      else if (!Number.isFinite(entry.value) || !stated(entry.value)) status = "number-not-in-quote";
      else if (misplaced.has(entry.fiscalYear)) status = "wrong-column";
      else if (taken.has(`${row.line}|${entry.fiscalYear}`)) status = "duplicate";
      else status = "verified";
      if (status === "verified") taken.add(`${row.line}|${entry.fiscalYear}`);
      return { fiscalYear: entry.fiscalYear, value: entry.value, status };
    });
    rows.push({
      key: row.line,
      statement: spec.statement,
      line: spec.line,
      printedLabel: row.printedLabel,
      quote: row.quote,
      scale: row.scale,
      part: found?.number ?? null,
      location: found?.location ?? null,
      values,
    });
  }

  const all = rows.flatMap((row) => row.values).filter((value) => value.status !== "duplicate");
  return {
    companyName: answer.companyName,
    ticker: answer.ticker,
    exchange: answer.exchange,
    currency: answer.currency && /^[A-Z]{3}$/.test(answer.currency.trim().toUpperCase()) ? answer.currency.trim().toUpperCase() : null,
    business: answer.business,
    sic: answer.sic && /^\d{4}$/.test(answer.sic.trim()) ? answer.sic.trim() : null,
    fiscalYears,
    rows,
    notes: answer.notes,
    figures: all.length,
    verified: all.filter((value) => value.status === "verified").length,
  };
}
