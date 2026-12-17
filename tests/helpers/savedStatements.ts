// Saved statements for the filing-expiry tests (plan P3): each periodic report carries one income line read from it,
// for the quarter or year it states, so statementBasis dates it the way it dates a saved company (coveringReport).
import type { SavedStatements } from "@/data/universe/filingHolds";

export type Report = { form: string; accession: string; filed: string; cik?: string; period?: string };

const DAY = 86_400_000;
const start = (end: string, form: string) =>
  new Date(Date.parse(end + "T00:00:00Z") - (form.startsWith("10-K") ? 364 : 90) * DAY).toISOString().slice(0, 10);

/**
 * A company whose last twelve months end `ltm` and whose filings are `reports`. A report with a `period` states revenue
 * for it (a quarter for a 10-Q, a year for a 10-K); one without states no figure over a period, as an 8-K, or a 10-K/A
 * that amends only Part III, states none.
 */
export function savedStatements(cik: string, ltm: string, reports: readonly Report[]): SavedStatements {
  const filings = reports.map(({ form, accession, filed, cik }) => ({ form, accession, filed, ...(cik ? { cik } : {}) }));
  const incomeStatements = reports.flatMap((report, filing) => report.period ? [{ date: report.period,
    revenue: { value: 1, source: { kind: "reported", taxonomy: "us-gaap", tag: "Revenues", filing,
      start: start(report.period, report.form), end: report.period } } }] : []);
  return { identity: { cik }, filings, quarterly: { incomeStatements, cashFlowStatements: [] },
    ltm: { incomeStatement: { date: ltm } } };
}
