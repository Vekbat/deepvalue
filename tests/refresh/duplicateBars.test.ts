import { expect, it } from "vitest";
import { observation } from "../../scripts/refresh/liveInputs";

const session="2026-12-18", previous="2026-12-11";

// Trimmed from the public Yahoo chart for REA.AX (interval=1d; range=10d and range=3mo alike) read at about 21:00 UTC
// on 2026-12-19. The 2026-12-18 session appears twice: the daily bar at 10:00 AEDT and the closing print at 16:10:08
// AEDT, which is meta.regularMarketTime, with identical OHLC, volume and adjusted close equal to
// meta.regularMarketPrice 159.89 at single precision. This failed the scheduled refresh runs 50454242902 and 50523329118.
const live=1797570608;
function reaChart() {
  const bars=[
    [1797375600,157.9199981689453,159.99000549316406,157,159.3699951171875,129403],
    [1797462000,160,160,157.25,158.27999877929688,163907],
    [1797548400,160,161.06500244140625,158.5,159.88999938964844,246571],
    [live,160,161.06500244140625,158.5,159.88999938964844,246571],
  ];
  return {chart:{error:null,result:[{
    meta:{symbol:"REA.AX",currency:"AUD",exchangeTimezoneName:"Australia/Sydney",dataGranularity:"1d",
      regularMarketTime:live as unknown,regularMarketPrice:159.89 as unknown},
    timestamp:bars.map(b=>b[0]),
    indicators:{quote:[{open:bars.map(b=>b[1]),high:bars.map(b=>b[2]),low:bars.map(b=>b[3]),close:bars.map(b=>b[4]) as (number|null)[],volume:bars.map(b=>b[5])}],
      adjclose:[{adjclose:bars.map(b=>b[4])}]},
  }]}};
}
type Chart=ReturnType<typeof reaChart>;
const last=(raw:Chart)=>{
  const r=raw.chart.result[0], q=r.indicators.quote[0];
  for(const values of [r.timestamp,q.open,q.high,q.low,q.close,q.volume,r.indicators.adjclose[0].adjclose]) values.pop();
  return raw;
};
// Restamp the repeat and set both 2026-12-18 closes, leaving the metadata as Yahoo sent it unless changed.
function repeat(stamp:number,close:number,meta:Partial<Chart["chart"]["result"][0]["meta"]>={}) {
  const raw=reaChart(), r=raw.chart.result[0];
  r.timestamp[3]=stamp;
  r.indicators.quote[0].close[2]=r.indicators.quote[0].close[3]=close;
  Object.assign(r.meta,meta);
  return raw;
}
const read=(raw:Chart)=>observation(raw,"REA.AX","AUD",session,previous);
const ambiguous="REA.AX missing or ambiguous close";

it("takes the regular-session close when Yahoo repeats the session's settled closing print",()=>{
  const merged=read(last(reaChart()));
  expect(merged).toEqual({price:159.88999938964844,at:1797548400*1000,priceDate:session,closure:null});
  // The repeated closing print changes nothing: price, priceDate and the bar time match the merged feed.
  expect(read(reaChart())).toEqual(merged);
});

it("rejects an identical repeat that is not the settled close the metadata reports",()=>{
  const early=live-7200; // 14:10:08 AEDT, before continuous trading ends
  // Review repro: a partial repeat at 159.00 two hours before the close while the metadata says 159.89.
  expect(()=>read(repeat(early,159))).toThrow(ambiguous);
  // The settled time alone, or the quoted price alone, is not enough.
  expect(()=>read(repeat(live,159))).toThrow(ambiguous);
  expect(()=>read(repeat(early,159.88999938964844,{regularMarketTime:early}))).toThrow(ambiguous);
  expect(()=>read(repeat(early,159,{regularMarketTime:early,regularMarketPrice:159}))).toThrow(ambiguous);
  // Metadata that is missing, malformed, for another print or another day.
  for(const meta of [{regularMarketPrice:undefined},{regularMarketTime:undefined},{regularMarketPrice:"159.89"},
    {regularMarketTime:live+1},{regularMarketTime:live+86400},{regularMarketPrice:159.9}])
    expect(()=>read(repeat(live,159.88999938964844,meta))).toThrow(ambiguous);
  // Malformed metadata never affects a single bar.
  expect(read(last(repeat(live,159.88999938964844,{regularMarketPrice:"159.89",regularMarketTime:null})))).toEqual(read(last(reaChart())));
});

it("still rejects repeated bars that disagree on the close, a second repeat, a blank repeat and a missing close",()=>{
  for(const close of [159.89,159.88,158.27999877929688]) {
    const raw=reaChart();
    raw.chart.result[0].indicators.quote[0].close[3]=close;
    expect(()=>read(raw)).toThrow(ambiguous);
  }
  const append=(raw:Chart,close:number|null)=>{
    const r=raw.chart.result[0], q=r.indicators.quote[0];
    r.timestamp.push(live+60);
    for(const values of [q.open,q.high,q.low,q.volume,r.indicators.adjclose[0].adjclose]) values.push(values.at(-1)!);
    q.close.push(close);
    return raw;
  };
  expect(()=>read(append(reaChart(),159.9))).toThrow(ambiguous);
  expect(()=>read(append(reaChart(),159.88999938964844))).toThrow(ambiguous);
  // Review nit: a blank row beside a repeated close fails.
  expect(()=>read(append(reaChart(),null))).toThrow(ambiguous);
  expect(()=>read(last(last(reaChart())))).toThrow(ambiguous);
  // One close beside a blank row was accepted before this change and still is.
  const blank=reaChart();
  blank.chart.result[0].indicators.quote[0].close[3]=null;
  expect(read(blank)).toEqual(read(last(reaChart())));
});

it("keeps the ordering, metadata and split checks for a repeated bar",()=>{
  const reordered=reaChart();
  reordered.chart.result[0].timestamp[3]=1797548400;
  expect(()=>read(reordered)).toThrow("REA.AX unordered data");
  const currency=reaChart();
  currency.chart.result[0].meta.currency="USD";
  expect(()=>read(currency)).toThrow("REA.AX metadata");
  const split=reaChart();
  Object.assign(split.chart.result[0],{events:{splits:{s:{date:live}}}});
  expect(()=>read(split)).toThrow("REA.AX split requires reconciliation");
});

// MPLX failed run 50428436649 the same way. Its feed has since merged to one 09:30 bar; the repeat here is rebuilt
// from that bar and its metadata (regularMarketTime 16:00:03 ET, regularMarketPrice 56.78).
function mplx(day:string,print:string,close:number,quote=56.78) {
  const stamps=[Date.parse("2026-11-20T14:30:00Z"),Date.parse(day+"T14:30:00Z"),Date.parse(print)].map(t=>t/1000);
  return {chart:{error:null,result:[{
    meta:{symbol:"MPLX",currency:"USD",exchangeTimezoneName:"America/New_York",dataGranularity:"1d",regularMarketTime:stamps[2],regularMarketPrice:quote},
    timestamp:stamps,indicators:{quote:[{close:[56.529998779296875,close,close]}]},
  }]}};
}
it("applies the XNYS close, including early closes, to a repeated US print",()=>{
  const read=(raw:unknown,day=session)=>observation(raw,"MPLX","USD",day,"2026-11-20");
  const close=56.779998779296875;
  expect(read(mplx(session,"2026-12-18T21:00:03Z",close))).toEqual({price:close,at:Date.parse("2026-12-18T14:30:00Z"),priceDate:session,closure:null});
  // Review repro: a 56.60 repeat two hours before the close while the metadata says 56.78.
  expect(()=>read(mplx(session,"2026-12-18T19:00:03Z",56.599998474121094))).toThrow("MPLX missing or ambiguous close");
  expect(()=>read(mplx(session,"2026-12-18T19:00:03Z",close))).toThrow("MPLX missing or ambiguous close");
  // The day after Thanksgiving closes at 13:00 ET.
  expect(read(mplx("2026-11-27","2026-11-27T18:00:02Z",close),"2026-11-27").price).toBe(close);
  expect(()=>read(mplx("2026-11-27","2026-11-27T17:59:58Z",close),"2026-11-27")).toThrow("MPLX missing or ambiguous close");
});
