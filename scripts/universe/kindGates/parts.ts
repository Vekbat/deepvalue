// =============================================================================
// THE PARTS DATA GATES (plan section 4, "Gates, by kind": parts)
// The segments' earnings add up to the total the segment note gives (and the
// figure it reconciles that total to is the base statements' pre-tax income);
// every part has its metric for the latest year and the twelve months; shares,
// and the exchangeable units where the company has them, are present; every
// parts line traces to a filing or a formula; and where the filing states its
// own segment figure for the investments valued (KKR), they bridge to it with
// every line named. Owned by the parts data builder.
// =============================================================================

import type { CompanyFinancials, SourcedIncomeStatement, SourcedValue } from "../../../src/data/model";
import { sectorOf, type SectorStatement, type SegmentLine } from "../../../src/data/sector";
import { investmentsBridge } from "../../../src/workspace/kinds/partsBridge";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to a parts company as they stand. */
export const PARTS_BASE_GATES: readonly string[] = ["history", "traceable", "balance"];

type Parts = SectorStatement<"parts">;

/** The segments' sum and the note's total agree within 0.5% of the total, or a million (rounding to the million). */
export const RECONCILE_TOLERANCE = 0.005;
const ROUNDING = 1e6;

const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });
const value = (sourced: SourcedValue | null | undefined): number | null => (sourced && Number.isFinite(sourced.value) ? sourced.value : null);
const millions = (n: number): string => `${Math.round(n / 1e6).toLocaleString("en-US")}m`;
const label = (statement: Parts): string => (statement.period === "LTM" ? "LTM" : statement.period === "FY" ? `FY${statement.fiscalYear}` : statement.date);
const close = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(b) * RECONCILE_TOLERANCE, ROUNDING);

/** The metric a part is valued on, beyond its segment earnings, by role: an owned insurer on its book. */
function partMetrics(statement: Parts, segment: SegmentLine): [string, SourcedValue | null | undefined][] {
  const metrics: [string, SourcedValue | null | undefined][] = [[`${segment.id} earnings`, segment.earnings]];
  if (segment.role === "ownedInsurer") metrics.push([`${segment.id} insurer book (ownedInsurerBook)`, statement.ownedInsurerBook]);
  if (segment.role === "insurance") metrics.push(["insuranceOtherInvestments", statement.insuranceOtherInvestments], ["insuranceFloat", statement.insuranceFloat]);
  if (segment.role === "rail" || segment.role === "utility") metrics.push([`${segment.id} debt`, segment.debt]);
  return metrics;
}

/** The parts every company of its family has beside its segments: a manager's carry and investments, a conglomerate's holdings. */
function companyMetrics(statement: Parts): [string, SourcedValue | null | undefined][] {
  const conglomerate = statement.segments.some((segment) => segment.role === "insurance" || segment.role === "rail");
  return conglomerate
    ? [["listedHoldings", statement.listedHoldings], ["listedHoldingsCost", statement.listedHoldingsCost], ["cashAndTreasuries", statement.cashAndTreasuries]]
    : [["accruedPerformanceFees", statement.accruedPerformanceFees], ["balanceSheetInvestments", statement.balanceSheetInvestments]];
}

export function partsGates(company: CompanyFinancials): Record<string, GateResult> {
  const block = sectorOf(company.sector, "parts");
  if (!block) return {};
  const all = [...block.annual, ...block.quarterly, ...(block.ltm ? [block.ltm] : [])];
  const year = block.annual.at(-1) ?? null;
  const periods: { statement: Parts; income: SourcedIncomeStatement | null }[] = [];
  if (year) periods.push({ statement: year, income: company.annual.incomeStatements.find((s) => s.date === year.date) ?? null });
  if (block.ltm) periods.push({ statement: block.ltm, income: company.ltm.incomeStatement });
  const gates: Record<string, GateResult> = {};

  // Traceable: every parts line and segment figure names a filing that exists, or its formula.
  const untraced: string[] = [];
  const trace = (statement: Parts, line: string, entry: unknown): void => {
    if (entry === null || typeof entry !== "object") return;
    const sourced = entry as SourcedValue;
    if (!Number.isFinite(sourced.value)) untraced.push(`${label(statement)} ${line} not a number`);
    else if (sourced.source.kind === "reported" && !company.filings[sourced.source.filing]) untraced.push(`${label(statement)} ${line} names a missing filing`);
    else if (sourced.source.kind === "derived" && !(sourced.source.formula?.length > 5)) untraced.push(`${label(statement)} ${line} has no formula`);
  };
  for (const statement of all) {
    for (const [line, entry] of Object.entries(statement)) if (line !== "segments") trace(statement, line, entry);
    for (const segment of statement.segments) for (const [figure, entry] of Object.entries(segment)) trace(statement, `${segment.id} ${figure}`, entry);
  }
  gates.partsTraceable = untraced.length === 0 ? pass : fail(untraced.slice(0, 3).join("; "));

  // Reconciliation: the segments' earnings add up to the segment note's total, and the figure the note reconciles that
  // total to is the base statements' pre-tax income, in the latest year and the twelve months.
  const gaps: string[] = periods.length === 0 ? ["no fiscal years"] : [];
  for (const { statement, income } of periods) {
    const parts = statement.segments.map((segment) => value(segment.earnings));
    const total = value(statement.segmentEarningsTotal);
    if (statement.segments.length === 0) gaps.push(`${label(statement)}: no segments`);
    else if (total === null) gaps.push(`${label(statement)}: no segment total`);
    else if (parts.some((part) => part === null)) gaps.push(`${label(statement)}: a segment has no earnings`);
    else {
      const sum = parts.reduce<number>((a, b) => a + b!, 0);
      if (!close(sum, total)) gaps.push(`${label(statement)}: segments ${millions(sum)} against the total ${millions(total)}`);
    }
    const reconciled = value(statement.reconciledTo);
    const pretax = value(income?.incomeBeforeTax);
    if (reconciled === null) gaps.push(`${label(statement)}: no pre-tax income to reconcile to`);
    else if (pretax !== null && !close(reconciled, pretax)) gaps.push(`${label(statement)}: reconciled to ${millions(reconciled)}, pre-tax income ${millions(pretax)}`);
  }
  gates.partsReconcile = gaps.length === 0 ? pass : fail(gaps.slice(0, 3).join("; "));

  // Every part has its metric in the latest year and the twelve months.
  const missing: string[] = [];
  for (const { statement } of periods) {
    for (const [name, metric] of [...statement.segments.flatMap((segment) => partMetrics(statement, segment)), ...companyMetrics(statement)]) {
      if (value(metric) === null) missing.push(`${label(statement)} ${name}`);
    }
  }
  gates.partsMetrics = missing.length === 0 ? pass : fail(`missing: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` and ${missing.length - 6} more` : ""}`);

  // Shares at the latest balance, and the exchangeable units where any period shows the company has them.
  const latest = block.ltm ?? year;
  const hasUnits = all.some((statement) => (value(statement.exchangeableUnits) ?? 0) > 0);
  const shares: string[] = [];
  if (!latest) shares.push("no periods");
  else {
    if (!(value(latest.sharesOutstanding)! > 0)) shares.push(`${label(latest)} shares outstanding`);
    if (hasUnits && !(value(latest.exchangeableUnits)! > 0)) shares.push(`${label(latest)} exchangeable units`);
  }
  gates.partsShares = shares.length === 0 ? pass : fail(`missing: ${shares.join(", ")}`);

  // The investments valued bridge to the segment figure the filing states for them, at the latest balance, every line
  // named: a part of the reconciliation the filing does not split could be counted here and not be the company's own.
  const bridge = latest ? investmentsBridge(company.identity.ticker, latest) : null;
  gates.partsInvestmentsBridge = !bridge || bridge.ties ? pass : fail(`${label(latest!)}: ${bridge.summary}`);
  return gates;
}
