// =============================================================================
// FORMULA EVALUATION
// Works out the value of every formula in a workbook model, for the subset of
// Excel the exporter writes: arithmetic, comparisons, cell and range
// references across sheets, and IF, AND, OR, MAX, MIN, ABS, SUM, IRR, and,
// for a peer multiple's spread, COUNT, MEDIAN and QUARTILE (inclusive, as
// QUARTILE.INC is: the method engines/shared/statistics.ts uses).
//
// Two uses. The exporter stores each result beside its formula, so the file
// shows the right numbers before Excel has recalculated it. And the tests
// compare these results with the engines, which is how the workbook's formulas
// are known to say the same thing as the app.
// =============================================================================

import { solveIrr } from "@/engines/shared/financialMath";
import { percentile } from "@/engines/shared/statistics";
import type { CellValue, SheetModel, WorkbookModel } from "./model";

type Token =
  | { type: "number"; value: number }
  | { type: "string"; value: string }
  | { type: "name"; value: string }
  | { type: "ref"; sheet: string | null; cell: string }
  | { type: "op"; value: string };

const REF = /^(?:'((?:[^']|'')+)'!|([A-Za-z_][A-Za-z0-9_]*)!)?\$?([A-Z]{1,3})\$?(\d+)/;

function tokenize(formula: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < formula.length) {
    const rest = formula.slice(i);
    const char = rest[0]!;
    if (/\s/.test(char)) {
      i += 1;
      continue;
    }
    const number = /^\d+\.?\d*(?:[eE][+-]?\d+)?|^\.\d+/.exec(rest);
    if (number) {
      tokens.push({ type: "number", value: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    if (char === '"') {
      const end = rest.indexOf('"', 1);
      if (end < 0) throw new Error(`Unclosed text in formula: ${formula}`);
      tokens.push({ type: "string", value: rest.slice(1, end) });
      i += end + 1;
      continue;
    }
    const ref = REF.exec(rest);
    // A function name such as MAX( also starts with capitals; a reference never ends in "(".
    if (ref && rest[ref[0].length] !== "(") {
      tokens.push({ type: "ref", sheet: (ref[1]?.replace(/''/g, "'") ?? ref[2]) || null, cell: `${ref[3]}${ref[4]}` });
      i += ref[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
    if (name) {
      tokens.push({ type: "name", value: name[0].toUpperCase() });
      i += name[0].length;
      continue;
    }
    const op = /^(<>|<=|>=|[-+*/^=<>(),:])/.exec(rest);
    if (op) {
      tokens.push({ type: "op", value: op[0] });
      i += op[0].length;
      continue;
    }
    throw new Error(`Cannot read "${rest.slice(0, 12)}" in formula: ${formula}`);
  }
  return tokens;
}

/** A value, or the cells of a range, as a function argument. */
type Argument = CellValue | CellValue[];

const toNumber = (value: CellValue): number => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null || value === "") return 0;
  const parsed = Number(value);
  if (Number.isNaN(parsed)) throw new Error(`"${value}" is not a number.`);
  return parsed;
};

const toBoolean = (value: CellValue): boolean =>
  typeof value === "boolean" ? value : typeof value === "number" ? value !== 0 : value !== null && value !== "";

/**
 * Excel's comparison rules, for the cases the exporter writes. An empty cell
 * equals both zero and empty text. A number never equals a text, and sorts
 * before it, so 0 = "" is false while an empty cell = "" is true.
 */
function compare(left: CellValue, right: CellValue, op: string): boolean {
  let a: number | string | boolean = left ?? (typeof right === "number" ? 0 : typeof right === "boolean" ? false : "");
  let b: number | string | boolean = right ?? (typeof left === "number" ? 0 : typeof left === "boolean" ? false : "");
  if (typeof a === "string" && typeof b === "string") {
    a = a.toLowerCase();
    b = b.toLowerCase();
  } else if (typeof a !== typeof b) {
    // Mixed kinds: numbers sort before text, text before TRUE and FALSE.
    const rank = (value: number | string | boolean): number => (typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2);
    a = rank(a);
    b = rank(b);
    if (op === "=") return false;
    if (op === "<>") return true;
  }
  switch (op) {
    case "=":
      return a === b;
    case "<>":
      return a !== b;
    case "<":
      return a < b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    default:
      return a >= b;
  }
}

const numbersIn = (args: Argument[]): number[] =>
  args.flatMap((arg) =>
    Array.isArray(arg)
      ? arg.filter((value): value is number => typeof value === "number")
      : arg === null || arg === ""
        ? []
        : [toNumber(arg)],
  );

class Evaluator {
  private readonly sheets = new Map<string, SheetModel>();
  private readonly done = new Set<string>();
  private readonly inProgress = new Set<string>();

  constructor(workbook: WorkbookModel) {
    for (const sheet of workbook.sheets) this.sheets.set(sheet.name, sheet);
  }

  /** The value of a cell, evaluating its formula first if it has one. */
  cellValue(sheetName: string, cell: string): CellValue {
    const sheet = this.sheets.get(sheetName);
    if (!sheet) throw new Error(`A formula refers to a sheet that does not exist: "${sheetName}".`);
    const model = sheet.cells.get(cell);
    if (!model) return null;
    if (model.formula === undefined) return model.value ?? null;

    const key = `${sheetName}!${cell}`;
    if (this.done.has(key)) return model.result ?? null;
    if (this.inProgress.has(key)) throw new Error(`Circular reference at ${key}.`);
    this.inProgress.add(key);
    try {
      model.result = new Parser(tokenize(model.formula), sheetName, this, model.formula).parse();
    } catch (error) {
      throw new Error(`${key}: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.inProgress.delete(key);
    this.done.add(key);
    return model.result;
  }

  range(sheetName: string, from: string, to: string): CellValue[] {
    const split = (cell: string): [number, number] => {
      const match = /^([A-Z]+)(\d+)$/.exec(cell)!;
      const column = [...match[1]!].reduce((acc, letter) => acc * 26 + letter.charCodeAt(0) - 64, 0);
      return [column, Number(match[2])];
    };
    const [c1, r1] = split(from);
    const [c2, r2] = split(to);
    const values: CellValue[] = [];
    for (let row = Math.min(r1, r2); row <= Math.max(r1, r2); row += 1) {
      for (let column = Math.min(c1, c2); column <= Math.max(c1, c2); column += 1) {
        let letters = "";
        for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
        values.push(this.cellValue(sheetName, `${letters}${row}`));
      }
    }
    return values;
  }

  evaluateAll(): void {
    for (const sheet of this.sheets.values()) {
      for (const cell of sheet.cells.keys()) this.cellValue(sheet.name, cell);
    }
  }
}

class Parser {
  private position = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly sheet: string,
    private readonly evaluator: Evaluator,
    private readonly source: string,
  ) {}

  parse(): CellValue {
    const value = this.comparison();
    if (this.position < this.tokens.length) throw new Error(`Unexpected text after the end of the formula: ${this.source}`);
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private isOp(...values: string[]): boolean {
    const token = this.peek();
    return token?.type === "op" && values.includes(token.value);
  }

  private take(): Token {
    const token = this.tokens[this.position];
    if (!token) throw new Error(`The formula ends early: ${this.source}`);
    this.position += 1;
    return token;
  }

  private expect(value: string): void {
    const token = this.take();
    if (token.type !== "op" || token.value !== value) throw new Error(`Expected "${value}" in formula: ${this.source}`);
  }

  private comparison(): CellValue {
    const left = this.additive();
    if (this.isOp("=", "<>", "<", ">", "<=", ">=")) {
      const op = (this.take() as { value: string }).value;
      return compare(left, this.additive(), op);
    }
    return left;
  }

  private additive(): CellValue {
    let left = this.term();
    while (this.isOp("+", "-")) {
      const op = (this.take() as { value: string }).value;
      const right = toNumber(this.term());
      left = op === "+" ? toNumber(left) + right : toNumber(left) - right;
    }
    return left;
  }

  private term(): CellValue {
    let left = this.power();
    while (this.isOp("*", "/")) {
      const op = (this.take() as { value: string }).value;
      const right = toNumber(this.power());
      if (op === "/" && right === 0) throw new Error("Division by zero.");
      left = op === "*" ? toNumber(left) * right : toNumber(left) / right;
    }
    return left;
  }

  private power(): CellValue {
    const base = this.unary();
    if (this.isOp("^")) {
      this.take();
      return toNumber(base) ** toNumber(this.power());
    }
    return base;
  }

  private unary(): CellValue {
    if (this.isOp("-")) {
      this.take();
      return -toNumber(this.unary());
    }
    if (this.isOp("+")) {
      this.take();
      return toNumber(this.unary());
    }
    return this.primary();
  }

  private primary(): CellValue {
    const token = this.take();
    if (token.type === "number" || token.type === "string") return token.value;
    if (token.type === "ref") return this.evaluator.cellValue(token.sheet ?? this.sheet, token.cell);
    if (token.type === "op" && token.value === "(") {
      const value = this.comparison();
      this.expect(")");
      return value;
    }
    if (token.type === "name") {
      if (token.value === "TRUE") return true;
      if (token.value === "FALSE") return false;
      return this.call(token.value);
    }
    throw new Error(`Unexpected "${token.value}" in formula: ${this.source}`);
  }

  /** One function argument: a range when it is written as one, else a value. */
  private argument(): Argument {
    const first = this.peek();
    const second = this.tokens[this.position + 1];
    const third = this.tokens[this.position + 2];
    if (first?.type === "ref" && second?.type === "op" && second.value === ":" && third?.type === "ref") {
      this.position += 3;
      return this.evaluator.range(first.sheet ?? this.sheet, first.cell, third.cell);
    }
    return this.comparison();
  }

  private call(name: string): CellValue {
    this.expect("(");

    // IF evaluates only the branch it takes, as Excel does, so a guarded division never runs.
    if (name === "IF") {
      const condition = toBoolean(this.comparison());
      this.expect(",");
      const whenTrue = this.branch(condition);
      let whenFalse: CellValue = false;
      if (this.isOp(",")) {
        this.take();
        whenFalse = this.branch(!condition);
      }
      this.expect(")");
      return condition ? whenTrue : whenFalse;
    }

    const args: Argument[] = [];
    if (!this.isOp(")")) {
      args.push(this.argument());
      while (this.isOp(",")) {
        this.take();
        args.push(this.argument());
      }
    }
    this.expect(")");

    const scalar = (index: number): CellValue => {
      const arg = args[index];
      if (Array.isArray(arg)) throw new Error(`${name} was given a range where it needs one value.`);
      return arg ?? null;
    };

    switch (name) {
      case "AND":
        return args.every((arg) => (Array.isArray(arg) ? arg.every(toBoolean) : toBoolean(arg)));
      case "OR":
        return args.some((arg) => (Array.isArray(arg) ? arg.some(toBoolean) : toBoolean(arg)));
      case "MAX":
        return Math.max(...numbersIn(args), Number.NEGATIVE_INFINITY) === Number.NEGATIVE_INFINITY ? 0 : Math.max(...numbersIn(args));
      case "MIN":
        return numbersIn(args).length === 0 ? 0 : Math.min(...numbersIn(args));
      case "ABS":
        return Math.abs(toNumber(scalar(0)));
      case "SUM":
        return numbersIn(args).reduce((acc, value) => acc + value, 0);
      // As Excel: the numbers among the arguments; text and empty cells in a range are left out.
      case "COUNT":
        return args.flatMap((arg) => (Array.isArray(arg) ? arg : [arg])).filter((value) => typeof value === "number").length;
      case "MEDIAN":
      // QUARTILE, not QUARTILE.INC: the same figure, and every Excel reads it without a prefix in the file.
      case "QUARTILE": {
        const values = numbersIn(name === "MEDIAN" ? args : args.slice(0, 1)).sort((a, b) => a - b);
        if (values.length === 0) throw new Error(`${name} has no numbers to work on.`);
        if (name === "MEDIAN") return percentile(values, 0.5);
        const quart = toNumber(scalar(1));
        if (![0, 1, 2, 3, 4].includes(quart)) throw new Error(`${name} needs a quartile from 0 to 4.`);
        return percentile(values, quart / 4);
      }
      case "IRR": {
        const flows = numbersIn(args.slice(0, 1));
        const rate = solveIrr(flows);
        if (rate === null) throw new Error("IRR has no solution for these cash flows.");
        return rate;
      }
      default:
        throw new Error(`The function ${name} is not one the exporter writes.`);
    }
  }

  /** Evaluates an IF branch when it is the one taken; otherwise steps over it. */
  private branch(taken: boolean): CellValue {
    if (taken) return this.comparison();
    let depth = 0;
    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position]!;
      if (token.type === "op") {
        if (token.value === "(") depth += 1;
        else if (token.value === ")") {
          if (depth === 0) break;
          depth -= 1;
        } else if (token.value === "," && depth === 0) break;
      }
      this.position += 1;
    }
    return null;
  }
}

/**
 * Evaluates every formula in the workbook, storing each result on its cell.
 * Throws, naming the cell, when a formula cannot be evaluated.
 */
export function evaluateWorkbook(workbook: WorkbookModel): WorkbookModel {
  for (const sheet of workbook.sheets) {
    for (const cell of sheet.cells.values()) {
      if (cell.formula !== undefined) delete cell.result;
    }
  }
  new Evaluator(workbook).evaluateAll();
  return workbook;
}
