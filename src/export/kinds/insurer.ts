// =============================================================================
// THE INSURER WORKBOOK
// An insurer's export: the excess return written as live formulas that read
// their blue inputs (change the cost of equity, the return or the capital
// target in Excel and the value moves, as it does in the app), with a check
// against the app's own value at export; then the underwriting and capital,
// the peers, the insurer lines as the app computed them, the three statements,
// and the notes. The formulas mirror engines/equity/excessReturn.ts and the
// insurer capital rule line for line; a test evaluates them and compares the
// result with the engine. Pure; the browser writes the file (export/excel.ts).
// =============================================================================

import { BASIS_WORDS, CAPITAL_WORDS, capitalize } from "@/components/tabs/insurer/cells";
import {
  compsImpliedRows,
  IMPLIED_COLUMNS,
  insurerLinesTable,
  insurerStatementRows,
  insurerWarning,
  NOT_AN_INSURER_STATEMENT_WORDS,
  PEER_COLUMNS,
  peerTableRows,
} from "@/components/tabs/insurer/tables";
import { capitalPositionRows, capitalRuleTable, investmentTable, payoutRows, POSITION_COLUMN, STATED_COLUMNS, statedRatioRows, underwritingTable } from "@/components/tabs/insurer/underwritingTables";
import { buildUpTable, SUMMARY_COLUMN } from "@/components/tabs/insurer/valueTables";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { insurerSpec, type InsurerResults } from "@/workspace/kinds/insurer";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { moneyUnit, setDisplayCurrency } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { FORMAT, label, section, title, writeTable } from "../build";
import { evaluateWorkbook } from "../formulas";
import { address, columnLetter, createSheet, setFormula, setValue, type CellStyle, type SheetModel, type WorkbookModel } from "../model";

export interface InsurerWorkbookInput {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  results: InsurerResults;
  /** The peers in use (the context's, with the reader's edits applied by the provider), for their saved prices. */
  peerFigures: Record<string, KindPeerFigures>;
  /** The starting assumptions' notes. */
  notes: string[];
  savedData: boolean;
  /** ISO date of the export; passed in so the builder stays pure. */
  generatedOn: string;
}

export const INSURER_SHEET = {
  value: "Excess return",
  underwriting: "Underwriting",
  comps: "Comps",
  lines: "Insurer lines",
  financials: "Financials",
  notes: "Notes",
} as const;

const MILLION = 1_000_000;

/** Rows of the excess-return sheet, exported so the tests can find cells by meaning. Single values sit in column B. */
export const ER_ROW = {
  inputs: 4,
  equity: 5,
  capitalBase: 6,
  target: 7,
  addExcess: 8,
  shares: 9,
  costOfEquity: 10,
  startingReturn: 11,
  terminalReturn: 12,
  holdYears: 13,
  fadeEndYear: 14,
  growth: 15,
  terminalGrowth: 16,
  derivedSection: 18,
  equityNeeded: 19,
  excessCapital: 20,
  bookHeld: 21,
  yearSection: 23,
  year: 24,
  period: 25,
  openingBook: 26,
  returnOnBook: 27,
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

function buildExcessReturn(input: InsurerWorkbookInput): SheetModel {
  const { results, company, quote } = input;
  const er = results.excessReturn;
  const s = results.settings;
  const f = results.figures;
  const words = BASIS_WORDS[s.equityBasis];
  const capital = CAPITAL_WORDS[s.capitalBasis];
  const years = er.ok ? er.years.length : s.fadeEndYear;
  const sheet = createSheet(INSURER_SHEET.value, [56, 14, ...new Array<number>(years).fill(12)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(
    sheet,
    `Excess return on ${words.book}: ${company.identity.name}`,
    `${moneyUnit()}; shares in millions. Blue cells are yours to change; black cells are formulas. The year the fade ends is fixed by the year columns.`,
  );
  const pos = results.capital.position;
  const m = (value: number | null | undefined): number | null => (typeof value === "number" && Number.isFinite(value) ? value / MILLION : null);
  const value = (row: number, text: string, v: number | null, style: CellStyle): void => {
    label(sheet, row, text);
    setValue(sheet, `B${row}`, v, v === null ? { role: "missing" } : style);
  };
  const premiums = s.capitalBasis === "premiumsToEquity";
  const targetFormat = premiums ? FORMAT.multiple(2) : FORMAT.percent(2);
  const base = pos?.base ?? (f ? (premiums ? f.current.premiumsEarned : f.current.assetsNetOfSeparateAccounts) : null);
  section(sheet, ER_ROW.inputs, "Inputs", 2 + years);
  value(ER_ROW.equity, capitalize(words.book), m(results.equity), { role: "derived", numFmt: FORMAT.millions });
  value(ER_ROW.capitalBase, premiums ? "Premiums earned, latest twelve months" : "Total assets less separate account assets", m(base), { role: "derived", numFmt: FORMAT.millions });
  value(ER_ROW.target, `${capital.label} target`, s.capitalTarget, { role: "input", numFmt: targetFormat });
  value(ER_ROW.addExcess, "Add equity above the target to the value (1 yes, 0 no)", pos && s.addExcessCapital ? 1 : 0, { role: "input", numFmt: "0" });
  value(ER_ROW.shares, "Shares outstanding", m(f?.shares), { role: "derived", numFmt: FORMAT.shares });
  value(ER_ROW.costOfEquity, "Cost of equity", s.costOfEquity, { role: "input", numFmt: FORMAT.percent(2) });
  value(ER_ROW.startingReturn, `Starting ${words.roe}`, s.startingReturn, { role: "input", numFmt: FORMAT.percent(1) });
  value(ER_ROW.terminalReturn, `Terminal ${words.roe}`, s.terminalReturn, { role: "input", numFmt: FORMAT.percent(1) });
  value(ER_ROW.holdYears, `Years at the starting ${words.roe}`, s.holdYears, { role: "input", numFmt: "0" });
  value(ER_ROW.fadeEndYear, "Year the fade ends (fixed: one column a year)", years, { role: "model", numFmt: "0" });
  value(ER_ROW.growth, `${capitalize(words.short)} growth`, s.growth, { role: "input", numFmt: FORMAT.percent(1) });
  value(ER_ROW.terminalGrowth, "Terminal growth", s.terminalGrowth, { role: "input", numFmt: FORMAT.percent(1) });

  const money0 = { role: "model" as const, numFmt: FORMAT.millions };
  section(sheet, ER_ROW.derivedSection, "Capital held at the target", 2 + years);
  label(sheet, ER_ROW.equityNeeded, premiums ? "Equity the target needs: premiums ÷ target premiums to equity" : "Equity the target needs: target equity to assets × assets");
  setFormula(
    sheet,
    `B${ER_ROW.equityNeeded}`,
    premiums ? `IF(${B(ER_ROW.target)}>0,${B(ER_ROW.capitalBase)}/${B(ER_ROW.target)},0)` : `${B(ER_ROW.target)}*${B(ER_ROW.capitalBase)}`,
    money0,
  );
  label(sheet, ER_ROW.excessCapital, "Equity above the target, at face (zero when not added, and zero for a shortfall: shown, not taken off)");
  setFormula(sheet, `B${ER_ROW.excessCapital}`, `IF(${B(ER_ROW.addExcess)}=1,MAX(0,${B(ER_ROW.equity)}-${B(ER_ROW.equityNeeded)}),0)`, money0);
  label(sheet, ER_ROW.bookHeld, `${capitalize(words.book)} held at the target`);
  setFormula(sheet, `B${ER_ROW.bookHeld}`, `${B(ER_ROW.equity)}-${B(ER_ROW.excessCapital)}`, money0);

  section(sheet, ER_ROW.yearSection, "Year by year", 2 + years);
  label(sheet, ER_ROW.year, "Year");
  label(sheet, ER_ROW.period, "Year ending");
  const build = er.ok ? buildUpTable(results) : null;
  const rows: [number, string][] = [
    [ER_ROW.openingBook, `Opening ${words.short}`],
    [ER_ROW.returnOnBook, words.roe],
    [ER_ROW.earnings, "Earnings to common"],
    [ER_ROW.retained, "Kept to grow the book"],
    [ER_ROW.distributions, "Paid out: dividends and buybacks"],
    [ER_ROW.closingBook, `Closing ${words.short}`],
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
      at(ER_ROW.returnOnBook),
      `IF(${at(ER_ROW.year)}<=${B(ER_ROW.holdYears)},${B(ER_ROW.startingReturn)},IF(${at(ER_ROW.year)}>=${B(ER_ROW.fadeEndYear)},${B(ER_ROW.terminalReturn)},` +
        `${B(ER_ROW.startingReturn)}+(${at(ER_ROW.year)}-${B(ER_ROW.holdYears)})/(${B(ER_ROW.fadeEndYear)}-${B(ER_ROW.holdYears)})*(${B(ER_ROW.terminalReturn)}-${B(ER_ROW.startingReturn)})))`,
      { role: "model", numFmt: FORMAT.percent(1) },
    );
    setFormula(sheet, at(ER_ROW.earnings), `${at(ER_ROW.returnOnBook)}*${at(ER_ROW.openingBook)}`, money0);
    setFormula(sheet, at(ER_ROW.retained), `${B(ER_ROW.growth)}*${at(ER_ROW.openingBook)}`, money0);
    setFormula(sheet, at(ER_ROW.distributions), `${at(ER_ROW.earnings)}-${at(ER_ROW.retained)}`, money0);
    setFormula(sheet, at(ER_ROW.closingBook), `${at(ER_ROW.openingBook)}+${at(ER_ROW.retained)}`, money0);
    setFormula(sheet, at(ER_ROW.excessReturn), `(${at(ER_ROW.returnOnBook)}-${B(ER_ROW.costOfEquity)})*${at(ER_ROW.openingBook)}`, { ...money0, bold: true });
    setFormula(sheet, at(ER_ROW.discount), `1/(1+${B(ER_ROW.costOfEquity)})^${at(ER_ROW.year)}`, { role: "model", numFmt: "0.0000" });
    setFormula(sheet, at(ER_ROW.pvExcess), `${at(ER_ROW.excessReturn)}*${at(ER_ROW.discount)}`, { ...money0, bold: true });
    setFormula(sheet, at(ER_ROW.pvDistributions), `${at(ER_ROW.distributions)}*${at(ER_ROW.discount)}`, money0);
  }
  const first = columnLetter(FIRST_YEAR_COLUMN);
  const last = columnLetter(FIRST_YEAR_COLUMN + years - 1);
  const range = (row: number): string => `${first}${row}:${last}${row}`;

  section(sheet, ER_ROW.terminalSection, "Terminal value at the end of the last year", 2 + years);
  label(sheet, ER_ROW.multipleOfBook, `Justified multiple of book: (terminal ${words.roe} − growth) ÷ (cost of equity − growth)`);
  setFormula(sheet, `B${ER_ROW.multipleOfBook}`, `(${B(ER_ROW.terminalReturn)}-${B(ER_ROW.terminalGrowth)})/(${B(ER_ROW.costOfEquity)}-${B(ER_ROW.terminalGrowth)})`, { role: "model", numFmt: FORMAT.multiple(2) });
  label(sheet, ER_ROW.bookAtEnd, `${capitalize(words.short)} at the end of the last year`);
  setFormula(sheet, `B${ER_ROW.bookAtEnd}`, `${last}${ER_ROW.closingBook}`, money0);
  label(sheet, ER_ROW.terminalExcess, "Terminal excess: (multiple − 1) × book");
  setFormula(sheet, `B${ER_ROW.terminalExcess}`, `(B${ER_ROW.multipleOfBook}-1)*B${ER_ROW.bookAtEnd}`, money0);
  label(sheet, ER_ROW.pvTerminal, "Present value of the terminal excess");
  setFormula(sheet, `B${ER_ROW.pvTerminal}`, `B${ER_ROW.terminalExcess}*${last}${ER_ROW.discount}`, money0);

  section(sheet, ER_ROW.valueSection, "Value", 2 + years);
  label(sheet, ER_ROW.valueBook, `${capitalize(words.book)} held at the target`);
  setFormula(sheet, `B${ER_ROW.valueBook}`, `B${ER_ROW.bookHeld}`, money0);
  label(sheet, ER_ROW.valueExcessCapital, "Plus equity above the target", { indent: 1 });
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

/** The underwriting by year, the investment side, the capital rule and position, and the buyback capacity, as the app computed them. */
function buildUnderwriting(input: InsurerWorkbookInput): SheetModel {
  const { results, company } = input;
  const underwriting = underwritingTable(results, company);
  const investments = investmentTable(results, company);
  const widest = Math.max(underwriting.columns.length, investments.columns.length, 1);
  const sheet = createSheet(INSURER_SHEET.underwriting, [52, ...new Array<number>(widest).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Underwriting and capital: ${company.identity.name}`, `${moneyUnit()}. Values as computed by the app. Only the capital changes the value, through the excess capital.`);
  let row = 4;
  if (!results.underwriting.combinedRatioApplies) {
    setValue(sheet, `A${row}`, `A combined ratio does not apply. ${results.underwriting.note ?? ""}`.trim(), { role: "note", wrap: true });
    row += 2;
  }
  if (underwriting.rows.length) row = writeTable(sheet, row, results.underwriting.combinedRatioApplies ? "Whole-company combined ratio by year (derived)" : "Underwriting ratios by year, for reference", moneyUnit(), underwriting) + 1;
  const stated = statedRatioRows(results);
  if (stated.length) {
    row = writeTable(sheet, row, "The combined ratio the 10-K states, against ours (shown, never used)", "", { columns: STATED_COLUMNS, rows: stated });
    for (const entry of results.underwriting.stated) {
      setValue(sheet, `A${row}`, `${entry.scope}: ${entry.basisLabel}. "${entry.quote}" (${entry.form} filed ${entry.filed}, ${entry.accession})`, { role: "note", wrap: true });
      row += 1;
    }
    row += 1;
  }
  if (investments.rows.length) row = writeTable(sheet, row, "Investments and leverage by year", moneyUnit(), investments) + 1;
  const position = capitalPositionRows(results);
  if (position.length) row = writeTable(sheet, row, `${CAPITAL_WORDS[results.capital.basis].label} against the target`, moneyUnit(), { columns: POSITION_COLUMN, rows: position }) + 1;
  const rule = capitalRuleTable(results);
  if (rule.rows.length) row = writeTable(sheet, row, `${CAPITAL_WORDS[results.capital.basis].label} by fiscal year, and the five-year median`, moneyUnit(), rule) + 1;
  const payout = payoutRows(results);
  if (payout.length) writeTable(sheet, row, "Buyback capacity, next year", moneyUnit(), { columns: SUMMARY_COLUMN, rows: payout });
  return sheet;
}

function buildComps(input: InsurerWorkbookInput): SheetModel {
  const { results, company, quote, peerFigures } = input;
  const sheet = createSheet(INSURER_SHEET.comps, [46, 12, 12, 12, 12, 12, 12, 12]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Comparable insurers: ${company.identity.name}`, "Each peer's figures at its saved share price; peers' prices in US dollars.");
  let row = writeTable(sheet, 4, "Peers and their multiples", "", { columns: PEER_COLUMNS, rows: peerTableRows(results, peerFigures, company.identity.name, quote) });
  const line = results.comps.pbOnRoe;
  if (line) {
    const fit = line.fit;
    const what = results.settings.equityBasis === "book" ? "P/B on ROE" : "P/B ex-AOCI on ROE ex-AOCI";
    setValue(sheet, `A${row + 1}`, `${what} across ${fit.points.length} peers: multiple = ${fit.intercept.toFixed(3)} + ${fit.slope.toFixed(3)} × return (R² ${fit.rSquared.toFixed(2)}).`, { role: "note" });
    row += 2;
  }
  const implied = compsImpliedRows(results);
  if (implied.length) writeTable(sheet, row + 1, "Value implied by the peers' multiples", "$ a share", { columns: IMPLIED_COLUMNS, rows: implied });
  return sheet;
}

function buildLines(input: InsurerWorkbookInput): SheetModel {
  const table = insurerLinesTable(input.company, "annual", input.results.family);
  const sheet = createSheet(INSURER_SHEET.lines, [52, ...new Array<number>(table.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Insurer lines: ${input.company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings.`);
  if (!table.rows.length) setValue(sheet, "A4", "No insurer lines are saved for this company.", { role: "note" });
  else writeTable(sheet, 4, "Insurer lines by fiscal year", moneyUnit(), table);
  return sheet;
}

/** Where the figures come from, the memo's facts, the output checks, and what to know about the company's figures. */
function buildNotes(input: InsurerWorkbookInput): SheetModel {
  const { company, quote, results } = input;
  const sheet = createSheet(INSURER_SHEET.notes, [44, 110]);
  title(sheet, "Sources and notes", `${company.identity.name} (${company.identity.ticker})`);
  let row = 4;
  section(sheet, row, "Sources", 2);
  row += 1;
  setValue(sheet, `A${row}`, `Company filings on SEC EDGAR, ${input.savedData ? "saved" : "retrieved"} ${company.source.retrievedAt.slice(0, 10)}. CIK ${company.identity.cik}.`, { role: "note", wrap: true });
  row += 1;
  setValue(sheet, `A${row}`, quote ? `Share price: ${quote.manual ? "entered by hand" : `${quote.source}, ${quote.asOf}`}.` : "Share price: none available.", { role: "note", wrap: true });
  row += 2;
  section(sheet, row, "The facts a memo is written from", 2);
  row += 1;
  // Every fact, figures and sentences alike, by group: the page sets the sentences apart, the workbook has the room.
  const facts = insurerSpec.memoFacts(results, company, quote);
  for (const group of [...new Set(facts.map((fact) => fact.group))]) {
    setValue(sheet, `A${row}`, group, { role: "subtitle", bold: true });
    row += 1;
    for (const fact of facts.filter((f) => f.group === group)) {
      label(sheet, row, fact.label);
      setValue(sheet, `B${row}`, fact.value, { role: "label", wrap: true });
      row += 1;
    }
  }
  row += 1;
  section(sheet, row, "Checks on the value", 2);
  row += 1;
  for (const check of insurerSpec.outputChecks(results, quote)) {
    label(sheet, row, check.ok ? "Passes" : "For review");
    setValue(sheet, `B${row}`, check.message, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;
  section(sheet, row, "What to know about this company's figures", 2);
  row += 1;
  for (const note of [...company.warnings.filter((warning) => insurerWarning(warning) && !warning.code.endsWith("-not-possible")).map((warning) => warning.message), ...results.notes, ...input.notes]) {
    setValue(sheet, `A${row}`, note, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;
  setValue(sheet, `A${row}`, "Educational tool. Not investment advice.", { role: "note", bold: true });
  return sheet;
}

/** The three statements as the page shows them: the lines an insurer does not carry are left out, as on the Financials tab. */
function buildStatements(company: CompanyFinancials): SheetModel {
  const caveats = caveatsFor(company, []);
  const tables = statementTables(company, "annual", caveats);
  const sheet = createSheet(INSURER_SHEET.financials, [46, ...new Array<number>(tables.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Financial statements: ${company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings. Left out, as an insurer does not carry them: ${NOT_AN_INSURER_STATEMENT_WORDS}.`);
  let row = 4;
  for (const [heading, rows, statement] of [
    ["Income statement", tables.income, "income"],
    ["Balance sheet", tables.balance, "balance"],
    ["Cash flow statement", tables.cashFlow, "cashFlow"],
  ] as const) {
    const marked = annotate([insurerStatementRows(rows, statement)], caveats);
    row = writeTable(sheet, row, heading, moneyUnit(), { columns: tables.columns, rows: marked.tables[0]! }, marked.notes);
  }
  return sheet;
}

/** The insurer's workbook, with every formula evaluated. */
export function buildInsurerWorkbook(input: InsurerWorkbookInput): WorkbookModel {
  setDisplayCurrency(input.company.currency);
  return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [buildExcessReturn(input), buildUnderwriting(input), buildComps(input), buildLines(input), buildStatements(input.company), buildNotes(input)],
  });
}

export const insurerWorkbookFileName = (input: Pick<InsurerWorkbookInput, "company" | "generatedOn">): string => `${input.company.identity.ticker}-valuation-${input.generatedOn}.xlsx`;

/** The cell of a single value on the excess-return sheet. */
export const erCell = (row: number): string => address(2, row);
