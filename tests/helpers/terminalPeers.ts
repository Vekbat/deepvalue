import { publishedPeers } from "./publishedPeers";
import { vi } from "vitest";
import prices from "@/data/reference/peer-multiples.json";
import { resolveDataSources } from "@/data/sources";
import * as workspace from "@/workspace/load";
import { dec8 } from "../fixtures/dec2026";
import { historicalRows } from "./comparisons";

export function dec8Price(ticker: string) {
  const price = historicalRows.find((row) => row.ticker === ticker)?.price;
  if (price == null || !(price > 0)) throw new Error("No December 8 close for " + ticker);
  return price;
}

// src/data/reference/peer-multiples.json at e8c52acd62187da6267a9bbcb854535198bbe290.
// USD and individual shares, before multiple calculation or rounding. Both dilution
// and minority claims can change with a quote. Keep these inputs fixed with the close.
function bridge(ticker: string, ebitda: number, dilutedShares: number, netDebtAndOtherClaims: number) {
  return { price: dec8Price(ticker), priceAsOf: dec8, ebitda, dilutedShares, netDebtAndOtherClaims };
}

export const dec8Inputs = {
  APD: bridge("APD", 4697100000, 222693409, 13841900000),
  LIN: bridge("LIN", 13644000000, 459083779, 24690000000),
  ECL: bridge("ECL", 3984700000, 280467785, 12561500000),
  PPG: bridge("PPG", 2796000000, 220900000, 5771000000),
  SHW: bridge("SHW", 4887100000, 244191638.18853778, 11530900000),
  DIS: bridge("DIS", 22102000000, 1734039737.8880289, 51551548413.3683),
  CMCSA: bridge("CMCSA", 33543000000, 3551006335, 72033000000),
  NFLX: bridge("NFLX", 15957058000, 4143150501.582913, 6909441000),
  FOXA: bridge("FOXA", 4406000000, 428360572.66535264, 1811000000),
  LYV: bridge("LYV", 1606560000, 235696543, 6296374000),
  TKO: bridge("TKO", 1699280000, 176537784.51901823, 3865327000),
};

const members = {
  APD: ["LIN", "ECL", "PPG", "SHW"],
  DIS: ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"],
} as const;

type Subject = keyof typeof members;

// Independent EV / EBITDA calculation. Interpolate on sorted raw observations,
// then subtract the subject's own claims once before dividing by diluted shares.
export function peerEstimate(ticker: Subject, excluded: string | null = null, quantile = 0.5, inputs?: typeof dec8Inputs) {
  const peers = inputs ?? publishedPeers(prices);
  const multiples = members[ticker].filter(t => t !== excluded).map((t) => {
    const p = peers[t];
    return (p.price * p.dilutedShares + p.netDebtAndOtherClaims) / p.ebitda;
  }).sort((a, b) => a - b);
  const index = quantile * (multiples.length - 1);
  const weight = index - Math.floor(index);
  const multiple = (1 - weight) * multiples[Math.floor(index)] + weight * multiples[Math.ceil(index)];
  const subject = (inputs ?? prices.companies)[ticker];
  const price = (multiple * subject.ebitda - subject.netDebtAndOtherClaims) / subject.dilutedShares;
  return { multiple, price, n: multiples.length };
}

// Replay the December 8 peer inputs through the actual Terminal calculation.
// The underlying APD and DIS filings are unchanged. Only the input loader is
// scoped to this one call, leaving the shared current snapshot untouched. The replay is of the model on December 8,
// so a filing hold in the current published release (src/data/universe/pending-filings.json) does not apply to it.
export async function withDec8Peers<T>(ticker: Subject, run: (ticker: Subject) => Promise<T>) {
  const loaded = await workspace.loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }), { holds: false });
  if (!loaded.ok || loaded.kind !== "operating" || !loaded.data.quote) throw new Error(ticker);
  const { data } = loaded;
  const peerSeed = { ...data.peerSeed };
  for (const peer of members[ticker]) {
    if (!peerSeed[peer]) throw new Error("Missing peer " + peer);
    peerSeed[peer] = { ...peerSeed[peer], ...dec8Inputs[peer] };
  }
  const quote = { ...loaded.data.quote, price: dec8Price(ticker), asOf: dec8 };
  const loader = vi.spyOn(workspace, "loadCompany").mockResolvedValueOnce({
    ...loaded, data: { ...data, quote, peerSeed },
  });
  try {
    return await run(ticker);
  } finally {
    loader.mockRestore();
  }
}
