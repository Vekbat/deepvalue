// =============================================================================
// THE INSURERS' DATA GATES (plan section 4, "Gates, by kind": insurer)
// The combined ratio is claims plus underwriting expenses over premiums earned,
// and agrees with the filer's own where one is tagged; reserves and investments
// are there, and investments leave out the separate accounts held for
// policyholders; book value excluding AOCI is common equity less AOCI; diluted
// EPS times diluted shares is net income to common. An insurer has no revenue,
// operating income or debt in the operating sense, so the base keyLines gate is
// replaced by the insurer's own key lines. Owned by the insurer data builder.
// =============================================================================

import type { CompanyFinancials, SourcedIncomeStatement, SourcedValue } from "../../../src/data/model";
import { sectorOf, type SectorStatement } from "../../../src/data/sector";
import type { InsurerLines } from "../../../src/data/sector/insurer";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to an insurer as they stand; keyLines is replaced by insurerLines. */
export const INSURER_BASE_GATES: readonly string[] = ["history", "traceable", "balance", "shares"];

type Insurer = SectorStatement<"insurer">;

const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });
const value = (sourced: SourcedValue | null | undefined): number | null => (sourced && Number.isFinite(sourced.value) ? sourced.value : null);
const millions = (n: number): string => `${Math.round(n / 1e6).toLocaleString("en-US")}m`;
const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
const label = (statement: Insurer): string => (statement.period === "LTM" ? "LTM" : statement.period === "FY" ? `FY${statement.fiscalYear}` : statement.date);

/** The lines every member's latest year and twelve months must have (the filing-check figures). */
export const INSURER_KEY_LINES: readonly (keyof InsurerLines)[] = [
  "premiumsEarned",
  "claimsIncurred",
  "netInvestmentIncome",
  "netIncomeToCommon",
  "investments",
  "reserves",
  "aoci",
  "commonEquity",
  "bookValueExcludingAoci",
];

/** A tagged combined ratio and the one worked out from the same period's lines may differ by this much (Progressive 2024: 1.5 points). */
export const COMBINED_RATIO_TOLERANCE = 0.02;
/** A combined ratio outside this range is not one an underwriter reports. */
export const COMBINED_RATIO_RANGE: readonly [number, number] = [0.6, 1.4];

/** An underwriter: a company whose statements carry a combined ratio in some period. */
export const underwrites = (statements: Insurer[]): boolean => statements.some((statement) => value(statement.combinedRatio) !== null);

/** (Claims + underwriting expenses) ÷ premiums earned, or null where a line is missing. */
export function workedCombinedRatio(statement: Insurer): number | null {
  const [claims, expenses, premiums] = [value(statement.claimsIncurred), value(statement.underwritingExpenses), value(statement.premiumsEarned)];
  return claims === null || expenses === null || premiums === null || !(premiums > 0) ? null : (claims + expenses) / premiums;
}

interface Latest {
  insurer: Insurer;
  income: SourcedIncomeStatement | null;
  totalAssets: number | null;
}

/** The latest fiscal year and the twelve months, each with the base income statement and total assets of the same period. */
function latest(company: CompanyFinancials, annual: Insurer[], ltm: Insurer | null): Latest[] {
  const out: Latest[] = [];
  const year = annual.at(-1);
  if (year) {
    out.push({
      insurer: year,
      income: company.annual.incomeStatements.find((s) => s.date === year.date) ?? null,
      totalAssets: value(company.annual.balanceSheets.find((s) => s.date === year.date)?.totalAssets),
    });
  }
  if (ltm) out.push({ insurer: ltm, income: company.ltm.incomeStatement, totalAssets: value(company.ltm.balanceSheet?.totalAssets) });
  return out;
}

export function insurerGates(company: CompanyFinancials): Record<string, GateResult> {
  const block = sectorOf(company.sector, "insurer");
  if (!block) return {};
  const all = [...block.annual, ...block.quarterly, ...(block.ltm ? [block.ltm] : [])];
  const periods = latest(company, block.annual, block.ltm);
  const underwriter = underwrites(all);
  const gates: Record<string, GateResult> = {};

  // Traceable: every insurer line names a filing that exists, or its formula.
  const untraced: string[] = [];
  for (const statement of all) {
    for (const [line, entry] of Object.entries(statement)) {
      if (entry === null || typeof entry !== "object") continue;
      const sourced = entry as SourcedValue;
      if (!Number.isFinite(sourced.value)) untraced.push(`${label(statement)} ${line} not a number`);
      else if (sourced.source.kind === "reported" && !company.filings[sourced.source.filing]) untraced.push(`${label(statement)} ${line} names a missing filing`);
      else if (sourced.source.kind === "derived" && !(sourced.source.formula?.length > 5)) untraced.push(`${label(statement)} ${line} has no formula`);
    }
  }
  gates.insurerTraceable = untraced.length === 0 ? pass : fail(untraced.slice(0, 3).join("; "));

  // Key insurer lines in the latest year and the twelve months; an underwriter's underwriting expenses and combined ratio.
  const missing: string[] = block.annual.length === 0 ? ["no fiscal years"] : [];
  for (const { insurer, income } of periods) {
    for (const line of [...INSURER_KEY_LINES, ...(underwriter ? (["underwritingExpenses", "combinedRatio"] as const) : [])]) {
      if (value(insurer[line]) === null) missing.push(`${label(insurer)} ${line}`);
    }
    if (!(value(income?.weightedAverageSharesOutDiluted)! > 0)) missing.push(`${label(insurer)} diluted shares`);
    if (value(income?.epsDiluted) === null) missing.push(`${label(insurer)} diluted EPS`);
  }
  gates.insurerLines = missing.length === 0 ? pass : fail(`missing: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` and ${missing.length - 6} more` : ""}`);

  // Combined ratio: in range wherever given; a tagged one within two points of the same period's worked-out ratio; a
  // worked-out one equal to its lines. A life insurer, Ameriprise, Loews and Assurant have none (the mapping says why).
  if (underwriter) {
    const ratio: string[] = [];
    for (const statement of all) {
      const given = value(statement.combinedRatio);
      if (given === null) continue;
      const worked = workedCombinedRatio(statement);
      const kind = statement.combinedRatio!.source.kind;
      if (given < COMBINED_RATIO_RANGE[0] || given > COMBINED_RATIO_RANGE[1]) ratio.push(`${label(statement)}: ${pct(given)} is not one an underwriter reports`);
      else if (kind === "reported" && worked !== null && Math.abs(given - worked) > COMBINED_RATIO_TOLERANCE)
        ratio.push(`${label(statement)}: tagged ${pct(given)}, (claims + underwriting expenses) ÷ premiums ${pct(worked)}`);
      else if (kind === "derived" && (worked === null || Math.abs(given - worked) > 1e-9)) ratio.push(`${label(statement)}: worked-out ${pct(given)} does not follow from its lines`);
    }
    gates.combinedRatio = ratio.length === 0 ? pass : fail(ratio.slice(0, 3).join("; "));
  }

  // Investments leave out separate accounts: investments plus separate account assets fit inside total assets.
  const separate: string[] = [];
  for (const { insurer, totalAssets } of periods) {
    const [investments, accounts] = [value(insurer.investments), value(insurer.separateAccountAssets) ?? 0];
    if (investments === null || totalAssets === null) continue;
    if (!(investments > 0)) separate.push(`${label(insurer)}: investments ${millions(investments)} not positive`);
    else if (investments + accounts > totalAssets * 1.001)
      separate.push(`${label(insurer)}: investments ${millions(investments)} + separate accounts ${millions(accounts)} exceed total assets ${millions(totalAssets)}`);
  }
  gates.investments = separate.length === 0 ? pass : fail(separate.join("; "));

  // Book value excluding AOCI = common equity − AOCI, in every year and the twelve months.
  const book: string[] = [];
  for (const insurer of [...block.annual, ...(block.ltm ? [block.ltm] : [])]) {
    const [b, common, aoci] = [value(insurer.bookValueExcludingAoci), value(insurer.commonEquity), value(insurer.aoci)];
    if (b === null || common === null || aoci === null) continue;
    if (Math.abs(b - (common - aoci)) > Math.max(Math.abs(b) * 0.001, 1e6)) book.push(`${label(insurer)}: ${millions(b)} against ${millions(common)} − ${millions(aoci)}`);
  }
  gates.bookValue = book.length === 0 ? pass : fail(book.slice(0, 3).join("; "));

  // Diluted EPS × diluted shares ≈ net income to common (EPS is rounded to the cent: 1.5%, or a cent a share), in every
  // year and quarter whose EPS is reported.
  const eps: string[] = [];
  const reportedPeriods = [
    ...block.annual.map((insurer) => ({ insurer, income: company.annual.incomeStatements.find((s) => s.date === insurer.date) ?? null })),
    ...block.quarterly.map((insurer) => ({ insurer, income: company.quarterly.incomeStatements.find((s) => s.date === insurer.date) ?? null })),
  ];
  for (const { insurer, income } of reportedPeriods) {
    if (income?.epsDiluted?.source.kind !== "reported") continue;
    const [e, shares, common] = [value(income.epsDiluted), value(income.weightedAverageSharesOutDiluted), value(insurer.netIncomeToCommon)];
    if (e === null || shares === null || common === null) continue;
    if (Math.abs(e * shares - common) > Math.max(Math.abs(common) * 0.015, shares * 0.01))
      eps.push(`${label(insurer)}: ${e.toFixed(2)} × ${(shares / 1e6).toFixed(1)}m = ${millions(e * shares)}, net income to common ${millions(common)}`);
  }
  gates.eps = eps.length === 0 ? pass : fail(eps.slice(0, 3).join("; "));
  return gates;
}
