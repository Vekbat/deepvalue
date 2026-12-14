import { loadSnapshot } from "@/data/providers/demo";
import { savedMultiples } from "@/data/reference/peerMultiples";
import type { PeerData } from "@/workspace/relative";

// 2230f1852b6036d540b102beb481a23ec5463733, src/data/reference/peer-multiples.json.
// Historical inputs only. USD/share, then millions of shares and USD millions.
// Preserve the precise share basis and exclude computed ratios and valuations.
function historical(ticker: string, period: string, price: number, shares: number, claims: number, ebitda: number,
  sbc: number, earnings: number, revenue: number, ebit: number, investments: number): PeerData {
  return {
    ticker, name: ticker, period, price, priceAsOf: "2026-12-08", priceSource: "Yahoo Finance",
    dilutedShares: shares * 1e6, netDebtAndOtherClaims: claims * 1e6, ebitda: ebitda * 1e6,
    stockCompensation: sbc * 1e6, netIncome: earnings * 1e6, revenue: revenue * 1e6,
    ebit: ebit * 1e6, longTermInvestments: investments * 1e6,
  };
}
export const decemberInputs = {
  AMZN: historical("AMZN", "LTM Sep 2026", 259.43, 10948.342323555487, -181517, 185019, 19873, 134779, 797455, 105666, 0),
  AAPL: historical("AAPL", "LTM Sep 2026", 354.05, 14532.182, -56824, 171486, 13789, 132175, 478834, 158063, 80213),
  MSFT: historical("MSFT", "LTM Sep 2026", 476.88, 7426.194552, -66836, 205322, 12556, 142631, 346445, 163191, 37808),
  GOOGL: historical("GOOGL", "LTM Sep 2026", 284.55, 12578, -274210, 184971, 30409, 235694, 471098, 156976, 135230),
  META: historical("META", "LTM Sep 2026", 660.62, 2556.241253, -10327, 104300, 26943, 75249, 241605, 79380, 0),
  WMT: historical("WMT", "LTM Oct 2026", 126.31, 7918.469898, 59503, 48858, 0, 20878, 745179, 33354, 0),
  COST: historical("COST", "LTM Aug 2026", 1085.86, 445.129349, -15139, 14359, 924, 9226, 303154, 11685, 0),
  NVDA: historical("NVDA", "LTM Oct 2026", 129.86, 24322.75, -130888, 243280, 7675, 226257, 361808, 239090, 0),
};

// Build the expected EV / EBITDA directly from the quote and pre-ratio inputs.
// Price edits in the workbook leave the share and claim inputs fixed.
export async function peerMedian(symbols: readonly string[], date: string, beforeSbc = false, edit?: string) {
  const ratios = await Promise.all(symbols.map(async ticker => {
    const p = savedMultiples(ticker);
    const { quote } = await loadSnapshot(ticker);
    if (!quote || !p || p.exclusion || p.price !== quote.price || quote.asOf !== date || p.priceAsOf !== date ||
        !p.dilutedShares || !p.ebitda || p.netDebtAndOtherClaims == null || (beforeSbc && p.stockCompensation == null))
      throw Error(ticker + " missing or mismatched peer inputs");
    const price = quote.price * (ticker === edit ? 1.01 : 1);
    return (price * p.dilutedShares + p.netDebtAndOtherClaims) / (p.ebitda + (beforeSbc ? p.stockCompensation! : 0));
  }));
  ratios.sort((a, b) => a - b);
  return (ratios[Math.floor((ratios.length - 1) / 2)] + ratios[Math.floor(ratios.length / 2)]) / 2;
}
