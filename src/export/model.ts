// =============================================================================
// WORKBOOK MODEL
// A workbook described as plain data: sheets of cells holding values or
// formulas. The exporter builds this first, evaluates its formulas (see
// formulas.ts) so every formula cell carries its result, and only then writes
// it out as an Excel file. Keeping the description apart from the file format
// means the formulas can be tested against the engines without opening Excel.
// =============================================================================

export type CellValue = number | string | boolean | null;

/** What a cell is, which decides how it is set: the same colour code the app uses. */
export type CellRole =
  | "title"
  | "subtitle"
  | "header"
  | "section"
  | "label"
  | "note"
  /** A number the reader may change: blue. */
  | "input"
  /** Read from a filing: green. */
  | "reported"
  /** Derived from the filings: italic. */
  | "derived"
  /** Estimated: italic, with a note. */
  | "estimated"
  /** Computed, by a formula in the workbook or by the app: black. */
  | "model"
  | "missing";

export interface CellStyle {
  role?: CellRole;
  numFmt?: string;
  bold?: boolean;
  italic?: boolean;
  align?: "left" | "right" | "center";
  indent?: number;
  wrap?: boolean;
  /** Width in columns of a full-width notice beginning in column A. */
  span?: number;
  /** A rule above the cell, as on a total. */
  ruleAbove?: boolean;
}

export interface CellModel {
  /** A constant. Ignored when `formula` is set. */
  value?: CellValue;
  /** An Excel formula, without the leading "=". */
  formula?: string;
  /** The formula's value, filled in by `evaluateWorkbook`. */
  result?: CellValue;
  style?: CellStyle;
}

export interface SheetModel {
  name: string;
  cells: Map<string, CellModel>;
  /** Column widths in characters, from column A. */
  widths: number[];
  /** Rows and columns that stay in view when the sheet scrolls. */
  frozen?: { rows: number; columns: number };
  /** Cells that offer a list to pick from. */
  lists?: { address: string; options: string[] }[];
  /** Custom input constraints. Pasted edits also need corresponding formula guards. */
  validations?: { address: string; formula: string; error: string }[];
}

export interface WorkbookModel {
  title: string;
  sheets: SheetModel[];
}

/** 1 → "A", 27 → "AA". */
export function columnLetter(index: number): string {
  let letters = "";
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

export const address = (column: number, row: number): string => `${columnLetter(column)}${row}`;

export function createSheet(name: string, widths: number[]): SheetModel {
  return { name, cells: new Map(), widths };
}

/** A reference to a cell on another sheet, quoted as Excel requires. */
export const onSheet = (sheet: string, cell: string): string => `'${sheet.replace(/'/g, "''")}'!${cell}`;

export function setValue(sheet: SheetModel, cell: string, value: CellValue, style?: CellStyle): void {
  sheet.cells.set(cell, { value, ...(style ? { style } : {}) });
}

export function setFormula(sheet: SheetModel, cell: string, formula: string, style?: CellStyle): void {
  sheet.cells.set(cell, { formula, ...(style ? { style } : {}) });
}

export function findSheet(workbook: WorkbookModel, name: string): SheetModel {
  const sheet = workbook.sheets.find((entry) => entry.name === name);
  if (!sheet) throw new Error(`The workbook has no sheet named "${name}".`);
  return sheet;
}

/** The value a cell shows: its constant, or its formula's result. */
export function shown(cell: CellModel | undefined): CellValue {
  if (!cell) return null;
  return cell.formula !== undefined ? (cell.result ?? null) : (cell.value ?? null);
}
