// =============================================================================
// THE INVESTMENTS BRIDGE (parts)
// Where a manager's filing states its own segment figure for its investments
// (KKR's "Investments - Asset Management Segment", a non-GAAP line its MD&A
// reconciles to the balance sheet), the balance-sheet investments valued here
// are bridged to it line by line: the balance sheet's investments, less the
// consolidated funds' and CLOs' (tagged), less the gross accrued carry the
// carry part counts (stated), to the investments valued; then less what the
// MD&A's reconciliation takes out besides, to its figure. A line the filing
// does not split is shown as such, never estimated, and the bridge then does
// not tie: the parts gate fails and the company is not shipped. Pure.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import type { SectorStatement } from "@/data/sector";
import { partsTextAt, type PartsTextFigure } from "@/data/sector/text/partsText";

type PartsStatement = SectorStatement<"parts">;

/** The bridge ties when what the filing leaves unsplit is within 0.5% of the segment figure, or a million (rounding). */
export const INVESTMENTS_BRIDGE_TOLERANCE = 0.005;
const ROUNDING = 1e6;

export interface InvestmentsBridgeLine {
  id: "consolidated" | "consolidatedFunds" | "own" | "grossCarry" | "valued" | "shortTerm" | "unsplit" | "segment";
  label: string;
  /** Signed as it enters the bridge: a line taken out is negative. */
  value: number;
  source: SourcedValue["source"];
  style: "start" | "less" | "subtotal" | "end";
  /** Where the line is counted in the sum of the parts, in words ("Left out": the fund investors'). */
  counted: string;
}

export interface InvestmentsBridge {
  date: string;
  lines: InvestmentsBridgeLine[];
  /** The investments valued (the part's metric). */
  valued: number;
  /** The segment figure the filing states. */
  segment: number;
  /** What the filing's reconciliation takes out that it does not split; 0 when every line is named. */
  unsplit: number;
  ties: boolean;
  /** One sentence: the bridge, and what is missing when it does not tie. */
  summary: string;
  /** The same check on corporate cash, where the filing reconciles that too. */
  cashNote: string | null;
  /** Corporate cash as valued against the MD&A's (its cash and short-term investments less the short-term investments), and the difference. */
  cash: { valued: number; filed: number; gap: number } | null;
}

const line = (statement: PartsStatement, name: string): SourcedValue | null => {
  const entry = (statement as unknown as Record<string, unknown>)[name];
  return entry && typeof entry === "object" && typeof (entry as SourcedValue).value === "number" ? (entry as SourcedValue) : null;
};
const m = (value: number): string => `${(Math.abs(value) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}m`;
const stated = (entry: PartsTextFigure, words: string): SourcedValue["source"] => ({
  kind: "derived",
  formula: `${words}, as the filing states it at ${entry.period}: "${entry.quote}" (${entry.accession}; $ in thousands)`,
});
const one = (ticker: string, figure: string, date: string): PartsTextFigure | null => partsTextAt(ticker, figure, date).find((entry) => entry.figure === figure) ?? null;

/**
 * The bridge at the statement's date, or null where the filing states no segment figure for its investments then. Every
 * line is a tagged figure, a stated one (with its quote) or the difference of the two, named as such.
 */
export function investmentsBridge(ticker: string, statement: PartsStatement | null): InvestmentsBridge | null {
  if (!statement) return null;
  const date = statement.date;
  const segment = one(ticker, "segmentInvestments", date);
  if (!segment) return null;
  const consolidationAndOther = one(ticker, "segmentInvestmentsBridge.consolidationAndOther", date);
  const shortTerm = one(ticker, "segmentInvestmentsBridge.shortTermInvestments", date);
  const strategicHoldings = one(ticker, "strategicHoldingsSegmentAssets", date);
  const grossPieces = partsTextAt(ticker, "grossAccruedCarriedInterest", date).filter((entry) => entry.figure.startsWith("grossAccruedCarriedInterest."));
  const gross = grossPieces.reduce((sum, entry) => sum + entry.value!, 0);
  const all = line(statement, "investmentsConsolidated");
  const funds = line(statement, "investmentsOfConsolidatedFunds");
  const valued = line(statement, "balanceSheetInvestments");

  const missing = [
    !all && "the balance sheet's investments with the consolidated funds'",
    !funds && "the consolidated funds' investments",
    !valued && "the investments valued",
    !consolidationAndOther && "the reconciliation's Impact of Consolidation and Other",
    !shortTerm && "the reconciliation's short-term investments",
    !grossPieces.length && "the gross accrued carried interest",
  ].filter((x): x is string => typeof x === "string");
  if (missing.length || !all || !funds || !valued || !consolidationAndOther || !shortTerm) {
    return {
      date,
      lines: [],
      valued: valued?.value ?? 0,
      segment: segment.value!,
      unsplit: Number.NaN,
      ties: false,
      summary: `The investments cannot be bridged to the filing's ${m(segment.value!)} Investments - Asset Management Segment at ${date}: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not read.`,
      cashNote: null,
      cash: null,
    };
  }

  const own = all.value - funds.value;
  // The reconciliation's one line, less the two parts of it this bridge names: what is left is not split by the filing.
  const unsplit = consolidationAndOther.value! - funds.value - gross;
  const lines: InvestmentsBridgeLine[] = [
    { id: "consolidated", label: "Investments, asset management and strategic holdings (balance sheet)", value: all.value, source: all.source, style: "start", counted: "" },
    {
      id: "consolidatedFunds",
      label: "Less the consolidated CLOs', funds' and other vehicles' investments",
      value: -funds.value,
      source: funds.source,
      style: "less",
      counted: "Left out: the fund investors' and noteholders'",
    },
    {
      id: "own",
      label: "Own investments",
      value: own,
      source: { kind: "derived", formula: `Investments ${m(all.value)} − the consolidated VIEs' investments ${m(funds.value)}` },
      style: "subtotal",
      counted: "",
    },
    {
      id: "grossCarry",
      label: "Less gross accrued carried interest",
      value: -gross,
      source: {
        kind: "derived",
        formula: `${grossPieces.map((entry) => `${m(entry.value!)}`).join(" + ")}, the MD&A fund tables' gross accrued carried interest by business line at ${date} (${[...new Set(grossPieces.map((e) => e.accession))].join(", ")})`,
      },
      style: "less",
      counted: "Net accrued performance fees, net of the carry pool",
    },
    { id: "valued", label: "Balance-sheet investments, as valued", value: valued.value, source: valued.source, style: "subtotal", counted: "Balance-sheet investments, at book" },
    {
      id: "shortTerm",
      label: "Less short-term investments",
      value: -shortTerm.value!,
      source: stated(shortTerm, "Short-term investments, which the MD&A counts with cash"),
      style: "less",
      counted: "Balance-sheet investments (the filing's segment figure counts them with cash)",
    },
    {
      id: "unsplit",
      label: "Less the rest of Impact of Consolidation and Other, not split by the filing",
      value: -unsplit,
      source: {
        kind: "derived",
        formula: `Impact of Consolidation and Other ${m(consolidationAndOther.value!)} (stated: "${consolidationAndOther.quote}", ${consolidationAndOther.accession}) − the consolidated VIEs' investments ${m(funds.value)} − the gross accrued carried interest ${m(gross)}`,
      },
      style: "less",
      counted: "Not known: the filing does not split it",
    },
    { id: "segment", label: "Investments - Asset Management Segment (MD&A)", value: segment.value!, source: stated(segment, "Investments - Asset Management Segment, non-GAAP"), style: "end", counted: "" },
  ];
  const ties = Math.abs(unsplit) <= Math.max(Math.abs(segment.value!) * INVESTMENTS_BRIDGE_TOLERANCE, ROUNDING);
  const arithmetic = Math.abs(own - gross - valued.value) <= ROUNDING ? "" : ` (the investments valued, ${m(valued.value)}, differ from own investments less the gross carry, ${m(own - gross)})`;
  const sh = strategicHoldings ? `; Strategic Holdings states only its segment assets, ${m(strategicHoldings.value!)}` : "";
  const summary = ties
    ? `The ${m(valued.value)} of investments valued bridge to the filing's ${m(segment.value!)} Investments - Asset Management Segment at ${date}, every line named${arithmetic}.`
    : `The ${m(valued.value)} of investments valued do not bridge to the filing's ${m(segment.value!)} Investments - Asset Management Segment at ${date}: ${m(unsplit)} of its ` +
      `${m(consolidationAndOther.value!)} Impact of Consolidation and Other, beyond the consolidated VIEs' ${m(funds.value)} and the ${m(gross)} gross accrued carry, is not split by the filing. ` +
      `It nets Strategic Holdings' investments (which the segment figure leaves out and the investments valued may hold) against the company's own interests in its consolidated funds and CLOs ` +
      `(which the segment figure counts and the balance sheet leaves with the VIEs), and anything else; the filing states none of them${sh}${arithmetic}.`;

  const cash = line(statement, "corporateCash");
  const segmentCash = one(ticker, "segmentCash", date);
  let cashNote: string | null = null;
  let cashFigures: InvestmentsBridge["cash"] = null;
  if (cash && segmentCash) {
    const filedCash = segmentCash.value! - shortTerm.value!;
    const gap = cash.value - filedCash;
    cashFigures = { valued: cash.value, filed: filedCash, gap };
    cashNote =
      Math.abs(gap) <= Math.max(Math.abs(filedCash) * INVESTMENTS_BRIDGE_TOLERANCE, ROUNDING)
        ? `Corporate cash ${m(cash.value)} agrees with the MD&A's ${m(segmentCash.value!)} of cash and short-term investments less the ${m(shortTerm.value!)} short-term investments counted with the investments.`
        : `Corporate cash ${m(cash.value)} (cash less the consolidated VIEs') is ${m(gap)} ${gap > 0 ? "above" : "below"} the MD&A's ${m(filedCash)} (${m(segmentCash.value!)} of cash and short-term investments less the ${m(shortTerm.value!)} short-term investments counted with the investments, "${segmentCash.quote}", ${segmentCash.accession}); the filing does not split that part of its Impact of Consolidation and Other either.`;
  }
  return { date, lines, valued: valued.value, segment: segment.value!, unsplit, ties, summary, cashNote, cash: cashFigures };
}
