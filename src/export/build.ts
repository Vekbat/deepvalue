// =============================================================================
// WORKBOOK BUILDER
// Describes the export as a workbook model: a cover, the operating
// assumptions, a DCF that recalculates, the LBO and the statements as the app
// computed them, and the notes. Pure: the same inputs give the same workbook.
//
// The DCF sheet is written as formulas that read the Assumptions sheet, so
// changing a blue cell or the case in Excel moves the valuation, as it does in
// the app. Its formulas mirror src/engines/dcf/engine.ts line for line; a test
// evaluates them for every saved company and case and compares the result with
// the engine. The LBO sheet holds values: its debt schedule solves interest
// and repayment together, which a spreadsheet can only do with iterative
// calculation switched on.
// =============================================================================

import { DIAGNOSTIC_COMPS, DIAGNOSTIC_DCF, DIAGNOSTIC_LBO, DIAGNOSTIC_PRECEDENTS, LBO_WITHHELD_NOTE, valuationNotice } from "@/workspace/valuationNotice";
import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { MINIMUM_PEERS, MULTIPLE_KINDS, MULTIPLE_LABEL, type MultipleKind } from "@/engines/comps/engine";
import { projectionBaseRevenue } from "@/engines/dcf/engine";
import {
  CASE_GROWTH_STEP,
  CASE_MARGIN_SHARE,
  CASE_MARGIN_STEP,
  VALUATION_CASES,
  type FieldNote,
  type ValuationCase,
} from "@/engines/shared/defaults";
import { filingUrl, toHistoricalFinancials } from "@/data/model";
import { cashReference } from "@/terminal/cashBridge";
import { valueForYear, type OperatingField, type OperatingOverrides } from "@/engines/shared/projections";
import { annotate, caveatsFor, type ExhibitNote } from "@/workspace/caveats";
import { dollarsBeside, money, moneyMillions, moneyUnit, projectionStart, projectionYearLabel, setDisplayCurrency, type FigureKind } from "@/workspace/format";
import { adjustedFinancials } from "@/workspace/adjustments";
import { possessive } from "@/workspace/kinds/operating";
import { ebitdaAdjustmentRows } from "@/workspace/tables/adjustments";
import { COST_OF_EQUITY_FLOOR_SPREAD, entryFigures, entryOptions, offerPrice, SPONSOR_RETURN_BAND, type WorkspaceInputs, type WorkspaceResults } from "@/workspace/model";
import type { PrecedentsResult } from "@/engines/precedents/engine";
import { shareEstimateNote } from "@/workspace/peerSources";
import type { PeerFigures } from "@/workspace/peers";
import { headlineOn, type Headline } from "@/workspace/headlineBand";
import type { CompanyLens } from "@/workspace/lens";
import { carriedAsOf, carriedFrom, carryReasonText, contained, containmentText, day, filingLabel, filingLink, heldFor, heldValuation, holdExpiry, holdNote, holdTitle, modelChecks, releaseNote, statementBasis, type FilingHold } from "@/data/universe/filingHolds";
import type { CompsFigures, CompsView } from "@/workspace/relative";
import { dealRows, lboProjectionRows, lboSummaryRows, sourcesAndUsesRows, trancheRows } from "@/workspace/tables/lbo";
import { compsImpliedTable, dealTable, peerFiguresTable, peerTable, precedentsImpliedTable } from "@/workspace/tables/relative";
import { statementTables, type StatementLines } from "@/workspace/tables/statements";
import type { SourceLine } from "./market";
import { evaluateWorkbook } from "./formulas";
import {
  address,
  columnLetter,
  createSheet,
  onSheet,
  setFormula,
  setValue,
  type CellRole,
  type CellStyle,
  type SheetModel,
  type WorkbookModel,
} from "./model";

export interface ReferenceLine {
  label: string;
  value: number;
  asOf: string;
  source: string;
  url: string;
}

export interface WorkbookInput {
  lens?: CompanyLens;
  appName: string;
  company: CompanyFinancials;
  /** The share price in use, if any. */
  quote: MarketQuote | null;
  inputs: WorkspaceInputs;
  defaults: WorkspaceInputs;
  results: WorkspaceResults;
  /** The company's own figures as the comparables read them, and the comparables and precedents as they stand. */
  subject: PeerFigures;
  comps: CompsView;
  precedents: PrecedentsResult;
  /** Notes on what the starting assumptions had to assume. */
  notes: string[];
  fieldNotes: FieldNote[];
  referenceNotes: ReferenceLine[];
  /** The date of the export, ISO format. Passed in so the builder stays pure. */
  generatedOn: string;
  /** True when the statements are saved data rather than a live read of SEC EDGAR. */
  savedData: boolean;
  marketSources?: SourceLine[];
}

export const SHEET = {
  cover: "Cover",
  assumptions: "Assumptions",
  dcf: "DCF",
  lbo: "LBO",
  comps: "Comps",
  precedents: "Precedents",
  financials: "Financials",
  notes: "Notes",
} as const;

export const CASE_NAME: Record<ValuationCase, string> = { downside: "Downside", base: "Base", upside: "Upside" };
export const METHOD_NAME = { perpetuity: "Perpetuity", exitMultiple: "Exit multiple", blended: "Blend" } as const;

// ── Number formats ──────────────────────────────────────────────────────────

const decimals = (count: number): string => (count > 0 ? `.${"0".repeat(count)}` : "");
export const FORMAT = {
  millions: "#,##0;(#,##0);0",
  /** In the company's currency: "£"#,##0.00, or "CHF "#,##0.00 where the sign is a code. */
  perShare: (): string => {
    const sign = /[A-Z]$/.test(money()) ? `${money()} ` : money();
    return `"${sign}"#,##0.00;("${sign}"#,##0.00)`;
  },
  usdPerShare: '"$"#,##0.00;("$"#,##0.00)',
  percent: (places = 1): string => `0${decimals(places)}%;(0${decimals(places)}%)`,
  multiple: (places = 1): string => `0${decimals(places)}"x"`,
  shares: "#,##0.0",
  number: (places = 0): string => `#,##0${decimals(places)};(#,##0${decimals(places)})`,
};

function formatFor(kind: FigureKind, places?: number): string {
  switch (kind) {
    case "millions":
      return places ? FORMAT.number(places) : FORMAT.millions;
    case "perShare":
      return FORMAT.perShare();
    case "usdPerShare":
      return FORMAT.usdPerShare;
    case "percent":
      return FORMAT.percent(places ?? 1);
    case "multiple":
      return FORMAT.multiple(places ?? 1);
    case "shares":
      return FORMAT.shares;
    case "number":
      return FORMAT.number(places ?? 0);
  }
}

// ── Layout shared by the Assumptions and DCF sheets ─────────────────────────

/** Column C holds single values; the projected years start in column D. */
const VALUE_COLUMN = 3;
const FIRST_YEAR_COLUMN = 4;
const yearColumn = (index: number): string => columnLetter(FIRST_YEAR_COLUMN + index);

interface FieldSpec {
  field: Exclude<OperatingField, "projectionYears">;
  label: string;
}

/** The operating assumptions, in the order both sheets list them. The tax rate is one value, held in column C. */
const FIELDS: FieldSpec[] = [
  { field: "revenueGrowth", label: "Revenue growth" },
  { field: "cogsPercent", label: "Cost of revenue, % of revenue" },
  { field: "sgaPercent", label: "SG&A, % of revenue" },
  { field: "rndPercent", label: "R&D, % of revenue" },
  { field: "otherOpexPercent", label: "Other operating costs, % of revenue" },
  { field: "sbcPercent", label: "Stock-based compensation, % of revenue" },
  { field: "daPercent", label: "D&A, % of revenue" },
  { field: "capexPercent", label: "Capital expenditure, % of revenue" },
  { field: "nwcPercent", label: "Working capital, % of revenue" },
  { field: "taxRate", label: "Tax rate" },
];
const fieldIndex = (field: FieldSpec["field"]): number => FIELDS.findIndex((entry) => entry.field === field);

/** Row numbers on the Assumptions sheet. Exported so the tests can find cells by meaning. */
export const ASSUMPTION_ROW = {
  case: 4,
  casePosition: 5,
  growthStep: 6,
  marginStep: 7,
  marginShare: 8,
  baseRevenue: 9,
  header: 11,
  shared: 12,
  dcfHeader: 23,
  dcf: 24,
  lboHeader: 35,
  lbo: 36,
} as const;

/** Row numbers on the DCF sheet. */
export const DCF_ROW = {
  header: 4,
  inUseSection: 5,
  growth: 6,
  cogsBase: 7,
  sgaBase: 8,
  rndBase: 9,
  otherBase: 10,
  sbc: 11,
  da: 12,
  capex: 13,
  nwc: 14,
  tax: 15,
  baseMargin: 16,
  marginStep: 17,
  cogs: 19,
  sga: 20,
  rnd: 21,
  other: 22,
  projectionSection: 24,
  revenue: 25,
  costOfRevenue: 26,
  sgaAmount: 27,
  rndAmount: 28,
  otherAmount: 29,
  sbcAmount: 30,
  ebitda: 31,
  ebitdaMargin: 32,
  daAmount: 33,
  ebit: 34,
  taxes: 35,
  nopat: 36,
  capexAmount: 37,
  changeInWorkingCapital: 38,
  sbcAddBack: 39,
  cashFlow: 40,
  period: 41,
  factor: 42,
  presentValue: 43,
  rateSection: 45,
  riskFree: 46,
  beta: 47,
  equityRiskPremium: 48,
  sizePremium: 49,
  specificPremium: 50,
  costOfEquity: 51,
  preTaxCostOfDebt: 52,
  afterTaxCostOfDebt: 53,
  debtWeight: 54,
  equityWeight: 55,
  waccOverride: 56,
  wacc: 57,
  floorSpread: 58,
  terminalSection: 59,
  midYear: 60,
  stub: 61,
  addBackSbc: 62,
  normalise: 63,
  fixedAssets: 64,
  amortizationShare: 65,
  terminalGrowth: 66,
  exitMultiple: 67,
  method: 68,
  blendWeight: 69,
  terminalCashFlow: 70,
  perpetuityValue: 71,
  multipleValue: 72,
  terminalValue: 73,
  terminalPeriod: 74,
  presentValueOfTerminal: 75,
  valueSection: 77,
  sumOfPresentValues: 78,
  terminalPresentValue: 79,
  enterpriseValue: 80,
  netDebt: 81,
  minorityInterest: 82,
  preferredEquity: 83,
  otherAdjustments: 84,
  equityInvestments: 85,
  pensionDeficit: 86,
  leaseLiabilities: 87,
  equityValue: 88,
  dilutedShares: 89,
  perShare: 90,
  sharePrice: 91,
  againstPrice: 92,
  checkSection: 94,
  appValue: 95,
  difference: 96,
  strategicInvestments: 99,
} as const;

const C = columnLetter(VALUE_COLUMN);
export const label = (sheet: SheetModel, row: number, text: string, style: CellStyle = {}): void =>
  setValue(sheet, `A${row}`, text, { role: "label", ...style });
export const section = (sheet: SheetModel, row: number, text: string, columns: number): void => {
  for (let column = 1; column <= columns; column += 1) {
    setValue(sheet, address(column, row), column === 1 ? text : null, { role: "section" });
  }
};
export const title = (sheet: SheetModel, heading: string, subtitle: string): void => {
  setValue(sheet, "A1", heading, { role: "title" });
  setValue(sheet, "A2", subtitle, { role: "subtitle" });
};

// ── Assumptions ─────────────────────────────────────────────────────────────

function buildAssumptions(input: WorkbookInput, years: number, yearLabels: string[], baseRevenue: number): SheetModel {
  const sheet = createSheet(SHEET.assumptions, [46, 4, 14, ...new Array<number>(years).fill(12)]);
  sheet.frozen = { rows: 0, columns: 1 };
  const { inputs } = input;
  const R = ASSUMPTION_ROW;

  title(sheet, "Operating assumptions", "Blue cells are inputs. Every model reads the shared values unless it has its own.");

  label(sheet, R.case, "Case");
  setValue(sheet, `${C}${R.case}`, CASE_NAME[inputs.activeCase], { role: "input", align: "right" });
  sheet.lists = [{ address: `${C}${R.case}`, options: VALUATION_CASES.map((c) => CASE_NAME[c]) }];
  label(sheet, R.casePosition, "Case position: −1 downside, 0 base, +1 upside");
  setFormula(sheet, `${C}${R.casePosition}`, `IF(${C}${R.case}="${CASE_NAME.downside}",-1,IF(${C}${R.case}="${CASE_NAME.upside}",1,0))`, {
    role: "model",
    numFmt: "0",
  });
  label(sheet, R.growthStep, "Revenue growth moved by each side case");
  setValue(sheet, `${C}${R.growthStep}`, CASE_GROWTH_STEP, { role: "input", numFmt: FORMAT.percent(1) });
  label(sheet, R.marginStep, "EBITDA margin moved by each side case, at most");
  setValue(sheet, `${C}${R.marginStep}`, CASE_MARGIN_STEP, { role: "input", numFmt: FORMAT.percent(1) });
  label(sheet, R.marginShare, "…and no more than this share of the margin itself");
  setValue(sheet, `${C}${R.marginShare}`, CASE_MARGIN_SHARE, { role: "input", numFmt: FORMAT.percent(0) });
  label(sheet, R.baseRevenue, `Revenue the projections grow from (${moneyMillions()}, last twelve months)`);
  setValue(sheet, `${C}${R.baseRevenue}`, baseRevenue, { role: "input", numFmt: FORMAT.millions });

  const block = (headerRow: number, firstRow: number, heading: string, values: OperatingOverrides, showBlank: boolean): void => {
    section(sheet, headerRow, heading, FIRST_YEAR_COLUMN + years - 1);
    yearLabels.forEach((text, i) => setValue(sheet, `${yearColumn(i)}${headerRow}`, text, { role: "section", align: "right" }));
    FIELDS.forEach((spec, index) => {
      const row = firstRow + index;
      label(sheet, row, spec.label);
      const value = values[spec.field];
      if (spec.field === "taxRate") {
        const rate = typeof value === "number" ? value : null;
        if (rate !== null || showBlank) setValue(sheet, `${C}${row}`, rate, { role: "input", numFmt: FORMAT.percent(1) });
        return;
      }
      for (let i = 0; i < years; i += 1) {
        const yearValue = Array.isArray(value) ? valueForYear(value, i) : null;
        if (yearValue !== null || showBlank) {
          setValue(sheet, `${yearColumn(i)}${row}`, yearValue, { role: "input", numFmt: FORMAT.percent(1) });
        }
      }
    });
  };

  block(R.header, R.shared, "Shared by every model (base case)", inputs.shared, true);
  block(R.dcfHeader, R.dcf, "DCF only: fill a cell to replace the shared value; leave it empty to use the shared value", inputs.overrides.dcf, true);
  block(R.lboHeader, R.lbo, "LBO only: the values the LBO sheet was computed on, where they differ from the shared ones", inputs.overrides.lbo, true);
  return sheet;
}

// ── DCF ─────────────────────────────────────────────────────────────────────

function buildDcf(input: WorkbookInput, years: number, yearLabels: string[], withheld?: string): SheetModel {
  const sheet = createSheet(SHEET.dcf, [46, 4, 14, ...new Array<number>(years).fill(12)]);
  sheet.frozen = { rows: DCF_ROW.header, columns: 1 };
  const R = DCF_ROW;
  const A = ASSUMPTION_ROW;
  const settings = input.inputs.dcf;
  const assumptions = (cell: string): string => onSheet(SHEET.assumptions, cell);
  const lastYear = yearColumn(years - 1);
  const columns = FIRST_YEAR_COLUMN + years - 1;
  const percent = FORMAT.percent(1);

  title(sheet, `Discounted cash flow: ${input.company.identity.name}`, `${moneyUnit()}. This sheet recalculates: change a blue cell here or on the Assumptions sheet.`);
  if (withheld) setValue(sheet, "A3", DIAGNOSTIC_DCF, { role: "header", wrap: true, span: columns });
  setValue(sheet, `A${R.header}`, "Case", { role: "header" });
  setFormula(sheet, `${C}${R.header}`, assumptions(`${C}${A.case}`), { role: "header", align: "right" });
  yearLabels.forEach((text, i) => setValue(sheet, `${yearColumn(i)}${R.header}`, text, { role: "header", align: "right" }));

  // The value a model runs on: its own where it has one, else the shared one.
  const resolved = (field: FieldSpec["field"], column: string): string => {
    const index = fieldIndex(field);
    const own = assumptions(`${column}${A.dcf + index}`);
    return `IF(${own}="",${assumptions(`${column}${A.shared + index}`)},${own})`;
  };
  const position = assumptions(`$${C}$${A.casePosition}`);
  const perYear = (row: number, text: string, formula: (column: string, i: number) => string, style: CellStyle = {}): void => {
    label(sheet, row, text, style.bold ? { bold: true } : {});
    for (let i = 0; i < years; i += 1) {
      setFormula(sheet, `${yearColumn(i)}${row}`, formula(yearColumn(i), i), { role: "model", ...style });
    }
  };

  // ── Assumptions in use ────────────────────────────────────────────────────
  section(sheet, R.inUseSection, "Assumptions in use, before the case is applied to costs", columns);
  perYear(R.growth, "Revenue growth, in this case", (column) => `${resolved("revenueGrowth", column)}+${position}*${assumptions(`$${C}$${A.growthStep}`)}`, { numFmt: percent });
  const baseCost: [number, FieldSpec["field"], string][] = [
    [R.cogsBase, "cogsPercent", "Cost of revenue, % of revenue"],
    [R.sgaBase, "sgaPercent", "SG&A, % of revenue"],
    [R.rndBase, "rndPercent", "R&D, % of revenue"],
    [R.otherBase, "otherOpexPercent", "Other operating costs, % of revenue"],
  ];
  for (const [row, field, text] of baseCost) perYear(row, text, (column) => resolved(field, column), { numFmt: percent });
  perYear(R.sbc, "Stock-based compensation, % of revenue", (column) => resolved("sbcPercent", column), { numFmt: percent });
  perYear(R.da, "D&A, % of revenue", (column) => resolved("daPercent", column), { numFmt: percent });
  perYear(R.capex, "Capital expenditure, % of revenue", (column) => resolved("capexPercent", column), { numFmt: percent });
  perYear(R.nwc, "Working capital, % of revenue", (column) => resolved("nwcPercent", column), { numFmt: percent });
  label(sheet, R.tax, "Tax rate");
  setFormula(sheet, `${C}${R.tax}`, resolved("taxRate", C), { role: "model", numFmt: percent });
  // A consolidated captive's cost lines are the consolidated company's: the arm's EBITDA comes out below, as in the app.
  perYear(R.baseMargin, input.results.financeArm ? "Base EBITDA margin, consolidated" : "EBITDA margin in the base case", (column) => `1-${column}${R.cogsBase}-${column}${R.sgaBase}-${column}${R.rndBase}-${column}${R.otherBase}-${column}${R.sbc}`, { numFmt: percent });
  label(sheet, R.marginStep, "Margin moved by a side case");
  const first = yearColumn(0);
  setFormula(sheet, `${C}${R.marginStep}`, `MIN(${assumptions(`${C}${A.marginStep}`)},ABS(${first}${R.baseMargin})*${assumptions(`${C}${A.marginShare}`)})`, { role: "model", numFmt: FORMAT.percent(2) });

  // A side case moves the margin through the largest cost line. Column C flags which one that is: the
  // largest in the first year, the earlier line winning a tie.
  const size = (row: number): string => `ABS(${first}${row})`;
  setFormula(sheet, `${C}${R.cogsBase}`, `IF(${size(R.cogsBase)}>=MAX(${size(R.sgaBase)},${size(R.rndBase)},${size(R.otherBase)}),1,0)`, { role: "note", numFmt: "0" });
  setFormula(sheet, `${C}${R.sgaBase}`, `IF(AND(${size(R.sgaBase)}>${size(R.cogsBase)},${size(R.sgaBase)}>=MAX(${size(R.rndBase)},${size(R.otherBase)})),1,0)`, { role: "note", numFmt: "0" });
  setFormula(sheet, `${C}${R.rndBase}`, `IF(AND(${size(R.rndBase)}>MAX(${size(R.cogsBase)},${size(R.sgaBase)}),${size(R.rndBase)}>=${size(R.otherBase)}),1,0)`, { role: "note", numFmt: "0" });
  setFormula(sheet, `${C}${R.otherBase}`, `IF(${size(R.otherBase)}>MAX(${size(R.cogsBase)},${size(R.sgaBase)},${size(R.rndBase)}),1,0)`, { role: "note", numFmt: "0" });

  section(sheet, R.cogs - 1, "Costs in this case (a side case moves the largest line; column C above marks it)", columns);
  const inUse: [number, number, string][] = [
    [R.cogs, R.cogsBase, "Cost of revenue, % of revenue"],
    [R.sga, R.sgaBase, "SG&A, % of revenue"],
    [R.rnd, R.rndBase, "R&D, % of revenue"],
    [R.other, R.otherBase, "Other operating costs, % of revenue"],
  ];
  for (const [row, baseRow, text] of inUse) {
    perYear(row, text, (column) => `IF(OR(${position}=0,$${C}${baseRow}=0),${column}${baseRow},MAX(${column}${baseRow}-${position}*$${C}$${R.marginStep},0))`, { numFmt: percent });
  }

  // ── Projection ────────────────────────────────────────────────────────────
  // A consolidated captive's finance arm (results.financeArm): its EBITDA and D&A come out of each year at their share of
  // revenue (column C), as in the app, and the arm is added in the bridge at its price to book. The band above the rows
  // names the arm; the rows use short labels to fit column A.
  const arm = input.results.financeArm ?? null;
  section(sheet, R.projectionSection, arm ? `Projection, ${possessive(arm.arm)} EBITDA and D&A taken out (the arm's shares of revenue, column C)` : "Projection", columns);
  const base = assumptions(`$${C}$${A.baseRevenue}`);
  const previous = (i: number, row: number): string => (i === 0 ? base : `${yearColumn(i - 1)}${row}`);
  const money = { numFmt: FORMAT.millions };
  perYear(R.revenue, "Revenue", (column, i) => `${previous(i, R.revenue)}*(1+${column}${R.growth})`, { ...money, bold: true });
  perYear(R.costOfRevenue, "Less: cost of revenue", (column) => `${column}${R.revenue}*${column}${R.cogs}`, money);
  perYear(R.sgaAmount, "Less: SG&A", (column) => `${column}${R.revenue}*${column}${R.sga}`, money);
  perYear(R.rndAmount, "Less: R&D", (column) => `${column}${R.revenue}*${column}${R.rnd}`, money);
  if (arm) {
    perYear(R.otherAmount, "Less: other costs and the arm's EBITDA", (column) => `${column}${R.revenue}*(${column}${R.other}+$${C}$${R.otherAmount})`, money);
    setValue(sheet, `${C}${R.otherAmount}`, arm.ebitdaShare, { role: "input", numFmt: FORMAT.percent(2) });
  } else {
    perYear(R.otherAmount, "Less: other operating costs", (column) => `${column}${R.revenue}*${column}${R.other}`, money);
  }
  perYear(R.sbcAmount, "Less: stock-based compensation", (column) => `${column}${R.revenue}*${column}${R.sbc}`, money);
  perYear(
    R.ebitda,
    arm ? "EBITDA without finance arm" : "EBITDA",
    (column) => `${column}${R.revenue}-${column}${R.costOfRevenue}-${column}${R.sgaAmount}-${column}${R.rndAmount}-${column}${R.otherAmount}-${column}${R.sbcAmount}`,
    { ...money, bold: true, ruleAbove: true },
  );
  perYear(R.ebitdaMargin, arm ? "Margin without finance arm" : "EBITDA margin", (column) => `IF(${column}${R.revenue}=0,0,${column}${R.ebitda}/${column}${R.revenue})`, { numFmt: percent, italic: true });
  if (arm) {
    perYear(R.daAmount, "Less: D&A without the arm's D&A", (column) => `${column}${R.revenue}*MAX(${column}${R.da}-$${C}$${R.daAmount},0)`, money);
    setValue(sheet, `${C}${R.daAmount}`, arm.daShare, { role: "input", numFmt: FORMAT.percent(2) });
  } else {
    perYear(R.daAmount, "Less: depreciation and amortization", (column) => `${column}${R.revenue}*${column}${R.da}`, money);
  }
  perYear(R.ebit, "EBIT", (column) => `${column}${R.ebitda}-${column}${R.daAmount}`, { ...money, bold: true, ruleAbove: true });
  perYear(R.taxes, "Less: taxes on EBIT", (column) => `MAX(0,${column}${R.ebit})*$${C}$${R.tax}`, money);
  perYear(R.nopat, "Net operating profit after tax", (column) => `${column}${R.ebit}-${column}${R.taxes}`, money);
  perYear(R.capexAmount, "Less: capital expenditure", (column) => `${column}${R.revenue}*${column}${R.capex}`, money);
  perYear(R.changeInWorkingCapital, "Less: increase in working capital", (column, i) => `(${column}${R.revenue}-${previous(i, R.revenue)})*${column}${R.nwc}`, money);
  perYear(R.sbcAddBack, "Plus: stock-based compensation, if added back", (column) => `IF($${C}$${R.addBackSbc}=1,${column}${R.sbcAmount},0)`, money);
  perYear(
    R.cashFlow,
    "Unlevered free cash flow",
    (column) => `${column}${R.nopat}+${column}${R.daAmount}-${column}${R.capexAmount}-${column}${R.changeInWorkingCapital}+${column}${R.sbcAddBack}`,
    { ...money, bold: true, ruleAbove: true },
  );
  // From the valuation date: year one's remaining cash arrives over (1 − stub) years, and every later year is the stub nearer.
  const stub = `$${C}$${R.stub}`;
  perYear(
    R.period,
    "Discount period from the valuation date (years)",
    (_, i) => (i === 0 ? `IF($${C}$${R.midYear}=1,(1-${stub})/2,1-${stub})` : `${i + 1}-IF($${C}$${R.midYear}=1,0.5,0)-${stub}`),
    { numFmt: "0.00" },
  );
  perYear(R.factor, "Discount factor", (column) => `1/(1+$${C}$${R.wacc})^${column}${R.period}`, { numFmt: "0.000" });
  perYear(
    R.presentValue,
    "Present value of cash flow still to come",
    (column, i) => (i === 0 ? `${column}${R.cashFlow}*(1-${stub})*${column}${R.factor}` : `${column}${R.cashFlow}*${column}${R.factor}`),
    { ...money, bold: true },
  );

  // ── Discount rate ─────────────────────────────────────────────────────────
  const single = (row: number, text: string, value: number | string | null, numFmt: string, style?: CellStyle): void => {
    label(sheet, row, text, style);
    setValue(sheet, `${C}${row}`, value, { role: "input", numFmt, ...(typeof value === "string" ? { align: "right" as const } : {}) });
  };
  const computed = (row: number, text: string, formula: string, numFmt: string, bold = false): void => {
    label(sheet, row, text, bold ? { bold: true } : {});
    setFormula(sheet, `${C}${row}`, formula, { role: "model", numFmt, bold, ruleAbove: bold });
  };
  const rate = FORMAT.percent(2);

  section(sheet, R.rateSection, "Discount rate", VALUE_COLUMN);
  single(R.riskFree, "Risk-free rate", settings.riskFreeRate, rate);
  single(R.beta, "Beta", settings.beta, "0.00");
  single(R.equityRiskPremium, "Equity risk premium", settings.equityRiskPremium, rate);
  single(R.sizePremium, "Size premium", settings.sizePremium, rate);
  single(R.specificPremium, "Company-specific premium", settings.companySpecificPremium, rate);
  single(R.floorSpread, "Minimum equity spread over pre-tax debt cost", settings.costOfEquityFloorSpread ?? COST_OF_EQUITY_FLOOR_SPREAD, rate);
  const buildUp = `${C}${R.riskFree}+${C}${R.beta}*${C}${R.equityRiskPremium}+${C}${R.sizePremium}+${C}${R.specificPremium}`;
  const debtCost = `${C}${R.preTaxCostOfDebt}`;
  computed(R.costOfEquity, "Cost of equity", `IF(${debtCost}>0,MAX(${buildUp},${debtCost}+${C}${R.floorSpread}),${buildUp})`, rate, true);
  single(R.preTaxCostOfDebt, "Pre-tax cost of debt", settings.preTaxCostOfDebt, rate);
  computed(R.afterTaxCostOfDebt, "After-tax cost of debt", `${C}${R.preTaxCostOfDebt}*(1-${C}${R.tax})`, rate);
  single(R.debtWeight, "Debt, % of capital", settings.debtWeight, percent);
  single(R.equityWeight, "Equity, % of capital", settings.equityWeight, percent);
  single(R.waccOverride, "WACC set directly (leave empty to use the build-up)", settings.waccOverride, rate);
  const debt = `MAX(${C}${R.debtWeight},0)`;
  const equity = `MAX(${C}${R.equityWeight},0)`;
  computed(
    R.wacc,
    "WACC",
    `IF(AND(${C}${R.waccOverride}<>"",${C}${R.waccOverride}>0),${C}${R.waccOverride},IF(${debt}=0,${C}${R.costOfEquity},(${equity}*${C}${R.costOfEquity}+${debt}*${C}${R.afterTaxCostOfDebt})/(${equity}+${debt})))`,
    rate,
    true,
  );

  // ── Terminal value ────────────────────────────────────────────────────────
  section(sheet, R.terminalSection, "Terminal value", VALUE_COLUMN);
  single(R.midYear, "Discount at mid-year (1 yes, 0 no)", settings.useMidYearConvention ? 1 : 0, "0");
  single(R.stub, "Part of year one already passed at the valuation date", settings.stubFraction, FORMAT.percent(1));
  single(R.addBackSbc, "Add back stock-based compensation (1 yes, 0 no)", settings.addBackSBC ? 1 : 0, "0");
  single(R.normalise, "Normalise the final year, reinvesting for growth (1 yes, 0 no)", settings.normaliseTerminalYear ? 1 : 0, "0");
  single(R.fixedAssets, "Net fixed assets, % of revenue, grown at the terminal rate", settings.terminalFixedAssetPercent, percent);
  single(R.amortizationShare, "Amortization of intangibles, % of D&A (not reinvested in the final year)", settings.terminalAmortizationShare ?? 0, percent);
  single(R.terminalGrowth, "Terminal growth rate", settings.terminalGrowthRate, rate);
  single(R.exitMultiple, "Exit EV / EBITDA multiple", settings.exitMultiple, FORMAT.multiple(1));
  single(R.method, "Method", METHOD_NAME[settings.terminalValueMethod], "@");
  sheet.lists = [{ address: `${C}${R.method}`, options: Object.values(METHOD_NAME) }];
  single(R.blendWeight, "Weight on the perpetuity method, when blended", settings.blendWeight, percent);
  // No perpetuity value exists unless WACC exceeds the growth rate; the exit multiple then stands alone.
  // Normalised: after-tax operating profit (plus SBC when added back) plus the amortization of intangibles, grown a
  // year, less the working capital and fixed assets that growth ties up: capital spending is depreciation (D&A less
  // that amortization) plus growth × net fixed assets.
  const g = `${C}${R.terminalGrowth}`;
  const amortization = `MAX(${lastYear}${R.daAmount},0)*MIN(MAX(${C}${R.amortizationShare},0),1)`;
  computed(
    R.terminalCashFlow,
    "Cash flow the year after the projection",
    `IF(${C}${R.normalise}=1,(${lastYear}${R.nopat}+${lastYear}${R.sbcAddBack}+${amortization})*(1+${g})-${lastYear}${R.revenue}*${g}*(${lastYear}${R.nwc}+${C}${R.fixedAssets}),${lastYear}${R.cashFlow}*(1+${g}))`,
    FORMAT.millions,
  );
  computed(R.perpetuityValue, "Terminal value, perpetuity growth", `IF(${C}${R.wacc}>${g},${C}${R.terminalCashFlow}/(${C}${R.wacc}-${g}),"")`, FORMAT.millions);
  computed(R.multipleValue, "Terminal value, exit multiple", `${lastYear}${R.ebitda}*${C}${R.exitMultiple}`, FORMAT.millions);
  computed(
    R.terminalValue,
    "Terminal value used",
    `IF(${C}${R.method}="${METHOD_NAME.exitMultiple}",${C}${R.multipleValue},IF(${C}${R.perpetuityValue}="",${C}${R.multipleValue},IF(${C}${R.method}="${METHOD_NAME.perpetuity}",${C}${R.perpetuityValue},${C}${R.blendWeight}*${C}${R.perpetuityValue}+(1-${C}${R.blendWeight})*${C}${R.multipleValue})))`,
    FORMAT.millions,
    true,
  );
  // The perpetuity value follows the cash flows' mid-year timing; the exit multiple is a price at the end of the last year.
  computed(R.terminalPeriod, "Discount period of the perpetuity value (years)", `${years}-${C}${R.stub}-IF(${C}${R.midYear}=1,0.5,0)`, "0.00");
  const pvExit = `${C}${R.multipleValue}/(1+${C}${R.wacc})^(${years}-${C}${R.stub})`;
  const pvPerpetuity = `${C}${R.perpetuityValue}/(1+${C}${R.wacc})^${C}${R.terminalPeriod}`;
  computed(
    R.presentValueOfTerminal,
    "Present value of terminal value",
    `IF(OR(${C}${R.method}="${METHOD_NAME.exitMultiple}",${C}${R.perpetuityValue}=""),${pvExit},IF(${C}${R.method}="${METHOD_NAME.perpetuity}",${pvPerpetuity},${C}${R.blendWeight}*${pvPerpetuity}+(1-${C}${R.blendWeight})*${pvExit}))`,
    FORMAT.millions,
  );

  // ── Value ─────────────────────────────────────────────────────────────────
  section(sheet, R.valueSection, "Value", VALUE_COLUMN);
  computed(R.sumOfPresentValues, "Present value of projected cash flows", `SUM(${first}${R.presentValue}:${lastYear}${R.presentValue})`, FORMAT.millions);
  computed(R.terminalPresentValue, "Present value of terminal value", `${C}${R.presentValueOfTerminal}`, FORMAT.millions);
  computed(R.enterpriseValue, "Enterprise value", `${C}${R.sumOfPresentValues}+${C}${R.terminalPresentValue}`, FORMAT.millions, true);
  // A consolidated captive's DCF nets the industrial business's own debt and cash, not the comparables' consolidated figure.
  single(R.netDebt, arm ? "Less: net debt (industrial business)" : "Less: net debt, before long-term investments", settings.netDebt, FORMAT.millions);
  single(R.minorityInterest, "Less: noncontrolling interests", settings.minorityInterest, FORMAT.millions);
  single(R.preferredEquity, "Less: preferred stock", settings.preferredEquity, FORMAT.millions);
  const longTerm = input.inputs.investmentsAsCash ? settings.otherAdjustments : 0;
  single(
    R.otherAdjustments,
    arm
      ? `Plus: ${input.inputs.investmentsAsCash ? "long-term investments, counted as cash, and " : ""}${arm.arm} at ${arm.multiple.toFixed(2)}x book`
      : input.inputs.investmentsAsCash
        ? "Plus: long-term investments, counted as cash"
        : "Plus: long-term investments (left in the business, so nil)",
    longTerm + (arm?.value ?? 0),
    FORMAT.millions,
    // Span the empty spacer before the value in C. The writer sizes merged rows for wrapping.
    arm ? { span: 2, wrap: true } : undefined,
  );
  single(R.equityInvestments, "Plus: equity-method stakes", settings.equityInvestments, FORMAT.millions);
  if (settings.strategicInvestments !== undefined) {
    section(sheet, R.strategicInvestments - 1, "Noncash investments in the equity bridge", VALUE_COLUMN);
    single(R.strategicInvestments, "Plus: strategic investments (estimate)", settings.strategicInvestments, FORMAT.millions);
  }
  single(R.pensionDeficit, "Less: pension deficit", settings.pensionDeficit, FORMAT.millions);
  single(
    R.leaseLiabilities,
    settings.includeLeases ? "Less: lease liabilities" : "Less: lease liabilities (not taken off, so nil)",
    settings.includeLeases ? settings.leaseLiabilities : 0,
    FORMAT.millions,
  );
  computed(
    R.equityValue,
    "Equity value",
    `${C}${R.enterpriseValue}-${C}${R.netDebt}-${C}${R.minorityInterest}-${C}${R.preferredEquity}+${C}${R.otherAdjustments}+${C}${R.equityInvestments}${settings.strategicInvestments !== undefined ? `+${C}${R.strategicInvestments}` : ""}-${C}${R.pensionDeficit}-${C}${R.leaseLiabilities}`,
    FORMAT.millions,
    true,
  );
  const units = input.subject.unitsIncome;
  const estimatedShares = units && !units.unitsAlreadyIncluded && settings.dilutedShares === units.shares / 1e6;
  single(R.dilutedShares, estimatedShares ? "Est. diluted shares (m, see Comps)" : "Diluted shares (millions)", settings.dilutedShares, FORMAT.shares);
  const shares = `${C}${R.dilutedShares}`, equityValue = `${C}${R.equityValue}`, perShare = `${C}${R.perShare}`;
  const price = `${C}${R.sharePrice}`, appValue = `${C}${R.appValue}`;
  computed(R.perShare, "Value per share", `IF(AND(COUNT(${equityValue},${shares})=2,${shares}>0),${equityValue}/${shares},"N/M")`, FORMAT.perShare(), true);
  single(R.sharePrice, input.quote?.manual ? "Share price (entered by hand)" : "Share price", input.quote?.price ?? null, FORMAT.perShare());
  computed(R.againstPrice, "Value per share against the share price", `IF(COUNT(${perShare})=0,"N/M",IF(${price}="","",IF(AND(COUNT(${price})=1,${price}>0),${perShare}/${price}-1,"N/M")))`, percent);

  // ── Check against the app ─────────────────────────────────────────────────
  const exported = input.inputs.activeCase;
  section(sheet, R.checkSection, "Check", VALUE_COLUMN);
  label(sheet, R.appValue, `Value per share in the app when exported (${CASE_NAME[exported].toLowerCase()} case)`);
  setValue(sheet, `${C}${R.appValue}`, input.results.dcf[exported].impliedSharePrice, { role: "model", numFmt: FORMAT.perShare() });
  label(sheet, R.difference, "This sheet less the app: zero until an input or the case is changed");
  setFormula(sheet, `${C}${R.difference}`, `IF(COUNT(${perShare},${appValue})=2,${perShare}-${appValue},"N/M")`, { role: "model", numFmt: `${FORMAT.perShare()};${FORMAT.perShare().split(";")[0]!.replace("#,##0.00", "0.00")}` });

  return sheet;
}

// ── Tables the app already builds, written as values ────────────────────────

const ROLE_BY_SOURCE: Record<SheetCell["source"]["kind"], CellRole> = {
  reported: "reported",
  document: "reported",
  derived: "derived",
  market: "reported",
  estimated: "estimated",
  input: "input",
  entry: "label",
  // Not exported today: a dated memo's figures stay on the Memo tab. Written as a value if one ever is.
  stored: "label",
  model: "model",
  missing: "missing",
};

interface Table {
  columns: SheetColumn[];
  rows: SheetRow[];
}

/**
 * Writes one of the app's tables as values, from `top` down, and returns the
 * next free row. Labels go in column A and figures from column B.
 */
export function writeTable(sheet: SheetModel, top: number, heading: string, unit: string, table: Table, notes: ExhibitNote[] = []): number {
  let row = top;
  const width = table.columns.length + 1;
  setValue(sheet, `A${row}`, heading, { role: "subtitle", bold: true });
  row += 1;
  setValue(sheet, `A${row}`, unit, { role: "header" });
  table.columns.forEach((column, i) => setValue(sheet, address(i + 2, row), column.label, { role: "header", align: "right" }));
  row += 1;

  for (const entry of table.rows) {
    if (!entry.cells) {
      section(sheet, row, entry.label, width);
      row += 1;
      continue;
    }
    const marks = entry.marks && entry.marks.length > 0 ? ` [${entry.marks.join(", ")}]` : "";
    const isTotal = entry.style === "total";
    label(sheet, row, `${entry.label}${marks}`, {
      bold: isTotal,
      indent: entry.style === "ratio" || entry.style === "indent" ? 1 : 0,
      ruleAbove: isTotal,
    });
    entry.cells.forEach((cell, i) => {
      if (!cell) return;
      const target = address(i + 2, row);
      if (cell.text !== undefined) {
        setValue(sheet, target, cell.text, { role: "label", align: "left", ruleAbove: isTotal });
        return;
      }
      if (cell.value === null) {
        setValue(sheet, target, "—", { role: "missing", align: "right", ruleAbove: isTotal });
        return;
      }
      setValue(sheet, target, cell.value, {
        role: ROLE_BY_SOURCE[cell.source.kind],
        numFmt: formatFor(cell.kind, cell.decimals),
        bold: isTotal,
        ruleAbove: isTotal,
      });
    });
    row += 1;
  }
  for (const note of notes) {
    setValue(sheet, `A${row}`, `[${note.mark}] ${String(note.text)}`, { role: "note", wrap: true });
    row += 1;
  }
  return row + 1;
}

const noEdit = (): void => undefined;

function buildLbo(input: WorkbookInput, withheld?: string): SheetModel {
  const { inputs, defaults, results, company } = input;
  const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const entry = entryFigures(financials, entryOptions(inputs, offerPrice(inputs.deal)));
  const lastFiscalYear = company.annual.incomeStatements.at(-1)?.fiscalYear ?? 0;
  const active = results.lbo[inputs.activeCase];
  const projection = active.ok ? lboProjectionRows(active.output, inputs, lastFiscalYear, noEdit, projectionStart(company)) : null;
  const widest = Math.max(4, (projection?.columns.length ?? 0) + 1);
  const sheet = createSheet(SHEET.lbo, [46, ...new Array<number>(widest).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };

  title(
    sheet,
    `Leveraged buyout: ${company.identity.name}`,
    `${moneyUnit()}. Values as the app computed them for the ${CASE_NAME[inputs.activeCase].toLowerCase()} case; this sheet does not recalculate, except the returns check at its foot.`,
  );
  // Withheld as on the Cover: the returns stay as diagnostics, what a sponsor could pay per share does not.
  let row = 4;
  if (withheld) {
    setValue(sheet, "A3", DIAGNOSTIC_LBO, { role: "header", wrap: true, span: widest + 1 });
    setValue(sheet, `A${row}`, "Valuation withheld. " + withheld + " " + LBO_WITHHELD_NOTE, { role: "note", wrap: true, span: widest + 1 });
    row += 2;
  }
  row = writeTable(sheet, row, "Returns by case", `${moneyUnit()}`, lboSummaryRows(results, { withheld: !!withheld }));
  row = writeTable(sheet, row, "Deal terms", `${moneyUnit()}`, dealRows(inputs, defaults, entry, results.transaction, noEdit));
  row = writeTable(sheet, row, "Sources and uses of funds", "", sourcesAndUsesRows(results.transaction));
  row = writeTable(sheet, row, "Debt package", "", trancheRows(inputs, defaults, results.transaction, noEdit));
  if (projection) row = writeTable(sheet, row, `Cash flow, debt and credit ratios (${CASE_NAME[inputs.activeCase].toLowerCase()} case)`, `${moneyUnit()}`, projection);

  if (active.ok) {
    // The sponsor's cash flows, with the returns recomputed from them by formula.
    const flows = active.output.returns.cashFlows;
    setValue(sheet, `A${row}`, "Returns check", { role: "subtitle", bold: true });
    row += 1;
    setValue(sheet, `A${row}`, `${moneyUnit()}`, { role: "header" });
    flows.forEach((_, i) => setValue(sheet, address(i + 2, row), i === 0 ? "Close" : `Year ${i}`, { role: "header", align: "right" }));
    row += 1;
    label(sheet, row, "Sponsor cash flows");
    flows.forEach((flow, i) => setValue(sheet, address(i + 2, row), flow / 1_000_000, { role: "model", numFmt: FORMAT.millions }));
    const flowsRow = row;
    const last = columnLetter(flows.length + 1);
    row += 1;
    label(sheet, row, "Internal rate of return, from the cash flows", { bold: true });
    if (active.output.returns.grossIrr === null) setValue(sheet, `B${row}`, "N/M", { role: "missing" });
    else {
      // The default +10% guess can fail for steep losses. With no further investments,
      // the annualized exit alone is a lower bound. IRR still uses every cash flow.
      const start = `B${flowsRow}`;
      const exit = `${last}${flowsRow}`;
      const conditions = [`${start}<0`, `${exit}>0`, ...flows.slice(1, -1).map((_, i) => `${address(i + 3, flowsRow)}>=0`)];
      const guess = `IF(AND(${conditions.join(",")}),(${exit}/(-${start}))^(1/${flows.length - 1})-1,0.1)`;
      setFormula(sheet, `B${row}`, `IRR(${start}:${exit},${guess})`, { role: "model", numFmt: FORMAT.percent(1), bold: true });
    }
    row += 1;
    label(sheet, row, "Multiple of money, from the cash flows", { bold: true });
    // Later equity cures increase invested capital, even if a dividend offsets one in the same year.
    const cells = flows.map((_, index) => address(index + 2, flowsRow));
    const offset = active.output.returns.sponsorEquityInvested - flows.reduce((sum, flow) => sum + Math.max(-flow, 0), 0);
    const sameYear = offset > 0.01 ? `,${offset / 1e6}` : "";
    const paid = `SUM(${cells.map((cell) => `MAX(0,-${cell})`).join(",")}${sameYear})`;
    const received = `SUM(${cells.map((cell) => `MAX(0,${cell})`).join(",")}${sameYear})`;
    setFormula(sheet, `B${row}`, `IF(${paid}>0,${received}/${paid},"N/M")`, { role: "model", numFmt: FORMAT.multiple(2), bold: true });
    row += 2;
  } else {
    setValue(sheet, `A${row}`, `The buyout could not be computed: ${active.error}`, { role: "note", wrap: true });
    row += 2;
  }

  const sponsor = results.sponsorPrice[inputs.activeCase];
  if (!withheld && sponsor.reason === null) {
    label(sheet, row, `What a sponsor could pay per share for a ${SPONSOR_RETURN_BAND.minimum * 100}% yearly return`);
    setValue(sheet, `B${row}`, sponsor.atMinimumReturn, { role: "model", numFmt: FORMAT.perShare() });
    row += 1;
    label(sheet, row, `What a sponsor could pay per share for a ${SPONSOR_RETURN_BAND.demanding * 100}% yearly return`);
    setValue(sheet, `B${row}`, sponsor.atDemandingReturn ?? "N/M", { role: sponsor.atDemandingReturn === null ? "missing" : "model", numFmt: FORMAT.perShare() });
  }
  for (const note of [...(withheld ? [] : [sponsor.reason, sponsor.demandingReason, sponsor.tooLarge]), ...(active.ok ? active.output.diagnostics.warnings : [])]) {
    if (note) setValue(sheet, `A${++row}`, note, { role: "note", wrap: true });
  }
  return sheet;
}

function buildComps(input: WorkbookInput, headline: Headline, withheld?: string): SheetModel {
  const { comps, subject, inputs, quote } = input;
  const linked = comps.peers.length > 0;
  const sheet = createSheet(SHEET.comps, linked ? [46, 18, 18, 21, 18, 27, 20, 17] : [46, 13, 13, 15, 13, 13, 13, 13]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Trading comparables: ${subject.name}`, linked
    ? `${dollarsBeside(subject.name)}. Edit quotes in blue. At least ${MINIMUM_PEERS} eligible peers are required for each valuation.`
    : `${dollarsBeside(subject.name)}. Values as the app computed them; blue share prices were entered by hand.`);

  let row = 4;
  const implied = compsImpliedTable(comps.result, comps.subject);
  // Withheld as on the Cover: the peers, their multiples and statistics stay live; nothing applies them to this company.
  if (withheld) {
    setValue(sheet, "A3", DIAGNOSTIC_COMPS, { role: "header", wrap: true, span: 8 });
    setValue(sheet, `A${row}`, "Valuation withheld. " + withheld + " The peers' multiples are for reference and are not applied to this company's figures.", { role: "note", wrap: true, span: 8 });
    row += 2;
  } else if (implied.rows.length > 0) {
    row = writeTable(sheet, row, "Value implied by the peers' multiples", "Valuation bridge", implied);
  } else {
    setValue(sheet, `A${row}`, comps.peers.length === 0 ? "No peers were chosen when this was exported." : "No applicable valuation at export. See the eligibility notes below.", { role: "note" });
    row += 2;
  }
  for (const note of withheld ? [] : comps.result.notes) {
    setValue(sheet, `A${row}`, linked ? `At export — ${note}` : note, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;
  const peers = peerTable(comps, inputs, comps.subject, quote?.price ?? null, noEdit);
  const firstPeer = row + 2;
  row = writeTable(sheet, row, "Peers, their value and their multiples", dollarsBeside(subject.name), peers);
  if (!linked) {
    // The DCF share input points here even if every peer has been removed.
    const estimate = shareEstimateNote(subject.unitsIncome);
    if (estimate) setValue(sheet, `A${row}`, estimate, { role: "note", wrap: true, span: 8 });
    return sheet;
  }

  const figures = peerFiguresTable(comps, comps.subject);
  const firstFigure = row + 2;
  const basis = inputs.ebitdaBeforeStockComp ? "before stock compensation where available" : "after stock compensation";
  row = writeTable(sheet, row, `Financial inputs by reporting period. Adjusted EBITDA ${basis}.`, dollarsBeside(subject.name), figures);

  // Resolve the table positions by key. Loss-making subjects, for example, have
  // no P/E block. Omitting that block shifts every subsequent row.
  function byKey(table: Table, first: number, key: string): number {
    const index = table.rows.findIndex((r) => r.key === key);
    if (index < 0) throw new Error(`Missing row in Comps: ${key}`);
    return first + index;
  }
  const valueRow = (key: string) => byKey(implied, 6, key);
  const peerRow = (key: string) => byKey(peers, firstPeer, key);
  const own = byKey(figures, firstFigure, "figures-subject");
  const denominator: Record<MultipleKind, string> = { evRevenue: "B", evEbitda: "C", evEbit: "D", priceEarnings: "E" };
  const column = (kind: MultipleKind) => columnLetter(2 + peers.columns.findIndex((c) => c.key === kind));
  const multiple = FORMAT.multiple(4);
  const formula = (ref: string, expression: string, numFmt: string) =>
    setFormula(sheet, ref, expression, { ...sheet.cells.get(ref)?.style, role: "model", numFmt, align: "right" });

  if (inputs.ebitdaBeforeStockComp) {
    sheet.widths[7] = 25;
    sheet.widths[8] = 25;
    setValue(sheet, `H${firstFigure - 1}`, "EBITDA after stock comp", { role: "header", align: "right" });
    setValue(sheet, `I${firstFigure - 1}`, "Stock comp add-back", { role: "header", align: "right" });
  }

  const linkIssuer = (at: number, source: number, issuer: CompsFigures) => {
    if (inputs.ebitdaBeforeStockComp) {
      const base = issuer.ebitdaAfterStockComp;
      const addBack = issuer.stockCompensation;
      const style = { numFmt: FORMAT.millions, align: "right" as const };
      setValue(sheet, `H${source}`, base == null ? "—" : base / 1e6, { ...style, role: base == null ? "missing" : issuer.sources?.ebitda.kind === "estimated" ? "estimated" : "derived" });
      setValue(sheet, `I${source}`, addBack == null ? "Unavailable" : Math.max(0, addBack) / 1e6, { ...style, role: addBack == null ? "missing" : "reported" });
      // With no disclosed add-back the app keeps EBITDA after stock compensation.
      formula(`C${source}`, `IF(COUNT(H${source})=1,IF(COUNT(I${source})=1,H${source}+I${source},H${source}),"N/M")`, FORMAT.millions);
    }
    const shares = `G${source}`, claims = `F${source}`;
    formula(`C${at}`, `IF(AND(COUNT(B${at},${shares})=2,B${at}>0,${shares}>0),B${at}*${shares},"N/M")`, FORMAT.millions);
    formula(`D${at}`, `IF(COUNT(C${at},${claims})=2,C${at}+${claims},"N/M")`, FORMAT.millions);
    for (const kind of MULTIPLE_KINDS) {
      const top = (kind === "priceEarnings" ? "C" : "D") + at;
      const base = denominator[kind] + source;
      formula(column(kind) + at, `IF(AND(COUNT(${top},${base})=2,${top}>0,${base}>0),${top}/${base},"N/M")`, multiple);
    }
  };
  for (const [i, peer] of comps.peers.entries()) {
    const ref = `B${firstPeer + i}`;
    setValue(sheet, ref, sheet.cells.get(ref)?.value ?? "—", { role: "input", numFmt: '"$"#,##0.0000', align: "right" });
    linkIssuer(firstPeer + i, firstFigure + i, peer);
  }
  const priceRef = onSheet(SHEET.cover, coverPriceCell(headline, withheld));
  formula(`B${peerRow("subject")}`, `IF(COUNT(${priceRef})=1,${priceRef},"N/M")`, FORMAT.perShare());
  linkIssuer(peerRow("subject"), own, comps.subject);

  const countRow = row++;
  label(sheet, countRow, "Eligible peers by multiple", { bold: true });
  const stats = ["lowerQuartile", "median", "upperQuartile", "mean"];
  for (const kind of MULTIPLE_KINDS) {
    const col = column(kind);
    const range = `${col}${firstPeer}:${col}${firstPeer + comps.peers.length - 1}`;
    const count = col + countRow;
    formula(count, `COUNT(${range})`, "0");
    const expressions = [`QUARTILE(${range},1)`, `MEDIAN(${range})`, `QUARTILE(${range},3)`, `SUM(${range})/${count}`];
    stats.forEach((key, i) => formula(col + peerRow("stat-" + key), `IF(${count}>0,${expressions[i]},"N/M")`, multiple));
  }

  if (withheld) return sourceInputs(sheet, row, comps, firstPeer, figures.notes);
  section(sheet, ++row, "Reconciliation with the app at export", 4);
  ["Per share at the median", "App at export", "Current", "Difference"].forEach((name, i) =>
    setValue(sheet, address(i + 1, row + 1), name, { role: "header", align: i ? "right" : "left" }));
  row += 2;
  for (const { kind, mid } of comps.result.implied) {
    const col = column(kind);
    const base = "$" + denominator[kind] + "$" + own;
    const claims = "$F$" + own, shares = "$G$" + own;
    const earnings = kind === "priceEarnings";
    for (const [i, target] of ["B", "C", "D"].entries()) {
      const applied = target + valueRow(kind + "-multiple");
      const equity = target + valueRow(kind + "-equity");
      const result = target + valueRow(kind + "-perShare");
      const stat = col + peerRow("stat-" + stats[i]);
      formula(applied, `IF(${col}${countRow}>=${MINIMUM_PEERS},${stat},"N/M")`, multiple);
      const product = `IF(AND(COUNT(${applied},${base})=2,${base}>0),${applied}*${base},"N/M")`;
      if (earnings) formula(equity, product, FORMAT.millions);
      else {
        const ev = target + valueRow(kind + "-ev");
        formula(ev, product, FORMAT.millions);
        formula(equity, `IF(COUNT(${ev},${claims})=2,${ev}-${claims},"N/M")`, FORMAT.millions);
      }
      formula(result, `IF(AND(COUNT(${equity},${shares})=2,${shares}>0),${equity}/${shares},"N/M")`, FORMAT.perShare());
    }
    label(sheet, row, MULTIPLE_LABEL[kind]);
    setValue(sheet, `B${row}`, mid.perShare ?? "N/M", { role: "model", numFmt: FORMAT.perShare(), align: "right" });
    formula(`C${row}`, "C" + valueRow(kind + "-perShare"), FORMAT.perShare());
    formula(`D${row}`, `IF(COUNT(B${row}:C${row})=2,IF(ABS(C${row}-B${row})<0.00000001,0,C${row}-B${row}),"N/M")`, FORMAT.perShare());
    row++;
  }
  if (headline.lead === "comps" && headline.value !== null) {
    label(sheet, 3, "Headline per share at the peer median", { bold: true });
    formula("B3", "C" + valueRow(headline.multiple + "-perShare"), FORMAT.perShare());
  }
  return sourceInputs(sheet, row, comps, firstPeer, figures.notes);
}

/**
 * The original peer prices beside the editable ones, and how to read the sheet. The notes the financial inputs' marks
 * point to come last, below every formula, so a marked row moves no cell any formula reads.
 */
function sourceInputs(sheet: SheetModel, row: number, comps: WorkbookInput["comps"], firstPeer: number, notes: ExhibitNote[] = []): SheetModel {
  section(sheet, ++row, "Source inputs at export", 5);
  row++;
  ["Peer", "Period", "Original price", "Quote date", "Source"].forEach((name, i) =>
    setValue(sheet, address(i + 1, row), name, { role: "header", align: i === 2 ? "right" : i === 3 ? "center" : "left" }));
  for (const [i, peer] of comps.peers.entries()) {
    label(sheet, ++row, peer.ticker);
    setValue(sheet, `B${row}`, peer.period, { role: "note" });
    const saved = sheet.cells.get(`B${firstPeer + i}`)?.value;
    setValue(sheet, `C${row}`, saved ?? "—", { role: "model", numFmt: FORMAT.usdPerShare, align: "right" });
    const market = peer.price !== null && peer.price > 0;
    setValue(sheet, `D${row}`, market ? peer.priceAsOf ?? "Unknown" : "—", { role: "note", align: "center" });
    setValue(sheet, `E${row}`, market ? peer.priceSource ?? "Unknown" : typeof saved === "number" ? "Manual" : "Unavailable", { role: "note" });
  }
  setValue(sheet, `A${row + 1}`, "Peer inputs use the saved or loaded comparables for each stated period. Differences below 0.00000001 per share display as zero.", { role: "note" });
  setValue(sheet, `A${row + 2}`, "Prices drive equity market value. Shares and net claims stay at their exported levels unless edited directly.", { role: "note" });
  setValue(sheet, `A${row + 3}`, "N/M indicates missing inputs, a nonpositive multiple component or too few observations. Valuation methods are fixed at export.", { role: "note" });
  notes.forEach((note, i) => setValue(sheet, `A${row + 4 + i}`, `[${note.mark}] ${String(note.text)}`, { role: "note", wrap: true, span: 8 }));
  return sheet;
}

function buildPrecedents(input: WorkbookInput, withheld?: string): SheetModel {
  const { precedents, subject, inputs } = input;
  const sheet = createSheet(SHEET.precedents, [48, 16, 28, 16, 16, 14, 16, 16, 14, 18, 20, 48, 48]);
  sheet.frozen = { rows: 0, columns: 1 };
  const sample = inputs.deals.some((deal) => deal.sample);
  title(
    sheet,
    `Precedent transactions: ${subject.name}`,
    sample
      ? "SAMPLE DEALS: invented illustrations, not real transactions. They show how the method works and say nothing about this company."
      : `${dollarsBeside(subject.name)}. Announcement terms for completed library acquisitions and any separate analyst entries.`,
  );

  let row = 4;
  const implied = precedentsImpliedTable(precedents);
  // Withheld as on the Cover: the deals stay, what they imply for this company does not.
  if (withheld) {
    setValue(sheet, "A3", DIAGNOSTIC_PRECEDENTS, { role: "header", wrap: true, span: 6 });
    setValue(sheet, `A${row}`, "Valuation withheld. " + withheld + " The deals are for reference and are not applied to this company's figures.", { role: "note", wrap: true, span: 6 });
    row += 2;
  } else if (implied.rows.length > 0) {
    row = writeTable(sheet, row, "Value implied by the deals", "", implied);
  } else {
    setValue(sheet, `A${row}`, inputs.deals.length === 0 ? "No deals were entered when this was exported." : "Too few deals state the figures a method needs.", { role: "note" });
    row += 2;
  }
  for (const note of withheld ? [] : precedents.notes) {
    setValue(sheet, `A${row}`, note, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;
  if (inputs.deals.length > 0) {
    const table = dealTable(precedents, noEdit);
    const byId = new Map(precedents.deals.map((deal) => [deal.id, deal]));
    writeTable(sheet, row, "Deals", "$ in millions", {
      columns: [
        ...table.columns,
        { key: "event", label: "Outcome date" },
        { key: "evidence", label: "Outcome source" },
        { key: "terms", label: "Terms and sources" },
      ],
      rows: table.rows.map((entry) => {
        const deal = byId.get(entry.key);
        if (!deal || !entry.cells) return entry;
        const event = deal.outcome;
        const evidence = (text?: string): SheetCell => ({
          text: text ?? "—", value: null, kind: "number", source: { kind: "entry", note: text ?? "Unavailable" },
        });
        return { ...entry, cells: [
          ...entry.cells,
          evidence(event?.date ? `${event.reported ? "By " : ""}${event.date}` : undefined),
          evidence(event?.source),
          evidence(deal.source),
        ] };
      }),
    });
  }
  return sheet;
}

/** Append the cash reconciliation after the statement and footnotes, keeping all existing row addresses. */
export function writeStatement(sheet: SheetModel, top: number, heading: string, company: CompanyFinancials, table: Table, notes: ExhibitNote[]): number {
  let row = writeTable(sheet, top, heading, moneyUnit(), table, notes);
  if (heading !== "Cash flow statement") return row;

  const lines = ["operatingCashFlow", "investingCashFlow", "financingCashFlow", "netChangeInCash"]
    .map(key => table.rows.findIndex(entry => entry.key === key));
  const note = (text: string) => setValue(sheet, `A${row++}`, text, { role: "note", wrap: true });
  if (lines.includes(-1)) {
    note("Cash reconciliation unavailable. One or more activity totals or the net change in cash are missing.");
    return row + 1;
  }

  // The terminal's verified components belong to a specific annual statement.
  // Never apply them to a derived LTM, a different accession or a partial statement.
  const evidence = table.columns.map((column, i) => {
    const cf = company.annual.cashFlowStatements[i];
    if (company.currency !== "USD" || company.report || cf?.period !== "FY" || column.key !== `FY-${cf.date}`) return;
    const ref = cashReference(company, cf);
    if (!ref || !ref.url.startsWith(filingUrl(company.identity.cik, ref.accession))) return;
    const source = table.rows[lines[3]!]!.cells?.[i]?.source;
    if (source?.kind !== "reported" || !source.start) return;
    const matches = lines.every(index => {
      const cell = table.rows[index]!.cells?.[i];
      const s = cell?.source;
      return Number.isFinite(cell?.value) && s?.kind === "reported" && s.form === "10-K" &&
        s.accession === ref.accession && ref.url.startsWith(s.url) && s.start === source.start && s.end === ref.date;
    });
    return matches ? ref : undefined;
  });

  section(sheet, row, "Cash reconciliation", table.columns.length + 1);
  table.columns.forEach((column, i) => setValue(sheet, address(i + 2, row), column.label, { role: "section", align: "right" }));
  const total = ++row;
  label(sheet, total, "Operating + investing + financing");
  const components = [
    { label: "Exchange rate effects", values: evidence.map(ref => ref?.exchange) },
    { label: "Discontinued operations", values: evidence.map(ref => ref?.discontinued) },
  ].filter(component => component.values.some(value => value !== undefined));
  for (const component of components) label(sheet, ++row, component.label);
  const change = ++row;
  label(sheet, change, "Net change per statement");
  const remaining = ++row;
  label(sheet, remaining, "Unexplained difference", { bold: true, ruleAbove: true });

  const numFmt = FORMAT.number(3);
  table.columns.forEach((_, i) => {
    const at = (r: number) => address(i + 2, r);
    const inputs = lines.map(index => at(top + 2 + index));
    const net = inputs.pop()!;
    const formula = (r: number, refs: string[], expression: string) =>
      setFormula(sheet, at(r), `IF(COUNT(${refs.join(",")})=${refs.length},${expression},"N/M")`,
        { role: "model", numFmt, bold: r === remaining, ruleAbove: r === remaining });
    formula(total, inputs, `SUM(${inputs.join(",")})`);
    const terms = [at(total)];
    components.forEach(({ values }, j) => {
      const target = at(total + j + 1);
      const value = values[i];
      if (value === undefined || (Array.isArray(value) && !value.length)) setValue(sheet, target, "—", { role: "missing", align: "right" });
      else {
        if (Array.isArray(value)) setFormula(sheet, target, `SUM(${value.join(",")})`, { role: "model", numFmt });
        else setValue(sheet, target, value, { role: "reported", numFmt });
        terms.push(target);
      }
    });
    formula(change, [net], net);
    const gap = `${at(change)}-${terms.join("-")}`;
    // Values are in millions. Match the terminal's one-unit tolerance for floating point arithmetic.
    formula(remaining, [at(change), ...terms], `IF(ABS(${gap})<0.000001,0,${gap})`);
  });
  row++;
  note("The difference is the net change less the activities and any verified items shown. N/M means a required amount is missing.");
  if (components.length) note("A dash means no separate amount was verified for that period.");
  for (const ref of evidence) {
    if (ref) note(`${ref.ticker} · ${ref.date} · 10-K statement of cash flows · ${ref.accession} · ${ref.url}`);
  }
  return row + 1;
}

function buildFinancials(input: WorkbookInput): SheetModel {
  const { company } = input;
  const caveats = caveatsFor(company, input.fieldNotes);
  const tables = statementTables(company, "annual", caveats);
  const sheet = createSheet(SHEET.financials, [46, ...new Array<number>(tables.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(
    sheet,
    `Financial statements: ${company.identity.name}`,
    `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings, black italic with a note is an estimate.`,
  );

  let row = 4;
  for (const [heading, rows] of [
    ["Income statement", tables.income],
    ["Balance sheet", tables.balance],
    ["Cash flow statement", tables.cashFlow],
  ] as const) {
    const marked = annotate([rows], caveats);
    row = writeStatement(sheet, row, heading, company, { columns: tables.columns, rows: marked.tables[0]! }, marked.notes);
    if (heading === "Income statement") {
      const bridge = ebitdaAdjustmentRows(toHistoricalFinancials(company), input.inputs, input.defaults, noEdit);
      row = writeTable(sheet, row, "Reported to adjusted EBITDA, last twelve months", `${moneyUnit()}`, { columns: bridge.columns, rows: bridge.rows });
    }
  }
  return sheet;
}

/**
 * The three statements on one sheet, without the operating EBITDA bridge: for a bank's, insurer's, REIT's or
 * sum-of-the-parts company's workbook (export/kinds/<kind>.ts), which adds its own sheets beside it. A kind passes the
 * lines its statements show, as its Financials tab does (statementTables), and says in words what it leaves out.
 */
export function buildStatementsSheet(company: WorkbookInput["company"], name: string = SHEET.financials, lines?: StatementLines, leftOut?: string): SheetModel {
  const caveats = caveatsFor(company, []);
  const tables = statementTables(company, "annual", caveats, lines);
  const sheet = createSheet(name, [46, ...new Array<number>(tables.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Financial statements: ${company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings.${leftOut ? ` Left out: ${leftOut}.` : ""}`);
  let row = 4;
  for (const [heading, rows] of [
    ["Income statement", tables.income],
    ["Balance sheet", tables.balance],
    ["Cash flow statement", tables.cashFlow],
  ] as const) {
    const marked = annotate([rows], caveats);
    row = writeStatement(sheet, row, heading, company, { columns: tables.columns, rows: marked.tables[0]! }, marked.notes);
  }
  return sheet;
}

// ── Cover and notes ─────────────────────────────────────────────────────────

/** The Cover cell holding the share price. A headline row from the comparables sits above it only when a value is shown. */
function coverPriceCell(headline: Headline, withheld?: string): string {
  return withheld || headline.lead === "dcf" ? "B13" : "B14";
}

function buildCover(input: WorkbookInput, headline: Headline, withheld?: string): SheetModel {
  const { company, inputs, results, quote } = input;
  const sheet = createSheet(SHEET.cover, [52, 16, 16, 16]);
  const { identity } = company;

  title(sheet, `${identity.name} (${identity.ticker})`, `${input.appName} · exported ${input.generatedOn} · ${moneyUnit()} unless stated`);

  let row = 4;
  // A carried issuer's cover opens on its flag: why it is not updated and the date its values are from (carried.ts).
  const carried = input.lens?.filingHold && carriedFrom(input.lens.filingHold) ? input.lens.filingHold : undefined;
  if (withheld) setValue(sheet, "A3", carried ? holdNote(carried) : "Valuation withheld. " + withheld, { role: "header", wrap: true, span: 4 });
  section(sheet, row, "Value per share", 4);
  VALUATION_CASES.forEach((c, i) => setValue(sheet, address(i + 2, row), CASE_NAME[c], { role: "section", align: "right" }));
  row += 1;
  label(sheet, row, "Discounted cash flow, as exported", { bold: true });
  const summary = (i: number, value: number | string | null, style: CellStyle) =>
    withheld ? setValue(sheet, address(i + 2, row), carried ? "Not rebuilt" : "Withheld", { role: "missing", align: "right", bold: true })
      : setValue(sheet, address(i + 2, row), value, style);
  VALUATION_CASES.forEach((c, i) => summary(i, results.dcf[c].impliedSharePrice, { role: "model", numFmt: FORMAT.perShare(), bold: true }));
  row += 1;
  label(sheet, row, `What a sponsor could pay for a ${SPONSOR_RETURN_BAND.minimum * 100}% yearly return`);
  VALUATION_CASES.forEach((c, i) => {
    const price = results.sponsorPrice[c];
    summary(i, price.reason === null ? price.atMinimumReturn : "—", { role: price.reason === null ? "model" : "missing", numFmt: FORMAT.perShare(), align: "right" });
  });
  row += 1;
  label(sheet, row, `What a sponsor could pay for a ${SPONSOR_RETURN_BAND.demanding * 100}% yearly return`);
  VALUATION_CASES.forEach((c, i) => {
    const price = results.sponsorPrice[c];
    summary(i, price.atDemandingReturn ?? "—", { role: price.atDemandingReturn === null ? "missing" : "model", numFmt: FORMAT.perShare(), align: "right" });
  });
  row += 1;
  label(sheet, row, "Buyout return to the sponsor, on the deal terms in the LBO sheet");
  VALUATION_CASES.forEach((c, i) => {
    const result = results.lbo[c];
    const irr = result.ok ? result.output.returns.grossIrr : null;
    summary(i, irr ?? "—", { role: irr === null ? "missing" : "model", numFmt: FORMAT.percent(1), align: "right" });
  });
  row += 2;

  section(sheet, row, "Live in this workbook", 4);
  row += 1;
  label(sheet, row, "Case selected on the Assumptions sheet");
  setFormula(sheet, `B${row}`, onSheet(SHEET.assumptions, `${C}${ASSUMPTION_ROW.case}`), { role: "model", align: "right" });
  row += 1;
  if (!withheld && headline.lead !== "dcf") {
    const method = headline.multiple === "priceEarnings" ? "peer P/E" : "peer EV / EBITDA";
    label(sheet, row, headline.lead === "none" ? "Headline unavailable" : `Headline per share from ${method}`, { bold: true });
    if (headline.value === null) setValue(sheet, `B${row}`, "N/M", { role: "missing" });
    else setFormula(sheet, `B${row}`, onSheet(SHEET.comps, "B3"), { role: "model", numFmt: FORMAT.perShare(), bold: true });
    row += 1;
  }
  label(sheet, row, "DCF value per share, recalculated", { bold: true });
  if (withheld) setValue(sheet, `B${row}`, carried ? "Not rebuilt" : "Withheld", { role: "missing", bold: true, align: "right" });
  else setFormula(sheet, `B${row}`, onSheet(SHEET.dcf, `${C}${DCF_ROW.perShare}`), { role: "model", numFmt: FORMAT.perShare(), bold: true });
  row += 1;
  if (`B${row}` !== coverPriceCell(headline, withheld)) throw new Error(`The Cover share price moved to B${row}`);
  label(sheet, row, carried ? "Share price, " + day(carriedFrom(carried)!.asOf) + " close" : quote?.manual ? "Share price (entered by hand)" : "Share price");
  setValue(sheet, `B${row}`, quote?.price ?? "—", { role: quote ? "input" : "missing", numFmt: FORMAT.perShare(), align: "right" });
  row += 2;
  // An earnings release routed to the filed statements: cited, as on the page, below the figures it does not change.
  const releases = input.lens?.filingHold ? [] : input.lens?.filedReleases ?? [];
  for (const release of releases) {
    setValue(sheet, `A${row}`, releaseNote(release, statementBasis(company)) + " " + filingLink(release.event), { role: "note", wrap: true, span: 4 });
    row += 1;
  }
  if (releases.length) row += 1;

  section(sheet, row, "How figures are marked", 4);
  row += 1;
  const key: [CellRole, string][] = [
    ["input", "An assumption you can change"],
    ["reported", company.report ? "Read from the uploaded report" : "Read from an SEC filing"],
    ["derived", company.report ? "Derived from figures in the report" : "Derived from the filings"],
    ["estimated", company.report ? "Estimated: not stated in the report; see the note beside it" : "Estimated: not stated in the filings; see the note beside it"],
    ["model", "Computed, by a formula here or by the app"],
  ];
  for (const [role, meaning] of key) {
    setValue(sheet, `A${row}`, meaning, { role: "label" });
    // A number, not text, so Excel does not flag the sample as a number stored as text.
    setValue(sheet, `B${row}`, 1234, { role, numFmt: FORMAT.millions });
    row += 1;
  }
  row += 1;

  section(sheet, row, "Sheets", 4);
  row += 1;
  const hold = input.lens?.filingHold;
  const sheets: [string, string][] = hold ? [
    [SHEET.assumptions, "Operating assumptions for every model, and the case. Inputs."],
    [SHEET.financials, "Five fiscal years and the last twelve months, from SEC filings. Values."],
    [SHEET.notes, contained(hold) ? "Sources, why the valuation is withheld, and what to know about this company's data."
      : "Sources, the filing awaiting review, and what to know about this company's data."],
  ] : [
    [SHEET.assumptions, "Operating assumptions for every model, and the case. Inputs."],
    [SHEET.dcf, "The discounted cash flow, in formulas. Recalculates."],
    [SHEET.lbo, `The leveraged buyout as the app computed it for the ${CASE_NAME[inputs.activeCase].toLowerCase()} case. Values.${withheld ? " Returns as diagnostics at an assumed entry price; no target-return price." : ""}`],
    [SHEET.comps, withheld
      ? "Trading comparables: the peers and their multiples, for reference. Nothing is applied to this company."
      : input.comps.peers.length ? "Peer prices, trading multiples and implied values recalculate. See the reconciliation below the inputs." : "Trading comparables: the peers, their multiples and what they imply. Values."],
    [SHEET.precedents, withheld ? "Precedent transactions: the deals entered, for reference. Nothing is applied to this company." : "Precedent transactions: the deals entered and what they imply. Values."],
    [SHEET.financials, company.report ? "The fiscal years in the uploaded report. Values." : "Five fiscal years and the last twelve months, from SEC filings. Values."],
    [SHEET.notes, "Sources, and what to know about this company's data."],
  ];
  for (const [name, purpose] of sheets) {
    setValue(sheet, `A${row}`, `${name}: ${purpose}`, { role: "label" });
    row += 1;
  }
  if (hold) {
    setValue(sheet, `A${row}`, heldSheetsNote(hold), { role: "note", wrap: true, span: 4 });
    row += 1;
  }
  row += 1;
  setValue(sheet, `A${row}`, "Educational tool. Not investment advice.", { role: "note", bold: true });
  return sheet;
}

/** Why a held issuer's workbook has no valuation sheets: the words on its cover and in its notes. */
export const HELD_SHEETS_NOTE =
  "The valuation sheets are left out while the valuation is withheld pending SEC review: no current value per share, range or implied price is exported until a reviewer records a decision or a saved 10-Q or 10-K covers a period ending on or after the filing.";
/** The same for any hold: a contained issuer's (plan P4) names the model review and the rule that ends it. */
export function heldSheetsNote(hold: FilingHold): string {
  const from = carriedFrom(hold);
  // Carried (carried.ts): the sheets would recompute the value on this week's rates, betas and peers, which no release published.
  if (from) return "The valuation sheets are left out while the company is not updated: they would combine the " + day(from.asOf) +
    " statements and price with this week's rates, betas and peers. The value published " + day(from.asOf) + " is in the notes. " + holdExpiry(hold);
  if (!contained(hold) && !hold.carry) return HELD_SHEETS_NOTE;
  return "The valuation sheets are left out while the valuation is withheld pending " + heldFor(hold) +
    ": no current value per share, range or implied price is exported. " + holdExpiry(hold);
}
/** A hold's lines for a workbook's notes: the value last published, each filing awaiting review and each failed check. */
export function heldLines(hold: FilingHold): string[] {
  const from = carriedFrom(hold);
  return [
    (from ? carriedAsOf(from) + " " : "") + heldValuation(hold.held),
    ...(hold.carry?.reasons ?? []).map(reason => "Not updated: " + carryReasonText(reason)),
    ...hold.events.map(({ event }) => "Awaiting review: " + filingLabel(event) + " " + filingLink(event)),
    ...modelChecks(hold).map(check => "Model review: " + containmentText(check)),
    heldSheetsNote(hold),
  ];
}

function buildNotes(input: WorkbookInput): SheetModel {
  const { company, quote } = input;
  const sheet = createSheet(SHEET.notes, [34, 16, 16, 70]);
  title(sheet, "Sources and notes", `${company.identity.name} (${company.identity.ticker})`);

  let row = 4;
  section(sheet, row, "Sources", 4);
  row += 1;
  const retrieved = company.source.retrievedAt.slice(0, 10);
  const lines: [string, string][] = [
    [
      "Financial statements",
      company.report
        ? `Read by AI from the uploaded report ${company.report.fileName}, ${retrieved}. DeepValue checked each figure against the text. See the Financials sheet for page references.`
        : `Company filings on SEC EDGAR, ${input.savedData ? "saved" : "retrieved"} ${retrieved}. CIK ${company.identity.cik}.`,
    ],
    ["Share price", quote ? (quote.manual ? "Entered by hand." : `${quote.source}, ${quote.asOf}.`) : "None available."],
    ...(input.marketSources ?? []),
  ];
  for (const [what, where] of lines) {
    setValue(sheet, `A${row}`, what, { role: "label" });
    setValue(sheet, `D${row}`, where, { role: "note", wrap: true });
    row += 1;
  }
  for (const reference of input.referenceNotes) {
    setValue(sheet, `A${row}`, reference.label, { role: "label" });
    setValue(sheet, `B${row}`, reference.value, { role: "reported", numFmt: reference.label.toLowerCase().includes("beta") ? "0.00" : reference.label.includes("EV / EBITDA") ? FORMAT.multiple(1) : FORMAT.percent(2) });
    setValue(sheet, `C${row}`, reference.asOf, { role: "note", align: "right" });
    setValue(sheet, `D${row}`, `${reference.source}. ${reference.url}`, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;

  const things = [
    ...company.warnings.filter((warning) => !warning.code.endsWith("-not-possible")).map((warning) => warning.message),
    ...(input.inputs.dcf.strategicBasis ? [input.inputs.dcf.shareBasis] : []),
    ...(input.defaults.deal.sizingNote ? [input.defaults.deal.sizingNote] : []),
    ...input.notes,
  ];
  section(sheet, row, "What to know about this company's data", 4);
  row += 1;
  if (things.length === 0) {
    setValue(sheet, `A${row}`, "The filings supplied every line the models need.", { role: "note" });
    row += 1;
  }
  for (const thing of things) {
    setValue(sheet, `A${row}`, thing, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;

  const hold = input.lens?.filingHold;
  if (hold) {
    section(sheet, row, holdTitle(hold), 4);
    row += 1;
    for (const line of heldLines(hold)) {
      setValue(sheet, `A${row}`, line, { role: "note", wrap: true, span: 4 });
      row += 1;
    }
    row += 1;
  }

  section(sheet, row, "Method", 4);
  row += 1;
  const method = hold ? [
    "The Assumptions sheet holds the starting inputs and the Financials sheet the filed statements, as values.",
    "Educational tool. Not investment advice.",
  ] : [
    "The DCF sheet is written in formulas that mirror the app's model. The Check block at its foot compares it with the app's own result at export.",
    "The LBO sheet holds values. Its debt schedule solves interest and early repayment together, which a spreadsheet can only do with iterative calculation on.",
    "A side case moves revenue growth by the step on the Assumptions sheet, and the EBITDA margin by the margin step through the largest cost line. The LBO's side cases also move the exit multiple one turn.",
    "Educational tool. Not investment advice.",
  ];
  for (const line of method) {
    setValue(sheet, `A${row}`, line, { role: "note", wrap: true });
    row += 1;
  }
  return sheet;
}

// ── The workbook ────────────────────────────────────────────────────────────

/** The export for one company, with every formula evaluated. */
export function buildWorkbook(input: WorkbookInput): WorkbookModel {
  // Labels and per-share formats are in the currency the company reports in.
  setDisplayCurrency(input.company.currency);
  const years = input.inputs.shared.projectionYears;
  const lastFiscalYear = input.company.annual.incomeStatements.at(-1)?.fiscalYear ?? 0;
  const startsAt = projectionStart(input.company);
  const yearLabels = Array.from({ length: years }, (_, i) => projectionYearLabel(i, lastFiscalYear, startsAt));
  const baseRevenue = projectionBaseRevenue(input.results.dcfHistoricals);

  const { headline } = headlineOn(input.lens, {
    financials: adjustedFinancials(toHistoricalFinancials(input.company), input.inputs.ebitdaAdjustments),
    results: input.results, comps: input.comps, subject: input.subject,
    price: input.quote?.price ?? null, investmentsAsCash: input.inputs.investmentsAsCash,
  });
  const withheld = valuationNotice(input.company, input.lens, headline.lead, headline.value);
  // Held for an unresolved SEC filing: the cover, the inputs, the filed statements and the notes. No sheet computes a
  // value per share, so none can appear as a value, a formula or a cached result.
  if (input.lens?.filingHold) return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [buildCover(input, headline, withheld), buildAssumptions(input, years, yearLabels, baseRevenue), buildFinancials(input), buildNotes(input)],
  });
  return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [
      buildCover(input, headline, withheld),
      buildAssumptions(input, years, yearLabels, baseRevenue),
      buildDcf(input, years, yearLabels, withheld),
      buildLbo(input, withheld),
      buildComps(input, headline, withheld),
      buildPrecedents(input, withheld),
      buildFinancials(input),
      buildNotes(input),
    ],
  });
}

/** A file name for the export: the ticker and the date. */
export const workbookFileName = (input: Pick<WorkbookInput, "company" | "generatedOn">): string =>
  `${input.company.identity.ticker}-valuation-${input.generatedOn}.xlsx`;
