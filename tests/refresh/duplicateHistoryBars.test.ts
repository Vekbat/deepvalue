import { expect, it } from "vitest";
import { sessions } from "@/data/reference/exchangeCalendar";
import { decodeYahooHistory, marketQuote, quoteHistoryRequest, usMarketSecurity } from "../../scripts/refresh/marketData";

const session="2026-12-18";

// Yahoo's period query, used for member, outside-peer, beta and index histories, repeats a session the same way:
// REA.AX read on 2026-12-20 with period1/period2 still has identical bars at 10:00 and 16:10:08 AEDT on 2026-12-18.
// MPLX failed run 50428436649 the same way. Its feed has since merged to one 09:30 bar; the repeat here is
// rebuilt from that bar and meta.regularMarketTime (16:00:03 ET).
const mplx=quoteHistoryRequest(usMarketSecurity("MPLX"),session);
function mplxChart(extra:{timestamp:number; close?:number; high?:number}[]) {
  const days=sessions(mplx.from,session);
  const bars=days.map((day,i)=>{
    const close=i===days.length-1 ? 56.779998779296875 : 50+(i%7)/4;
    return {timestamp:Date.parse(day+"T14:30:00Z")/1000,open:close,high:i===days.length-1 ? 57.279998779296875 : close+1,low:close-1,close};
  });
  const final=bars.at(-1)!;
  for(const e of extra) bars.push({...final,...e});
  return {chart:{error:null,result:[{
    meta:{symbol:"MPLX",exchangeTimezoneName:"America/New_York",currency:"USD",dataGranularity:"1d",firstTradeDate:Date.parse("2012-10-26T13:30:00Z")/1000},
    timestamp:bars.map(b=>b.timestamp),
    indicators:{quote:[{open:bars.map(b=>b.open),high:bars.map(b=>b.high),low:bars.map(b=>b.low),close:bars.map(b=>b.close)}],
      adjclose:[{adjclose:bars.map(b=>b.close)}]},
  }]}};
}
const history=(extra:Parameters<typeof mplxChart>[0])=>decodeYahooHistory(mplxChart(extra),mplx,session);
const live=Date.parse("2026-12-18T21:00:03Z")/1000;

it("collapses only an identical later repeat of a session in a member history",()=>{
  const merged=history([]);
  expect(marketQuote(mplx,merged)).toMatchObject({price:56.78,asOf:session});
  expect(history([{timestamp:live}])).toEqual(merged);
  // A different close or range on the repeated session, or a repeat at the same instant, still fails.
  for(const extra of [{timestamp:live,close:56.8},{timestamp:live,high:57.3},{timestamp:Date.parse("2026-12-18T14:30:00Z")/1000}])
    expect(()=>history([extra])).toThrow("duplicate or unordered market observation 2026-12-18");
  expect(()=>history([{timestamp:live},{timestamp:live+60,close:56.8}])).toThrow("duplicate or unordered market observation 2026-12-18");
});
