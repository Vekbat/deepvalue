/**
 * The accuracy gates a covered company must pass, from its saved statements alone. Kept apart from the
 * report script so they can be tested without the workspace (which is server-only).
 */

import type { CompanyFinancials, SourcedValue } from "../../src/data/model";
import type { GateResult } from "./manifest";

const value = (sourced: SourcedValue | null | undefined): number | null => sourced?.value ?? null;
const close = (a: number, b: number, relative: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * relative;
const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });

/** The gates a covered company must pass. Price and peers are added once those phases have run. */
export function dataGates(company: CompanyFinancials): Record<string, GateResult> {
  const gates: Record<string, GateResult> = {};
  const { annual, quarterly, ltm, filings, warnings } = company;
  // A spin-off whose years before the spin are its parent's segment (mapping/supplements.ts): those years have
  // revenue, operating income, D&A and capital expenditure only. That is its one exception, reported as the
  // history gate's; the other gates are applied to what it has filed itself (its latest balance sheet and twelve
  // months) and to the segment's lines.
  const segmentHistory = warnings.find((w) => w.code === "segment-predecessor");

  // History: three consecutive fiscal years and four consecutive quarters at least, quarters 77 to 120 days
  // apart (13 weeks for most; 12 and 16 weeks for some retailers; 17 at most), and up to date: the latest
  // statement is the latest period the company has filed a 10-K or 10-Q for.
  const years = annual.incomeStatements.map((s) => s.fiscalYear);
  const consecutive = years.every((y, i) => i === 0 || y === years[i - 1]! + 1);
  const quarterDates = quarterly.incomeStatements.map((s) => s.date);
  const quartersInStep = quarterDates.every((d, i) => {
    if (i === 0) return true;
    const days = (Date.parse(d) - Date.parse(quarterDates[i - 1]!)) / 86_400_000;
    return days >= 77 && days <= 120;
  });
  const latestDate = [quarterDates.at(-1), annual.incomeStatements.at(-1)?.date].filter(Boolean).sort().at(-1) ?? "";
  const filedPeriod = company.source.latestFiledPeriod;
  const upToDate = !filedPeriod || !latestDate || Date.parse(filedPeriod) - Date.parse(latestDate) <= 7 * 86_400_000;
  gates.history =
    years.length >= 3 && consecutive && quarterDates.length >= 4 && quartersInStep && upToDate && !segmentHistory
      ? pass
      : fail(
          (segmentHistory ? "years before the spin-off are the parent's segment, not full statements; " : "") +
          `${years.length} fiscal years${consecutive ? "" : " (not consecutive)"}, ${quarterDates.length} quarters${quartersInStep ? "" : " (gaps)"}` +
            (upToDate ? "" : `; latest filed period ${filedPeriod} not in data (data ends ${latestDate})`),
        );

  // Traceable: every reported number names a filing that exists; every derived one, its formula.
  const statements: object[] = [
    ...annual.incomeStatements, ...annual.balanceSheets, ...annual.cashFlowStatements,
    ...quarterly.incomeStatements, ...quarterly.balanceSheets, ...quarterly.cashFlowStatements,
    ...(ltm.incomeStatement ? [ltm.incomeStatement] : []), ...(ltm.balanceSheet ? [ltm.balanceSheet] : []), ...(ltm.cashFlowStatement ? [ltm.cashFlowStatement] : []),
  ];
  const untraced: string[] = [];
  for (const statement of statements) {
    for (const [line, entry] of Object.entries(statement)) {
      if (entry === null || typeof entry !== "object") continue;
      const sourced = entry as SourcedValue;
      if (!Number.isFinite(sourced.value)) untraced.push(`${line} not a number`);
      else if (sourced.source.kind === "reported" && !filings[sourced.source.filing]) untraced.push(`${line} names a missing filing`);
      else if (sourced.source.kind === "derived" && !(sourced.source.formula?.length > 5)) untraced.push(`${line} has no formula`);
    }
  }
  gates.traceable = untraced.length === 0 ? pass : fail(untraced.slice(0, 3).join("; "));

  // Balance: assets equal liabilities plus equity, temporary equity included, in every year the company
  // printed a balance sheet for; the mapping's own checks passed. A spin-off's or new listing's first
  // 10-K prints two balance sheets and three years of everything else, so a year with neither total
  // assets nor a liabilities total is not counted; at least two years must be.
  const presented = annual.balanceSheets.filter(
    (sheet) => value(sheet.totalAssets) !== null && (value(sheet.totalLiabilities) !== null || value(sheet.totalCurrentLiabilities) !== null),
  );
  const unbalanced = presented.filter((sheet) => {
    const assets = value(sheet.totalAssets)!;
    const liabilities = value(sheet.totalLiabilities);
    const equity = value(sheet.totalStockholdersEquity);
    if (liabilities === null || equity === null) return true;
    return !close(assets, liabilities + equity + (value(sheet.minorityInterest) ?? 0) + (value(sheet.temporaryEquity) ?? 0), 0.005);
  });
  const mappingFailures = warnings.filter((w) => w.code === "balance-sheet-does-not-balance" || w.code === "cash-flow-does-not-sum");
  const tooFew = presented.length < (segmentHistory ? 1 : 2) ? [`${presented.length} balance sheets`] : [];
  gates.balance =
    unbalanced.length === 0 && mappingFailures.length === 0 && tooFew.length === 0
      ? pass
      : fail([...tooFew, ...unbalanced.map((s) => `FY${s.fiscalYear} does not balance`), ...mappingFailures.map((w) => `${w.period ?? ""} ${w.code}`)].join("; "));

  // Key lines in the latest year and the last twelve months.
  const latestIncome = annual.incomeStatements.at(-1);
  const latestBalance = annual.balanceSheets.at(-1);
  const missing: string[] = [];
  for (const [label, income] of [["FY", latestIncome], ["LTM", ltm.incomeStatement]] as const) {
    if (!income) { missing.push(`${label} income statement`); continue; }
    if (!(value(income.revenue)! > 0)) missing.push(`${label} revenue`);
    if (value(income.operatingIncome) === null) missing.push(`${label} operating income`);
    // A segment has no net income or share count of its own; the twelve months need only the share count.
    if (value(income.netIncome) === null && !segmentHistory) missing.push(`${label} net income`);
    if (!(value(income.weightedAverageSharesOutDiluted)! > 0) && !(segmentHistory && label === "FY")) missing.push(`${label} diluted shares`);
  }
  const debtSheet = segmentHistory ? ltm.balanceSheet : latestBalance;
  if (!debtSheet || value(debtSheet.cashAndCashEquivalents) === null) missing.push("cash");
  if (!debtSheet || value(debtSheet.totalDebt) === null) missing.push("total debt");
  if (warnings.some((w) => w.code === "long-term-debt-missing")) missing.push("long-term debt (only short-term found)");
  gates.keyLines = missing.length === 0 ? pass : fail(`missing: ${missing.join(", ")}`);

  // Shares in whole shares. The mapping tests each period's diluted count against net income ÷ EPS (or the
  // EPS numerator the company tags) and, failing that, against the shares on the cover page; a count off by
  // a thousand or a million, or agreeing with nothing, is reported as share-count-inconsistent.
  const badShares = warnings.filter((w) => w.code === "share-count-inconsistent").map((w) => w.period ?? "");
  gates.shares = badShares.length === 0 ? pass : fail(`diluted shares agree neither with net income ÷ EPS nor with the cover page: ${badShares.slice(0, 3).join(", ")}`);
  return gates;
}


// ── Output gates ─────────────────────────────────────────────────────────────
// The data gates test that the figures are there, traceable and balanced; these test that the answer is sane. A
// company that fails one stays open, as covered-with-review: its page says why in one line, and its headline leads
// with the comparables rather than a DCF built on a figure that needs checking.

/** Operating income may sit this far, as a share of revenue, from pre-tax income plus net interest. */
export const OPERATING_GAP_LIMIT = 0.08;
/** Market EV ÷ EBITDA outside this range says EBITDA, the debt or the share count is wrong. */
export const EV_EBITDA_RANGE = { low: 2, high: 100 } as const;
/** The default DCF ÷ the share price outside this range needs a person to look. */
export const DCF_TO_PRICE_RANGE = { low: 0.33, high: 3 } as const;

/** What the output gates read from the default models. */
export interface OutputFigures {
  /** Market enterprise value ÷ the EBITDA the models read, last twelve months; null without a price or with EBITDA not positive. */
  evToEbitda: number | null;
  /** Default base-case DCF value per share ÷ the share price; null without a price. */
  dcfToPrice: number | null;
}

export interface OutputGateFailure {
  gate: "operatingIncome" | "capexAndDa" | "evToEbitda" | "dcfToPrice";
  /** A plain sentence a reader sees. */
  reason: string;
}

const bn = (x: number): string => `${(x / 1e9).toLocaleString("en-US", { maximumFractionDigits: 1 })} billion`;

/** The output gates a covered company is held to, from its statements and its default models' figures. */
export function outputGates(company: CompanyFinancials, figures: OutputFigures): OutputGateFailure[] {
  const failures: OutputGateFailure[] = [];
  const latestIncome = company.annual.incomeStatements.at(-1);
  const periods = [
    { label: latestIncome ? `FY${latestIncome.fiscalYear}` : "the latest year", income: latestIncome, cashFlow: company.annual.cashFlowStatements.at(-1) },
    { label: "the last twelve months", income: company.ltm.incomeStatement ?? undefined, cashFlow: company.ltm.cashFlowStatement ?? undefined },
  ];

  // Operating income against pre-tax income plus net interest, where operating income was worked out rather than
  // filed: the two differ only by other non-operating items. A filed operating income that differs is explained by
  // the company's own non-operating lines (Alphabet's and Amazon's gains on their stakes), so it is not held to this.
  for (const { label, income } of periods) {
    const source = income?.operatingIncome?.source;
    // Filed, or the twelve months summed from filed operating income: the company's own figure.
    if (!source || source.kind === "reported" || (source.kind === "derived" && /\(OperatingIncomeLoss\)/.test(source.formula))) continue;
    const revenue = value(income?.revenue);
    const operating = value(income?.operatingIncome);
    const pretax = value(income?.incomeBeforeTax);
    const interest = value(income?.interestExpense);
    if (revenue === null || !(revenue > 0) || operating === null || pretax === null || interest === null) continue;
    const bridge = pretax + interest - (value(income?.interestIncome) ?? 0);
    if (Math.abs(operating - bridge) > OPERATING_GAP_LIMIT * revenue) {
      failures.push({
        gate: "operatingIncome",
        reason: `Operating income for ${label} (${bn(operating)}) is ${bn(Math.abs(operating - bridge))} away from pre-tax income plus net interest (${bn(bridge)}), more than 8% of revenue.`,
      });
      break;
    }
  }

  // Capital spending and D&A in the latest year and the last twelve months: a missing line is taken as zero.
  const missing: string[] = [];
  for (const { label, income, cashFlow } of periods) {
    if (!income && !cashFlow) continue;
    const lines: string[] = [];
    if (value(cashFlow?.capitalExpenditure) === null) lines.push("capital spending");
    if (value(cashFlow?.depreciationAndAmortization) === null && value(income?.depreciationAndAmortization) === null) lines.push("D&A");
    if (lines.length) missing.push(`${lines.join(" and ")} for ${label}`);
  }
  if (missing.length) {
    failures.push({ gate: "capexAndDa", reason: `The filings as read give no ${missing.join(", nor ")}, so the models take it as zero.` });
  }

  if (figures.evToEbitda !== null && (figures.evToEbitda < EV_EBITDA_RANGE.low || figures.evToEbitda > EV_EBITDA_RANGE.high)) {
    failures.push({
      gate: "evToEbitda",
      reason: `The market values the company at ${figures.evToEbitda.toFixed(1)}x EBITDA, outside the ${EV_EBITDA_RANGE.low}x to ${EV_EBITDA_RANGE.high}x a correct EBITDA, debt and share count give.`,
    });
  }

  if (figures.dcfToPrice !== null && (figures.dcfToPrice < DCF_TO_PRICE_RANGE.low || figures.dcfToPrice > DCF_TO_PRICE_RANGE.high)) {
    failures.push({
      gate: "dcfToPrice",
      reason:
        figures.dcfToPrice <= 0
          ? "The default DCF gives no positive value for the shares."
          : `The default DCF comes out at ${figures.dcfToPrice.toFixed(2)}x the share price, outside the ${DCF_TO_PRICE_RANGE.low}x to ${DCF_TO_PRICE_RANGE.high}x a default should land in.`,
    });
  }
  return failures;
}

/** The one line a covered-with-review company's page shows: the first reason, and how many more checks it failed. */
export function reviewReason(failures: OutputGateFailure[]): string | null {
  if (failures.length === 0) return null;
  const more = failures.length - 1;
  return `${failures[0]!.reason}${more > 0 ? ` ${more === 1 ? "One more check" : `${more} more checks`} failed too.` : ""}`;
}
