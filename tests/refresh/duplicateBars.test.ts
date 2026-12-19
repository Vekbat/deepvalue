import { expect, it } from "vitest";
import { observation } from "../../scripts/refresh/liveInputs";

const session="2026-12-18", previous="2026-12-11";

// Trimmed from the public Yahoo chart for REA.AX (range=10d, interval=1d) read on 2026-12-20. The 2026-12-18
// session appears twice: the daily bar at 10:00 AEDT and the live quote at 16:10:08 AEDT (meta.regularMarketTime),
// with identical OHLC, volume and adjusted close. This failed the scheduled refresh runs 50454242902 and 50523329118.
function reaChart() {
  const bars=[
    [1797375600,157.9199981689453,159.99000549316406,157,159.3699951171875,129403],
    [1797462000,160,160,157.25,158.27999877929688,163907],
    [1797548400,160,161.06500244140625,158.5,159.88999938964844,246571],
    [1797570608,160,161.06500244140625,158.5,159.88999938964844,246571],
  ];
  return {chart:{error:null,result:[{
    meta:{symbol:"REA.AX",currency:"AUD",exchangeTimezoneName:"Australia/Sydney",dataGranularity:"1d",regularMarketTime:1797570608},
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
const read=(raw:Chart)=>observation(raw,"REA.AX","AUD",session,previous);

it("takes the regular-session close when Yahoo repeats the session's bar with the same close",()=>{
  const merged=read(last(reaChart()));
  expect(merged).toEqual({price:159.88999938964844,at:1797548400*1000,priceDate:session,closure:null});
  // The repeated live bar changes nothing: price, priceDate and the bar time match the merged feed.
  expect(read(reaChart())).toEqual(merged);
});

it("still rejects a session whose repeated bars disagree on the close, or that has no close",()=>{
  for(const close of [159.89,159.88,158.27999877929688]) {
    const raw=reaChart();
    raw.chart.result[0].indicators.quote[0].close[3]=close;
    expect(()=>read(raw)).toThrow("REA.AX missing or ambiguous close");
  }
  const three=reaChart(), r=three.chart.result[0], q=r.indicators.quote[0];
  r.timestamp.push(1797570608+60);
  for(const [values,value] of [[q.open,160],[q.high,161.1],[q.low,158.5],[q.close,159.9],[q.volume,246600],[r.indicators.adjclose[0].adjclose,159.9]] as const)
    values.push(value);
  expect(()=>read(three)).toThrow("REA.AX missing or ambiguous close");
  expect(()=>read(last(last(reaChart())))).toThrow("REA.AX missing or ambiguous close");
  // A blank live bar is skipped, as before.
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
  Object.assign(split.chart.result[0],{events:{splits:{s:{date:1797570608}}}});
  expect(()=>read(split)).toThrow("REA.AX split requires reconciliation");
});
