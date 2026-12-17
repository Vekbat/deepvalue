// =============================================================================
// THE PARTS WORKBOOK
// A sum-of-the-parts company's export: the parts written as live formulas that
// read their blue inputs (change a multiple, a haircut, a tax rate or whether
// a part is counted in Excel and the value moves, as it does in the app), the
// bridge to equity per share, the multiple the price implies, and a check
// against the app's own value at export; then the segments and their
// reconciliation, the comps, the fee business LBO or the holdings, the three
// statements, and the notes. The formulas mirror engines/parts/value.ts line
// for line; a test evaluates them and compares the result with the engine. A
// part the filings give no figure for is written as not valued, never as zero.
// Pure; the browser writes the file (export/excel.ts).
// =============================================================================

import { methodWords } from "@/components/tabs/parts/cells";
import { holdingsSummaryRows, holdingsTable, HOLDINGS_COLUMNS, LBO_ASSUMPTION_COLUMNS, LBO_SUMMARY_COLUMN, lboAssumptionRows, lboSummaryRows, lboYearTable } from "@/components/tabs/parts/lboTables";
import {
  benchmarkTables,
  crossCheckNotes,
  crossCheckRows,
  DEAL_COLUMNS,
  dealRows,
  IMPLIED_COLUMNS,
  partsDeals,   notAPartsStatementWords,
  partsStatementLines,
  PEER_UNIT,
  peerOutlierNotes,
  peerTableFor,
  peerTableRows,
  reconciliationTable,
  segmentGapNotes,
  segmentTable,
} from "@/components/tabs/parts/tables";
import { gridTable } from "@/components/tabs/parts/valueTables";
import type { SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import { kindWarnings } from "@/workspace/kinds";
import { partsSpec, requiredPart, type PartsResults } from "@/workspace/kinds/parts";
import type { KindBenchmarkFigures, KindPeerFigures } from "@/workspace/kinds/types";
import { money, moneyUnit, setDisplayCurrency } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { buildStatementsSheet, FORMAT, label, section, title, writeTable } from "../build";
import { evaluateWorkbook } from "../formulas";
import { buildHeldKindWorkbook, buildKindCover, writeSources, type KindExportSources } from "./common";
import { address, columnLetter, createSheet, onSheet, setFormula, setValue, type CellRole, type SheetModel, type WorkbookModel } from "../model";

export interface PartsWorkbookInput extends KindExportSources {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  results: PartsResults;
  /** The peers in use (the context's, with the reader's edits applied by the provider), for their saved prices. */
  peerFigures: Record<string, KindPeerFigures>;
  /** The benchmark peers' saved figures, for where each came from. */
  benchmarks?: Record<string, KindBenchmarkFigures>;
  /** The starting assumptions' notes. */
  notes: string[];
  savedData: boolean;
  /** The tabs' names for this company (kindTabs): the fourth sheet is named as the app's fourth tab is. */
  tabs: { value: string; fourth: string };
  /** ISO date of the export; passed in so the builder stays pure. */
  generatedOn: string;
  /** The deals the page reads (context.deals); none is saved for a manager or a conglomerate yet. */
  deals?: KindDeal[];
}

export const PARTS_SHEET = {
  cover: "Cover",
  value: "Sum of the parts",
  segments: "Segments",
  comps: "Comps",
  precedents: "Precedents",
  financials: "Financials",
  notes: "Notes",
} as const;

const MILLION = 1_000_000;

/** The parts table's columns on the sum-of-the-parts sheet, exported so the tests can find cells by meaning. */
export const PART_COLUMN = {
  label: 1,
  method: 2,
  counted: 3,
  metric: 4,
  cost: 5,
  multiple: 6,
  haircut: 7,
  taxRate: 8,
  tax: 9,
  gross: 10,
  claims: 11,
  value: 12,
  inSum: 13,
  share: 14,
} as const;

/** The first part's row; one row a part follows. */
export const FIRST_PART_ROW = 6;

/** Rows below the parts, counted from the sum row (the row after the last part). */
export const BRIDGE_OFFSET = {
  sum: 0,
  bridgeSection: 2,
  sumAgain: 3,
  debt: 4,
  preferred: 5,
  nci: 6,
  cash: 7,
  equity: 8,
  sharesFirst: 9,
} as const;

/** The column the bridge's single values sit in: the parts' "in the sum" column, so the bridge reads down from the sum. */
const V = PART_COLUMN.inSum;
const col = (c: number): string => columnLetter(c);
const at = (c: number, row: number): string => address(c, row);
const abs = (c: number, row: number): string => `$${col(c)}$${row}`;

const ROLE: Record<FigureSource["kind"], CellRole> = {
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

/** Where each row of the sheet is, for the tests and for the Notes sheet. */
export interface PartsLayout {
  partRows: Record<string, number>;
  sumRow: number;
  equityRow: number;
  sharesRow: number;
  perShareRow: number;
  priceRow: number;
  againstRow: number;
  impliedRow: number | null;
  appValueRow: number;
  differenceRow: number;
  appImpliedRow: number | null;
}

/** Lays out the sum-of-the-parts sheet's rows for these results. */
export function partsLayout(results: PartsResults): PartsLayout {
  const parts = results.valuation.parts;
  const partRows = Object.fromEntries(parts.map((part, i) => [part.id, FIRST_PART_ROW + i]));
  const sumRow = FIRST_PART_ROW + parts.length;
  const equityRow = sumRow + BRIDGE_OFFSET.equity;
  const shareInputs = results.valuation.bridge.steps.find((step) => step.label === "Shares")?.inputs.length ?? 0;
  const sharesRow = sumRow + BRIDGE_OFFSET.sharesFirst + shareInputs;
  const perShareRow = sharesRow + 1;
  const priceRow = perShareRow + 1;
  const againstRow = priceRow + 1;
  const implied = results.priceImplied;
  const impliedRow = implied ? againstRow + 2 : null;
  const checkTop = (impliedRow ?? againstRow) + 2;
  return {
    partRows,
    sumRow,
    equityRow,
    sharesRow,
    perShareRow,
    priceRow,
    againstRow,
    impliedRow,
    appValueRow: checkTop + 1,
    differenceRow: checkTop + 2,
    appImpliedRow: impliedRow ? checkTop + 3 : null,
  };
}

/** Turning off a required segment must also remove the live cover and price comparison. */
function allIncluded(results: PartsResults, layout: PartsLayout, qualified = false): string {
  const terms = results.settings.parts.filter((part) => requiredPart(part.role) && layout.partRows[part.id]).map((part) => {
    const cell = at(PART_COLUMN.counted, layout.partRows[part.id]!);
    return `${qualified ? onSheet(PARTS_SHEET.value, cell) : cell}=1`;
  });
  return terms.length ? `AND(${terms.join(",")})` : "0";
}

function buildSumOfParts(input: PartsWorkbookInput): SheetModel {
  const { results, company, quote } = input;
  const parts = results.valuation.parts;
  const b = results.valuation.bridge;
  const layout = partsLayout(results);
  const last = PART_COLUMN.share;
  const sheet = createSheet(PARTS_SHEET.value, [40, 26, 9, 13, 13, 11, 10, 10, 12, 13, 13, 13, 13, 10]);
  sheet.frozen = { rows: 5, columns: 1 };
  title(
    sheet,
    `Sum of the parts: ${company.identity.name}`,
    `${moneyUnit()}; shares in millions. Blue cells are yours to change (counted: 1 yes, 0 no); black cells are formulas. A part the filings give no figure for is not valued, and the sum leaves it out.`,
  );
  section(sheet, 4, "The parts", last);
  const headers: [number, string][] = [
    [PART_COLUMN.label, "Part"],
    [PART_COLUMN.method, "Method"],
    [PART_COLUMN.counted, "Counted"],
    [PART_COLUMN.metric, "Metric"],
    [PART_COLUMN.cost, "Cost"],
    [PART_COLUMN.multiple, "Multiple"],
    [PART_COLUMN.haircut, "Haircut"],
    [PART_COLUMN.taxRate, "Tax rate"],
    [PART_COLUMN.tax, "Tax on gain"],
    [PART_COLUMN.gross, "Gross value"],
    [PART_COLUMN.claims, "Less claims"],
    [PART_COLUMN.value, "Value"],
    [PART_COLUMN.inSum, "In the sum"],
    [PART_COLUMN.share, "Share"],
  ];
  for (const [c, text] of headers) setValue(sheet, at(c, 5), text, { role: "header", align: c === PART_COLUMN.label || c === PART_COLUMN.method ? "left" : "right" });

  const money = { role: "model" as const, numFmt: FORMAT.millions };
  const sumRow = layout.sumRow;
  for (const part of parts) {
    const row = layout.partRows[part.id]!;
    const cell = (c: number): string => at(c, row);
    setValue(sheet, cell(PART_COLUMN.label), part.label, { role: "label" });
    setValue(sheet, cell(PART_COLUMN.method), methodWords(part), { role: "label" });
    setValue(sheet, cell(PART_COLUMN.counted), part.included ? 1 : 0, { role: "input", numFmt: "0" });
    if (part.metric) setValue(sheet, cell(PART_COLUMN.metric), part.metric.value / MILLION, { role: ROLE[part.metric.source.kind], numFmt: FORMAT.millions });
    else setValue(sheet, cell(PART_COLUMN.metric), "Unavailable", { role: "missing", align: "right" });
    if (part.claims.length) setValue(sheet, cell(PART_COLUMN.claims), part.claimsTotal / MILLION, { role: part.claims.length === 1 ? ROLE[part.claims[0]!.source.kind] : "derived", numFmt: FORMAT.millions });
    else setValue(sheet, cell(PART_COLUMN.claims), 0, { role: "model", numFmt: FORMAT.millions });

    if (part.value === null) {
      // Not valued: written as words, which SUM leaves out, so the sum is the engine's.
      for (const c of [PART_COLUMN.gross, PART_COLUMN.value, PART_COLUMN.inSum]) setValue(sheet, cell(c), "Not valued", { role: "missing", align: "right" });
      setValue(sheet, cell(PART_COLUMN.share), part.missing ?? "A figure it needs is not filed.", { role: "note" });
      continue;
    }
    const metric = cell(PART_COLUMN.metric);
    switch (part.method) {
      case "multiple":
      case "bookMultiple":
      case "insurer":
        setValue(sheet, cell(PART_COLUMN.multiple), part.multiple!.value, { role: "input", numFmt: FORMAT.multiple(2) });
        setFormula(sheet, cell(PART_COLUMN.gross), `${metric}*${cell(PART_COLUMN.multiple)}`, money);
        break;
      case "marketValue": {
        const cost = part.steps.find((step) => / tax on /.test(step.label))?.inputs.find((term) => term.label === "Cost") ?? null;
        setValue(sheet, cell(PART_COLUMN.haircut), part.haircut?.value ?? 0, { role: "input", numFmt: FORMAT.percent(0) });
        if (cost && part.taxRate) {
          setValue(sheet, cell(PART_COLUMN.cost), cost.value / MILLION, { role: ROLE[cost.source.kind], numFmt: FORMAT.millions });
          setValue(sheet, cell(PART_COLUMN.taxRate), part.taxRate.value, { role: "input", numFmt: FORMAT.percent(0) });
          setFormula(sheet, cell(PART_COLUMN.tax), `MAX(${metric}-${cell(PART_COLUMN.cost)},0)*${cell(PART_COLUMN.taxRate)}`, money);
        } else {
          setValue(sheet, cell(PART_COLUMN.tax), 0, money);
        }
        setFormula(sheet, cell(PART_COLUMN.gross), `(${metric}-${cell(PART_COLUMN.tax)})*(1-${cell(PART_COLUMN.haircut)})`, money);
        break;
      }
      case "faceValue":
        setValue(sheet, cell(PART_COLUMN.haircut), part.haircut?.value ?? 0, { role: "input", numFmt: FORMAT.percent(0) });
        setFormula(sheet, cell(PART_COLUMN.gross), `${metric}*(1-${cell(PART_COLUMN.haircut)})`, money);
        break;
    }
    setFormula(sheet, cell(PART_COLUMN.value), `${cell(PART_COLUMN.gross)}-${cell(PART_COLUMN.claims)}`, money);
    setFormula(sheet, cell(PART_COLUMN.inSum), `IF(${cell(PART_COLUMN.counted)}=1,${cell(PART_COLUMN.value)},0)`, money);
    setFormula(sheet, cell(PART_COLUMN.share), `IF(AND(${cell(PART_COLUMN.counted)}=1,${abs(V, sumRow)}>0),${cell(PART_COLUMN.value)}/${abs(V, sumRow)},0)`, { role: "model", numFmt: FORMAT.percent(0) });
  }
  const range = `${col(V)}${FIRST_PART_ROW}:${col(V)}${sumRow - 1}`;
  label(sheet, sumRow, "Sum of the parts", { bold: true, ruleAbove: true });
  setFormula(sheet, at(V, sumRow), parts.length ? `SUM(${range})` : "0", { ...money, bold: true, ruleAbove: true });

  // The bridge, down the same column.
  section(sheet, sumRow + BRIDGE_OFFSET.bridgeSection, "Bridge to equity value per share", last);
  const r = (offset: number): number => sumRow + offset;
  const single = (row: number, text: string, value: number | null, source: FigureSource | null): void => {
    label(sheet, row, text, { indent: 1 });
    setValue(sheet, at(V, row), value === null ? 0 : value / MILLION, { role: source ? ROLE[source.kind] : "model", numFmt: FORMAT.millions });
  };
  const stepInput = (name: string) => b.steps.find((step) => step.label === name)?.inputs[0] ?? null;
  label(sheet, r(BRIDGE_OFFSET.sumAgain), "Sum of the parts");
  setFormula(sheet, at(V, r(BRIDGE_OFFSET.sumAgain)), at(V, sumRow), money);
  single(r(BRIDGE_OFFSET.debt), "Less corporate debt", b.corporateDebt, stepInput("Less corporate debt")?.source ?? null);
  single(r(BRIDGE_OFFSET.preferred), "Less preferred stock", b.preferred, stepInput("Less preferred")?.source ?? null);
  single(r(BRIDGE_OFFSET.nci), "Less noncontrolling interests", b.noncontrollingInterests, stepInput("Less noncontrolling interests")?.source ?? null);
  single(r(BRIDGE_OFFSET.cash), "Plus corporate cash", b.corporateCash, stepInput("Plus corporate cash")?.source ?? null);
  label(sheet, layout.equityRow, "Equity value", { bold: true, ruleAbove: true });
  setFormula(
    sheet,
    at(V, layout.equityRow),
    `${at(V, r(BRIDGE_OFFSET.sumAgain))}-${at(V, r(BRIDGE_OFFSET.debt))}-${at(V, r(BRIDGE_OFFSET.preferred))}-${at(V, r(BRIDGE_OFFSET.nci))}+${at(V, r(BRIDGE_OFFSET.cash))}`,
    { ...money, bold: true, ruleAbove: true },
  );
  const shareTerms = b.steps.find((step) => step.label === "Shares")?.inputs ?? [];
  shareTerms.forEach((term, i) => {
    const row = r(BRIDGE_OFFSET.sharesFirst) + i;
    label(sheet, row, term.label, { indent: 1 });
    setValue(sheet, at(V, row), term.value / MILLION, { role: ROLE[term.source.kind], numFmt: FORMAT.shares });
  });
  label(sheet, layout.sharesRow, "Shares the value is spread over");
  if (shareTerms.length) setFormula(sheet, at(V, layout.sharesRow), `SUM(${at(V, r(BRIDGE_OFFSET.sharesFirst))}:${at(V, layout.sharesRow - 1)})`, { role: "model", numFmt: FORMAT.shares });
  else setValue(sheet, at(V, layout.sharesRow), 0, { role: "missing", numFmt: FORMAT.shares });
  label(sheet, layout.perShareRow, results.headline.perShare === null ? "Subtotal per share" : "Value per share", { bold: true, ruleAbove: true });
  setFormula(sheet, at(V, layout.perShareRow), `IF(${at(V, layout.sharesRow)}>0,${at(V, layout.equityRow)}/${at(V, layout.sharesRow)},0)`, { role: "model", numFmt: FORMAT.perShare(), bold: true, ruleAbove: true });
  label(sheet, layout.priceRow, "Share price");
  setValue(sheet, at(V, layout.priceRow), results.price, results.price === null ? { role: "missing" } : { role: quote?.manual ? "input" : "reported", numFmt: FORMAT.perShare() });
  label(sheet, layout.againstRow, "Value against the price");
  if (results.price !== null && results.headline.perShare !== null) setFormula(sheet, at(V, layout.againstRow), `IF(AND(${allIncluded(results, layout)},${at(V, layout.priceRow)}>0),${at(V, layout.perShareRow)}/${at(V, layout.priceRow)}-1,"—")`, { role: "model", numFmt: FORMAT.percent(1) });
  else setValue(sheet, at(V, layout.againstRow), null, { role: "missing" });

  // What the price implies: the value is linear in the lead setting, so it is solved exactly.
  const implied = results.priceImplied;
  if (implied && layout.impliedRow) {
    section(sheet, layout.impliedRow - 1, "What the price implies, the other parts as valued", last);
    const gap = `(${at(V, layout.priceRow)}-${at(V, layout.perShareRow)})*${at(V, layout.sharesRow)}`;
    if (implied.what === "feeMultiple") {
      const metrics = implied.parts.map((part) => at(PART_COLUMN.metric, layout.partRows[part.id]!)).join("+");
      const first = at(PART_COLUMN.multiple, layout.partRows[implied.parts[0]!.id]!);
      label(sheet, layout.impliedRow, implied.inUse !== null ? "Fee-related earnings multiple the price implies: multiple + (price − value) × shares ÷ fee-related earnings" : "Turns on every fee multiple the price implies: (price − value) × shares ÷ fee-related earnings", { bold: true });
      setFormula(sheet, at(V, layout.impliedRow), `${implied.inUse !== null ? `${first}+` : ""}${gap}/(${metrics})`, { role: "model", numFmt: FORMAT.multiple(2), bold: true });
    } else {
      const grosses = implied.parts.map((part) => at(PART_COLUMN.gross, layout.partRows[part.id]!)).join("+");
      label(sheet, layout.impliedRow, "Scale on the operating multiples the price implies: 1 + (price − value) × shares ÷ their gross value", { bold: true });
      setFormula(sheet, at(V, layout.impliedRow), `1+${gap}/(${grosses})`, { role: "model", numFmt: FORMAT.number(2), bold: true });
    }
  }

  const checkTop = layout.appValueRow - 1;
  section(sheet, checkTop, "Check against the app", last);
  label(sheet, layout.appValueRow, results.headline.perShare === null ? "Subtotal per share in the app" : "Value per share in the app when exported");
  setValue(sheet, at(V, layout.appValueRow), b.perShare, b.perShare !== null ? { role: "model", numFmt: FORMAT.perShare() } : { role: "missing" });
  label(sheet, layout.differenceRow, "Difference (zero until an input is changed)");
  setFormula(sheet, at(V, layout.differenceRow), `${at(V, layout.perShareRow)}-${at(V, layout.appValueRow)}`, { role: "model", numFmt: FORMAT.perShare() });
  if (implied && layout.appImpliedRow && layout.impliedRow) {
    label(sheet, layout.appImpliedRow, "What the price implies, in the app when exported");
    setValue(sheet, at(V, layout.appImpliedRow), implied.implied, { role: "model", numFmt: implied.what === "feeMultiple" ? FORMAT.multiple(2) : FORMAT.number(2) });
  }
  const notesRow = (layout.appImpliedRow ?? layout.differenceRow) + 2;
  const notes = Object.entries(results.partNotes).filter(([id]) => parts.some((part) => part.id === id));
  if (notes.length) {
    section(sheet, notesRow, "Where each part's starting value comes from", last);
    notes.forEach(([id, note], i) => {
      const part = parts.find((p) => p.id === id)!;
      label(sheet, notesRow + 1 + i, part.label);
      setValue(sheet, at(PART_COLUMN.method, notesRow + 1 + i), note, { role: "note" });
    });
  }
  writeInvestmentsBridge(sheet, results, layout, (notes.length ? notesRow + notes.length + 1 : notesRow) + 1);
  return sheet;
}

/** Rows of the investments bridge, from its section's row; exported so the tests can find them. */
export const INVESTMENTS_BRIDGE_OFFSET = {
  consolidated: 1,
  funds: 2,
  own: 3,
  grossCarry: 4,
  valued: 5,
  shortTerm: 6,
  unsplit: 7,
  segment: 8,
  stated: 9,
  consolidationAndOther: 10,
  partMetric: 11,
  ties: 12,
  summary: 13,
} as const;

/**
 * The investments valued, bridged to the segment figure the filing states (KKR), as live formulas: the subtotals add the
 * lines above them, the unsplit line is the stated Impact of Consolidation and Other less the two lines it names, and the
 * check reads the investments part's metric. Written only where the filing states the figure.
 */
function writeInvestmentsBridge(sheet: SheetModel, results: PartsResults, layout: PartsLayout, top: number): void {
  const bridge = results.investmentsBridge;
  if (!bridge || !bridge.lines.length) return;
  const o = INVESTMENTS_BRIDGE_OFFSET;
  const row = (offset: number): number => top + offset;
  const cell = (offset: number): string => at(V, row(offset));
  const byId = (id: string) => bridge.lines.find((l) => l.id === id)!;
  const money = { role: "model" as const, numFmt: FORMAT.millions };
  const consolidationAndOther = -byId("unsplit").value - byId("consolidatedFunds").value - byId("grossCarry").value;
  section(sheet, top, `Investments, bridged to the filing's segment figure at ${bridge.date}`, PART_COLUMN.share);
  const value = (offset: number, id: string): void => {
    const l = byId(id);
    label(sheet, row(offset), l.label, { indent: l.style === "less" ? 1 : 0 });
    setValue(sheet, cell(offset), l.value / MILLION, { role: ROLE[l.source.kind], numFmt: FORMAT.millions });
    if (l.counted) setValue(sheet, at(PART_COLUMN.method, row(offset)), l.counted, { role: "note" });
  };
  const formula = (offset: number, id: string, f: string): void => {
    const l = byId(id);
    label(sheet, row(offset), l.label, { bold: true, ruleAbove: true });
    setFormula(sheet, cell(offset), f, { ...money, bold: true, ruleAbove: true });
    if (l.counted) setValue(sheet, at(PART_COLUMN.method, row(offset)), l.counted, { role: "note" });
  };
  value(o.consolidated, "consolidated");
  value(o.funds, "consolidatedFunds");
  formula(o.own, "own", `${cell(o.consolidated)}+${cell(o.funds)}`);
  value(o.grossCarry, "grossCarry");
  formula(o.valued, "valued", `${cell(o.own)}+${cell(o.grossCarry)}`);
  value(o.shortTerm, "shortTerm");
  label(sheet, row(o.unsplit), byId("unsplit").label, { indent: 1 });
  setFormula(sheet, cell(o.unsplit), `-(${cell(o.consolidationAndOther)}+${cell(o.funds)}+${cell(o.grossCarry)})`, money);
  setValue(sheet, at(PART_COLUMN.method, row(o.unsplit)), byId("unsplit").counted, { role: "note" });
  formula(o.segment, "segment", `${cell(o.valued)}+${cell(o.shortTerm)}+${cell(o.unsplit)}`);
  label(sheet, row(o.stated), "Investments - Asset Management Segment, as the MD&A states it");
  setValue(sheet, cell(o.stated), bridge.segment / MILLION, { role: "derived", numFmt: FORMAT.millions });
  label(sheet, row(o.consolidationAndOther), "Impact of Consolidation and Other, as the MD&A states it (taken out)");
  setValue(sheet, cell(o.consolidationAndOther), consolidationAndOther / MILLION, { role: "derived", numFmt: FORMAT.millions });
  const part = results.valuation.parts.find((p) => p.id === "investments");
  label(sheet, row(o.partMetric), "Balance-sheet investments in the parts above, less the bridge's");
  if (part && layout.partRows[part.id]) setFormula(sheet, cell(o.partMetric), `${at(PART_COLUMN.metric, layout.partRows[part.id]!)}-${cell(o.valued)}`, money);
  else setValue(sheet, cell(o.partMetric), "No investments part", { role: "missing", align: "right" });
  label(sheet, row(o.ties), "Every line named (the unsplit line within 0.5% of the segment figure, or 1m)", { bold: true });
  setFormula(sheet, cell(o.ties), `IF(ABS(${cell(o.unsplit)})<=MAX(0.005*ABS(${cell(o.stated)}),1),"Yes","No")`, { role: "model", align: "right", bold: true });
  setValue(sheet, at(PART_COLUMN.label, row(o.summary)), `${bridge.summary}${bridge.takeOut ? ` ${bridge.takeOut.words}` : ""}${bridge.cashNote ? ` ${bridge.cashNote}` : ""}`, { role: "note" });
}

/** The segments and the parts lines by fiscal year, and the reconciliation to the consolidated total, as values. */
function buildSegments(input: PartsWorkbookInput): SheetModel {
  const table = segmentTable(input.company, "annual");
  const recon = reconciliationTable(input.company);
  const sheet = createSheet(PARTS_SHEET.segments, [52, ...new Array<number>(Math.max(table.columns.length, 1)).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Segments: ${input.company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings.`);
  if (!table.rows.length) {
    setValue(sheet, "A4", "No segment or parts lines are saved for this company.", { role: "note" });
    return sheet;
  }
  // A year with a gap in the segments' earnings is a numbered note on the sums, as on the Financials tab.
  const gaps = segmentGapNotes(input.company).map((text, i) => ({ mark: String(i + 1), text }));
  const marked = (rows: SheetRow[], key: string): SheetRow[] => (gaps.length ? rows.map((r) => (r.key === key ? { ...r, marks: gaps.map((g) => g.mark) } : r)) : rows);
  const row = writeTable(sheet, 4, "Segments and parts lines by fiscal year", moneyUnit(), { ...table, rows: marked(table.rows, "earnings-sum") }, gaps) + 1;
  if (recon.rows.length) writeTable(sheet, row, "Reconciliation of the segments to the consolidated figure", moneyUnit(), { ...recon, rows: marked(recon.rows, "sum") }, gaps);
  return sheet;
}

/** The peers each part's multiple is read from, the company's own multiples against its peers', and the cross-check. */
function buildComps(input: PartsWorkbookInput): SheetModel {
  const { results, company, quote, peerFigures } = input;
  const sheet = createSheet(PARTS_SHEET.comps, [46, 12, 16, 12, 12, 12, 12]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Comparables: ${company.identity.name}`, "Each peer's figures from its filings at its saved share price; peers' prices in US dollars.");
  let row = 4;
  for (const table of benchmarkTables(results, input.benchmarks)) {
    row = writeTable(sheet, row, table.title, "", { columns: table.columns, rows: table.rows });
    setValue(sheet, `A${row}`, table.description, { role: "note" });
    row += 2;
  }
  row = writeTable(
    sheet,
    row,
    "Peers and their multiples",
    PEER_UNIT,
    peerTableFor(results.family, peerTableRows(results, peerFigures, company.identity.name, quote)),
    peerOutlierNotes(results).map(({ mark, text }) => ({ mark, text })),
  );
  setValue(sheet, `A${row}`, results.crossCheck.note, { role: "note" });
  row += 2;
  writeTable(sheet, row, "The cross-check against the sum of the parts", `${money()} a share`, { columns: IMPLIED_COLUMNS, rows: crossCheckRows(results) }, crossCheckNotes(results));
  return sheet;
}

/** The fee business LBO as the app computed it: its terms, the return and the multiple a target allows, year by year. */
function buildFeeLbo(input: PartsWorkbookInput): SheetModel {
  const { results, company, quote } = input;
  const years = lboYearTable(results);
  const sheet = createSheet(input.tabs.fourth, [52, ...new Array<number>(Math.max(years.columns.length, 2)).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `${input.tabs.fourth}: ${company.identity.name}`, `${moneyUnit()}. Values as computed by the app; the settings are on the app's ${input.tabs.fourth} tab.`);
  const r = results.feeLbo?.result;
  if (!r || !r.ok) {
    setValue(sheet, "A4", r && !r.ok ? r.reason : "No fee part is valued: there are no fee-related earnings to buy.", { role: "note" });
    return sheet;
  }
  // The terms with the page's notes on where each comes from (the field notes), marked as on the tab.
  const assumptions = lboAssumptionRows(results, null, input.fieldNotes ?? {}, undefined);
  const terms = { columns: LBO_ASSUMPTION_COLUMNS.slice(0, 1), rows: assumptions.rows.map((entry) => ({ ...entry, cells: entry.cells?.slice(0, 1) })) };
  let row = writeTable(sheet, 4, "Terms", "", terms, assumptions.notes.map(({ mark, text }) => ({ mark, text }))) + 1;
  row = writeTable(sheet, row, "Entry, exit and the return", moneyUnit(), { columns: LBO_SUMMARY_COLUMN, rows: lboSummaryRows(results, quote) }) + 1;
  writeTable(sheet, row, "Year by year", moneyUnit(), years);
  return sheet;
}

/** For a conglomerate: the holdings in the sum and by year, as values. */
function buildHoldings(input: PartsWorkbookInput): SheetModel {
  const { results, company } = input;
  const byYear = holdingsTable(company);
  const sheet = createSheet(input.tabs.fourth, [52, ...new Array<number>(Math.max(byYear.columns.length, 2)).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `${input.tabs.fourth}: ${company.identity.name}`, `${moneyUnit()}. Values as computed by the app.`);
  let row = 4;
  const summary = holdingsSummaryRows(results);
  if (summary.length) row = writeTable(sheet, row, "The holdings in the sum", moneyUnit(), { columns: HOLDINGS_COLUMNS, rows: summary }) + 1;
  if (byYear.rows.length) writeTable(sheet, row, "The holdings and the float, by year", moneyUnit(), byYear);
  if (!summary.length && !byYear.rows.length) setValue(sheet, "A4", "No holdings are saved for this company.", { role: "note" });
  return sheet;
}

/** The grid, the memo's facts, the output checks, where the figures come from, and what to know about the company's figures. */
function buildNotes(input: PartsWorkbookInput): SheetModel {
  const { company, quote, results } = input;
  const grid = gridTable(results);
  const sheet = createSheet(PARTS_SHEET.notes, [44, ...new Array<number>(Math.max(grid.columns.length, 1)).fill(13), 60]);
  title(sheet, "Sources and notes", `${company.identity.name} (${company.identity.ticker})`);
  let row = writeSources(
    sheet,
    4,
    {
      company,
      quote,
      savedData: input.savedData,
      peerPrices: Object.values(input.peerFigures)
        .filter((peer) => peer.ticker.toUpperCase() !== company.identity.ticker.toUpperCase())
        .map((peer) => ({ ticker: peer.ticker, priceAsOf: peer.priceAsOf })),
      referenceNotes: input.referenceNotes,
      marketSources: input.marketSources,
    },
    2,
  );
  if (grid.rows.length) row = writeTable(sheet, row, "Value per share by the two settings it rests on most (values as computed by the app)", `${money()} a share`, grid) + 1;
  section(sheet, row, "The facts a memo is written from", 2);
  row += 1;
  // The facts in full: a workbook cell may hold a long basis that the page's table shortens.
  let group = "";
  for (const fact of partsSpec.memoFacts(results, company, quote)) {
    if (fact.group !== group) {
      group = fact.group;
      setValue(sheet, `A${row}`, group, { role: "subtitle", bold: true });
      row += 1;
    }
    label(sheet, row, fact.label);
    setValue(sheet, `B${row}`, fact.value, { role: "label" });
    row += 1;
  }
  row += 1;
  section(sheet, row, "Checks on the value", 2);
  row += 1;
  for (const check of partsSpec.outputChecks(results, quote)) {
    label(sheet, row, check.ok ? "Passes" : "For review");
    setValue(sheet, `B${row}`, check.message, { role: "note" });
    row += 1;
  }
  row += 1;
  section(sheet, row, "What to know about this company's figures", 2);
  row += 1;
  for (const note of [...new Set([...kindWarnings("parts", company.warnings).shown.filter((warning) => !warning.code.endsWith("-not-possible")).map((warning) => warning.message), ...results.notes, ...input.notes])]) {
    setValue(sheet, `A${row}`, note, { role: "note" });
    row += 1;
  }
  row += 1;
  section(sheet, row, "Method", 2);
  row += 1;
  for (const line of [
    "The Sum of the parts sheet is written in formulas that mirror the app's model (engines/parts/value.ts); its check rows compare it with the app's own value at export, which is the headline.",
    `The ${input.tabs.fourth}, Comps, Precedents, Segments and Financials sheets hold values as the app computed them.`,
  ]) {
    setValue(sheet, `A${row}`, line, { role: "note" });
    row += 1;
  }
  row += 1;
  setValue(sheet, `A${row}`, "Educational tool. Not investment advice.", { role: "note", bold: true });
  return sheet;
}

/** Manager or conglomerate deals, as the page's Precedents tab shows them; an honest empty sheet until any is saved. */
function buildPrecedents(input: PartsWorkbookInput): SheetModel {
  const sheet = createSheet(PARTS_SHEET.precedents, [40, 14, 28, 12, 14, 10, 10, 10]);
  const kindWords = input.results.family === "altManager" ? "asset manager" : "conglomerate";
  title(sheet, `${capitalize(kindWords)} deals`, "Each multiple is the financial adviser's, quoted in the target's merger filing.");
  const deals = input.deals ? partsDeals(input.deals, input.results.family) : [];
  if (!deals.length) {
    setValue(sheet, "A4", `No verified ${kindWords} deal is saved yet, so no deal multiple values this company.`, { role: "note" });
    return sheet;
  }
  let row = writeTable(sheet, 4, "Deals", "", { columns: DEAL_COLUMNS, rows: dealRows(deals, input.results.family) }) + 1;
  setValue(sheet, `A${row}`, "Filings", { role: "subtitle", bold: true });
  for (const deal of deals) {
    row += 1;
    setValue(sheet, `A${row}`, deal.target, { role: "label" });
    setValue(sheet, `B${row}`, `${deal.filing.form}, filed ${deal.filing.filed}`, { role: "label" });
    setValue(sheet, `C${row}`, deal.filing.url, { role: "note" });
  }
  return sheet;
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The parts workbook, with every formula evaluated: the sheets in the order of the operating workbook, cover first. */
export function buildPartsWorkbook(input: PartsWorkbookInput): WorkbookModel {
  setDisplayCurrency(input.company.currency);
  // Held for an unresolved SEC filing: the cover, the filed sheets and the sources; no sheet values the company.
  if (input.filingHold) return buildHeldKindWorkbook({ ...input, filingHold: input.filingHold, price: input.results.price, headline: input.results.headline }, [
    [buildSegments(input), "The segments by fiscal year and their reconciliation to the consolidated figure. Values."],
    [buildStatementsSheet(input.company, PARTS_SHEET.financials, partsStatementLines(input.results.family), notAPartsStatementWords(input.results.family)), "The three statements, from SEC filings. Values."],
  ], PARTS_SHEET.notes);
  const layout = partsLayout(input.results);
  const cover = buildKindCover({
    filingHold: input.filingHold,
    filedReleases: input.filedReleases,
    company: input.company,
    quote: input.quote,
    price: input.results.price,
    headline: input.results.headline,
    liveHeadline: input.results.headline.perShare === null ? null : `IF(${allIncluded(input.results, layout, true)},${onSheet(PARTS_SHEET.value, at(V, layout.perShareRow))},"—")`,
    generatedOn: input.generatedOn,
    sheets: [
      [PARTS_SHEET.value, "Each part at its multiple, the bridge to equity per share, what the price implies, and the check against the app. Recalculates."],
      [input.tabs.fourth, input.results.feeLbo ? "The fee business bought with debt, as the app computed it. Values." : "The holdings in the sum and by year, as the app computed them. Values."],
      [PARTS_SHEET.comps, "The benchmarks each part's multiple is read from, the peers, and the cross-check. Values."],
      [PARTS_SHEET.precedents, "Deals, each multiple quoted from the target's merger filing. Values."],
      [PARTS_SHEET.segments, "The segments by fiscal year and their reconciliation to the consolidated figure. Values."],
      [PARTS_SHEET.financials, "The three statements, from SEC filings. Values."],
      [PARTS_SHEET.notes, "Sources, the grid, the memo's facts, the checks on the value, and what to know."],
    ],
  });
  return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [
      cover,
      buildSumOfParts(input),
      input.results.feeLbo ? buildFeeLbo(input) : buildHoldings(input),
      buildComps(input),
      buildPrecedents(input),
      buildSegments(input),
      buildStatementsSheet(input.company, PARTS_SHEET.financials, partsStatementLines(input.results.family), notAPartsStatementWords(input.results.family)),
      buildNotes(input),
    ],
  });
}

export const partsWorkbookFileName = (input: Pick<PartsWorkbookInput, "company" | "generatedOn">): string => `${input.company.identity.ticker}-valuation-${input.generatedOn}.xlsx`;

/** A cell on the sum-of-the-parts sheet. */
export const partsCell = (column: number, row: number): string => address(column, row);

