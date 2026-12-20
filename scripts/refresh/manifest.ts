import { validateMinorities } from "./minorities";
import { PendingFilings, pendingPath } from "./pendingFilings";
import { outsidePeerFlag, heldSplit, PRICED, withheldCarry, carriedFrom, holdNote, holdReason, isCarriedNote, isHoldNote } from "../../src/data/universe/filingHolds";
import { CarriedStore, carriedPath } from "./carried";
import { isDeepStrictEqual } from "node:util";
import { validateDisclosures } from "./disclosures";
import { digest, economicHash, sha } from "../../src/data/contentDigest";
export { canonical, digest, economicHash, sha } from "../../src/data/contentDigest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import type { Snapshot } from "../../src/terminal/data";
import { MarketManifest } from "../../src/data/marketStatus";
import { isSession, CALENDAR } from "../../src/data/reference/exchangeCalendar";
import { outsidePeers } from "../../src/workspace/peers";
import { SHARE_DATE, SHARE_COMPUTED } from "../../src/components/landing/shareFigures";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import type { SeededPeer } from "../../src/data/reference/peerMultiples";
import type { MarketQuote } from "../../src/data/providers/types";

function inputs() {
  const hashes: Record<string,string> = {};
  for (const root of ["src","scripts/universe","scripts/refresh"]) {
    for (const entry of readdirSync(root,{recursive:true,withFileTypes:true})) {
      if (!entry.isFile() || !/\.(?:tsx?|jsonl?)$/.test(entry.name)) continue;
      const path = join(entry.parentPath,entry.name);
      if (path.endsWith("logos.json") || /^scripts\/refresh\/(?:.*[Ff]ixture|run|rehearse|stage|schedule|release|policy|tree|localDrill|measure|moves|reconcile\w*)\.ts$/.test(path) || path.includes("/app/") || path.includes("/components/") && !path.includes("/landing/")) continue;
      const data = readFileSync(path);
      hashes[path] = path.endsWith(".json") ? economicHash(data.toString()) : sha(data);
    }
  }
  for (const path of ["scripts/briefs.ts","scripts/capture-peers.ts","package-lock.json","public/excel/functions.js","public/excel/pane.js"]) hashes[path] = sha(readFileSync(path));
  return hashes;
}
const read = <T>(path: string): T => JSON.parse(readFileSync("src/data/" + path + ".json","utf8"));
export function checkQuote(q: (MarketQuote & {currency?:string}) | null, ticker: string, date: string) {
  assert(q && !q.manual && q.ticker === ticker && q.source?.trim() && q.asOf === date && isSession(date) &&
    (q.currency === undefined || q.currency === "USD") && (!("marketEvidence" in q) || (q.marketEvidence as {currency:string})?.currency === "USD") && Number.isFinite(q.price) && q.yearLow != null && q.yearHigh != null &&
    Number.isFinite(q.yearLow) && Number.isFinite(q.yearHigh) && q.yearLow > 0 && q.yearLow <= q.price && q.price <= q.yearHigh,
  ticker + " invalid close, date, currency or range");
  return q;
}

export function checkMultiples(p: SeededPeer) {
  const cap = p.price != null && p.dilutedShares != null && p.dilutedShares > 0 ? p.price * p.dilutedShares : null;
  const ev = cap != null && p.netDebtAndOtherClaims != null ? cap + p.netDebtAndOtherClaims : null;
  for (const [field, numerator, denominator] of [
    ["evEbitda", ev, p.ebitda], ["evRevenue", ev, p.revenue], ["priceEarnings",cap,p.netIncome],
  ] as const) {
    const ratio = numerator == null || denominator == null || denominator <= 0 ? null : numerator / denominator;
    const actual = p.multiples[field];
    // Companion files store ratios rounded to a hundredth of a turn.
    assert(ratio === null ? actual === null : actual != null && Math.abs(ratio - actual) <= 0.0050000001,
      p.ticker + " inconsistent denominator or units for " + field);
  }
}

/**
 * The carried values a release publishes (carried.ts): stored for exactly the issuers its register carries with values,
 * each the company file and Terminal row its last good release published, by the digests the register records.
 */
export function checkCarriedStore(register: PendingFilings, data: unknown, date: string): CarriedStore {
  const store = CarriedStore.parse(data);
  // An empty store is left as the last release that wrote it (carried.ts nextStore); one that carries is this release's.
  assert(Object.keys(store.issuers).length ? store.asOf === date : store.asOf <= date,"Carried values are from another release");
  const carriedWith = register.issuers.filter(i => carriedFrom(i)).map(i => i.ticker);
  assert.deepEqual(Object.keys(store.issuers).sort(),carriedWith,"Carried values differ from the issuers carried");
  for (const t of carriedWith) {
    const from = carriedFrom(register.issuers.find(i => i.ticker === t))!, entry = store.issuers[t];
    assert(sha(entry.company) === from.snapshot && digest(entry.row) === from.row,t + " carried values differ from the release they are carried from");
  }
  return store;
}
/** A carried issuer's Terminal row: exactly the one its last good release published, flagged and dated, never this week's. */
export function checkCarriedRow(row: unknown, hold: PendingFilings["issuers"][number], store: CarriedStore, date: string) {
  const from = carriedFrom(hold)!;
  assert(isDeepStrictEqual(row,{...store.issuers[hold.ticker].row,state:"review",note:holdNote(hold,date),carriedAsOf:from.asOf}),
    hold.ticker + " carried row differs from the one last published");
}

export function marketManifest(screen: Snapshot) {
  const date = screen.date;
  assert(date && date === SHARE_DATE && screen.pointInTime === false && !screen.lateBetas, "Inconsistent source dates");
  validateMinorities(read("reference/listedMinorities"),date);
  validateDisclosures();
  // The filing register belongs to this release. A withheld issuer's row shows
  // its cited hold note and no current valuation, never a model figure.
  const register = PendingFilings.parse(read(pendingPath));
  assert.equal(register.asOf,date,"Filing register is from another release");
  const store = checkCarriedStore(register,read(carriedPath),date);
  const universe = read<{entries:{ticker:string;cik:string}[]}>("universe/manifest").entries;
  const tickers = universe.map(e => e.ticker).sort();
  const byId = new Map(screen.rows.map(r => [r.ticker,r]));
  assert.deepEqual([...byId.keys()].sort(),tickers,"Terminal coverage");
  assert.equal(screen.rows.length,byId.size,"Duplicate ticker");
  assert.deepEqual(readdirSync("src/data/demo").filter(p => p.endsWith(".json") && p !== "peers.json").sort(),tickers.map(t=>t+".json").sort(),"Orphan company");
  const peers = read<SavedPeers>("demo/peers").peers;
  const required = outsidePeers(tickers);
  assert.deepEqual(Object.keys(peers).sort(),required,"Outside peer coverage");
  type Priced = {carried?:string;price:number;priceAsOf:string;ticker:string;carriedAsOf?:string};
  const operating = read<{priceDate:string;companies:Record<string,SeededPeer>;carried?:Record<string,SeededPeer>}>("reference/peer-multiples");
  const others = read<{priceDate:string;companies:Record<string,Priced>;carried?:Record<string,Priced>}>("reference/kind-peer-figures");
  assert(operating.priceDate === date && others.priceDate === date,"Peer dates");
  assert.deepEqual([...Object.keys(operating.companies),...Object.keys(others.companies)].sort(), [...tickers,...required].sort(), "Peer file membership");
  // Each member's close this week, from its company file: a carried issuer's Terminal row shows its last good release's.
  const closes = new Map<string,number>();
  for (const {ticker,cik} of universe) {
    const { financials,quote } = read<CompanySnapshot>("demo/" + ticker);
    const row = byId.get(ticker)!;
    assert.equal(financials.identity.ticker,ticker);
    assert.equal(financials.identity.cik,cik,ticker + " issuer mismatch");
    assert.equal(financials.currency,"USD",ticker + " unsupported saved currency");
    const close: number = checkQuote(quote,ticker,date).price;
    closes.set(ticker,close);
    if (ticker === "HCA") assert.equal(Math.round(row.valuation!.dcf! * 100)/100,SHARE_COMPUTED,"Image differs from DCF");
    const hold = register.issuers.find(i => i.ticker === ticker);
    if (hold && carriedFrom(hold)) {
      checkCarriedRow(row,hold,store,date);
      continue;
    }
    if (withheldCarry(hold)) {
      assert(PRICED.every(field => row[field] === null),ticker + " published a price or price-based figure without values to carry");
    } else assert.equal(close,row.price,ticker + " Terminal price");
    assert(row.carriedAsOf === undefined && !isCarriedNote(row.note),ticker + " carries a stale carried flag");
    if (hold) assert(row.state === "review" && row.note === holdNote(hold,date) && row.value === null && row.gap === null &&
      row.method === null && (row.kind !== "operating" || (row.valuation?.dcf === null && row.valuation.evEbitda === null &&
        row.valuation.priceEarnings === null && row.valuation.review === holdReason(hold))), ticker + " exposed a withheld valuation");
    else assert(!isHoldNote(row.note), ticker + " carries a stale hold note");
  }
  for (const { ticker, held } of register.issuers)
    assert(held ? byId.has(ticker) : required.includes(ticker), ticker + " withheld issuer outside the release");
  // A carried issuer is a peer exactly as its last good release published it (peer-multiples.ts `carried`): that
  // release's close, dated. Its own figures, which only its own unpublished model reads, stay at this week's close.
  const carriedPeers = Object.keys({...operating.carried,...others.carried}).sort();
  assert.deepEqual(carriedPeers,register.issuers.filter(i => carriedFrom(i)).map(i => i.ticker).sort(),"Carried peers");
  for (const t of carriedPeers) {
    const p = (operating.carried?.[t] ?? others.carried?.[t]) as Priced;
    const from = carriedFrom(register.issuers.find(i => i.ticker === t))!;
    const carried = JSON.parse(store.issuers[t].company) as CompanySnapshot;
    assert(p.ticker === t && p.price === carried.quote?.price && p.priceAsOf === from.asOf && p.carriedAsOf === from.asOf,t + " carried peer");
    assert(!!operating.carried?.[t] === !!operating.companies[t],t + " carried peer of another kind");
    if (carried.financials.kind === "parts") {
      const published = store.issuers[t].partsFigures;
      assert(published && isDeepStrictEqual((p as Priced & { figures: unknown }).figures, published), t + " carried parts figures");
    }
    if (operating.carried?.[t]) checkMultiples(operating.carried[t]);
  }
  for (const t of [...tickers,...required]) {
    const p = (operating.companies[t] ?? others.companies[t]) as Priced;
    const frozen = peers[t] && register.issuers.find(i => i.ticker === t)?.checks?.some(c => heldSplit(c) || c.subject === "filing:peerBasis");
    const expectedDate = frozen ? peers[t].quote!.asOf : date;
    const flag = outsidePeerFlag(expectedDate, date);
    if (frozen) assert(flag.carriedAsOf, t + " held outside peer needs its last good close");
    const q: { price: number | null } = peers[t] ? checkQuote(peers[t].quote,t,expectedDate) : { price: closes.get(t)! };
    assert(p.ticker === t && p.price === q.price && p.priceAsOf === expectedDate &&
      p.carriedAsOf === flag.carriedAsOf && p.carried === flag.carried,t + " stale peer");
    if (operating.companies[t]) checkMultiples(operating.companies[t]);
    if (peers[t]) {
      const source = peers[t].figures.sources?.dilutedShares;
      const basis = source?.kind === "derived" ? /buying shares back at \$([0-9,.]+)/.exec(source.formula) : null;
      if (basis) assert.equal(Number(basis[1].replaceAll(",","")),q.price,t + " dilution at another close");
      for (const k of ["revenue","ebitda","netIncome","dilutedShares","netDebtAndOtherClaims"] as const)
        assert.equal(operating.companies[t][k],peers[t].figures[k], t + " inconsistent peer " + k);
    }
  }
  const briefs = read<Record<string,{reviewDigest?:string;digest:string}>>("briefs");
  assert.deepEqual(Object.keys(briefs).sort(),tickers,"Brief coverage");
  const reviewed = Object.values(briefs).filter(b => b.reviewDigest).length;
  const dependencies = inputs();
  const id = digest({ schema:1,calendar:CALENDAR,dependencies });
  const manifest = MarketManifest.parse({schema:1,id,date,key:screen.key,companies:tickers.length,outsidePeers:required.length,
    treasury:screen.treasury,membership:screen.membership,betaWeek:screen.beta,pointInTime:screen.pointInTime,reviewed,local:tickers.length-reviewed});
  return {manifest,dependencies};
}
