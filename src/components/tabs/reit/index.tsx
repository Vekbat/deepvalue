// The REIT views (owned by the REIT views builder): the seven views of a real estate investment trust's workspace,
// read from the REIT spec's results (workspace/kinds/reit.ts). The value tab ("dcf") is the net asset value; the
// kind's tool ("lbo") is the cap rate.

import type { KindViews } from "../kinds";
import { ReitCapRate } from "./ReitCapRate";
import { ReitComps } from "./ReitComps";
import { ReitExportButton } from "./ReitExportButton";
import { ReitFinancials } from "./ReitFinancials";
import { ReitMemo } from "./ReitMemo";
import { ReitNav } from "./ReitNav";
import { ReitOverview } from "./ReitOverview";
import { ReitPrecedents } from "./ReitPrecedents";

export const reitViews: KindViews = {
  overview: ReitOverview,
  financials: ReitFinancials,
  comps: ReitComps,
  precedents: ReitPrecedents,
  dcf: ReitNav,
  lbo: ReitCapRate,
  memo: ReitMemo,
  // The figure each view opens on (the last cell matching is selected): the headline value, the latest FFO, P/FFO's
  // median value, NAV per share, the implied cap rate, the memo's value per share.
  headlineFigure: {
    overview: "overview-figures/value/",
    financials: "reit-lines-annual/ffo/",
    comps: "comps-implied/priceToFfo/mid",
    dcf: "nav-result/navPerShare/",
    lbo: "caprate-implied/implied/",
    memo: "memo-facts/Valuation-Value per share/",
  },
  exportButton: <ReitExportButton />,
};
