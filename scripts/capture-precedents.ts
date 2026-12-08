/**
 * Builds the precedent transactions library in src/data/precedents/library.json
 * from SEC filings alone.
 *
 * For each candidate deal below (target, buyer, announcement date, cash price
 * per share), the script:
 *   1. finds the announcement press release with EDGAR full-text search, by the
 *      exact price ("$95.00 per share") filed within days of the date, and
 *      keeps the deal only if a filing by the target itself carries that price;
 *   2. reads the premium the release states, where it states one;
 *   3. rebuilds the target's statements from its XBRL facts as they stood on
 *      the announcement date (nothing filed later is used), with the app's own
 *      mapping, and takes the last twelve months' revenue and EBITDA (adjusted
 *      for the one-off items the target filed) and its net debt;
 *   4. prices the equity at the offer, with options and share awards counted by
 *      the treasury method at the offer price.
 *
 *   npm run precedents:capture
 *
 * Needs SEC_CONTACT_EMAIL in .env.local.
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCompanyFinancials, type CompanyFactsJson } from "../src/data/mapping/build";
import { toHistoricalFinancials } from "../src/data/model";
import { EdgarClient } from "../src/data/providers/edgar/client";
import { sectorForSic } from "../src/data/precedents/sectors";
import type { LibraryDeal, PrecedentLibrary } from "../src/data/precedents/types";
import { filedPeerFigures } from "../src/workspace/peers";
import { periodLabel } from "../src/workspace/tables/statements";

const PATH = fileURLToPath(new URL("../src/data/precedents/library.json", import.meta.url));

interface Candidate {
  /** A word or two of the target's name, matched against the filer's name. */
  target: string;
  acquirer: string;
  announced: string;
  price: number;
}

// Cash offers for US-listed companies that file US GAAP statements, 2019 to 2025.
// Every one is checked against the SEC before it is kept; one that fails is dropped and reported.
// Twitter (2022) is left out: its notes are tagged in a way the mapping does not read, so its debt would be missed.
const CANDIDATES: Candidate[] = [
  // Software and technology
  { target: "Activision Blizzard", acquirer: "Microsoft", announced: "2022-01-18", price: 95 },
  { target: "Splunk", acquirer: "Cisco", announced: "2023-09-21", price: 157 },
  { target: "Juniper Networks", acquirer: "Hewlett Packard Enterprise", announced: "2024-01-09", price: 40 },
  { target: "Citrix", acquirer: "Vista Equity Partners and Evergreen Coast Capital", announced: "2022-01-31", price: 104 },
  { target: "Nuance", acquirer: "Microsoft", announced: "2021-04-12", price: 56 },
  { target: "Zendesk", acquirer: "Hellman & Friedman and Permira", announced: "2022-06-24", price: 77.5 },
  { target: "Anaplan", acquirer: "Thoma Bravo", announced: "2022-03-21", price: 66 },
  { target: "Mandiant", acquirer: "Google", announced: "2022-03-08", price: 23 },
  { target: "SailPoint", acquirer: "Thoma Bravo", announced: "2022-04-11", price: 65.25 },
  { target: "Qualtrics", acquirer: "Silver Lake and CPP Investments", announced: "2023-03-13", price: 18.15 },
  { target: "New Relic", acquirer: "Francisco Partners and TPG", announced: "2023-07-31", price: 87 },
  { target: "Instructure", acquirer: "KKR", announced: "2024-07-25", price: 23.6 },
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
  { target: "Heritage-Crystal Clean", acquirer: "J.F. Lehman", announced: "2023-07-19", price: 45.5 },
  { target: "Kaman", acquirer: "Arcline", announced: "2024-01-19", price: 46 },
  { target: "Triumph Group", acquirer: "Warburg Pincus and Berkshire Partners", announced: "2025-02-03", price: 26 },
];

const FORMS = "8-K,425,DEFA14A,SC14D9C,SC TO-C";
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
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

let lastRequest = 0;
async function secFetch(url: string, userAgent: string): Promise<Response> {
  const wait = lastRequest + 200 - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": userAgent } });
    if (response.status !== 429 && response.status !== 403 && response.status < 500) return response;
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`The SEC refused ${url}`);
}

const plain = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;|\u00a0/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&#x2019;|&#146;|&rsquo;|\u2019/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#\d+;|&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ");

/** The premium a press release states over the price before the deal, and the words it is stated in. */
function statedPremium(text: string): { premium: number; words: string } | null {
  const patterns = [
    /premium of (?:approximately |about |roughly )?(\d{1,3}(?:\.\d+)?)\s?(?:%|percent)[^.]{0,160}?(?:unaffected|closing|close|share price|stock price)/i,
    /(\d{1,3}(?:\.\d+)?)\s?(?:%|percent) premium (?:to|over|above)[^.]{0,160}?(?:unaffected|closing|close|share price|stock price)/i,
  ];
  let best: { premium: number; words: string; at: number } | null = null;
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match && (best === null || match.index < best.at)) {
      best = { premium: Number(match[1]) / 100, words: match[0].trim().slice(0, 200), at: match.index };
    }
  }
  return best && best.premium > 0 && best.premium < 3 ? { premium: best.premium, words: best.words } : null;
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

const pad = (cik: string): string => cik.replace(/\D/g, "").padStart(10, "0");

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const userAgent = `deepvalue ${contactEmail}`;
  const client = new EdgarClient({ contactEmail });

  const deals: LibraryDeal[] = [];
  const dropped: string[] = [];

  const only = process.argv.slice(2).map((arg) => arg.toLowerCase());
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
        const response = await secFetch(`https://efts.sec.gov/LATEST/search-index?${query}`, userAgent);
        if (!response.ok) continue;
        const hits = ((await response.json()) as { hits: { hits: Hit[] } }).hits.hits;
        const needle = candidate.target.toLowerCase();
        const byTarget = hits.filter((entry) => (entry._source.display_names ?? []).some((name) => name.toLowerCase().includes(needle)));
        const release = byTarget.find((entry) => /ex-?99|ex99|dex99/i.test(entry._id)) ?? byTarget[0];
        if (release) {
          hit = release;
          break;
        }
      }
      if (!hit) throw new Error("no filing by the target carries the offer price");

      const [adsh, file] = hit._id.split(":") as [string, string];
      const name = (hit._source.display_names ?? []).find((entry) => entry.toLowerCase().includes(candidate.target.toLowerCase())) ?? "";
      const cik = pad(/CIK (\d+)/.exec(name)?.[1] ?? hit._source.ciks?.[0] ?? "");
      const ticker = /\(([A-Z.]{1,6})\)/.exec(name)?.[1] ?? null;
      const releaseUrl = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${adsh.replace(/-/g, "")}/${file}`;
      const releaseText = plain(await (await secFetch(releaseUrl, userAgent)).text());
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
      const premium = statedPremium(releaseText);

      // 2. The target's statements as filed before the announcement.
      const [submissions, facts] = await Promise.all([
        client.getJson<{ name?: string; sic?: string; sicDescription?: string; fiscalYearEnd?: string }>(`https://data.sec.gov/submissions/CIK${cik}.json`, 30 * 86_400_000),
        client.getJson<CompanyFactsJson>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, 30 * 86_400_000),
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
      const equityValue = (candidate.price * figures.dilutedShares) / 1e6;
      const enterpriseValue = equityValue + figures.netDebtAndOtherClaims / 1e6;
      const ebitda = figures.ebitda === null ? null : figures.ebitda / 1e6;

      deals.push({
        id: `lib-${cik}-${candidate.announced}`,
        target: candidate.target,
        targetName: company.identity.name,
        ticker,
        cik,
        sic: company.identity.sic,
        sector: sectorForSic(company.identity.sic),
        acquirer: candidate.acquirer,
        announced: candidate.announced,
        offerPrice: candidate.price,
        consideration: "cash",
        equityValue: Math.round(equityValue * 10) / 10,
        enterpriseValue: Math.round(enterpriseValue * 10) / 10,
        revenue: Math.round((figures.revenue / 1e6) * 10) / 10,
        ebitda: ebitda === null ? null : Math.round(ebitda * 10) / 10,
        dilutedShares: Math.round((figures.dilutedShares / 1e6) * 100) / 100,
        netDebtAndOtherClaims: Math.round((figures.netDebtAndOtherClaims / 1e6) * 10) / 10,
        ...(debtTakenAsNone ? { debtTakenAsNone: true } : {}),
        period: figures.period,
        premium: premium?.premium ?? null,
        premiumWords: premium?.words ?? null,
        pressRelease: releaseUrl,
        filedOn: hit._source.file_date ?? candidate.announced,
      });
      const multiple = ebitda && ebitda > 0 ? (enterpriseValue / ebitda).toFixed(1) + "x" : "n/m";
      console.log(
        `kept  ${candidate.target.padEnd(24)} ${deals.at(-1)!.sector.padEnd(24)} EV ${enterpriseValue.toFixed(0).padStart(7)}  EV/EBITDA ${multiple.padStart(7)}  premium ${premium ? (premium.premium * 100).toFixed(0) + "%" : "n/a"}  ${figures.period}`,
      );
    } catch (error) {
      dropped.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      console.log(`drop  ${label}: ${error instanceof Error ? error.message : error}`);
    }
  }

  const library: PrecedentLibrary = {
    builtOn: iso(new Date()),
    method:
      "Offer price verified against the announcement press release filed with the SEC. Revenue, EBITDA (adjusted for one-off items the target filed) and net debt are the target's last twelve months as filed before the announcement, read from its XBRL facts. Equity value is the offer price times diluted shares (treasury method at the offer price); enterprise value adds net debt, minority interest, preferred stock and pension deficit, less long-term and equity-method investments.",
    deals: deals.sort((a, b) => b.announced.localeCompare(a.announced)),
  };
  if (only.length === 0) await writeFile(PATH, JSON.stringify(library, null, 1) + "\n");
  else console.log("A trial run on some deals: the library was not written.");
  console.log(`\n${deals.length} deals kept, ${dropped.length} dropped.`);
  for (const line of dropped) console.log(`  ${line}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
