/**
 * Builds the bank precedent deals in src/data/precedents/kinds/bank.json from SEC filings alone.
 *
 * Each candidate below is a US bank or bank holding company bought from 2015 on for more than $1 billion. It was
 * proposed from EDGAR full-text search ("tangible book" in a DEFM14A or 424B3 near the deal), and its quotes were read
 * from the target's own merger proxy. For each one the script:
 *   1. confirms with EDGAR full-text search that the filing is the target's own merger proxy (form, filer and date);
 *   2. fetches the filing and keeps the deal only if every quoted passage is in its text word for word: the price and
 *      equity value the financial adviser used, and each multiple in the adviser's words;
 *   3. checks that each quote states the figure recorded for it (a percentage, a multiple, a dollar amount).
 * A candidate that fails any step is dropped and reported. Multiples are the target adviser's: price to tangible book
 * (as a multiple, 2.71 for 271%), price to earnings (each quote says whether it is LTM or a forward-year estimate), and
 * the core deposit premium (tangible book premium over core deposits, a fraction).
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/precedents/bank.ts [--findings FILE]
 *
 * Needs SEC_CONTACT_EMAIL; every request goes through EdgarClient (its pacing, user agent and disk cache).
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { KindDeal, KindDealQuote } from "../../src/data/precedents/kinds/types";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { isTransportError, mayWrite, savedDeals, type BuildDeps } from "./guard";
import { plain } from "../capture-precedents";

const PATH = fileURLToPath(new URL("../../src/data/precedents/kinds/bank.json", import.meta.url));
/** Filings do not change: a cached copy is used for as long as it is kept. */
const FOREVER = 3650 * 86_400_000;

export type BankMetric = "priceToTangibleBook" | "priceEarnings" | "coreDepositPremium";
export const BANK_METRICS: BankMetric[] = ["priceToTangibleBook", "priceEarnings", "coreDepositPremium"];

export interface BankCandidate {
  target: string;
  targetTicker: string;
  acquirer: string;
  announced: string;
  filing: KindDeal["filing"];
  /** The value per share of the deal as the adviser used it, and its words. */
  price: { perShare: number; words: string };
  /** The aggregate value the adviser used, in dollars, and its words; null where the filing states only a per-share value. */
  equity: { value: number; words: string } | null;
  multiples: { metric: BankMetric; value: number; words: string }[];
  /** One sentence a reader needs (an amended price, an unusual earnings base). */
  note?: string;
}

const url = (cik: string, accession: string, file: string): string => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${file}`;
const proxy = (cik: string, accession: string, filed: string, file: string, form = "DEFM14A"): KindDeal["filing"] => ({
  cik: cik.padStart(10, "0"),
  accession,
  form,
  filed,
  url: url(cik, accession, file),
});

// Newest first. Every quote is copied from the filing's text as `bankFilingText` renders it.
export const CANDIDATES: BankCandidate[] = [
  {
    target: "Pacific Premier Bancorp",
    targetTicker: "PPBI",
    acquirer: "Columbia Banking System",
    announced: "2025-04-23",
    filing: proxy("1028918", "0001193125-25-141461", "2025-06-16", "d85421ddefm14a.htm"),
    price: { perShare: 20.83, words: "PSC calculated an aggregate implied transaction value of approximately $2.0 billion and an implied purchase price per share of $20.83" },
    equity: { value: 2.0e9, words: "PSC calculated an aggregate implied transaction value of approximately $2.0 billion and an implied purchase price per share of $20.83" },
    multiples: [
      { metric: "priceToTangibleBook", value: 0.99, words: "Transaction Price Per Share / March 31, 2025 Tangible Book Value Per Share 99 %" },
      { metric: "priceEarnings", value: 13.7, words: "Transaction Price Per Share / LTM GAAP Earnings Per Share 13.7x" },
      { metric: "coreDepositPremium", value: 0, words: "Core Deposit Premium 2 (0.0 %)" },
    ],
  },
  {
    target: "Lakeland Bancorp",
    targetTicker: "LBAI",
    acquirer: "Provident Financial Services",
    announced: "2022-09-27",
    filing: proxy("846901", "0001193125-22-310265", "2022-12-22", "d411594ddefm14a.htm"),
    price: { perShare: 19.37, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $1.27 billion and an implied purchase price per share of $19.37" },
    equity: { value: 1.27e9, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $1.27 billion and an implied purchase price per share of $19.37" },
    multiples: [
      { metric: "priceToTangibleBook", value: 1.55, words: "Transaction Price Per Share / Tangible Book Value Per Share 155%" },
      { metric: "priceEarnings", value: 12.5, words: "Transaction Price Per Share / LTM earnings per Share 12.5x" },
      { metric: "coreDepositPremium", value: 0.058, words: "Tangible Book Premium / Core Deposit Premium 2 5.8%" },
    ],
  },
  {
    target: "Investors Bancorp",
    targetTicker: "ISBC",
    acquirer: "Citizens Financial Group",
    announced: "2021-07-28",
    filing: proxy("1594012", "0001193125-21-294203", "2021-10-07", "d236885ddefm14a.htm"),
    price: { perShare: 14.63, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $3,632 million and an implied purchase price per share of $14.63" },
    equity: { value: 3.632e9, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $3,632 million and an implied purchase price per share of $14.63" },
    multiples: [
      { metric: "priceToTangibleBook", value: 1.33, words: "Transaction Price Per Share / Tangible Book Value Per Share 133 %" },
      { metric: "priceEarnings", value: 11.9, words: "Transaction Price Per Share / LTM Earnings Per Share 11.9 x" },
      { metric: "coreDepositPremium", value: 0.05, words: "Core Deposit Premium 2 5.0 %" },
    ],
  },
  {
    target: "Flagstar Bancorp",
    targetTicker: "FBC",
    acquirer: "New York Community Bancorp",
    announced: "2021-04-26",
    filing: proxy("1033012", "0001193125-21-200556", "2021-06-25", "d125734ddefm14a.htm"),
    price: { perShare: 48.14, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $2.6 billion and an implied purchase price per share of $48.14" },
    equity: { value: 2.6e9, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $2.6 billion and an implied purchase price per share of $48.14" },
    multiples: [
      { metric: "priceToTangibleBook", value: 1.15, words: "Transaction Price Per Share / Tangible Book Value per Share 115 %" },
      { metric: "priceEarnings", value: 4.2, words: "Transaction Price Per Share / LTM EPS 4.2 x" },
      { metric: "coreDepositPremium", value: 0.022, words: "Core Deposit Premium 1 2.2 %" },
    ],
    note: "The LTM earnings to March 2021 carry Flagstar's record mortgage gains, so the LTM P/E is unusually low.",
  },
  {
    target: "Sterling Bancorp",
    targetTicker: "STL",
    acquirer: "Webster Financial",
    announced: "2021-04-19",
    filing: proxy("1070154", "0001140361-21-023758", "2021-07-08", "nt10023441x6_defm14a.htm"),
    price: { perShare: 26.56, words: "Piper Sandler calculated an implied purchase price per share of $26.56 and an aggregate implied transaction value of approximately $5,119 million" },
    equity: { value: 5.119e9, words: "Piper Sandler calculated an implied purchase price per share of $26.56 and an aggregate implied transaction value of approximately $5,119 million" },
    multiples: [
      { metric: "priceToTangibleBook", value: 1.91, words: "Transaction Price / Sterling Tangible Book Value per Share 191%" },
      { metric: "priceEarnings", value: 22.9, words: "Transaction Price / Sterling LTM Earnings per Share 22.9x" },
      { metric: "coreDepositPremium", value: 0.113, words: "Tangible Book Premium / Sterling Core Deposits (CDs $100K) 11.3%" },
    ],
    note: "Announced as a merger of equals; Sterling's holders received Webster shares.",
  },
  {
    target: "People's United Financial",
    targetTicker: "PBCT",
    acquirer: "M&T Bank",
    announced: "2021-02-22",
    filing: proxy("1378946", "0001193125-21-129023", "2021-04-23", "d154318ddefm14a.htm"),
    price: { perShare: 17.7, words: "KBW utilized an implied transaction value for the merger of $17.70 per outstanding share of People's United common stock, or approximately $7,518.6 million in the aggregate" },
    equity: {
      value: 7.5186e9,
      words: "KBW utilized an implied transaction value for the merger of $17.70 per outstanding share of People's United common stock, or approximately $7,518.6 million in the aggregate",
    },
    multiples: [
      {
        metric: "priceToTangibleBook",
        value: 1.64,
        words: "Selected Transactions M&T / People's United 25 th Percentile Median Average 75 th Percentile Price / Tangible Book Value per Share 1.64x",
      },
      { metric: "priceEarnings", value: 13.7, words: "Price / Forward EPS 13.7x" },
      { metric: "coreDepositPremium", value: 0.061, words: "Core Deposit Premium 6.1 %" },
    ],
  },
  {
    target: "TCF Financial",
    targetTicker: "TCF",
    acquirer: "Huntington Bancshares",
    announced: "2020-12-13",
    filing: proxy("19612", "0001140361-21-005227", "2021-02-17", "nt10018604x7_defm14a.htm"),
    price: { perShare: 38.83, words: "KBW utilized an implied transaction value for the merger of $38.83 per outstanding share of TCF common stock, or approximately $5,975.9 million in the aggregate" },
    equity: {
      value: 5.9759e9,
      words: "KBW utilized an implied transaction value for the merger of $38.83 per outstanding share of TCF common stock, or approximately $5,975.9 million in the aggregate",
    },
    multiples: [
      {
        metric: "priceToTangibleBook",
        value: 1.48,
        words: "Huntington / TCF Selected Transactions 25 th Percentile Average Median 75 th Percentile Price / Tangible Book Value per Share 1.48x",
      },
      { metric: "priceEarnings", value: 14.1, words: "Price / Forward EPS 14.1x" },
      { metric: "coreDepositPremium", value: 0.055, words: "Core Deposit Premium 5.5%" },
    ],
  },
  {
    target: "CIT Group",
    targetTicker: "CIT",
    acquirer: "First Citizens BancShares",
    announced: "2020-10-16",
    filing: proxy("1171825", "0001140361-20-029429", "2020-12-23", "nt10016461x5_defm14a.htm"),
    price: { perShare: 21.64, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $2.2 billion and an implied purchase price per share of $21.64" },
    equity: { value: 2.2e9, words: "Piper Sandler calculated an aggregate implied transaction value of approximately $2.2 billion and an implied purchase price per share of $21.64" },
    multiples: [
      { metric: "priceToTangibleBook", value: 0.433, words: "Transaction Price / Tangible Book Value per Share 43.3%" },
      { metric: "priceEarnings", value: 9.4, words: "Transaction Price / 2021E Mean Consensus Earnings per Share (2) 9.4x" },
      { metric: "coreDepositPremium", value: -0.072, words: "Tangible Book Premium / Core Deposits (Excluding CDs $100K) (4) (7.2%)" },
    ],
    note: "CIT had a loss over the last twelve months, so the adviser gives no LTM P/E; the 2021 estimate is used.",
  },
  {
    target: "IBERIABANK",
    targetTicker: "IBKC",
    acquirer: "First Horizon National",
    announced: "2019-11-04",
    filing: proxy("933141", "0000930413-20-000822", "2020-03-19", "c95432_defm14a.htm"),
    price: { perShare: 74.77, words: "Utilizing an implied transaction value for the proposed merger of $74.77 per outstanding share of IBKC common stock" },
    equity: null,
    multiples: [
      { metric: "priceToTangibleBook", value: 1.42, words: "Price / September 30, 2019 Tangible Book Value per Share 1.42x" },
      {
        metric: "priceEarnings",
        value: 11.0,
        words: "Based on Street Estimates Based on Internal Estimates Price / 2019 Earnings per Share 10.5x 10.6x Price / 2020 Earnings per Share 11.0x",
      },
    ],
    note: "A merger of equals in stock; the filing states the value per share ($74.77) but no aggregate, so the equity value is left blank.",
  },
  {
    target: "SunTrust Banks",
    targetTicker: "STI",
    acquirer: "BB&T",
    announced: "2019-02-07",
    filing: proxy("750556", "0001193125-19-176596", "2019-06-19", "d748103ddefm14a.htm"),
    price: { perShare: 63.56, words: "the closing price of $59.44 for shares of SunTrust common stock on February 4, 2019 and the $63.56 implied value of the merger consideration" },
    equity: null,
    multiples: [
      {
        metric: "priceToTangibleBook",
        value: 1.8,
        words: "SunTrust February 4, 2019 Closing Price of $59.44 Implied Value of Merger Consideration of $63.56 Price/December 31, 2018 TBV per share 1.7x 1.8x",
      },
      {
        metric: "priceEarnings",
        value: 10.8,
        words:
          "Implied Multiples Management Forecasts IBES Median Estimates SunTrust February 4, 2019 Closing Price of $59.44 Implied Value of Merger Consideration of $63.56 SunTrust February 4, 2019 Closing Price of $59.44 Implied Value of Merger Consideration of $63.56 Price/2019E EPS 9.9x 10.6x 10.1x 10.8x",
      },
    ],
    note: "A merger of equals in stock; each multiple is the second figure of its pair (the merger consideration, not the share price), the P/E on IBES 2019 estimates. The filing states the value per share ($63.56) but no aggregate, so the equity value is left blank.",
  },
  {
    target: "FCB Financial Holdings",
    targetTicker: "FCB",
    acquirer: "Synovus Financial",
    announced: "2018-07-24",
    filing: proxy("1476651", "0001140361-18-041495", "2018-10-29", "s002405x9_defm14a.htm"),
    price: { perShare: 57.61, words: "calculated a per share implied transaction price of $57.61, and an aggregate implied transaction value of $2,846 million" },
    equity: { value: 2.846e9, words: "calculated a per share implied transaction price of $57.61, and an aggregate implied transaction value of $2,846 million" },
    multiples: [
      { metric: "priceToTangibleBook", value: 2.26, words: "Implied Transaction Price / June 30, 2018 Tangible Book Value Per Share: 226 %" },
      { metric: "priceEarnings", value: 15.7, words: "Implied Transaction Price / 2018E Earnings Per Share: 15.7 x" },
      { metric: "coreDepositPremium", value: 0.241, words: "Tangible Book Premium / Core Deposits (2) : 24.1 %" },
    ],
    note: "Each multiple is the first of its pair, on the $57.61 price from the closing price before announcement.",
  },
  {
    target: "MB Financial",
    targetTicker: "MBFI",
    acquirer: "Fifth Third Bancorp",
    announced: "2018-05-21",
    filing: proxy("1139812", "0001193125-18-238250", "2018-08-03", "d592854ddefm14a.htm"),
    price: { perShare: 54.2, words: "Sandler O'Neill calculated an implied purchase price per share of $54.20, or an aggregate implied transaction value of approximately $4.653 billion" },
    equity: { value: 4.653e9, words: "Sandler O'Neill calculated an implied purchase price per share of $54.20, or an aggregate implied transaction value of approximately $4.653 billion" },
    multiples: [
      { metric: "priceToTangibleBook", value: 2.71, words: "Implied Purchase Price Per Share / March 31, 2018 Tangible Book Value Per Share 271 %" },
      { metric: "priceEarnings", value: 19.2, words: "Implied Purchase Price Per Share / Median Consensus Analyst 2018E Earnings Per Share 19.2 x" },
      { metric: "coreDepositPremium", value: 0.224, words: "Tangible Book Premium / Core Deposits ( Core Deposit Premium ) 22.4 %" },
    ],
  },
  {
    target: "Capital Bank Financial",
    targetTicker: "CBF",
    acquirer: "First Horizon National",
    announced: "2017-05-04",
    filing: proxy("1479750", "0000930413-17-002734", "2017-07-31", "c89013_defm14a.htm"),
    price: { perShare: 40.38, words: "Sandler O'Neill calculated an implied transaction price per share of $40.38, or an aggregate implied transaction value of approximately $2.16 billion" },
    equity: { value: 2.16e9, words: "Sandler O'Neill calculated an implied transaction price per share of $40.38, or an aggregate implied transaction value of approximately $2.16 billion" },
    multiples: [
      { metric: "priceToTangibleBook", value: 2.01, words: "Implied Transaction Price / March 31, 2017 Tangible Book Value Per Share 201 %" },
      { metric: "priceEarnings", value: 27.8, words: "Implied Transaction Price / LTM Earnings Per Share 27.8 x" },
      { metric: "coreDepositPremium", value: 0.156, words: "Tangible Book Premium / Core Deposits (2) 15.6 %" },
    ],
  },
  {
    target: "PrivateBancorp",
    targetTicker: "PVTB",
    acquirer: "Canadian Imperial Bank of Commerce",
    announced: "2017-03-30",
    filing: proxy("889936", "0001047469-17-002540", "2017-04-12", "a2231789zdefm14a.htm"),
    price: { perShare: 60.5, words: "based on an aggregate transaction value of approximately $4.95 billion, or a transaction price per share of approximately $60.50" },
    equity: { value: 4.95e9, words: "based on an aggregate transaction value of approximately $4.95 billion, or a transaction price per share of approximately $60.50" },
    multiples: [
      { metric: "priceToTangibleBook", value: 2.65, words: "Transaction Price / December 31, 2016 Tangible Book Value Per Share 265 %" },
      { metric: "priceEarnings", value: 23.5, words: "Transaction Price / LTM Earnings Per Share 23.5x" },
      { metric: "coreDepositPremium", value: 0.234, words: "Tangible Book Premium / Core Deposits(2) 23.4 %" },
    ],
    note: "First agreed on June 29, 2016; the date and every figure here are for the amended terms of March 30, 2017.",
  },
  {
    target: "Astoria Financial",
    targetTicker: "AF",
    acquirer: "Sterling Bancorp",
    announced: "2017-03-07",
    filing: proxy("910322", "0001571049-17-004184", "2017-05-01", "t1701346_defm14a.htm"),
    price: { perShare: 22.01, words: "calculated an implied transaction value per share of $22.01 and aggregate implied transaction value of $2,235,931,233" },
    equity: { value: 2_235_931_233, words: "calculated an implied transaction value per share of $22.01 and aggregate implied transaction value of $2,235,931,233" },
    multiples: [
      { metric: "priceToTangibleBook", value: 1.59, words: "Transaction Price / December 31, 2016 Tangible Book Value Per Share 159 %" },
      { metric: "priceEarnings", value: 35.5, words: 'Transaction Price / Last Twelve Months ("LTM") Ended December 31, 2016 Earnings Per Share 35.5 x' },
      { metric: "coreDepositPremium", value: 0.099, words: "Tangible Book Premium / Core Deposits (1) 9.9 %" },
    ],
  },
  {
    target: "FirstMerit",
    targetTicker: "FMER",
    acquirer: "Huntington Bancshares",
    announced: "2016-01-26",
    filing: proxy("354869", "0001193125-16-567522", "2016-04-29", "d187230ddefm14a.htm"),
    price: { perShare: 20.48, words: "based on an aggregate implied transaction value of approximately $3.41 billion, or a transaction price per share of approximately $20.48" },
    equity: { value: 3.41e9, words: "based on an aggregate implied transaction value of approximately $3.41 billion, or a transaction price per share of approximately $20.48" },
    multiples: [
      { metric: "priceToTangibleBook", value: 1.67, words: "Transaction price/Tangible book value per share 167 %" },
      {
        metric: "priceEarnings",
        value: 15.3,
        words:
          "FirstMerit / Huntington Precedent Transactions High Precedent Transactions Low Precedent Transactions Mean Precedent Transactions Median Transaction price/LTM earnings per share 15.3 x",
      },
      { metric: "coreDepositPremium", value: 0.071, words: "Core deposit premium (1) 7.1 %" },
    ],
    note: "On Huntington's closing price before announcement ($20.48 a share); the adviser also shows the same figures on a 30-day average price.",
  },
];

/** Candidates read and left out, with the reason (kept here so a rerun reports them). */
export const DROPPED: { target: string; acquirer: string; announced: string; reason: string; filing?: string }[] = [
  {
    target: "First Niagara Financial Group",
    acquirer: "KeyCorp",
    announced: "2015-10-30",
    filing: url("1051741", "0001193125-16-450866", "d15581ddefm14a.htm"),
    reason: "The proxy's advisers (J.P. Morgan, Morgan Stanley) state the $11.46 price and First Niagara's tangible book per share, but no multiple for the deal itself; dividing them would be our figure, not the adviser's.",
  },
  {
    target: "Discover Financial Services",
    acquirer: "Capital One",
    announced: "2024-02-19",
    filing: url("1393612", "0001193125-25-002190", "d896014ddefm14a.htm"),
    reason: "Discover's advisers (PJT Partners, Centerview) state reference ranges and exchange-ratio analyses, but no price-to-tangible-book or P/E for the deal.",
  },
  {
    target: "Comerica",
    acquirer: "Fifth Third Bancorp",
    announced: "2025-10-06",
    filing: url("28412", "0001193125-25-297173", "d91722ddefm14a.htm"),
    reason: "The proxy compares the $82.88 merger consideration with value ranges, but neither adviser states the deal's own multiples.",
  },
  {
    target: "First Horizon",
    acquirer: "Toronto-Dominion Bank",
    announced: "2022-02-28",
    filing: url("36966", "0000930413-22-000813", "c103413_defm14a.htm"),
    reason: "The adviser's analyses in the proxy give trading multiples and reference ranges, not the deal's multiple; the deal was also terminated in 2023.",
  },
  {
    target: "BBVA USA Bancshares",
    acquirer: "PNC Financial Services",
    announced: "2020-11-16",
    reason: "A subsidiary sold by its parent: no shareholder vote, so no merger proxy or S-4 with an adviser's analysis.",
  },
  {
    target: "MUFG Union Bank",
    acquirer: "U.S. Bancorp",
    announced: "2021-09-21",
    reason: "A subsidiary sold by its parent: no merger proxy or S-4 with an adviser's analysis.",
  },
  {
    target: "Bank of the West",
    acquirer: "BMO Financial Group",
    announced: "2021-12-20",
    reason: "A subsidiary sold by its parent: no merger proxy or S-4 with an adviser's analysis.",
  },
  {
    target: "Susquehanna Bancshares",
    acquirer: "BB&T",
    announced: "2014-11-12",
    reason: "Announced before 2015.",
  },
];

/** A filing's text as the quotes are copied from it: the shared plain-text reading, with footnote marks (superscript digits) as spaces. */
export const bankFilingText = (html: string): string => plain(html.replace(/&sup[123];|&#17[89];|&#185;/gi, " "));

/** Every figure stated in a quote: "271 %" is 271, "(7.2%)" is -7.2, "$5,975.9 million" is 5,975,900,000. */
export function statedFigures(words: string): number[] {
  const out: number[] = [];
  for (const match of words.matchAll(/(\()?\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(billion|million)?/g)) {
    let value = Number(match[2]!.replace(/,/g, "") + (match[3] ?? ""));
    if (match[4] === "billion") value *= 1e9;
    if (match[4] === "million") value *= 1e6;
    out.push(value);
    if (match[1]) out.push(-value);
  }
  return out;
}

/** True when the quote states the recorded figure, allowing for the filing's rounding. */
export function quoteStates(metric: string, value: number, words: string): boolean {
  const figures = statedFigures(words);
  const near = (target: number, tolerance: number): boolean => figures.some((figure) => Math.abs(figure - target) <= tolerance);
  switch (metric) {
    case "priceToTangibleBook":
      return near(value, 0.005) || near(value * 100, 0.5);
    case "priceEarnings":
      return near(value, 0.05);
    case "coreDepositPremium":
      return near(value * 100, 0.05);
    case "equityValue":
      return near(value, Math.max(1, value * 0.0005));
    default:
      return false;
  }
}

/** The earnings a P/E quote is on: the last twelve months, or a named estimate year. */
export const earningsBasis = (words: string): "LTM" | "forward" | null =>
  /\bLTM\b|last twelve months/i.test(words) ? "LTM" : /\b20\d\dE?\b|forward|estimate/i.test(words) ? "forward" : null;

interface Hit {
  _id: string;
  _source: { ciks?: string[]; file_date?: string; form?: string };
}

/** Confirms with EDGAR full-text search that the filing is the target's own proxy, as recorded. */
async function confirmFiling(client: Pick<EdgarClient, "getJson">, candidate: BankCandidate): Promise<void> {
  const { cik, accession, form, filed } = candidate.filing;
  const query = new URLSearchParams({ q: '"tangible book"', ciks: cik, forms: form, dateRange: "custom", startdt: filed, enddt: filed });
  const body = await client.getJson<{ hits: { hits: Hit[] } }>(`https://efts.sec.gov/LATEST/search-index?${query}`, FOREVER);
  const hit = body.hits.hits.find((entry) => entry._id.startsWith(`${accession}:`));
  if (!hit) throw new Error(`full-text search finds no ${form} ${accession} filed by CIK ${cik} on ${filed}`);
  if (hit._source.form !== form || hit._source.file_date !== filed) throw new Error(`the filing is a ${hit._source.form} filed ${hit._source.file_date}`);
}

/** The deal as the library keeps it, or the reason it fails, from the filing's text. */
export function checkCandidate(candidate: BankCandidate, text: string): KindDeal {
  const quotes: KindDealQuote[] = [];
  const multiples: Record<string, number> = {};
  const check = (metric: string, value: number, words: string): void => {
    if (!text.includes(words)) throw new Error(`the filing does not carry the ${metric} words "${words.slice(0, 80)}"`);
    if (!quoteStates(metric, value, words)) throw new Error(`the ${metric} words do not state ${value}`);
    if (!quotes.some((quote) => quote.metric === metric && quote.words === words)) quotes.push({ metric, words });
  };
  if (!text.includes(candidate.price.words)) throw new Error(`the filing does not carry the price words "${candidate.price.words.slice(0, 80)}"`);
  if (!statedFigures(candidate.price.words).some((figure) => Math.abs(figure - candidate.price.perShare) < 0.005)) throw new Error("the price words do not state the price");
  if (candidate.equity) check("equityValue", candidate.equity.value, candidate.equity.words);
  for (const multiple of candidate.multiples) {
    if (!BANK_METRICS.includes(multiple.metric)) throw new Error(`unknown multiple ${multiple.metric}`);
    if (multiple.metric === "priceEarnings" && earningsBasis(multiple.words) === null) throw new Error("the P/E words do not say whether the earnings are LTM or an estimate");
    check(multiple.metric, multiple.value, multiple.words);
    multiples[multiple.metric] = multiple.value;
  }
  if (multiples.priceToTangibleBook === undefined) throw new Error("no price-to-tangible-book multiple");
  if (candidate.announced < "2015-01-01") throw new Error("announced before 2015");
  if (candidate.equity && candidate.equity.value < 1e9) throw new Error("equity value under $1 billion");
  return {
    id: `bank-${candidate.filing.cik}-${candidate.announced}`,
    kind: "bank",
    target: candidate.target,
    targetTicker: candidate.targetTicker,
    acquirer: candidate.acquirer,
    announced: candidate.announced,
    filing: candidate.filing,
    equityValue: candidate.equity?.value ?? null,
    multiples,
    ...(peBasis(candidate) ? { basis: { priceEarnings: peBasis(candidate)! } } : {}),
    quotes,
  };
}

/** The P/E's earnings basis, from the adviser's words: "ltm" or "forward". */
function peBasis(candidate: BankCandidate): "ltm" | "forward" | null {
  const words = candidate.multiples.find((multiple) => multiple.metric === "priceEarnings")?.words;
  const basis = words ? earningsBasis(words) : null;
  return basis === "LTM" ? "ltm" : basis;
}

export async function main(deps: BuildDeps = {}): Promise<void> {
  let client = deps.client;
  if (!client) {
    const contactEmail = process.env.SEC_CONTACT_EMAIL;
    if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
    client = new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });
  }
  const path = deps.path ?? PATH;
  const findingsAt = process.argv.indexOf("--findings");
  const findingsPath = deps.findingsPath ?? (findingsAt > 0 ? process.argv[findingsAt + 1] : undefined);
  const transport: string[] = [];

  const deals: KindDeal[] = [];
  const dropped = DROPPED.map((entry) => ({ ...entry }));
  for (const candidate of CANDIDATES) {
    const label = `${candidate.target} / ${candidate.acquirer}`;
    try {
      await confirmFiling(client, candidate);
      const text = bankFilingText(await client.getText(candidate.filing.url, FOREVER));
      deals.push(checkCandidate(candidate, text));
      const deal = deals.at(-1)!;
      const figure = (id: string, scale = 1, unit = "x"): string => (deal.multiples[id] === undefined ? "n/a" : `${(deal.multiples[id]! * scale).toFixed(scale === 1 ? 2 : 1)}${unit}`);
      console.log(
        `kept  ${label.padEnd(56)} P/TBV ${figure("priceToTangibleBook").padStart(6)}  P/E ${figure("priceEarnings").padStart(6)}  CDP ${figure("coreDepositPremium", 100, "%").padStart(6)}`,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // The SEC not answering says nothing about the deal: stop, and write nothing (see guard.ts).
      if (isTransportError(error)) {
        transport.push(`${label}: ${reason}`);
        console.log(`fail  ${label}: ${reason}`);
        break;
      }
      dropped.push({ target: candidate.target, acquirer: candidate.acquirer, announced: candidate.announced, filing: candidate.filing.url, reason });
      console.log(`drop  ${label}: ${reason}`);
    }
  }

  deals.sort((a, b) => b.announced.localeCompare(a.announced));
  if (!mayWrite({ saved: await savedDeals(path), deals, dropped, transport })) return;
  await writeFile(path, JSON.stringify(deals, null, 1) + "\n");
  console.log(`\n${deals.length} deals kept, ${dropped.length} dropped.`);
  if (findingsPath) {
    const byTarget = new Map(CANDIDATES.map((entry) => [entry.target, entry]));
    const findings = {
      builtOn: new Date().toISOString().slice(0, 10),
      method:
        "US bank and bank-holding-company deals from 2015 on, over $1 billion, proposed from EDGAR full-text search. A deal is kept when the target's own merger proxy (DEFM14A) states the price and its financial adviser's analysis states the multiple; every quote is checked by code to be in the filing's text and to state the recorded figure.",
      kept: deals.map((deal) => {
        const candidate = byTarget.get(deal.target)!;
        return { ...deal, pricePerShare: candidate.price.perShare, priceWords: candidate.price.words, earningsBasis: earningsBasisOf(deal), note: candidate.note ?? null };
      }),
      dropped,
    };
    await writeFile(findingsPath, JSON.stringify(findings, null, 1) + "\n");
  }
}

const earningsBasisOf = (deal: KindDeal): string | null => {
  const quote = deal.quotes.find((entry) => entry.metric === "priceEarnings");
  return quote ? earningsBasis(quote.words) : null;
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
