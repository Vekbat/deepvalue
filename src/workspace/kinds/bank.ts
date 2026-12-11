// The bank spec: starting assumptions, valuation, headline and checks (owned by the bank engine builder).

import type { KindSpec } from "./types";

const notBuilt = (): never => {
  throw new Error("The bank kind is not built yet.");
};

/** Replace the settings and results types with the engine's own as the kind is built. */
export const bankSpec: KindSpec<Record<string, never>, Record<string, never>> = {
  kind: "bank",
  tabs: { value: "Excess return", fourth: "Capital" },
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
