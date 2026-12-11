// The bank lines: candidate tags in priority order, derivations with their formulas (owned by the bank data builder).

import type { SectorBlockOf } from "@/data/sector";
import type { SectorContext } from "./context";

/** The bank block, or undefined until the bank mapping is built. */
export function bankSector(context: SectorContext): SectorBlockOf<"bank"> | undefined {
  void context;
  return undefined;
}
