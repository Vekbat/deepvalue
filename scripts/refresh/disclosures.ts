import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { CompanyFinancials } from "../../src/data/model";
import type { SeededPeer } from "../../src/data/reference/peerMultiples";
import type { PartsTextFigure } from "../../src/data/sector/text/partsText";
import type { StatedCombinedRatio } from "../../src/data/sector/text/insurerCombinedRatio";
import type { FilingQuote, ReportedFfo } from "../../src/data/sector/text/reitFfo";
import type { ReportedAffo } from "../../src/data/sector/text/reitAffo";
import type { ReitTextLine } from "../../src/data/sector/text/reitTextLines";
import type { LensFiguresFile } from "../../src/workspace/kinds/operating";
import { staleTextFigures, textFiguresIn, type TextFigure } from "../universe/refreshLib";

type Lookup = (ticker: string) => CompanyFinancials;

// Approved *evidence*, including unavailable readings, basis, units, and
// passages. A rerun cannot update these from its own candidate. A changed
// passage (even with an unchanged number) needs a new source review.
const reviewed = {
  "insurer-combined-ratio.json": "c3032100a48c6d207722d85144a8a2afc6716b1d3fb9b115867fe403615bcdf0",
  "parts-text.json": "844a0f40a2252d66b5dec69058e05a31a938c69dbd193fa55f5cf6fc0ff93dac",
  "reit-affo.json": "edd5f56ce4325650849903a01909ae574b5447a138d58f9456595a8b04115ef1",
  "reit-ffo.json": "ff16d6653deec0d8a4786e8663d25fddd56a8e554873617669f51d63ed5c54bd",
  "reit-lines.json": "503bd4c761fd554cf217632ceef56619b1b3bbfd83edc22cc2fb0d7dfa1a5c31",
};
/** The hand-reviewed text files (src/data/sector/text), each pinned by its evidence hash above. */
export const REVIEWED_TEXT_FILES: readonly string[] = Object.keys(reviewed).sort();
export function checkEvidence(value: unknown, expected: string, name: string) {
  const stable = JSON.stringify(value, (_,v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a],[b]) => a < b ? -1 : 1)) : v);
  assert(createHash("sha256").update(stable).digest("hex") === expected, name + " evidence changed. Review passages and units");
}

// The September 10-Q announcement is separate from the June special. Compare
// the regular dividend with the full tagged total, to exclude another special.
// https://www.sec.gov/Archives/edgar/data/1070750/000107075026000156/hst-20260930.htm
export const septemberDividend = "announced a regular quarterly cash dividend of $0.20 per share";
function historicalDividend(f: TextFigure & {latest:string}, company?: CompanyFinancials) {
  if (f.file !== "reit-lines.json" || f.figure !== "specialDividend" || f.form !== "10-Q" ||
    f.ticker !== "HST" || f.period !== "2026-06-30" || f.accession !== "0001070750-26-000126" ||
    f.latest !== "2026-09-30" || company?.identity.ticker !== "HST" || Number(company.identity.cik) !== 1070750 ||
    company.sector?.kind !== "reit" || company.currency !== "USD") return false;
  const quarters = company.sector.quarterly;
  const latest = latestFiling(company, "10-Q");
  if (latest?.accession !== "0001070750-26-000156" || latest.filed !== "2026-11-06" ||
    quarters.at(-1)?.date !== f.latest || (company.source.latestFiledPeriod ?? f.latest) > f.latest) return false;
  const matches = (start:string, end:string, accession:string, amount:number) => {
    const found = quarters.filter(q => q.date === end);
    const line = found[0]?.dividendsDeclaredPerShare;
    if (found.length !== 1 || line?.value !== amount || line.source.kind !== "reported") return false;
    const source = line.source;
    const filing = company.filings[source.filing];
    return source.taxonomy === "us-gaap" && source.tag === "CommonStockDividendsPerShareDeclared"
      && source.start === start && source.end === end && filing?.accession === accession && filing.form === "10-Q";
  };
  const regular = Number(/regular quarterly cash dividend of \$(\d+\.\d+) per share/.exec(septemberDividend)?.[1]);
  return matches("2026-04-01", f.period, f.accession, 0.92) && matches("2026-07-01", f.latest, latest.accession, regular);
}
export function latestFiling(company: CompanyFinancials, prefix: string, cik = company.identity.cik) {
  return company.filings.filter(f => f.form.startsWith(prefix) && (f.cik ?? company.identity.cik) === cik)
    .sort((a,b) => b.filed.localeCompare(a.filed) || b.accession.localeCompare(a.accession))[0];
}
export function unresolvedStale(figures: readonly TextFigure[], snapshots: ReadonlyMap<string,CompanyFinancials>) {
  return staleTextFigures(figures,snapshots).filter(f => !historicalDividend(f,snapshots.get(f.ticker)));
}

function amount(q: FilingQuote) {
  assert(q.words.includes(q.stated) && q.scale > 0, "Missing REIT passage or scale");
  if (q.exchangeRatio) assert(q.exchangeRatio.words.includes(q.exchangeRatio.stated)
    && Number(q.exchangeRatio.stated) === q.exchangeRatio.ratio, "Invalid share exchange ratio");
  return Number(q.stated.replaceAll(",","")) * q.scale * (q.exchangeRatio?.ratio ?? 1);
}

function verifyFunds(row: ReportedFfo | ReportedAffo) {
  const total = "ffo" in row ? row.ffo : row.affo;
  const {perShare, shares} = row.quotes;
  const printed = "ffo" in row ? row.quotes.ffo : row.quotes.affo;
  const quarters = "affo" in row ? row.quotes.affoQuarters : undefined;
  if (row.basis === "none") {
    assert(row.perShare === null && total === null && !Object.keys(row.quotes).length, row.ticker + " unsupported funds");
    return;
  }
  if (total !== null) {
    const dollars = printed ? amount(printed) : quarters?.length === 4 ? quarters.reduce((n,q) => n+amount(q),0) : NaN;
    assert(Math.abs(total-dollars) <= 0.5, row.ticker + " funds scaling");
  }
  if (row.basis === "reported") assert(perShare && amount(perShare) === row.perShare, row.ticker + " reported share");
  else {
    const count = shares?.reduce((n,q) => n+amount(q),0);
    // Saved counts round to one share, calculated FFO/AFFO to 4 decimals.
    assert(count && row.sharesAndUnits && Math.abs(count-row.sharesAndUnits) <= 0.5 && total !== null && row.perShare !== null
      && Math.abs(total/count - row.perShare) <= 0.00005, row.ticker + " computed share");
  }
}

export function verifyText(file:string, data:unknown) {
  assert(Object.hasOwn(reviewed,file), "Unrecognized disclosure file");
  checkEvidence(data, reviewed[file as keyof typeof reviewed],file);
  if (file === "reit-ffo.json" || file === "reit-affo.json") (data as (ReportedFfo|ReportedAffo)[]).forEach(verifyFunds);
  if (file === "reit-lines.json") for (const line of data as ReitTextLine[]) {
    assert(Math.abs(line.quotes.reduce((n,q) => n+amount(q),0) - line.value) < 1e-5, line.ticker + " REIT line");
  }
  if (file === "insurer-combined-ratio.json") for (const row of (data as {entries:StatedCombinedRatio[]}).entries) {
    assert(row.quote.includes((row.value*100).toFixed(1)) && row.basisQuote.trim(), row.ticker + " underwriting basis");
  }
  if (file === "parts-text.json") for (const row of (data as {figures:PartsTextFigure[]}).figures) {
    if (row.value === null) assert(row.note.includes("Left empty"), row.ticker + " unsupported estimate");
    else {
      const values = row.quote.replaceAll(",","").match(/\d+(?:\.\d+)?/g)?.map(Number);
      assert((row.unit === "shares" ? [1e6] : [1e3,1e6,1e9]).some(scale => values?.includes(row.value! / scale)),
        row.ticker + " parts scaling");
    }
  }
  return textFiguresIn(file,data);
}

/**
 * The filing window the captive finance and utility figures were reviewed against: for each issuer, its CIK, the latest
 * annual balance sheet, the latest balance sheet and the latest 10-Q or 10-K, as main's statements stood when the figures
 * were reviewed. The hash binds it (verifyLens checks the statements against the same hash), so it changes only with a new
 * review of the figures. A periodic report for any other period waits for that review (reviewedFigures.ts): the weekly
 * refresh leaves it unread and carries the issuer.
 */
export const FILING_WINDOW = "4747b5f00975bdccda50c110a348d4162fdaa3c1a8ef99cc7390bb0648284cb1";
export const REVIEWED_WINDOW: readonly (readonly [ticker: string, cik: string, annual: string, latest: string, accession: string])[] = [
  ["AEE","0001002910","2025-12-31","2026-09-30","0001002910-26-000032"],["AEP","0000004904","2025-12-31","2026-09-30","0000004904-26-000072"],
  ["ATO","0000731802","2026-09-30","2026-09-30","0000731802-26-000150"],["AWK","0001410636","2025-12-31","2026-09-30","0001410636-26-000149"],
  ["CAT","0000018230","2025-12-31","2026-09-30","0000018230-26-000057"],["CMS","0000811156","2025-12-31","2026-09-30","0000811156-26-000032"],
  ["CNP","0001130310","2025-12-31","2026-09-30","0001130310-26-000048"],["D","0000715957","2025-12-31","2026-09-30","0001193125-26-440697"],
  ["DE","0000315189","2025-11-02","2026-08-02","0001104659-26-102213"],["DTE","0000936340","2025-12-31","2026-09-30","0000936340-26-000169"],
  ["DUK","0001326160","2025-12-31","2026-09-30","0001326160-26-000051"],["ED","0001047862","2025-12-31","2026-09-30","0001047862-26-000155"],
  ["EIX","0000827052","2025-12-31","2026-09-30","0000827052-26-000073"],["ES","0000072741","2025-12-31","2026-09-30","0001628280-26-071541"],
  ["ETR","0000065984","2025-12-31","2026-09-30","0000065984-26-000325"],["EVRG","0001711269","2025-12-31","2026-09-30","0001711269-26-000117"],
  ["EXC","0001109357","2025-12-31","2026-09-30","0001109357-26-000095"],["FE","0001031296","2025-12-31","2026-09-30","0001031296-26-000144"],
  ["GM","0001467858","2025-12-31","2026-09-30","0001467858-26-000059"],["LNT","0000352541","2025-12-31","2026-09-30","0000352541-26-000047"],
  ["NEE","0000753308","2025-12-31","2026-09-30","0000753308-26-000081"],["NI","0001111711","2025-12-31","2026-09-30","0001111711-26-000100"],
  ["PCG","0001004980","2025-12-31","2026-09-30","0001004980-26-000055"],["PEG","0000788784","2025-12-31","2026-09-30","0001193125-26-443789"],
  ["PNW","0000764622","2025-12-31","2026-09-30","0000764622-26-000050"],["PPL","0000922224","2025-12-31","2026-09-30","0000922224-26-000052"],
  ["SO","0000092122","2025-12-31","2026-09-30","0000092122-26-000069"],["SRE","0001032208","2025-12-31","2026-09-30","0001032208-26-000054"],
  ["WEC","0000783325","2025-12-31","2026-09-30","0000783325-26-000107"],["XEL","0000072903","2025-12-31","2026-09-30","0000072903-26-000181"],
];
checkEvidence(REVIEWED_WINDOW,FILING_WINDOW,"Utility or captive filing window");
/** The period of Ford's statements the frozen Ford Credit figures in GM's industrial comparison were reviewed against
 * (lens-figures.ts frozenFordCredit). */
export const FORD_CREDIT_PERIOD = "2026-09-30";
/** The balance sheet Air Products' affiliate and development claim was reviewed against (verifyAffiliates). */
export const APD_ACCESSION = "0000002969-26-000050";
export const APD_AFFILIATE_PERIOD = "2026-09-30";

// Prices may move independently. The underlying finance arm figures and
// utility disclosures remain tied to their reviewed filing windows.
export function verifyLens(file: Pick<LensFiguresFile,"captives"|"utilities">, lookup:Lookup) {
  const captives = Object.fromEntries(Object.entries(file.captives).map(([key,entry]) => {
    const { multiple, ...facts } = entry;
    assert(multiple.priceDate && entry.ticker === key && entry.date === lookup(key).ltm.balanceSheet?.date,
      key + " stale captive finance basis");
    return [key,facts];
  }));
  checkEvidence(captives,"e0e8c549c0f5612d192f7f2304f76adc75cdfffd90e0b6456c7914431952ff36","Captive finance");
  checkEvidence(file.utilities,"56c080650f26e6636ebadc76d8749c73025e5f9580fdebe6aa4e57190c3b9706","Utilities");
  const periods = Object.keys({...file.captives,...file.utilities}).sort().map(t => {
    const c = lookup(t);
    return [t,c.identity.cik,c.annual.balanceSheets.at(-1)?.date,c.ltm.balanceSheet?.date,latestFiling(c,"10-")?.accession];
  });
  checkEvidence(periods,FILING_WINDOW,"Utility or captive filing window");
  return periods.length;
}

/** Separate repriced market terms from the filed evidence embedded in Ford's
 * industrial calculation. Only the market and DCF components may rotate. */
export function verifyLensMultiples(file: Pick<LensFiguresFile,"captives">,
  peers: {priceDate:string;companies:Record<string,SeededPeer>;carried?:Record<string,SeededPeer>}) {
  for (const [ticker,{multiple}] of Object.entries(file.captives)) {
    assert(multiple.priceDate === peers.priceDate,ticker + " stale lens multiple date");
    const all = [...multiple.eligible,...multiple.excluded,...multiple.exCaptive];
    for (const row of all) {
      // A peer as the lens reads it: a carried one at its last good release's close (peer-multiples.ts `carried`).
      const entry = peers.carried?.[row.ticker] ?? peers.companies[row.ticker];
      assert(entry && entry.priceAsOf === (entry.carriedAsOf ?? peers.priceDate),row.ticker + " industrial peer date");
      if (row.ticker !== "F") {
        assert(!("exArm" in row) && row.evEbitda === entry.multiples.evEbitda,row.ticker + " stale industrial peer multiple");
      }
    }
    if (ticker !== "GM") continue;
    const ford = peers.carried?.F ?? peers.companies.F;
    const worked = multiple.eligible.filter(r=>r.ticker === "F");
    const text = worked[0]?.exArm;
    assert(ford && worked.length === 1 && text && text.includes("(" + ford.price + " × "), "Missing or stale Ford comparison");
    checkEvidence([
      text.slice(text.indexOf("its equity of"),text.indexOf("; justified")),
      text.slice(text.indexOf("[2021:"),text.indexOf("]; ke")),
      text.slice(text.indexOf("less Ford Credit's")),
    ],"05c81fbf357867b1fd11d93ebdaafe5c452ca24ea1f0b68c9132c611f0cf03ad","Ford Credit");
    const priceToBook = Number(/Ford Credit at ([0-9.]+)x/.exec(text)?.[1]);
    const industrial = (ford.ebitda ?? NaN) - (3044 + 2811)*1e6;
    const beforeArm = (ford.price ?? NaN)*(ford.dilutedShares ?? NaN) +
      (ford.netDebtAndOtherClaims ?? NaN) - (ford.longTermInvestments ?? NaN);
    const ev = beforeArm - priceToBook*14538e6;
    // The text prints the book factor and the reported multiple to 2 decimals.
    // At a stated bound the factor is exact.
    const capped = text.includes("held at the 1.6x ceiling") || text.includes("held at the 0.8x floor");
    const tolerance = 0.005 + (capped ? 0 : 0.005*14538e6/industrial);
    assert(priceToBook >= 0.8 && priceToBook <= 1.6 && industrial > 0 && ev > 0 &&
      Math.abs(worked[0].evEbitda-ev/industrial) <= tolerance, "Ford industrial EV/EBITDA mismatch");
  }
}

/** The filing and balance sheet claims the affiliate review actually pins. */
export function affiliateMatches(c:CompanyFinancials,row:{date:string;accn:string}) {
  const sheet = c.ltm.balanceSheet;
  if (c.currency !== "USD" || sheet?.date !== row.date || latestFiling(c,"10-")?.accession !== row.accn) return false;
  if (c.identity.ticker !== "APD") return !sheet.equityMethodInvestments?.value && !sheet.longTermInvestments?.value;
  const line = sheet.equityMethodInvestments;
  const nci = sheet.developmentMinorityInterest;
  return line?.value === 5714e6 && line.source.kind === "reported" &&
    line.source.tag === "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures" && line.source.end === sheet.date &&
    c.filings[line.source.filing]?.accession === APD_ACCESSION && nci?.value === 2004e6 &&
    nci.source.kind === "derived" && nci.source.formula.includes(APD_ACCESSION);
}

export function verifyAffiliates(rows:Record<string,{date:string;accn:string;usd:number}>,lookup:Lookup) {
  checkEvidence(rows,"b8053648c6c40cb3932f2d4dc95a550124891ccd736f53012894470ec3c5b0bd","Affiliate reviews");
  for (const [ticker,row] of Object.entries(rows))
    assert(affiliateMatches(lookup(ticker),row),ticker + " changed affiliate basis");
  assert(affiliateMatches(lookup("APD"),{date:APD_AFFILIATE_PERIOD,accn:APD_ACCESSION}),
    "APD affiliate or development claim needs review");
  return Object.keys(rows).length + 1;
}

export function validateDisclosures(root = process.cwd()) {
  const data = join(root,"src/data");
  const read = (path:string) => JSON.parse(readFileSync(join(data,path),"utf8"));
  const directory = "sector/text";
  const filenames = readdirSync(join(data,directory)).filter(f=>f.endsWith(".json")).sort();
  assert.deepEqual(filenames,Object.keys(reviewed).sort(),"Disclosure file coverage");
  const figures = filenames.flatMap(f => verifyText(f,read(join(directory,f))));
  const snapshots = new Map<string,CompanyFinancials>();
  const lookup:Lookup = ticker => {
    const cached = snapshots.get(ticker);
    if (cached) return cached;
    const company:CompanyFinancials = read("demo/"+ticker+".json").financials;
    assert(company.identity.ticker === ticker, ticker + " mismatched issuer");
    snapshots.set(ticker,company);
    return company;
  };
  for (const f of figures) {
    const c = lookup(f.ticker);
    // Annual AFFO may be reported in an earnings exhibit, outside Company Facts.
    if (f.form === "8-K") continue;
    const ref = c.filings.find(v => v.accession === f.accession);
    assert(ref && (!f.form || f.form === ref.form), f.ticker + " missing filing " + f.accession);
    if (ref.form === "10-K" && f.period === c.annual.balanceSheets.at(-1)?.date)
      assert(latestFiling(c,"10-K",ref.cik)?.accession === ref.accession, f.ticker + " annual filing changed");
    if (ref.form === "10-Q" && f.period === c.ltm.balanceSheet?.date)
      assert(latestFiling(c,"10-Q",ref.cik)?.accession === ref.accession, f.ticker + " quarterly filing changed");
  }
  const stale = unresolvedStale(figures,snapshots);
  assert(!stale.length, "Unreviewed disclosures " + stale.map(f => f.ticker + "/" + f.figure + "/" + f.latest).join(", "));
  const historical = staleTextFigures(figures,snapshots).length;
  const lensFile = read("reference/lens-figures.json");
  const lens = verifyLens(lensFile,lookup);
  verifyLensMultiples(lensFile,read("reference/peer-multiples.json"));
  const affiliates = verifyAffiliates(read("reference/affiliateReview.json"),lookup);
  return {checked:figures.length,historical,lens,affiliates};
}
