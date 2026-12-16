import { EQUITY_RISK_PREMIUM, RISK_FREE_RATE_SNAPSHOT } from "@/data/reference";
import observations from "@/data/reference/betas.json";
import disney from "@/data/demo/DIS.json";

// Historical date-only controls, from 2230f1852b6036d540b102beb481a23ec5463733.
// USD millions / millions of shares. LTM periods, sales and closes: src/data/demo/{ticker}.json.
// Forecast inputs: December 8 workspace starting assumptions, before discounting. The
// NEM alternative moves oneOffMarginGap to 0.9x. AXON sets the extra equity spread to zero.
// These are fixed test inputs, never a replacement feed or a capture of model outputs.
export const dec8 = "2026-12-08";

export function stubAt(periodEnd: string, close: string) {
  // ACT/365, to the nearest thousandth. A valuation over a year late still has 1% left.
  const elapsed = (Date.parse(close) - Date.parse(periodEnd)) / 86_400_000;
  return Math.min(990, Math.max(0, Math.round((elapsed * 1000) / 365))) / 1000;
}

const path = (first: number, last = first) =>
  [0, 1, 2, 3, 4].map((i) => first + (i / 4) * (last - first));

const newmont = {
  period: "2026-09-30", price: 111.36, sales: 26606, tax: 0.35,
  wc: -0.008838654980736984, fixed: 1.273, amortization: 0,
  beta: 1.3000938278595697, debtRate: 0.0541, debtWeight: 0.117,
  claims: -7806 + 525 + 33, shares: 1039.193185,
};

const assumptions = {
  // AAPL FY 2026 10-K and Dec 8 base case. EBITDA after stock compensation,
  // long-term investments netted against debt, exit multiple of 16.95x.
  AAPL: {
    period: "2026-09-26", price: 354.05, sales: 478834, tax: 0.1889866047443294,
    growth: path(0.04974022934310507, 0.03), margin: path(0.35010682767851226),
    da: 0.028470157550028703, capex: path(0.024531108139415735),
    wc: -0.12784765451805313, fixed: 0.109, amortization: 0.365,
    beta: 1.2548248816099432, debtRate: 0.0541, debtWeight: 0.034,
    claims: 23389 - 80213, shares: 14532.182,
  },
  // 682cdeea3, TRMB 2026-10-02 statements and Dec 8 starting assumptions.
  // Margin starts at filed EBITDA + within-operations restructuring, no impairment.
  TRMB: {
    period: "2026-10-02", price: 54.76, sales: 3848.5, tax: 0.18189062709995443,
    growth: path(-0.004942093752328125, 0.03), margin: path((836.5 + 37) / 3848.5, 0.2446411856409658),
    da: 0.061560431127048655, capex: path(0.009077108841441119),
    wc: -0.06358380401452846, fixed: 0.047, amortization: 0.86,
    beta: 1.009074909430609, debtRate: 0.0556, debtWeight: 0.073,
    claims: 1319 - 336.7, shares: 229.243001,
  },
  DIS: {
    period: "2026-10-03", price: 133.07, sales: 102344, tax: 0.2440288254150566,
    growth: path(0.05465481614209988, 0.03), margin: path(0.20147469177541966),
    da: 0.05526310793037222, capex: path(0.07640096986764869),
    wc: -0.09281448354580603, fixed: 0.447, amortization: 0.212,
    beta: 0.8789137482546299, debtRate: 0.0556, debtWeight: 0.177,
    claims: 31528 + 20023.548413368302, shares: 1734.0397378880289,
  },
  APD: {
    period: "2026-09-30", price: 310.55, sales: 12990.9, tax: 0.18,
    growth: path(0.00570555532773942, 0.03), margin: path(0.3644809211967179),
    da: 0.1223389980980915,
    capex: [0.31749663645072806, 0.27103487662115106, 0.23143364418047463, 0.20007555322923049, 0.17823568281968474],
    wc: -0.006476990627734751, fixed: 1.948, amortization: 0.021,
    beta: 0.8386613272311213, debtRate: 0.0579, debtWeight: 0.126,
    claims: 16447.1 + 2870 - 5475.2, shares: 222.693409,
  },
  AXON: {
    period: "2026-09-30", price: 397.42, sales: 3417.012, tax: 0.15,
    growth: path(0.3, 0.03), margin: path(0.05589298486513947, 0.06145279257520488),
    da: 0.026027222776371813, capex: path(0.0416879181538496),
    wc: 0.23909271481496341, fixed: 0.105, amortization: 0.358,
    beta: 0.9445426868905742, debtRate: 0.101, debtWeight: 0.077,
    claims: 1227.633 - 29.3, shares: 81.432712,
  },
  TWLO: {
    period: "2026-09-30", price: 184.47, sales: 5831.462, tax: 0.25,
    growth: path(0.15556019242769636, 0.03), margin: path(0.1002120908959022, 0.02531517117984397),
    da: 0.05108117619876653, capex: path(0.0018140202479443792),
    wc: 0.04490874856045734, fixed: 0.032, amortization: 0.554,
    beta: 1.096569880823402, debtRate: 0.0571, debtWeight: 0.077,
    claims: -1897.865 - 225.18, shares: 154.734032,
  },
  VZ: {
    period: "2026-09-30", price: 49.03, sales: 139387, tax: 0.24341321751485867,
    growth: path(0.008457873514414072, 0.03), margin: path(0.3539426201869615, 0.34532550357476044),
    da: 0.13235656409752095, capex: path(0.1299896208172365),
    wc: -0.04223094853705912, fixed: 0.898, amortization: 0.163,
    beta: 0.8649156288803579, debtRate: 0.0579, debtWeight: 0.491,
    claims: 161738 + 3918, shares: 4144.598336,
  },
  NEM: {
    ...newmont,
    growth: [-0.005682011360194528, ...path(0.16700447332262836, 0.03).slice(1)],
    margin: path(0.3710559838965737), da: 0.16020156798325066,
    capex: path(0.1136585732541532, 0.1711568943834481),
  },
  NEMAlternative: {
    ...newmont,
    growth: path(0.16700447332262836, 0.03),
    margin: path(0.6634217845598738, 0.4514635465664436), da: 0.144159389120207,
    capex: path(0.1136585732541532, 0.16494462769109947),
  },
};

const peers = {
  AAPL: ["MSFT", "GOOGL", "META", "AMZN", "NVDA"],
  TRMB: ["PTC", "ADSK", "ROP", "ZBRA", "KEYS"],
  AWK: ["ATO", "ED", "AEE", "CMS", "WEC"],
  // Structural separations (APTV, IFF) stay excluded from peer risk pools.
  F: ["GM", "TSLA", "PCAR"],
  Q: ["AMAT", "LRCX", "KLAC", "TER", "GLW"],
  DIS: ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"],
  APD: ["LIN", "ECL", "PPG", "SHW"],
  AXON: ["MSI", "TDY", "ZBRA", "TYL", "PLTR"],
  TWLO: ["DDOG", "OKTA", "AKAM", "NOW", "CRM"],
  VZ: ["T", "TMUS", "CMCSA", "CHTR"],
  NEM: ["FCX", "NUE", "STLD", "ALB", "MOS"],
} as const;

function median(values: number[]) {
  values.sort((x, y) => x - y);
  const i = Math.floor(values.length / 2);
  return values.length % 2 ? values[i] : (values[i - 1] + values[i]) / 2;
}

// Use the actual saved market inputs. Rebuild the weekly/monthly blends, Blume
// adjustment and target weights independently for these fixed peer sets.
export function marketFor(ticker: keyof typeof peers, tax: number) {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const records = peers[ticker].map((symbol) => observations.betas[symbol]);
  const mid = median(records.map((b) => (b.unlevered + (b.monthly?.unlevered ?? b.unlevered)) / 2));
  const weight = median(records.map((b) => round(b.debtToEquity / (1 + b.debtToEquity))));
  const debtWeight = round(Math.min(0.5, weight));
  const beta = round(Math.max(0.5, 0.67 * mid + 0.33)) * (1 + (1 - tax) * debtWeight / (1 - debtWeight));
  const riskFree = RISK_FREE_RATE_SNAPSHOT.value;
  const growth = Math.max(0, Math.min(0.025, riskFree));
  return { beta, debtWeight, riskFree, premium: EQUITY_RISK_PREMIUM.value, growth };
}

type Case = keyof typeof assumptions;
export function historicalDcf(ticker: Case, growth = 0.025) {
  const { beta, debtWeight } = assumptions[ticker];
  return calculate(ticker, dec8, { beta, debtWeight, riskFree: 0.0501, premium: 0.0423, growth });
}

export function rollingDcf(ticker: Case, close: string, growth?: number) {
  const market = marketFor(ticker === "NEMAlternative" ? "NEM" : ticker, assumptions[ticker].tax);
  const bridge = ticker === "DIS" ? disneyBridge(disney.quote.price) : assumptions[ticker];
  return calculate(ticker, close, { ...market, growth: growth ?? market.growth }, bridge);
}

// Disney FY 2026 10-K, accession 0001744489-26-000066. Cover shares at Nov 11,
// Oct 3 awards/options and three annual minority profits (USD and shares in millions).
// Reprice the option buyback and the minority P/E, capped at 25x and 3x book.
export function disneyBridge(price: number) {
  if (!Number.isFinite(price) || price <= 0) throw Error("Missing Disney close");
  const shares = 1708.029668 + 24 + 18 * Math.max(0, 1 - 118.21 / price);
  const minority = Math.min(7105 * 3, ((801 + 1027 + 749) / 3) * Math.min(25, price * shares / 9899));
  return { price, shares, claims: 44473 - 6679 - 6266 + minority };
}

// Browser edits on Apple: change just the terminal method or year-two sales growth.
export function appleScenarios(close?: string) {
  const a = assumptions.AAPL;
  const market = close ? marketFor("AAPL", a.tax) : {
    beta: a.beta, debtWeight: a.debtWeight, riskFree: 0.0501, premium: 0.0423, growth: 0.025,
  };
  const value = (edit?: "exit" | "growth") => calculate("AAPL", close ?? dec8, market, a, edit).value;
  return { base: value(), exit: value("exit"), growth: value("growth") };
}

// Browser edits on any other case at a current close (the stand-in when Apple is withheld pending SEC review): the
// base, and year-two sales growth at 15%. Apple's exit multiple is its own, so only appleScenarios prices that edit.
export function editScenarios(ticker: Exclude<Case, "NEMAlternative">, close: string) {
  const market = marketFor(ticker, assumptions[ticker].tax);
  const bridge = ticker === "DIS" ? disneyBridge(disney.quote.price) : assumptions[ticker];
  return { base: calculate(ticker, close, market, bridge).value, growth: calculate(ticker, close, market, bridge, "growth").value };
}

// Independent five-year midyear DCF. No application model, spreadsheet or formatter imports.
function calculate(ticker: Case, close: string, market: ReturnType<typeof marketFor>,
  bridge: { price: number; shares: number; claims: number } = assumptions[ticker], edit?: "exit" | "growth") {
  const a = assumptions[ticker];
  const { riskFree, premium, beta, debtWeight, growth: terminalGrowth } = market;
  const stub = stubAt(a.period, close);
  const debtRate = riskFree + (a.debtRate - 0.0501);
  const floor = debtRate + (ticker === "AXON" ? 0 : 0.02);
  const buildUp = riskFree + premium * beta;
  const equityRate = Math.max(floor, buildUp);
  const wacc = equityRate * (1 - debtWeight) + debtRate * (1 - a.tax) * debtWeight;
  let sales = a.sales;
  let ev = 0;
  for (let i = 0; i < 5; i++) {
    const change = sales * (edit === "growth" && i === 1 ? 0.15 : a.growth[i]);
    sales += change;
    const ebit = sales * (a.margin[i] - a.da);
    const nopat = ebit - Math.max(0, ebit) * a.tax;
    const cash = nopat + sales * (a.da - a.capex[i]) - change * a.wc;
    const t = i === 0 ? (1 - stub) / 2 : i + 0.5 - stub;
    ev += cash * (i === 0 ? 1 - stub : 1) / (1 + wacc) ** t;
    if (i === 4) {
      const sustainable = (nopat + sales * a.da * a.amortization) * (1 + terminalGrowth)
        - sales * (a.fixed + a.wc) * terminalGrowth;
      ev += edit === "exit"
        ? sales * a.margin[i] * 16.95 / (1 + wacc) ** (5 - stub)
        : sustainable / (wacc - terminalGrowth) / (1 + wacc) ** t;
    }
  }
  const equity = ev - bridge.claims;
  return { stub, buildUp, equityRate, wacc, equity, value: equity / bridge.shares, shares: bridge.shares, price: bridge.price };
}

export function quoteDay(date: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" }).format(new Date(date));
}

export function newmontChange(close: string) {
  const from = rollingDcf("NEM", close).value;
  const to = rollingDcf("NEMAlternative", close).value;
  const swing = to / from - 1;
  const line = `moves the headline from $${from.toFixed(2)} to $${to.toFixed(2)} a share (+${(100 * swing).toFixed(0)}%)`;
  return { from, to, swing, line };
}
