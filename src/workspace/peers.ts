// =============================================================================
// PEERS
// Turns a company's statements into what the comparables engine reads, and
// names the saved companies that sit beside each other. Pure.
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import type { Peer, Subject, TradingMetrics } from "@/engines/comps/engine";
import { latest, type HistoricalFinancials, type IncomeStatement } from "@/engines/shared/financials";
import { adjustedFinancials, defaultEbitdaAdjustments } from "./adjustments";
import { industrialDebt, minorityClaim, shareCount, strategicHoldings, type ShareCount } from "./capital";
import type { PeerSources } from "./peerSources";
import generatedPeers from "@/data/universe/peers.json";
import { insurancePortfolio, isManagedCare } from "./lens";

/** The generated sets, by ticker: { group, tickers, basis, note? }. */
const GENERATED_PEERS = generatedPeers as Record<string, { group: string; tickers: string[]; basis: string; note?: string }>;

const finite = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * How an Up-C's net income is put on the basis of its share count, which holds the units the noncontrolling holders can
 * exchange for shares (TKO, Carvana): the net income the comparables read includes the units' share of profit, so the
 * P / E has one ownership basis. Recorded beside the figure so every surface can say what it is and how it comes from
 * the filed figure.
 */
export interface UnitsIncome {
  /** Net income as filed: the parent's, without the units' share, which the filing puts in noncontrolling interests. */
  filed: number;
  /** The diluted share count, the exchangeable units included. */
  shares: number;
  /** Estimated from past dilution, which may also include other securities. */
  units: number;
  /** The diluted share count already included the units, so no estimate was added. */
  unitsAlreadyIncluded?: true;
  /**
   * On a fiscal year's statements, the filing's own diluted EPS, which counts the units already: the figure is it × the
   * shares. Absent when the figure is the filed net income × the shares ÷ the shares other than the units.
   */
  epsDiluted?: number;
}

/** The net income an Up-C's figures carry, from its basis: exactly as peerFigures computes it. */
export const unitsIncomeValue = (basis: UnitsIncome): number =>
  basis.epsDiluted !== undefined ? basis.epsDiluted * basis.shares : basis.filed * (basis.shares / (basis.shares - basis.units));

/** The latest twelve months of earnings and the latest balance sheet, as plain figures in dollars. */
export interface PeerFigures {
  ticker: string;
  name: string;
  /** What the earnings figures cover, e.g. "LTM Sep 2026" or "FY2025". */
  period: string;
  revenue: number | null;
  ebitda: number | null;
  ebit: number | null;
  netIncome: number | null;
  /** Set only for an Up-C: net income includes the exchangeable units' share, and this is how it comes from the filing. */
  unitsIncome?: UnitsIncome;
  /** Stock-based compensation over the same period, positive: added back when multiples are read before it. */
  stockCompensation?: number | null;
  /**
   * What ranks ahead of the common equity: net debt (long-term investments counted as cash),
   * noncontrolling interests, preferred stock and any pension deficit, less equity-method stakes.
   */
  netDebtAndOtherClaims: number | null;
  /** Long-term investments inside that net debt, added back when they are not counted as cash. */
  longTermInvestments?: number | null;
  /**
   * Long-term investments that back insurance reserves, left out of that net debt: a peer never counts them as cash,
   * and the company being valued only where its user has chosen to (GE's run-off reinsurance portfolio).
   */
  reserveInvestments?: number | null;
  dilutedShares: number | null;
  /** The filing or formula behind each figure, when it has been worked out. */
  sources?: PeerSources;
}

/**
 * An Up-C's net income basis, or null for any other company. Its count holds the exchangeable units, whose holders'
 * share of profit sits in noncontrolling interests: the earnings beside that count are the parent's grossed up to every
 * share and unit, so P/E has one ownership basis. On a fiscal year's statements the filing's own diluted EPS has the
 * units' profit in it on the company's own bridge (TKO's $2.26 for 2025, Carvana's $8.45): that is used, so P/E is the
 * price over it; the twelve months, summed from quarters, are grossed up as above.
 */
export function unitsIncomeBasis(
  income: Pick<IncomeStatement, "netIncome" | "period" | "epsDiluted"> | null | undefined,
  count: Pick<ShareCount, "shares" | "exchangeableUnits" | "unitsAlreadyIncluded">,
): UnitsIncome | null {
  const parentIncome = finite(income?.netIncome);
  const shares = count.shares;
  const units = count.exchangeableUnits ?? 0;
  if (parentIncome === null || !(units > 0) || !(shares > units)) return null;
  const filedEps = income?.period === "FY" ? finite(income.epsDiluted) : null;
  const basis = { filed: parentIncome, shares, units, ...(count.unitsAlreadyIncluded ? { unitsAlreadyIncluded: true as const } : {}) };
  return filedEps !== null && filedEps > 0 && parentIncome > 0
    ? { ...basis, epsDiluted: filedEps }
    : basis;
}

/**
 * A company's figures as the comparables read them, from statements whose
 * EBITDA is already adjusted. The share count is valued at the price given.
 */
export function peerFigures(financials: HistoricalFinancials, name: string, period: string, price: number | null = null): PeerFigures {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const cashFlow = financials.ltm.cashFlowStatement ?? latest(financials.annual.cashFlowStatements);
  const stockCompensation = finite(cashFlow?.stockBasedCompensation);

  // Cash and short- and long-term investments are netted against debt, as for the company being valued. A captive
  // finance arm's receivables come off its consolidated debt: the comparables value the consolidated company, whose
  // arm's borrowing funds its lending. The DCF's bridge differs: it takes the industrial business's own debt and cash
  // and adds the arm at its price to book (netDebtAsValued, captiveMarketClaims).
  const filedDebt = finite(sheet?.totalDebt);
  const debt = filedDebt === null ? null : industrialDebt(financials, filedDebt).debt;
  // Long-term investments that back insurance reserves (a managed-care insurer's, GE's run-off reinsurance) are not
  // cash to pay down debt: they are never netted, whichever company the peer is compared with.
  const backsReserves = isManagedCare(financials.symbol) || insurancePortfolio(sheet) !== null;
  const longTermInvestments = backsReserves ? 0 : Math.max(finite(sheet?.longTermInvestments) ?? 0, 0);
  const netDebt =
    debt !== null
      ? debt - (finite(sheet?.cashAndCashEquivalents) ?? 0) - (finite(sheet?.shortTermInvestments) ?? 0) - longTermInvestments
      : finite(sheet?.netDebt);
  const count = shareCount(financials, price);
  const shares = count.shares;
  const parentIncome = finite(income?.netIncome);
  const unitsIncome = unitsIncomeBasis(income, count);
  const netIncome = unitsIncome ? unitsIncomeValue(unitsIncome) : parentIncome;
  const minorities = minorityClaim(financials, price !== null && shares > 0 ? price * shares : null);
  const otherClaims =
    minorities.value +
    (finite(sheet?.preferredStock) ?? 0) +
    (finite(sheet?.temporaryEquity) ?? 0) +
    (finite(sheet?.pensionDeficit) ?? 0) -
    Math.max(finite(sheet?.equityMethodInvestments) ?? 0, 0) -
    (strategicHoldings(financials)?.value ?? 0);

  return {
    ticker: financials.symbol,
    name,
    period,
    revenue: finite(income?.revenue),
    ebitda: finite(income?.ebitda),
    ebit: finite(income?.operatingIncome),
    netIncome,
    ...(unitsIncome ? { unitsIncome } : {}),
    stockCompensation: stockCompensation === null ? null : Math.abs(stockCompensation),
    netDebtAndOtherClaims: netDebt === null ? null : netDebt + otherClaims,
    longTermInvestments: debt !== null ? longTermInvestments : 0,
    ...(backsReserves && debt !== null && (finite(sheet?.longTermInvestments) ?? 0) > 0 ? { reserveInvestments: finite(sheet?.longTermInvestments) } : {}),
    dilutedShares: shares > 0 ? shares : null,
  };
}

/** A peer's figures from its filings as they stand: EBITDA adjusted for the one-off items it filed. */
export function filedPeerFigures(financials: HistoricalFinancials, name: string, period: string, price: number | null): PeerFigures {
  return peerFigures(adjustedFinancials(financials, defaultEbitdaAdjustments(financials)), name, period, price);
}

/**
 * The company being valued, with its reserve-backed investments counted as cash where the user has chosen to count
 * long-term investments so, as its DCF bridge then does: the comparables and precedents follow the same choice.
 */
export function subjectFigures(figures: PeerFigures, investmentsAsCash: boolean): PeerFigures {
  const reserve = figures.reserveInvestments ?? 0;
  if (!investmentsAsCash || reserve <= 0 || figures.netDebtAndOtherClaims === null) return figures;
  return { ...figures, netDebtAndOtherClaims: figures.netDebtAndOtherClaims - reserve, longTermInvestments: (figures.longTermInvestments ?? 0) + reserve };
}

/** What ranks ahead of the common equity, with long-term investments counted as cash or not. */
export function claimsAhead(figures: PeerFigures, investmentsAsCash = true): number | null {
  if (figures.netDebtAndOtherClaims === null) return null;
  return figures.netDebtAndOtherClaims + (investmentsAsCash ? 0 : (figures.longTermInvestments ?? 0));
}

/**
 * A saved operating company's price to book and dividend yield at a price, for a bank's, insurer's or other kind's
 * comparables that list it as a peer (an asset manager among an insurer's peers): book is the latest balance sheet's
 * shareholders' equity less preferred stock, per share outstanding; the yield is the last twelve months' dividends paid
 * over the market value of the shares outstanding. Null where a figure is missing or book is not positive.
 */
export function operatingBookAndYield(company: CompanyFinancials, price: number | null): { priceToBook: number | null; dividendYield: number | null } {
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const cash = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const shares = sheet?.sharesOutstanding?.value ?? null;
  const equity = sheet?.totalStockholdersEquity?.value ?? null;
  const common = equity !== null ? equity - (sheet?.preferredStock?.value ?? 0) : null;
  const value = price !== null && price > 0 && shares !== null && shares > 0 ? price * shares : null;
  const dividends = cash?.dividendsPaid?.value ?? null;
  return {
    priceToBook: value !== null && common !== null && common > 0 ? value / common : null,
    dividendYield: value !== null && dividends !== null ? Math.abs(dividends) / value : null,
  };
}

/** Equity market value at a share price. Null without a price or a share count. */
export function marketValue(figures: PeerFigures, price: number | null): number | null {
  return price !== null && price > 0 && figures.dilutedShares !== null && figures.dilutedShares > 0
    ? price * figures.dilutedShares
    : null;
}

export function tradingMetrics(figures: PeerFigures, price: number | null, investmentsAsCash = true): TradingMetrics {
  return {
    marketValue: marketValue(figures, price),
    netDebtAndOtherClaims: claimsAhead(figures, investmentsAsCash),
    revenue: figures.revenue,
    ebitda: figures.ebitda,
    ebit: figures.ebit,
    netIncome: figures.netIncome,
  };
}

export function asPeer(figures: PeerFigures, price: number | null, investmentsAsCash = true): Peer {
  return { ticker: figures.ticker, name: figures.name, ...tradingMetrics(figures, price, investmentsAsCash) };
}

export function asSubject(figures: PeerFigures, investmentsAsCash = true): Subject {
  return {
    revenue: figures.revenue,
    ebitda: figures.ebitda,
    ebit: figures.ebit,
    netIncome: figures.netIncome,
    netDebtAndOtherClaims: claimsAhead(figures, investmentsAsCash),
    dilutedShares: figures.dilutedShares,
  };
}

/**
 * The peers each saved company starts with: five or six companies in the same
 * business, chosen as an analyst would start a set. Where the closest peers are
 * not among the 25 saved companies they are drawn from outside them, and their
 * figures are saved too (src/data/demo/peers.json) so the set works with no
 * keys. A starting point only: the peers are the analyst's to change.
 */
export const STARTING_PEERS: Record<string, { group: string; tickers: readonly string[] }> = {
  AAPL: { group: "Large technology platforms", tickers: ["MSFT", "GOOGL", "META", "AMZN", "NVDA"] },
  MSFT: { group: "Large technology platforms", tickers: ["AAPL", "GOOGL", "AMZN", "META", "ORCL", "CRM"] },
  GOOGL: { group: "Large technology platforms", tickers: ["META", "MSFT", "AMZN", "AAPL", "NFLX"] },
  AMZN: { group: "Large technology platforms", tickers: ["MSFT", "GOOGL", "META", "WMT", "COST"] },
  META: { group: "Advertising-led platforms", tickers: ["GOOGL", "MSFT", "AMZN", "PINS", "NFLX"] },
  NVDA: { group: "Semiconductors", tickers: ["AMD", "AVGO", "QCOM", "TXN", "MU"] },
  NFLX: { group: "Media and streaming", tickers: ["DIS", "CMCSA", "FOXA", "GOOGL", "META"] },
  CRM: { group: "Enterprise software", tickers: ["ORCL", "ADBE", "NOW", "WDAY", "INTU"] },
  DIS: { group: "Media and entertainment", tickers: ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"] },
  COST: { group: "Mass merchants and grocers", tickers: ["WMT", "TGT", "BJ", "DG", "DLTR"] },
  WMT: { group: "Mass merchants and grocers", tickers: ["COST", "TGT", "BJ", "DG", "AMZN"] },
  HD: { group: "Home improvement and home goods", tickers: ["LOW", "TSCO", "FND", "BBY", "WSM"] },
  MCD: { group: "Restaurants", tickers: ["SBUX", "YUM", "CMG", "DRI", "QSR"] },
  SBUX: { group: "Restaurants", tickers: ["MCD", "CMG", "YUM", "DRI", "DPZ"] },
  NKE: { group: "Footwear and apparel", tickers: ["LULU", "DECK", "UAA", "VFC", "CROX"] },
  PG: { group: "Household and personal products", tickers: ["CL", "KMB", "CHD", "CLX", "KO"] },
  KO: { group: "Beverages and snacks", tickers: ["PEP", "KDP", "MNST", "PG", "MDLZ"] },
  PEP: { group: "Beverages and snacks", tickers: ["KO", "KDP", "MNST", "MDLZ", "MKC"] },
  JNJ: { group: "Pharmaceuticals and medical products", tickers: ["PFE", "MRK", "ABBV", "BMY", "ABT"] },
  UNH: { group: "Managed care", tickers: ["ELV", "CI", "HUM", "CVS", "CNC"] },
  HCA: { group: "Hospital operators", tickers: ["THC", "UHS", "CYH", "ENSG", "ACHC"] },
  CAT: { group: "Machinery", tickers: ["DE", "CMI", "PCAR", "ITW", "HON"] },
  ITW: { group: "Diversified industrials", tickers: ["EMR", "DOV", "PH", "HON", "MMM"] },
  LMT: { group: "Defence", tickers: ["NOC", "GD", "RTX", "LHX", "HII"] },
  UNP: { group: "Railroads and freight", tickers: ["CSX", "NSC", "ODFL", "JBHT", "CHRW"] },
};

/**
 * The companies a starting set reaches outside the saved ones, in the featured companies' hand-picked sets and in the
 * generated (reviewed) sets: their figures are saved on their own.
 */
export function outsidePeers(saved: readonly string[]): string[] {
  const inside = new Set(saved);
  const named = [...Object.values(STARTING_PEERS), ...Object.values(GENERATED_PEERS)].flatMap((entry) => entry.tickers);
  return [...new Set(named)].filter((ticker) => !inside.has(ticker)).sort();
}

/** The industry (US SIC code) of each company with a starting set, from its SEC filings. */
const STARTING_SIC: Record<string, number> = {
  AAPL: 3571, AMZN: 5961, CAT: 3531, COST: 5331, CRM: 7372, DIS: 7990, GOOGL: 7370, HCA: 8062, HD: 5211, ITW: 3560,
  JNJ: 2834, KO: 2080, LMT: 3760, MCD: 5812, META: 7370, MSFT: 7372, NFLX: 7841, NKE: 3021, NVDA: 3674, PEP: 2080,
  PG: 2840, SBUX: 5810, UNH: 6324, UNP: 4011, WMT: 5331,
};

/**
 * Industries with no saved company of their own, sent to the closest set: a
 * grocer (54) or department store (53) to the mass merchants and grocers, and so on.
 */
const MAJOR_GROUP_SET: Record<string, string> = { "20": "KO", "28": "PG", "53": "COST", "54": "COST", "56": "NKE", "58": "MCD" };

/**
 * The saved set closest to an industry: the company with the nearest SIC code
 * in the same major group (the first two digits), else the set named for that
 * group. Null when there is none: a guess from another industry would mislead.
 */
function setForIndustry(sic: string | null | undefined): { ticker: string; group: string; tickers: readonly string[] } | null {
  const code = Number(sic);
  if (!sic || !Number.isInteger(code) || code <= 0) return null;
  const group = sic.padStart(4, "0").slice(0, 2);
  let best: { ticker: string; distance: number } | null = null;
  for (const [ticker, other] of Object.entries(STARTING_SIC)) {
    if (String(other).padStart(4, "0").slice(0, 2) !== group) continue;
    const distance = Math.abs(other - code);
    if (!best || distance < best.distance) best = { ticker, distance };
  }
  const ticker = best?.ticker ?? MAJOR_GROUP_SET[group];
  const entry = ticker ? STARTING_PEERS[ticker] : undefined;
  return ticker && entry ? { ticker, group: entry.group, tickers: entry.tickers } : null;
}

/**
 * The peers a company starts with: its saved set, or for a company with none
 * (one read from its accounts) the set of the saved company nearest its
 * industry, that company included. Empty when no set is near.
 */
export function startingPeers(ticker: string, sic?: string | null): { group: string | null; tickers: string[] } {
  const entry = STARTING_PEERS[ticker.toUpperCase()];
  if (entry) return { group: entry.group, tickers: [...entry.tickers] };
  // Every other S&P 500 company with a model has a set proposed by industry and size, and reviewed (scripts/universe/peers.ts).
  const generated = GENERATED_PEERS[ticker.toUpperCase()];
  if (generated) return { group: generated.group, tickers: [...generated.tickers] };
  const near = setForIndustry(sic);
  if (!near) return { group: null, tickers: [] };
  return { group: near.group, tickers: [near.ticker, ...near.tickers].filter((peer) => peer !== ticker.toUpperCase()).slice(0, 6) };
}
