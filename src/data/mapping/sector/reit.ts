// The reit lines: candidate tags in priority order, derivations with their formulas (owned by the reit data builder).

import type { SectorBlockOf } from "@/data/sector";
import type { SectorContext } from "./context";

/** The reit block, or undefined until the reit mapping is built. */
export function reitSector(context: SectorContext): SectorBlockOf<"reit"> | undefined {
  void context;
  return undefined;
}
