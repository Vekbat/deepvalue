// The parts spec: starting assumptions, valuation, headline and checks (owned by the parts engine builder).

import type { KindSpec } from "./types";

const notBuilt = (): never => {
  throw new Error("The parts kind is not built yet.");
};

/** Replace the settings and results types with the engine's own as the kind is built. */
export const partsSpec: KindSpec<Record<string, never>, Record<string, never>> = {
  kind: "parts",
  tabs: { value: "Sum of the parts", fourth: "Fee business LBO" },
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
