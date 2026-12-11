// =============================================================================
// THE BANK WORKBOOK
// A bank's export: the excess return written as live formulas that read their
// blue inputs (change the cost of equity or the ROTCE in Excel and the value
// moves, as it does in the app), then the capital, the credit stress, the
// peers, the deals and the bank lines as the app computed them, and the three
// statements. The formulas mirror engines/equity/excessReturn.ts line for line;
// a test evaluates them and compares the result with the engine. Pure.
// =============================================================================

import {
  bankLinesTable,
  bankStatementRows,
  bankCompsView,
  buildUpTable,
  capitalRows,
  cet1HistoryTable,
  chargeOffTable,
  dealRows,
  DEAL_COLUMNS,
  NOT_A_BANK_STATEMENT_WORDS,
  payoutRows,
  PEER_COLUMNS,
  peerTableRows,
  stressTable,
  SUMMARY_COLUMN,
} from "@/components/tabs/bank/tables";
import type { CompanyFinancials } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import type { BankResults } from "@/workspace/kinds/bank";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { money, moneyUnit, setDisplayCurrency } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { label, section, title, writeTable } from "../build";
import { evaluateWorkbook } from "../formulas";
import { address, columnLetter, createSheet, setFormula, setValue, type CellStyle, type SheetModel, type WorkbookModel } from "../model";

export interface BankWorkbookInput {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  results: BankResults;
  /** The peers in use on the Comps tab (the starting peers, less any taken out, plus any added). */
  peers: { starting: Record<string, KindPeerFigures>; added: KindPeerFigures[]; removed: string[] };
  deals: KindDeal[];
  /** ISO date of the export; passed in so the builder stays pure. */
  generatedOn: string;
}

export const BANK_SHEET = {
  value: "Excess return",
  capital: "Capital",
  comps: "Comps",
  precedents: "Precedents",
  lines: "Bank lines",
  financials: "Financials",
} as const;

const MILLION = 1_000_000;
const FORMAT = {
  millions: "#,##0;(#,##0);0",
  perShare: (): string => {
    const sign = /[A-Z]$/.test(money()) ? `${money()} ` : money();
    return `"${sign}"#,##0.00;("${sign}"#,##0.00)`;
  },
  percent: (places: number): string => `0.${"0".repeat(places)}%;(0.${"0".repeat(places)}%)`,
  multiple: '0.00"x"',
  shares: "#,##0.0",
  number: (places: number): string => (places ? `0.${"0".repeat(places)}` : "0"),
};

/** Rows of the excess-return sheet, exported so the tests can find cells by meaning. Single values sit in column B. */
export const ER_ROW = {
  inputs: 4,
  tce: 5,
  cet1Capital: 6,
  rwa: 7,
  target: 8,
  addExcess: 9,
  shares: 10,
  costOfEquity: 11,
  startingReturn: 12,
  terminalReturn: 13,
  holdYears: 14,
  fadeEndYear: 15,
  growth: 16,
  terminalGrowth: 17,
  derivedSection: 19,
  excessCapital: 20,
  bookHeld: 21,
  yearSection: 23,
  year: 24,
  period: 25,
  openingBook: 26,
  rotce: 27,
  earnings: 28,
  retained: 29,
  distributions: 30,
  closingBook: 31,
  excessReturn: 32,
  discount: 33,
  pvExcess: 34,
  pvDistributions: 35,
  terminalSection: 37,
  multipleOfBook: 38,
  bookAtEnd: 39,
  terminalExcess: 40,
  pvTerminal: 41,
  valueSection: 43,
  valueBook: 44,
  valueExcessCapital: 45,
  valueExplicit: 46,
  valueTerminal: 47,
  equityValue: 48,
  valueShares: 49,
  perShare: 50,
  ddmEquity: 51,
  ddmPerShare: 52,
  sharePrice: 53,
  againstPrice: 54,
  checkSection: 56,
  appValue: 57,
  difference: 58,
} as const;

/** The first year's column: C. */
const FIRST_YEAR_COLUMN = 3;
const B = (row: number): string => `$B$${row}`;

function buildExcessReturn(input: BankWorkbookInput): SheetModel {
  const { results, company, quote } = input;
  const er = results.excessReturn;
  const years = er.ok ? er.years.length : results.settings.fadeEndYear;
  const sheet = createSheet(BANK_SHEET.value, [50, 14, ...new Array<number>(years).fill(12)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(
    sheet,
    `Excess return on tangible book: ${company.identity.name}`,
    `${moneyUnit()}; shares in millions. Blue cells are yours to change; black cells are formulas. The year the fade ends is fixed by the year columns.`,
  );
  const f = results.figures;
  const s = results.settings;
  const pos = results.capital.position;
  const m = (value: number | null | undefined): number | null => (typeof value === "number" && Number.isFinite(value) ? value / MILLION : null);
  const value = (row: number, text: string, v: number | null, style: CellStyle): void => {
    label(sheet, row, text);
    setValue(sheet, `B${row}`, v, v === null ? { role: "missing" } : style);
  };
  section(sheet, ER_ROW.inputs, "Inputs", 2 + years);
  value(ER_ROW.tce, "Tangible common equity", m(f?.tangibleCommonEquity), { role: "derived", numFmt: FORMAT.millions });
  value(ER_ROW.cet1Capital, "CET1 capital", m(pos?.held ?? null), { role: "reported", numFmt: FORMAT.millions });
  value(ER_ROW.rwa, "Risk-weighted assets", m(pos?.base ?? null), { role: "reported", numFmt: FORMAT.millions });
  value(ER_ROW.target, "CET1 target", pos ? s.capitalTarget : null, { role: "input", numFmt: FORMAT.percent(2) });
  value(ER_ROW.addExcess, "Add CET1 above the target to the value (1 yes, 0 no)", pos && s.addExcessCapital ? 1 : 0, { role: "input", numFmt: "0" });
  value(ER_ROW.shares, "Shares outstanding", m(f?.shares), { role: "derived", numFmt: FORMAT.shares });
  value(ER_ROW.costOfEquity, "Cost of equity", s.costOfEquity, { role: "input", numFmt: FORMAT.percent(2) });
  value(ER_ROW.startingReturn, "Starting ROTCE", s.startingReturn, { role: "input", numFmt: FORMAT.percent(1) });
  value(ER_ROW.terminalReturn, "Terminal ROTCE", s.terminalReturn, { role: "input", numFmt: FORMAT.percent(1) });
  value(ER_ROW.holdYears, "Years at the starting ROTCE", s.holdYears, { role: "input", numFmt: "0" });
  value(ER_ROW.fadeEndYear, "Year the fade ends (fixed: one column a year)", years, { role: "model", numFmt: "0" });
  value(ER_ROW.growth, "Tangible book growth", s.growth, { role: "input", numFmt: FORMAT.percent(1) });
  value(ER_ROW.terminalGrowth, "Terminal growth", s.terminalGrowth, { role: "input", numFmt: FORMAT.percent(1) });

  const money0 = { role: "model" as const, numFmt: FORMAT.millions };
  section(sheet, ER_ROW.derivedSection, "Capital held at the target", 2 + years);
  label(sheet, ER_ROW.excessCapital, "CET1 above the target, at face (zero when not added)");
  setFormula(sheet, `B${ER_ROW.excessCapital}`, `IF(${B(ER_ROW.addExcess)}=1,${B(ER_ROW.cet1Capital)}-${B(ER_ROW.target)}*${B(ER_ROW.rwa)},0)`, money0);
  label(sheet, ER_ROW.bookHeld, "Tangible book held at the target");
  setFormula(sheet, `B${ER_ROW.bookHeld}`, `${B(ER_ROW.tce)}-${B(ER_ROW.excessCapital)}`, money0);

  section(sheet, ER_ROW.yearSection, "Year by year", 2 + years);
  label(sheet, ER_ROW.year, "Year");
  label(sheet, ER_ROW.period, "Year ending");
  const build = er.ok ? buildUpTable(results) : null;
  const rows: [number, string][] = [
    [ER_ROW.openingBook, "Opening tangible book"],
    [ER_ROW.rotce, "ROTCE"],
    [ER_ROW.earnings, "Earnings to common"],
    [ER_ROW.retained, "Kept to grow the book"],
    [ER_ROW.distributions, "Paid out: dividends and buybacks"],
    [ER_ROW.closingBook, "Closing tangible book"],
    [ER_ROW.excessReturn, "Excess return"],
    [ER_ROW.discount, "Discount factor"],
    [ER_ROW.pvExcess, "Present value of the excess"],
    [ER_ROW.pvDistributions, "Present value of the payout"],
  ];
  for (const [row, text] of rows) label(sheet, row, text, { bold: row === ER_ROW.excessReturn || row === ER_ROW.pvExcess });
  for (let i = 0; i < years; i += 1) {
    const col = columnLetter(FIRST_YEAR_COLUMN + i);
    const prev = columnLetter(FIRST_YEAR_COLUMN + i - 1);
    const at = (row: number): string => `${col}${row}`;
    setValue(sheet, at(ER_ROW.year), i + 1, { role: "header", align: "right" });
    setValue(sheet, at(ER_ROW.period), build?.columns[i]?.label ?? `Year ${i + 1}`, { role: "header", align: "right" });
    setFormula(sheet, at(ER_ROW.openingBook), i === 0 ? B(ER_ROW.bookHeld) : `${prev}${ER_ROW.closingBook}`, money0);
    setFormula(
      sheet,
      at(ER_ROW.rotce),
      `IF(${at(ER_ROW.year)}<=${B(ER_ROW.holdYears)},${B(ER_ROW.startingReturn)},IF(${at(ER_ROW.year)}>=${B(ER_ROW.fadeEndYear)},${B(ER_ROW.terminalReturn)},` +
        `${B(ER_ROW.startingReturn)}+(${at(ER_ROW.year)}-${B(ER_ROW.holdYears)})/(${B(ER_ROW.fadeEndYear)}-${B(ER_ROW.holdYears)})*(${B(ER_ROW.terminalReturn)}-${B(ER_ROW.startingReturn)})))`,
      { role: "model", numFmt: FORMAT.percent(1) },
    );
    setFormula(sheet, at(ER_ROW.earnings), `${at(ER_ROW.rotce)}*${at(ER_ROW.openingBook)}`, money0);
    setFormula(sheet, at(ER_ROW.retained), `${B(ER_ROW.growth)}*${at(ER_ROW.openingBook)}`, money0);
    setFormula(sheet, at(ER_ROW.distributions), `${at(ER_ROW.earnings)}-${at(ER_ROW.retained)}`, money0);
    setFormula(sheet, at(ER_ROW.closingBook), `${at(ER_ROW.openingBook)}+${at(ER_ROW.retained)}`, money0);
    setFormula(sheet, at(ER_ROW.excessReturn), `(${at(ER_ROW.rotce)}-${B(ER_ROW.costOfEquity)})*${at(ER_ROW.openingBook)}`, { ...money0, bold: true });
    setFormula(sheet, at(ER_ROW.discount), `1/(1+${B(ER_ROW.costOfEquity)})^${at(ER_ROW.year)}`, { role: "model", numFmt: FORMAT.number(4) });
    setFormula(sheet, at(ER_ROW.pvExcess), `${at(ER_ROW.excessReturn)}*${at(ER_ROW.discount)}`, { ...money0, bold: true });
    setFormula(sheet, at(ER_ROW.pvDistributions), `${at(ER_ROW.distributions)}*${at(ER_ROW.discount)}`, money0);
  }
  const first = columnLetter(FIRST_YEAR_COLUMN);
  const last = columnLetter(FIRST_YEAR_COLUMN + years - 1);
  const range = (row: number): string => `${first}${row}:${last}${row}`;

  section(sheet, ER_ROW.terminalSection, "Terminal value at the end of the last year", 2 + years);
  label(sheet, ER_ROW.multipleOfBook, "Justified multiple of book: (terminal ROTCE − growth) ÷ (cost of equity − growth)");
  setFormula(sheet, `B${ER_ROW.multipleOfBook}`, `(${B(ER_ROW.terminalReturn)}-${B(ER_ROW.terminalGrowth)})/(${B(ER_ROW.costOfEquity)}-${B(ER_ROW.terminalGrowth)})`, { role: "model", numFmt: FORMAT.multiple });
  label(sheet, ER_ROW.bookAtEnd, "Tangible book at the end of the last year");
  setFormula(sheet, `B${ER_ROW.bookAtEnd}`, `${last}${ER_ROW.closingBook}`, money0);
  label(sheet, ER_ROW.terminalExcess, "Terminal excess: (multiple − 1) × book");
  setFormula(sheet, `B${ER_ROW.terminalExcess}`, `(B${ER_ROW.multipleOfBook}-1)*B${ER_ROW.bookAtEnd}`, money0);
  label(sheet, ER_ROW.pvTerminal, "Present value of the terminal excess");
  setFormula(sheet, `B${ER_ROW.pvTerminal}`, `B${ER_ROW.terminalExcess}*${last}${ER_ROW.discount}`, money0);

  section(sheet, ER_ROW.valueSection, "Value", 2 + years);
  label(sheet, ER_ROW.valueBook, "Tangible book held at the target");
  setFormula(sheet, `B${ER_ROW.valueBook}`, `B${ER_ROW.bookHeld}`, money0);
  label(sheet, ER_ROW.valueExcessCapital, "Plus CET1 above the target", { indent: 1 });
  setFormula(sheet, `B${ER_ROW.valueExcessCapital}`, `B${ER_ROW.excessCapital}`, money0);
  label(sheet, ER_ROW.valueExplicit, "Plus present value of the excess returns", { indent: 1 });
  setFormula(sheet, `B${ER_ROW.valueExplicit}`, `SUM(${range(ER_ROW.pvExcess)})`, money0);
  label(sheet, ER_ROW.valueTerminal, "Plus present value of the terminal excess", { indent: 1 });
  setFormula(sheet, `B${ER_ROW.valueTerminal}`, `B${ER_ROW.pvTerminal}`, money0);
  label(sheet, ER_ROW.equityValue, "Equity value", { bold: true, ruleAbove: true });
  setFormula(sheet, `B${ER_ROW.equityValue}`, `SUM(B${ER_ROW.valueBook}:B${ER_ROW.valueTerminal})`, { ...money0, bold: true, ruleAbove: true });
  label(sheet, ER_ROW.valueShares, "Shares outstanding");
  setFormula(sheet, `B${ER_ROW.valueShares}`, B(ER_ROW.shares), { role: "model", numFmt: FORMAT.shares });
  label(sheet, ER_ROW.perShare, "Value per share", { bold: true, ruleAbove: true });
  setFormula(sheet, `B${ER_ROW.perShare}`, `IF(B${ER_ROW.valueShares}>0,B${ER_ROW.equityValue}/B${ER_ROW.valueShares},0)`, { role: "model", numFmt: FORMAT.perShare(), bold: true, ruleAbove: true });
  label(sheet, ER_ROW.ddmEquity, "Cross-check: dividend discount on the same forecast (equity value)");
  setFormula(sheet, `B${ER_ROW.ddmEquity}`, `B${ER_ROW.excessCapital}+SUM(${range(ER_ROW.pvDistributions)})+B${ER_ROW.multipleOfBook}*B${ER_ROW.bookAtEnd}*${last}${ER_ROW.discount}`, money0);
  label(sheet, ER_ROW.ddmPerShare, "Cross-check: dividend discount per share");
  setFormula(sheet, `B${ER_ROW.ddmPerShare}`, `IF(B${ER_ROW.valueShares}>0,B${ER_ROW.ddmEquity}/B${ER_ROW.valueShares},0)`, { role: "model", numFmt: FORMAT.perShare() });
  label(sheet, ER_ROW.sharePrice, "Share price");
  setValue(sheet, `B${ER_ROW.sharePrice}`, results.price, results.price === null ? { role: "missing" } : { role: quote?.manual ? "input" : "reported", numFmt: FORMAT.perShare() });
  label(sheet, ER_ROW.againstPrice, "Value against the price");
  if (results.price !== null) setFormula(sheet, `B${ER_ROW.againstPrice}`, `B${ER_ROW.perShare}/B${ER_ROW.sharePrice}-1`, { role: "model", numFmt: FORMAT.percent(1) });
  else setValue(sheet, `B${ER_ROW.againstPrice}`, null, { role: "missing" });

  section(sheet, ER_ROW.checkSection, "Check against the app", 2 + years);
  label(sheet, ER_ROW.appValue, "Value per share in the app when exported");
  setValue(sheet, `B${ER_ROW.appValue}`, er.ok ? er.perShare : null, er.ok && er.perShare !== null ? { role: "model", numFmt: FORMAT.perShare() } : { role: "missing" });
  label(sheet, ER_ROW.difference, "Difference (zero until an input is changed)");
  setFormula(sheet, `B${ER_ROW.difference}`, `B${ER_ROW.perShare}-B${ER_ROW.appValue}`, { role: "model", numFmt: FORMAT.perShare() });
  return sheet;
}

/** The capital position, the buyback capacity, the charge-off history and the credit stress, as the app computed them. */
function buildCapital(input: BankWorkbookInput): SheetModel {
  const { results, company } = input;
  const sheet = createSheet(BANK_SHEET.capital, [46, 14, 14, 14, 14, 14, 14]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Capital: ${company.identity.name}`, `${moneyUnit()}. Values as computed by the app. The credit stress is shown beside the value; it does not change it.`);
  let row = 4;
  row = writeTable(sheet, row, "CET1 against the target", moneyUnit(), { columns: SUMMARY_COLUMN, rows: capitalRows(results, company) });
  const history = cet1HistoryTable(results);
  if (history.rows.length) row = writeTable(sheet, row + 1, "CET1 ratio by fiscal year, and the target rule", "", history);
  row = writeTable(sheet, row + 1, "Buyback capacity, next year", moneyUnit(), { columns: SUMMARY_COLUMN, rows: payoutRows(results) });
  const charge = chargeOffTable(results);
  if (charge.rows.length) row = writeTable(sheet, row + 1, "Net charge-offs over average loans", moneyUnit(), charge);
  const stress = stressTable(results);
  if (stress.rows.length) row = writeTable(sheet, row + 1, "Credit stress at multiples of the peak charge-off rate (does not change the value)", moneyUnit(), stress);
  else setValue(sheet, `A${row + 1}`, results.stress.lender ? `No credit stress: ${results.stress.missing ?? "not available"}` : (results.stress.missing ?? ""), { role: "note" });
  return sheet;
}

function buildComps(input: BankWorkbookInput): SheetModel {
  const { results, company, quote, peers } = input;
  const sheet = createSheet(BANK_SHEET.comps, [46, 12, 12, 12, 12, 12, 12]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Comparable banks: ${company.identity.name}`, "Each peer's figures at its saved share price; peers' prices in US dollars.");
  const view = bankCompsView(results, peers.starting, peers.added, peers.removed);
  let row = writeTable(sheet, 4, "Peers and their multiples", "", { columns: PEER_COLUMNS, rows: peerTableRows(view, results, company.identity.name, quote) });
  if (view.line) {
    const fit = view.line.fit;
    setValue(sheet, `A${row + 1}`, `P/TBV on ROTCE across ${fit.points.length} peers: P/TBV = ${fit.intercept.toFixed(3)} + ${fit.slope.toFixed(3)} × ROTCE (R² ${fit.rSquared.toFixed(2)}).`, { role: "note" });
    row += 2;
  }
  return sheet;
}

function buildPrecedents(input: BankWorkbookInput): SheetModel {
  const sheet = createSheet(BANK_SHEET.precedents, [40, 14, 28, 12, 14, 10, 10, 10]);
  title(sheet, "Bank deals", "Each multiple is the financial adviser's, quoted in the target's merger filing. Deal value in $ millions.");
  const rows = dealRows(input.deals);
  let row = writeTable(sheet, 4, "Deals", "", { columns: DEAL_COLUMNS, rows });
  row += 1;
  setValue(sheet, `A${row}`, "Filings", { role: "subtitle", bold: true });
  for (const deal of [...input.deals].filter((d) => d.kind === "bank").sort((a, b) => b.announced.localeCompare(a.announced))) {
    row += 1;
    setValue(sheet, `A${row}`, deal.target, { role: "label" });
    setValue(sheet, `B${row}`, `${deal.filing.form}, filed ${deal.filing.filed}`, { role: "label" });
    setValue(sheet, `C${row}`, deal.filing.url, { role: "note" });
  }
  return sheet;
}

function buildLines(input: BankWorkbookInput): SheetModel {
  const table = bankLinesTable(input.company, "annual");
  const sheet = createSheet(BANK_SHEET.lines, [46, ...new Array<number>(table.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Bank lines: ${input.company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings.`);
  writeTable(sheet, 4, "Bank lines by fiscal year", moneyUnit(), table);
  return sheet;
}

/** The three statements as the page shows them: the lines a bank does not carry are left out, as on the Financials tab. */
function buildStatements(company: CompanyFinancials): SheetModel {
  const caveats = caveatsFor(company, []);
  const tables = statementTables(company, "annual", caveats);
  const sheet = createSheet(BANK_SHEET.financials, [46, ...new Array<number>(tables.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Financial statements: ${company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings. Left out, as a bank does not carry them: ${NOT_A_BANK_STATEMENT_WORDS}.`);
  let row = 4;
  for (const [heading, rows, statement] of [
    ["Income statement", tables.income, "income"],
    ["Balance sheet", tables.balance, "balance"],
    ["Cash flow statement", tables.cashFlow, "cashFlow"],
  ] as const) {
    const marked = annotate([bankStatementRows(rows, statement)], caveats);
    row = writeTable(sheet, row, heading, moneyUnit(), { columns: tables.columns, rows: marked.tables[0]! }, marked.notes);
  }
  return sheet;
}

/** The bank's workbook, with every formula evaluated. */
export function buildBankWorkbook(input: BankWorkbookInput): WorkbookModel {
  setDisplayCurrency(input.company.currency);
  return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [buildExcessReturn(input), buildCapital(input), buildComps(input), buildPrecedents(input), buildLines(input), buildStatements(input.company)],
  });
}

export const bankWorkbookFileName = (input: Pick<BankWorkbookInput, "company" | "generatedOn">): string => `${input.company.identity.ticker}-valuation-${input.generatedOn}.xlsx`;

/** The cell of a single value on the excess-return sheet. */
export const erCell = (row: number): string => address(2, row);
