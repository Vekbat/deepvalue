import { expect, it } from "vitest";
import { sessions } from "@/data/reference/exchangeCalendar";
import { decodeYahooHistory, marketQuote, quoteHistoryRequest, usMarketSecurity } from "../../scripts/refresh/marketData";

// Yahoo's period query, used for member, outside-peer, beta and index histories, repeats a session the same way:
// REA.AX read with period1/period2 at about 21:00 UTC on 2026-12-19 still has identical bars at 10:00 and 16:10:08
// AEDT on 2026-12-18.
// MPLX failed run 50428436649 the same way. Its feed has since merged to one 09:30 bar; the repeat here is
// rebuilt from that bar and its metadata (regularMarketTime 16:00:03 ET, regularMarketPrice 56.78).
type Bar={timestamp:number; open:number; high:number; low:number; close:number};
function chart(through:string,extra:Partial<Bar>[],meta:Record<string,unknown>,final:Partial<Bar>={}) {
  const days=sessions(quoteHistoryRequest(usMarketSecurity("MPLX"),through).from,through);
  const bars:Bar[]=days.map((day,i)=>{
    const close=i===days.length-1 ? 56.779998779296875 : 50+(i%7)/4;
    return {timestamp:Date.parse(day+"T14:30:00Z")/1000,open:close,high:i===days.length-1 ? 57.279998779296875 : close+1,low:close-1,close};
  });
  Object.assign(bars.at(-1)!,final);
  for(const e of extra) bars.push({...bars.at(-1)!,...e});
  return {chart:{error:null,result:[{
    meta:{symbol:"MPLX",exchangeTimezoneName:"America/New_York",currency:"USD",dataGranularity:"1d",firstTradeDate:Date.parse("2012-10-26T13:30:00Z")/1000,...meta},
    timestamp:bars.map(b=>b.timestamp),
    indicators:{quote:[{open:bars.map(b=>b.open),high:bars.map(b=>b.high),low:bars.map(b=>b.low),close:bars.map(b=>b.close)}],
      adjclose:[{adjclose:bars.map(b=>b.close)}]},
  }]}};
}
const session="2026-12-18", live=Date.parse("2026-12-18T21:00:03Z")/1000;
const yahoo={regularMarketTime:live,regularMarketPrice:56.78};
const history=(extra:Partial<Bar>[],meta:Record<string,unknown>=yahoo,final:Partial<Bar>={},through=session)=>
  decodeYahooHistory(chart(through,extra,meta,final),quoteHistoryRequest(usMarketSecurity("MPLX"),through),through);
const duplicate="duplicate or unordered market observation ";

it("collapses only the settled closing print repeated after a session's bar",()=>{
  const merged=history([]);
  expect(marketQuote(quoteHistoryRequest(usMarketSecurity("MPLX"),session),merged)).toMatchObject({price:56.78,asOf:session});
  expect(history([{timestamp:live}])).toEqual(merged);
  // A different close or range on the repeated session, or a repeat at the same instant, still fails.
  for(const extra of [{timestamp:live,close:56.8},{timestamp:live,high:57.3},{timestamp:Date.parse("2026-12-18T14:30:00Z")/1000}])
    expect(()=>history([extra])).toThrow(duplicate+session);
  expect(()=>history([{timestamp:live},{timestamp:live+60,close:56.8}])).toThrow(duplicate+session);
});

it("rejects an identical repeat that is not the settled close the metadata reports",()=>{
  const early=live-7200, partial={close:56.599998474121094};
  // Review repro: both bars at 56.60, the repeat two hours before the close, while the metadata says 56.78.
  expect(()=>history([{timestamp:early}],yahoo,partial)).toThrow(duplicate+session);
  // The settled time alone, or the quoted price alone, is not enough.
  expect(()=>history([{timestamp:live}],yahoo,partial)).toThrow(duplicate+session);
  expect(()=>history([{timestamp:early}],{...yahoo,regularMarketTime:early})).toThrow(duplicate+session);
  expect(()=>history([{timestamp:early}],{regularMarketTime:early,regularMarketPrice:56.6},partial)).toThrow(duplicate+session);
  for(const meta of [{},{regularMarketTime:live},{regularMarketPrice:56.78},{...yahoo,regularMarketPrice:"56.78"},
    {...yahoo,regularMarketTime:live+1},{...yahoo,regularMarketTime:live+86400},{...yahoo,regularMarketPrice:56.79}])
    expect(()=>history([{timestamp:live}],meta)).toThrow(duplicate+session);
});

it("allows one repeat per session, strictly after the bar it repeats",()=>{
  // Review repros: a third identical bar at the same or an earlier instant than the repeat.
  expect(()=>history([{timestamp:live},{timestamp:live}])).toThrow(duplicate+session);
  expect(()=>history([{timestamp:live},{timestamp:live-60}])).toThrow(duplicate+session);
  expect(()=>history([{timestamp:live-60},{timestamp:live}])).toThrow(duplicate+session);
});

it("applies the XNYS early close",()=>{
  const day="2026-11-27", print=Date.parse("2026-11-27T18:00:02Z")/1000, meta={regularMarketTime:print,regularMarketPrice:56.78};
  expect(history([{timestamp:print}],meta,{},day)).toEqual(history([],meta,{},day));
  const before=print-4;
  expect(()=>history([{timestamp:before}],{...meta,regularMarketTime:before},{},day)).toThrow(duplicate+day);
});
