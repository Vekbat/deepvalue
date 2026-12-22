// =============================================================================
// WHERE A PEER'S FIGURES COME FROM
// The filing, tag and period behind each figure the comparables read from a
// company, so a peer's revenue can be traced as far as the company's own. Pure.
// =============================================================================

import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { adjustedFinancials, defaultEbitdaAdjustments } from "./adjustments";
import { shareCount, strategicHoldings } from "./capital";
import { caveatsFor } from "./caveats";
import { perShare } from "./format";
import { unitsIncomeBasis, type UnitsIncome } from "./peers";
import type { FigureSource } from "./store";
import { estimateNote, figureSource } from "./tables/statements";
import { tape, term } from "./terms";

export type PeerSourceField = "revenue" | "ebitda" | "ebit" | "netIncome" | "netDebtAndOtherClaims" | "dilutedShares";

export type PeerSources = Record<PeerSourceField, FigureSource>;

const millions = (amount: number): string =>
  `${amount < 0 ? "−" : ""}${Math.abs(amount / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}m`;
// An Up-C's sum is printed to enough places that, worked from what is printed, it gives the figure shown (TKO: 287.2 ×
// 176.54 ÷ 74.15 = 683.8, shown as 684; to fewer places, 287 × 176.5 ÷ 74.2 = 682.7): net income to a tenth of a
// million, shares to a hundredth.
const INCOME_PLACES = 1;
const SHARE_PLACES = 2;
const places = (value: number, digits: number): string =>
  value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const incomeMillions = (amount: number): string => `${amount < 0 ? "−" : ""}${places(Math.abs(amount / 1e6), INCOME_PLACES)}m`;
const shareMillions = (count: number): string => `${places(count / 1e6, SHARE_PLACES)}m`;

/** An Up-C's net income, in a label's few words: the figure includes the exchangeable units' share. */
export const UNITS_INCOME_LABEL = "Net income incl. exchangeable units' share";

/** How an Up-C's net income comes from the filed figure, in a few words with its figures. */
export function unitsIncomeWords(basis: UnitsIncome): string {
  return basis.epsDiluted !== undefined
    ? `the filing's diluted EPS of ${perShare(basis.epsDiluted)}, which counts the units, × ${shareMillions(basis.shares)} diluted shares`
    : `${incomeMillions(basis.filed)} as filed × ${shareMillions(basis.shares)} diluted shares ÷ ${shareMillions(basis.shares - basis.units)} shares other than the units`;
}

/** What the filed line is, in words: its tag and filing, or how it was derived. */
const describe = (filed: FigureSource | undefined): string | null =>
  !filed ? null
    : filed.kind === "reported" ? `${filed.tag}, ${filed.form} filed ${filed.filed}`
    : filed.kind === "document" ? `${filed.fileName}, ${filed.location}`
    : "formula" in filed ? filed.formula : null;

/**
 * An Up-C's net income as the comparables read it: what it is, used for the P / E, and the sum from the filed figure.
 * `filed` is the filed net income's own source, named in the formula; without it (a peer saved without its sources) the
 * figures alone are given. A sum on an estimated line stays an estimate.
 */
export function unitsIncomeSource(basis: UnitsIncome, filed?: FigureSource): FigureSource {
  const line = describe(filed);
  const why = "Net income including the exchangeable units' share, used for the P / E: the diluted shares include the units, whose holders' share of profit the filing puts in noncontrolling interests.";
  const formula = basis.epsDiluted !== undefined
    ? `${why} The filing's diluted EPS, ${perShare(basis.epsDiluted)}, counts the units already: × ${shareMillions(basis.shares)} diluted shares, the ${shareMillions(basis.units)} units included. Net income as filed is ${incomeMillions(basis.filed)}${line ? ` (${line})` : ""}.`
    : `${why} Net income as filed, ${incomeMillions(basis.filed)}${line ? ` (${line})` : ""}, × ${shareMillions(basis.shares)} diluted shares ÷ ${shareMillions(basis.shares - basis.units)} shares other than the ${shareMillions(basis.units)} units.`;
  if (filed?.kind === "estimated") return { kind: "estimated", formula, caveat: filed.caveat };
  const form = filed?.kind === "reported" || filed?.kind === "document" ? "reported" as const : "derived" as const;
  const terms = basis.epsDiluted !== undefined
    ? tape(term("Diluted EPS as filed", basis.epsDiluted, "perShare", "reported"),
      term("Diluted shares, units included, millions", basis.shares / 1e6, "number", "derived", "×", SHARE_PLACES))
    : tape(term("Net income as filed, millions", basis.filed / 1e6, "millions", form, undefined, INCOME_PLACES),
      term("Diluted shares, units included, millions", basis.shares / 1e6, "number", "derived", "×", SHARE_PLACES),
      term("Shares other than the units, millions", (basis.shares - basis.units) / 1e6, "number", "derived", "÷", SHARE_PLACES));
  return { kind: "derived", formula, ...(terms ? { terms } : {}) };
}

type FiledLine = "revenue" | "ebitda" | "operatingIncome" | "netIncome" | "weightedAverageSharesOutDiluted";

/**
 * A line of the company's latest twelve months (else its latest fiscal year) as filed: its tag and filing, how it was
 * derived, or why it is estimated or missing. An Up-C's net income as filed, before the units' share, is this line.
 */
export function filedLineSource(company: CompanyFinancials, key: FiledLine, label: string, caveats = caveatsFor(company, [])): FigureSource {
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const value = income?.[key] ?? null;
  return figureSource(company, value, `${label} is not available from ${company.identity.name}'s filings for this period.`,
    estimateNote(caveats, key === "operatingIncome" ? "operatingIncome" : key, value, income));
}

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

  const line = (key: FiledLine, label: string): FigureSource => filedLineSource(company, key, label, caveats);

  const netDebt = sheet?.netDebt ?? null;
  const carried = estimateNote(caveats, "netDebt", netDebt, income);
  const strategic = strategicHoldings(view);
  const claimsFormula =
    "Total debt − cash and eligible investments + noncontrolling interests + preferred stock and temporary equity + pension deficit − equity-method stakes, from the latest balance sheet." +
    (sheet?.developmentMinorityInterest ? " Noncontrolling interests are at book because NGHC is still in development." : "") +
    (strategic ? " Less the private investment estimate. " + strategic.basis : "");
  const claims: FigureSource = !netDebt
    ? { kind: "missing", reason: `Net debt is not available from ${name}'s latest balance sheet.` }
    : carried || strategic
      ? { kind: "estimated", formula: claimsFormula, caveat: carried ?? "Private holdings use a tax estimate." }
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
  // An Up-C's net income is grossed up to its share count, exactly as the comparables read it (peerFigures).
  const units = unitsIncomeBasis(viewIncome, count);
  const netIncome = line("netIncome", "Net income");

  return {
    revenue: line("revenue", "Revenue"),
    ebitda: adjustedLine("ebitda", "EBITDA"),
    ebit: adjustedLine("operatingIncome", "Operating income"),
    netIncome: units ? unitsIncomeSource(units, netIncome) : netIncome,
    netDebtAndOtherClaims: claims,
    dilutedShares: shares,
  };
}
