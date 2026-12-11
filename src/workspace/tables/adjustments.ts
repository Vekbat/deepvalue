// =============================================================================
// REPORTED TO ADJUSTED EBITDA
// The last twelve months' EBITDA as filed, each one-off item the analyst can
// change, and the adjusted figure every model reads. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { adjustmentTotal, RECURRING_CHARGE_RULE, RECURRING_LINES, type EbitdaAdjustments, type RecurringLine } from "@/workspace/adjustments";
import { percent, type FigureKind } from "@/workspace/format";
import type { WorkspaceInputs } from "@/workspace/model";
import { setEbitdaAdjustment } from "@/workspace/store";

type Edit = (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;

const MILLION = 1_000_000;

const model = (value: number | null, kind: FigureKind, formula: string): SheetCell => ({
  value: value !== null && Number.isFinite(value) ? value : null,
  kind,
  source:
    value !== null && Number.isFinite(value)
      ? { kind: "model", formula }
      : { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` },
});

interface AdjustmentSpec {
  field: Exclude<keyof EbitdaAdjustments, "apply" | "outsideOperatingIncome" | "upsideQuarters" | "recurring">;
  label: string;
  /** Where the starting value came from. */
  basis: string;
  /** Shown only when it has a starting value or the analyst has entered one. */
  optional?: boolean;
}

const SPECS: AdjustmentSpec[] = [
  {
    field: "restructuring",
    label: "Plus: restructuring charges",
    basis:
      "Starting value: restructuring charges in the last twelve months, from the filings (none when not reported), less the asset write-downs the filings split out of them, which are impairments. Only these cash costs are tested for recurrence.",
  },
  {
    field: "impairment",
    label: "Plus: impairment charges",
    basis:
      "Starting value: impairments of goodwill, intangibles or other assets in the last twelve months, from the filings (none when not reported). Added back in full, recurring or not: an impairment is a non-cash write-down, outside EBITDA as depreciation and amortization are. It includes the asset write-downs the filings split out of the restructuring charges, counted once where the impairment line as filed already carries them.",
  },
  {
    field: "acquiredResearch",
    label: "Plus: acquired in-process R&D",
    basis:
      "Starting value: in-process research and development bought outside a business combination and expensed, in the last twelve months, from the filings. Added back as a one-off: it is the price of an asset bought (IFRS capitalises it), and its cash is counted with acquisitions in the cash flow. Where it recurs, as restructuring does, its median stays in EBITDA as the pipeline the business buys every year. The DCF forecasts no acquisitions, so the part added back is not counted twice.",
    optional: true,
  },
  { field: "disposalGains", label: "Less: gains on disposals", basis: "Starting value: gains on selling assets or businesses in the last twelve months, from the filings. A loss is negative, and so is added back." },
  { field: "leaseCosts", label: "Less: lease costs (IFRS 16)", basis: "Starting value: depreciation of leased assets plus interest on lease liabilities, from the report. IFRS 16 moves rent below EBITDA; taking it off puts EBITDA after rent, as US GAAP peers report it.", optional: true },
  { field: "other", label: "Plus: other adjustments", basis: "Starting value: none, unless a quarter's margin jumped for an untagged gain (below). Add any other one-off item you find in the filings; a negative amount is taken off." },
];

/** The acquired business's EBITDA, for a company that has made an acquisition since its last fiscal year end. */
export const ACQUIRED_SPEC: AdjustmentSpec = {
  field: "acquired",
  label: "Plus: acquired business's EBITDA (pro forma)",
  basis:
    "Starting value: none. The filings show an acquisition since the last fiscal year end, whose debt is already on the balance sheet but whose earnings are not yet in the twelve months. Enter the acquired business's last-twelve-months EBITDA to value the company pro forma: it is added to EBITDA for the comparables, the buyout and the DCF, whose revenue grows from a base enlarged at the company's own margin.",
};

/** The code the data step writes when a company has made an acquisition since its last fiscal year end. */
export const ACQUISITION_WARNING = "acquisition-since-year-end";

const millionsText = (x: number): string => `${x.toLocaleString("en-US", { maximumFractionDigits: 0 })} million`;

/**
 * The one-off rule as the page states it, for restructuring or acquired in-process R&D that recurs
 * (RECURRING_CHARGE_RULE in workspace/adjustments.ts): how many years booked it, the median kept in EBITDA, and the
 * part added back.
 */
export function recurringChargeText(field: RecurringLine, defaults: EbitdaAdjustments): string | null {
  const recurring = defaults.recurring?.[field];
  if (!recurring) return null;
  const [name, charge] = field === "restructuring" ? ["Restructuring charges recur", "a restructuring charge"] : ["Acquired in-process R&D recurs", "acquired in-process R&D"];
  const kept = Math.min(recurring.filed, recurring.median);
  const floor = `${(RECURRING_CHARGE_RULE.materiality * 100).toFixed(1)}%`;
  return `${name}: booked (at ${floor} of revenue or more) in ${recurring.booked} of the last ${recurring.years} fiscal years. The one-off rule adds back ${charge} only where it does not recur (one booked in at least ${RECURRING_CHARGE_RULE.booked} of the last ${RECURRING_CHARGE_RULE.years} fiscal years recurs), so of the last twelve months' ${millionsText(recurring.filed)}, the booked years' median of ${millionsText(kept)} stays in EBITDA as a cost the business bears every year and ${millionsText(Math.max(recurring.filed - recurring.median, 0))} above it is added back. Each fiscal year is adjusted the same way.`;
}

/** The notes the adjustments exhibit prints at its foot, marked on their rows: each recurring charge, as the rule treats it. */
export function recurringChargeNotes(defaults: EbitdaAdjustments): { field: RecurringLine; mark: string; text: string }[] {
  if (!defaults.apply) return [];
  const notes = RECURRING_LINES.flatMap((field) => {
    const text = recurringChargeText(field, defaults);
    return text ? [{ field, text }] : [];
  });
  return notes.map((note, i) => ({ ...note, mark: "abcdefghijklmnopqrstuvwxyz"[i]! }));
}

/** For the restructuring and impairment lines: the charges left out because a quarter's operating income did not bear them. */
function belowTheLine(field: AdjustmentSpec["field"], defaults: EbitdaAdjustments): string {
  const upside = defaults.upsideQuarters ?? [];
  if (field === "other" && upside.length > 0) {
    const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
    const quarters = upside
      .map((q) => `${q.amount.toLocaleString("en-US", { maximumFractionDigits: 0 })} million in the quarter to ${q.date}, whose operating margin of ${pct(q.margin)} (one-off items out) is ${(q.margin / q.typical).toFixed(1)} times the other quarters' median of ${pct(q.typical)}`)
      .join("; ");
    return ` Taken off: ${quarters}. A jump that size in one quarter, not shared by the same quarter a year earlier, is a gain the filings do not tag as one, not the business's run rate; set this to zero to keep it.`;
  }
  if (field === "acquiredResearch") {
    const recurring = recurringChargeText("acquiredResearch", defaults);
    return recurring ? ` ${recurring}` : "";
  }
  if (field !== "restructuring" && field !== "impairment") return "";
  const written = defaults.restructuringWriteDowns
    ? field === "restructuring"
      ? ` The filings split ${millionsText(defaults.restructuringWriteDowns)} of asset write-downs out of the restructuring charges; they are added back with the impairments, and the charges here are the rest.`
      : ` It includes the ${millionsText(defaults.restructuringWriteDowns)} of asset write-downs the filings split out of the restructuring charges.`
    : "";
  const recurring = `${written}${field === "restructuring" ? ` ${recurringChargeText("restructuring", defaults) ?? ""}`.trimEnd() : ""}`;
  const outside = defaults.outsideOperatingIncome ?? [];
  if (outside.length === 0) return recurring;
  const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
  const quarters = outside
    .map((q) => `${q.amount.toLocaleString("en-US", { maximumFractionDigits: 0 })} million in the quarter to ${q.date} (its operating margin ${pct(q.margin)} as filed, ${pct(q.withCharges)} with the charges added back, against ${pct(q.typical)} in the other quarters)`)
    .join("; ");
  const estimated = outside.some((q) => q.basis === "estimated");
  const reason = estimated
    ? "The filing's cost lines do not settle where these charges sit, so it is estimated from the quarter's margin that operating income did not bear them (check it against the 10-Q)"
    : "The filing's statements put these charges below operating income";
  return ` Left out: ${quarters}. ${reason}, so adding them back would put into EBITDA a cost it never carried.${recurring}`;
}

export function ebitdaAdjustmentRows(
  filed: HistoricalFinancials,
  inputs: WorkspaceInputs,
  defaults: WorkspaceInputs,
  edit: Edit,
  /** The company has made an acquisition since its last fiscal year end: the acquired EBITDA can be entered. */
  proForma = false,
): { columns: SheetColumn[]; rows: SheetRow[]; reported: number | null; adjusted: number | null; notes: { mark: string; text: string }[] } {
  const income = filed.ltm.incomeStatement ?? latest(filed.annual.incomeStatements);
  const reported = typeof income?.ebitda === "number" ? income.ebitda / MILLION : null;
  const revenue = typeof income?.revenue === "number" && income.revenue > 0 ? income.revenue / MILLION : null;
  const adjustments = inputs.ebitdaAdjustments;
  const total = adjustmentTotal(adjustments);
  const adjusted = reported !== null ? reported + total : null;

  // A recurring charge is added back only above its median: its row says so and is marked to the note.
  const notes = adjustments.apply ? recurringChargeNotes(defaults.ebitdaAdjustments) : [];
  const editable = (spec: AdjustmentSpec): SheetRow => {
    const value = adjustments[spec.field] ?? 0;
    const start = defaults.ebitdaAdjustments[spec.field] ?? 0;
    const changed = Math.abs(value - start) > 1e-9;
    const note = notes.find((n) => n.field === spec.field);
    return {
      key: spec.field,
      label: note ? `${spec.label}, above the recurring median` : spec.label,
      ...(note ? { marks: [note.mark] } : {}),
      cells: [
        {
          value,
          kind: "millions",
          min: -1e7,
          max: 1e7,
          onEdit: (next) => edit((current) => setEbitdaAdjustment(current, spec.field, next)),
          source: {
            kind: "input",
            basis: changed ? `Your assumption. The starting value was ${start.toLocaleString("en-US", { maximumFractionDigits: 1 })}.` : `${spec.basis}${belowTheLine(spec.field, defaults.ebitdaAdjustments)}`,
          },
        },
      ],
    };
  };

  const shown = SPECS.filter((spec) => !spec.optional || Math.abs(defaults.ebitdaAdjustments[spec.field] ?? 0) > 1e-9 || Math.abs(adjustments[spec.field] ?? 0) > 1e-9);
  const acquired = proForma || Math.abs(adjustments.acquired ?? 0) > 1e-9;
  const rows: SheetRow[] = [
    { key: "reported", label: "EBITDA as reported", cells: [model(reported, "millions", "Operating income + depreciation and amortization, last twelve months, from the filings.")] },
    ...(adjustments.apply ? shown.map(editable) : []),
    ...(acquired ? [editable(ACQUIRED_SPEC)] : []),
    {
      key: "adjusted",
      label: adjustments.apply ? "Adjusted EBITDA" : "EBITDA used (no adjustments)",
      style: "total",
      cells: [model(adjusted, "millions", "EBITDA as reported + the adjustments above. Every model reads this figure.")],
    },
    { key: "margin", label: "Adjusted EBITDA margin", style: "ratio", cells: [model(adjusted !== null && revenue ? adjusted / revenue : null, "percent", "Adjusted EBITDA ÷ revenue.")] },
  ];
  if (reported !== null && adjusted !== null && Math.abs(reported) > 0 && adjustments.apply) {
    rows.push({ key: "change", label: "Change from reported", style: "ratio", cells: [model(adjusted / reported - 1, "percent", `Adjusted ÷ reported − 1 (${percent(adjusted / reported - 1)}).`)] });
  }
  return { columns: [{ key: "value", label: "Last twelve months" }], rows, reported, adjusted, notes: notes.map(({ mark, text }) => ({ mark, text })) };
}
