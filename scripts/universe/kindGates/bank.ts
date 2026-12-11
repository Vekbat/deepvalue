// =============================================================================
// THE BANKS' DATA GATES (plan section 4, "Gates, by kind": bank)
// Net interest income is interest income less interest expense; pre-tax income
// is net interest income plus non-interest income less non-interest expense and
// the provision; the CET1 ratio is CET1 over risk-weighted assets; tangible
// common equity is equity less preferred, goodwill and intangibles, and positive;
// diluted EPS times diluted shares is net income to common. A bank has no revenue,
// operating income or debt in the operating sense, so the base keyLines gate is
// replaced by the bank's own key lines. Owned by the bank data builder.
// =============================================================================

import type { CompanyFinancials, SourcedIncomeStatement, SourcedValue } from "../../../src/data/model";
import { sectorOf, type SectorStatement } from "../../../src/data/sector";
import type { BankLines } from "../../../src/data/sector/bank";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to a bank as they stand; keyLines is replaced by bankLines. */
export const BANK_BASE_GATES: readonly string[] = ["history", "traceable", "balance", "shares"];

type Bank = SectorStatement<"bank">;

const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });
const value = (sourced: SourcedValue | null | undefined): number | null => (sourced && Number.isFinite(sourced.value) ? sourced.value : null);
const millions = (n: number): string => `${Math.round(n / 1e6).toLocaleString("en-US")}m`;
const label = (statement: Bank): string => (statement.period === "LTM" ? "LTM" : statement.period === "FY" ? `FY${statement.fiscalYear}` : statement.date);

/** The lines every member's latest year and twelve months must have (the filing-check figures). */
export const BANK_KEY_LINES: readonly (keyof BankLines)[] = ["netInterestIncome", "nonInterestIncome", "nonInterestExpense", "netIncomeToCommon", "commonEquity", "tangibleCommonEquity"];
/** And those of a company that takes deposits; Robinhood, Interactive Brokers and Rocket take none, and lend little or only to sell. */
export const LENDER_LINES: readonly (keyof BankLines)[] = ["provisionForCreditLosses", "loans", "deposits"];

/** A company that takes deposits: a bank holding company, or a card lender or broker with a bank. */
export const takesDeposits = (statements: Bank[]): boolean => statements.some((statement) => (value(statement.deposits) ?? 0) > 0);

/** The latest fiscal year and the twelve months, each with the base income statement of the same period. */
function latest(company: CompanyFinancials, annual: Bank[], ltm: Bank | null): { bank: Bank; income: SourcedIncomeStatement | null }[] {
  const year = annual.at(-1);
  const out: { bank: Bank; income: SourcedIncomeStatement | null }[] = [];
  if (year) out.push({ bank: year, income: company.annual.incomeStatements.find((s) => s.date === year.date) ?? null });
  if (ltm) out.push({ bank: ltm, income: company.ltm.incomeStatement });
  return out;
}

export function bankGates(company: CompanyFinancials): Record<string, GateResult> {
  const block = sectorOf(company.sector, "bank");
  if (!block) return {};
  const all = [...block.annual, ...block.quarterly, ...(block.ltm ? [block.ltm] : [])];
  const periods = latest(company, block.annual, block.ltm);
  const lender = takesDeposits(all);
  const gates: Record<string, GateResult> = {};

  // Traceable: every bank line names a filing that exists, or its formula.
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
  gates.bankTraceable = untraced.length === 0 ? pass : fail(untraced.slice(0, 3).join("; "));

  // Key bank lines in the latest year and the twelve months.
  const missing: string[] = block.annual.length === 0 ? ["no fiscal years"] : [];
  for (const { bank, income } of periods) {
    for (const line of [...BANK_KEY_LINES, ...(lender ? LENDER_LINES : [])]) if (value(bank[line]) === null) missing.push(`${label(bank)} ${line}`);
    if (!(value(income?.weightedAverageSharesOutDiluted)! > 0)) missing.push(`${label(bank)} diluted shares`);
    if (value(income?.epsDiluted) === null) missing.push(`${label(bank)} diluted EPS`);
  }
  // A share count at the latest balance (the twelve months', else the latest year's): every per-share value rests on it,
  // and a multi-class filer tags it by class only (Rocket, Interactive Brokers, Robinhood).
  const latestBalance = block.ltm ?? block.annual.at(-1) ?? null;
  if (latestBalance && !(value(latestBalance.sharesOutstanding)! > 0)) missing.push(`${label(latestBalance)} shares outstanding`);
  gates.bankLines = missing.length === 0 ? pass : fail(`missing: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` and ${missing.length - 6} more` : ""}`);

  // Net interest income = interest income − interest expense, in every year and the twelve months that give all three.
  const nii: string[] = [];
  for (const bank of [...block.annual, ...(block.ltm ? [block.ltm] : [])]) {
    const [n, i, e] = [value(bank.netInterestIncome), value(bank.interestIncome), value(bank.interestExpense)];
    if (n === null || i === null || e === null) continue;
    if (Math.abs(n - (i - e)) > Math.max(Math.abs(n) * 0.005, 1e6)) nii.push(`${label(bank)}: ${millions(n)} against ${millions(i)} − ${millions(e)}`);
  }
  gates.nii = nii.length === 0 ? pass : fail(nii.slice(0, 2).join("; "));

  // Pre-tax income = NII + non-interest income − non-interest expense − provision, within 2% of pre-tax income or 1% of
  // revenue: rounding, and the small lines some filers keep apart (a broker's other expenses).
  const pretax: string[] = [];
  for (const { bank, income } of periods) {
    const reported = value(income?.incomeBeforeTax);
    const [n, nonI, nonE] = [value(bank.netInterestIncome), value(bank.nonInterestIncome), value(bank.nonInterestExpense)];
    if (reported === null || n === null || nonI === null || nonE === null) {
      pretax.push(`${label(bank)}: ${reported === null ? "pre-tax income" : "a revenue or expense line"} missing`);
      continue;
    }
    const provision = value(bank.provisionForCreditLosses) ?? 0;
    const worked = n + nonI - nonE - provision;
    if (Math.abs(worked - reported) > Math.max(Math.abs(reported) * 0.02, (Math.abs(n) + Math.abs(nonI)) * 0.01))
      pretax.push(`${label(bank)}: ${millions(n)} + ${millions(nonI)} − ${millions(nonE)} − ${millions(provision)} = ${millions(worked)}, reported ${millions(reported)}`);
  }
  gates.pretax = pretax.length === 0 ? pass : fail(pretax.slice(0, 2).join("; "));

  // CET1 ratio ≈ CET1 ÷ risk-weighted assets at the latest balance (ratios are filed to a tenth of a point). A company
  // that takes no deposits and reports no CET1 is not a bank holding company and has no CET1 requirement.
  const capital = block.ltm ?? block.annual.at(-1) ?? null;
  if (lender || all.some((s) => value(s.cet1Ratio) !== null)) {
    const [cet1, rwa, ratio] = capital ? [value(capital.cet1Capital), value(capital.riskWeightedAssets), value(capital.cet1Ratio)] : [null, null, null];
    if (!capital || ratio === null)
      gates.cet1 = fail(`no CET1 ratio at ${capital ? label(capital) : "the latest balance"}${cet1 !== null ? ` (CET1 ${millions(cet1)} found; no ratio or risk-weighted assets)` : ""}`);
    else if (cet1 !== null && rwa !== null && rwa > 0 && Math.abs(cet1 / rwa - ratio) > 0.0015)
      gates.cet1 = fail(`${label(capital)}: CET1 ${millions(cet1)} ÷ RWA ${millions(rwa)} = ${((cet1 / rwa) * 100).toFixed(2)}%, ratio ${(ratio * 100).toFixed(2)}%`);
    else if (ratio < 0.04 || ratio > 0.6) gates.cet1 = fail(`${label(capital)}: CET1 ratio ${(ratio * 100).toFixed(2)}% is not one a bank reports`);
    else gates.cet1 = pass;
  }

  // Tangible common equity = equity − preferred − goodwill − intangibles, and positive, in the latest year and the twelve months.
  const tce: string[] = [];
  for (const { bank } of periods) {
    const [t, common] = [value(bank.tangibleCommonEquity), value(bank.commonEquity)];
    const [goodwill, intangibles] = [value(bank.goodwill) ?? 0, value(bank.intangibleAssets) ?? 0];
    if (t === null || common === null) tce.push(`${label(bank)}: no tangible common equity`);
    else if (!(t > 0)) tce.push(`${label(bank)}: tangible common equity ${millions(t)} is not positive`);
    else if (Math.abs(t - (common - goodwill - intangibles)) > Math.max(Math.abs(t) * 0.001, 1e6))
      tce.push(`${label(bank)}: ${millions(t)} against ${millions(common)} − ${millions(goodwill)} − ${millions(intangibles)}`);
  }
  gates.tce = tce.length === 0 ? pass : fail(tce.join("; "));

  // Diluted EPS × diluted shares ≈ net income to common (EPS is rounded to the cent: 1.5%, or a cent a share), in every
  // year and quarter whose EPS is reported. The twelve months' EPS is the base statements' net income ÷ shares, before
  // preferred dividends, so it is not tested here.
  const eps: string[] = [];
  const reportedPeriods = [
    ...block.annual.map((bank) => ({ bank, income: company.annual.incomeStatements.find((s) => s.date === bank.date) ?? null })),
    ...block.quarterly.map((bank) => ({ bank, income: company.quarterly.incomeStatements.find((s) => s.date === bank.date) ?? null })),
  ];
  for (const { bank, income } of reportedPeriods) {
    if (income?.epsDiluted?.source.kind !== "reported") continue;
    const [e, shares, common] = [value(income.epsDiluted), value(income.weightedAverageSharesOutDiluted), value(bank.netIncomeToCommon)];
    if (e === null || shares === null || common === null) continue;
    const agrees = (perShare: number | null, count: number | null): boolean =>
      perShare !== null && count !== null && Math.abs(perShare * count - common) <= Math.max(Math.abs(common) * 0.015, count * 0.01);
    // An Up-C (Rocket) reports diluted EPS on its holding units exchanged for shares, with their net income added back:
    // its basic EPS on its own class A shares is then the one that agrees with net income to common.
    if (!agrees(e, shares) && !agrees(value(income.eps), value(income.weightedAverageSharesOut)))
      eps.push(`${label(bank)}: ${e.toFixed(2)} × ${(shares / 1e6).toFixed(1)}m = ${millions(e * shares)}, net income to common ${millions(common)}`);
  }
  gates.eps = eps.length === 0 ? pass : fail(eps.join("; "));
  return gates;
}
