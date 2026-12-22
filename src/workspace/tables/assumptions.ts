// =============================================================================
// OPERATING ASSUMPTIONS TABLE
// The shared operating assumptions, as a table that can be edited. Shown on the
// Financials tab for the shared set, and on each model's tab for that model's
// view of it, where an edit becomes an override for that model alone.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import { applyCase, CASE_GROWTH_STEP, caseMarginStep, type ValuationCase } from "@/engines/shared/defaults";
import {
  ebitdaMarginForYear,
  projectRevenueDrivenLines,
  resolveOperatingAssumptions,
  valueForYear,
  type OperatingField,
  type SharedOperatingAssumptions,
} from "@/engines/shared/projections";
import { percent, projectionYearLabel } from "@/workspace/format";
import { possessive } from "@/workspace/kinds/operating";
import type { WorkspaceInputs } from "@/workspace/model";
import { setOverride, setShared } from "@/workspace/store";

export type AssumptionScope = "shared" | "dcf" | "lbo";

type Edit = (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;

interface DriverSpec {
  field: Exclude<OperatingField, "projectionYears" | "taxRate">;
  label: string;
  /** What the starting value was measured from. */
  basis: string;
  min: number;
  max: number;
}

const MARGIN_BASIS =
  "Starting value: the three-year average from the company's filings, scaled so that depreciation, amortization and stock-based compensation are not counted twice.";

const DRIVERS: DriverSpec[] = [
  {
    field: "revenueGrowth",
    label: "Revenue growth",
    basis: "Starting value: the company's historical compound growth rate in the first year, tapering to 3% in the last.",
    min: -0.5,
    max: 1,
  },
  { field: "cogsPercent", label: "Cost of revenue, % of revenue", basis: MARGIN_BASIS, min: 0, max: 1.5 },
  { field: "sgaPercent", label: "SG&A, % of revenue", basis: MARGIN_BASIS, min: 0, max: 1.5 },
  { field: "rndPercent", label: "R&D, % of revenue", basis: MARGIN_BASIS, min: 0, max: 1.5 },
  {
    field: "otherOpexPercent",
    label: "Other operating costs, % of revenue",
    basis: `${MARGIN_BASIS} This line holds the operating costs the company does not report under the lines above.`,
    min: 0,
    max: 1.5,
  },
  {
    field: "sbcPercent",
    label: "Stock-based compensation, % of revenue",
    basis: "Starting value: the three-year average from the company's cash flow statements.",
    min: 0,
    max: 1,
  },
  {
    field: "daPercent",
    label: "D&A, % of revenue",
    basis: "Starting value: the three-year average from the company's cash flow statements.",
    min: 0,
    max: 1,
  },
  {
    field: "capexPercent",
    label: "Capital expenditure, % of revenue",
    basis: "Starting value: the three-year average from the company's cash flow statements.",
    min: 0,
    max: 1,
  },
  {
    field: "nwcPercent",
    label: "Working capital, % of revenue",
    basis:
      "Starting value: operating working capital as a share of revenue, averaged over the last three years of balance sheets. It is held at that share, so each dollar of new revenue ties up that much in working capital; negative when suppliers fund the business.",
    min: -2,
    max: 2,
  },
];

const CASE_NAME: Record<ValuationCase, string> = { downside: "downside", base: "base", upside: "upside" };

/** What a consolidated captive's margin rows here are, and what the DCF does with them. Empty for any other company. */
const consolidated = (arm: string | null): string =>
  arm ? ` The consolidated company's, ${possessive(arm)} included: the DCF takes ${possessive(arm)} EBITDA out of each year, so its margin is lower.` : "";

export interface AssumptionTable {
  columns: SheetColumn[];
  rows: SheetRow[];
  /** The operating fields this scope has replaced with its own values. */
  overridden: OperatingField[];
}

interface AssumptionTableOptions {
  inputs: WorkspaceInputs;
  defaults: WorkspaceInputs;
  scope: AssumptionScope;
  /** Revenue the projections start from, in $ millions. */
  baseRevenue: number;
  /** Fiscal year of the last reported year; projections are labelled from the next. */
  lastFiscalYear: number;
  /** The end of the last twelve months, when the projection starts there rather than at a fiscal year end. */
  startsAt?: string | null;
  edit: Edit;
  /**
   * A consolidated captive's finance arm (the results' financeArm): these cost lines are the consolidated company's, the
   * arm's included, and the DCF takes the arm's EBITDA out below them, so the margin rows here are named consolidated.
   */
  arm?: string | null;
}

export function assumptionTable({ inputs, defaults, scope, baseRevenue, lastFiscalYear, startsAt = null, edit, arm = null }: AssumptionTableOptions): AssumptionTable {
  const years = inputs.shared.projectionYears;
  const activeCase = inputs.activeCase;
  const editable = activeCase === "base";

  const overrides = scope === "shared" ? {} : inputs.overrides[scope];
  const { assumptions: resolved, overridden } = resolveOperatingAssumptions(inputs.shared, overrides);
  const shown: SharedOperatingAssumptions = applyCase(resolved, activeCase);
  const startingPoint = defaults.shared;

  const columns: SheetColumn[] = Array.from({ length: years }, (_, i) => ({
    key: `y${i + 1}`,
    label: projectionYearLabel(i, lastFiscalYear, startsAt),
    projected: true,
  }));

  const write = (field: OperatingField, yearIndex: number, value: number): void => {
    edit((current) => (scope === "shared" ? setShared(current, field, yearIndex, value) : setOverride(current, scope, field, yearIndex, value)));
  };

  const inputCell = (field: OperatingField, yearIndex: number, value: number, basis: string, min: number, max: number): SheetCell => {
    if (!editable) {
      return {
        value,
        kind: "percent",
        source: {
          kind: "model",
          formula: `The ${CASE_NAME[activeCase]} case: growth is ${percent(CASE_GROWTH_STEP, 0)} ${activeCase === "upside" ? "higher" : "lower"} each year and the EBITDA margin ${percent(caseMarginStep(resolved))} ${activeCase === "upside" ? "higher" : "lower"} than the base case. Switch to Base to edit.`,
        },
      };
    }
    const isOverride = scope !== "shared" && overridden.includes(field);
    const start = field === "taxRate" ? startingPoint.taxRate : valueForYear(startingPoint[field as DriverSpec["field"]], yearIndex);
    const changed = Math.abs(value - start) > 1e-12;
    const scopeNote = scope !== "shared" && !isOverride
      ? ` Editing here separates this entire row from Financials for all forecast years in the ${scope.toUpperCase()}.`
      : "";
    return {
      value,
      kind: "percent",
      min,
      max,
      onEdit: (next) => write(field, yearIndex, next),
      source: {
        kind: "input",
        basis: (changed ? `Your assumption. The starting value was ${percent(start)}.` : basis) + scopeNote,
        ...(isOverride ? { overrides: scope as "dcf" | "lbo" } : {}),
      },
    };
  };

  const lines = projectRevenueDrivenLines(baseRevenue, years, {
    growthRate: (i) => valueForYear(shown.revenueGrowth, i),
    daPercent: (i) => valueForYear(shown.daPercent, i),
    sbcPercent: (i) => valueForYear(shown.sbcPercent, i),
    capexPercent: (i) => valueForYear(shown.capexPercent, i),
    nwcPercent: (i) => valueForYear(shown.nwcPercent, i),
  });

  const rows: SheetRow[] = [
    {
      key: "revenue",
      label: "Revenue",
      style: "total",
      cells: lines.map((line) => ({
        value: line.revenue,
        kind: "millions",
        source: { kind: "model", formula: "Prior-year revenue × (1 + revenue growth). The first year grows from last-twelve-months revenue." },
      })),
    },
    ...DRIVERS.slice(0, 1).map((driver) => ({
      key: driver.field,
      label: driver.label,
      style: "ratio" as const,
      cells: columns.map((_, i) => inputCell(driver.field, i, valueForYear(shown[driver.field], i), driver.basis, driver.min, driver.max)),
    })),
    { key: "section-costs", label: "Costs, before D&A and stock-based compensation" },
    ...DRIVERS.slice(1, 6).map((driver) => ({
      key: driver.field,
      label: driver.label,
      cells: columns.map((_, i) => inputCell(driver.field, i, valueForYear(shown[driver.field], i), driver.basis, driver.min, driver.max)),
    })),
    {
      key: "ebitdaMargin",
      label: arm ? "EBITDA margin, consolidated" : "EBITDA margin",
      style: "total",
      cells: columns.map((_, i) => ({
        value: ebitdaMarginForYear(shown, i),
        kind: "percent",
        source: {
          kind: "model",
          formula: `100% less cost of revenue, SG&A, R&D, other operating costs and stock-based compensation, each as a share of revenue.${consolidated(arm)}`,
        },
      })),
    },
    {
      key: "ebitda",
      label: arm ? "EBITDA, consolidated" : "EBITDA",
      cells: lines.map((line, i) => ({
        value: line.revenue * ebitdaMarginForYear(shown, i),
        kind: "millions",
        source: { kind: "model", formula: `Revenue × EBITDA margin.${consolidated(arm)}` },
      })),
    },
    { key: "section-cash", label: "Cash flow items" },
    ...DRIVERS.slice(6).map((driver) => ({
      key: driver.field,
      label: driver.label,
      cells: columns.map((_, i) => inputCell(driver.field, i, valueForYear(shown[driver.field], i), driver.basis, driver.min, driver.max)),
    })),
    {
      key: "taxRate",
      label: "Tax rate",
      cells: columns.map((_, i) =>
        inputCell(
          "taxRate",
          i,
          shown.taxRate,
          "Starting value: the company's average effective tax rate in profitable years, kept between 15% and 35%. One rate applies to every year.",
          0,
          0.6,
        ),
      ),
    },
  ];

  return { columns, rows, overridden };
}
