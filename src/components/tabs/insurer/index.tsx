// The insurer views (owned by the insurer views builder): the seven views of a property and casualty insurer,
// reinsurer, multi-line or life insurer, read from the insurer spec's results (workspace/kinds/insurer.ts) through
// useKindWorkspace. The value tab ("dcf") is the excess return; the kind's tool ("lbo") is the underwriting.

import type { KindViews } from "../kinds";
import { InsurerComps } from "./Comps";
import { InsurerExportButton } from "./ExportButton";
import { InsurerFinancials } from "./Financials";
import { InsurerMemo } from "./Memo";
import { InsurerOverview } from "./Overview";
import { InsurerPrecedents } from "./Precedents";
import { InsurerUnderwriting } from "./Underwriting";
import { InsurerValue } from "./Value";

export const insurerViews: KindViews = {
  overview: InsurerOverview,
  financials: InsurerFinancials,
  comps: InsurerComps,
  precedents: InsurerPrecedents,
  dcf: InsurerValue,
  lbo: InsurerUnderwriting,
  memo: InsurerMemo,
  // The figure each view opens on (data-cell-id prefix): the headline value, the latest net income to common, the
  // comps' first implied value, the excess return per share, the equity above the capital target, the memo's value.
  headlineFigure: {
    overview: "insurer-overview-methods/headline/mid",
    financials: "insurer-lines-annual/netIncomeToCommon/",
    comps: "insurer-comps-implied/",
    dcf: "insurer-er-summary/perShare/",
    lbo: "insurer-capital/excess/",
    memo: "insurer-memo/Valuation-1/",
  },
  exportButton: <InsurerExportButton />,
};
