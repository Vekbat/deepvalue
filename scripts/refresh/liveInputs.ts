import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { LISTED_MINORITIES, type ListedMinority } from "../../src/data/reference/listedMinorities";
import { target, closeInstant, shift, ZONE } from "../../src/data/reference/exchangeCalendar";
import { parseConstituents } from "../universe/members";
import type { Manifest } from "../universe/manifest";
import { priorListings, reconcileMembership } from "./filings";
import { LISTED_SUBSIDIARIES, REVIEWED_OWNERSHIP, validateMinorities, type MinorityEvidence } from "./minorities";
import { requirePublicMarketFeed } from "./marketData";
import { bounded, Transient } from "./sources";
import { failTogether } from "./together";
import { compareMembership, RECORDED } from "./membership";
import { indexMoved } from "../../src/data/universe/indexChange";
import baseline from "./issuer-baseline.json";
import { closingAuction, foreignClosures } from "./foreignCalendar";
import basis from "./shareBasis.json";

async function request(url:string) {
  return bounded(async signal=>{
    const res=await fetch(url,{signal,redirect:"error",headers:{"User-Agent":"DeepValue/1.0 (https://deepvalue-app.vercel.app)"}})
      .catch(()=>{ throw new Transient("Connection failed"); });
    if ([408,429].includes(res.status)||res.status>=500) {
      const retry=res.headers.get("retry-after")??"0";
      const ms=/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();
      await res.body?.cancel();
      throw new Transient("HTTP "+res.status,Number.isFinite(ms)?ms:90000);
    }
    assert(res.ok && res.body,"Source returned HTTP "+res.status);
    const buffer:Uint8Array[]=[];
    let size=0;
    const reader=res.body.getReader();
    for (;;) {
      const {done,value:part}=await reader.read();
      if(done)break;
      size+=part.length;
      assert(size<=4_000_000,"Unexpected source size");
      buffer.push(part);
    }
    return JSON.parse(Buffer.concat(buffer).toString()) as unknown;
  });
}

export async function liveMembership(friday:string, prior:Manifest) {
  const {close,session}=target(friday);
  const result=await request("https://en.wikipedia.org/w/api.php?action=query&titles=List_of_S%26P_500_companies&prop=revisions&rvstart="+
    encodeURIComponent(close.replace(".000",""))+"&rvlimit=1&rvprop=timestamp%7Ccontent%7Cids&rvslots=main&format=json&formatversion=2");
  const revision=z.object({timestamp:z.iso.datetime(),revid:z.int().positive(),slots:z.object({main:z.object({content:z.string()})})});
  const page=z.object({revisions:z.array(revision).length(1)});
  const rev=z.object({query:z.object({pages:z.array(page).length(1)})}).parse(result).query.pages[0].revisions[0];
  assert(Date.parse(rev.timestamp)<=Date.parse(close));
  const rows=parseConstituents(rev.slots.main.content);
  return listedMembers(session,prior,rows,"Wikipedia, List of S&P 500 companies (constituents table, revision "+rev.revid+")");
}

/** The saved companies, dated at `session` while they are still the index, or left at the date they last were. */
export function listedMembers(session:string,prior:Manifest,rows:ReturnType<typeof parseConstituents>,table:string,changes=RECORDED) {
  const change=compareMembership(session,prior,rows,table,changes);
  const members=structuredClone(prior);
  delete members.indexChange;
  if(change) members.indexChange=change;
  if(!indexMoved(change ?? undefined)) {
    members.asOf=session;
    members.description="Members of the S&P 500 index as listed on "+session;
    members.source=table+", checked against the SEC ticker list";
  }
  // Every listing still in the table is checked against the SEC's pinned identities, as is each saved one that left it.
  const listings=priorListings(prior);
  const {active}=reconcileMembership(session,listings,[...rows.filter(r=>listings.some(l=>l.ticker===r.ticker))
    .map(r=>r.addedToIndex && r.addedToIndex>session ? {...r,addedToIndex:null} : r),
    ...listings.filter(l=>!rows.some(r=>r.ticker===l.ticker)).map(l=>({...l,addedToIndex:null}))],baseline,[]);
  for (const e of members.entries) {
    Object.assign(e,{securityIds:Object.fromEntries(active.filter(a=>a.cik===e.cik).map(a=>[a.ticker,a.security]))});
  }
  return members;
}

const chart=z.object({chart:z.object({error:z.null(),result:z.array(z.object({
  meta:z.object({symbol:z.string(),exchangeTimezoneName:z.string(),currency:z.string(),dataGranularity:z.string(),
    // Read only to recognise a repeated closing print. A missing or malformed value just withholds that exception.
    regularMarketTime:z.int().positive().optional().catch(undefined),regularMarketPrice:z.number().positive().optional().catch(undefined)}),
  events:z.object({splits:z.record(z.string(),z.object({date:z.int()})).optional()}).optional(),
  timestamp:z.array(z.int().positive()), indicators:z.object({quote:z.array(z.object({close:z.array(z.number().positive().nullable())})).length(1)})
})).length(1)})});
const zones={USD:"America/New_York",AUD:"Australia/Sydney",HKD:"Asia/Hong_Kong",FX:"Europe/London"};
export function observation(raw:unknown,symbol:string,currency:keyof typeof zones,session:string,previous:string) {
  const {meta,timestamp,indicators,events}=chart.parse(raw).chart.result[0];
  const fx=currency==="FX", timeZone=zones[currency];
  assert(meta.symbol===symbol&&meta.currency===(fx?"USD":currency)&&meta.exchangeTimezoneName===timeZone&&
    meta.dataGranularity===(fx?"5m":"1d"),symbol+" metadata");
  const closure=currency==="HKD" || currency==="AUD" ? foreignClosures(session)[currency] : undefined;
  const priceDate=closure?.previous??session;
  const day=(seconds:number)=>new Date(seconds*1000).toLocaleDateString("en-CA",{timeZone});
  assert(!Object.values(events?.splits??{}).some(s=>day(s.date)>previous),symbol+" split requires reconciliation");
  const prices=indicators.quote[0].close;
  assert(prices.length===timestamp.length && timestamp.every((t,i)=>i===0||t>timestamp[i-1]),symbol+" unordered data");
  const candidates=timestamp.flatMap((t,i)=>{
    const price=prices[i];
    if(closure && price && day(t)>priceDate && day(t)<=session) throw Error(symbol+" unexpected holiday trade");
    if(!price||day(t)!==priceDate) return [];
    const at=(t+(fx?300:0))*1000;
    if(fx && new Date(at).toLocaleTimeString("en-GB",{timeZone:zones.USD})>"18:00:00")return [];
    return [{price,at}];
  });
  // Until Yahoo merges it, a session's closing print can follow its daily bar as a second bar for that day
  // (REA.AX on 2026-12-18: 10:00 and 16:10:08 AEDT). Accept that one repeat only as the feed's own settled close:
  // the day's only other row, stamped meta.regularMarketTime at or after the exchange's regular close (the XNYS
  // calendar with its early closes; for ASX and HKEX the earliest closing-auction match, including half days, from
  // foreignCalendar.ts), with both closes equal to meta.regularMarketPrice. Yahoo stores bar prices in single precision
  // (159.88999938964844 for 159.89), so the quote is compared at that precision. Keep the regular-session bar.
  const repeat=()=>{
    const sameDay=timestamp.filter(t=>day(t)===priceDate), [first,second]=candidates, quote=meta.regularMarketPrice;
    if(candidates.length!==2 || sameDay.length!==2 || sameDay[1]!==meta.regularMarketTime || quote===undefined) return false;
    const settled=currency==="USD" ? sameDay[1]*1000>=Date.parse(closeInstant(priceDate)) : currency!=="FX" &&
      new Date(sameDay[1]*1000).toLocaleTimeString("en-GB",{timeZone})>=closingAuction(currency,priceDate);
    return settled && second.price===first.price && Math.fround(first.price)===Math.fround(quote);
  };
  const row=fx ? candidates.at(-1) : candidates[0];
  assert(row && (fx ? row.at>=Date.parse(closeInstant(session)) : candidates.length===1 || repeat()),
    symbol+" missing or ambiguous close");
  return {...row,priceDate,closure:closure?.reference??null};
}

const count=z.object({asOfDate:z.iso.date(),reportedValue:z.object({raw:z.int().positive()})});
const annual="annualOrdinarySharesNumber", quarterly="quarterlyOrdinarySharesNumber";
const shareSeries=z.object({timeseries:z.object({error:z.null(),result:z.array(z.object({
  meta:z.object({symbol:z.array(z.string()),type:z.tuple([z.enum([annual,quarterly])])}),
  [quarterly]:z.array(count).optional(),[annual]:z.array(count).optional()
})).length(2)})});

type Stake = typeof LISTED_SUBSIDIARIES[number];
type Amount = {asOf:string; count:number};
/** A share count that differs from the last evidenced one without dated evidence of its own. `seen` is what the feed lists. */
export class SharesUnproven extends Error {
  constructor(message:string,readonly seen:Amount) { super(message); }
}
export function latestShares(raw:unknown,symbol:string,through:string,prior?:Amount):Amount {
  const series=shareSeries.parse(raw).timeseries.result;
  const values=new Map<string,number>();
  for (const type of [annual,quarterly] as const) {
    const entry=series.find(r=>r.meta.type[0]===type);
    assert(entry && !entry[type===annual?quarterly:annual],symbol+" ambiguous share series");
    assert.deepEqual(entry.meta.symbol,[symbol]);
    const rows=entry[type];
    assert(rows?.length,symbol+" missing share series");
    const seen=new Set<string>();
    for (const row of rows) {
      if (row.asOfDate>through) continue;
      const date=row.asOfDate, value=row.reportedValue.raw;
      assert(!seen.has(date) && (!values.has(date)||values.get(date)===value),symbol+" ambiguous share count");
      seen.add(date);
      values.set(date,value);
    }
  }
  const asOf=[...values.keys()].sort().at(-1);
  assert(asOf,symbol+" missing share count");
  const latest={asOf,count:values.get(asOf)!};
  if (prior && values.get(prior.asOf)!==prior.count) throw new SharesUnproven(symbol+" prior share count changed or missing",latest);
  return latest;
}

async function query(path:string) {
  await wait(400);
  return request("https://query1.finance.yahoo.com/"+path);
}
export async function fetchShares(symbol:string,through:string,prior?:Amount) {
  requirePublicMarketFeed("Yahoo Finance");
  const end=Math.floor(Date.now()/1000);
  return latestShares(await query("ws/fundamentals-timeseries/v1/finance/timeseries/"+symbol+
    "?type="+quarterly+","+annual+"&period1="+(end-3*365*86400)+"&period2="+end),symbol,through,prior);
}

const capture=z.strictObject({
  schema:z.literal(1),provider:z.literal("Yahoo Finance"),friday:z.iso.date(),runId:z.string().regex(/^[1-9]\d{0,19}$/),
  observedBy:z.iso.datetime(),rows:z.array(z.strictObject({
    parent:z.string(),symbol:z.string(),asOf:z.iso.date(),count:z.int().positive(),
  })).length(LISTED_SUBSIDIARIES.length),
});
type Capture=z.infer<typeof capture>;
export function verifyCapture(raw:unknown,session:string,runId:string) {
  const file=capture.parse(raw);
  const week=target(file.friday);
  const observed=new Date(file.observedBy);
  const day=observed.toLocaleDateString("en-CA",{timeZone:ZONE});
  assert(file.runId===runId && week.session===session && day>=shift(week.friday,-1)
    && observed.getTime()<Date.parse(week.close),"Unmatched or late share observation");
  for (const {parent,symbol} of LISTED_SUBSIDIARIES) {
    const row=file.rows.find(r=>r.parent===parent);
    assert(row && row.symbol===symbol && row.asOf<=day,symbol+" invalid share observation");
  }
  return file;
}

export function priorShares(stake:Stake,saved:ListedMinority) {
  const amount={asOf:saved.sharesAsOf,count:saved.shares};
  if (saved.sharesPublished) return {...amount,published:saved.sharesPublished};
  if (saved.sharesObservedBy && saved.sharesObservationRun)
    return {...amount,observedBy:saved.sharesObservedBy,observationRun:saved.sharesObservationRun};
  // The original December 8 snapshot predates the dated evidence fields.
  const pinned=basis.find(b=>b.parent===stake.parent)?.shares;
  assert(saved.priceDate==="2026-12-08" && pinned && pinned.count===amount.count && pinned.asOf===amount.asOf,
    stake.symbol+" missing prior share dates");
  return pinned;
}

export function reconcileShares(stake:Stake,prior:ReturnType<typeof priorShares>,latest:Amount,file?:Capture) {
  const {symbol,parent}=stake;
  const row=file?.rows.find(r=>r.parent===parent);
  if (file) {
    assert(row && row.symbol===symbol,symbol+" missing Thursday share observation");
    if (latest.asOf!==row.asOf || latest.count!==row.count)
      throw new SharesUnproven(symbol+" share series changed after capture "+file.runId+" at "+file.observedBy+
        " ("+row.asOf+" "+row.count+" vs "+latest.asOf+" "+latest.count+"). Require matching pre-close evidence.",
      latest.asOf===prior.asOf && latest.count===prior.count ? {asOf:row.asOf,count:row.count} : latest);
  }
  if (latest.asOf===prior.asOf && latest.count===prior.count) return prior;
  if (!file || latest.asOf<=prior.asOf) throw new SharesUnproven(symbol+" share count needs dated evidence",latest);
  return {...latest,observedBy:file.observedBy,observationRun:file.runId};
}
export async function liveMinorities(session:string,previous:string):Promise<MinorityEvidence> {
  requirePublicMarketFeed("Yahoo Finance");
  const observations:MinorityEvidence["observations"]=[],fx:MinorityEvidence["fx"]=[];
  const saved=validateMinorities(LISTED_MINORITIES,previous);
  const {SHARE_RUN_ID,RUNNER_TEMP}=process.env;
  const file=SHARE_RUN_ID ? verifyCapture(JSON.parse(readFileSync(join(RUNNER_TEMP!,"shares.json"),"utf8")),session,SHARE_RUN_ID) : undefined;
  const errors:unknown[]=[];
  // One request at a time. Each failure is kept so the run reports all of them.
  const attempt=async(read:()=>Promise<void>)=>{ try { await read(); } catch(error) { errors.push(error); } };
  for(const stake of LISTED_SUBSIDIARIES) await attempt(async()=>{
    const {symbol,parent,currency}=stake;
    const {price,priceDate}=observation(await query("v8/finance/chart/"+symbol+"?range=3mo&interval=1d&events=splits"),symbol,currency,session,previous);
    const prior=priorShares(stake,saved.parents[parent]);
    let shares=prior, sharesHeld:Amount|undefined;
    try { shares=reconcileShares(stake,prior,await fetchShares(symbol,session,prior),file); }
    catch(error) {
      // One subsidiary's count: keep the last evidenced one, flagged, until a capture proves the new one.
      if(!(error instanceof SharesUnproven)) throw error;
      sharesHeld=error.seen;
      console.warn("Kept "+symbol+"'s "+prior.asOf+" share count.",error.message);
    }
    observations.push({parent,symbol,currency,price,priceDate,shares:[shares],...(sharesHeld ? {sharesHeld} : {}),
      ownership:REVIEWED_OWNERSHIP[parent],actionsReviewedThrough:session});
  });
  for(const pair of ["HKDUSD=X","AUDUSD=X"] as const) await attempt(async()=>{
    const raw=await query("v8/finance/chart/"+encodeURIComponent(pair)+"?range=5d&interval=5m");
    const {price,at}=observation(raw,pair,"FX",session,previous);
    fx.push({pair,date:session,close:price,published:new Date(at).toISOString()});
  });
  failTogether(errors);
  return {schema:1,provider:"Yahoo Finance",retrieved:new Date().toISOString(),observations,fx};
}
