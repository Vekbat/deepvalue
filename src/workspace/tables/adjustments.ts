// =============================================================================
// REPORTED TO ADJUSTED EBITDA
// The last twelve months' EBITDA as filed, each one-off item the analyst can
// change, and the adjusted figure every model reads. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { adjustmentTotal, type EbitdaAdjustments } from "@/workspace/adjustments";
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
  field: Exclude<keyof EbitdaAdjustments, "apply">;
  label: string;
  /** Where the starting value came from. */
  basis: string;
  /** Shown only when it has a starting value or the analyst has entered one. */
  optional?: boolean;
}

const SPECS: AdjustmentSpec[] = [
  { field: "restructuring", label: "Plus: restructuring charges", basis: "Starting value: restructuring charges in the last twelve months, from the filings (none when not reported)." },
  { field: "impairment", label: "Plus: impairment charges", basis: "Starting value: impairments of goodwill, intangibles or other assets in the last twelve months, from the filings (none when not reported)." },
  { field: "disposalGains", label: "Less: gains on disposals", basis: "Starting value: gains on selling assets or businesses in the last twelve months, from the filings. A loss is negative, and so is added back." },
  { field: "leaseCosts", label: "Less: lease costs (IFRS 16)", basis: "Starting value: depreciation of leased assets plus interest on lease liabilities, from the report. IFRS 16 moves rent below EBITDA; taking it off puts EBITDA after rent, as US GAAP peers report it.", optional: true },
  { field: "other", label: "Plus: other adjustments", basis: "Starting value: none. Add any other one-off item you find in the filings; a negative amount is taken off." },
];

export function ebitdaAdjustmentRows(
  filed: HistoricalFinancials,
  inputs: WorkspaceInputs,
  defaults: WorkspaceInputs,
  edit: Edit,
): { columns: SheetColumn[]; rows: SheetRow[]; reported: number | null; adjusted: number | null } {
  const income = filed.ltm.incomeStatement ?? latest(filed.annual.incomeStatements);
  const reported = typeof income?.ebitda === "number" ? income.ebitda / MILLION : null;
  const revenue = typeof income?.revenue === "number" && income.revenue > 0 ? income.revenue / MILLION : null;
  const adjustments = inputs.ebitdaAdjustments;
  const total = adjustmentTotal(adjustments);
  const adjusted = reported !== null ? reported + total : null;

  const editable = (spec: AdjustmentSpec): SheetRow => {
    const value = adjustments[spec.field];
    const start = defaults.ebitdaAdjustments[spec.field];
    const changed = Math.abs(value - start) > 1e-9;
    return {
      key: spec.field,
      label: spec.label,
      cells: [
        {
          value,
          kind: "millions",
          min: -1e7,
          max: 1e7,
          onEdit: (next) => edit((current) => setEbitdaAdjustment(current, spec.field, next)),
          source: {
            kind: "input",
            basis: changed ? `Your assumption. The starting value was ${start.toLocaleString("en-US", { maximumFractionDigits: 1 })}.` : spec.basis,
          },
        },
      ],
    };
  };

  const shown = SPECS.filter((spec) => !spec.optional || Math.abs(defaults.ebitdaAdjustments[spec.field]) > 1e-9 || Math.abs(adjustments[spec.field]) > 1e-9);
  const rows: SheetRow[] = [
    { key: "reported", label: "EBITDA as reported", cells: [model(reported, "millions", "Operating income + depreciation and amortization, last twelve months, from the filings.")] },
    ...(adjustments.apply ? shown.map(editable) : []),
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
  return { columns: [{ key: "value", label: "Last twelve months" }], rows, reported, adjusted };
}
