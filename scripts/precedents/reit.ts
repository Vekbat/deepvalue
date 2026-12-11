/**
 * Builds the REIT precedent deals in src/data/precedents/kinds/reit.json from SEC filings alone.
 *
 * Each candidate below is a listed US REIT bought from 2015 on for more than $1 billion of equity, in a public-to-public
 * merger or a take-private. It was proposed from EDGAR full-text search ("implied capitalization rate", "FFO multiple",
 * "Implied Multiples using", "Transaction Equity Value" and similar phrases in a DEFM14A), and its quotes were read from
 * the target's own merger proxy. For each one the script:
 *   1. confirms with EDGAR full-text search that the filing is the target's own merger proxy (form, filer and date);
 *   2. fetches the filing and keeps the deal only if every quoted passage is in its text word for word: the price per
 *      share the financial adviser used, the equity value (or the share count it is derived from), and each multiple in
 *      the adviser's words, with the words that say which earnings or income the multiple is on;
 *   3. checks that each quote states the figure recorded for it (a percentage, a multiple, a dollar amount, a count).
 * A candidate that fails any step is dropped and reported. Most REIT fairness opinions give only reference ranges, so a
 * deal is kept only where an adviser states the deal's own multiple. Multiples: the cap rate (a fraction, 0.058 for
 * 5.8%, on the income named in its words), price to FFO (each with its earnings basis, forward or LTM), and price to
 * consensus NAV (a multiple, 1.01 for a 1.0% premium).
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/precedents/reit.ts [--findings FILE]
 *
 * Needs SEC_CONTACT_EMAIL; every request goes through EdgarClient (its pacing, user agent and disk cache).
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { KindDeal, KindDealQuote } from "../../src/data/precedents/kinds/types";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { isTransportError, mayWrite, savedDeals, type BuildDeps } from "./guard";
import { plain } from "../capture-precedents";

const PATH = fileURLToPath(new URL("../../src/data/precedents/kinds/reit.json", import.meta.url));
/** Filings do not change: a cached copy is used for as long as it is kept. */
const FOREVER = 3650 * 86_400_000;

export type ReitMetric = "capRate" | "priceToFfo" | "priceToNav";
export const REIT_METRICS: ReitMetric[] = ["capRate", "priceToFfo", "priceToNav"];
export type Basis = "ltm" | "forward";

export interface ReitMultiple {
  metric: ReitMetric;
  value: number;
  /** The adviser's words that state the figure. */
  words: string;
  /** For the cap rate and price to FFO: whether the income or earnings are trailing (or in place) or forward. */
  basis?: Basis;
  /** Words elsewhere in the same analysis that say what the figure is on (a table's heading, a definition). */
  context?: string;
}

export interface ReitCandidate {
  target: string;
  targetTicker: string;
  acquirer: string;
  announced: string;
  filing: KindDeal["filing"];
  /** Whose analysis the multiples are (the target's adviser unless said otherwise). */
  adviser: string;
  /** The value per share of the deal as the adviser used it, and its words. */
  price: { perShare: number; words: string };
  /**
   * The equity value: stated by the adviser (value and words), or derived as the price per share times the common
   * shares outstanding that the filing states (shares and words); null where neither is in the filing.
   */
  equity: { value: number; words: string } | { shares: number; words: string } | null;
  multiples: ReitMultiple[];
  /** One sentence a reader needs (whose adviser, an unusual base). */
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

// Newest first. Every quote is copied from the filing's text as `reitFilingText` renders it.
export const CANDIDATES: ReitCandidate[] = [
  {
    target: "Preferred Apartment Communities",
    targetTicker: "APTS",
    acquirer: "Blackstone Real Estate Income Trust",
    announced: "2022-02-16",
    filing: proxy("1481832", "0001481832-22-000050", "2022-04-14", "projectarchery-definitivep.htm"),
    adviser: "Goldman Sachs (Preferred Apartment Communities' adviser)",
    price: { perShare: 25, words: "Implied Multiple Represented by $25.00 in cash per share of common stock" },
    equity: { shares: 53_869_280, words: "53,869,280 shares of Company Common Stock were issued and outstanding" },
    multiples: [
      {
        metric: "priceToFfo",
        value: 25.8,
        basis: "forward",
        words: "2022 FFO of $0.97 (I B E S) 25.8x",
        context: "The results of these calculations and comparisons are as follows Reference FFO AFFO per share of common stock Implied Multiple Represented by $25.00 in cash per share of common stock",
      },
    ],
    note: "The FFO multiple is on the 2022 consensus (IBES) FFO per share; the share count is the merger agreement's, so the equity value is derived.",
  },
  {
    target: "Liberty Property Trust",
    targetTicker: "LPT",
    acquirer: "Prologis",
    announced: "2019-10-27",
    filing: proxy("921112", "0001047469-19-006933", "2019-12-23", "a2240315zdefm14a.htm"),
    adviser: "Goldman Sachs (Liberty's adviser)",
    price: { perShare: 61.33, words: "Implied Multiple using Implied Value of $61.33 for the Exchange Ratio" },
    equity: { shares: 157_597_864, words: "As of December 16, 2019, there were 157,597,864 Liberty common shares outstanding and entitled to vote at the Liberty special meeting" },
    multiples: [
      {
        metric: "priceToFfo",
        value: 23.0,
        basis: "forward",
        words: "Price per share as a multiple of 2020E FFO of $2.67 per Liberty common share (FFO Consensus Estimates) 23.0x",
        context: "Implied Multiple using Implied Value of $61.33 for the Exchange Ratio",
      },
    ],
    note: "An all-stock merger; the FFO multiple is on the 2020 consensus, the year after announcement. The adviser states no cap rate for the deal.",
  },
  {
    target: "Forest City Realty Trust",
    targetTicker: "FCRT",
    acquirer: "Brookfield Asset Management",
    announced: "2018-07-31",
    filing: proxy("1647509", "0001193125-18-298438", "2018-10-12", "d576562ddefm14a.htm"),
    adviser: "Goldman Sachs (Forest City's adviser)",
    price: { perShare: 25.35, words: "Implied Premium (Discount) Represented by the $25.35 Per Share" },
    equity: {
      shares: 271_152_840,
      words: "At the close of business on the record date, there were approximately 271,152,840 shares of common stock outstanding and entitled to vote at the special meeting",
    },
    multiples: [
      {
        metric: "priceToFfo",
        value: 16.6,
        basis: "forward",
        words: "Total Consideration per share / NTM Period FFO per share diluted (FFO Consensus Estimates) 16.6x",
        context: "FFO Multiple Implied by Total Consideration Per Share of common stock",
      },
      {
        metric: "priceToNav",
        value: 0.867,
        words: "NAV Consensus Estimates of $29.25 (13.3 )%",
        context: "Implied Premium (Discount) Represented by the $25.35 Per Share",
      },
    ],
    note: "The FFO multiple is on next-twelve-months consensus FFO; the price is a 13.3% discount to consensus NAV of $29.25.",
  },
  {
    target: "GGP",
    targetTicker: "GGP",
    acquirer: "Brookfield Property Partners",
    announced: "2018-03-26",
    filing: proxy("1496048", "0001193125-18-204333", "2018-06-27", "d552937ddefm14a.htm"),
    adviser: "Goldman Sachs (adviser to GGP's special committee)",
    price: {
      perShare: 21.79,
      words:
        "By multiplying the implied blended value of $21.79 per share by the total number of fully diluted outstanding shares of GGP common stock, as provided by GGP management, Goldman Sachs derived an implied equity value of GGP, which we refer to as the implied equity value, of approximately $21,180 million",
    },
    equity: {
      value: 21.18e9,
      words:
        "By multiplying the implied blended value of $21.79 per share by the total number of fully diluted outstanding shares of GGP common stock, as provided by GGP management, Goldman Sachs derived an implied equity value of GGP, which we refer to as the implied equity value, of approximately $21,180 million",
    },
    multiples: [
      { metric: "priceToFfo", value: 14.5, basis: "forward", words: "Multiples Implied Equity Value/2018E FFO 14.5x Implied Enterprise Value/2018E EBITDA 17.8x Implied Nominal 2018E Cap Rate 5.73 %" },
      {
        metric: "capRate",
        value: 0.0573,
        basis: "forward",
        words: "Multiples Implied Equity Value/2018E FFO 14.5x Implied Enterprise Value/2018E EBITDA 17.8x Implied Nominal 2018E Cap Rate 5.73 %",
        context: "an implied nominal capitalization rate for GGP reflecting the quotient (expressed as a percentage) of GGP's estimated real estate net operating income for 2018",
      },
    ],
    note: "Cash and BPY units for the GGP shares BPY did not own (about 66%); the equity value is the whole company's at the blended value, and the cap rate is on 2018 estimated NOI.",
  },
  {
    target: "DuPont Fabros Technology",
    targetTicker: "DFT",
    acquirer: "Digital Realty Trust",
    announced: "2017-06-09",
    filing: proxy("1407739", "0001193125-17-257795", "2017-08-15", "d442112ddefm14a.htm"),
    adviser: "Goldman Sachs (DuPont Fabros' adviser)",
    price: {
      perShare: 64.32,
      words:
        "Goldman Sachs calculated an implied value of $64.32 for the exchange ratio of 0.545 shares of DLR common stock to be paid for each share of DFT common stock",
    },
    equity: { shares: 78_690_056, words: "As of the record date, there were 78,690,056 shares of DFT common stock outstanding and entitled to vote at the DFT special meeting" },
    multiples: [
      {
        metric: "priceToFfo",
        value: 19.1,
        basis: "forward",
        words: "Equity Value as a multiple of 2018E FFO IBES Estimates 16.5x 19.1x",
        context: "Implied Multiples using June 7, 2017 DFT Closing Price Implied Multiples using Implied Value for the Exchange Ratio",
      },
    ],
    note: "An all-stock merger; the multiple is the second of its pair (at the $64.32 implied value, not DFT's closing price), on 2018 IBES consensus FFO.",
  },
  {
    target: "Care Capital Properties",
    targetTicker: "CCP",
    acquirer: "Sabra Health Care REIT",
    announced: "2017-05-08",
    filing: proxy("1639947", "0001193125-17-224333", "2017-07-07", "d423037ddefm14a.htm"),
    adviser: "UBS (Sabra's adviser), in CCP's joint proxy",
    price: {
      perShare: 29.96,
      words: "implied per share consideration in the merger of $29.96, using the 1.123x exchange ratio and the closing price of Sabra common stock on May 5, 2017",
    },
    equity: { shares: 84_070_493, words: "On the CCP record date, there were 84,070,493 shares of CCP common stock issued and outstanding and entitled to vote at the CCP special meeting" },
    multiples: [
      {
        metric: "priceToFfo",
        value: 10.2,
        basis: "forward",
        words: "CCP Consensus Estimates (1) 10.5x 10.2x Not available Not available 13.4x 12.9x",
        context:
          "corresponding implied multiples for CCP based on a 1.123x exchange ratio and a Sabra price of $26.68, the closing price for Sabra common stock on May 5, 2017: Selected Public REITs Price/FFO 2017E Price/FFO 2018E",
      },
    ],
    note: "An all-stock merger; the multiple is the acquirer's adviser's, the second of its pair (2018E consensus FFO; 10.5x on 2017E).",
  },
  {
    target: "Parkway Properties",
    targetTicker: "PKY",
    acquirer: "Cousins Properties",
    announced: "2016-04-29",
    filing: proxy("729237", "0001193125-16-655849", "2016-07-25", "d226427ddefm14a.htm"),
    adviser: "Goldman Sachs (Cousins' adviser), in Parkway's joint proxy",
    price: { perShare: 16.92, words: "Implied Multiples using Implied Value of $16.92 for the Exchange Ratio" },
    equity: { shares: 111_768_031, words: "On the record date, there were 111,768,031 shares of Parkway common stock outstanding and entitled to vote at the Parkway special meeting" },
    multiples: [
      {
        metric: "priceToFfo",
        value: 12.6,
        basis: "forward",
        words: "Equity Value as a multiple of 2017E FFO 11.1 x 12.6 x",
        context: "Implied Multiples using April 22, 2016 Parkway Closing Price Implied Multiples using Implied Value of $16.92 for the Exchange Ratio",
      },
      {
        metric: "capRate",
        value: 0.065,
        basis: "forward",
        words: "2017E NOI as a percentage of Implied Real Estate Value 7.0 % 6.5 %",
        context:
          "Estimated cash net operating income, or NOI, of Parkway for 2017, as reflected in the Projections, divided by the implied value of the real estate of Parkway, or the Implied Real Estate Value",
      },
    ],
    note: "An all-stock merger; each multiple is the second of its pair (at the $16.92 implied value), on 2017 projected FFO and cash NOI. Excludes Parkway's limited voting stock from the share count.",
  },
  {
    target: "BioMed Realty Trust",
    targetTicker: "BMR",
    acquirer: "Blackstone Real Estate Partners VIII",
    announced: "2015-10-08",
    filing: proxy("1289236", "0001193125-15-396849", "2015-12-08", "d78293ddefm14a.htm"),
    adviser: "Raymond James (BioMed's adviser)",
    price: { perShare: 23.75, words: "compared them to corresponding valuation metrics for the Company implied by the $23.75 merger consideration" },
    equity: { shares: 203_527_624, words: "On the record date, there were 203,527,624 shares of common stock outstanding and entitled to vote at the special meeting" },
    multiples: [
      {
        metric: "capRate",
        value: 0.058,
        basis: "forward",
        words:
          "Implied Cap Rate CY FFO NY FFO CY AFFO NY AFFO Mean 6.3 % 15.1x 12.9x 17.2x 13.6x Median 6.2 % 15.9x 14.4x 16.2x 14.6x Minimum 5.0 % 10.9x 9.2x 13.3x 11.2x Maximum 7.6 % 17.7x 15.1x 23.0x 14.9x Company at Merger Consideration 5.8 % 17.2x 15.9x 25.3x 19.6x",
        context:
          "forward market capitalization rate (i.e., based on the estimated net operating income for the next twelve months) and implied multiples of Current Year and Next Year (which we refer to as CY and NY, respectively) FFO per share",
      },
      {
        metric: "priceToFfo",
        value: 15.9,
        basis: "forward",
        words:
          "Implied Cap Rate CY FFO NY FFO CY AFFO NY AFFO Mean 6.3 % 15.1x 12.9x 17.2x 13.6x Median 6.2 % 15.9x 14.4x 16.2x 14.6x Minimum 5.0 % 10.9x 9.2x 13.3x 11.2x Maximum 7.6 % 17.7x 15.1x 23.0x 14.9x Company at Merger Consideration 5.8 % 17.2x 15.9x 25.3x 19.6x",
        context:
          "forward market capitalization rate (i.e., based on the estimated net operating income for the next twelve months) and implied multiples of Current Year and Next Year (which we refer to as CY and NY, respectively) FFO per share",
      },
      {
        metric: "priceToNav",
        value: 1.01,
        words:
          "Prem. / (Disc.) to Cons. NAV EV / Sq. Ft. 2015E FFO/ Share 2016E FFO/ Share 2015E AFFO/ Share 2016E AFFO/ Share EV / 2015E EBITDA Mean 6.7 % (9.8 %) $ 434 14.3x 13.5x 19.3x 17.9x 17.0x Median 6.7 % (11.1 %) 318 13.0x 12.9x 17.8x 16.3x 16.2x Minimum 6.0 % (17.9 %) 222 11.2x 10.4x 13.9x 13.3x 14.7x Maximum 7.3 % (1.9 %) 692 17.0x 16.1x 22.9x 20.9x 19.0x Company at Merger Consideration 5.8 % 1.0 % $ 484 17.2x 15.9x 25.3x 19.6x 21.2x",
      },
    ],
    note: "Each figure is the row Company at Merger Consideration: the cap rate on next-twelve-months NOI, the FFO multiple on next year's (2016) FFO (17.2x on 2015), and a 1.0% premium to consensus NAV.",
  },
  {
    target: "Associated Estates Realty",
    targetTicker: "AEC",
    acquirer: "Brookfield Asset Management",
    announced: "2015-04-22",
    filing: proxy("911635", "0001193125-15-223496", "2015-06-15", "d933647ddefm14a.htm"),
    adviser: "Citi (Associated Estates' adviser)",
    price: { perShare: 28.75, words: "Implied Per Share Equity Value Reference Range Merger Consideration $22.59 - $25.96 $28.75" },
    equity: {
      shares: 58_021_078,
      words:
        "At the close of business on the record date, we expect that there will be approximately 58,021,078 Associated Estates common shares outstanding and entitled to vote at the special meeting",
    },
    multiples: [
      {
        metric: "capRate",
        value: 0.056,
        basis: "forward",
        words:
          "Citi also noted that the merger consideration implied a nominal capitalization rate of 5.6% (without taking into account the impact of transaction costs or marking real estate taxes to market)",
        context:
          "by applying to the next 12 months (commencing on April 1, 2015) estimated same-store net operating income of such income producing properties nominal capitalization rates",
      },
    ],
    note: "Citi states the deal's nominal cap rate after its net asset value analysis, which capitalises next-twelve-months same-store NOI; it gives no FFO multiple for the deal.",
  },
];

/** Candidates read and left out, with the reason (kept here so a rerun reports them). */
const RANGES_ONLY = "The advisers' analyses in the target's proxy give reference ranges (comparable companies, NAV, DCF, exchange ratios) but no cap rate or FFO multiple for the deal itself.";
export const DROPPED: { target: string; acquirer: string; announced: string; reason: string; filing?: string }[] = [
  { target: "Centerspace", acquirer: "Independence Realty Trust", announced: "2026-09", filing: url("798359", "0001140361-26-038922", "ny20083034x1_defm14a.htm"), reason: `Rothschild & Co applies CFFO multiple and implied capitalization rate ranges (11.5x to 14.5x, 12.5x to 14.5x). ${RANGES_ONLY}` },
  { target: "Whitestone REIT", acquirer: "Ares Real Estate Management", announced: "2026-04", filing: url("1175535", "0001193125-26-229702", "d119916ddefm14a.htm"), reason: `BofA applies a 2026 FFO multiple range of 11.9x to 16.2x; the transactions it lists (A&B, ROIC) are other deals. ${RANGES_ONLY}` },
  { target: "National Storage Affiliates Trust", acquirer: "Public Storage", announced: "2026-03-16", filing: url("1618563", "0001193125-26-269503", "d92293ddefm14a.htm"), reason: `A merger in stock; Morgan Stanley gives P/FFO, P/AFFO and NAV ranges for each company. ${RANGES_ONLY}` },
  { target: "Alexander & Baldwin", acquirer: "Blackstone, DivCore and MW Group", announced: "2025-12-08", filing: url("1545654", "0001104659-26-006024", "tm2533150-2_defm14a.htm"), reason: `BofA gives FFO and AFFO multiple reference ranges for the Company against the $21.20 merger consideration. ${RANGES_ONLY}` },
  { target: "Paramount Group", acquirer: "Rithm Capital", announced: "2025-09", filing: url("1605607", "0001193125-25-274231", "d57242ddefm14a.htm"), reason: `BofA gives 2025E and 2026E FFO multiple reference ranges against the $6.60 merger consideration. ${RANGES_ONLY}` },
  { target: "Plymouth Industrial REIT", acquirer: "Makarora Management and Ares", announced: "2025-10", filing: url("1515816", "0001193125-25-323606", "plym_defm14a_2025_final.htm"), reason: `J.P. Morgan and KBCM give implied cap rate ranges (6.50% to 9.00%) and a peer average of 6.8%. ${RANGES_ONLY}` },
  { target: "City Office REIT", acquirer: "MCME Carell", announced: "2025-07", filing: url("1593222", "0001193125-25-198418", "d78875ddefm14a.htm"), reason: `JLL Securities gives FFO multiple and NAV discount ranges for selected REITs. ${RANGES_ONLY}` },
  { target: "CNL Healthcare Properties", acquirer: "Sonida Senior Living", announced: "2025-11", filing: url("1496454", "0001193125-26-003553", "d10387ddefm14a.htm"), reason: `KBCM gives implied nominal capitalization rates for peers and a 6.6% adjusted peer median. ${RANGES_ONLY}` },
  { target: "Retail Opportunity Investments", acquirer: "Blackstone", announced: "2024-11-06", filing: url("1407623", "0001193125-25-001782", "d900302ddefm14a.htm"), reason: `J.P. Morgan gives P/2024E and P/2025E FFO multiple ranges (12.50x to 17.00x, 12.25x to 16.00x) and cap rate ranges (5.8% to 7.2%, 6.5% to 7.1%) against the $17.50 merger consideration. ${RANGES_ONLY} The 16.5x forward FFO for this deal is in Alexander & Baldwin's and Whitestone's proxies, not its own.` },
  { target: "Necessity Retail REIT", acquirer: "Global Net Lease", announced: "2023-05", filing: url("1568162", "0001104659-23-082040", "tm2320116-8_defm14a.htm"), reason: `A merger in stock; the proxy's FFO multiples are the board's reasons, not an adviser's multiple for the deal. ${RANGES_ONLY}` },
  { target: "INDUS Realty Trust", acquirer: "Centerbridge Partners", announced: "2023-02", filing: url("1037390", "0001104659-23-045607", "tm238036-5_defm14a.htm"), reason: `Morgan Stanley gives NTM implied capitalization rate and NAV discount ranges (5.4% to 6.1%, 5% to 15% below NAV). ${RANGES_ONLY}` },
  { target: "Corporate Property Associates 18", acquirer: "W. P. Carey", announced: "2022-02", filing: url("1558235", "0001628280-22-010837", "cpa18defm14a.htm"), reason: `Morgan Stanley uses terminal AFFO multiples of 16.0x to 18.0x and no multiple for the deal. ${RANGES_ONLY}` },
  { target: "Watermark Lodging Trust", acquirer: "Brookfield", announced: "2022-05", filing: url("1609471", "0001104659-22-071400", "tm223444-4_defm14a.htm"), reason: "The only deal figure is the board's: a premium of more than 7.5% over the estimated NAV of $6.29. No cap rate or FFO multiple for the deal." },
  { target: "Resource REIT", acquirer: "Blackstone Real Estate Income Trust", announced: "2022-01", filing: url("1559484", "0001193125-22-074233", "d295840ddefm14a.htm"), reason: `Lazard gives 2022 and 2023 FFO multiple ranges for comparable companies (23.1x to 27.1x, 21.2x to 25.2x). ${RANGES_ONLY}` },
  { target: "AvalonBay Communities", acquirer: "Equity Residential", announced: "2026-05-20", filing: url("915912", "0001104659-26-083113", "tm2619865-1_defm14a.htm"), reason: `A merger of equals in stock. ${RANGES_ONLY}` },
  {
    target: "Apartment Income REIT",
    acquirer: "Blackstone",
    announced: "2024-04-08",
    filing: url("1820877", "0001140361-24-026959", "ny20027469x6_defm14a.htm"),
    reason: "The 16.1x multiple of 2024 estimated FFO at $39.12 is stated by AIR's board in its reasons for the merger, not by its adviser (Citi gives ranges only).",
  },
  { target: "Physicians Realty Trust", acquirer: "Healthpeak Properties", announced: "2023-10-30", filing: url("1574540", "0001104659-24-003346", "tm243061-1_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Spirit Realty Capital", acquirer: "Realty Income", announced: "2023-10-30", filing: url("1308606", "0001104659-23-127321", "tm2332600-1_defm14a.htm"), reason: RANGES_ONLY },
  { target: "RPT Realty", acquirer: "Kimco Realty", announced: "2023-08-28", filing: url("842183", "0001140361-23-052517", "ny20013953x1_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Urstadt Biddle Properties", acquirer: "Regency Centers", announced: "2023-05-18", filing: url("1029800", "0001193125-23-185707", "d701314ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Life Storage", acquirer: "Extra Space Storage", announced: "2023-04-03", filing: url("944314", "0001193125-23-161653", "d490281ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Duke Realty", acquirer: "Prologis", announced: "2022-06-13", filing: url("783280", "0001104659-22-085227", "tm2222342-1_defm14a.htm"), reason: RANGES_ONLY },
  { target: "American Campus Communities", acquirer: "Blackstone", announced: "2022-04-19", filing: url("1283630", "0001193125-22-175574", "d328752ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "PS Business Parks", acquirer: "Blackstone", announced: "2022-04-25", filing: url("866368", "0001193125-22-170253", "d341779ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "STORE Capital", acquirer: "GIC and Oak Street", announced: "2022-09-15", filing: url("1538990", "0001193125-22-277144", "d480995ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Healthcare Realty Trust", acquirer: "Healthcare Trust of America", announced: "2022-02-28", filing: url("899749", "0001193125-22-171930", "d364305ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Bluerock Residential Growth REIT", acquirer: "Blackstone", announced: "2021-12-20", filing: url("1442626", "0001104659-22-032578", "tm225954-2_defm14a.htm"), reason: RANGES_ONLY },
  { target: "CyrusOne", acquirer: "KKR and Global Infrastructure Partners", announced: "2021-11-15", filing: url("1553023", "0001104659-21-154474", "tm2134342-2_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Monmouth Real Estate Investment", acquirer: "Industrial Logistics Properties Trust", announced: "2021-11-05", filing: url("67625", "0001140361-21-042620", "ny20001517x2_defm14a.htm"), reason: `${RANGES_ONLY} The 6.1% cap rate in it is the Blackstone/Gramercy deal's, used as a reference.` },
  { target: "Columbia Property Trust", acquirer: "PIMCO", announced: "2021-09-07", filing: url("1252849", "0001140361-21-035506", "ny20000837x2_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Retail Properties of America", acquirer: "Kite Realty Group", announced: "2021-07-19", filing: url("1222840", "0001104659-21-115331", "tm2125523-7_defm14a.htm"), reason: RANGES_ONLY },
  { target: "QTS Realty Trust", acquirer: "Blackstone", announced: "2021-06-07", filing: url("1577368", "0001104659-21-094232", "tm2120813-2_defm14a.htm"), reason: RANGES_ONLY },
  { target: "VEREIT", acquirer: "Realty Income", announced: "2021-04-29", filing: url("1507385", "0001104659-21-086839", "tm2120273-1_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Weingarten Realty Investors", acquirer: "Kimco Realty", announced: "2021-04-15", filing: url("828916", "0001140361-21-022328", "nt10025004x5_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Taubman Centers", acquirer: "Simon Property Group", announced: "2020-11-15", filing: url("890319", "0001140361-20-027354", "nt10017059x2_defm14a.htm"), reason: `${RANGES_ONLY} Its 5.7% cap rate is the GGP deal's, quoted as a precedent.` },
  { target: "Front Yard Residential", acquirer: "Pretium and Ares", announced: "2020-10-19", filing: url("1555039", "0001193125-20-312319", "d77156ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Chesapeake Lodging Trust", acquirer: "Park Hotels & Resorts", announced: "2019-05-06", filing: url("1473078", "0001193125-19-204132", "d741632ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "TIER REIT", acquirer: "Cousins Properties", announced: "2019-03-25", filing: url("1176373", "0001047469-19-002945", "a2238756zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Select Income REIT", acquirer: "Government Properties Income Trust", announced: "2018-09-14", filing: url("1537667", "0001047469-18-007290", "a2237156zdefm14a.htm"), reason: "The adviser's deal multiples are for SIR excluding its ILPT stake, which was distributed separately; they do not describe the price paid for SIR as a whole." },
  { target: "LaSalle Hotel Properties", acquirer: "Pebblebrook Hotel Trust", announced: "2018-09-06", filing: url("1053532", "0001047469-18-006913", "a2237003zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Education Realty Trust", acquirer: "Greystar", announced: "2018-06-25", filing: url("1302343", "0001140361-18-036197", "s002356x3_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Gramercy Property Trust", acquirer: "Blackstone", announced: "2018-05-07", filing: url("1297587", "0001047469-18-004781", "a2236133zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "DCT Industrial Trust", acquirer: "Prologis", announced: "2018-04-30", filing: url("1170991", "0001047469-18-004973", "a2236219zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Starwood Waypoint Homes", acquirer: "Invitation Homes", announced: "2017-08-10", filing: url("1579471", "0001193125-17-310310", "d398351ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Monogram Residential Trust", acquirer: "Greystar", announced: "2017-07-05", filing: url("1384710", "0001047469-17-005183", "a2232941zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "FelCor Lodging Trust", acquirer: "RLJ Lodging Trust", announced: "2017-04-24", filing: url("923603", "0001047469-17-004631", "a2232712zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Equity One", acquirer: "Regency Centers", announced: "2016-11-14", filing: url("1042810", "0001193125-17-016567", "d334039ddefm14a.htm"), reason: RANGES_ONLY },
  {
    target: "Post Properties",
    acquirer: "Mid-America Apartment Communities",
    announced: "2016-08-15",
    filing: url("912595", "0001193125-16-727710", "d241377d424b3.htm"),
    reason: `Full-text search finds no DEFM14A filed by Post; the joint proxy is MAA's 424B3. ${RANGES_ONLY}`,
  },
  { target: "Rouse Properties", acquirer: "Brookfield Property Partners", announced: "2016-02-25", filing: url("1528558", "0001047469-16-013438", "a2228671zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "American Residential Properties", acquirer: "American Homes 4 Rent", announced: "2015-12-03", filing: url("1548981", "0001047469-16-009802", "a2227166zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Inland Real Estate Corporation", acquirer: "DRA Advisors", announced: "2015-12-15", filing: url("923284", "0001047469-16-010221", "a2227291zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Strategic Hotels & Resorts", acquirer: "Blackstone", announced: "2015-09-08", filing: url("1057436", "0001193125-15-347268", "d32751ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Gramercy Property Trust (2015)", acquirer: "Chambers Street Properties", announced: "2015-07-01", filing: url("1287701", "0001047469-15-008087", "a2226369zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Home Properties", acquirer: "Lone Star Funds", announced: "2015-06-22", filing: url("923118", "0001047469-15-007012", "a2225732zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Excel Trust", acquirer: "Blackstone", announced: "2015-04-10", filing: url("1478950", "0001193125-15-209356", "d924928ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Simply Self Storage", acquirer: "Public Storage", announced: "2019-07-25", reason: "A private company: no merger proxy or S-4 with an adviser's analysis." },
  { target: "CoreSite Realty", acquirer: "American Tower", announced: "2021-11-15", reason: "Full-text search finds no DEFM14A filed by CoreSite with the deal's analysis." },
];

/** A filing's text as the quotes are copied from it: the shared plain-text reading, with footnote marks (superscript digits) as spaces. */
export const reitFilingText = (html: string): string => plain(html.replace(/&sup[123];|&#17[89];|&#185;/gi, " "));

/** Every figure stated in a quote: "5.73 %" is 5.73, "(13.3 )%" is -13.3, "$21,180 million" is 21,180,000,000. */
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
    case "capRate":
      return near(value * 100, 0.005);
    case "priceToFfo":
      return near(value, 0.05);
    case "priceToNav":
      return near((value - 1) * 100, 0.05);
    case "equityValue":
      return near(value, Math.max(1, value * 0.0005));
    case "sharesOutstanding":
      return near(value, 0.5);
    default:
      return false;
  }
}

/** The income or earnings a quote is on: trailing (or in place), or forward (an estimate year, the next twelve months); null if it does not say. */
export const basisOf = (words: string): Basis | null =>
  /\bLTM\b|last twelve months|trailing|in-place|in place/i.test(words)
    ? "ltm"
    : /\b20\d\dE?\b|\bNTM\b|next (?:twelve|12) months|forward|Next Year/i.test(words)
      ? "forward"
      : null;

/** The equity value recorded for a candidate: the adviser's, or the price per share times the shares the filing states. */
export const equityOf = (candidate: ReitCandidate): { value: number; derived: boolean } | null => {
  if (!candidate.equity) return null;
  if ("value" in candidate.equity) return { value: candidate.equity.value, derived: false };
  return { value: Math.round(candidate.price.perShare * candidate.equity.shares), derived: true };
};

interface Hit {
  _id: string;
  _source: { ciks?: string[]; file_date?: string; form?: string };
}

/** Confirms with EDGAR full-text search that the filing is the target's own proxy, as recorded. */
async function confirmFiling(client: Pick<EdgarClient, "getJson">, candidate: ReitCandidate): Promise<void> {
  const { cik, accession, form, filed } = candidate.filing;
  const query = new URLSearchParams({ q: '"merger agreement"', ciks: cik, forms: form, dateRange: "custom", startdt: filed, enddt: filed });
  const body = await client.getJson<{ hits: { hits: Hit[] } }>(`https://efts.sec.gov/LATEST/search-index?${query}`, FOREVER);
  const hit = body.hits.hits.find((entry) => entry._id.startsWith(`${accession}:`));
  if (!hit) throw new Error(`full-text search finds no ${form} ${accession} filed by CIK ${cik} on ${filed}`);
  if (hit._source.form !== form || hit._source.file_date !== filed) throw new Error(`the filing is a ${hit._source.form} filed ${hit._source.file_date}`);
  if (!(hit._source.ciks ?? []).includes(cik)) throw new Error(`the filing is not filed by CIK ${cik}`);
}

/** The deal as the library keeps it, or the reason it fails, from the filing's text. */
export function checkCandidate(candidate: ReitCandidate, text: string): KindDeal {
  const quotes: KindDealQuote[] = [];
  const multiples: Record<string, number> = {};
  const basis: Record<string, Basis> = {};
  const has = (label: string, words: string): void => {
    if (!text.includes(words)) throw new Error(`the filing does not carry the ${label} words "${words.slice(0, 80)}"`);
  };
  const add = (metric: string, words: string): void => {
    if (!quotes.some((quote) => quote.metric === metric && quote.words === words)) quotes.push({ metric, words });
  };
  has("price", candidate.price.words);
  if (!statedFigures(candidate.price.words).some((figure) => Math.abs(figure - candidate.price.perShare) < 0.005)) throw new Error("the price words do not state the price");
  add("pricePerShare", candidate.price.words);
  const equity = equityOf(candidate);
  if (candidate.equity && "value" in candidate.equity) {
    has("equity value", candidate.equity.words);
    if (!quoteStates("equityValue", candidate.equity.value, candidate.equity.words)) throw new Error(`the equity value words do not state ${candidate.equity.value}`);
    add("equityValue", candidate.equity.words);
  } else if (candidate.equity) {
    has("share count", candidate.equity.words);
    if (!quoteStates("sharesOutstanding", candidate.equity.shares, candidate.equity.words)) throw new Error(`the share count words do not state ${candidate.equity.shares}`);
    add("sharesOutstanding", candidate.equity.words);
  }
  for (const multiple of candidate.multiples) {
    if (!REIT_METRICS.includes(multiple.metric)) throw new Error(`unknown multiple ${multiple.metric}`);
    has(multiple.metric, multiple.words);
    if (!quoteStates(multiple.metric, multiple.value, multiple.words)) throw new Error(`the ${multiple.metric} words do not state ${multiple.value}`);
    if (multiple.context) has(`${multiple.metric} context`, multiple.context);
    if (multiple.metric === "capRate" || multiple.metric === "priceToFfo") {
      const stated = basisOf(`${multiple.words} ${multiple.context ?? ""}`);
      if (stated === null) throw new Error(`the ${multiple.metric} words do not say whether the base is trailing or forward`);
      if (multiple.basis !== stated) throw new Error(`the ${multiple.metric} words read as ${stated}, recorded as ${multiple.basis ?? "none"}`);
      basis[multiple.metric] = stated;
    }
    add(multiple.metric, multiple.words);
    if (multiple.context) add(multiple.metric, multiple.context);
    multiples[multiple.metric] = multiple.value;
  }
  if (multiples.capRate === undefined && multiples.priceToFfo === undefined) throw new Error("neither a cap rate nor a price-to-FFO multiple");
  if (candidate.announced < "2015-01-01") throw new Error("announced before 2015");
  if (equity && equity.value < 1e9) throw new Error("equity value under $1 billion");
  return {
    id: `reit-${candidate.filing.cik}-${candidate.announced}`,
    kind: "reit",
    target: candidate.target,
    targetTicker: candidate.targetTicker,
    acquirer: candidate.acquirer,
    announced: candidate.announced,
    filing: candidate.filing,
    equityValue: equity?.value ?? null,
    ...(equity?.derived ? { equityValueDerived: true } : {}),
    multiples,
    ...(Object.keys(basis).length > 0 ? { basis } : {}),
    quotes,
  };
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
      const text = reitFilingText(await client.getText(candidate.filing.url, FOREVER));
      const deal = checkCandidate(candidate, text);
      deals.push(deal);
      const figure = (id: string, scale = 1, unit = "x"): string => (deal.multiples[id] === undefined ? "n/a" : `${(deal.multiples[id]! * scale).toFixed(2)}${unit}`);
      console.log(`kept  ${label.padEnd(58)} cap ${figure("capRate", 100, "%").padStart(6)}  P/FFO ${figure("priceToFfo").padStart(6)}  P/NAV ${figure("priceToNav").padStart(6)}`);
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
        "Listed US REIT mergers and take-privates from 2015 on, over $1 billion of equity, proposed from EDGAR full-text search. A deal is kept when the target's own merger proxy (DEFM14A) states the price and a financial adviser's analysis in it states the deal's own cap rate or FFO multiple; every quote is checked by code to be in the filing's text and to state the recorded figure, and each cap rate and FFO multiple carries words that say whether its income is forward or trailing. Where the adviser states no aggregate, the equity value is the price per share times the common shares the filing states (equityValueDerived).",
      kept: deals.map((deal) => {
        const candidate = byTarget.get(deal.target)!;
        return { ...deal, adviser: candidate.adviser, pricePerShare: candidate.price.perShare, priceWords: candidate.price.words, note: candidate.note ?? null };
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
