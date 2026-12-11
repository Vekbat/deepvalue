// The reit spec: starting assumptions, valuation, headline and checks (owned by the reit engine builder).

import type { KindSpec } from "./types";

const notBuilt = (): never => {
  throw new Error("The reit kind is not built yet.");
};

/** Replace the settings and results types with the engine's own as the kind is built. */
export const reitSpec: KindSpec<Record<string, never>, Record<string, never>> = {
  kind: "reit",
  tabs: { value: "Net asset value", fourth: "Cap rate" },
  built: false,
  defaults: notBuilt,
  evaluate: notBuilt,
  headline: notBuilt,
  footballRows: notBuilt,
  compsMultiples: [],
  peerFigures: notBuilt,
  baseGates: [],
  gates: notBuilt,
  outputChecks: notBuilt,
  filingCheckFigures: [],
  memoFacts: notBuilt,
  shareFigures: notBuilt,
};
