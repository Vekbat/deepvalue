import { describe, expect, it } from "vitest";
import { betaAtClose, blendedUnlevered } from "@/data/reference/betas";
import { sessions } from "@/data/reference/exchangeCalendar";
import { betaHistoryRequest, benchmarkHistoryRequest, measureBeta, onlyTickers, type BetaLeverage } from "../../scripts/universe/betas";
import { checkedJson } from "../../scripts/refresh/tree";
import { readFileSync } from "node:fs";
import { MARKET_ADJUSTMENT, marketQuote, usMarketSecurity, type MarketHistory, type MarketHistoryRequest } from "../../scripts/refresh/marketData";

/** Berkshire's reviewed peers; every one but SPGI already has a beta. */
const PEERS: Record<string, string[]> = { "BRK-B": ["HON", "MMM", "DD", "V", "BLK", "SPGI"], BX: ["KKR", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ"] };
const MEASURABLE = ["BX", "KKR", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ", "BRK-B", "HON", "MMM", "DD", "V", "SPGI", "AAPL"];
const HAS_BETA = new Set(["KKR", "APO", "BLK", "TROW", "BEN", "IVZ", "HON", "MMM", "DD", "V"]);
const peersOf = (ticker: string) => PEERS[ticker] ?? [];
const hasBeta = (ticker: string) => HAS_BETA.has(ticker);

describe("onlyTickers (betas.ts --only)", () => {
  it("measures the companies named and only those of their peers with no beta yet", () => {
    expect(onlyTickers(new Set(["BRK-B", "BX"]), MEASURABLE, peersOf, hasBeta)).toEqual(["BX", "ARES", "BRK-B", "SPGI"]);
  });

  it("measures a company named even when it already has a beta, and every peer with --refresh-peers", () => {
    expect(onlyTickers(new Set(["KKR"]), MEASURABLE, peersOf, hasBeta)).toEqual(["KKR"]);
    expect(onlyTickers(new Set(["BRK-B"]), MEASURABLE, peersOf, hasBeta, true)).toEqual(["BLK", "BRK-B", "HON", "MMM", "DD", "V", "SPGI"]);
  });

  it("leaves out a peer it cannot measure (no saved figures)", () => {
    expect(onlyTickers(new Set(["BX"]), ["BX", "KKR"], (t) => (t === "BX" ? ["KKR", "NOPE"] : []), () => false)).toEqual(["BX", "KKR"]);
  });
});

const leverage: BetaLeverage = { debtToEquity: 0.4, taxRate: 0.2, basis: "gross" };

function frozenHistory(request: MarketHistoryRequest, firstSession = "1980-12-12", benchmark = false): MarketHistory {
  const { from, through, security } = request;
  const full = sessions(from, through);
  const bars = full.flatMap((date, index) => {
    if (date < firstSession) return [];
    const market = 100 + index * 0.12 + 4 * Math.sin(index / 7);
    const adjustedClose = benchmark ? market : 100 * (market / 100) ** 1.75;
    // A different regular price series makes use of raw closes visibly change the result.
    const regular = 150 + index * 0.05 + 2 * Math.sin(index / 5);
    return [{ date, open: regular, close: regular, high: regular + 1, low: regular - 1, adjustedClose }];
  });
  return {
    provider: "Frozen", symbol: security.symbol, exchangeTimezone: security.exchangeTimezone, currency: security.currency,
    adjustment: MARKET_ADJUSTMENT, firstSession, bars, splits: [],
  };
}

function pairThrough(date: string, firstSession?: string) {
  const request = betaHistoryRequest(usMarketSecurity("AAPL"), date);
  return { request, stock: frozenHistory(request, firstSession), benchmark: frozenHistory(benchmarkHistoryRequest(request), undefined, true) };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function independentSlope(stock: MarketHistory, benchmark: MarketHistory, endDates: string[]) {
  const security = new Map(stock.bars.map((bar) => [bar.date, bar.adjustedClose]));
  const index = new Map(benchmark.bars.map((bar) => [bar.date, bar.adjustedClose]));
  const values = endDates.slice(1).map((date, i) => {
    const previous = endDates[i]!;
    return [index.get(date)! / index.get(previous)! - 1, security.get(date)! / security.get(previous)! - 1] as const;
  });
  const n = values.length;
  const sx = values.reduce((sum, [x]) => sum + x, 0);
  const sy = values.reduce((sum, [, y]) => sum + y, 0);
  const sxx = values.reduce((sum, [x]) => sum + x * x, 0);
  const sxy = values.reduce((sum, [x, y]) => sum + x * y, 0);
  return (n * sxy - sx * sy) / (n * sxx - sx * sx);
}

describe("frozen adjusted daily beta coverage", () => {
  it("uses the last Thursday session on Good Friday week and corroborates slope and Hamada arithmetic", () => {
    const { request, stock, benchmark } = pairThrough("2026-04-02");
    const result = measureBeta(request, stock, benchmark, leverage);
    expect(result.status).toBe("measured");
    if (result.status !== "measured") throw new Error("Expected measured beta.");
    const { beta } = result;
    expect(beta).toMatchObject({ end: "2026-03-30", sessionEnd: "2026-04-02", monthly: { end: "2026-03", sessionEnd: "2026-03-31" } });
    const scheduled = sessions("2024-04-02", "2026-04-06");
    const weekly = scheduled.filter((day, i) => {
      const next = scheduled[i + 1];
      return next && day <= request.through && new Date(next).getUTCDay() <= new Date(day).getUTCDay();
    });
    const days = sessions(request.from, "2026-04-03");
    const monthly = days.filter((day, i) => days[i + 1] && day.slice(0, 7) !== days[i + 1]!.slice(0, 7));
    const slope = independentSlope(stock, benchmark, weekly);
    const monthlySlope = independentSlope(stock, benchmark, monthly);
    const factor = 1 + 0.8 * 0.4;
    expect(beta.observations).toBe(weekly.length - 1);
    expect(beta.monthly?.observations).toBe(monthly.length - 1);
    expect(beta.raw).toBe(round(slope));
    expect(beta.unlevered).toBe(round(slope / factor));
    expect(beta.monthly?.raw).toBe(round(monthlySlope));
    expect(beta.monthly?.unlevered).toBe(round(monthlySlope / factor));
    expect(blendedUnlevered(beta)).toBe((round(slope / factor) + round(monthlySlope / factor)) * 0.5);
    expect(blendedUnlevered(beta) * factor).toBeCloseTo((slope + monthlySlope) * 0.5, 3);
    expect(betaAtClose(beta, "2026-04-02")).toBe(beta);
    expect(betaAtClose(beta, "2026-04-01")).toBeNull();
  });

  it("includes a month that ended Friday before a weekend month boundary and excludes the current partial week", () => {
    const { request, stock, benchmark } = pairThrough("2026-06-02");
    expect(measureBeta(request, stock, benchmark, leverage)).toMatchObject({
      status: "measured",
      beta: { end: "2026-05-25", sessionEnd: "2026-05-29", monthly: { end: "2026-05", sessionEnd: "2026-05-29" } },
    });
  });

  it("rejects a missing benchmark close, even if the regression still has enough observations", () => {
    const { request, stock, benchmark } = pairThrough("2026-04-02");
    const missing = "2025-01-31";
    expect(() => measureBeta(request, stock, { ...benchmark, bars: benchmark.bars.filter((bar) => bar.date !== missing) }, leverage))
      .toThrow(/\^GSPC: incomplete daily coverage; missing expected close 2025-01-31/);
  });

  it("fails future and missing daily observations before treating a new listing as eligible for the short-history fallback", () => {
    const { request, stock, benchmark } = pairThrough("2026-04-02", "2026-03-30");
    expect(measureBeta(request, stock, benchmark, leverage)).toEqual({ status: "short-weekly-history", observations: 0, firstSession: "2026-03-30" });
    expect(() => measureBeta(request, { ...stock, bars: [] }, benchmark, leverage)).toThrow(/incomplete daily coverage/);
    expect(() => measureBeta(request, { ...stock, bars: [...stock.bars, { ...stock.bars[0]!, date: "2026-04-06" }] }, benchmark, leverage)).toThrow(/future market observation/);
  });

  it("preserves a weekly beta for a proven listing too young for 36 paired monthly returns", () => {
    const { request, stock, benchmark } = pairThrough("2026-06-02", "2024-11-01");
    const result = measureBeta(request, stock, benchmark, { ...leverage, basis: "net" });
    expect(result).toMatchObject({ status: "measured", monthlyFallback: "short-monthly-history", beta: { debtBasis: "net" } });
    if (result.status === "measured") expect(result.beta.monthly).toBeUndefined();
  });
});

it("carries pre-calendar listings and holiday Monday labels through the actual trusted JSON gate",()=>{
  const {request,stock,benchmark}=pairThrough("2026-05-29");
  const result=measureBeta(request,stock,benchmark,leverage);
  if(result.status!=="measured") throw Error("Expected a measured beta");
  const {beta}=result;
  const data={source:stock.provider,url:"https://example.invalid/history",method:"Paired fixture",
    windowEnd:beta.end,windowSessionEnd:beta.sessionEnd,retrieved:"2026-05-30",betas:{AAPL:beta}};
  const validate=(name:string,value:unknown)=>checkedJson("src/data/"+name+".json",Buffer.from(JSON.stringify(value)),new Set(["AAPL"]));
  const company=JSON.parse(readFileSync("src/data/demo/AAPL.json","utf8"));
  const quote=marketQuote(request,stock);
  expect(quote.marketEvidence.firstSession).toBe("1980-12-12");
  expect(beta.end).toBe("2026-05-25");
  expect(()=>validate("demo/AAPL",{...company,quote})).not.toThrow();
  expect(()=>validate("reference/betas",data)).not.toThrow();
  for(const [end,sessionEnd] of [["2026-05-26","2026-05-29"],["2026-05-25","2026-05-28"],["2026-05-25","2026-05-30"]]){
    expect(()=>validate("reference/betas",{...data,windowEnd:end,windowSessionEnd:sessionEnd,betas:{AAPL:{...beta,end,sessionEnd}}})).toThrow();
  }
  expect(()=>validate("reference/betas",{...data,betas:{AAPL:{...beta,monthly:{...beta.monthly,sessionEnd:"2026-05-28"}}}})).toThrow();
  expect(()=>validate("demo/AAPL",{...company,quote:{...quote,marketEvidence:{...quote.marketEvidence,firstSession:"2026-05-25"}}})).toThrow();
});
