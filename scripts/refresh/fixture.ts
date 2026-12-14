import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import type { CompanyFinancials } from "../../src/data/model";
import { type CompanySnapshot, type SavedPeers } from "../../src/data/providers/demo";
import type { RegressionBeta } from "../../src/data/reference/betas";
import { sessions, target } from "../../src/data/reference/exchangeCalendar";
import { betaHistoryRequest } from "../universe/betas";
import type { Manifest } from "../universe/manifest";
import identities from "./issuer-baseline.json";
import { factsAtClose, filingsAtClose } from "./filings";
import { minorityFixture } from "./minoritiesFixture";
import { MARKET_ADJUSTMENT, usMarketSecurity } from "./marketData";
import { SERIES } from "./sources";
import { rateCalendarFixture, rateDue } from "./rateCalendar";
import { vintageFixture } from "./vintages";
import { digest } from "./manifest";
import { read, type Frozen } from "./construct";

// This module has no live mode. The synthetic observations exercise data flow
// and cutoff handling, never purport to predict a later market price.
export function fixture():Frozen {
  const friday = "2026-12-18";
  const week = target(friday);
  const prior = read<Manifest>("universe/manifest"), members=structuredClone(prior);
  const peers = read<SavedPeers>("demo/peers").peers;
  const all = Object.fromEntries(prior.entries.map(({ticker})=>[ticker,read<CompanySnapshot>("demo/"+ticker)]));
  assert.equal(all.APD.quote?.asOf,"2026-12-11","Fixture requires the saved December baseline");
  const snapshots = Object.fromEntries(Object.entries(all).map(([t,x])=>[t,x.financials]));
  const filing = filingsAtClose({filings:{recent:{
    accessionNumber:["0001524472-26-999998","0001524472-26-999999"],form:["10-Q/A","10-Q/A"],
    filingDate:[friday,friday],reportDate:["2026-09-30","2026-09-30"],
    acceptanceDateTime:[friday+"T20:59:00Z",friday+"T21:01:00Z"],
  }}},{session:friday,previousSession:"2026-12-11"});
  assert.equal(filing.changes.length,1);
  assert.equal(filing.deferred.length,1);
  // The test amendment restates only the October 23 cover shares. The later
  // version has a deliberately different count and must not reach the model.
  const xyl=snapshots.XYL;
  const sheet=xyl.ltm.balanceSheet!;
  const original=sheet.sharesOutstanding;
  assert(original?.source.kind==="reported"&&original.source.end==="2026-10-23"&&original.value===229334592);
  const filings=[filing.changes[0],filing.deferred[0]];
  const facts=(end:string,values:number[])=>filings.map((f,i)=>({end,val:values[i],accn:f.accession,form:f.form,filed:f.filed}));
  const eligible=factsAtClose({facts:{
    "us-gaap":{Assets:{units:{USD:facts(sheet.date,[17326000000,17326000000])}}},
    dei:{EntityCommonStockSharesOutstanding:{units:{shares:facts(original.source.end,[229344592,230344592])}}},
  }},filing);
  const [amendment]=eligible.facts.dei.EntityCommonStockSharesOutstanding.units!.shares;
  assert(amendment.accn===filing.changes[0].accession && amendment.val===229344592);
  const index=xyl.filings.push(filing.changes[0])-1;
  sheet.sharesOutstanding={value:amendment.val,source:{...original.source,filing:index}};
  assert(!xyl.filings.some(f=>f.accession===filing.deferred[0].accession));
  const old = read<{betas:Record<string,RegressionBeta>}>("reference/betas").betas;
  const series = read<Record<string,{value:number}>>("reference/yields");
  const ccy = Object.keys(SERIES) as (keyof typeof SERIES)[];
  const dates = sessions(betaHistoryRequest(usMarketSecurity("A"),friday).from,friday);
  const history:Frozen["history"] = t => {
    const security = usMarketSecurity(t);
    const quote = (all[t]??peers[t])?.quote;
    const change = t==="AAL"?0.5:1;
    const close = t==="^GSPC"?5000:(quote!.price + (t==="ACHC"?0.1:0))*change;
    const beta = t==="^GSPC"?1:old[t]?.raw??1;
    const days = t==="^GSPC" || old[t]?.monthly ? dates : dates.slice(old[t]?-550:-100);
    const bars = days.map((date,i) => {
      const price = close * (1+beta*0.008*Math.sin((days.length-1-i)*0.656));
      return { date,open:price,low:Math.min(price,(quote?.yearLow??price)*change),
        high:Math.max(price,(quote?.yearHigh??price)*change),close:price,adjustedClose:price };
    });
    return {...security,provider:"fixture",adjustment:MARKET_ADJUSTMENT,firstSession:days===dates?"2019-01-02":days[0],bars,
      splits:t==="AAL"?[{date:friday,numerator:2,denominator:1}]:[]};
  };
  const collected = friday+"T23:45:00Z";
  const outside=JSON.parse(readFileSync("tests/fixtures/refresh/outside-filings.json","utf8")) as Record<string,CompanyFinancials>;
  const calendar=rateCalendarFixture(), due=rateDue(friday,calendar,"rehearsal");
  const vintages=vintageFixture(friday,collected,[...Object.values(snapshots),...Object.values(outside)]);
  vintages.previousSession="2026-12-11";
  return {origin:"fixture",previousSession:"2026-12-11",friday,prior,members,history,snapshots,collected,announcements:[],
    outside,calendar,vintages,
    sec:structuredClone(identities),
    yields:ccy.map(currency=>({currency,date:due[currency],series:SERIES[currency],unit:"decimal",
      value:currency==="USD"?0.0502:series[currency].value, published:null,retrieved:week.cutoff,digest:digest(["fixture",currency,friday])})),
    subsidiaries:minorityFixture(friday)};
}
