/**
 * Builds the precedent transactions library in src/data/precedents/library.json
 * from SEC filings alone.
 *
 * For each candidate deal below (target, buyer, announcement date, price per
 * share: the cash price, or for a stock or mixed deal the value per share the
 * announcement states), the script:
 *   1. finds the announcement press release with EDGAR full-text search, by the
 *      exact price ("$95.00 per share") filed within days of the date, and
 *      keeps the deal only if a filing by the target itself carries that price;
 *   2. finds the merger proxy (or, for a tender offer, the target's response to
 *      it) and reads the deal's last-twelve-months EBITDA multiple as the
 *      target's financial adviser states it, keeping the words it is stated in;
 *   3. reads the premium over the one-day unaffected share price from the
 *      release or the proxy; a premium over an average or a 52-week high is
 *      not used;
 *   4. rebuilds the target's statements from its XBRL facts as they stood on
 *      the announcement date (nothing filed later is used), with the app's own
 *      mapping, and takes the last twelve months' revenue and EBITDA (adjusted
 *      for the one-off items the target filed) and its net debt;
 *   5. prices the equity at the offer, with options and share awards counted by
 *      the treasury method at the offer price. Where the proxy states no EBITDA
 *      multiple, EBITDA is the filed figure plus stock-based compensation, the
 *      adjusted basis proxies use.
 *
 *   6. leaves the deal out when the target bought a business inside those last twelve months for more than
 *      ACQUISITION_SHARE_LIMIT of the deal's enterprise value, unless the proxy states the deal's own multiple
 *      (acquisitionScreen): its enterprise value then holds the acquired business whole, its EBITDA only the months
 *      it was owned.
 *
 *   npm run precedents:capture
 *   npm run precedents:capture -- --screen    run the acquisition screen over the saved library (nothing is written)
 *
 * Needs SEC_CONTACT_EMAIL in .env.local.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCompanyFinancials, type CompanyFactsJson, type RawFact } from "../src/data/mapping/build";
import { toHistoricalFinancials } from "../src/data/model";
import { EdgarClient, EdgarNotFoundError } from "../src/data/providers/edgar/client";
import { industryGroupForSic, sectorForSic } from "../src/data/precedents/sectors";
import type { LibraryDeal, PrecedentLibrary } from "../src/data/precedents/types";
import { isTransportError, mayWrite, savedDeals } from "./precedents/guard";
import { filedPeerFigures } from "../src/workspace/peers";
import { periodLabel } from "../src/workspace/tables/statements";

const PATH = fileURLToPath(new URL("../src/data/precedents/library.json", import.meta.url));

interface Candidate {
  /** A word or two of the target's name, matched against the filer's name. */
  target: string;
  acquirer: string;
  announced: string;
  price: number;
  /** What the filer's name is matched against, where the target's usual name is not how the SEC spells it ("W R GRACE"). */
  match?: string;
  /** Cash unless set. */
  consideration?: "stock" | "mixed";
  /**
   * Diluted shares in millions, where the filed count does not cover the shares the offer is for (a company with a
   * second class of units, say): equity value as the release states it, over the offer price.
   */
  dilutedShares?: number;
}

// Offers for US-listed companies that file US GAAP statements, 2015 to 2025: cash unless marked.
// Every one is checked against the SEC before it is kept; one that fails is dropped and reported.
// Twitter (2022) is left out: its notes are tagged in a way the mapping does not read, so its debt would be missed.
export const CANDIDATES: Candidate[] = [
  // Software and technology
  { target: "Activision Blizzard", acquirer: "Microsoft", announced: "2022-01-18", price: 95 },
  { target: "Splunk", acquirer: "Cisco", announced: "2023-09-21", price: 157 },
  { target: "Juniper Networks", acquirer: "Hewlett Packard Enterprise", announced: "2024-01-09", price: 40 },
  // Not used: Citrix / Vista Equity Partners and Evergreen Coast Capital (2022-01-31, $104). The target paid 2,022.3m for businesses in its last twelve months (LTM Sep 2021), 12.8% of the 15,832.3m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Nuance", acquirer: "Microsoft", announced: "2021-04-12", price: 56 },
  { target: "Zendesk", acquirer: "Hellman & Friedman and Permira", announced: "2022-06-24", price: 77.5 },
  { target: "Anaplan", acquirer: "Thoma Bravo", announced: "2022-03-21", price: 66 },
  { target: "Mandiant", acquirer: "Google", announced: "2022-03-08", price: 23 },
  { target: "SailPoint", acquirer: "Thoma Bravo", announced: "2022-04-11", price: 65.25 },
  { target: "Qualtrics", acquirer: "Silver Lake and CPP Investments", announced: "2023-03-13", price: 18.15 },
  { target: "New Relic", acquirer: "Francisco Partners and TPG", announced: "2023-07-31", price: 87 },
  // Not used: Instructure / KKR (2024-07-25, $23.6). The target paid 821.7m for businesses in its last twelve months (LTM Mar 2024), 18.2% of the 4,517.1m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Smartsheet", acquirer: "Blackstone and Vista Equity Partners", announced: "2024-09-24", price: 56.5 },
  { target: "HashiCorp", acquirer: "IBM", announced: "2024-04-24", price: 35 },
  { target: "Squarespace", acquirer: "Permira", announced: "2024-05-13", price: 44 },
  { target: "Envestnet", acquirer: "Bain Capital", announced: "2024-07-11", price: 63.15 },
  { target: "Alteryx", acquirer: "Clearlake Capital and Insight Partners", announced: "2023-12-18", price: 48.25 },
  { target: "National Instruments", acquirer: "Emerson", announced: "2023-04-12", price: 60 },
  { target: "Perficient", acquirer: "EQT", announced: "2024-05-06", price: 76 },
  { target: "PowerSchool", acquirer: "Bain Capital", announced: "2024-06-07", price: 22.8 },
  { target: "Duck Creek", acquirer: "Vista Equity Partners", announced: "2023-01-09", price: 19 },
  { target: "Cvent", acquirer: "Blackstone", announced: "2023-03-14", price: 8.5 },
  { target: "KnowBe4", acquirer: "Vista Equity Partners", announced: "2022-10-12", price: 24.9 },
  { target: "Sumo Logic", acquirer: "Francisco Partners", announced: "2023-02-09", price: 12.05 },
  { target: "ForgeRock", acquirer: "Thoma Bravo", announced: "2022-10-11", price: 23.25 },
  { target: "Coupa", acquirer: "Thoma Bravo", announced: "2022-12-12", price: 81 },
  { target: "Avalara", acquirer: "Vista Equity Partners", announced: "2022-08-08", price: 93.5 },
  { target: "Zuora", acquirer: "Silver Lake", announced: "2024-10-17", price: 10 },
  { target: "Altair", acquirer: "Siemens", announced: "2024-10-30", price: 113 },
  { target: "Momentive", acquirer: "STG", announced: "2023-03-13", price: 9.46 },
  // Healthcare
  { target: "Horizon Therapeutics", acquirer: "Amgen", announced: "2022-12-12", price: 116.5 },
  { target: "Seagen", acquirer: "Pfizer", announced: "2023-03-13", price: 229 },
  { target: "Shockwave", acquirer: "Johnson & Johnson", announced: "2024-04-05", price: 335 },
  { target: "Abiomed", acquirer: "Johnson & Johnson", announced: "2022-11-01", price: 380 },
  { target: "Signify Health", acquirer: "CVS Health", announced: "2022-09-05", price: 30.5 },
  { target: "Oak Street Health", acquirer: "CVS Health", announced: "2023-02-08", price: 39 },
  { target: "Syneos", acquirer: "Elliott, Patient Square and Veritas", announced: "2023-05-10", price: 43 },
  { target: "Catalent", acquirer: "Novo Holdings", announced: "2024-02-05", price: 63.5 },
  { target: "Hill-Rom", acquirer: "Baxter", announced: "2021-09-02", price: 156 },
  { target: "Natus", acquirer: "ArchiMed", announced: "2022-04-18", price: 33.5 },
  { target: "R1 RCM", acquirer: "TowerBrook and CD&R", announced: "2024-08-01", price: 14.3 },
  { target: "Agiliti", acquirer: "THL", announced: "2024-02-26", price: 10 },
  { target: "Amedisys", acquirer: "UnitedHealth Group", announced: "2023-06-26", price: 101 },
  { target: "Cerner", acquirer: "Oracle", announced: "2021-12-20", price: 95 },
  { target: "Axonics", acquirer: "Boston Scientific", announced: "2024-01-08", price: 71 },
  { target: "Silk Road Medical", acquirer: "Boston Scientific", announced: "2024-06-18", price: 27.5 },
  { target: "LHC Group", acquirer: "UnitedHealth Group", announced: "2022-03-29", price: 170 },
  { target: "Tivity Health", acquirer: "Stone Point Capital", announced: "2022-04-06", price: 32.5 },
  { target: "Covetrus", acquirer: "Clayton, Dubilier & Rice and TPG", announced: "2022-05-24", price: 21 },
  { target: "Apria", acquirer: "Owens & Minor", announced: "2022-01-10", price: 37.5 },
  { target: "Hanger", acquirer: "Patient Square Capital", announced: "2022-07-21", price: 18.75 },
  { target: "Magellan Health", acquirer: "Centene", announced: "2021-01-04", price: 95 },
  { target: "Patterson", acquirer: "Patient Square Capital", announced: "2024-12-11", price: 31.35 },
  { target: "Sharecare", acquirer: "Altaris", announced: "2024-06-21", price: 1.43 },
  // Consumer
  { target: "Kellanova", acquirer: "Mars", announced: "2024-08-14", price: 83.5 },
  { target: "Tiffany", acquirer: "LVMH", announced: "2019-11-25", price: 135 },
  { target: "Sanderson Farms", acquirer: "Cargill and Continental Grain", announced: "2021-08-09", price: 203 },
  { target: "Sovos", acquirer: "Campbell Soup", announced: "2023-08-07", price: 23 },
  { target: "Chuy", acquirer: "Darden Restaurants", announced: "2024-07-17", price: 37.5 },
  { target: "Skechers", acquirer: "3G Capital", announced: "2025-05-05", price: 63 },
  { target: "Weber", acquirer: "BDT Capital Partners", announced: "2022-12-12", price: 8.05 },
  // Industrials, materials and transport
  { target: "United States Steel", acquirer: "Nippon Steel", announced: "2023-12-18", price: 55 },
  { target: "Welbilt", acquirer: "Ali Group", announced: "2021-07-14", price: 24 },
  { target: "Atlas Air", acquirer: "Apollo, J.F. Lehman and Hill City", announced: "2022-08-04", price: 102.5 },
  { target: "Univar", acquirer: "Apollo", announced: "2023-03-14", price: 36.15 },
  { target: "Arconic", acquirer: "Apollo", announced: "2023-05-04", price: 30 },
  { target: "Encore Wire", acquirer: "Prysmian", announced: "2024-04-15", price: 290 },
  { target: "Hawaiian Holdings", acquirer: "Alaska Air Group", announced: "2023-12-03", price: 18 },
  { target: "Stericycle", acquirer: "WM", announced: "2024-06-03", price: 62 },
  { target: "Air Transport Services", acquirer: "Stonepeak", announced: "2024-11-04", price: 22.5 },
  { target: "Aerojet Rocketdyne", acquirer: "L3Harris", announced: "2022-12-18", price: 58 },
  { target: "Maxar", acquirer: "Advent International", announced: "2022-12-16", price: 53 },
  // Not used: Heritage-Crystal Clean / J.F. Lehman (2023-07-19, $45.5). The target paid 156.9m for businesses in its last twelve months (LTM Mar 2023), 13.1% of the 1,193.2m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Kaman", acquirer: "Arcline", announced: "2024-01-19", price: 46 },
  { target: "Triumph Group", acquirer: "Warburg Pincus and Berkshire Partners", announced: "2025-02-03", price: 26 },  // Software and technology, 2015 to 2025
  { target: "Red Hat", acquirer: "IBM", announced: "2018-10-28", price: 190 },
  { target: "LinkedIn", acquirer: "Microsoft", announced: "2016-06-13", price: 196 },
  { target: "Ellie Mae", acquirer: "Thoma Bravo", announced: "2019-02-12", price: 99 },
  { target: "Ultimate Software", acquirer: "Hellman & Friedman", announced: "2019-02-04", price: 331.5 },
  { target: "Cypress Semiconductor", acquirer: "Infineon", announced: "2019-06-03", price: 23.85 },
  { target: "Mellanox", acquirer: "Nvidia", announced: "2019-03-11", price: 125 },
  { target: "Fitbit", acquirer: "Google", announced: "2019-11-01", price: 7.35 },
  { target: "LogMeIn", acquirer: "Francisco Partners and Evergreen Coast Capital", announced: "2019-12-17", price: 86.05 },
  { target: "Instructure", acquirer: "Thoma Bravo", announced: "2019-12-04", price: 47.6 },
  // Not used: Carbonite / OpenText (2019-11-11, $23). The target paid 622.0m for businesses in its last twelve months (LTM Dec 2018), 47.1% of the 1,321.1m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Forescout", acquirer: "Advent International", announced: "2019-10-21", price: 33 },
  { target: "Tech Data", acquirer: "Apollo", announced: "2019-11-13", price: 130 },
  { target: "Presidio", acquirer: "BC Partners", announced: "2019-08-15", price: 16.6 },
  { target: "Medidata", acquirer: "Dassault Systemes", announced: "2019-06-12", price: 92.25 },
  { target: "Athenahealth", acquirer: "Veritas Capital and Elliott", announced: "2018-11-12", price: 135 },
  { target: "MINDBODY", acquirer: "Vista Equity Partners", announced: "2018-12-24", price: 36.5 },
  { target: "Apptio", acquirer: "Vista Equity Partners", announced: "2018-11-11", price: 38 },
  { target: "Imperva", acquirer: "Thoma Bravo", announced: "2018-10-10", price: 55.75 },
  { target: "CA, Inc", acquirer: "Broadcom", announced: "2018-07-11", price: 44.5 },
  { target: "Syntel", acquirer: "Atos", announced: "2018-07-22", price: 41 },
  { target: "Callidus", acquirer: "SAP", announced: "2018-01-30", price: 36 },
  { target: "Integrated Device Technology", acquirer: "Renesas", announced: "2018-09-11", price: 49 },
  { target: "Microsemi", acquirer: "Microchip", announced: "2018-03-01", price: 68.78 },
  { target: "Barracuda", acquirer: "Thoma Bravo", announced: "2017-11-27", price: 27.55 },
  { target: "Gigamon", acquirer: "Elliott", announced: "2017-10-26", price: 38.5 },
  { target: "Xactly", acquirer: "Vista Equity Partners", announced: "2017-05-30", price: 15.65 },
  { target: "Bazaarvoice", acquirer: "Marlin Equity Partners", announced: "2017-11-27", price: 5.5 },
  { target: "Ixia", acquirer: "Keysight", announced: "2017-01-30", price: 19.65 },
  { target: "Exar", acquirer: "MaxLinear", announced: "2017-03-29", price: 13 },
  { target: "NetSuite", acquirer: "Oracle", announced: "2016-07-28", price: 109 },
  { target: "Demandware", acquirer: "Salesforce", announced: "2016-06-01", price: 75 },
  { target: "Marketo", acquirer: "Vista Equity Partners", announced: "2016-05-31", price: 35.25 },
  { target: "Cvent", acquirer: "Vista Equity Partners", announced: "2016-04-18", price: 36 },
  { target: "Qlik", acquirer: "Thoma Bravo", announced: "2016-06-02", price: 30.5 },
  { target: "Imprivata", acquirer: "Thoma Bravo", announced: "2016-07-13", price: 19.25 },
  { target: "Infoblox", acquirer: "Vista Equity Partners", announced: "2016-09-19", price: 26.5 },
  { target: "Neustar", acquirer: "Golden Gate Capital", announced: "2016-12-14", price: 33.5 },
  { target: "Riverbed", acquirer: "Thoma Bravo", announced: "2016-12-15", price: 47.5 },
  { target: "Polycom", acquirer: "Siris Capital", announced: "2016-07-08", price: 12.5 },
  // Not used: Brocade / Broadcom (2016-11-02, $12.75). The target paid 564.9m for businesses in its last twelve months (LTM Jul 2016), 10.2% of the 5,554.0m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Intersil", acquirer: "Renesas", announced: "2016-02-24", price: 22.5 },
  { target: "Fairchild", acquirer: "ON Semiconductor", announced: "2015-11-18", price: 20 },
  { target: "Newport", acquirer: "MKS Instruments", announced: "2016-02-23", price: 23 },
  { target: "Rofin-Sinar", acquirer: "Coherent", announced: "2016-03-16", price: 32.5 },
  { target: "Electro Scientific", acquirer: "MKS Instruments", announced: "2018-10-30", price: 30 },
  { target: "Electronics for Imaging", acquirer: "Siris Capital", announced: "2019-04-15", price: 37 },
  { target: "Acacia Communications", acquirer: "Cisco", announced: "2019-07-09", price: 70 },
  { target: "Virtusa", acquirer: "Baring Private Equity Asia", announced: "2020-09-09", price: 51.35 },
  { target: "Pluralsight", acquirer: "Vista Equity Partners", announced: "2020-12-13", price: 20.26 },
  { target: "Endurance International", acquirer: "Clearlake Capital", announced: "2020-11-02", price: 9.5 },
  { target: "RealPage", acquirer: "Thoma Bravo", announced: "2020-12-21", price: 88.75 },
  { target: "CoreLogic", acquirer: "Stone Point Capital and Insight Partners", announced: "2021-02-04", price: 80 },
  { target: "Proofpoint", acquirer: "Thoma Bravo", announced: "2021-04-26", price: 176 },
  { target: "Cloudera", acquirer: "KKR and Clayton, Dubilier & Rice", announced: "2021-06-01", price: 16 },
  { target: "QAD", acquirer: "Thoma Bravo", announced: "2021-06-28", price: 87.5 },
  { target: "Medallia", acquirer: "Thoma Bravo", announced: "2021-07-26", price: 34 },
  // Not used: Cornerstone OnDemand / Clearlake Capital (2021-08-05, $57.5). The target paid 1,276.9m for businesses in its last twelve months (LTM Mar 2021), 26.6% of the 4,794.2m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Inovalon", acquirer: "Nordic Capital", announced: "2021-08-19", price: 41 },
  // The filed diluted count is Class A only; the release values the equity at about $12 billion, so 12,000 / 26.
  { target: "McAfee", acquirer: "Advent International", announced: "2021-11-08", price: 26, dilutedShares: 461.54 },
  { target: "Zix", acquirer: "OpenText", announced: "2021-11-08", price: 8.5 },
  { target: "Mimecast", acquirer: "Permira", announced: "2021-12-07", price: 80 },
  { target: "Bottomline", acquirer: "Thoma Bravo", announced: "2021-12-17", price: 57 },
  { target: "Vonage", acquirer: "Ericsson", announced: "2021-11-22", price: 21 },
  { target: "Rogers Corp", acquirer: "DuPont", announced: "2021-11-02", price: 277 },
  { target: "NeoPhotonics", acquirer: "Lumentum", announced: "2021-11-04", price: 16 },
  { target: "Datto", acquirer: "Kaseya", announced: "2022-04-11", price: 35.5 },
  { target: "Switch", acquirer: "DigitalBridge", announced: "2022-05-11", price: 34.25 },
  { target: "Plantronics", acquirer: "HP", announced: "2022-03-28", price: 40 },
  { target: "Ping Identity", acquirer: "Thoma Bravo", announced: "2022-08-03", price: 28.5 },
  { target: "ChannelAdvisor", acquirer: "CommerceHub", announced: "2022-09-06", price: 23.1 },
  { target: "UserTesting", acquirer: "Thoma Bravo", announced: "2022-10-27", price: 7.5 },
  { target: "EngageSmart", acquirer: "Vista Equity Partners", announced: "2023-10-23", price: 23 },
  { target: "Avid Technology", acquirer: "STG", announced: "2023-08-09", price: 27.05 },
  { target: "Model N", acquirer: "Vista Equity Partners", announced: "2024-04-08", price: 30 },
  { target: "Paycor", acquirer: "Paychex", announced: "2025-01-07", price: 22.5 },
  { target: "SolarWinds", acquirer: "Turn/River Capital", announced: "2025-02-07", price: 18.5 },
  { target: "Couchbase", acquirer: "Haveli Investments", announced: "2025-06-20", price: 24.5 },
  { target: "Olo", acquirer: "Thoma Bravo", announced: "2025-07-03", price: 10.25 },
  { target: "Dayforce", acquirer: "Thoma Bravo", announced: "2025-08-21", price: 70 },
  { target: "Verint", acquirer: "Thoma Bravo", announced: "2025-08-25", price: 20.5 },
  { target: "Infinera", acquirer: "Nokia", announced: "2024-06-27", price: 6.65 },
  { target: "Black Knight", acquirer: "Intercontinental Exchange", announced: "2022-05-04", price: 85, consideration: "mixed" },
  { target: "ANSYS", acquirer: "Synopsys", announced: "2024-01-16", price: 390.19, consideration: "mixed" },
  // Healthcare, 2015 to 2025
  { target: "Varian", acquirer: "Siemens Healthineers", announced: "2020-08-02", price: 177.5 },
  { target: "Wright Medical", acquirer: "Stryker", announced: "2019-11-04", price: 30.75 },
  { target: "K2M", acquirer: "Stryker", announced: "2018-08-30", price: 27.5 },
  { target: "NxStage", acquirer: "Fresenius Medical Care", announced: "2017-08-07", price: 30 },
  { target: "Kindred Healthcare", acquirer: "Humana, TPG and Welsh Carson", announced: "2017-12-19", price: 9 },
  { target: "Envision Healthcare", acquirer: "KKR", announced: "2018-06-11", price: 46 },
  { target: "LifePoint", acquirer: "Apollo", announced: "2018-07-23", price: 65 },
  { target: "Change Healthcare", acquirer: "UnitedHealth Group", announced: "2021-01-06", price: 25.75 },
  { target: "HMS Holdings", acquirer: "Veritas Capital", announced: "2021-01-07", price: 37 },
  { target: "Civitas Solutions", acquirer: "Centerbridge Partners", announced: "2018-12-19", price: 17.75 },
  { target: "Air Methods", acquirer: "American Securities", announced: "2017-03-14", price: 43 },
  { target: "Akorn", acquirer: "Fresenius Kabi", announced: "2017-04-24", price: 34 },
  { target: "Parexel", acquirer: "Pamplona Capital", announced: "2017-06-20", price: 88.1 },
  { target: "PPD", acquirer: "Thermo Fisher", announced: "2021-04-15", price: 47.5 },
  // Not used: Cambrex / Permira (2019-08-07, $60). The target paid 672.7m for businesses in its last twelve months (LTM Mar 2019), 27.1% of the 2,486.4m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Albany Molecular", acquirer: "Carlyle and GTCR", announced: "2017-06-06", price: 21.75 },
  { target: "Patheon", acquirer: "Thermo Fisher", announced: "2017-05-15", price: 35 },
  { target: "1Life Healthcare", acquirer: "Amazon", announced: "2022-07-21", price: 18 },
  { target: "NextGen Healthcare", acquirer: "Thoma Bravo", announced: "2023-09-06", price: 23.95 },
  { target: "Vocera", acquirer: "Stryker", announced: "2022-01-06", price: 79.25 },
  { target: "Cardiovascular Systems", acquirer: "Abbott", announced: "2023-02-09", price: 20 },
  { target: "Intersect ENT", acquirer: "Medtronic", announced: "2021-08-06", price: 28.25 },
  { target: "Heska", acquirer: "Mars", announced: "2023-04-03", price: 120 },
  { target: "Inari Medical", acquirer: "Stryker", announced: "2025-01-06", price: 80 },
  { target: "Surmodics", acquirer: "GTCR", announced: "2024-05-29", price: 43 },
  { target: "PetIQ", acquirer: "Bansk Group", announced: "2024-08-07", price: 31 },
  { target: "Spark Therapeutics", acquirer: "Roche", announced: "2019-02-25", price: 114.5 },
  { target: "Array BioPharma", acquirer: "Pfizer", announced: "2019-06-17", price: 48 },
  { target: "Medicines Co", acquirer: "Novartis", announced: "2019-11-24", price: 85 },
  { target: "Immunomedics", acquirer: "Gilead", announced: "2020-09-13", price: 88 },
  { target: "Arena Pharmaceuticals", acquirer: "Pfizer", announced: "2021-12-13", price: 100 },
  { target: "Global Blood Therapeutics", acquirer: "Pfizer", announced: "2022-08-08", price: 68.5 },
  { target: "ChemoCentryx", acquirer: "Amgen", announced: "2022-08-04", price: 52 },
  { target: "Myovant", acquirer: "Sumitomo Pharma", announced: "2022-10-23", price: 27 },
  { target: "Reata", acquirer: "Biogen", announced: "2023-07-28", price: 172.5 },
  { target: "ImmunoGen", acquirer: "AbbVie", announced: "2023-11-30", price: 31.26 },
  { target: "Intra-Cellular", acquirer: "Johnson & Johnson", announced: "2025-01-13", price: 132 },
  { target: "SpringWorks", acquirer: "Merck KGaA", announced: "2025-04-28", price: 47 },
  { target: "Deciphera", acquirer: "Ono Pharmaceutical", announced: "2024-04-29", price: 25.6 },
  { target: "Allergan", acquirer: "AbbVie", announced: "2019-06-25", price: 188.24, consideration: "mixed" },
  // Not used: WellCare / Centene (2019-03-27, $305.39). The target paid 2,142.9m for businesses in its last twelve months (LTM Dec 2018), 17.7% of the 12,097.1m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Aetna", acquirer: "CVS Health", announced: "2017-12-03", price: 207, consideration: "mixed" },
  { target: "Express Scripts", acquirer: "Cigna", announced: "2018-03-08", price: 96.03, consideration: "mixed" },
  // Consumer, 2015 to 2025
  { target: "Whole Foods", acquirer: "Amazon", announced: "2017-06-16", price: 42 },
  { target: "Panera", acquirer: "JAB Holding", announced: "2017-04-05", price: 315 },
  { target: "Buffalo Wild Wings", acquirer: "Arby's", announced: "2017-11-28", price: 157 },
  { target: "Sonic Corp", acquirer: "Inspire Brands", announced: "2018-09-25", price: 43.5 },
  { target: "Bojangles", acquirer: "Durational Capital and TriArtisan", announced: "2019-07-24", price: 16.1 },
  // Not used: Del Frisco / L Catterton (2019-06-24, $8). The target paid 325.2m for businesses in its last twelve months (LTM Mar 2019), 54.0% of the 602.2m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Papa Murphy", acquirer: "MTY Food Group", announced: "2019-04-11", price: 6.45 },
  { target: "Zoe's Kitchen", acquirer: "Cava", announced: "2018-08-17", price: 12.75 },
  { target: "Del Taco", acquirer: "Jack in the Box", announced: "2021-12-06", price: 12.51 },
  { target: "Ruth's Hospitality", acquirer: "Darden Restaurants", announced: "2023-05-03", price: 21.5 },
  { target: "Fiesta Restaurant", acquirer: "Authentic Restaurant Brands", announced: "2023-08-08", price: 8.5 },
  { target: "Bob Evans", acquirer: "Post Holdings", announced: "2017-09-19", price: 77 },
  { target: "Snyder's-Lance", acquirer: "Campbell Soup", announced: "2017-12-18", price: 50 },
  { target: "Blue Buffalo", acquirer: "General Mills", announced: "2018-02-23", price: 40 },
  { target: "Kate Spade", acquirer: "Coach", announced: "2017-05-08", price: 18.5 },
  { target: "Capri", acquirer: "Tapestry", announced: "2023-08-10", price: 57 },
  { target: "Michaels", acquirer: "Apollo", announced: "2021-03-02", price: 22 },
  { target: "At Home", acquirer: "Hellman & Friedman", announced: "2021-05-06", price: 36 },
  { target: "Vitamin Shoppe", acquirer: "Franchise Group", announced: "2019-08-08", price: 6.5 },
  { target: "Smart & Final", acquirer: "Apollo", announced: "2019-04-16", price: 6.5 },
  // Not used: SpartanNash / C&S Wholesale Grocers (2025-06-23, $26.9). The target paid 235.9m for businesses in its last twelve months (LTM Dec 2024), 26.2% of the 899.5m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Diplomat Pharmacy", acquirer: "UnitedHealth Group", announced: "2019-12-09", price: 4 },
  { target: "Sotheby", acquirer: "BidFair USA", announced: "2019-06-17", price: 57 },
  { target: "Elizabeth Arden", acquirer: "Revlon", announced: "2016-06-16", price: 14 },
  { target: "Blue Apron", acquirer: "Wonder Group", announced: "2023-09-29", price: 13 },
  { target: "ClubCorp", acquirer: "Apollo", announced: "2017-07-10", price: 17.12 },
  { target: "Belmond", acquirer: "LVMH", announced: "2018-12-14", price: 25 },
  { target: "Extended Stay", acquirer: "Blackstone and Starwood Capital", announced: "2021-03-15", price: 19.5 },
  { target: "Bluegreen Vacations", acquirer: "Hilton Grand Vacations", announced: "2023-11-06", price: 75 },
  { target: "Hibbett", acquirer: "JD Sports", announced: "2024-04-23", price: 87.5 },
  { target: "Nordstrom", acquirer: "the Nordstrom family and El Puerto de Liverpool", announced: "2024-12-23", price: 24.25 },
  { target: "Albertsons", acquirer: "Kroger", announced: "2022-10-14", price: 34.1 },
  { target: "Everi", acquirer: "Apollo", announced: "2024-07-26", price: 14.25 },
  { target: "SciPlay", acquirer: "Light & Wonder", announced: "2023-08-07", price: 22.95 },
  { target: "Glu Mobile", acquirer: "Electronic Arts", announced: "2021-02-08", price: 12.5 },
  { target: "Rover Group", acquirer: "Blackstone", announced: "2023-10-02", price: 11 },
  { target: "Hostess", acquirer: "J.M. Smucker", announced: "2023-09-11", price: 34.25, consideration: "mixed" },
  // Industrials, materials, energy and transport, 2015 to 2025
  { target: "Esterline", acquirer: "TransDigm", announced: "2018-10-10", price: 122.5 },
  { target: "KLX", acquirer: "Boeing", announced: "2018-05-01", price: 63 },
  { target: "Orbital ATK", acquirer: "Northrop Grumman", announced: "2017-09-18", price: 134.5 },
  { target: "Cubic", acquirer: "Veritas Capital and Evergreen Coast Capital", announced: "2021-02-08", price: 70 },
  { target: "ManTech", acquirer: "Carlyle", announced: "2022-05-16", price: 96 },
  { target: "Perspecta", acquirer: "Veritas Capital", announced: "2021-01-27", price: 29.35 },
  { target: "KeyW", acquirer: "Jacobs", announced: "2019-04-22", price: 11.25 },
  { target: "PAE", acquirer: "Amentum", announced: "2021-10-25", price: 10.05 },
  { target: "Wesco Aircraft", acquirer: "Platinum Equity", announced: "2019-08-09", price: 11.05 },
  { target: "Spirit AeroSystems", acquirer: "Boeing", announced: "2024-07-01", price: 37.25, consideration: "stock" },
  { target: "Forterra", acquirer: "Quikrete", announced: "2021-02-22", price: 24 },
  { target: "GCP Applied", acquirer: "Saint-Gobain", announced: "2021-12-06", price: 32 },
  { target: "Ferro", acquirer: "Prince International", announced: "2021-05-11", price: 22 },
  { target: "Kraton", acquirer: "DL Chemical", announced: "2021-09-27", price: 46.5 },
  { target: "Innophos", acquirer: "One Rock Capital", announced: "2019-10-21", price: 32 },
  // Not used: W. R. Grace / Standard Industries (2021-04-26, $70). Its 2020 EBITDA as filed is 12% of sales, with
  // one-off charges the XBRL facts do not tag, so the multiple (31x) is not on the adjusted basis; the proxy states none.
  // Not used: Chase Corp / KKR (2023-07-21, $127.5). The target paid 249.6m for businesses in its last twelve months (LTM May 2023), 19.1% of the 1,308.0m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Lydall", acquirer: "Unifrax", announced: "2021-06-21", price: 62.1 },
  // Not used: Calgon Carbon / Kuraray (2017-09-21, $21.5). The target paid 153.6m for businesses in its last twelve months (LTM Jun 2017), 11.7% of the 1,314.4m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "OMNOVA", acquirer: "Synthomer", announced: "2019-07-03", price: 10.15 },
  { target: "Verso", acquirer: "Billerud", announced: "2021-12-20", price: 27 },
  { target: "Domtar", acquirer: "Paper Excellence", announced: "2021-05-11", price: 55.5 },
  { target: "Multi-Color", acquirer: "Platinum Equity", announced: "2019-02-25", price: 50 },
  { target: "Pactiv Evergreen", acquirer: "Novolex", announced: "2024-12-09", price: 18 },
  { target: "Summit Materials", acquirer: "Quikrete", announced: "2025-02-10", price: 52.5 },
  { target: "U.S. Concrete", acquirer: "Vulcan Materials", announced: "2021-06-07", price: 74 },
  { target: "Continental Building Products", acquirer: "Saint-Gobain", announced: "2019-11-12", price: 37 },
  { target: "PGT Innovations", acquirer: "MITER Brands", announced: "2024-01-17", price: 42 },
  { target: "Masonite", acquirer: "Owens Corning", announced: "2024-02-09", price: 133 },
  { target: "Haynes", acquirer: "Acerinox", announced: "2024-02-05", price: 61 },
  { target: "Global Brass", acquirer: "Wieland", announced: "2019-04-10", price: 44 },
  { target: "Navistar", acquirer: "Traton", announced: "2020-11-07", price: 44.5 },
  { target: "Meritor", acquirer: "Cummins", announced: "2022-02-22", price: 36.5 },
  { target: "Tenneco", acquirer: "Apollo", announced: "2022-02-23", price: 20 },
  { target: "Veoneer", acquirer: "SSW Partners", announced: "2021-10-04", price: 37 },
  { target: "Altra Industrial", acquirer: "Regal Rexnord", announced: "2022-10-27", price: 62 },
  { target: "SPX FLOW", acquirer: "Lone Star Funds", announced: "2021-12-13", price: 86.5 },
  { target: "CIRCOR", acquirer: "KKR", announced: "2023-06-05", price: 49 },
  { target: "American Railcar", acquirer: "ITE Management", announced: "2018-10-22", price: 70 },
  { target: "US Ecology", acquirer: "Republic Services", announced: "2022-02-09", price: 48 },
  { target: "Advanced Disposal", acquirer: "Waste Management", announced: "2019-04-15", price: 33.15 },
  { target: "Covanta", acquirer: "EQT Infrastructure", announced: "2021-07-14", price: 20.25 },
  { target: "SP Plus", acquirer: "Metropolis", announced: "2023-10-05", price: 54 },
  { target: "Echo Global Logistics", acquirer: "The Jordan Company", announced: "2021-09-10", price: 48.25 },
  { target: "Daseke", acquirer: "TFI International", announced: "2023-12-22", price: 8.3 },
  { target: "U.S. Xpress", acquirer: "Knight-Swift", announced: "2023-03-21", price: 6.15 },
  { target: "Overseas Shipholding", acquirer: "Saltchuk", announced: "2024-05-20", price: 8.5 },
  { target: "Kansas City Southern", acquirer: "Canadian Pacific", announced: "2021-09-15", price: 300, consideration: "mixed" },
  { target: "Calpine", acquirer: "Energy Capital Partners", announced: "2017-08-18", price: 15.25 },
  { target: "El Paso Electric", acquirer: "Infrastructure Investments Fund", announced: "2019-06-03", price: 68.25 },
  { target: "Pattern Energy", acquirer: "Canada Pension Plan Investment Board", announced: "2019-11-04", price: 26.75 },
  { target: "Avangrid", acquirer: "Iberdrola", announced: "2024-03-07", price: 35.75 },
  { target: "South Jersey Industries", acquirer: "Infrastructure Investments Fund", announced: "2022-02-24", price: 36 },
  { target: "Vectren", acquirer: "CenterPoint Energy", announced: "2018-04-23", price: 72 },
  { target: "ALLETE", acquirer: "CPP Investments and Global Infrastructure Partners", announced: "2024-05-06", price: 67 },
  { target: "WGL Holdings", acquirer: "AltaGas", announced: "2017-01-25", price: 88.25 },
  { target: "Empire District", acquirer: "Algonquin", announced: "2016-02-09", price: 34 },
  { target: "Questar", acquirer: "Dominion", announced: "2016-02-01", price: 25 },
  { target: "Columbia Pipeline", acquirer: "TransCanada", announced: "2016-03-17", price: 25.5 },
  { target: "PNM Resources", acquirer: "Avangrid", announced: "2020-10-21", price: 50.3 },
  { target: "Tallgrass", acquirer: "Blackstone Infrastructure Partners", announced: "2019-12-17", price: 22.45 },
  { target: "Anadarko", acquirer: "Occidental", announced: "2019-05-09", price: 76, consideration: "mixed" },
  { target: "Pioneer Natural", acquirer: "ExxonMobil", announced: "2023-10-11", price: 253, consideration: "stock" },
  { target: "Hess Corp", acquirer: "Chevron", announced: "2023-10-23", price: 171, consideration: "stock" },
  { target: "Denbury", acquirer: "ExxonMobil", announced: "2023-07-13", price: 89.45, consideration: "stock" },
  // Not used: PDC Energy / Chevron (2023-05-22, $72). The target paid 1,068.2m for businesses in its last twelve months (LTM Mar 2023), 14.1% of the 7,575.9m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  // Not used: Rockwell Collins / United Technologies (2017-09-04, $140). The target paid 3,429.0m for businesses in its last twelve months (LTM Jun 2017), 14.9% of the 22,997.2m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Andeavor", acquirer: "Marathon Petroleum", announced: "2018-04-30", price: 152.27, consideration: "mixed" },
  // Media and telecom, 2015 to 2025
  { target: "Tribune Media", acquirer: "Nexstar", announced: "2018-12-03", price: 46.5 },
  { target: "TEGNA", acquirer: "Standard General", announced: "2022-02-22", price: 24 },
  { target: "TEGNA", acquirer: "Nexstar", announced: "2025-08-19", price: 22 },
  { target: "Time Inc", acquirer: "Meredith", announced: "2017-11-26", price: 18.5 },
  { target: "Tribune Publishing", acquirer: "Alden Global Capital", announced: "2021-02-16", price: 17.25 },
  { target: "Houghton Mifflin", acquirer: "Veritas Capital", announced: "2022-02-22", price: 21 },
  { target: "DreamWorks Animation", acquirer: "Comcast", announced: "2016-04-28", price: 41 },
  { target: "Regal Entertainment", acquirer: "Cineworld", announced: "2017-12-05", price: 23 },
  // Not used: Shutterfly / Apollo (2019-06-10, $51). The target paid 890.2m for businesses in its last twelve months (LTM Mar 2019), 36.1% of the 2,462.8m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "Rosetta Stone", acquirer: "Cambium Learning", announced: "2020-08-30", price: 30 },
  { target: "WebMD", acquirer: "KKR", announced: "2017-07-24", price: 66.5 },
  { target: "Bankrate", acquirer: "Red Ventures", announced: "2017-07-03", price: 14 },
  { target: "Nielsen", acquirer: "Evergreen Coast Capital and Brookfield", announced: "2022-03-29", price: 28 },
  { target: "Zayo", acquirer: "Digital Colony and EQT", announced: "2019-05-08", price: 35 },
  { target: "Consolidated Communications", acquirer: "Searchlight and BCI", announced: "2023-10-16", price: 4.7 },
  { target: "Cincinnati Bell", acquirer: "Macquarie Infrastructure Partners", announced: "2020-03-13", price: 15.5 },
  { target: "ORBCOMM", acquirer: "GI Partners", announced: "2021-04-08", price: 11.5 },
  { target: "Frontier Communications", acquirer: "Verizon", announced: "2024-09-05", price: 38.5 },
  { target: "Boingo", acquirer: "DigitalBridge", announced: "2021-03-01", price: 14 },
  { target: "Telenav", acquirer: "V99", announced: "2020-11-02", price: 4.8 },
  // Gap fill: targets whose industries had too few deals (capital markets and asset managers, insurance and real estate
  // services, household and personal care, tobacco, toys, apparel, packaging, chemicals, steel and mining, hotels and
  // leisure, clinical research). Stock and mixed deals carry the value per share the release states.
  { target: "NYSE Euronext", acquirer: "IntercontinentalExchange", announced: "2012-12-20", price: 33.12, consideration: "mixed" },
  { target: "Bats Global", acquirer: "CBOE Holdings", announced: "2016-09-26", price: 32.5, consideration: "mixed" },
  { target: "KCG Holdings", acquirer: "Virtu Financial", announced: "2017-04-20", price: 20 },
  { target: "Investment Technology", acquirer: "Virtu Financial", announced: "2018-11-07", price: 30.3 },
  { target: "TD Ameritrade", acquirer: "Charles Schwab", announced: "2019-11-25", price: 26, consideration: "stock" },
  { target: "GFI Group", acquirer: "BGC Partners", announced: "2015-02-25", price: 6.1 },
  { target: "Knight Capital", acquirer: "GETCO", announced: "2012-12-19", price: 3.75, consideration: "mixed" },
  { target: "Gain Capital", acquirer: "StoneX", announced: "2020-02-26", price: 6 },
  { target: "Legg Mason", acquirer: "Franklin Resources", announced: "2020-02-18", price: 50 },
  { target: "Eaton Vance", acquirer: "Morgan Stanley", announced: "2020-10-08", price: 56.5, consideration: "mixed" },
  { target: "Waddell & Reed", acquirer: "Macquarie", announced: "2020-12-02", price: 25 },
  { target: "Fortress Investment", acquirer: "SoftBank", announced: "2017-02-14", price: 8.08 },
  { target: "Pzena", acquirer: "Pzena's management and investment teams", announced: "2022-07-26", price: 9.6 },
  { target: "Manning & Napier", acquirer: "Callodine Capital", announced: "2022-04-01", price: 12.85 },
  { target: "Sculptor", acquirer: "Rithm Capital", announced: "2023-10-30", price: 12.7 },
  { target: "Epoch Holding", acquirer: "TD Bank Group", announced: "2012-12-06", price: 28 },
  { target: "Financial Engines", acquirer: "Hellman & Friedman", announced: "2018-02-21", price: 45 },
  { target: "Focus Financial", acquirer: "Clayton, Dubilier & Rice", announced: "2023-02-27", price: 53 },
  { target: "Calamos", acquirer: "Calamos Family Partners", announced: "2016-10-27", price: 8.25 },
  { target: "Benefytt", acquirer: "Madison Dearborn Partners", announced: "2020-07-13", price: 31 },
  { target: "HFF", acquirer: "Jones Lang LaSalle", announced: "2019-03-19", price: 49.16, consideration: "mixed" },
  { target: "Redfin", acquirer: "Rocket Companies", announced: "2025-03-10", price: 12.5, consideration: "stock" },
  { target: "Move", acquirer: "News Corp", announced: "2014-09-29", price: 21 },
  { target: "Sitio Royalties", acquirer: "Viper Energy", announced: "2025-06-03", price: 19.41, consideration: "mixed" },
  { target: "PPD", match: "Pharmaceutical Product", acquirer: "Carlyle and Hellman & Friedman", announced: "2011-10-03", price: 33.25 },
  { target: "Reynolds American", acquirer: "British American Tobacco", announced: "2017-01-16", price: 59.64, consideration: "mixed" },
  { target: "Lorillard", acquirer: "Reynolds American", announced: "2014-07-15", price: 68.88, consideration: "mixed" },
  { target: "LeapFrog", acquirer: "VTech", announced: "2016-04-05", price: 1 },
  { target: "Zep Inc", acquirer: "New Mountain Capital", announced: "2015-04-08", price: 20.05 },
  { target: "Diversey", acquirer: "Solenis", announced: "2023-07-05", price: 8.4 },
  { target: "Jones Group", acquirer: "Sycamore Partners", announced: "2013-12-19", price: 15 },
  { target: "Perry Ellis", acquirer: "George Feldenkreis and Oaktree", announced: "2018-06-18", price: 27.5 },
  { target: "Timberland", acquirer: "VF Corporation", announced: "2011-06-13", price: 43 },
  { target: "Boise Inc", acquirer: "Packaging Corporation of America", announced: "2013-02-25", price: 12.55 },
  { target: "KapStone", acquirer: "WestRock", announced: "2018-01-29", price: 35 },
  { target: "Bemis", acquirer: "Amcor", announced: "2018-08-06", price: 57.75, consideration: "stock" },
  { target: "Temple Inland", acquirer: "International Paper", announced: "2011-09-06", price: 32 },
  { target: "Berry Global", acquirer: "Amcor", announced: "2024-11-19", price: 73.59, consideration: "stock" },
  { target: "Cytec", acquirer: "Solvay", announced: "2015-07-28", price: 75.25 },
  { target: "Valspar", acquirer: "Sherwin-Williams", announced: "2016-03-20", price: 113 },
  { target: "Schulman", acquirer: "LyondellBasell", announced: "2018-02-15", price: 42 },
  { target: "Rockwood", acquirer: "Albemarle", announced: "2014-07-15", price: 85.53, consideration: "mixed" },
  // Not used: Arcadium / Rio Tinto (2024-10-09, $5.85). Its last twelve months span the Livent–Allkem merger of
  // January 2024, so the earnings and the deal price are not for the same company.
  { target: "Monsanto", acquirer: "Bayer", announced: "2016-09-14", price: 128 },
  { target: "AK Steel", acquirer: "Cleveland-Cliffs", announced: "2019-12-03", price: 3.36, consideration: "mixed" },
  { target: "Stillwater Mining", acquirer: "Sibanye Gold", announced: "2016-12-09", price: 18 },
  { target: "Playa Hotels", acquirer: "Hyatt Hotels", announced: "2025-02-10", price: 13.5 },
  { target: "Intrawest", acquirer: "Aspen Skiing and KSL Capital Partners", announced: "2017-01-23", price: 23.75 },
  { target: "Peak Resorts", acquirer: "Vail Resorts", announced: "2016-07-14", price: 11.1 },
  { target: "Volcom", acquirer: "PPR", announced: "2011-05-02", price: 24.5 },
  { target: "WCA Waste", acquirer: "Macquarie Infrastructure Partners", announced: "2012-03-08", price: 6.5 },
  { target: "Resolute Forest", acquirer: "Paper Excellence", announced: "2022-12-28", price: 20.5 },
  { target: "Diamond Resorts", acquirer: "Apollo Global Management", announced: "2016-06-29", price: 30.25 },
  { target: "Caesars Entertainment Corp", acquirer: "Eldorado Resorts", announced: "2019-06-24", price: 12.75, consideration: "mixed" },
  // Not used: Headwaters / Boral (2016-11-21, $24.25). The target paid 342.4m for businesses in its last twelve months (LTM Sep 2016), 13.6% of the 2,515.0m enterprise value: the enterprise value holds the acquired
  // business whole, its EBITDA only the months it was owned, and the proxy states no multiple of the deal's own.
  { target: "EnergySolutions", acquirer: "Energy Capital Partners", announced: "2013-01-08", price: 3.75 },
  { target: "True Religion", acquirer: "TowerBrook Capital Partners", announced: "2013-05-10", price: 32 },
  { target: "USG Corp", acquirer: "Knauf", announced: "2018-06-11", price: 44 },
  { target: "ZipRealty", acquirer: "Realogy", announced: "2014-07-15", price: 6.75 },
  { target: "Sharps Compliance", acquirer: "Aurora Capital Partners", announced: "2022-07-12", price: 8.75 },
  { target: "Charah Solutions", acquirer: "SER Capital Partners", announced: "2023-04-17", price: 6 },
];

const FORMS = "8-K,425,DEFA14A,SC14D9C,SC TO-C";
const iso = (date: Date): string => date.toISOString().slice(0, 10);
const shift = (day: string, days: number): string => iso(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000));
const priceTexts = (price: number): string[] => {
  const two = price.toFixed(2);
  return Number.isInteger(price) ? [`$${two}`, `$${price}`] : [`$${two}`];
};

interface Hit {
  _id: string;
  _source: { display_names?: string[]; ciks?: string[]; sics?: string[]; file_date?: string; form?: string; adsh?: string };
}

/** How long a search result is kept in the EDGAR cache: the searches are over past dates, so a month is long enough. */
const SEARCH_AGE_MS = 30 * 86_400_000;
/** Filed documents never change. */
const FOREVER = 3650 * 86_400_000;

/** What this script reads from the SEC: the client's own two reads, so every request has its pacing, User-Agent, timeout and cache. */
export type Sec = Pick<EdgarClient, "getJson" | "getText">;

/** A full-text search's hits; none where the search has no such page (404). Any other failure is thrown. */
async function searchHits(sec: Sec, query: URLSearchParams): Promise<Hit[]> {
  try {
    return (await sec.getJson<{ hits: { hits: Hit[] } }>(`https://efts.sec.gov/LATEST/search-index?${query}`, SEARCH_AGE_MS)).hits.hits;
  } catch (error) {
    if (error instanceof EdgarNotFoundError) return [];
    throw error;
  }
}

/** A filed document as plain text; null where the address has none (404). Any other failure is thrown. */
async function documentText(sec: Sec, url: string): Promise<string | null> {
  try {
    return plain(await sec.getText(url, FOREVER));
  } catch (error) {
    if (error instanceof EdgarNotFoundError) return null;
    throw error;
  }
}

export const plain = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;|\u00a0/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&#x2019;|&#146;|&rsquo;|\u2019/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#\d+;|&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ");

// Also a figure cut off by the end of the window ("and a 40"), or a footnote mark after "price".
const TRAILING = /(?:[\s,;]+|\b(?:and|or|a|an|approximately|approximate|premium|premia|premiums|of|to|over)|\((?:\d|[ivx]+)\)|(?<=\b(?:a|an|of|approximately|price))\s+\d{1,3}(?:\.\d*)?)$/i;
const UNAFFECTED_WORDS = /unaffected|undisturbed|speculation|media reports|press reports|rumou?rs|initial proposal/i;
const AVERAGE_WORDS = /average|vwap|52-week|52 week|\d+-day|\d+ day|trading days|all-time|high/i;
const ONE_DAY_WORDS = /unaffected|clos(?:e|ing)(?: share| stock)? price[^.]{0,90}?(?:on [A-Z][a-z]+\.? \d{1,2}, \d{4}|the last (?:full )?trading day|the day before|prior to (?:the )?(?:announcement|media reports|market speculation))/i;

/**
 * The premium a filing states over the one-day unaffected share price, and the
 * words it is stated in. Premiums over an average price or a 52-week high are
 * passed over: they are not comparable from deal to deal.
 */
export function statedPremium(text: string): { premium: number; words: string } | null {
  const patterns = [
    /premium of (?:approximately |about |roughly )?(\d{1,3}(?:\.\d+)?)\s?(?:%|percent)((?:[^.]|\.(?=\d)){0,200})/gi,
    /(\d{1,3}(?:\.\d+)?)\s?(?:%|percent) premium (?:to|over|above)((?:[^.]|\.(?=\d)){0,200})/gi,
  ];
  let best: { premium: number; words: string; at: number; rank: number } | null = null;
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const after = match[2] ?? "";
      // Only the words up to the next figure count, so "47% to the close on May 1 and 60% to the 30-day average" is read as one-day.
      const own = after.split(/\d{1,3}(?:\.\d+)?\s?(?:%|percent)/)[0] ?? after;
      if (!ONE_DAY_WORDS.test(own) || AVERAGE_WORDS.test(own)) continue;
      const premium = Number(match[1]) / 100;
      if (!(premium > 0 && premium < 3)) continue;
      // The quote stops where the next premium starts, so it holds only the one-day figure.
      const figure = match[0].indexOf(match[1]!) + match[1]!.length;
      const next = match[0].slice(figure).search(/\d{1,3}(?:\.\d+)?\s?(?:%|percent)/);
      let words = (next < 0 ? match[0] : match[0].slice(0, figure + next)).trim();
      // Drop the words that led into the next figure: ", and a premium of approximately".
      for (let tidy = words.replace(TRAILING, "").trim(); tidy !== words; tidy = words.replace(TRAILING, "").trim()) words = tidy;
      const quoted = words.length <= 260 ? words : `${words.slice(0, words.lastIndexOf(" ", 257))}…`;
      // A price stated as unaffected (before any rumour or approach) wins; else the first one-day premium.
      const rank = UNAFFECTED_WORDS.test(own) ? 0 : 1;
      if (best === null || rank < best.rank || (rank === best.rank && match.index < best.at)) best = { premium, words: quoted, at: match.index, rank };
    }
  }
  return best ? { premium: best.premium, words: best.words } : null;
}

/**
 * The deal's last-twelve-months EBITDA multiple as the target's financial
 * adviser states it in the proxy: the enterprise value the offer implies over
 * LTM (adjusted) EBITDA. Ranges, medians and the multiples of other deals are
 * passed over.
 */
function proxyLtmMultiple(text: string): { multiple: number; words: string } | null {
  const pattern = /(?:LTM|last twelve months|last 12 months|trailing twelve months|trailing 12 months|twelve months ended|twelve month period ended)[^.]{0,120}?EBITDA[^.]{0,40}?(\d{1,3}\.\d{1,2})\s?x/gi;
  for (const match of text.matchAll(pattern)) {
    const multiple = Number(match[1]);
    const before = text.slice(Math.max(0, match.index - 320), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 24);
    if (!(multiple > 2 && multiple < 200)) continue;
    if (/^\s*(?:to|-|–|—|and)\s*\d/.test(after)) continue;
    if (!/implied/i.test(before + match[0])) continue;
    // A table that also holds reference ranges, or a figure for an earlier proposal, is too easy to misread.
    if (/\b(?:selected|median|mean|precedent|ranging|reference ranges?|ranges? of|peer|comparable|proposal|proposed)\b/i.test(before.slice(-200) + match[0])) continue;
    const words = (before.slice(-140) + match[0]).replace(/^\S*\s/, "").trim();
    return { multiple, words };
  }
  return null;
}

const PROXY_FORMS = "DEFM14A,DEFM14C,SC 14D9,PREM14A,PREM14C";
const FINAL_PROXY = new Set(["DEFM14A", "DEFM14C", "SC 14D9"]);

/** The target's merger proxy or tender offer response, as plain text, with its address. */
export async function findProxy(sec: Sec, cik: string, announced: string): Promise<{ url: string; text: string } | null> {
  const query = new URLSearchParams({ q: "EBITDA", ciks: cik, dateRange: "custom", startdt: announced, enddt: shift(announced, 200), forms: PROXY_FORMS });
  const hits = await searchHits(sec, query);
  const main = hits
    .filter((entry) => !/ex-?\d|ex\d|dex\d/i.test(entry._id.split(":")[1] ?? ""))
    .sort((a, b) => Number(!FINAL_PROXY.has(a._source.form ?? "")) - Number(!FINAL_PROXY.has(b._source.form ?? "")) || (a._source.file_date ?? "").localeCompare(b._source.file_date ?? ""));
  for (const hit of main.slice(0, 2)) {
    const [adsh, file] = hit._id.split(":") as [string, string];
    const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${adsh.replace(/-/g, "")}/${file}`;
    const text = await documentText(sec, url);
    if (text !== null) return { url, text };
  }
  return null;
}

/** The facts as they stood on a date: every value filed after it is left out. */
function asFiledBy(facts: CompanyFactsJson, day: string): CompanyFactsJson {
  const out: CompanyFactsJson = { entityName: facts.entityName, facts: {} };
  for (const [taxonomy, concepts] of Object.entries(facts.facts)) {
    out.facts[taxonomy] = {};
    for (const [concept, body] of Object.entries(concepts)) {
      const units: Record<string, (typeof body.units extends Record<string, infer R> | undefined ? R : never)> = {};
      for (const [unit, values] of Object.entries(body.units ?? {})) {
        const kept = values.filter((fact) => (fact as { filed?: string }).filed !== undefined && (fact as { filed: string }).filed < day);
        if (kept.length > 0) units[unit] = kept;
      }
      if (Object.keys(units).length > 0) out.facts[taxonomy]![concept] = { ...body, units };
    }
  }
  return out;
}

/**
 * THE ACQUISITION SCREEN. A deal's enterprise value is the target's capital structure at its latest balance sheet, which
 * holds every business it bought before then; its last twelve months of EBITDA hold the acquired earnings only from the
 * day each closed. A target that bought a business inside the window gives a multiple whose numerator is whole and
 * whose denominator is partial (Calgon Carbon's purchase of Arkema's activated carbon business, Headwaters' of Tapco;
 * Arcadium, left out for its merger, is the limiting case). The cash the target paid for businesses inside the window,
 * as its cash flow statements tag it (PaymentsToAcquireBusinesses...), over the deal's enterprise value, sizes the
 * exposure. A business bought for a share s of enterprise value (at about the deal's own multiple, it carries about s of the
 * EBITDA too) and owned for a fraction f of the window leaves the EBITDA short of the full-year figure by about
 * s x (1 - f) of it, and so the multiple too high by as much. The closing date is not in the filings' tags, and f runs from
 * nil to one, a half on average: the multiple is out by about s / 2. A deal is screened out above 10% of enterprise value,
 * where that is 5%, the step the stability check moves every charge added back by (ADD_BACK_STEPS). Below it the
 * distortion is smaller than the figures' own rounding in a range of a dozen deals (Caesars: 9.8%, bought in the third
 * quarter of 2018 and owned for about three quarters of the window, about 3%). A deal whose proxy states its own
 * last-twelve-months multiple is kept: the adviser's EBITDA is on the deal's own perimeter. The purchase's EBITDA is not
 * derived from its price (a multiple of it would be a guess): such a deal stays out until the adviser's multiple or a pro
 * forma EBITDA on the acquired perimeter is available.
 */
export const ACQUISITION_SHARE_LIMIT = 0.1;
const ACQUISITION_TAGS = ["PaymentsToAcquireBusinessesNetOfCashAcquired", "PaymentsToAcquireBusinessesGross", "PaymentsToAcquireBusinessesAndInterestInAffiliates"] as const;

export interface AcquisitionCash {
  /** Cash paid for businesses in the twelve months to `end`, in dollars (the largest of the tags), and the tag it is. */
  cash: number;
  tag: string;
  end: string;
}

/** Cash paid for businesses in the twelve months to a date, from the cash flow statements as filed: year + year to date − the same year to date a year earlier. Null where no tag gives it. */
export function ltmAcquisitionCash(facts: CompanyFactsJson, end: string): AcquisitionCash | null {
  const day = 86_400_000;
  const days = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / day);
  let best: AcquisitionCash | null = null;
  for (const tag of ACQUISITION_TAGS) {
    const raw = (facts.facts["us-gaap"]?.[tag]?.units?.USD ?? []).filter((f) => f.start && f.end && typeof f.val === "number");
    // The latest filing's value for each period.
    const byPeriod = new Map<string, RawFact>();
    for (const fact of raw) {
      const key = `${fact.start}|${fact.end}`;
      const kept = byPeriod.get(key);
      if (!kept || fact.filed > kept.filed) byPeriod.set(key, fact);
    }
    const periods = [...byPeriod.values()].map((f) => ({ start: f.start!, end: f.end, val: f.val, length: days(f.start!, f.end) }));
    const isYear = (p: { length: number }): boolean => p.length >= 350 && p.length <= 380;
    let cash: number | null = null;
    // A fiscal year ending on the date is the twelve months.
    const whole = periods.find((p) => p.end === end && isYear(p));
    if (whole) cash = whole.val;
    else {
      // Else the last fiscal year before it, plus the year to date, less the same span a year earlier. A span the filer
      // did not tag is the latest cumulative figure it did tag in that fiscal year (cash paid only grows through it), else
      // nil: a statement omits a line with nothing on it (Caesars' first quarter of 2019, Calgon Carbon's two quarters of
      // 2017 beside the 153.6m of its fiscal 2016), while Alteryx's nine months of 2022 are missing though its 389.8m of
      // Trifacta in the first quarter is there, so they are no less than that.
      const year = periods.filter((p) => isYear(p) && days(p.end, end) > 0 && days(p.end, end) <= 330).sort((a, b) => b.end.localeCompare(a.end))[0];
      const partial = periods.filter((p) => !isYear(p) && p.length > 0 && p.end <= end && days(p.end, end) <= 300);
      const startOfYear = year ? Date.parse(year.end) + day : partial.length ? Date.parse([...partial].sort((a, b) => b.end.localeCompare(a.end))[0]!.start) : null;
      if (startOfYear !== null) {
        const cumulative = (start: number, until: number): number => {
          const within = periods.filter((p) => !isYear(p) && Math.abs((Date.parse(p.start) - start) / day) <= 7 && Date.parse(p.end) <= until + 7 * day).sort((a, b) => b.end.localeCompare(a.end))[0];
          return within?.val ?? 0;
        };
        cash = (year?.val ?? 0) + cumulative(startOfYear, Date.parse(end)) - cumulative(startOfYear - 365 * day, Date.parse(end) - 365 * day);
      }
    }
    if (cash !== null && (best === null || cash > best.cash)) best = { cash, tag, end };
  }
  return best;
}

/** The screen's verdict on a deal: the cash a target paid for businesses in its last twelve months, as a share of the deal's enterprise value. */
export function acquisitionScreen(facts: CompanyFactsJson, end: string, enterpriseValueMillions: number): (AcquisitionCash & { share: number; over: boolean }) | null {
  const found = ltmAcquisitionCash(facts, end);
  if (!found || !(enterpriseValueMillions > 0)) return null;
  const share = found.cash / 1e6 / enterpriseValueMillions;
  return { ...found, share, over: share > ACQUISITION_SHARE_LIMIT };
}

/**
 * Diluted shares in millions, brought back to scale where a filer's tags reach the mapping a thousand (or a million)
 * times too large: Ping Identity's, TEGNA's, Boingo's, Cambrex's, Exar's and McAfee's did. No target in the list has
 * more than 20 billion shares.
 */
export function plausibleShares(millions: number): number {
  let shares = millions;
  while (shares > 20_000) shares /= 1000;
  return shares;
}

const pad = (cik: string): string => cik.replace(/\D/g, "").padStart(10, "0");

export async function main(deps: { client?: Sec; path?: string } = {}): Promise<void> {
  let client = deps.client;
  if (!client) {
    const contactEmail = process.env.SEC_CONTACT_EMAIL;
    if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
    client = new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });
  }
  const sec: Sec = client;
  const path = deps.path ?? PATH;

  // --screen OUT.json: the acquisition screen over every deal in the saved library, from the cached filings; nothing is written to it.
  if (process.argv.includes("--screen")) {
    const out = process.argv[process.argv.indexOf("--screen") + 1];
    const library = JSON.parse(await readFile(PATH, "utf8")) as PrecedentLibrary;
    const rows: Record<string, unknown>[] = [];
    for (const deal of library.deals) {
      const row: Record<string, unknown> = { id: deal.id, target: deal.target, announced: deal.announced, period: deal.period, enterpriseValue: deal.enterpriseValue, ebitdaBasis: deal.ebitdaBasis, ebitda: deal.ebitda, revenue: deal.revenue };
      try {
        const facts = asFiledBy(await client.getJson<CompanyFactsJson>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${deal.cik}.json`, 30 * 86_400_000), deal.announced);
        const company = buildCompanyFinancials({
          identity: { ticker: deal.ticker ?? deal.target.toUpperCase().slice(0, 6), cik: deal.cik, name: deal.targetName, sic: deal.sic ?? null, sicDescription: null, exchange: null, fiscalYearEnd: null },
          facts,
          retrievedAt: new Date().toISOString(),
        });
        const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
        const screen = acquisitionScreen(facts, income?.date ?? "", deal.enterpriseValue);
        Object.assign(row, { windowEnd: income?.date ?? null, mappedAcquisitionsNet: company.ltm.cashFlowStatement?.acquisitionsNet?.value ?? null, ...(screen ? { cash: screen.cash / 1e6, tag: screen.tag, share: screen.share, over: screen.over } : { cash: null }) });
      } catch (error) {
        row.error = error instanceof Error ? error.message : String(error);
      }
      rows.push(row);
    }
    if (out) await writeFile(out, JSON.stringify(rows, null, 1));
    console.log(`${rows.length} deals screened`);
    return;
  }

  const deals: LibraryDeal[] = [];
  const dropped: string[] = [];
  /** Verification drops by deal, for the check before the library is overwritten (see precedents/guard.ts). */
  const drops: { target: string; acquirer: string; reason: string }[] = [];
  const transport: string[] = [];

  // --add keeps every deal already in the library untouched and appends the newly verified ones (for words that name candidates).
  const adding = process.argv.includes("--add");
  const only = process.argv.slice(2).filter((arg) => arg !== "--add").map((arg) => arg.toLowerCase());
  const chosen = only.length > 0 ? CANDIDATES.filter((entry) => only.some((word) => entry.target.toLowerCase().includes(word))) : CANDIDATES;
  for (const candidate of chosen) {
    const label = `${candidate.target} / ${candidate.acquirer}`;
    try {
      // 1. The press release, filed by the target, carrying the offer price.
      let hit: Hit | null = null;
      for (const text of priceTexts(candidate.price)) {
        const query = new URLSearchParams({
          q: `"${text} per share"`,
          dateRange: "custom",
          startdt: shift(candidate.announced, -3),
          enddt: shift(candidate.announced, 7),
          forms: FORMS,
        });
        const hits = await searchHits(sec, query);
        const needle = (candidate.match ?? candidate.target).toLowerCase();
        const byTarget = hits.filter((entry) => (entry._source.display_names ?? []).some((name) => name.toLowerCase().includes(needle)));
        const release = byTarget.find((entry) => /ex-?99|ex99|dex99/i.test(entry._id)) ?? byTarget[0];
        if (release) {
          hit = release;
          break;
        }
      }
      if (!hit) throw new Error("no filing by the target carries the offer price");

      const [adsh, file] = hit._id.split(":") as [string, string];
      const name = (hit._source.display_names ?? []).find((entry) => entry.toLowerCase().includes((candidate.match ?? candidate.target).toLowerCase())) ?? "";
      const cik = pad(/CIK (\d+)/.exec(name)?.[1] ?? hit._source.ciks?.[0] ?? "");
      const ticker = /\(([A-Z.]{1,6})\)/.exec(name)?.[1] ?? null;
      const releaseUrl = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${adsh.replace(/-/g, "")}/${file}`;
      const releaseText = await documentText(sec, releaseUrl);
      if (releaseText === null) throw new Error(`the SEC has no press release at ${releaseUrl}`);
      const lowerText = releaseText.toLowerCase();
      if (!priceTexts(candidate.price).some((text) => lowerText.includes(`${text} per share`))) {
        if (process.env.EXPLAIN) {
          for (const text of priceTexts(candidate.price)) {
            const at = releaseText.indexOf(text);
            console.log(`    ${releaseUrl} ${text}: ${at < 0 ? "absent" : releaseText.slice(Math.max(at - 60, 0), at + 80)}`);
          }
        }
        throw new Error("the release does not carry the offer price");
      }
      // No proxy found is a gap in the deal's record; the SEC not answering is not, and is not hidden as one.
      const proxy = await findProxy(sec, cik, candidate.announced).catch((error: unknown) => {
        if (isTransportError(error)) throw error;
        return null;
      });
      const releasePremium = statedPremium(releaseText);
      const proxyPremium = releasePremium ? null : proxy ? statedPremium(proxy.text) : null;
      const premium = releasePremium ?? proxyPremium;
      const premiumSource = releasePremium ? releaseUrl : proxyPremium ? proxy!.url : null;
      const stated = proxy ? proxyLtmMultiple(proxy.text) : null;
      if (process.env.EXPLAIN) {
        console.log(`    proxy ${proxy?.url ?? "none"}`);
        for (const match of proxy?.text.matchAll(/.{0,160}(?:LTM|twelve months|trailing)[^.]{0,80}EBITDA.{0,120}/gi) ?? []) console.log(`      ${match[0]}`);
      }

      // 2. The target's statements as filed before the announcement.
      const [submissions, facts] = await Promise.all([
        sec.getJson<{ name?: string; sic?: string; sicDescription?: string; fiscalYearEnd?: string }>(`https://data.sec.gov/submissions/CIK${cik}.json`, 30 * 86_400_000),
        sec.getJson<CompanyFactsJson>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, 30 * 86_400_000),
      ]);
      const company = buildCompanyFinancials({
        identity: {
          ticker: ticker ?? candidate.target.toUpperCase().slice(0, 6),
          cik,
          name: submissions.name ?? candidate.target,
          sic: submissions.sic || null,
          sicDescription: submissions.sicDescription || null,
          exchange: null,
          fiscalYearEnd: submissions.fiscalYearEnd || null,
        },
        facts: asFiledBy(facts, candidate.announced),
        retrievedAt: new Date().toISOString(),
      });
      const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
      const historical = toHistoricalFinancials(company);
      // A company with no borrowing tags no debt. Taken as none when interest expense agrees.
      const sheet = historical.ltm.balanceSheet ?? historical.annual.balanceSheets.at(-1) ?? null;
      const interest = Math.abs(income?.interestExpense?.value ?? 0);
      const revenue = income?.revenue?.value ?? 0;
      let debtTakenAsNone = false;
      if (sheet && sheet.totalDebt === null && sheet.cashAndCashEquivalents !== null && interest <= 0.005 * revenue) {
        sheet.totalDebt = 0;
        debtTakenAsNone = true;
      }
      const figures = filedPeerFigures(historical, company.identity.name, income ? periodLabel(income) : "Latest", candidate.price);
      if (figures.dilutedShares === null || figures.netDebtAndOtherClaims === null || figures.revenue === null || figures.revenue <= 0) {
        if (process.env.EXPLAIN) {
          const gaap = asFiledBy(facts, candidate.announced).facts["us-gaap"] ?? {};
          for (const [concept, body] of Object.entries(gaap)) {
            if (!/Debt|Notes|Borrow|Convertible|Revenue|Loan/i.test(concept)) continue;
            const values = Object.values(body.units ?? {}).flat() as { end?: string; val?: number; form?: string }[];
            const last = values.filter((v) => v.end).sort((a, b) => (a.end! < b.end! ? 1 : -1))[0];
            if (last && last.end! >= shift(candidate.announced, -400)) console.log(`    ${concept} ${last.end} ${last.val}`);
          }
        }
        const missing = [figures.dilutedShares === null && "shares", figures.netDebtAndOtherClaims === null && "net debt", (figures.revenue ?? 0) <= 0 && "revenue"].filter(Boolean).join(", ");
        throw new Error(`the filings before the deal lack ${missing}${figures.netDebtAndOtherClaims === null ? ` (interest expense ${(interest / 1e6).toFixed(0)}m on revenue ${(revenue / 1e6).toFixed(0)}m)` : ""}`);
      }
      const dilutedShares = candidate.dilutedShares ?? plausibleShares(figures.dilutedShares / 1e6);
      const equityValue = candidate.price * dilutedShares;
      const enterpriseValue = equityValue + figures.netDebtAndOtherClaims / 1e6;
      const ebitdaAsFiled = figures.ebitda === null ? null : figures.ebitda / 1e6;
      const stockCompensation = figures.stockCompensation == null ? null : figures.stockCompensation / 1e6;
      // The banker's basis: the proxy's own multiple where it states one, else filed EBITDA before stock-based compensation.
      const ebitda = stated ? enterpriseValue / stated.multiple : ebitdaAsFiled === null ? null : ebitdaAsFiled + (stockCompensation ?? 0);
      const round1 = (value: number | null): number | null => (value === null ? null : Math.round(value * 10) / 10);
      // A business bought inside the last twelve months is in the enterprise value whole and in EBITDA in part.
      const bought = acquisitionScreen(asFiledBy(facts, candidate.announced), income?.date ?? "", enterpriseValue);
      if (bought?.over && !stated) {
        throw new Error(
          `${(bought.cash / 1e6).toFixed(1)}m paid for businesses in the twelve months to ${bought.end} (${bought.tag}) is ${(bought.share * 100).toFixed(1)}% of the ${enterpriseValue.toFixed(0)}m enterprise value, above ${Math.round(ACQUISITION_SHARE_LIMIT * 100)}%: its last twelve months hold the acquired earnings only from the closing, and the proxy states no multiple of the deal's own`,
        );
      }

      deals.push({
        id: `lib-${cik}-${candidate.announced}`,
        target: candidate.target,
        targetName: company.identity.name,
        ticker,
        cik,
        sic: company.identity.sic,
        sector: sectorForSic(company.identity.sic),
        industryGroup: industryGroupForSic(company.identity.sic),
        acquirer: candidate.acquirer,
        announced: candidate.announced,
        offerPrice: candidate.price,
        consideration: candidate.consideration ?? "cash",
        equityValue: Math.round(equityValue * 10) / 10,
        enterpriseValue: Math.round(enterpriseValue * 10) / 10,
        revenue: Math.round((figures.revenue / 1e6) * 10) / 10,
        ebitda: round1(ebitda),
        ebitdaBasis: stated ? "proxy" : "filed",
        ebitdaAsFiled: round1(ebitdaAsFiled),
        stockCompensation: round1(stockCompensation),
        ...(stated ? { ebitdaWords: stated.words, ebitdaSource: proxy!.url } : {}),
        dilutedShares: Math.round(dilutedShares * 100) / 100,
        netDebtAndOtherClaims: Math.round((figures.netDebtAndOtherClaims / 1e6) * 10) / 10,
        ...(debtTakenAsNone ? { debtTakenAsNone: true } : {}),
        period: figures.period,
        premium: premium?.premium ?? null,
        premiumWords: premium?.words ?? null,
        ...(premiumSource ? { premiumSource } : {}),
        pressRelease: releaseUrl,
        filedOn: hit._source.file_date ?? candidate.announced,
      });
      const multiple = ebitda && ebitda > 0 ? (enterpriseValue / ebitda).toFixed(1) + "x" : "n/m";
      console.log(
        `kept  ${candidate.target.padEnd(24)} ${deals.at(-1)!.industryGroup.padEnd(28)} EV ${enterpriseValue.toFixed(0).padStart(7)}  EV/EBITDA ${multiple.padStart(7)} ${stated ? "proxy" : "filed"}  premium ${premium ? (premium.premium * 100).toFixed(0) + "%" : "n/a"}  ${figures.period}`,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // The SEC not answering says nothing about the deal: stop, and write nothing (see precedents/guard.ts).
      if (isTransportError(error)) {
        transport.push(`${label}: ${reason}`);
        console.log(`fail  ${label}: ${reason}`);
        break;
      }
      dropped.push(`${label}: ${reason}`);
      drops.push({ target: candidate.target, acquirer: candidate.acquirer, reason });
      console.log(`drop  ${label}: ${reason}`);
    }
  }

  // A full run replaces the library; --add only appends, so it can lose nothing, but an incomplete read is refused all the same.
  // A trial run on some deals writes nothing and is not refused for deals it did not look at.
  const replaces = !adding && only.length === 0;
  if (adding || replaces) {
    if (!mayWrite({ saved: replaces ? await savedDeals(path) : [], deals, dropped: drops, transport, replaces })) return;
  } else if (transport.length > 0) {
    console.error(`The SEC did not answer: ${transport.join("; ")}`);
    process.exitCode = 1;
  }

  const existing = adding ? (JSON.parse(await readFile(path, "utf8")) as PrecedentLibrary) : null;
  const library: PrecedentLibrary = {
    builtOn: iso(new Date()),
    method:
      "Offer price verified against the announcement press release filed with the SEC (for stock and mixed deals, the value per share the release states). Revenue and net debt are the target's last twelve months as filed before the announcement, read from its XBRL facts. EBITDA is on the adjusted basis bankers use: where the merger proxy states the deal's multiple of last-twelve-months EBITDA, that multiple, quoted; otherwise the filed EBITDA before one-off items and stock-based compensation. Premiums are over the one-day unaffected share price, as the release or proxy states them. Equity value is the offer price times diluted shares (treasury method at the offer price); enterprise value adds net debt, minority interest, preferred stock and pension deficit, less long-term and equity-method investments.",
    deals: deals.sort((a, b) => b.announced.localeCompare(a.announced)),
  };
  if (existing) {
    // Existing entries stay exactly as they were written (their text is spliced in, not re-serialised); only new ones are added.
    const known = new Set(existing.deals.map((deal) => deal.id));
    const added = library.deals.filter((deal) => !known.has(deal.id));
    const text = await readFile(path, "utf8");
    const open = text.indexOf('\n "deals": [\n');
    const close = text.lastIndexOf("\n ]\n}");
    const blocks = text.slice(open + '\n "deals": [\n'.length, close).split(/\n  \},\n/).map((block, index, all) => (index < all.length - 1 ? `${block}\n  }` : block));
    const entries = [
      ...blocks.map((block) => ({ announced: (JSON.parse(block) as LibraryDeal).announced, block })),
      ...added.map((deal) => ({ announced: deal.announced, block: JSON.stringify(deal, null, 1).split("\n").map((line) => `  ${line}`).join("\n") })),
    ].sort((a, b) => b.announced.localeCompare(a.announced));
    const head = text.slice(0, open).replace(/"builtOn": "[^"]*"/, `"builtOn": "${library.builtOn}"`);
    await writeFile(path, `${head}\n "deals": [\n${entries.map((entry) => entry.block).join(",\n")}${text.slice(close)}`);
    console.log(`Added ${added.length} deals to the library (${existing.deals.length} kept as they were).`);
  } else if (only.length === 0) await writeFile(path, JSON.stringify(library, null, 1) + "\n");
  else console.log("A trial run on some deals: the library was not written.");
  console.log(`\n${deals.length} deals kept, ${dropped.length} dropped.`);
  for (const line of dropped) console.log(`  ${line}`);
}

// Run when called as a script; importing it (to reuse the readers) does nothing.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
