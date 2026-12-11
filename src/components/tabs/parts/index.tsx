// The parts views (owned by the parts views builder): the seven views of a company valued as the sum of its parts,
// an alternative asset manager or a conglomerate, read from the parts spec's results (workspace/kinds/parts.ts) through
// useKindWorkspace. The value tab ("dcf") is the sum of the parts; the kind's tool ("lbo") is the fee business LBO
// for a manager and the holdings for a conglomerate.

import type { KindViews } from "../kinds";
import { PartsComps } from "./Comps";
import { PartsExportButton } from "./ExportButton";
import { PartsFeeLbo } from "./FeeLbo";
import { PartsFinancials } from "./Financials";
import { PartsMemo } from "./Memo";
import { PartsOverview } from "./Overview";
import { PartsPrecedents } from "./Precedents";
import { PartsValue } from "./Value";

export const partsViews: KindViews = {
  overview: PartsOverview,
  financials: PartsFinancials,
  comps: PartsComps,
  precedents: PartsPrecedents,
  dcf: PartsValue,
  lbo: PartsFeeLbo,
  memo: PartsMemo,
  // The figure each view opens on (data-cell-id prefix): the headline value, the latest sum of the segments, the
  // cross-check's mid value, the value per share, the fee LBO's affordable multiple, the memo's value.
  headlineFigure: {
    overview: "parts-overview-methods/headline/mid",
    financials: "parts-segments-annual/earnings-sum/",
    comps: "parts-comps-cross/",
    dcf: "parts-bridge/perShare/",
    lbo: "parts-lbo/affordableMultiple/",
    memo: "parts-memo/Valuation-0/",
  },
  exportButton: <PartsExportButton />,
};
