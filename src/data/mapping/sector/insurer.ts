// The insurer lines: candidate tags in priority order, derivations with their formulas (owned by the insurer data builder).

import type { SectorBlockOf } from "@/data/sector";
import type { SectorContext } from "./context";

/** The insurer block, or undefined until the insurer mapping is built. */
export function insurerSector(context: SectorContext): SectorBlockOf<"insurer"> | undefined {
  void context;
  return undefined;
}
