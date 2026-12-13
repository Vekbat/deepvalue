// =============================================================================
// EXCESS RETURN ON BOOK
// A company that earns a return on the book its owners have in it is worth that
// book plus the present value of what it earns above the cost of equity on it.
// The return holds at its starting level, fades in a straight line to a
// terminal level, and the terminal value is the justified multiple of book,
// (terminal return − growth) ÷ (cost of equity − growth). The book grows with
// the business at the rate the capital target allows; what it earns beyond
// that growth is paid out (dividends and buybacks). Book above the target is
// valued at face, once, today.
//
// The dividend discount on the same forecast is the cross-check: the payout
// each year plus the terminal value of the book, discounted at the cost of
// equity. With clean-surplus book the two agree to the cent.
//
// Used for banks (tangible common equity, return on it) and insurers (book,
// return on equity). Pure: every figure arrives as an argument.
// =============================================================================

export interface ExcessReturnInputs {
  /** Book the return is earned on today, held at the capital target (excess removed). In currency units. */
  book: number;
  /** Book above the capital target today, valued at face; negative for a shortfall the owners must make good. */
  excessCapital: number;
  /** Shares the value is divided among; null or zero gives no per-share figure. */
  shares: number | null;
  costOfEquity: number;
  /** The return on book in the first years. */
  startingReturn: number;
  /** The return on book the company settles at, from the end of the fade on. */
  terminalReturn: number;
  /** Years the starting return holds (1 to holdYears). */
  holdYears: number;
  /** The year by which the return has faded to the terminal level; the explicit forecast ends here. */
  fadeEndYear: number;
  /** Growth of the book through the explicit years, at a constant capital ratio. */
  growth: number;
  /** Growth of the book after the explicit years. */
  terminalGrowth: number;
}

export interface ExcessReturnYear {
  year: number;
  openingBook: number;
  /** Return on opening book this year. */
  returnOnBook: number;
  earnings: number;
  /** Earnings kept to grow the book at the capital target. */
  retained: number;
  /** Earnings paid out: dividends and the buybacks the capital target allows. */
  distributions: number;
  closingBook: number;
  /** (Return − cost of equity) × opening book. */
  excessReturn: number;
  discountFactor: number;
  presentValueOfExcessReturn: number;
  presentValueOfDistributions: number;
}

export interface ExcessReturnTerminal {
  returnOnBook: number;
  growth: number;
  /** The justified multiple of book: (terminal return − growth) ÷ (cost of equity − growth). */
  multipleOfBook: number;
  /** Book at the end of the explicit years. */
  book: number;
  /** Equity value at the end of the explicit years: multiple × book. */
  equityValue: number;
  /** The part above book: (multiple − 1) × book. */
  excessValue: number;
  presentValueOfExcess: number;
  presentValueOfEquity: number;
}

export interface DividendDiscount {
  presentValueOfDistributions: number;
  presentValueOfTerminal: number;
  /** Excess capital today + distributions + terminal value, all discounted. */
  equityValue: number;
  perShare: number | null;
}

export interface ExcessReturnValuation {
  ok: true;
  inputs: ExcessReturnInputs;
  years: ExcessReturnYear[];
  presentValueOfExcessReturns: number;
  terminal: ExcessReturnTerminal;
  /** Book + excess capital + present value of the excess returns + present value of the terminal excess. */
  equityValue: number;
  perShare: number | null;
  /** Equity value ÷ book held today (book + excess capital). */
  multipleOfBook: number | null;
  /** Shares of the value: book held today, the explicit years' excess returns, the terminal excess. */
  composition: { book: number; explicitYears: number; terminal: number };
  dividendDiscount: DividendDiscount;
}

export interface ExcessReturnFailure {
  ok: false;
  reason: string;
}

export type ExcessReturnResult = ExcessReturnValuation | ExcessReturnFailure;

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** The return on book in a year: the starting return to the hold, then a straight fade to the terminal return. */
export function returnInYear(year: number, inputs: Pick<ExcessReturnInputs, "startingReturn" | "terminalReturn" | "holdYears" | "fadeEndYear">): number {
  const { startingReturn, terminalReturn, holdYears, fadeEndYear } = inputs;
  if (year <= holdYears) return startingReturn;
  if (year >= fadeEndYear) return terminalReturn;
  const share = (year - holdYears) / (fadeEndYear - holdYears);
  return startingReturn + share * (terminalReturn - startingReturn);
}

/** Why the inputs cannot be valued, or null when they can. */
export function invalidInputs(inputs: ExcessReturnInputs): string | null {
  const numbers: [string, number][] = [
    ["book", inputs.book],
    ["excess capital", inputs.excessCapital],
    ["cost of equity", inputs.costOfEquity],
    ["starting return", inputs.startingReturn],
    ["terminal return", inputs.terminalReturn],
    ["growth", inputs.growth],
    ["terminal growth", inputs.terminalGrowth],
  ];
  const missing = numbers.filter(([, value]) => !finite(value)).map(([name]) => name);
  if (missing.length) return `No ${missing.join(", ")} to value on.`;
  if (inputs.book <= 0) return "Book is zero or negative: there is nothing for a return to be earned on.";
  if (!Number.isInteger(inputs.holdYears) || !Number.isInteger(inputs.fadeEndYear) || inputs.holdYears < 0 || inputs.fadeEndYear < Math.max(inputs.holdYears, 1)) {
    return "The fade must end on or after the last year at the starting return, and in year 1 or later.";
  }
  // Decimal stresses can turn mathematical equality into a tiny positive
  // denominator (2.5% less 100 bp versus 1.5%). Match the workbook.
  if (inputs.costOfEquity - inputs.terminalGrowth <= 1e-12) return "The cost of equity must be above terminal growth for the terminal value to be finite.";
  return null;
}

export function valueExcessReturn(inputs: ExcessReturnInputs): ExcessReturnResult {
  const reason = invalidInputs(inputs);
  if (reason) return { ok: false, reason };
  const r = inputs.costOfEquity;
  const years: ExcessReturnYear[] = [];
  let book = inputs.book;
  for (let year = 1; year <= inputs.fadeEndYear; year += 1) {
    const returnOnBook = returnInYear(year, inputs);
    const earnings = returnOnBook * book;
    const retained = inputs.growth * book;
    const closingBook = book + retained;
    const distributions = earnings - retained;
    const excessReturn = (returnOnBook - r) * book;
    const discountFactor = 1 / (1 + r) ** year;
    years.push({
      year,
      openingBook: book,
      returnOnBook,
      earnings,
      retained,
      distributions,
      closingBook,
      excessReturn,
      discountFactor,
      presentValueOfExcessReturn: excessReturn * discountFactor,
      presentValueOfDistributions: distributions * discountFactor,
    });
    book = closingBook;
  }
  const last = years[years.length - 1]!;
  const g = inputs.terminalGrowth;
  const multipleOfBook = (inputs.terminalReturn - g) / (r - g);
  const terminalEquity = multipleOfBook * last.closingBook;
  const terminal: ExcessReturnTerminal = {
    returnOnBook: inputs.terminalReturn,
    growth: g,
    multipleOfBook,
    book: last.closingBook,
    equityValue: terminalEquity,
    excessValue: terminalEquity - last.closingBook,
    presentValueOfExcess: (terminalEquity - last.closingBook) * last.discountFactor,
    presentValueOfEquity: terminalEquity * last.discountFactor,
  };
  const presentValueOfExcessReturns = years.reduce((sum, year) => sum + year.presentValueOfExcessReturn, 0);
  const heldToday = inputs.book + inputs.excessCapital;
  const equityValue = heldToday + presentValueOfExcessReturns + terminal.presentValueOfExcess;
  const shares = finite(inputs.shares) && inputs.shares > 0 ? inputs.shares : null;
  const presentValueOfDistributions = years.reduce((sum, year) => sum + year.presentValueOfDistributions, 0);
  const ddmValue = inputs.excessCapital + presentValueOfDistributions + terminal.presentValueOfEquity;
  return {
    ok: true,
    inputs,
    years,
    presentValueOfExcessReturns,
    terminal,
    equityValue,
    perShare: shares ? equityValue / shares : null,
    multipleOfBook: heldToday > 0 ? equityValue / heldToday : null,
    composition: { book: heldToday, explicitYears: presentValueOfExcessReturns, terminal: terminal.presentValueOfExcess },
    dividendDiscount: {
      presentValueOfDistributions,
      presentValueOfTerminal: terminal.presentValueOfEquity,
      equityValue: ddmValue,
      perShare: shares ? ddmValue / shares : null,
    },
  };
}

/** Value per share, or null when the inputs cannot be valued or there are no shares. */
export const perShareAt = (inputs: ExcessReturnInputs): number | null => {
  const result = valueExcessReturn(inputs);
  return result.ok ? result.perShare : null;
};

/**
 * The flat return on book (the same in every year and after) at which the value equals a market value. The value
 * is linear in a flat return, so two evaluations solve it exactly. Null when the inputs cannot be valued.
 */
export function impliedFlatReturn(inputs: ExcessReturnInputs, marketValue: number): number | null {
  if (!finite(marketValue)) return null;
  const at = (value: number): number | null => {
    const result = valueExcessReturn({ ...inputs, startingReturn: value, terminalReturn: value });
    return result.ok ? result.equityValue : null;
  };
  const r = inputs.costOfEquity;
  const low = at(r);
  const high = at(r + 0.01);
  if (low === null || high === null || high === low) return null;
  return r + ((marketValue - low) / (high - low)) * 0.01;
}

export interface ValueGrid {
  /** Row values: the cost of equity. */
  costsOfEquity: number[];
  /** Column values: the terminal return. */
  terminalReturns: number[];
  /** Value per share by row then column; null where the inputs cannot be valued. */
  perShare: (number | null)[][];
}

/** Value per share for each cost of equity (rows) and terminal return (columns), every other input held. */
export function costOfEquityByTerminalReturn(inputs: ExcessReturnInputs, costsOfEquity: number[], terminalReturns: number[]): ValueGrid {
  return {
    costsOfEquity,
    terminalReturns,
    perShare: costsOfEquity.map((costOfEquity) => terminalReturns.map((terminalReturn) => perShareAt({ ...inputs, costOfEquity, terminalReturn }))),
  };
}

/** Steps either side of a centre: centre + k × step for k = −n…n, rounded to a hundredth of a point. */
export const stepsAround = (centre: number, step: number, n: number): number[] =>
  Array.from({ length: 2 * n + 1 }, (_, i) => Math.round((centre + (i - n) * step) * 1e6) / 1e6);
