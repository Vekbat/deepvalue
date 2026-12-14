import { calculateComps } from "@/engines/comps/engine";
import { savedMultiples } from "@/data/reference/peerMultiples";
import { historicalRows } from "./comparisons";

// Unrounded adjusted EBITDA and net claims in USD from peer-multiples.json
// at e8c52acd. Market caps and closes come from the Dec 8 comparisons fixture.
// Keep the full five-peer groups because their ordering changes with prices.
const cases = {
  INTC: {
    ebitda: (14381 + 4051) * 1e6, claims: 13230e6, shares: 5315e6,
    peers: {
      AMD: [10101420506.164827, -9003e6], NVDA: [243280e6, -130888e6],
      QCOM: [10288e6, 7023e6], TXN: [10677e6, 5212e6], MU: [108843e6, -68274e6],
    },
  },
  TTWO: {
    ebitda: 38.9e6, claims: 846.2e6, shares: 187213488,
    peers: {
      APP: [6101575000, 44072000], NFLX: [15957058000, 6909441000],
      DIS: [22102e6, 51551548413.3683], META: [104300e6, -10327e6], GOOGL: [184971e6, -274210e6],
    },
  },
} as const;

export function historicalComps(symbol: keyof typeof cases) {
  const { ebitda, claims, shares, peers } = cases[symbol];
  const subject = { revenue: null, ebit: null, netIncome: null, ebitda, netDebtAndOtherClaims: claims, dilutedShares: shares };
  const members = Object.entries(peers).map(([ticker, [ebitda, netDebtAndOtherClaims]]) => {
    const marketValue = historicalRows.find(row => row.ticker === ticker)!.marketCap;
    return { ticker, name: ticker, marketValue, ebitda, netDebtAndOtherClaims, revenue: null, ebit: null, netIncome: null };
  });
  const range = calculateComps(subject, members).implied.find(row => row.kind === "evEbitda")!;
  return { value: range.mid.perShare!, close: historicalRows.find(row => row.ticker === symbol)!.price! };
}

// Rebuild the current median directly from all five unrounded market inputs.
// Neither the stored multiples nor the application comparison engine enter here.
export function currentComps(symbol: keyof typeof cases) {
  const { ebitda, claims, shares, peers } = cases[symbol];
  const multiples = Object.keys(peers).map(ticker => {
    const p = savedMultiples(ticker);
    if (!p || p.exclusion || !p.price || !p.dilutedShares || !p.ebitda || p.netDebtAndOtherClaims === null)
      throw Error("Missing current peer inputs for " + ticker);
    return (p.price * p.dilutedShares + p.netDebtAndOtherClaims) / p.ebitda;
  }).sort((a, b) => a - b);
  const median = multiples[2];
  return { median, value: (median * ebitda - claims) / shares };
}
