// =============================================================================
// WHERE A PEER'S FIGURES COME FROM
// The filing, tag and period behind each figure the comparables read from a
// company, so a peer's revenue can be traced as far as the company's own. Pure.
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import { caveatsFor } from "./caveats";
import type { FigureSource } from "./store";
import { estimateNote, figureSource } from "./tables/statements";

export type PeerSourceField = "revenue" | "ebitda" | "ebit" | "netIncome" | "netDebtAndOtherClaims" | "dilutedShares";

export type PeerSources = Record<PeerSourceField, FigureSource>;

export function peerSources(company: CompanyFinancials): PeerSources {
  const caveats = caveatsFor(company, []);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const name = company.identity.name;

  const line = (key: "revenue" | "ebitda" | "operatingIncome" | "netIncome" | "weightedAverageSharesOutDiluted", label: string): FigureSource => {
    const value = income?.[key] ?? null;
    return figureSource(company, value, `${label} is not available from ${name}'s filings for this period.`, estimateNote(caveats, key === "operatingIncome" ? "operatingIncome" : key, value, income));
  };

  const netDebt = sheet?.netDebt ?? null;
  const carried = estimateNote(caveats, "netDebt", netDebt, income);
  const claims: FigureSource = !netDebt
    ? { kind: "missing", reason: `Net debt is not available from ${name}'s latest balance sheet.` }
    : carried
      ? { kind: "estimated", formula: "Net debt + noncontrolling interests + preferred stock, from the latest balance sheet.", caveat: carried }
      : { kind: "derived", formula: "Total debt − cash + noncontrolling interests + preferred stock, from the latest balance sheet." };

  return {
    revenue: line("revenue", "Revenue"),
    ebitda: line("ebitda", "EBITDA"),
    ebit: line("operatingIncome", "Operating income"),
    netIncome: line("netIncome", "Net income"),
    netDebtAndOtherClaims: claims,
    dilutedShares: line("weightedAverageSharesOutDiluted", "The diluted share count"),
  };
}
