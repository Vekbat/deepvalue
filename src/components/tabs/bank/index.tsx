// The bank views (owned by the bank views builder): the seven views of a bank, lender or broker-dealer, read from
// the bank spec's results (workspace/kinds/bank.ts) through useKindWorkspace.

import type { KindViews } from "../kinds";
import { BankCapital } from "./Capital";
import { BankComps } from "./Comps";
import { BankExportButton } from "./ExportButton";
import { BankFinancials } from "./Financials";
import { BankMemo } from "./Memo";
import { BankOverview } from "./Overview";
import { BankPrecedents } from "./Precedents";
import { BankValue } from "./Value";

export const bankViews: KindViews = {
  overview: BankOverview,
  financials: BankFinancials,
  comps: BankComps,
  precedents: BankPrecedents,
  dcf: BankValue,
  lbo: BankCapital,
  memo: BankMemo,
  headlineFigure: {
    overview: "bank-overview-methods/headline/mid",
    financials: "bank-lines-annual/netIncomeToCommon/",
    comps: "bank-comps-implied/",
    precedents: "bank-precedents-implied/priceToTangibleBook-value/mid",
    dcf: "bank-er-summary/perShare/",
    lbo: "bank-capital/excess/",
    memo: "bank-memo/Valuation-1/",
  },
  exportButton: <BankExportButton />,
};
