// =============================================================================
// AN ACQUISITION SINCE THE LAST FISCAL YEAR END
// When a company completes an acquisition after its year end, its latest
// balance sheet carries the deal's debt and shares while its last twelve
// months of earnings include the business only from the closing date: EBITDA
// is not pro forma, and a valuation on it is too low (Martin Marietta: debt
// 5.3bn at December 2025, 12.8bn at September 2026, after the acquisition it
// completed on August 21, 2026).
//
// Pure. Detected from the company's 8-Ks in the SEC's submissions data (Item
// 2.01, completion of an acquisition or disposition of assets) together with a
// jump of more than 20% in debt or shares between the year-end balance sheet
// and the latest. Reported as a warning the model reads (code below).
// =============================================================================

import type { CompanyFinancials, DataWarning } from "../model";

export const ACQUISITION_WARNING = "acquisition-since-year-end";

/** The submissions data's list of recent filings, as parallel arrays. */
export interface RecentFilings {
  accessionNumber?: string[];
  form?: string[];
  filingDate?: string[];
  reportDate?: string[];
  items?: string[];
  primaryDocDescription?: string[];
}

/** A rise this large, as a share of the year-end figure, is a jump. */
const JUMP = 0.2;
/** Descriptions that name the form, not the deal. */
const GENERIC = /^\s*(current report|form\s*8-k|8-k(\/a)?|8k|report|press release)?\s*$/i;

const millions = (value: number): string => `${Math.round(value / 1e6).toLocaleString("en-US")}m`;
const sharesText = (value: number): string => `${(value / 1e6).toFixed(1)}m`;

/** The warning, or null when no completed acquisition with a jump in debt or shares is found. */
export function acquisitionSinceYearEnd(financials: CompanyFinancials, recent: RecentFilings | undefined): DataWarning | null {
  const yearEnd = financials.annual.balanceSheets.at(-1);
  const latest = financials.ltm.balanceSheet;
  if (!yearEnd || !latest || latest.date <= yearEnd.date || !recent?.form) return null;

  // The completed deals reported since the year end: 8-Ks (not amendments' repeats of the same event) with Item 2.01.
  const deals = recent.form
    .map((form, i) => ({
      form,
      filed: recent.filingDate?.[i] ?? "",
      event: recent.reportDate?.[i] || recent.filingDate?.[i] || "",
      accession: recent.accessionNumber?.[i] ?? "",
      items: (recent.items?.[i] ?? "").split(",").map((item) => item.trim()),
      description: recent.primaryDocDescription?.[i] ?? "",
    }))
    .filter((filing) => /^8-K/.test(filing.form) && filing.items.includes("2.01") && filing.event > yearEnd.date)
    .sort((a, b) => a.event.localeCompare(b.event));
  if (deals.length === 0) return null;

  const value = (sheet: typeof yearEnd, key: "totalDebt" | "sharesOutstanding"): number | null => sheet[key]?.value ?? null;
  const debtBefore = value(yearEnd, "totalDebt");
  const debtAfter = value(latest, "totalDebt");
  const assets = yearEnd.totalAssets?.value ?? 0;
  const debtJump =
    debtBefore !== null && debtAfter !== null && debtAfter - debtBefore > JUMP * Math.max(debtBefore, 0) && debtAfter - debtBefore > 0.01 * assets;
  const sharesBefore = value(yearEnd, "sharesOutstanding");
  const sharesAfter = value(latest, "sharesOutstanding");
  const ratio = sharesBefore && sharesAfter ? sharesAfter / sharesBefore : 1;
  // A whole multiple (2, 3, 4…) is a stock split restated in the later filing, not shares issued for a deal.
  const splitLike = ratio >= 1.95 && Math.abs(ratio - Math.round(ratio)) <= 0.02 * ratio;
  const sharesJump = ratio > 1 + JUMP && !splitLike;
  if (!debtJump && !sharesJump) return null;

  // The deal the latest balance sheet reflects: the last completed on or before its date, else the last.
  const deal = [...deals].reverse().find((d) => d.event <= latest.date) ?? deals.at(-1)!;
  const what = deal.description && !GENERIC.test(deal.description) ? deal.description.trim() : `an acquisition completed on ${deal.event}`;
  const moves = [
    debtJump ? `debt rose from ${millions(debtBefore!)} to ${millions(debtAfter!)}` : null,
    sharesJump ? `shares outstanding rose from ${sharesText(sharesBefore!)} to ${sharesText(sharesAfter!)}` : null,
  ].filter(Boolean);
  return {
    code: ACQUISITION_WARNING,
    severity: "warning",
    message: `Between the ${yearEnd.date} and ${latest.date} balance sheets ${moves.join(" and ")}, after ${what} (8-K filed ${deal.filed}, ${deal.accession}, Item 2.01 completion of acquisition). The last twelve months' earnings include the acquired business only from the closing date, so EBITDA is not pro forma for the debt and shares that paid for it.`,
    period: "LTM",
  };
}
