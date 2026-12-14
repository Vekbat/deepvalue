import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { CompanyFinancials } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import type { MarketQuote } from "../../src/data/providers/types";
import type { StockSplit } from "../../src/data/mapping/splits";
import type { RegressionBeta } from "../../src/data/reference/betas";
import { target } from "../../src/data/reference/exchangeCalendar";
import { validateRates, type RateCalendar } from "./rateCalendar";
import { validateVintages } from "./vintages";
import { repricePeers, requiredOutsidePeers } from "../capture-peers";
import { applyMarketSplits } from "../universe/prices";
import { betaHistoryRequest, measureBeta, outsidePeerLeverage, snapshotLeverage } from "../universe/betas";
import { buildMinorities, type MinorityEvidence } from "./minorities";
import { marketQuote, usMarketSecurity, type MarketHistory } from "./marketData";
import { type RateObservation } from "./sources";
import { assertFilingBasis, checkIdentity, priorListings, reconcileMembership, type MembershipAction } from "./filings";
import { type Manifest } from "../universe/manifest";
import { digest } from "./manifest";
import type { z } from "zod";

export type Frozen = {
  origin:"fixture"|"live"; friday:string; previousSession:string; prior:Manifest; members:Manifest; vintages:unknown;
  sec:{ticker:string;cik_str:number}[]; announcements:MembershipAction[];
  snapshots:Record<string,CompanyFinancials>; outside:Record<string,CompanyFinancials>;
  history:(ticker:string)=>MarketHistory;
  yields:z.infer<typeof RateObservation>[]; calendar:RateCalendar;
  subsidiaries:MinorityEvidence; collected:string;
};
export const read = <T>(path:string):T => JSON.parse(readFileSync("src/data/"+path+".json","utf8"));
export const write = (path:string,value:unknown,spaces?:number) => writeFileSync("src/data/"+path+".json",JSON.stringify(value,null,spaces)+"\n");

export function construct(f:Frozen) {
  const mode = f.origin === "fixture" ? "rehearsal" : "frozen";
  const rateEvidence=validateRates(f.friday,f.collected,f.calendar,f.yields,mode);
  const vintages=validateVintages(f.friday,f.collected,[...Object.values(f.snapshots),...Object.values(f.outside)],
    f.vintages,mode,f.previousSession);
  assert.deepEqual(vintages.holds,[],"Missing economic or transaction evidence");
  return { ...calculateSecurities(f), rates:rateEvidence.rates, rateEvidence, vintages };
}

// Reconcile market and filing dependencies independently of publication.
// This result contains neither rates nor release evidence and cannot be promoted.
export function calculateSecurities(f:Omit<Frozen,"vintages"|"yields"|"calendar">) {
  const week = target(f.friday);
  const {session} = week;
  const listings = priorListings(f.members);
  const rows = listings.map(x=>({...x,addedToIndex:f.members.entries.find(e=>e.ticker===x.ticker)?.addedToIndex??null}));
  const membership = reconcileMembership(session,priorListings(f.prior),rows,f.sec,f.announcements);
  assert.deepEqual(membership.active, listings.sort((a,b)=>a.ticker.localeCompare(b.ticker)));
  assert(f.members.asOf <= session && f.members.asOf >= f.prior.asOf);
  const tickers = f.members.entries.map(e=>e.ticker).sort();
  const outside = requiredOutsidePeers(tickers);
  assert.deepEqual(Object.keys(f.snapshots).sort(),tickers);
  assert.deepEqual(Object.keys(f.outside).sort(),outside);
  assert(f.origin==="fixture"||f.subsidiaries.provider!=="fixture","Invalid subsidiary evidence");
  const minorities = buildMinorities(f.subsidiaries,session);
  const quotes:Record<string,MarketQuote> = {}, actions:Record<string,readonly StockSplit[]> = {};
  const snapshots:Record<string,CompanySnapshot> = {};
  const hashes: Record<string,string> = {};
  const required = [...tickers,...outside].sort();
  const histories = new Map<string,MarketHistory>();
  for (const t of required) {
    const req = betaHistoryRequest(usMarketSecurity(t),session);
    const history = f.history(t);
    assert(f.origin==="fixture" || history.provider==="Yahoo Finance","Unapproved price history");
    hashes[t] = digest(history);
    histories.set(t,history);
    quotes[t] = marketQuote(req,history);
    actions[t] = history.splits;
    const financials = f.snapshots[t];
    if (!financials) continue;
    checkIdentity(t,financials.identity.cik,f.sec);
    assertFilingBasis(financials,session);
    const member = f.members.entries.find(e=>e.ticker===t)!;
    assert(financials.identity.ticker === t && financials.identity.cik === member.cik && financials.currency === "USD" &&
      financials.filings.length && financials.filings.every(x=>x.filed<=session), t+" filing basis");
    snapshots[t] = {financials:structuredClone(financials),quote:quotes[t]};
    applyMarketSplits(snapshots[t],history.splits,session);
  }
  const peers = repricePeers(f.outside,Object.fromEntries(outside.map(t=>[t,quotes[t]])),
    Object.fromEntries(outside.map(t=>[t,actions[t]])),session,outside,f.sec);
  const betas:Record<string,RegressionBeta> = {};
  const fallback:Record<string,string> = {};
  const benchmark = f.history("^GSPC");
  assert(f.origin==="fixture" || benchmark.provider==="Yahoo Finance","Unapproved benchmark");
  hashes["^GSPC"] = digest(benchmark);
  for (const t of required) {
    const leverage = snapshots[t] ? snapshotLeverage(snapshots[t]) : outsidePeerLeverage(peers.peers[t]);
    const measured = measureBeta(betaHistoryRequest(usMarketSecurity(t),session),histories.get(t)!,benchmark,leverage);
    if (measured.status !== "measured") { fallback[t]=measured.status; continue; }
    betas[t] = measured.beta;
    if (measured.monthlyFallback) fallback[t] = measured.monthlyFallback;
  }
  assert(Object.values(betas).length && Object.values(betas).every(b=>b.sessionEnd===session),"Incomplete regression week");
  return { snapshots, peers, minorities, members:f.members, hashes, fallback,
    betas:{ source:benchmark.provider, url:"https://finance.yahoo.com/quote/%5EGSPC/history/",
      method:"Two years weekly, five years monthly, paired total returns at confirmed session closes. Hamada unlevering, equal weighting of available windows.",
      windowEnd:Object.values(betas)[0].end,windowSessionEnd:session,retrieved:f.collected.slice(0,10),betas },
    splits:Object.entries(actions).filter(([,a])=>a.length).map(([ticker,events])=>({ticker,events})),
  };
}
