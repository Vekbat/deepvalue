// The parts lines: candidate tags in priority order, derivations with their formulas (owned by the parts data builder).

import type { SectorBlockOf } from "@/data/sector";
import type { SectorContext } from "./context";

/** The parts block, or undefined until the parts mapping is built. */
export function partsSector(context: SectorContext): SectorBlockOf<"parts"> | undefined {
  void context;
  return undefined;
}
