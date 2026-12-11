/**
 * A bank's, insurer's, REIT's or sum-of-the-parts company's default model on its saved snapshot, as its page opens on
 * it: the kind's starting assumptions, valuation, headline and output checks. Used by report.ts, models.ts and
 * share-figures.ts. Needs --conditions=react-server (it assembles the workspace as the server does).
 */

import type { CompanySnapshot } from "../../src/data/providers/demo";
import type { SectorKind } from "../../src/data/sector";
import { assembleKindWorkspace } from "../../src/workspace/kinds/load";
import { specFor } from "../../src/workspace/kinds";
import type { KindWorkspaceData } from "../../src/workspace/kinds/data";
import type { KindCheck, KindHeadline } from "../../src/workspace/kinds/types";

export interface KindModel {
  data: KindWorkspaceData;
  results: unknown;
  headline: KindHeadline;
  checks: KindCheck[];
}

export async function kindModel(kind: SectorKind, snapshot: CompanySnapshot): Promise<KindModel> {
  const data = await assembleKindWorkspace(kind, snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
  const spec = specFor(kind);
  const results = spec.evaluate(snapshot.financials, snapshot.quote, data.defaults.settings, data.context);
  return { data, results, headline: spec.headline(results), checks: spec.outputChecks(results, snapshot.quote) };
}

/** The company's kind as saved, when it is not operating. */
export const sectorKindOf = (snapshot: CompanySnapshot): SectorKind | null => {
  const kind = snapshot.financials.kind;
  return kind && kind !== "operating" ? kind : null;
};
