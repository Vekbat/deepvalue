/**
 * Builds the insurer precedent deals in src/data/precedents/kinds/insurer.json from SEC filings alone.
 *
 * Each candidate below is a US property and casualty, specialty, reinsurance or life insurer bought from 2015 on. It
 * was proposed from EDGAR full-text search (phrases such as "P/BV Multiple (including AOCI)", "As Multiple of" with
 * "combined ratio", "implied transaction metrics" in a DEFM14A), and its quotes were read from the target's own merger
 * proxy. For each one the script:
 *   1. confirms with EDGAR full-text search that the filing is the target's own merger proxy (form, filer and date);
 *   2. fetches the filing and keeps the deal only if every quoted passage is in its text word for word: the price (and
 *      the aggregate value, where the adviser states one) and each multiple in a financial adviser's words;
 *   3. checks that each quote states the figure recorded for it.
 * A candidate that fails any step is dropped and reported. Multiples are a financial adviser's: price to book including
 * AOCI, price to book excluding AOCI, and price to earnings (each quote says whether it is on the last twelve months or
 * an estimate). The adviser is usually the target's; where the filing carries only the acquirer's adviser's figures for
 * the deal itself (a joint proxy, or a buyer's opinion included in the proxy), the candidate says so. A deal whose
 * multiple is stated only in the board's reasons, or only as a range, is not kept.
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/precedents/insurer.ts [--findings FILE]
 *
 * Needs SEC_CONTACT_EMAIL; every request goes through EdgarClient (its pacing, user agent and disk cache).
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { KindDeal, KindDealQuote } from "../../src/data/precedents/kinds/types";
import type { InsurerDeal, InsurerDealFamily } from "../../src/workspace/kinds/insurer";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { isTransportError, mayWrite, savedDeals, type BuildDeps } from "./guard";
import { plain } from "../capture-precedents";

const PATH = fileURLToPath(new URL("../../src/data/precedents/kinds/insurer.json", import.meta.url));
/** Filings do not change: a cached copy is used for as long as it is kept. */
const FOREVER = 3650 * 86_400_000;
/** Deals smaller than this are left out: too small to set beside an S&P 500 insurer. */
export const SMALLEST_DEAL = 100e6;

export type InsurerMetric = "priceToBook" | "priceToBookExAoci" | "priceEarnings";
export const INSURER_METRICS: InsurerMetric[] = ["priceToBook", "priceToBookExAoci", "priceEarnings"];

export interface InsurerCandidate {
  target: string;
  targetTicker: string;
  acquirer: string;
  /** The day the deal was announced, as the proxy states it. */
  announced: string;
  filing: KindDeal["filing"];
  /** Whose financial adviser the multiples are, as the proxy names it. */
  adviser: string;
  /** The target's line: life, or property and casualty (specialty and reinsurance with it). */
  family: InsurerDealFamily;
  /** What the P/E's earnings are (whose estimate, which period, operating or adjusted), with the filing's words. */
  earningsOn?: { label: string; words: string };
  /** A note a multiple needs on its face, with the filing's words. */
  flag?: { metric: InsurerMetric; label: string; words: string };
  /** The value per share of the deal as the adviser used it, and its words. */
  price: { perShare: number; words: string };
  /** The aggregate value the adviser used, in dollars, and its words; null where the filing states only a per-share value. */
  equity: { value: number; words: string } | null;
  multiples: { metric: InsurerMetric; value: number; words: string }[];
  /** One sentence a reader needs (an acquirer's adviser, a table's second column, an unusual base). */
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

// Newest first. Every quote is copied from the filing's text as `insurerFilingText` renders it.
export const CANDIDATES: InsurerCandidate[] = [
  {
    target: "Bowhead Specialty Holdings",
    targetTicker: "BOW",
    acquirer: "American Family Mutual Insurance Company",
    announced: "2026-08-03",
    filing: proxy("2002473", "0001140361-26-039513", "2026-10-14", "ny20080231x9_defm14a.htm"),
    adviser: "Keefe, Bruyette & Woods (KBW), the acquirer's financial adviser",
    family: "pc",
    earningsOn: { label: "LTM adjusted", words: "Calculated using diluted adjusted earnings per common share" },
    price: { perShare: 34, words: "as compared to the merger consideration of $34.00 in cash per common share" },
    equity: null,
    multiples: [
      {
        metric: "priceToBook",
        value: 2.36,
        words: "Selected Transactions Proposed Merger Average Median 75 th Percentile 25 th Percentile Price / GAAP Book Value 2.36x",
      },
      { metric: "priceEarnings", value: 17.9, words: "Price / LTM GAAP Net Income 17.9x (1)" },
    ],
    note: "The deal's multiples in the proxy are KBW's, the acquirer's adviser (the target's adviser, Ardea, gives ranges only); the P/E is on adjusted earnings per share for the twelve months to June 2026.",
  },
  {
    target: "Protective Insurance",
    targetTicker: "PTVCB",
    acquirer: "Progressive",
    announced: "2021-02-16",
    filing: proxy("9346", "0001140361-21-010311", "2021-03-26", "nt10021478x2_defm14a.htm"),
    adviser: "Piper Sandler, Protective's financial adviser",
    family: "pc",
    earningsOn: { label: "Mgmt 2021E operating", words: "publicly available market trading information and internal EPS estimates for the Company provided by the Company's management" },
    price: {
      perShare: 23.3,
      words:
        "Based on the merger consideration of $23.30 per share, and the number of outstanding shares provided by Company management described above, Piper Sandler calculated the aggregate purchase price for all Company common shares to be $337,621,660",
    },
    equity: {
      value: 337_621_660,
      words:
        "Based on the merger consideration of $23.30 per share, and the number of outstanding shares provided by Company management described above, Piper Sandler calculated the aggregate purchase price for all Company common shares to be $337,621,660",
    },
    multiples: [
      { metric: "priceToBook", value: 0.98, words: "September 30, 2020 Fully-Diluted BVPS (1) $23.79 0.98x" },
      { metric: "priceEarnings", value: 14.1, words: "2021E Operating EPS (3)(5) $ 1.65 14.1x" },
    ],
    note: "P/B on book value at September 30, 2020, the last reported before the deal (the adviser also shows 0.93x on preliminary year-end book); P/E on management's 2021 estimate.",
  },
  {
    target: "Aspen Insurance Holdings",
    targetTicker: "AHL",
    acquirer: "Apollo Global Management",
    announced: "2018-08-28",
    filing: proxy("1267395", "0001193125-18-319595", "2018-11-06", "d636466ddefm14a.htm"),
    adviser: "Goldman Sachs and J.P. Morgan, Aspen's financial advisers",
    family: "pc",
    earningsOn: { label: "Mgmt NTM", words: "next twelve months ( NTM ) EPS for the period July 1, 2018 to June 30, 2019, each as provided by Aspen's management in the Forecasts" },
    price: { perShare: 42.75, words: "8/24/2018 Closing Price of $38.40 Merger Consideration of $42.75" },
    equity: null,
    multiples: [
      { metric: "priceToBook", value: 1.12, words: "8/24/2018 Closing Price of $38.40 Merger Consideration of $42.75 Public Filings BV 6/30/18 BV 1.00x 1.12x" },
      { metric: "priceEarnings", value: 14.2, words: "Forecasts EPS 2018E 13.8x 15.3x NTM 12.7x 14.2x" },
    ],
    note: "Each multiple is the second of its pair (the merger consideration, not the share price); the P/E is on management's next-twelve-months forecast.",
  },
  {
    target: "Navigators Group",
    targetTicker: "NAVG",
    acquirer: "The Hartford",
    announced: "2018-08-22",
    filing: proxy("793547", "0001193125-18-298223", "2018-10-12", "d608948ddefm14a.htm"),
    adviser: "Goldman Sachs, Navigators' financial adviser",
    family: "pc",
    earningsOn: { label: "IBES NTM operating", words: "as a multiple of the estimated net operating earnings per share ( EPS ) for the Company for the four-quarter period" },
    price: {
      perShare: 70,
      words:
        "the implied value of the aggregate merger consideration to be paid to the holders of shares of Company common stock on a fully diluted basis as equal to $2.15 billion by multiplying the merger consideration of $70.00 in cash per share of Company common stock",
    },
    equity: {
      value: 2.15e9,
      words:
        "the implied value of the aggregate merger consideration to be paid to the holders of shares of Company common stock on a fully diluted basis as equal to $2.15 billion by multiplying the merger consideration of $70.00 in cash per share of Company common stock",
    },
    multiples: [
      { metric: "priceToBook", value: 1.74, words: "Q2 2018 BV incl. AOCI (fully diluted shares) 1.74x" },
      { metric: "priceEarnings", value: 20.8, words: "NTM EPS (IBES Median) 20.8x" },
    ],
  },
  {
    target: "Infinity Property and Casualty",
    targetTicker: "IPCC",
    acquirer: "Kemper",
    announced: "2018-02-13",
    filing: proxy("1195933", "0001193125-18-139272", "2018-04-27", "d575320ddefm14a.htm"),
    adviser: "Goldman Sachs, Kemper's financial adviser",
    family: "pc",
    earningsOn: { label: "IBES 2018E", words: "2018E EPS (IBES Median) 20.7 x" },
    price: { perShare: 121.01, words: "Goldman Sachs calculated the implied value of the aggregate Merger Consideration as equal to $1.329 billion by multiplying $121.01" },
    equity: { value: 1.329e9, words: "Goldman Sachs calculated the implied value of the aggregate Merger Consideration as equal to $1.329 billion by multiplying $121.01" },
    multiples: [
      { metric: "priceToBook", value: 1.85, words: "Aggregate Purchase Price as Multiple of: Q4 2017 BV (including AOCI) 1.85 x" },
      { metric: "priceToBookExAoci", value: 1.9, words: "Q4 2017 BV (excluding AOCI) 1.90 x" },
      { metric: "priceEarnings", value: 20.7, words: "2018E EPS (IBES Median) 20.7 x" },
    ],
    note: "A joint proxy: the deal's multiples are Goldman Sachs's, Kemper's adviser (Infinity's adviser, Deutsche Bank, gives ranges only); cash and Kemper shares worth $121.01 a share.",
  },
  {
    target: "Phoenix Companies",
    targetTicker: "PNX",
    acquirer: "Nassau Reinsurance Group",
    announced: "2015-09-29",
    filing: proxy("1129633", "0001174947-15-001684", "2015-11-18", "t1502501_defm14a.htm"),
    adviser: "Sandler O'Neill, Phoenix's financial adviser",
    family: "life",
    flag: {
      metric: "priceToBookExAoci",
      label: "A distressed sale",
      words: "a net loss for the year ended December 31, 2014 and a decline in holding company liquidity, primarily related to elevated expenses as a result of the restatement and remediation efforts",
    },
    price: { perShare: 37.5, words: "will be converted into the right to receive $37.50 in cash. Using the outstanding shares of Phoenix common stock and Stock Units outstanding" },
    equity: { value: 217.2e6, words: "Sandler O'Neill calculated an aggregate equity value of $217.2 million" },
    multiples: [
      { metric: "priceToBook", value: 1.09, words: "Aggregate Equity Value Implied by the Transaction as a Multiple of: 6/30/15 GAAP Book Value: 1.09x" },
      { metric: "priceToBookExAoci", value: 0.47, words: '6/30/15 GAAP Book Value Excluding accumulated other comprehensive income ("AOCI"): 0.47x' },
    ],
    note: "Phoenix had losses, so the advisers state no P/E. Its accumulated other comprehensive income was a loss, so its book excluding AOCI is the larger and the multiple on it the smaller (0.47x against 1.09x).",
  },
  {
    target: "Symetra Financial",
    targetTicker: "SYA",
    acquirer: "Sumitomo Life Insurance Company",
    announced: "2015-08-11",
    filing: proxy("1403385", "0001047469-15-007608", "2015-09-30", "a2225990zdefm14a.htm"),
    adviser: "Morgan Stanley, Symetra's financial adviser",
    family: "life",
    earningsOn: { label: "Consensus 2016E adj.", words: "based on Symetra's estimated Adjusted Operating EPS for calendar year 2016, based on consensus equity research estimates" },
    price: { perShare: 32, words: "the merger consideration of $32.00 per share in cash, without interest, to be received by the holders of shares of Common Stock" },
    equity: null,
    multiples: [
      {
        metric: "priceToBookExAoci",
        value: 1.56,
        words:
          "an implied P/BV Ratio multiple of approximately 1.56x, based on Symetra's reported adjusted book value per share (excluding accumulated other comprehensive income) as of June 30, 2015",
      },
      {
        metric: "priceEarnings",
        value: 16.7,
        words:
          "an implied P/E Ratio multiple of approximately 16.7x based on Symetra's estimated Adjusted Operating EPS for calendar year 2016, based on consensus equity research estimates as of August 6, 2015 and management projections",
      },
    ],
    note: "The P/E is on the 2016 estimate, the year after the deal.",
  },
  {
    target: "StanCorp Financial Group",
    targetTicker: "SFG",
    acquirer: "Meiji Yasuda Life Insurance Company",
    announced: "2015-07-23",
    filing: proxy("1079577", "0001193125-15-323801", "2015-09-21", "d91438ddefm14a.htm"),
    adviser: "Goldman Sachs, StanCorp's financial adviser",
    family: "life",
    earningsOn: { label: "IBES 2016E operating", words: "Price to Operating Earnings Per Diluted Share (based on the median estimates from IBES) 2015E 20.7x 2016E 19.8x" },
    price: {
      perShare: 115,
      words: "Goldman Sachs also calculated the $115.00 in cash per share of Common Stock to be paid to the holders of shares of Common Stock pursuant to the Merger Agreement as a multiple of",
    },
    equity: null,
    multiples: [
      { metric: "priceToBookExAoci", value: 2.24, words: "P/BV Multiple (excluding AOCI) as of June 30, 2015 2.24x" },
      { metric: "priceEarnings", value: 19.8, words: "Price to Operating Earnings Per Diluted Share (based on the median estimates from IBES) 2015E 20.7x 2016E 19.8x" },
    ],
    note: "The adviser states book excluding AOCI only; the P/E is on the IBES 2016 estimate, the year after the deal.",
  },
  {
    target: "Chubb Corporation",
    targetTicker: "CB",
    acquirer: "ACE Limited",
    announced: "2015-07-01",
    filing: proxy("20171", "0001193125-15-318547", "2015-09-11", "d36120ddefm14a.htm"),
    adviser: "Guggenheim Securities, Chubb's financial adviser",
    family: "pc",
    earningsOn: { label: "2016E operating", words: "EPS: means the relevant company's net operating income on a per share basis" },
    price: {
      perShare: 124.09,
      words:
        "Guggenheim Securities calculated the assumed merger consideration to be $125.98 per share (based on ACE's 20-day VWAP of $104.75 as of June 29, 2015) and $124.09 per share (based on ACE's closing stock price of $101.60 as of June 29, 2015)",
    },
    equity: {
      value: 28.9e9,
      words:
        "Based on the assumed merger consideration of $125.98 and $124.09 per share of Chubb's stock as outlined above, Chubb's transaction-implied equity value was $29.3 billion and $28.9 billion, respectively",
    },
    multiples: [
      { metric: "priceToBook", value: 1.79, words: "Assumed Merger Consideration/Chubb's Book Value @ 3/31/15: Book Value 1.81x 1.79x" },
      { metric: "priceToBookExAoci", value: 1.91, words: "Book Value (ex AOCI) 1.94 1.91" },
      { metric: "priceEarnings", value: 16, words: "Assumed Merger Consideration/Chubb's Forward EPS: 2015E 17.3x 17.0x 2016E 16.2 16.0" },
    ],
    note: "Each multiple is the second of its pair, on ACE's closing price before the deal ($124.09 a Chubb share in cash and ACE shares); the P/E is on the 2016 estimate. The ticker is the old Chubb's, which ACE took on after the deal, so the deal is not set beside Chubb Limited itself.",
  },
  {
    target: "HCC Insurance Holdings",
    targetTicker: "HCC",
    acquirer: "Tokio Marine Holdings",
    announced: "2015-06-10",
    filing: proxy("888919", "0001047469-15-006922", "2015-08-20", "a2225755zdefm14a.htm"),
    adviser: "Goldman Sachs, HCC's financial adviser",
    family: "pc",
    earningsOn: { label: "IBES 2016E operating", words: "Price to Diluted Operating Earnings Per Share (based on the median estimates from IBES) 2015E 19.3x 2016E 18.8x" },
    price: {
      perShare: 78,
      words:
        "Goldman Sachs calculated that the $78.00 in cash per share of the Company's common stock to be paid to the holders of shares of the Company's common stock pursuant to the merger agreement represented the following multiples",
    },
    equity: null,
    multiples: [
      { metric: "priceToBook", value: 1.91, words: "P/BV Multiple (including accumulated other comprehensive income, which we refer to as AOCI) 1.91x" },
      { metric: "priceToBookExAoci", value: 2, words: "P/BV Multiple (excluding AOCI) 2.00x" },
      { metric: "priceEarnings", value: 18.8, words: "Price to Diluted Operating Earnings Per Share (based on the median estimates from IBES) 2015E 19.3x 2016E 18.8x" },
    ],
    note: "The P/E is on the IBES 2016 estimate, the year after the deal.",
  },
];

/** Candidates read and left out, with the reason (kept here so a rerun reports them). */
export const DROPPED: { target: string; acquirer: string; reason: string; filing?: string }[] = [
  {
    target: "Validus Holdings",
    acquirer: "American International Group",
    filing: "https://www.sec.gov/Archives/edgar/data/1348259/000134825918000019/a20180326-defm14a.htm",
    reason: "The 1.57x book is stated in the board's reasons; J.P. Morgan, the adviser, gives reference ranges only.",
  },
  {
    target: "XL Group",
    acquirer: "AXA",
    filing: "https://www.sec.gov/Archives/edgar/data/875159/000157104918000279/tv491218-defm14a.htm",
    reason: "The 1.51x book is stated in the board's reasons; Morgan Stanley, the adviser, gives reference ranges only.",
  },
  {
    target: "Endurance Specialty Holdings",
    acquirer: "Sompo Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/1179755/000119312516807422/d250157ddefm14a.htm",
    reason: "The 1.36x book is stated in the board's reasons; Morgan Stanley, the adviser, gives reference ranges only.",
  },
  {
    target: "Argo Group International Holdings",
    acquirer: "Brookfield Reinsurance",
    filing: "https://www.sec.gov/Archives/edgar/data/1091748/000110465923034173/tm238159-3_defm14a.htm",
    reason: "The 0.90x book is stated in the board's reasons; Goldman Sachs, the adviser, gives reference ranges only.",
  },
  {
    target: "Alleghany",
    acquirer: "Berkshire Hathaway",
    filing: "https://www.sec.gov/Archives/edgar/data/775368/000114036122016936/ny20003698x2_defm14a.htm",
    reason: "The 1.26x book is stated in the proxy's summary and the board's reasons; Goldman Sachs, the adviser, gives reference ranges only.",
  },
  {
    target: "Allied World Assurance Company Holdings",
    acquirer: "Fairfax Financial Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/1163348/000104746917004976/a2232886zdefm14a.htm",
    reason: "An exchange offer: the 1.35x book is stated in the board's reasons; BofA Merrill Lynch, the adviser, gives reference ranges only.",
  },
  {
    target: "State Auto Financial",
    acquirer: "Liberty Mutual",
    filing: "https://www.sec.gov/Archives/edgar/data/874977/000114036121029505/ny20000069x2_defm14a.htm",
    reason: "The 2.35x book excluding AOCI is stated in the board's reasons; Houlihan Lokey, the adviser, gives reference ranges only.",
  },
  {
    target: "Montpelier Re Holdings",
    acquirer: "Endurance Specialty Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/1165880/000119312515200274/d921509ddefm14a.htm",
    reason: "The 1.21x book is stated in the board's reasons; Morgan Stanley, the adviser, gives reference ranges and other deals' multiples only.",
  },
  {
    target: "Enstar Group",
    acquirer: "Sixth Street",
    filing: "https://www.sec.gov/Archives/edgar/data/1363829/000110465924108102/tm2420342-21_defm14a.htm",
    reason: "The book multiples of the offers (about 1.0x) are stated in the background to the merger; Goldman Sachs, the adviser, gives reference ranges only.",
  },
  {
    target: "National General Holdings",
    acquirer: "Allstate",
    filing: "https://www.sec.gov/Archives/edgar/data/1578735/000119312520230633/d27590ddefm14a.htm",
    reason: "J.P. Morgan, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "American Equity Investment Life Holding",
    acquirer: "Brookfield Reinsurance",
    filing: "https://www.sec.gov/Archives/edgar/data/1039828/000110465923108594/tm2327115-1_defm14a.htm",
    reason: "Ardea and J.P. Morgan give reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "National Western Life Group",
    acquirer: "Prosperity Life Group",
    filing: "https://www.sec.gov/Archives/edgar/data/1635984/000121390023091383/defm14a1123_national.htm",
    reason: "Goldman Sachs, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "Watford Holdings",
    acquirer: "Arch Capital Group",
    filing: "https://www.sec.gov/Archives/edgar/data/1601669/000114036121005535/nt10018387x5_defm14a.htm",
    reason: "Morgan Stanley, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "ProAssurance",
    acquirer: "The Doctors Company",
    filing: "https://www.sec.gov/Archives/edgar/data/1127703/000114036125018948/ny20047274x2_defm14a.htm",
    reason: "Goldman Sachs, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "Brighthouse Financial",
    acquirer: "Aquarian Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/1685040/000114036126000522/ny20060599x2_defm14a.htm",
    reason: "Goldman Sachs, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "Athene Holding",
    acquirer: "Apollo Global Management",
    filing: "https://www.sec.gov/Archives/edgar/data/1527469/000119312521320887/d168064ddefm14a.htm",
    reason: "A merger in stock: the advisers analyse the exchange ratio, and state no multiple of the deal itself.",
  },
  {
    target: "Corebridge Financial",
    acquirer: "Equitable Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/1889539/000119312526279656/d115497ddefm14a.htm",
    reason: "A merger in stock: Morgan Stanley analyses the exchange ratio, and states no multiple of the deal itself.",
  },
  {
    target: "FGL Holdings",
    acquirer: "Fidelity National Financial",
    filing: "https://www.sec.gov/Archives/edgar/data/1668428/000104746920002608/a2241487zdefm14a.htm",
    reason: "Houlihan Lokey, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "State National Companies",
    acquirer: "Markel",
    filing: "https://www.sec.gov/Archives/edgar/data/1610793/000119312517281924/d419675ddefm14a.htm",
    reason: "Evercore, the adviser, gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "Midwest Holding",
    acquirer: "Antarctica Capital",
    filing: "https://www.sec.gov/Archives/edgar/data/355379/000110465923071820/tm2317667-3_defm14a.htm",
    reason: "The adviser gives reference ranges only; no multiple of the deal itself.",
  },
  {
    target: "AmTrust Financial Services",
    acquirer: "Stone Point Capital and the Karfunkel-Zyskind family",
    filing: "https://www.sec.gov/Archives/edgar/data/1365555/000119312518151529/d453462ddefm14a.htm",
    reason: "Taken private by its controlling holders: the advisers give reference ranges, and the buyers' own 1.1x to 1.2x tangible book is a range, not an adviser's figure for the deal.",
  },
  {
    target: "FBL Financial Group",
    acquirer: "Farm Bureau Property & Casualty",
    filing: "https://www.sec.gov/Archives/edgar/data/1012771/000110465921037333/tm215524-5_defm14a.htm",
    reason: "Bought out by its controlling holder: Barclays, the adviser, gives reference ranges; the 1.26x book excluding AOCI is the buyer's own observation.",
  },
  {
    target: "EMC Insurance Group",
    acquirer: "Employers Mutual Casualty Company",
    filing: "https://www.sec.gov/Archives/edgar/data/356130/000104746919004645/a2239424zdefm14a.htm",
    reason: "A buy-in of the minority by its majority holder, not a change of control: its price is not set beside control deals.",
  },
  {
    target: "National Security Group",
    acquirer: "VR Insurance Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/865058/000086505822000040/a2022proxystatementspecial.htm",
    reason: "Piper Sandler states 0.96x book, but the aggregate price is $41.4 million, under the $100 million the library keeps.",
  },
  {
    target: "ICC Holdings",
    acquirer: "Mutual Capital Holdings",
    filing: "https://www.sec.gov/Archives/edgar/data/1681903/000143774924032303/icch20241022_defm14a.htm",
    reason: "The adviser states 107.4% of book, but the transaction value is $73.8 million, under the $100 million the library keeps.",
  },
];

/** A filing's text as the quotes are copied from it: the shared plain-text reading, with footnote marks (superscript digits) as spaces. */
export const insurerFilingText = (html: string): string => plain(html.replace(/&sup[123];|&#17[89];|&#185;/gi, " "));

/** Every figure stated in a quote: "1.85 x" is 1.85, "$337,621,660" is 337,621,660, "$2.15 billion" is 2,150,000,000. */
export function statedFigures(words: string): number[] {
  const out: number[] = [];
  for (const match of words.matchAll(/\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(billion|million)?/g)) {
    let value = Number(match[1]!.replace(/,/g, "") + (match[2] ?? ""));
    if (match[3] === "billion") value *= 1e9;
    if (match[3] === "million") value *= 1e6;
    out.push(value);
  }
  return out;
}

/** True when the quote states the recorded figure, allowing for the filing's rounding. */
export function quoteStates(metric: string, value: number, words: string): boolean {
  const figures = statedFigures(words);
  const near = (target: number, tolerance: number): boolean => figures.some((figure) => Math.abs(figure - target) <= tolerance);
  switch (metric) {
    case "priceToBook":
    case "priceToBookExAoci":
      return near(value, 0.005);
    case "priceEarnings":
      return near(value, 0.05);
    case "equityValue":
      return near(value, Math.max(1, value * 0.0005));
    default:
      return false;
  }
}

/** The earnings a P/E quote is on: the last twelve months, or an estimate (a named year, or the next twelve months). */
export const earningsBasis = (words: string): "LTM" | "forward" | null =>
  /\bLTM\b|last twelve months/i.test(words) ? "LTM" : /\b20\d\dE?\b|\bNTM\b|next twelve months|forward|estimate/i.test(words) ? "forward" : null;

interface Hit {
  _id: string;
  _source: { ciks?: string[]; file_date?: string; form?: string };
}

/** Confirms with EDGAR full-text search that the filing is the target's own proxy, as recorded. */
async function confirmFiling(client: Pick<EdgarClient, "getJson">, candidate: InsurerCandidate): Promise<void> {
  const { cik, accession, form, filed } = candidate.filing;
  const query = new URLSearchParams({ q: '"merger agreement"', ciks: cik, forms: form, dateRange: "custom", startdt: filed, enddt: filed });
  const body = await client.getJson<{ hits: { hits: Hit[] } }>(`https://efts.sec.gov/LATEST/search-index?${query}`, FOREVER);
  const hit = body.hits.hits.find((entry) => entry._id.startsWith(`${accession}:`));
  if (!hit) throw new Error(`full-text search finds no ${form} ${accession} filed by CIK ${cik} on ${filed}`);
  if (hit._source.form !== form || hit._source.file_date !== filed) throw new Error(`the filing is a ${hit._source.form} filed ${hit._source.file_date}`);
  if (!(hit._source.ciks ?? []).includes(cik)) throw new Error(`the filing is not filed by CIK ${cik}`);
}

/** The deal as the library keeps it, or the reason it fails, from the filing's text. */
export function checkCandidate(candidate: InsurerCandidate, text: string): InsurerDeal {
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
    if (!INSURER_METRICS.includes(multiple.metric)) throw new Error(`unknown multiple ${multiple.metric}`);
    if (multiple.metric === "priceEarnings" && earningsBasis(multiple.words) === null) throw new Error("the P/E words do not say whether the earnings are LTM or an estimate");
    check(multiple.metric, multiple.value, multiple.words);
    multiples[multiple.metric] = multiple.value;
  }
  if (multiples.priceToBook === undefined && multiples.priceToBookExAoci === undefined) throw new Error("no price-to-book multiple");
  if (multiples.priceEarnings !== undefined && !candidate.earningsOn) throw new Error("a P/E without what its earnings are");
  if (candidate.earningsOn && !text.includes(candidate.earningsOn.words)) throw new Error(`the filing does not carry the earnings words "${candidate.earningsOn.words.slice(0, 80)}"`);
  if (candidate.flag && !text.includes(candidate.flag.words)) throw new Error(`the filing does not carry the flag words "${candidate.flag.words.slice(0, 80)}"`);
  if (candidate.flag && multiples[candidate.flag.metric] === undefined) throw new Error(`the flag is on ${candidate.flag.metric}, which the deal does not state`);
  if (candidate.announced < "2015-01-01") throw new Error("announced before 2015");
  if (candidate.equity && candidate.equity.value < SMALLEST_DEAL) throw new Error("equity value under $100 million");
  const basis = peBasis(candidate);
  return {
    id: `insurer-${candidate.filing.cik}-${candidate.announced}`,
    kind: "insurer",
    target: candidate.target,
    targetTicker: candidate.targetTicker,
    acquirer: candidate.acquirer,
    announced: candidate.announced,
    filing: candidate.filing,
    equityValue: candidate.equity?.value ?? null,
    multiples,
    ...(basis ? { basis: { priceEarnings: basis } } : {}),
    quotes,
    family: candidate.family,
    ...(candidate.earningsOn ? { earningsOn: candidate.earningsOn } : {}),
    ...(candidate.flag ? { flag: candidate.flag } : {}),
  };
}

/** The P/E's earnings basis, from the adviser's words: "ltm" or "forward". */
function peBasis(candidate: InsurerCandidate): "ltm" | "forward" | null {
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

  const deals: InsurerDeal[] = [];
  const dropped = DROPPED.map((entry) => ({ ...entry }));
  for (const candidate of CANDIDATES) {
    const label = `${candidate.target} / ${candidate.acquirer}`;
    try {
      await confirmFiling(client, candidate);
      const text = insurerFilingText(await client.getText(candidate.filing.url, FOREVER));
      const deal = checkCandidate(candidate, text);
      deals.push(deal);
      const figure = (id: string): string => (deal.multiples[id] === undefined ? "n/a" : `${deal.multiples[id]!.toFixed(2)}x`);
      console.log(`kept  ${label.padEnd(64)} P/B ${figure("priceToBook").padStart(6)}  ex-AOCI ${figure("priceToBookExAoci").padStart(6)}  P/E ${figure("priceEarnings").padStart(7)}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // The SEC not answering says nothing about the deal: stop, and write nothing (see guard.ts).
      if (isTransportError(error)) {
        transport.push(`${label}: ${reason}`);
        console.log(`fail  ${label}: ${reason}`);
        break;
      }
      dropped.push({ target: candidate.target, acquirer: candidate.acquirer, filing: candidate.filing.url, reason });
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
        "US property and casualty, specialty, reinsurance and life insurer deals from 2015 on, over $100 million where the adviser states the aggregate, proposed from EDGAR full-text search. A deal is kept when the target's own merger proxy (DEFM14A) states the price and a financial adviser's analysis states the deal's own multiple (the target's adviser, or where only the acquirer's adviser does, that is noted); every quote is checked by code to be in the filing's text and to state the recorded figure. Multiples stated only in the board's reasons, or only as ranges, are not kept.",
      kept: deals.map((deal) => {
        const candidate = byTarget.get(deal.target)!;
        return {
          ...deal,
          adviser: candidate.adviser,
          pricePerShare: candidate.price.perShare,
          priceWords: candidate.price.words,
          earningsBasis: deal.basis?.priceEarnings ?? null,
          note: candidate.note ?? null,
        };
      }),
      dropped,
    };
    await writeFile(findingsPath, JSON.stringify(findings, null, 1) + "\n");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
