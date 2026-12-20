import { strict as assert } from "node:assert";
import { REVIEWED_FIGURES, type ReviewedFigures } from "../../src/data/universe/filingHolds";
import lens from "../../src/data/reference/lens-figures.json";
import affiliates from "../../src/data/reference/affiliateReview.json";
import combinedRatio from "../../src/data/sector/text/insurer-combined-ratio.json";
import partsText from "../../src/data/sector/text/parts-text.json";
import reitAffo from "../../src/data/sector/text/reit-affo.json";
import reitFfo from "../../src/data/sector/text/reit-ffo.json";
import reitLines from "../../src/data/sector/text/reit-lines.json";
import { APD_AFFILIATE_PERIOD, FORD_CREDIT_PERIOD, REVIEWED_TEXT_FILES, REVIEWED_WINDOW } from "./disclosures";
import { textFiguresIn, type TextFigure } from "../universe/refreshLib";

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

/** Days between two ISO dates. */
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
/** A fiscal year that ends a few days off the calendar (a 52- or 53-week year) is the same period (refreshLib.ts staleTextFigures). */
const SAME_PERIOD_DAYS = 20;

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

/** Each issuer's latest read of each text figure, by set (as staleTextFigures judges them). */
const textFigures = new Map<string, { set: keyof typeof REVIEWED_FIGURES; figure: TextFigure }[]>();
for (const [file, [set, data]] of Object.entries(TEXT_SETS)) {
  const latest = new Map<string, TextFigure>();
  for (const figure of textFiguresIn(file, data)) {
    const key = figure.ticker + "|" + figure.figure;
    const seen = latest.get(key);
    if (!seen || figure.period > seen.period) latest.set(key, figure);
  }
  for (const figure of latest.values())
    textFigures.set(figure.ticker, [...textFigures.get(figure.ticker) ?? [], { set, figure }]);
}

/**
 * Whether a report would make a reviewed text figure stale once read. A quarter's figure (a 10-Q, or a figure with no
 * form, judged as a quarter's so it is never missed) is stale on any report for a later period. An annual figure (a
 * 10-K's or an earnings release's) is stale on a 10-K for a later year, and on any report past the next fiscal year end:
 * its statements carry that year's annual figures (from Company Facts) whether or not its 10-K was read.
 */
function staleOn(figure: TextFigure, report: { form: string; period: string }) {
  const after = days(figure.period, report.period);
  const quarter = !figure.form || figure.form.startsWith("10-Q");
  return quarter || report.form.startsWith("10-K") ? after > SAME_PERIOD_DAYS : after > 365 + SAME_PERIOD_DAYS;
}

/**
 * The reviewed figure sets a periodic report runs past, each with the period it was reviewed through, sorted by set;
 * empty when the report can be read. `ticker` is the workspace ticker.
 *
 * - captive finance and utility figures (lens-figures.json): reviewed against one filing window (REVIEWED_WINDOW), so a
 *   report for any other period than the window's latest balance sheet;
 * - Ford Credit (GM's industrial comparison): a Ford report for any other period than FORD_CREDIT_PERIOD;
 * - equity-method affiliates (affiliateReview.json, and Air Products' claim): a report for any other period than the
 *   balance sheet reviewed;
 * - REIT FFO, AFFO and filing text, insurer combined ratios and sum-of-the-parts text: a report that makes any of the
 *   issuer's latest reviewed figures in the set stale (staleOn).
 */
export function pastReview(ticker: string, report: { form: string; period: string }): ReviewedFigures[] {
  const out: ReviewedFigures[] = [];
  const window = REVIEWED_WINDOW.find(row => row[0] === ticker);
  if (window && report.period !== window[3])
    out.push({ figures: Object.hasOwn(lens.captives, ticker) ? "captive-finance" : "utility", through: window[3] });
  if (ticker === "F" && report.period !== FORD_CREDIT_PERIOD) out.push({ figures: "ford-credit", through: FORD_CREDIT_PERIOD });
  const affiliate = ticker === "APD" ? APD_AFFILIATE_PERIOD : (affiliates as Record<string, { date: string }>)[ticker]?.date;
  if (affiliate && report.period !== affiliate) out.push({ figures: "affiliate", through: affiliate });
  const through = new Map<keyof typeof REVIEWED_FIGURES, string>();
  for (const { set, figure } of textFigures.get(ticker) ?? []) if (staleOn(figure, report))
    through.set(set, [through.get(set) ?? "", figure.period].sort().at(-1)!);
  for (const [figures, period] of through) out.push({ figures, through: period });
  return out.sort((a, b) => a.figures < b.figures ? -1 : a.figures > b.figures ? 1 : 0);
}

/** Why a report waits for reviewed figures to be reviewed again, or null: the stage's and the verifier's words. */
export function pastReviewText(ticker: string, report: { form: string; period: string }): string | null {
  const sets = pastReview(ticker, report);
  return sets.length
    ? ticker + " " + report.form + " for " + report.period + " runs past reviewed figures (" +
      sets.map(s => REVIEWED_FIGURES[s.figures] + " through " + s.through).join(", ") + ")"
    : null;
}
