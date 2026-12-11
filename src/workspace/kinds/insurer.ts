// The insurer spec: starting assumptions, valuation, headline and checks (owned by the insurer engine builder).

import type { KindSpec } from "./types";

const notBuilt = (): never => {
  throw new Error("The insurer kind is not built yet.");
};

/** Replace the settings and results types with the engine's own as the kind is built. */
export const insurerSpec: KindSpec<Record<string, never>, Record<string, never>> = {
  kind: "insurer",
  tabs: { value: "Excess return", fourth: "Underwriting" },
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
