// A test fixture: each benchmark peer's saved EV/EBITDA at its saved price of 2026-12-08, as
// data/reference/peer-multiples.json held it on 2026-12-11, in the shape the loader hands to a spec
// (reference.benchmarks). The spec itself reads only what the loader hands over; this fixture stands in for it.

import type { KindBenchmarkFigures } from "@/workspace/kinds/types";

export const SNAPSHOT_AS_OF = "2026-12-08";

export const SNAPSHOT_EV_EBITDA: Record<string, number> = {
  BLK: 16.81, TROW: 5.82, BEN: 13.3, IVZ: 9.61,
  UNP: 15.49, CSX: 15.55,
  AEP: 13.21, DUK: 11.4, EIX: 8.06, ES: 10.83, ETR: 12.1, EVRG: 12.33, EXC: 10.78, FE: 13.44, LNT: 15.86, PEG: 15.7, PPL: 12.12, SO: 12.79, WEC: 14.52,
  AEE: 13.34, CMS: 13.62, CNP: 12.26, D: 14.5, DTE: 13.08, ED: 12.33, NEE: 19.26, NI: 12.61, PCG: 9.77, PNW: 10.93, SRE: 13.04, XEL: 14.27,
  DD: 14.67, HON: 6.97, MMM: 16.82, DOV: 14.8, FTV: 17.55, GWW: 19.9, HUBB: 17.06, IEX: 18.33, IR: 18.24, ITW: 18.87, NDSN: 21.25, OTIS: 14.42, PH: 20.73,
  PNR: 12.9, SNA: 12.77, SWK: 11.13, XYL: 12.63,
  SYY: 12.72, FAST: 29.64, FERG: 17.53, URI: 10.8, HD: 16.05, LOW: 12.56, TSCO: 11.29, ULTA: 14.3, COST: 32.65, DG: 9.01, DLTR: 11.47, TGT: 8.99, WMT: 21.69,
};

/** A saved figure as the loader hands it over, with its file and price date. */
export function benchmark(ticker: string, figures: Record<string, number | null>, priceAsOf = SNAPSHOT_AS_OF): KindBenchmarkFigures {
  const file = (id: string) => (id === "evEbitda" ? "peer-multiples.json" : "kind-peer-figures.json") as "peer-multiples.json" | "kind-peer-figures.json";
  return { ticker, figures, priceAsOf, from: Object.fromEntries(Object.keys(figures).map((id) => [id, { file: file(id), priceAsOf }])) };
}

/** The snapshot as reference.benchmarks: no life insurer had a saved P/B ex-AOCI on that date. */
export const SNAPSHOT_BENCHMARKS: Record<string, KindBenchmarkFigures> = Object.fromEntries(
  Object.entries(SNAPSHOT_EV_EBITDA).map(([ticker, evEbitda]) => [ticker, benchmark(ticker, { evEbitda })]),
);
