// =============================================================================
// SECTOR LINES: ONE HOOK, ONE FILE PER KIND
// build.ts calls buildSector once, after the base statements are built, for a
// company whose kind is not operating. Each kind's file owns its rules and
// derivations and returns the block, or undefined until it is built.
// =============================================================================

import type { CompanyKind } from "@/data/kinds";
import type { SectorBlock } from "@/data/sector";
import { bankSector } from "./bank";
import type { SectorContext } from "./context";
import { insurerSector } from "./insurer";
import { partsSector } from "./parts";
import { reitSector } from "./reit";

export type { SectorContext, SectorLinesRead, SectorRead } from "./context";

export function buildSector(kind: CompanyKind, context: SectorContext): SectorBlock | undefined {
  switch (kind) {
    case "bank":
      return bankSector(context);
    case "insurer":
      return insurerSector(context);
    case "reit":
      return reitSector(context);
    case "parts":
      return partsSector(context);
    default:
      return undefined;
  }
}
