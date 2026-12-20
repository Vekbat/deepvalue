import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { IssuerDataError } from "../../src/data/providers/types";
import { coveringCitation, coveringReport, type SavedStatements, type StatementBasis } from "../../src/data/universe/filingHolds";
import type { PeriodicTarget } from "./submissionWindow";

export type Coverage = Pick<StatementBasis, "covers">;
const day = z.iso.date();
// The SEC window has millisecond precision. Do not let Date.parse truncate a different, later instant.
const instant = z.iso.datetime({ offset: true }).max(40).refine(t => !/\.\d{3}\d*[1-9]/.test(t));

/** Only income and cash-flow statements date coverage. Balance sheets can include later cover-page share counts. */
export function checkSourceDates(ticker: string, company: SavedStatements, session: string): void {
  const seen = new Set<string>();
  for (const { accession } of company.filings) {
    if (seen.has(accession)) throw new IssuerDataError(ticker + " duplicate filing " + accession);
    seen.add(accession);
  }
  const statements = [company.annual, company.quarterly].flatMap(set => [...set?.incomeStatements ?? [], ...set?.cashFlowStatements ?? []]);
  for (const statement of [...statements, company.ltm.incomeStatement, company.ltm.cashFlowStatement]) {
    const date = (statement as { date?: string } | null)?.date;
    for (const figure of Object.values(statement ?? {})) {
      const source = (figure as { source?: { kind?: unknown; filing?: unknown; end?: unknown } } | null)?.source;
      if (source?.kind !== "reported") continue;
      const filing = typeof source.filing === "number" && company.filings[source.filing];
      if (!filing) throw new IssuerDataError(ticker + " cites filing " + source.filing + ", which its statements do not list");
      const label = ticker + " " + filing.form + " " + filing.accession;
      if (typeof source.end !== "string" || !date || !day.safeParse(source.end).success || !day.safeParse(date).success ||
          !day.safeParse(filing.filed).success) throw new IssuerDataError(label + " has an invalid source, statement or filing date");
      const end = source.end;
      const limit = end > filing.filed ? "the filing was filed (" + filing.filed + ")" :
        end > session ? "this release's session (" + session + ")" : end > date ? "the statement date (" + date + ")" : null;
      if (limit) throw new IssuerDataError(label + " has a figure ending " + end + ", after " + limit);
    }
  }
}

/** A claimed read must actually be the issuer's covering report, even if main already covers the same period. */
export function backedCoverage(ticker: string, candidate: SavedStatements | null, published: SavedStatements | null,
  read: readonly PeriodicTarget[], session: string): Coverage | null {
  if (!candidate) {
    if (read.length || published) throw Error(ticker + " missing candidate statements");
    return null;
  }
  checkSourceDates(ticker, candidate, session);
  const citation = coveringCitation(candidate);
  const covers = citation?.covers ?? null;
  if (!read.length) {
    // A split can restate per-share amounts without a filing. It cannot change the filing basis.
    if (!published || candidate.identity.cik !== published.identity.cik || !isDeepStrictEqual(candidate.filings, published.filings) ||
        !isDeepStrictEqual(covers, coveringReport(published)) || candidate.source?.latestFiledPeriod !== published.source?.latestFiledPeriod ||
        candidate.ltm.incomeStatement?.date !== published.ltm.incomeStatement?.date)
      throw Error(ticker + " changed its filing basis without a report read this week");
    return { covers };
  }
  const [report] = read;
  const label = ticker + " " + report.accession;
  if (read.length !== 1 || !citation || citation.covers.accession !== report.accession)
    throw new IssuerDataError(label + " is not the covering report");
  if (citation.covers.period !== report.period || candidate.source?.latestFiledPeriod !== report.period ||
      candidate.ltm.incomeStatement?.date !== report.period)
    throw new IssuerDataError(label + " does not match the reported period " + report.period);
  const cited = candidate.filings[citation.index];
  if (candidate.identity.cik !== report.cik || (published && published.identity.cik !== report.cik) ||
      (cited.cik ?? candidate.identity.cik) !== report.cik || cited.form !== report.form || cited.filed !== report.filed ||
      !cited.accepted || !instant.safeParse(cited.accepted).success || Date.parse(cited.accepted) !== Date.parse(report.accepted))
    throw new IssuerDataError(label + " citation differs from SEC activity");
  return { covers };
}

/** Cache once per issuer. Only an unchanged defect already on main can be contained here. A changed candidate or
 * a claimed read with bad evidence is an integrity failure. No filing retires against the defective baseline. */
export function backedStatements(input: { candidate: (ticker: string) => SavedStatements | null;
  published: (ticker: string) => SavedStatements | null; read: (ticker: string) => readonly PeriodicTarget[]; session: string;
  invalidSaved?: (ticker: string, reason: string) => void }) {
  const known = new Map<string, Coverage | null>();
  return (ticker: string): Coverage | null => {
    if (!known.has(ticker)) {
      const candidate = input.candidate(ticker), published = input.published(ticker), read = input.read(ticker);
      try {
        known.set(ticker, backedCoverage(ticker, candidate, published, read, input.session));
      } catch (error) {
        if (!(error instanceof IssuerDataError) || !input.invalidSaved || read.length || !isDeepStrictEqual(candidate, published)) throw error;
        input.invalidSaved(ticker, error.message);
        known.set(ticker, null);
      }
    }
    return known.get(ticker)!;
  };
}
