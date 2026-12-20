import { coveringReport, type SavedStatements, type StatementBasis } from "../../src/data/universe/filingHolds";
import type { PeriodicTarget } from "./submissionWindow";

/**
 * What a hold, a note or an unread report's containment expires on (plan P3): the issuer's own 10-Q or 10-K whose
 * figures run latest, and the period they end (filingHolds.ts coveringReport, filingReflected).
 */
export type Coverage = Pick<StatementBasis, "covers">;

/**
 * Every reported figure that can date an issuer's statements must have possible dates: it cites a filing the statements
 * list, it ends no later than that filing was filed, and no later than this release's session. Throws on the first one
 * that does not, naming the issuer, the filing and the dates (review of cc4e8ed3: a 10-Q filed Oct 28 whose revenue was
 * re-dated to end Dec 15 retired a Dec 15 hold).
 */
export function checkSourceDates(ticker: string, company: SavedStatements, session: string): void {
  const statements = [company.annual, company.quarterly].flatMap(set => [...set?.incomeStatements ?? [], ...set?.cashFlowStatements ?? []]);
  for (const statement of [...statements, company.ltm.incomeStatement, company.ltm.cashFlowStatement]) {
    for (const figure of Object.values(statement ?? {})) {
      const source = (figure as { source?: { kind?: unknown; filing?: unknown; end?: unknown } } | null)?.source;
      if (source?.kind !== "reported" || typeof source.filing !== "number" || typeof source.end !== "string") continue;
      const filing = company.filings[source.filing];
      if (!filing) throw Error(ticker + " cites filing " + source.filing + ", which its statements do not list");
      if (source.end > filing.filed) throw Error(ticker + " " + filing.form + " " + filing.accession + " has a figure ending " + source.end +
        ", after the filing was filed (" + filing.filed + ")");
      if (source.end > session) throw Error(ticker + " " + filing.form + " " + filing.accession + " has a figure ending " + source.end +
        ", after this release's session (" + session + ")");
    }
  }
}

/**
 * The coverage a hold, a note or an unread report's containment may expire on, backed independently of the candidate's
 * own statements (review of cc4e8ed3). The candidate's coverage (`candidate`, its covering report and period) stands
 * only when
 * - it ends no later than the coverage of the statements main publishes for the issuer (`published`), or
 * - it is a periodic report read into the issuer's statements this week (`read`: each report's metadata from the week's
 *   SEC activity), which the statements cite under the same accession, form, filing date and acceptance, and it ends no
 *   later than the period the SEC lists for that report.
 * Otherwise the issuer keeps main's coverage, so the candidate cannot retire anything on its own bytes. Every figure's
 * dates are checked first (checkSourceDates). The stage and the proposal verifier both use this (liveStage.ts,
 * verifyProposal.ts), so the register each derives is the same.
 */
export function backedCoverage(ticker: string, candidate: SavedStatements | null, published: SavedStatements | null,
  read: readonly PeriodicTarget[], session: string): Coverage | null {
  if (!candidate) return null;
  checkSourceDates(ticker, candidate, session);
  const covers = coveringReport(candidate);
  const before = published ? coveringReport(published) : null;
  if (!covers || (before && covers.period <= before.period)) return { covers };
  const report = read.find(r => r.accession === covers.accession && r.cik === candidate.identity.cik);
  const cited = candidate.filings.find(f => f.accession === covers.accession) as (SavedStatements["filings"][number] & { accepted?: string }) | undefined;
  if (report && cited && cited.form === report.form && cited.filed === report.filed && cited.accepted === report.accepted &&
    covers.period <= report.period) return { covers };
  return before ? { covers: before } : null;
}

/**
 * Each issuer's backed coverage this run (backedCoverage), computed once per issuer: `candidate` and `published` give an
 * issuer's statements in the candidate and on main (null where it saves none), `read` the reports read into its
 * statements this week.
 */
export function backedStatements(input: { candidate: (ticker: string) => SavedStatements | null;
  published: (ticker: string) => SavedStatements | null; read: (ticker: string) => readonly PeriodicTarget[]; session: string }) {
  const known = new Map<string, Coverage | null>();
  return (ticker: string): Coverage | null => {
    if (!known.has(ticker)) known.set(ticker, backedCoverage(ticker, input.candidate(ticker), input.published(ticker), input.read(ticker), input.session));
    return known.get(ticker)!;
  };
}
