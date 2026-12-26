// =============================================================================
// THE SHARE COUNT
// Shares outstanding at the latest date the filings give, plus the shares that
// awards and options would add: the treasury stock method. Falls back to the
// weighted average diluted count from the income statement when the filings do
// not give a count that can be trusted. Pure.
// =============================================================================

import { listedMinority } from "@/data/reference/listedMinorities";
import { financeReceivablesFor, type FinanceReceivables } from "@/data/reference/receivables";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";

/**
 * Debt with a captive finance arm's lending taken off: for Deere, GM and Caterpillar, whose saved debt includes
 * what their finance arms borrow, total debt less the arm's finance receivables (current and non-current, net),
 * read from the same filing as the balance sheet. The arm's borrowing is matched by its lending and its interest is
 * already inside operating costs, so a banker leaves it out of net debt. Unchanged for any other company, and when
 * the receivables were not read at the balance sheet's own date. Never below zero.
 */
export function industrialDebt(financials: HistoricalFinancials, totalDebt: number): { debt: number; receivables: FinanceReceivables | null } {
  const receivables = financeReceivablesFor(financials.symbol);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  if (!receivables || !sheet || receivables.date !== sheet.date) return { debt: totalDebt, receivables: null };
  return { debt: Math.max(totalDebt - receivables.total, 0), receivables };
}

/**
 * A separate, editable bridge for private holdings. The tax proxy applies
 * only to identified appreciation, never to gross proceeds or cash.
 * Federal statutory rate under 26 USC §11(b).
 */
export function strategicHoldings(financials: HistoricalFinancials): { value: number; basis: string } | null {
  const b = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  if (financials.symbol === "NVDA" && financials.currency === "USD" && b?.date === "2026-10-25" &&
      !b.longTermInvestments && !b.equityMethodInvestments && b.nonMarketableSecurities === 65528e6) {
    const accession = financials.nonMarketableSecuritiesAccession;
    const reference = accession === "0001045810-26-000101" ? "10-Q 0001045810-26-000101, nvda:NonMarketableSecurities"
      : accession === "0001045810-26-000088" ? "8-K 0001045810-26-000088, Exhibit 99.1" : null;
    if (!reference) return null;
    return {
      value: b.nonMarketableSecurities,
      basis: `NVIDIA reported $65,528m of non-marketable securities on October 25 (${reference}). The bridge uses carrying value, separate from cash. Tax basis and exit proceeds are unavailable. Change the mark to test a sale discount.`,
    };
  }
  if (financials.symbol !== "AMZN" || financials.currency !== "USD" || b?.date !== "2026-09-30" || b.longTermInvestments) return null;
  const equity = finite(b.privateCompanyEquity);
  const notes = finite(b.privateConvertibleNotes);
  const noteGain = finite(b.privateNoteGain);
  const equityGain = finite(b.privateEquityGainYtd);
  if (equity === null || notes === null || noteGain === null || equityGain === null ||
      equityGain < 0 || equityGain > equity || noteGain < 0 || noteGain > notes) return null;
  const federalRate = 0.21;
  const value = equity + notes - (noteGain + equityGain) * federalRate;
  return {
    value,
    basis: `Starting estimate from Amazon's September 2026 10-Q, Note 2 (0001018724-26-000040). Private equity of $${equity / 1e9}bn plus convertible notes of $${notes / 1e9}bn, less an assumed 21% federal tax on the $${noteGain / 1e9}bn unrealized note gain and $${equityGain / 1e9}bn year-to-date equity remeasurement. These illiquid holdings are outside cash and EBITDA. Actual tax basis, sale timing and further liquidity discounts are uncertain.`,
  };
}

export interface ShareCount {
  /** Whole shares. */
  shares: number;
  method: "treasury" | "weighted";
  /** Shares outstanding the count starts from; null on the weighted-average basis. */
  outstanding: number | null;
  /** Incremental share awards, net of unrecognized compensation where disclosed. */
  awards: number;
  /** Options outstanding and their average exercise price, when stated. */
  options: number | null;
  exercisePrice: number | null;
  /** Net new shares from the options: those issued, less those bought back with the exercise proceeds. */
  optionShares: number;
  /** The price the options were valued at, or null when there was none. */
  price: number | null;
  /**
   * Units of the operating company the noncontrolling holders can exchange one for one for shares (an
   * "Up-C"), added to the count; zero for any other company.
   */
  exchangeableUnits: number;
  /** The starting count already includes dilution. No estimated units were added. */
  unitsAlreadyIncluded?: true;
  /** How the count was built, in words. */
  basis: string;
}

export interface MinorityClaim {
  /** What the noncontrolling interests are taken off at, in the statements' unit. */
  value: number;
  /** Their book value from the balance sheet. */
  book: number;
  /** The P/E their share of profit was capitalised at, or null when book value was used. */
  priceEarnings: number | null;
  /** Their share of profit, averaged over the last three fiscal years, when positive: what they take out of the business each year. */
  shareOfProfit: number;
  /** True when the claim was held at the cap on book value. */
  cappedAtBook?: boolean;
  basis: string;
}

/**
 * The highest P/E the minority holders' profit is capitalised at. The company's own P/E is the market's price
 * for the same profit, but when the parent's own profit is thin (Live Nation's 151M against 302M for its
 * minorities, CrowdStrike's 97M) that P/E runs to hundreds and the claim to more than the whole company is worth.
 * 25x is about the top of the US market's long-run range of earnings multiples: a stake that pays its holders
 * a share of profit is rarely bought for more.
 */
export const MINORITY_PE_CAP = 25;

/**
 * The most the minority claim is taken off at, as a multiple of its book value. A stake with no control and no market
 * of its own is rarely worth more to a buyer than the company's own shares are to the market, and the median S&P 500
 * company trades at roughly three times book. Without the cap one quarter's outsized minority profit, capitalised at
 * 25x, turned McKesson's 2.9 billion of book into an 18 billion claim, and Cigna's 0.3 billion into 8.5 billion.
 */
export const MINORITY_BOOK_CAP = 3;

/** Years of the minorities' share of profit averaged: one quarter's swing should not set what the stake is worth. */
export const MINORITY_PROFIT_YEARS = 3;

/** The minorities' share of profit averaged over the last three fiscal years that state it; null when none does. */
export function averageMinorityProfit(financials: HistoricalFinancials): { value: number; years: number } | null {
  const shares = financials.annual.incomeStatements
    .map((income) => finite(income.minorityShareOfProfit))
    .filter((share): share is number => share !== null)
    .slice(-MINORITY_PROFIT_YEARS);
  if (shares.length === 0) return null;
  return { value: shares.reduce((a, b) => a + b, 0) / shares.length, years: shares.length };
}

/**
 * An "Up-C": the noncontrolling holders own units of the operating company that they can exchange one for one
 * for shares (TKO, Carvana). The sign in the filings is the latest annual diluted share count, which counts the
 * units as if exchanged: far above the basic count, while the minorities take a large share of the profit.
 * Returns the units per basic share, or null for any other company.
 */
export function exchangeableUnitsPerShare(financials: HistoricalFinancials): number | null {
  const annual = latest(financials.annual.incomeStatements);
  const basic = finite(annual?.weightedAverageSharesOut);
  const diluted = finite(annual?.weightedAverageSharesOutDiluted);
  const share = finite(annual?.minorityShareOfProfit);
  const netIncome = finite(annual?.netIncome);
  if (basic === null || diluted === null || !(basic > 0) || share === null || !(share > 0) || netIncome === null) return null;
  const ratio = diluted / basic - 1;
  const minorityPart = share / (share + Math.abs(netIncome));
  return ratio >= 0.25 && minorityPart >= 0.2 ? ratio : null;
}

/**
 * Noncontrolling interests at what they earn, not what they were booked at: their share of profit, averaged over
 * the last three fiscal years, capitalised at the company's own P/E, the way the market prices the parent's share of
 * the same profit, but at no more than 25x and no more than three times their book value. Book value when there is
 * no price, no profit to capitalise, or nothing booked. Nothing for an Up-C, whose minority holders are counted in
 * the diluted shares instead.
 */
export function minorityClaim(financials: HistoricalFinancials, marketCap: number | null): MinorityClaim {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const annual = latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const book = Math.max(finite(sheet?.minorityInterest) ?? 0, 0);
  const averaged = averageMinorityProfit(financials);
  const share = averaged?.value ?? finite(income?.minorityShareOfProfit) ?? finite(annual?.minorityShareOfProfit);
  const netIncome = finite(income?.netIncome) ?? finite(annual?.netIncome);
  const m = (x: number): string => (x / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const bookOnly = (why: string): MinorityClaim => ({
    value: book,
    book,
    priceEarnings: null,
    shareOfProfit: share !== null && share > 0 ? share : 0,
    basis: `At book value from the latest balance sheet${why}.`,
  });
  // Pre-operating assets have invested capital but no representative
  // earnings. Use consolidated NCI book value once, including the project.
  const developing = finite(sheet?.developmentMinorityInterest);
  if (developing !== null && developing > book / 2 && developing <= book) {
    return bookOnly(`. NGHC represents ${m(developing)} million of the ${m(book)} million claim (Air Products 2026 10-K, p. 82). The project is in development, so trailing earnings cannot price the partners’ capital. Book value is an estimate`);
  }
  // A stake in a listed subsidiary (Sands China, MPLX, Imperial Oil) is worth what its shares trade at.
  const listed = financials.currency.toUpperCase() === "USD" ? listedMinority(financials.symbol) : null;
  if (listed) {
    const day = new Date(`${listed.priceDate}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const fx = listed.currency === "USD" ? "" : ` at ${listed.usdPerUnit.toFixed(4)} US dollars per ${listed.currency}${listed.fxDate ? " on " + new Date(listed.fxDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : ""}`;
    return {
      value: listed.minorityValueUsd,
      book,
      priceEarnings: null,
      shareOfProfit: share !== null && share > 0 ? share : 0,
      basis: `At market value: the ${((1 - listed.parentShare) * 100).toFixed(1)}% of ${listed.subsidiary} the company does not own (${listed.ownershipSource}), at its close of ${listed.price.toFixed(2)} ${listed.currency} on ${day} (Yahoo Finance, ${listed.symbol})${fx}, on ${(listed.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} million shares (as of ${listed.sharesAsOf}${listed.sharesHeld ? `, the last count we could confirm: the source now lists ${(listed.sharesHeld.count / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million as of ${listed.sharesHeld.asOf}` : ""}): ${m(listed.minorityValueUsd)} million. The minority holders' stake trades, so its price is the claim. Book value is ${m(book)} million.`,
    };
  }
  if (exchangeableUnitsPerShare(financials) !== null) {
    return {
      value: 0,
      book,
      priceEarnings: null,
      shareOfProfit: 0,
      basis: `None taken off: the noncontrolling holders own units of the operating company they can exchange one for one for shares (an Up-C), so they are counted in the diluted shares and share in the equity value like any shareholder. Their book value of ${m(book)} million is not taken off as well.`,
    };
  }
  if (!(book > 0) && !(share !== null && share > 0)) return bookOnly("");
  // No noncontrolling interest on the latest balance sheet (nor redeemable one beside the equity): the profit their
  // holders earned in earlier years belongs to an interest no longer held (bought out, or sold with a subsidiary), and
  // capitalising it would take a claim off that is not there (Nextracker's FY2024 and FY2025 minority profit).
  if (!(book > 0) && !(finite(sheet?.temporaryEquity) !== null && finite(sheet?.temporaryEquity)! > 0)) {
    return bookOnly(", which carries no noncontrolling interest (the profit earlier years' minority holders earned is not a claim now)");
  }
  if (marketCap === null || !(marketCap > 0)) return bookOnly(", as there is no share price to capitalise their profit at");
  if (share === null || !(share > 0)) return bookOnly(", as the filings give no positive share of profit for them");
  if (netIncome === null || !(netIncome > 0)) return bookOnly(", as the company has no profit to read a P/E from");
  const ownPriceEarnings = marketCap / netIncome;
  const priceEarnings = Math.min(ownPriceEarnings, MINORITY_PE_CAP);
  const earned = share * priceEarnings;
  const cap = book > 0 ? book * MINORITY_BOOK_CAP : Number.POSITIVE_INFINITY;
  const value = Math.min(earned, cap);
  const multiple =
    ownPriceEarnings > MINORITY_PE_CAP
      ? `${MINORITY_PE_CAP}x, the most a minority stake's profit is capitalised at here: the company's own P/E of ${ownPriceEarnings.toFixed(1)}x rests on a parent profit too thin to price it`
      : `the company's own P/E of ${priceEarnings.toFixed(1)}x, as the market values the parent's share of the same profit`;
  const period = averaged ? `average yearly share of profit over the last ${averaged.years === 1 ? "fiscal year" : `${averaged.years} fiscal years`}` : "share of the last twelve months' profit";
  const capped = earned > cap;
  return {
    value,
    book,
    priceEarnings,
    shareOfProfit: share,
    ...(capped ? { cappedAtBook: true } : {}),
    basis: capped
      ? `Held at ${MINORITY_BOOK_CAP} times their book value of ${m(book)} million: their ${m(share)} million ${period} at ${multiple} would be ${m(earned)} million, more than a stake with no control is worth to a buyer.`
      : `Their ${m(share)} million ${period} at ${multiple}. Book value is ${m(book)} million.`,
  };
}

const finite = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const millions = (shares: number): string =>
  `${(shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: shares < 1e8 ? 2 : 1 })} million`;

/** The same sum for a full share bridge and a peer saved without its filing sources. */
export function estimatedShareSum(shares: number, units: number): string {
  const m = (n: number) => (n / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "m";
  return `${m(shares - units)} shares + ${m(units)} estimated exchangeable units = ${m(shares)} estimated diluted shares.`;
}

/**
 * The diluted share count at a share price. Without a price, options are left
 * out (they cannot be valued) and the basis says so.
 */
export function shareCount(financials: HistoricalFinancials, price: number | null): ShareCount {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const weighted = finite(income?.weightedAverageSharesOutDiluted) ?? 0;
  const outstanding = finite(sheet?.sharesOutstanding);

  // An Up-C's exchangeable units, when the count does not hold them already: the basic count times the units per share.
  const unitsPerShare = exchangeableUnitsPerShare(financials);
  const basic = finite(income?.weightedAverageSharesOut) ?? 0;
  const withUnits = (count: ShareCount): ShareCount => {
    if (unitsPerShare === null || !(basic > 0)) return count;
    // A count that holds the units already (the diluted count of a 10-K's year, which takes them as converted): no
    // shares are added, but the units are still recorded, so P/E grosses the parent's profit up to the same basis.
    if (count.shares >= basic * (1 + unitsPerShare / 2)) {
      return { ...count, unitsAlreadyIncluded: true, exchangeableUnits: Math.min(basic * unitsPerShare, Math.max(count.shares - basic, 0)) };
    }
    const units = basic * unitsPerShare;
    return {
      ...count,
      shares: count.shares + units,
      exchangeableUnits: units,
      basis: `${count.basis} ${estimatedShareSum(count.shares + units, units)} The Up-C estimate uses past dilution (${(unitsPerShare * 100).toFixed(0)}% of basic shares) and may include other dilutive securities. The model counts these units as equity and does not deduct them again as noncontrolling interests.`,
    };
  };

  const fallback = (why: string): ShareCount =>
    withUnits({
      shares: weighted,
      method: "weighted",
      outstanding: null,
      awards: 0,
      options: null,
      exercisePrice: null,
      optionShares: 0,
      price,
      exchangeableUnits: 0,
      basis: `Weighted average diluted shares from the latest income statement${why}.`,
    });

  if (outstanding === null || outstanding <= 0) return fallback(": the filings state no current share count");
  // A count far from the weighted average is in other units or covers one class of several: not used.
  if (weighted > 0 && (outstanding / weighted < 0.6 || outstanding / weighted > 1.6)) {
    return fallback(", as the shares outstanding stated in the filings do not match it (other units, or one class of several)");
  }

  const statedAwards = finite(sheet?.unvestedShareAwards) ?? 0;
  const grossAwards = statedAwards > 0 && statedAwards < outstanding * 0.2 ? statedAwards : 0;
  const awardCost = finite(sheet?.unrecognizedAwardCost);
  // A point-in-time treasury-stock approximation. Do not also add the EPS
  // note's weighted average dilution, which includes these same awards.
  const netAwards = grossAwards > 0 && awardCost !== null && awardCost > 0;
  if (netAwards && (price === null || !Number.isFinite(price) || price <= 0) && weighted > 0) {
    return fallback(", as no valid quote is available to value the unvested awards");
  }
  const awards = netAwards && price !== null && Number.isFinite(price) && price > 0
    ? Math.max(grossAwards - awardCost / price, 0) : grossAwards;
  const statedOptions = finite(sheet?.optionsOutstanding);
  const options = statedOptions !== null && statedOptions > 0 && statedOptions < outstanding * 0.3 ? statedOptions : null;
  const exercisePrice = finite(sheet?.optionsExercisePrice);
  const optionShares =
    options !== null && exercisePrice !== null && price !== null && price > exercisePrice
      ? options * (1 - exercisePrice / price)
      : 0;

  const parts = [`${millions(outstanding)} shares outstanding at the latest filing`];
  if (netAwards && price !== null && Number.isFinite(price) && price > 0) {
    parts.push(`${millions(awards)} estimated incremental shares from ${millions(grossAwards)} unvested units at ${sheet!.date}, less $${millions(awardCost)} of unrecognized compensation divided by $${price.toFixed(2)}, floored at zero. This assumes all units vest`);
  } else if (awards > 0) parts.push(`${millions(awards)} unvested share awards`);
  if (optionShares > 0) {
    parts.push(
      `${millions(optionShares)} net new shares from ${millions(options!)} options at an average exercise price of $${exercisePrice!.toFixed(2)}, the proceeds buying shares back at $${price!.toFixed(2)}`,
    );
  }
  let note = "";
  if (options !== null && optionShares === 0) {
    note =
      exercisePrice === null
        ? ` The ${millions(options)} options add nothing: their exercise price is not stated.`
        : price === null
          ? ` The ${millions(options)} options add nothing until there is a share price to value them at.`
          : ` The ${millions(options)} options add nothing: at an average exercise price of $${exercisePrice.toFixed(2)} they are out of the money.`;
  }

  return withUnits({
    shares: outstanding + awards + optionShares,
    method: "treasury",
    outstanding,
    awards,
    options,
    exercisePrice,
    optionShares,
    price,
    exchangeableUnits: 0,
    basis: `${parts.join(", plus ")} (the treasury stock method).${note}`,
  });
}
