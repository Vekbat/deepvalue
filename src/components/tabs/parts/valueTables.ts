// =============================================================================
// THE PARTS VIEWS' TABLES: THE SUM OF THE PARTS
// The value tab's rows, in the order the DCF tab keeps: the parts table (each
// part, its metric, its method and the setting it is valued on, its gross
// value, the claims it carries, its value and share), the bridge from the sum
// to equity per share, the sensitivity grid, the cross-check, and the multiple
// the market price implies. The arithmetic is the spec's (engines/parts); the
// one figure worked here, the multiple the price implies, is linear in the
// multiple and so exact, and its formula is shown. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { PartsAxis } from "@/engines/parts";
import type { PartSettings, PartsResults, PartsSettings } from "@/workspace/kinds/parts";
import { multiple, percent } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { tape, term } from "@/workspace/terms";
import { finite, inputCell, lineCell, m, marketCell, methodShort, methodWords, MILLION, modelCell, possessive, textCell, wordsCell, type Part, type PartsEdit } from "./cells";
import { partMissing, partValueCell } from "./tables";

export const PARTS_COLUMNS: SheetColumn[] = [
  { key: "method", label: "Method", text: true },
  { key: "metric", label: "Metric" },
  { key: "setting", label: "Multiple or rate" },
  { key: "gross", label: "Gross value" },
  { key: "claims", label: "Less claims" },
  { key: "value", label: "Value" },
  { key: "share", label: "Share" },
  { key: "perShare", label: "Per share" },
];

/** The columns a phone shows of the parts table: the setting, the value and the value per share (the rest is a tap on the value, or a wider screen). */
export const PHONE_PARTS_KEYS = ["setting", "value", "perShare"] as const;

/**
 * The parts table's columns as a screen shows them, so it fits its column: on a phone the setting, the value and the
 * value per share; on a wider screen the claims only where a part carries some (Berkshire's operating businesses'
 * debt), and there in place of the gross value, which is the metric times the setting (a tap on the value shows it).
 */
export function partsColumnKeys(results: PartsResults, phone: boolean): string[] {
  if (phone) return [...PHONE_PARTS_KEYS];
  const claims = results.valuation.parts.some((part) => part.claims.length > 0);
  return PARTS_COLUMNS.map((column) => column.key).filter((key) => (claims ? key !== "gross" : key !== "claims"));
}

/** The parts table's columns on a phone, headed short ("Multiple") so the three fit a phone's column. */
export const phonePartsColumns = (columns: SheetColumn[]): SheetColumn[] => columns.map((column) => (column.key === "setting" ? { ...column, label: "Multiple" } : column));

/** A table with only the columns named, in their order, each row's cells to match. */
export function withColumns(table: { columns: SheetColumn[]; rows: SheetRow[] }, keys: readonly string[]): { columns: SheetColumn[]; rows: SheetRow[] } {
  const keep = table.columns.map((column, i) => (keys.includes(column.key) ? i : -1)).filter((i) => i >= 0);
  return { columns: keep.map((i) => table.columns[i]!), rows: table.rows.map((row) => (row.cells ? { ...row, cells: keep.map((i) => row.cells![i] ?? null) } : row)) };
}

type Note = { mark: string; text: string };

/** Numbered notes, each printed once, in the order they first appear. */
function noteBook(fieldNotes: Record<string, string>): { notes: Note[]; markFor: (key: string) => string[] } {
  const notes: Note[] = [];
  const markFor = (key: string): string[] => {
    const text = fieldNotes[key];
    if (!text) return [];
    const found = notes.find((note) => note.text === text);
    if (found) return [found.mark];
    const mark = String(notes.length + 1);
    notes.push({ mark, text });
    return [mark];
  };
  return { notes, markFor };
}

/** The settings with one part's settings changed. */
export function withPart(settings: PartsSettings, id: string, change: (part: PartSettings) => PartSettings): PartsSettings {
  return { ...settings, parts: settings.parts.map((part) => (part.id === id ? change(part) : part)) };
}

const startText = (value: number | null | undefined, kind: "multiple" | "percent"): string => (finite(value) ? (kind === "multiple" ? `${value.toFixed(2)}x` : percent(value, 0)) : "none");

/** The setting a part is valued on: its multiple, the share of face taken off, or the tax on the listed gain; blue and editable. */
function settingCell(part: Part, settings: PartSettings | undefined, start: PartSettings | undefined, note: string, edit: PartsEdit | undefined): SheetCell {
  const set = (field: "multiple" | "haircut" | "taxRate") => (value: number) => edit?.((current) => withPart(current, part.id, (p) => ({ ...p, [field]: value })));
  const changed = (field: "multiple" | "haircut" | "taxRate", kind: "multiple" | "percent"): string =>
    settings && start && settings[field] !== start[field] ? ` You have changed it from the starting ${startText(start[field], kind)}.` : "";
  if (part.method === "multiple" || part.method === "bookMultiple" || part.method === "insurer") {
    const basis = `${part.multiple?.basis ? `${part.multipleLabel ?? "Multiple"} on ${part.multiple.basis}. ` : ""}${note}${changed("multiple", "multiple")}`;
    return inputCell(settings?.multiple ?? part.multiple?.value ?? null, "multiple", basis, edit ? set("multiple") : undefined, { min: 0, max: 100, decimals: 2 });
  }
  if (part.method === "faceValue" && (settings?.haircut ?? part.haircut) !== null && (settings?.haircut ?? part.haircut) !== undefined) {
    const basis = `The share of face taken off for the time and the risk before it is realized. ${note}${changed("haircut", "percent")}`;
    return inputCell(settings?.haircut ?? part.haircut?.value ?? null, "percent", basis, edit ? set("haircut") : undefined, { min: 0, max: 1, decimals: 0, rangeNote: "a haircut is between 0% and 100%" });
  }
  if (part.method === "marketValue" && settings?.taxRate !== null && settings?.taxRate !== undefined) {
    const basis = `Tax on the unrealized gain over cost. ${note}${changed("taxRate", "percent")}`;
    return inputCell(settings.taxRate, "percent", basis, edit ? set("taxRate") : undefined, { min: 0, max: 0.6, decimals: 0 });
  }
  return wordsCell(part.method === "marketValue" ? "At market" : "At face", note);
}

/** The claims a part carries: one claim opens its own filing; several open their sum with each on the tape. */
function claimsCell(part: Part): SheetCell | null {
  if (!part.claims.length) return null;
  if (part.claims.length === 1) {
    const claim = part.claims[0]!;
    return { value: claim.value / MILLION, kind: "millions", decimals: 0, source: claim.source };
  }
  const terms = tape(...part.claims.map((claim, i) => term(`${claim.label}, millions`, claim.value / MILLION, "millions", "derived", i ? "+" : undefined)));
  return { value: part.claimsTotal / MILLION, kind: "millions", decimals: 0, source: { kind: "model", formula: part.claims.map((c) => c.label).join(" + "), ...(terms ? { terms } : {}) } };
}

/**
 * The parts table: each part with its metric (opening its filing), its method, the setting it is valued on (blue),
 * its gross value, the claims it carries, its value, its share of the sum and its value per share. A part with no
 * metric says why it is not valued; it is never counted as zero.
 */
export function partsTableRows(results: PartsResults, defaults: PartsSettings, fieldNotes: Record<string, string>, edit: PartsEdit | undefined): { rows: SheetRow[]; notes: Note[] } {
  const { notes, markFor } = noteBook(fieldNotes);
  const rows: SheetRow[] = [];
  for (const part of results.valuation.parts) {
    const settings = results.settings.parts.find((p) => p.id === part.id);
    const start = defaults.parts.find((p) => p.id === part.id);
    const note = fieldNotes[`part:${part.id}`] ?? results.partNotes[part.id] ?? "";
    const metric: SheetCell = part.metric
      ? { value: part.metric.value / MILLION, kind: "millions", decimals: 0, source: part.metric.source }
      : { value: null, kind: "millions", source: { kind: "missing", reason: partMissing(part, note) } };
    const valued = part.included && part.value !== null;
    rows.push({
      key: part.id,
      label: part.label,
      marks: markFor(`part:${part.id}`),
      cells: [
        textCell(methodShort(part), `${part.metricLabel}, valued at ${methodWords(part).toLowerCase()}. ${note}`),
        metric,
        settingCell(part, settings, start, note, edit),
        part.gross !== null ? modelCell(m(part.gross), "millions", part.steps.filter((s) => / gross value$| tax on /.test(s.label)).map((s) => s.formula).join("; then ") || "Gross value.", 0) : null,
        claimsCell(part),
        partValueCell(part, note),
        valued ? modelCell(part.shareOfTotal, "percent", `${possessive(part.label)} value ÷ the sum of the parts.`, 0, undefined, "The sum of the parts is not positive.") : null,
        valued ? modelCell(part.perShare, "perShare", `${possessive(part.label)} value ÷ shares.`, undefined, undefined, "No share count is filed.") : null,
      ],
    });
  }
  const b = results.valuation.bridge;
  rows.push({
    key: "sum",
    label: "Sum of the parts",
    style: "total",
    cells: [null, null, null, null, null, modelCell(m(b.sumOfParts), "millions", `${b.steps[0]!.formula}.`, 0), null, modelCell(b.shares ? b.sumOfParts / b.shares : null, "perShare", "Sum of the parts ÷ shares.", undefined, undefined, "No share count is filed.")],
  });
  return { rows, notes };
}

export const SUMMARY_COLUMN: SheetColumn[] = [{ key: "value", label: "Value" }];

const STEP_SOURCE = (step: PartsResults["valuation"]["bridge"]["steps"][number], none: string): FigureSource =>
  step.inputs.length === 1 ? step.inputs[0]!.source : step.inputs.length ? { kind: "model", formula: step.formula } : { kind: "model", formula: none };

/** From the sum of the parts to equity value per share, each line opening the figure it is read from. */
export function bridgeRows(results: PartsResults, quote: MarketQuote | null): SheetRow[] {
  const b = results.valuation.bridge;
  const step = (label: string) => b.steps.find((s) => s.label === label)!;
  // Each claim is shown as filed (positive, opening its filing); the label says whether it is taken off or added.
  const line = (key: string, label: string, stepLabel: string, none: string): SheetRow => {
    const s = step(stepLabel);
    return {
      key,
      label,
      style: "indent",
      cells: [s.inputs.length ? { value: Math.abs(s.value) / MILLION, kind: "millions", decimals: 0, source: STEP_SOURCE(s, none) } : wordsCell("None", none)],
    };
  };
  const rows: SheetRow[] = [
    { key: "sum", label: "Sum of the parts", cells: [modelCell(m(b.sumOfParts), "millions", `${b.steps[0]!.formula}.`, 0)] },
    line("debt", "Less corporate debt", "Less corporate debt", "No corporate debt is filed apart from the debt the parts carry: nothing is subtracted."),
    line("preferred", "Less preferred stock", "Less preferred", "No preferred stock is outstanding at the latest balance sheet."),
    line("nci", "Less noncontrolling interests", "Less noncontrolling interests", "None is subtracted: the segment measures exclude the consolidated funds' outside investors, and units exchangeable for shares are counted with the shares."),
    line("cash", "Plus corporate cash", "Plus corporate cash", results.family === "conglomerate" ? "None is added here: the cash and Treasuries are a part of their own, at face." : "No corporate cash is filed."),
    {
      key: "equity",
      label: "Equity value",
      style: "total",
      cells: [
        modelCell(
          m(b.equityValue),
          "millions",
          "Sum of the parts − corporate debt − preferred − noncontrolling interests + corporate cash.",
          0,
          tape(
            term("Sum of the parts", m(b.sumOfParts), "millions", "model"),
            term("Corporate debt", m(b.corporateDebt), "millions", "reported", "−"),
            term("Preferred", m(b.preferred), "millions", "reported", "−"),
            term("Noncontrolling interests", m(b.noncontrollingInterests), "millions", "reported", "−"),
            term("Corporate cash", m(b.corporateCash), "millions", "reported", "+"),
          ),
        ),
      ],
    },
  ];
  const shares = step("Shares");
  if (shares) {
    for (const [i, input] of shares.inputs.entries()) rows.push({ key: `shares-${i}`, label: `${input.label} (millions)`, style: "indent", cells: [{ value: input.value / MILLION, kind: "shares", source: input.source }] });
    rows.push({ key: "shares", label: "Shares the value is spread over (millions)", cells: [modelCell(m(b.shares), "shares", `${shares.formula}.`)] });
  } else {
    rows.push({ key: "shares", label: "Shares (millions)", cells: [modelCell(null, "shares", "", undefined, undefined, "No share count is filed for the latest period: the value cannot be put per share.")] });
  }
  rows.push({
    key: "perShare",
    label: results.headline.perShare === null ? "Subtotal per share" : "Value per share",
    style: "total",
    cells: [modelCell(b.perShare, "perShare", "Equity value ÷ shares.", undefined, tape(term("Equity value, millions", m(b.equityValue), "millions", "model"), term("Shares, millions", m(b.shares), "shares", "derived", "÷")), "No share count is filed: the value cannot be put per share.")],
  });
  if (quote && finite(results.price) && finite(b.perShare) && finite(results.headline.perShare)) {
    rows.push(
      { key: "price", label: "Share price", cells: [marketCell(results.price, quote)] },
      { key: "againstPrice", label: "Value against the price", style: "ratio", cells: [modelCell(b.perShare / results.price - 1, "percent", "Value per share ÷ share price − 1.", 1)] },
    );
  }
  return rows;
}

/** An axis value as its heading reads: 17.18x, × 0.9, a 30% haircut, 21% tax. */
export function axisText(axis: PartsAxis, value: number): string {
  switch (axis.field) {
    case "multiple":
      return `${value.toFixed(2)}x`;
    case "multipleScale":
      return `${value.toFixed(1)} times`;
    case "haircut":
      return `${percent(value, 0)} off`;
    case "taxRate":
      return `${percent(value, 0)} tax`;
  }
}

/** A label lower-cased for the middle of a sentence, leaving an acronym (FRE) as it is. */
/** Two settings of an axis as a range: "15.18x to 19.18x", "scaled 0.9 to 1.1 times". */
export function axisRange(axis: PartsAxis, low: number, high: number): string {
  return axis.field === "multipleScale" ? `scaled ${low.toFixed(1)} to ${high.toFixed(1)} times` : `${axisText(axis, low)} to ${axisText(axis, high)}`;
}

/**
 * One step of an axis, in words: "each 1.00x step in the FRE multiple", "each 10-point step in the performance fee
 * haircut", "each 0.1 step in the scale on the operating multiples", "each 5-point step in the tax rate on the listed gain".
 */
export function axisStep(axis: PartsAxis): string {
  const step = axis.values.length > 1 ? Math.abs(axis.values[1]! - axis.values[0]!) : 0;
  switch (axis.field) {
    case "multiple":
      return `each ${step.toFixed(2)}x step in the ${lowerLabel(axis.label)}`;
    case "multipleScale":
      return `each ${step.toFixed(1)} step in the scale on the operating multiples`;
    case "haircut":
    case "taxRate":
      return `each ${Math.round(step * 100)}-point step in the ${lowerLabel(axis.label)}`;
  }
}

export const lowerLabel = (text: string): string => (/^[A-Z]{2}/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));

/** Value per share by the lead assumption (rows) and the second (columns); the centre is the value in use. */
export function gridTable(results: PartsResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const grid = results.grid;
  if (!grid) return { columns: [], rows: [] };
  const midRow = Math.floor(grid.rows.values.length / 2);
  const midColumn = Math.floor(grid.columns.values.length / 2);
  return {
    columns: grid.columns.values.map((value, i) => ({ key: `c${i}`, label: grid.columns.values.length > 1 ? axisText(grid.columns, value) : "Value per share", base: i === midColumn })),
    rows: grid.rows.values.map((value, r) => ({
      key: `r${r}`,
      label: `${grid.rows.label} ${axisText(grid.rows, value)}`,
      style: r === midRow ? "total" : undefined,
      cells: grid.perShare[r]!.map((cell, c) => ({
        ...modelCell(
          cell,
          "perShare",
          `Value per share with the ${lowerLabel(grid.rows.label)} at ${axisText(grid.rows, value)}${grid.columns.values.length > 1 ? ` and the ${lowerLabel(grid.columns.label)} at ${axisText(grid.columns, grid.columns.values[c]!)}` : ""}, the other settings unchanged; every cell re-values the parts.`,
          undefined,
          undefined,
          "These settings cannot be valued.",
        ),
        base: r === midRow && c === midColumn,
      })),
    })),
  };
}

// ── The investments, bridged to the filing's own figure ──────────────────────

export const INVESTMENTS_BRIDGE_COLUMNS: SheetColumn[] = [
  { key: "value", label: "Amount" },
  { key: "counted", label: "Counted in", text: true },
];

/**
 * The investments valued, bridged line by line to the segment figure the filing states for them (KKR): each line as
 * filed (tagged or stated, opening its source) or the difference of filed figures, and where it is counted in the sum.
 * A line taken out shows as negative. Empty where the filing states no such figure.
 */
export function investmentsBridgeRows(company: CompanyFinancials, results: PartsResults): SheetRow[] {
  const bridge = results.investmentsBridge;
  if (!bridge || !bridge.lines.length) return [];
  return bridge.lines.map((line) => ({
    key: line.id,
    label: line.label,
    style: line.style === "less" ? "indent" : line.style === "start" ? undefined : "total",
    cells: [
      lineCell(company, { value: line.value, source: line.source }, "millions", "Not filed."),
      line.counted ? textCell(line.counted, line.id === "unsplit" ? `${bridge.summary}` : `Where this line is counted in the sum of the parts: ${line.counted}.`) : null,
    ],
  }));
}

// ── What the price implies ───────────────────────────────────────────────────

export const IMPLIED_PRICE_COLUMNS: SheetColumn[] = [
  { key: "value", label: "Figure" },
  { key: "gap", label: "Against implied" },
];

/** What the price implies: the lead setting at which the parts add to the market value, against the setting in use. */
export function impliedRows(results: PartsResults, quote: MarketQuote | null): SheetRow[] {
  const implied = results.priceImplied;
  if (!quote || !implied) return [];
  const b = results.valuation.bridge;
  const names = implied.parts.map((p) => p.label).join(", ");
  const rows: SheetRow[] = [
    { key: "price", label: "Share price", cells: [marketCell(results.price, quote), null] },
    { key: "value", label: "Sum of the parts, per share", cells: [modelCell(b.perShare, "perShare", "The value per share on the settings in use."), modelCell(finite(results.price) && finite(b.perShare) ? b.perShare - results.price : null, "perShare", "Value per share − share price.")] },
  ];
  if (implied.what === "feeMultiple") {
    const formula = `The multiple on every fee part (${names}) at which the sum of the parts equals the share price, the other parts as valued: ${implied.inUse !== null ? "the multiple in use + " : ""}(share price − value per share) × shares ÷ fee-related earnings of ${Math.round(implied.base / MILLION).toLocaleString("en-US")} million. Exact: the value moves in step with the multiple.`;
    rows.push(
      {
        key: "implied",
        label: `${implied.inUse !== null ? "Fee-related earnings multiple the price implies" : "Turns on every fee multiple the price implies"}${implied.caveat ? ` (${implied.caveat.split(":")[0]})` : ""}`,
        style: "total",
        cells: [
          modelCell(implied.implied, "multiple", `${formula}${implied.caveat ? ` It ${implied.caveat.replace(/^an /, "is an ")}.` : ""}`, 2),
          wordsCell("Implied", `Solved from the share price: the value is linear in the multiple, so it is exact.${implied.caveat ? ` It ${implied.caveat.replace(/^an /, "is an ")}.` : ""}`),
        ],
      },
      ...(implied.inUse !== null
        ? [{ key: "inUse", label: "Multiple in use", cells: [inputCell(implied.inUse, "multiple", "A setting in the parts table above.", undefined, { decimals: 2 }), modelCell(implied.inUse - implied.implied, "multiple", "Multiple in use − the multiple the price implies: above zero, the settings ask more of the fee business than the price does.", 2)] } satisfies SheetRow]
        : []),
    );
  } else {
    const formula = `The scale on every operating multiple (${names}) at which the sum of the parts equals the share price, the other parts as valued: 1 + (share price − value per share) × shares ÷ the operating parts' gross value of ${Math.round(implied.base / MILLION).toLocaleString("en-US")} million. Exact: the value moves in step with the scale.`;
    rows.push(
      { key: "implied", label: "Scale on the operating multiples the price implies", style: "total", cells: [modelCell(implied.implied, "number", formula, 2), wordsCell("Implied", "Solved from the share price: the value is linear in the scale, so it is exact.")] },
      { key: "inUse", label: "Scale in use (the peers' multiples as they are)", cells: [modelCell(1, "number", "The operating multiples as set in the parts table above.", 2), modelCell(1 - implied.implied, "number", "Scale in use − the scale the price implies.", 2)] },
    );
    for (const part of implied.parts) {
      rows.push({
        key: `implied-${part.id}`,
        label: `${part.label}: ${part.multipleLabel ?? "multiple"} the price implies`,
        style: "indent",
        cells: [modelCell(part.multiple!.value * implied.implied, "multiple", `${possessive(part.label)} multiple in use, ${multiple(part.multiple!.value, 2)}, × the implied scale.`, 2), null],
      });
    }
  }
  return rows;
}

/** The parts' inclusion: which are counted in the sum. */
export const partsIncluded = (settings: PartsSettings): Record<string, boolean> => Object.fromEntries(settings.parts.map((p) => [p.id, p.included]));

