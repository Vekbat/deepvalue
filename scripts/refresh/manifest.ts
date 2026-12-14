import { validateMinorities } from "./minorities";
import { validateDisclosures } from "./disclosures";
import { createHash } from "node:crypto";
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

export const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
// Never sort positional arrays (e.g. a filing index is an offset). Sort keyed
// records here and unordered collections by their stable ID at the boundary.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const fields = Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
    return "{" + fields.map(([k,v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
  }
  if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) throw Error("Invalid digest input");
  return JSON.stringify(value);
}
export const digest = (value: unknown) => sha(canonical(value));
export function economicHash(json: string) {
  const stamps = new Set(["retrievedAt","retrieved","capturedAt","written"]);
  const value = JSON.parse(json,(k,v) => stamps.has(k) ? undefined : v);
  if (Array.isArray(value?.entries) && value.entries.every((x: {ticker?:string}) => x.ticker))
    value.entries.sort((a:{ticker:string},b:{ticker:string}) => a.ticker < b.ticker ? -1 : 1);
  return digest(value);
}
function inputs() {
  const hashes: Record<string,string> = {};
  for (const root of ["src","scripts/universe","scripts/refresh"]) {
    for (const entry of readdirSync(root,{recursive:true,withFileTypes:true})) {
      if (!entry.isFile() || !/\.(?:tsx?|jsonl?)$/.test(entry.name)) continue;
      const path = join(entry.parentPath,entry.name);
      if (path.endsWith("logos.json") || path.includes("/app/") || path.includes("/components/") && !path.includes("/landing/")) continue;
      const data = readFileSync(path);
      hashes[path] = path.endsWith(".json") ? economicHash(data.toString()) : sha(data);
    }
  }
  for (const path of ["scripts/briefs.ts","scripts/capture-peers.ts","package-lock.json"]) hashes[path] = sha(readFileSync(path));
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

export function marketManifest(screen: Snapshot) {
  const date = screen.date;
  assert(date && date === SHARE_DATE && screen.pointInTime === false && !screen.lateBetas, "Inconsistent source dates");
  validateMinorities(read("reference/listedMinorities"),date);
  validateDisclosures();
  const universe = read<{entries:{ticker:string;cik:string}[]}>("universe/manifest").entries;
  const tickers = universe.map(e => e.ticker).sort();
  const byId = new Map(screen.rows.map(r => [r.ticker,r]));
  assert.deepEqual([...byId.keys()].sort(),tickers,"Terminal coverage");
  assert.equal(screen.rows.length,byId.size,"Duplicate ticker");
  assert.deepEqual(readdirSync("src/data/demo").filter(p => p.endsWith(".json") && p !== "peers.json").sort(),tickers.map(t=>t+".json").sort(),"Orphan company");
  const peers = read<SavedPeers>("demo/peers").peers;
  const required = outsidePeers(tickers);
  assert.deepEqual(Object.keys(peers).sort(),required,"Outside peer coverage");
  const operating = read<{priceDate:string;companies:Record<string,SeededPeer>}>("reference/peer-multiples");
  const others = read<{priceDate:string;companies:Record<string,{price:number;priceAsOf:string;ticker:string}>}>("reference/kind-peer-figures");
  assert(operating.priceDate === date && others.priceDate === date,"Peer dates");
  assert.deepEqual([...Object.keys(operating.companies),...Object.keys(others.companies)].sort(), [...tickers,...required].sort(), "Peer file membership");
  for (const {ticker,cik} of universe) {
    const { financials,quote } = read<CompanySnapshot>("demo/" + ticker);
    const row = byId.get(ticker)!;
    assert.equal(financials.identity.ticker,ticker);
    assert.equal(financials.identity.cik,cik,ticker + " issuer mismatch");
    assert.equal(financials.currency,"USD",ticker + " unsupported saved currency");
    assert.equal(checkQuote(quote,ticker,date).price,row.price,ticker + " Terminal price");
    if (ticker === "HCA") assert.equal(Math.round(row.valuation!.dcf! * 100)/100,SHARE_COMPUTED,"Image differs from DCF");
  }
  for (const t of [...tickers,...required]) {
    const p = operating.companies[t] ?? others.companies[t];
    const q: { price: number | null } = peers[t] ? checkQuote(peers[t].quote,t,date) : byId.get(t)!;
    assert(p.ticker === t && p.price === q.price && p.priceAsOf === date,t + " stale peer");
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
