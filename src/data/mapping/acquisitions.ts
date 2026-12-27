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
// and the latest, or, for a deal paid in cash, goodwill and intangibles rising
// as cash and short-term investments fall (Copart: goodwill and intangibles
// 562m at July 2026, 2,461m at October 2026, cash and short-term investments
// 4,490m to 2,252m, after it paid 1,850m in cash for ACV on October 16, 2026).
// Reported as a warning the model reads (code below).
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
/**
 * A cash purchase: goodwill and intangibles up by a jump and by more than this share of year-end total assets. An Item
 * 2.01 8-K already means a significant deal (Form 8-K requires one above 10% of total assets); the floor keeps out
 * amortization, currency translation and bolt-ons too small to move the twelve months' earnings.
 */
const PURCHASE = 0.05;
/**
 * ...paid in cash: cash and short-term investments down by at least this share of that rise. Cash leaves for the price,
 * which is at least the goodwill and intangibles bought when the net tangible assets are positive; half allows for the
 * operating cash earned and the target's own cash acquired in between. Without it the rise may be paid in debt below
 * a jump, or reflect a reclassification, and the move does not say what paid for the deal.
 */
const CASH_FUNDED = 0.5;
/** Descriptions that name the form, not the deal. */
const GENERIC = /^\s*(current report|form\s*8-k|8-k(\/a)?|8k|report|press release)?\s*$/i;
/** Item 2.01 also reports disposals. Apart from the item's own title, a description that names one is not
 * attributed: "Sale of previously acquired European subsidiary" describes a sale, and so do "asset sales" and "sales
 * of two subsidiaries". "Sales" otherwise is a name or a division ("ABC Sales, Inc.", "the sales division"). */
const ITEM_TITLE = /completion of acquisition or disposition of assets/gi;
const DISPOSAL = /dispos|divest|\bsale\b|\bsales (?:of|completed|closed)\b|\basset sales\b|\bsold\b|spin[- ]?off|split[- ]?off|separation|carve[- ]?out|transfer of/i;
/** Calendar days an Item 2.01 8-K may follow its event: four business days, with weekends and holidays. */
export const FILING_LAG_DAYS = 10;
export const plusDays = (date: string, days: number): string => new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);

const millions = (value: number): string => `${Math.round(value / 1e6).toLocaleString("en-US")}m`;
const sharesText = (value: number): string => `${(value / 1e6).toFixed(1)}m`;

/** The warning, or null when no completed acquisition with a jump in debt or shares is found. */
export function acquisitionSinceYearEnd(financials: CompanyFinancials, recent: RecentFilings | undefined): DataWarning | null {
  const yearEnd = financials.annual.balanceSheets.at(-1);
  const latest = financials.ltm.balanceSheet;
  if (!yearEnd || !latest || latest.date <= yearEnd.date || !recent?.form) return null;

  // The completed acquisitions between the two balance sheets: original 8-Ks (not amendments' repeats of the same
  // event) with Item 2.01 whose event falls after the year end and on or before the latest balance sheet. A deal
  // completed after the latest balance sheet cannot explain it. Without an event date only the filing date is known,
  // and the event precedes it by up to the filing lag: such a filing counts only when both ends fall inside.
  const inside = (filing: { dated: boolean; event: string; filed: string }) =>
    filing.dated ? filing.event > yearEnd.date && filing.event <= latest.date
      : filing.filed > plusDays(yearEnd.date, FILING_LAG_DAYS) && filing.filed <= latest.date;
  const deals = recent.form
    .map((form, i) => ({
      form,
      filed: recent.filingDate?.[i] ?? "",
      dated: Boolean(recent.reportDate?.[i]),
      event: recent.reportDate?.[i] || recent.filingDate?.[i] || "",
      accession: recent.accessionNumber?.[i] ?? "",
      items: (recent.items?.[i] ?? "").split(",").map((item) => item.trim()),
      description: recent.primaryDocDescription?.[i] ?? "",
    }))
    .filter((filing) => filing.form === "8-K" && filing.items.includes("2.01") && inside(filing) &&
      !DISPOSAL.test(filing.description.replace(ITEM_TITLE, " ")))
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
  // Only where neither jumped: a deal paid in debt or shares is named by what paid for it, above.
  const cash = !debtJump && !sharesJump ? cashPurchase(yearEnd, latest) : null;
  if (!debtJump && !sharesJump && !cash) return null;

  // The deal the latest balance sheet reflects: the last completed before it. A filing date only bounds an undated
  // deal's completion, so a dated deal is cited whenever there is one.
  const deal = deals.filter((d) => d.dated).at(-1) ?? deals.at(-1)!;
  const what = deal.description && !GENERIC.test(deal.description) ? deal.description.trim()
    : deal.dated ? `an acquisition completed on ${deal.event}` : `an acquisition reported on ${deal.filed}`;
  const moves = [
    debtJump ? `debt rose from ${millions(debtBefore!)} to ${millions(debtAfter!)}` : null,
    sharesJump ? `shares outstanding rose from ${sharesText(sharesBefore!)} to ${sharesText(sharesAfter!)}` : null,
    cash ? `${cash.purchasedLines} rose from ${millions(cash.purchasedBefore)} to ${millions(cash.purchasedAfter)} while ${cash.cashLines} fell from ${millions(cash.cashBefore)} to ${millions(cash.cashAfter)}` : null,
  ].filter(Boolean);
  const paidWith = cash ? "the cash that paid for it" : "the debt and shares that paid for it";
  return {
    code: ACQUISITION_WARNING,
    severity: "warning",
    message: `Between the ${yearEnd.date} and ${latest.date} balance sheets ${moves.join(" and ")}, after ${what} (8-K filed ${deal.filed}, ${deal.accession}, Item 2.01 completion of acquisition). The last twelve months' earnings include the acquired business only from the closing date, so EBITDA is not pro forma for ${paidWith}.`,
    period: "LTM",
    // Whatever the filing is titled: the memo says which figures the deal is in from this day (memoAtoms.ts).
    ...(deal.dated ? { event: deal.event } : {}),
  };
}

type Sheet = NonNullable<CompanyFinancials["ltm"]["balanceSheet"]>;

interface CashPurchase {
  purchasedLines: string;
  purchasedBefore: number;
  purchasedAfter: number;
  cashLines: string;
  cashBefore: number;
  cashAfter: number;
}

/** Goodwill and intangibles bought with cash between two balance sheets, or null when the sheets do not show it. */
function cashPurchase(before: Sheet, after: Sheet): CashPurchase | null {
  const amount = (sheet: Sheet, key: "goodwill" | "intangibleAssets" | "cashAndCashEquivalents" | "shortTermInvestments") => sheet[key]?.value ?? null;
  const goodwillBefore = amount(before, "goodwill");
  const goodwillAfter = amount(after, "goodwill");
  const cashBefore = amount(before, "cashAndCashEquivalents");
  const cashAfter = amount(after, "cashAndCashEquivalents");
  const assets = before.totalAssets?.value ?? null;
  // Missing goodwill, cash or assets is no evidence of a cash deal: the move cannot be measured, so nothing is said.
  if (goodwillBefore === null || goodwillAfter === null || cashBefore === null || cashAfter === null || assets === null || assets <= 0) return null;
  // Intangibles and short-term investments are measured where both sheets state them and left out, and unnamed in the
  // warning, where neither does: nothing is counted as zero. Stated on one sheet only, a line was mapped or presented
  // differently, and the move it would make is not a measurement.
  const both = (key: "intangibleAssets" | "shortTermInvestments"): [number, number] | "absent" | null => {
    const [b, a] = [amount(before, key), amount(after, key)];
    return b === null && a === null ? "absent" : b !== null && a !== null ? [b, a] : null;
  };
  const intangibles = both("intangibleAssets");
  const investments = both("shortTermInvestments");
  if (!intangibles || !investments) return null;
  const purchasedBefore = goodwillBefore + (intangibles === "absent" ? 0 : intangibles[0]);
  const purchasedAfter = goodwillAfter + (intangibles === "absent" ? 0 : intangibles[1]);
  const liquidBefore = cashBefore + (investments === "absent" ? 0 : investments[0]);
  const liquidAfter = cashAfter + (investments === "absent" ? 0 : investments[1]);
  const rise = purchasedAfter - purchasedBefore;
  const purchased = rise > JUMP * Math.max(purchasedBefore, 0) && rise > PURCHASE * assets;
  const paidInCash = liquidBefore - liquidAfter >= CASH_FUNDED * rise;
  if (!purchased || !paidInCash) return null;
  return {
    purchasedLines: intangibles === "absent" ? "goodwill" : "goodwill and intangible assets",
    purchasedBefore,
    purchasedAfter,
    cashLines: investments === "absent" ? "cash" : "cash and short-term investments",
    cashBefore: liquidBefore,
    cashAfter: liquidAfter,
  };
}
