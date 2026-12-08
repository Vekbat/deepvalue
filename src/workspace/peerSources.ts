// =============================================================================
// WHERE A PEER'S FIGURES COME FROM
// The filing, tag and period behind each figure the comparables read from a
// company, so a peer's revenue can be traced as far as the company's own. Pure.
// =============================================================================

import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { adjustedFinancials, defaultEbitdaAdjustments } from "./adjustments";
import { shareCount } from "./capital";
import { caveatsFor } from "./caveats";
import type { FigureSource } from "./store";
import { estimateNote, figureSource } from "./tables/statements";

export type PeerSourceField = "revenue" | "ebitda" | "ebit" | "netIncome" | "netDebtAndOtherClaims" | "dilutedShares";

export type PeerSources = Record<PeerSourceField, FigureSource>;

const millions = (amount: number): string =>
  `${amount < 0 ? "−" : ""}${Math.abs(amount / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}m`;

/**
 * Where each figure the comparables read comes from. `adjusted` is the
 * company's statements as the models read them (EBITDA adjusted); by default,
 * adjusted for the one-off items the company filed.
 */
export function peerSources(company: CompanyFinancials, adjusted?: HistoricalFinancials, price: number | null = null): PeerSources {
  const caveats = caveatsFor(company, []);
  const filed = toHistoricalFinancials(company);
  const view = adjusted ?? adjustedFinancials(filed, defaultEbitdaAdjustments(filed));
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const name = company.identity.name;

  const line = (key: "revenue" | "ebitda" | "operatingIncome" | "netIncome" | "weightedAverageSharesOutDiluted", label: string): FigureSource => {
    const value = income?.[key] ?? null;
    return figureSource(company, value, `${label} is not available from ${name}'s filings for this period.`, estimateNote(caveats, key === "operatingIncome" ? "operatingIncome" : key, value, income));
  };

  const netDebt = sheet?.netDebt ?? null;
  const carried = estimateNote(caveats, "netDebt", netDebt, income);
  const claimsFormula =
    "Total debt − cash and short- and long-term investments + noncontrolling interests (their share of profit at the company's own P/E, else book value) + preferred stock + pension deficit − equity-method stakes, from the latest balance sheet.";
  const claims: FigureSource = !netDebt
    ? { kind: "missing", reason: `Net debt is not available from ${name}'s latest balance sheet.` }
    : carried
      ? { kind: "estimated", formula: claimsFormula, caveat: carried }
      : { kind: "derived", formula: claimsFormula };

  // EBITDA and operating income after the one-off items, when they move.
  const filedIncome = filed.ltm.incomeStatement ?? latest(filed.annual.incomeStatements);
  const viewIncome = view.ltm.incomeStatement ?? latest(view.annual.incomeStatements);
  const adjustedLine = (key: "ebitda" | "operatingIncome", label: string): FigureSource => {
    const before = filedIncome?.[key] ?? null;
    const after = viewIncome?.[key] ?? null;
    const filedSource = line(key, label);
    if (before === null || after === null || Math.abs(after - before) < 0.5) return filedSource;
    const change = after - before;
    const formula = `${label} as filed, ${millions(before)}, ${change > 0 ? "plus" : "less"} ${millions(Math.abs(change))} of one-off items (restructuring, impairments, gains on disposals) and, under IFRS 16, lease costs: adjusted ${label.toLowerCase()}.`;
    // A figure built on an estimate stays an estimate.
    return filedSource.kind === "estimated" ? { kind: "estimated", formula, caveat: filedSource.caveat } : { kind: "derived", formula };
  };

  const count = shareCount(view, price);
  const shares: FigureSource =
    count.method === "treasury" ? { kind: "derived", formula: count.basis } : line("weightedAverageSharesOutDiluted", "The diluted share count");

  return {
    revenue: line("revenue", "Revenue"),
    ebitda: adjustedLine("ebitda", "EBITDA"),
    ebit: adjustedLine("operatingIncome", "Operating income"),
    netIncome: line("netIncome", "Net income"),
    netDebtAndOtherClaims: claims,
    dilutedShares: shares,
  };
}
