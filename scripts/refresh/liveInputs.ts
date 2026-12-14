import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { target, closeInstant } from "../../src/data/reference/exchangeCalendar";
import { parseConstituents } from "../universe/members";
import type { Manifest } from "../universe/manifest";
import { priorListings, reconcileMembership } from "./filings";
import { LISTED_SUBSIDIARIES, REVIEWED_OWNERSHIP, type MinorityEvidence } from "./minorities";
import { requirePublicMarketFeed } from "./marketData";
import { bounded, Transient } from "./sources";
import baseline from "./issuer-baseline.json";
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
  const {active}=reconcileMembership(session,priorListings(prior),rows,baseline,[]);
  const members=structuredClone(prior);
  members.asOf=session;
  members.description="Members of the S&P 500 index as listed on "+session;
  members.source="Wikipedia, List of S&P 500 companies (constituents table, revision "+rev.revid+"), checked against the SEC ticker list";
  for (const e of members.entries) {
    const row=rows.find(r=>r.ticker===e.ticker);
    assert(row && e.cik===row.cik && e.gicsSector===row.gicsSector && e.group===row.gicsSubIndustry &&
      e.addedToIndex===row.addedToIndex,e.ticker+" listing or classification changed");
    Object.assign(e,{securityIds:Object.fromEntries(active.filter(a=>a.cik===e.cik).map(a=>[a.ticker,a.security]))});
  }
  return members;
}

const chart=z.object({chart:z.object({error:z.null(),result:z.array(z.object({
  meta:z.object({symbol:z.string(),exchangeTimezoneName:z.string(),currency:z.string(),dataGranularity:z.string()}),
  events:z.object({splits:z.record(z.string(),z.object({date:z.int()})).optional()}).optional(),
  timestamp:z.array(z.int().positive()), indicators:z.object({quote:z.array(z.object({close:z.array(z.number().positive().nullable())})).length(1)})
})).length(1)})});
const zones={USD:"America/New_York",AUD:"Australia/Sydney",HKD:"Asia/Hong_Kong",FX:"Europe/London"};
export function observation(raw:unknown,symbol:string,currency:keyof typeof zones,session:string,previous:string) {
  const {meta,timestamp,indicators,events}=chart.parse(raw).chart.result[0];
  const fx=currency==="FX", timeZone=zones[currency];
  assert(meta.symbol===symbol&&meta.currency===(fx?"USD":currency)&&meta.exchangeTimezoneName===timeZone&&
    meta.dataGranularity===(fx?"5m":"1d"),symbol+" metadata");
  const day=(seconds:number)=>new Date(seconds*1000).toLocaleDateString("en-CA",{timeZone});
  assert(!Object.values(events?.splits??{}).some(s=>day(s.date)>previous),symbol+" split requires reconciliation");
  const prices=indicators.quote[0].close;
  assert(prices.length===timestamp.length && timestamp.every((t,i)=>i===0||t>timestamp[i-1]),symbol+" unordered data");
  const candidates=timestamp.flatMap((t,i)=>{
    const price=prices[i];
    if(!price||day(t)!==session) return [];
    const at=(t+(fx?300:0))*1000;
    if(fx && new Date(at).toLocaleTimeString("en-GB",{timeZone:zones.USD})>"18:00:00")return [];
    return [{price,at}];
  });
  const row=candidates.at(-1);
  assert(row && (fx ? row.at>=Date.parse(closeInstant(session)) : candidates.length===1),symbol+" missing or ambiguous close");
  return row;
}

const count=z.object({asOfDate:z.iso.date(),reportedValue:z.object({raw:z.int().positive()})});
const shareSeries=z.object({timeseries:z.object({error:z.null(),result:z.array(z.object({
  meta:z.object({symbol:z.array(z.string())}),quarterlyOrdinarySharesNumber:z.array(count.nullable()).optional(),
  annualOrdinarySharesNumber:z.array(count.nullable()).optional()
}))})});
export async function liveMinorities(session:string,previous:string):Promise<MinorityEvidence> {
  requirePublicMarketFeed("Yahoo Finance");
  const observations:MinorityEvidence["observations"]=[],fx:MinorityEvidence["fx"]=[];
  const end=Math.floor(Date.now()/1000);
  const query=async(path:string)=>{
    await wait(400);
    return request("https://query1.finance.yahoo.com/"+path);
  };
  for(const {symbol,parent,currency} of LISTED_SUBSIDIARIES) {
    const {price}=observation(await query("v8/finance/chart/"+symbol+"?range=3mo&interval=1d&events=splits"),symbol,currency,session,previous);
    const body=await query("ws/fundamentals-timeseries/v1/finance/timeseries/"+symbol+
      "?type=quarterlyOrdinarySharesNumber,annualOrdinarySharesNumber&period1="+(end-3*365*86400)+"&period2="+end);
    const counts=shareSeries.parse(body).timeseries.result.flatMap(r=>{
      assert.deepEqual(r.meta.symbol,[symbol]);
      return [...r.annualOrdinarySharesNumber??[],...r.quarterlyOrdinarySharesNumber??[]];
    }).filter(r=>r!==null).filter(r=>r.asOfDate<=session).sort((a,b)=>b.asOfDate.localeCompare(a.asOfDate));
    const shares=basis.find(b=>b.parent===parent)!.shares;
    assert(counts.length && counts[0].asOfDate===shares.asOf &&
      counts.filter(r=>r.asOfDate===shares.asOf).every(r=>r.reportedValue.raw===shares.count),symbol+" share count needs dated evidence");
    observations.push({parent,symbol,currency,price,priceDate:session,shares:[shares],ownership:REVIEWED_OWNERSHIP[parent],actionsReviewedThrough:session});
  }
  for(const pair of ["HKDUSD=X","AUDUSD=X"] as const) {
    const raw=await query("v8/finance/chart/"+encodeURIComponent(pair)+"?range=5d&interval=5m");
    const {price,at}=observation(raw,pair,"FX",session,previous);
    fx.push({pair,date:session,close:price,published:new Date(at).toISOString()});
  }
  return {schema:1,provider:"Yahoo Finance",retrieved:new Date().toISOString(),observations,fx};
}
