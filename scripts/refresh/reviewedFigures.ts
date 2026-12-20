import { readFileSync } from "node:fs";
import type { CompanyFinancials } from "../../src/data/model";
import { strict as assert } from "node:assert";
import { REVIEWED_FIGURES, type ReviewedFigures } from "../../src/data/universe/filingHolds";
import lens from "../../src/data/reference/lens-figures.json";
import affiliates from "../../src/data/reference/affiliateReview.json";
import combinedRatio from "../../src/data/sector/text/insurer-combined-ratio.json";
import partsText from "../../src/data/sector/text/parts-text.json";
import reitAffo from "../../src/data/sector/text/reit-affo.json";
import reitFfo from "../../src/data/sector/text/reit-ffo.json";
import reitLines from "../../src/data/sector/text/reit-lines.json";
import { affiliateMatches, latestFiling, unresolvedStale, APD_ACCESSION, APD_AFFILIATE_PERIOD, FORD_CREDIT_PERIOD, REVIEWED_TEXT_FILES, REVIEWED_WINDOW } from "./disclosures";
import { textFiguresIn } from "../universe/refreshLib";

/**
 * Hand-reviewed figures tied to a filing period, and the periodic reports that would make them stale.
 *
 * Each set below is pinned by an evidence hash (disclosures.ts) and checked against the issuer's statements every week
 * (validateDisclosures, verifyLens, verifyAffiliates, lens-figures.ts frozenFordCredit, reconcileOperating.ts). Reading a
 * new 10-Q or 10-K past one of them would stop the whole release at that check. The owner's rule is that one company's
 * problem never holds the release: so the report is not read, the issuer keeps main's statements, and it is carried and
 * flagged until the figures are reviewed for the new statements, exactly as a report past a reviewed mapping rule
 * (overrideGuards.ts pastRule). The stage applies this to each report it maps (liveFilings.ts checkMapped) and the
 * proposal verifier, on its own, to each report a candidate reads (verifyProposal.ts verifyReports, reportsRead) and to
 * every carry (carried.ts filingCarries).
 *
 * The data are read from main's committed files: the stage decides before it writes anything and the verifier runs on
 * main's checkout.
 */

type Report = { form: string; period: string; accession?: string; filed?: string };

/** The reviewed text files, by the set each is named by on every surface. */
const TEXT_SETS = {
  "insurer-combined-ratio.json": ["combined-ratio", combinedRatio],
  "parts-text.json": ["parts-text", partsText],
  "reit-affo.json": ["reit-affo", reitAffo],
  "reit-ffo.json": ["reit-ffo", reitFfo],
  "reit-lines.json": ["reit-lines", reitLines],
} as const satisfies Record<string, readonly [keyof typeof REVIEWED_FIGURES, unknown]>;
// A new reviewed text file must be routed here before it can be read.
assert.deepEqual(Object.keys(TEXT_SETS).sort(), [...REVIEWED_TEXT_FILES], "Reviewed text files and their figure sets differ");

const textFigures = Object.entries(TEXT_SETS).flatMap(([file, [, data]]) => textFiguresIn(file, data));

/** A metadata-only preview for an unread report. The mapping and proposal checks use actual annual
 * statements instead, including any intervening short transition year in Company Facts. */
function preview(ticker: string, report: Report): CompanyFinancials {
  const c: CompanyFinancials = JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).financials;
  if (report.accession && !c.filings.some(f => f.accession === report.accession))
    c.filings.push({ form: report.form, accession: report.accession, filed: report.filed ?? report.period });
  if (c.ltm.balanceSheet) c.ltm.balanceSheet.date = report.period;
  const annual = c.annual.incomeStatements.at(-1);
  if (annual && (report.form.startsWith("10-K") || Date.parse(report.period) - Date.parse(annual.date) > 385 * 86400000))
    annual.date = report.period;
  return c;
}

/** Use the same filing window and stale-text validator as the publication checks. */
export function pastReview(ticker: string, report: Report, mapped?: CompanyFinancials): ReviewedFigures[] {
  const out: ReviewedFigures[] = [];
  const window = REVIEWED_WINDOW.find(row => row[0] === ticker);
  const differs = (date: string, accession?: string) => report.period !== date ||
    (accession && report.accession && report.accession !== accession) ||
    (mapped && (mapped.ltm.balanceSheet?.date !== date || (accession && latestFiling(mapped,"10-")?.accession !== accession)));
  if (window && (differs(window[3], window[4]) || (mapped && (mapped.annual.balanceSheets.at(-1)?.date !== window[2] ||
      mapped.identity.cik !== window[1]))))
    out.push({ figures: Object.hasOwn(lens.captives, ticker) ? "captive-finance" : "utility", through: window[3] });
  if (ticker === "F" && differs(FORD_CREDIT_PERIOD)) out.push({ figures: "ford-credit", through: FORD_CREDIT_PERIOD });
  const affiliate = ticker === "APD" ? {date: APD_AFFILIATE_PERIOD, accn: APD_ACCESSION} :
    (affiliates as Record<string, { date: string; accn: string }>)[ticker];
  if (affiliate && (differs(affiliate.date, affiliate.accn) || (mapped && !affiliateMatches(mapped, affiliate))))
    out.push({ figures: "affiliate", through: affiliate.date });
  const figures = textFigures.filter(f => f.ticker === ticker);
  const through = new Map<keyof typeof REVIEWED_FIGURES, string>();
  if (figures.length) for (const f of unresolvedStale(figures, new Map([[ticker, mapped ?? preview(ticker, report)]]))) {
    const [set] = TEXT_SETS[f.file as keyof typeof TEXT_SETS];
    if (f.period > (through.get(set) ?? "")) through.set(set, f.period);
  }
  for (const [figures, period] of through) out.push({ figures, through: period });
  return out.sort((a, b) => a.figures < b.figures ? -1 : a.figures > b.figures ? 1 : 0);
}

/** Why a report waits for reviewed figures to be reviewed again, or null: the stage's and the verifier's words. */
export function pastReviewText(ticker: string, report: Report, mapped?: CompanyFinancials): string | null {
  const sets = pastReview(ticker, report, mapped);
  return sets.length
    ? ticker + " " + report.form + " for " + report.period + " runs past reviewed figures (" +
      sets.map(s => REVIEWED_FIGURES[s.figures] + " through " + s.through).join(", ") + ")"
    : null;
}
