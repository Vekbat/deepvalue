// =============================================================================
// A REIT'S WORKBOOK
// The REIT's export: a cover with the headline, a net asset value sheet in
// live formulas (the NAV build from NOI to per share, the implied cap rate,
// NAV by cap rate and the NOI capitalised, and the FFO dividend discount), the REIT
// lines as values, and the base statements. The NAV sheet's check block
// compares its formulas with the app's own result at export. Pure; the browser
// writes the file (export/excel.ts).
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { label, section, title, writeTable } from "@/export/build";
import { evaluateWorkbook } from "@/export/formulas";
import { type KindExportSources } from "./common";
import { address, columnLetter, createSheet, setFormula, setValue, type CellRole, type SheetModel, type WorkbookModel } from "@/export/model";
import { CAP_RATE_STEP, CAP_RATE_STEPS, GROWTH_STEP } from "@/engines/reit";
import { isOmittedLineWarning, NOT_A_REIT_STATEMENT_WORDS, reitLineColumns, reitLineRows, reitStatementRows } from "@/components/tabs/reit/lines";
import { reitPeriods } from "@/components/tabs/reit/periods";
import type { ReitResults } from "@/workspace/kinds/reit";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { moneyUnit, setDisplayCurrency } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";

export interface ReitWorkbookInput extends KindExportSources {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  results: ReitResults;
  notes: string[];
  generatedOn: string;
  savedData: boolean;
}

export const REIT_SHEET = { cover: "Cover", nav: "NAV", lines: "REIT lines", financials: "Financials", notes: "Notes" } as const;

const M = 1_000_000;
const FORMAT = {
  millions: "#,##0;(#,##0);0",
  perShare: '"$"#,##0.00;("$"#,##0.00)',
  percent: (places = 1) => `0.${"0".repeat(places)}%;(0.${"0".repeat(places)}%)`,
  multiple: '0.00"x"',
  shares: "#,##0.0",
  factor: "0.000",
};

/** Row numbers on the NAV sheet, by meaning, so the tests can find each cell. Column B holds the values. */
export const NAV_ROW = {
  assumptions: 4,
  capRate: 5,
  noiGrowth: 6,
  sharePrice: 7,
  properties: 9,
  noi: 10,
  capitalisedNoi: 11,
  propertyValue: 12,
  generalAndAdministrative: 13,
  capitalisedGa: 14,
  otherAssetsSection: 16,
  development: 17,
  cash: 18,
  otherAssets: 19,
  grossAssetValue: 20,
  claimsSection: 22,
  debt: 23,
  otherLiabilities: 24,
  preferred: 25,
  otherNoncontrolling: 26,
  netAssetValue: 27,
  perShareSection: 29,
  shares: 30,
  units: 31,
  sharesAndUnits: 32,
  navPerShare: 33,
  priceToNav: 34,
  impliedCapRate: 35,
  checkSection: 37,
  appNavPerShare: 38,
  difference: 39,
  gridSection: 41,
  gridHeader: 42,
  gridFirst: 43,
} as const;

const B = (row: number): string => `B${row}`;
const abs = (row: number): string => `$B$${row}`;

/** The NAV sheet, in formulas from the filed figures and the two assumptions. */
export function buildNavSheet(input: ReitWorkbookInput): SheetModel {
  const { results, quote } = input;
  const { valuation, settings, figures, period } = results;
  const claims = valuation.claims;
  const R = NAV_ROW;
  const sheet = createSheet(REIT_SHEET.nav, [52, 14, 14, 14, 14, 14, 14, 60]);
  title(sheet, `Net asset value: ${input.company.identity.name}`, `${moneyUnit()}; per-share figures in dollars. Blue cells are inputs; the rest recalculate.`);

  const value = (row: number, text: string, amount: number | null, role: CellRole, numFmt: string, note?: string) => {
    label(sheet, row, text);
    setValue(sheet, B(row), amount, { role: amount === null ? "missing" : role, numFmt });
    if (note) setValue(sheet, `H${row}`, note, { role: "note" });
  };
  const formula = (row: number, text: string, expression: string, numFmt: string, options: { bold?: boolean; note?: string } = {}) => {
    label(sheet, row, text, options.bold ? { bold: true } : {});
    setFormula(sheet, B(row), expression, { role: "model", numFmt, ...(options.bold ? { bold: true, ruleAbove: true } : {}) });
    if (options.note) setValue(sheet, `H${row}`, options.note, { role: "note" });
  };
  const m = (amount: number | null | undefined): number | null => (typeof amount === "number" && Number.isFinite(amount) ? amount / M : null);

  section(sheet, R.assumptions, "Assumptions", 8);
  value(R.capRate, "Cap rate on in-place NOI", settings.capRate, "input", FORMAT.percent(2));
  value(R.noiGrowth, "A year's NOI growth (the grid's rows)", settings.noiGrowth, "input", FORMAT.percent(1));
  value(R.sharePrice, quote?.manual ? "Share price (entered by hand)" : "Share price", results.price, "input", FORMAT.perShare, quote ? `${quote.source}, ${quote.asOf}` : "No price available");

  section(sheet, R.properties, "The operating properties", 8);
  value(R.noi, `Net operating income, ${period?.isLtm ? "last twelve months" : (period?.label ?? "latest period")}`, m(figures.noi), results.sources.noi?.source.kind === "derived" ? "derived" : "reported", FORMAT.millions);
  if (results.navNoi.basis === "runRate") {
    value(R.capitalisedNoi, "In-place NOI, capitalised: the latest quarter's run rate", m(results.navNoi.value), "derived", FORMAT.millions, results.navNoi.note);
  } else {
    formula(R.capitalisedNoi, "In-place NOI, capitalised", `${B(R.noi)}`, FORMAT.millions, { note: "The basis the peers' implied cap rates are on" });
  }
  formula(R.propertyValue, "Operating properties at the cap rate", `${B(R.capitalisedNoi)}/${B(R.capRate)}`, FORMAT.millions, { bold: true });
  value(R.generalAndAdministrative, "General and administrative, a year", m(results.navNoi.ga.value ?? 0), results.navNoi.ga.source?.source.kind === "reported" ? "reported" : "derived", FORMAT.millions, results.navNoi.ga.note);
  formula(R.capitalisedGa, "Less general and administrative at the cap rate", `-${B(R.generalAndAdministrative)}/${B(R.capRate)}`, FORMAT.millions, { note: "The overhead NOI is struck before, capitalised as NOI is" });

  section(sheet, R.otherAssetsSection, "Plus what NOI does not earn, at book", 8);
  value(R.development, "Development at cost", m(claims?.developmentAtCost ?? null), "reported", FORMAT.millions, claims?.notes.developmentAtCost);
  value(R.cash, "Cash", m(claims?.cash ?? null), "reported", FORMAT.millions, claims?.notes.cash);
  value(R.otherAssets, "Other assets", m(claims?.otherAssets ?? null), "derived", FORMAT.millions, claims?.notes.otherAssets);
  formula(R.grossAssetValue, "Gross asset value", `${B(R.propertyValue)}+${B(R.development)}+${B(R.cash)}+${B(R.otherAssets)}`, FORMAT.millions, { bold: true });

  section(sheet, R.claimsSection, "Less what ranks ahead of the common", 8);
  value(R.debt, "Debt at book", m(claims?.debt ?? null), "reported", FORMAT.millions);
  value(R.otherLiabilities, "Other liabilities", m(claims?.otherLiabilities ?? null), "derived", FORMAT.millions, claims?.notes.otherLiabilities);
  value(R.preferred, "Preferred at liquidation value", m(claims?.preferred ?? null), "reported", FORMAT.millions);
  value(R.otherNoncontrolling, "Other noncontrolling interests", m(claims?.otherNoncontrolling ?? null), "derived", FORMAT.millions, claims?.notes.otherNoncontrolling);
  formula(R.netAssetValue, "Net asset value", `${B(R.grossAssetValue)}+${B(R.capitalisedGa)}-SUM(${B(R.debt)}:${B(R.otherNoncontrolling)})`, FORMAT.millions, { bold: true });

  section(sheet, R.perShareSection, "Per share and unit", 8);
  value(R.shares, "Shares outstanding, millions", m(figures.shares), "reported", FORMAT.shares);
  value(R.units, "Operating partnership units held by others, millions", m(figures.partnershipUnits ?? 0), figures.partnershipUnits ? "reported" : "derived", FORMAT.shares, figures.partnershipUnits ? undefined : "None filed: shares alone");
  formula(R.sharesAndUnits, "Shares and units, millions", `${B(R.shares)}+${B(R.units)}`, FORMAT.shares);
  formula(R.navPerShare, "Net asset value per share and unit", `IF(${B(R.sharesAndUnits)}>0,${B(R.netAssetValue)}/${B(R.sharesAndUnits)},"—")`, FORMAT.perShare, { bold: true });
  formula(R.priceToNav, "Price ÷ NAV", `IF(AND(${B(R.sharePrice)}>0,${B(R.navPerShare)}>0),${B(R.sharePrice)}/${B(R.navPerShare)},"—")`, FORMAT.multiple);
  // What the price pays for the operating properties: market value of shares and units less everything else, net.
  const others = `(${B(R.development)}+${B(R.cash)}+${B(R.otherAssets)}-SUM(${B(R.debt)}:${B(R.otherNoncontrolling)}))`;
  const paid = `(${B(R.sharePrice)}*${B(R.sharesAndUnits)}-${others})`;
  formula(R.impliedCapRate, "Cap rate the price implies on in-place NOI", `IF(AND(${B(R.sharePrice)}>0,${paid}>0,${B(R.capitalisedNoi)}>${B(R.generalAndAdministrative)}),(${B(R.capitalisedNoi)}-${B(R.generalAndAdministrative)})/${paid},"—")`, FORMAT.percent(2), {
    note: "(In-place NOI − G&A) ÷ (market value of shares and units − everything but the operating properties, net): the cap rate at which the NAV is the price",
  });

  section(sheet, R.checkSection, "Check", 8);
  value(R.appNavPerShare, "Net asset value per share in the app, at export", valuation.nav.perShare, "model", FORMAT.perShare);
  label(sheet, R.difference, "Difference (zero until an input is changed)");
  setFormula(sheet, B(R.difference), `IF(${B(R.appNavPerShare)}="","—",${B(R.navPerShare)}-${B(R.appNavPerShare)})`, { role: "model", numFmt: FORMAT.perShare });

  // NAV per share by cap rate (columns) and the NOI capitalised (rows: in-place, and a year's growth either side), live
  // off the assumptions above.
  section(sheet, R.gridSection, "Net asset value per share by cap rate (columns) and the NOI capitalised against in-place (rows)", 8);
  label(sheet, R.gridHeader, "NOI against in-place  \\  cap rate", { bold: true });
  const capSteps = Array.from({ length: 2 * CAP_RATE_STEPS + 1 }, (_, i) => i - CAP_RATE_STEPS);
  const growthSteps = [-1, 0, 1];
  capSteps.forEach((step, j) => setFormula(sheet, address(j + 3, R.gridHeader), `${abs(R.capRate)}+${step * CAP_RATE_STEP}`, { role: "model", numFmt: FORMAT.percent(2), bold: true }));
  growthSteps.forEach((step, i) => {
    const row = R.gridFirst + i;
    setFormula(sheet, B(row), `${step}*MAX(ABS(${abs(R.noiGrowth)}),${GROWTH_STEP})`, { role: "model", numFmt: FORMAT.percent(1), bold: true });
    label(sheet, row, step === 0 ? "In-place NOI" : step > 0 ? "In-place NOI, a year's growth higher" : "In-place NOI, a year's growth lower");
    capSteps.forEach((_, j) => {
      const capCell = `${columnLetter(j + 3)}$${R.gridHeader}`;
      setFormula(
        sheet,
        address(j + 3, row),
        `IF(AND(${capCell}>0,${abs(R.sharesAndUnits)}>0),((${abs(R.capitalisedNoi)}*(1+$B${row})-${abs(R.generalAndAdministrative)})/${capCell}+${abs(R.development)}+${abs(R.cash)}+${abs(R.otherAssets)}-SUM(${abs(R.debt)}:${abs(R.otherNoncontrolling)}))/${abs(R.sharesAndUnits)},"—")`,
        { role: "model", numFmt: FORMAT.perShare },
      );
    });
  });

  buildDividendDiscount(sheet, input, R.gridFirst + growthSteps.length + 2);
  return sheet;
}

/** Row numbers of the dividend discount block, from its first row. */
export const DDM_OFFSET = { section: 0, costOfEquity: 1, ffoPerShare: 2, payout: 3, growth: 4, terminalGrowth: 5, header: 7, ffo: 8, dividend: 9, factor: 10, presentValue: 11, terminalValue: 13, presentTerminal: 14, perShare: 15, appPerShare: 16 } as const;

/** The FFO dividend discount, in formulas, laid out for the forecast years in use. */
function buildDividendDiscount(sheet: SheetModel, input: ReitWorkbookInput, top: number): void {
  const { results } = input;
  const { settings, valuation } = results;
  const O = DDM_OFFSET;
  const row = (offset: number) => top + offset;
  section(sheet, row(O.section), `FFO dividend discount, ${settings.forecastYears} forecast years (a cross-check)`, 8);
  const input1 = (offset: number, text: string, amount: number | null, role: CellRole, numFmt: string) => {
    label(sheet, row(offset), text);
    setValue(sheet, B(row(offset)), amount, { role: amount === null ? "missing" : role, numFmt });
  };
  input1(O.costOfEquity, "Cost of equity", settings.costOfEquity, "input", FORMAT.percent(2));
  const reported = valuation.perShare.ffoBasis === "reported";
  input1(
    O.ffoPerShare,
    reported
      ? `FFO per share as the 10-K reports it, fiscal ${results.reportedFfo.fiscalYear ?? "last year"}${results.reportedFfo.oneOff ? ", one-off charge added back" : ""}`
      : "FFO per share and unit, latest twelve months",
    valuation.perShare.ffo,
    reported && results.reportedFfo.basis === "reported" && !results.reportedFfo.oneOff ? "reported" : "derived",
    FORMAT.perShare,
  );
  input1(O.payout, "Dividend payout of FFO", valuation.payout.used, "input", FORMAT.percent(1));
  input1(O.growth, "FFO growth, forecast years", settings.dividendGrowth, "input", FORMAT.percent(1));
  input1(O.terminalGrowth, "Terminal growth", settings.terminalGrowth, "input", FORMAT.percent(1));

  label(sheet, row(O.header), "Year", { bold: true });
  label(sheet, row(O.ffo), "FFO per share and unit");
  label(sheet, row(O.dividend), "Dividend per share");
  label(sheet, row(O.factor), "Discount factor");
  label(sheet, row(O.presentValue), "Present value");
  const years = settings.forecastYears;
  for (let year = 1; year <= years; year += 1) {
    const column = columnLetter(year + 1);
    const previous = year === 1 ? B(row(O.ffoPerShare)) : `${columnLetter(year)}${row(O.ffo)}`;
    setValue(sheet, `${column}${row(O.header)}`, year, { role: "header", align: "right" });
    setFormula(sheet, `${column}${row(O.ffo)}`, `${previous}*(1+${abs(row(O.growth))})`, { role: "model", numFmt: FORMAT.perShare });
    setFormula(sheet, `${column}${row(O.dividend)}`, `${column}${row(O.ffo)}*${abs(row(O.payout))}`, { role: "model", numFmt: FORMAT.perShare });
    setFormula(sheet, `${column}${row(O.factor)}`, `1/(1+${abs(row(O.costOfEquity))})^${year}`, { role: "model", numFmt: FORMAT.factor });
    setFormula(sheet, `${column}${row(O.presentValue)}`, `${column}${row(O.dividend)}*${column}${row(O.factor)}`, { role: "model", numFmt: FORMAT.perShare });
  }
  const last = columnLetter(years + 1);
  label(sheet, row(O.terminalValue), "Terminal value: next dividend ÷ (cost of equity − terminal growth)");
  setFormula(sheet, B(row(O.terminalValue)), `IF(${B(row(O.costOfEquity))}>${B(row(O.terminalGrowth))},${last}${row(O.ffo)}*(1+${B(row(O.terminalGrowth))})*${B(row(O.payout))}/(${B(row(O.costOfEquity))}-${B(row(O.terminalGrowth))}),"—")`, {
    role: "model",
    numFmt: FORMAT.perShare,
  });
  label(sheet, row(O.presentTerminal), "Present value of the terminal value");
  setFormula(sheet, B(row(O.presentTerminal)), `IF(${B(row(O.costOfEquity))}>${B(row(O.terminalGrowth))},${B(row(O.terminalValue))}*${last}${row(O.factor)},"—")`, { role: "model", numFmt: FORMAT.perShare });
  label(sheet, row(O.perShare), "FFO dividend discount, per share", { bold: true });
  setFormula(sheet, B(row(O.perShare)), `IF(${B(row(O.costOfEquity))}>${B(row(O.terminalGrowth))},SUM(B${row(O.presentValue)}:${last}${row(O.presentValue)})+${B(row(O.presentTerminal))},"—")`, {
    role: "model",
    numFmt: FORMAT.perShare,
    bold: true,
    ruleAbove: true,
  });
  label(sheet, row(O.appPerShare), "In the app, at export");
  setValue(sheet, B(row(O.appPerShare)), valuation.dividendDiscount.perShare, { role: valuation.dividendDiscount.perShare === null ? "missing" : "model", numFmt: FORMAT.perShare });
}

function buildCover(input: ReitWorkbookInput): SheetModel {
  const { company, results, quote } = input;
  const sheet = createSheet(REIT_SHEET.cover, [56, 16, 16, 16]);
  title(sheet, `${company.identity.name} (${company.identity.ticker})`, `DeepValue · exported ${input.generatedOn} · ${moneyUnit()} unless stated`);
  let row = 4;
  section(sheet, row, "Value per share", 4);
  ["Low", "Central", "High"].forEach((text, i) => setValue(sheet, address(i + 2, row), text, { role: "section", align: "right" }));
  row += 1;
  const head = results.headline;
  label(sheet, row, `${head.method}, as exported`, { bold: true });
  [head.low, head.perShare, head.high].forEach((amount, i) => setValue(sheet, address(i + 2, row), amount ?? "—", { role: amount == null ? "missing" : "model", numFmt: FORMAT.perShare, bold: i === 1, align: "right" }));
  row += 1;
  if (head.fellBack) {
    setValue(sheet, `A${row}`, head.fellBack, { role: "note", wrap: true });
    row += 1;
  }
  label(sheet, row, "Net asset value per share, recalculated");
  setFormula(sheet, `C${row}`, `'${REIT_SHEET.nav}'!${B(NAV_ROW.navPerShare)}`, { role: "model", numFmt: FORMAT.perShare });
  row += 1;
  label(sheet, row, quote?.manual ? "Share price (entered by hand)" : "Share price");
  setValue(sheet, `C${row}`, results.price ?? "—", { role: results.price === null ? "missing" : "input", numFmt: FORMAT.perShare, align: "right" });
  row += 2;
  section(sheet, row, "Sheets", 4);
  row += 1;
  for (const line of [
    `${REIT_SHEET.nav}: the net asset value from NOI to per share, the implied cap rate, NAV by cap rate and NOI growth, and the FFO dividend discount. Formulas.`,
    `${REIT_SHEET.lines}: NOI, the FFO and AFFO bridges, dividends and shares, by period. Values.`,
    `${REIT_SHEET.financials}: the three statements from SEC filings, without the lines a REIT does not carry. Values.`,
    `${REIT_SHEET.notes}: what to know about this company's figures.`,
  ]) {
    setValue(sheet, `A${row}`, line, { role: "label" });
    row += 1;
  }
  row += 1;
  setValue(sheet, `A${row}`, "Educational tool. Not investment advice.", { role: "note", bold: true });
  return sheet;
}

function buildLinesSheet(input: ReitWorkbookInput): SheetModel {
  const periods = reitPeriods(input.company, "annual");
  const columns = reitLineColumns(periods);
  const sheet = createSheet(REIT_SHEET.lines, [52, ...new Array<number>(columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `REIT lines: ${input.company.identity.name}`, `${moneyUnit()}; per-share figures in dollars. Green is read from an SEC filing, italic is derived from the filings.`);
  if (periods.length === 0) {
    setValue(sheet, "A4", "No REIT lines are saved for this company.", { role: "note" });
    return sheet;
  }
  writeTable(sheet, 4, "NOI, FFO and AFFO", moneyUnit(), { columns, rows: reitLineRows(input.company, periods, input.results.settings.recurringCapexShare) });
  return sheet;
}

function buildNotesSheet(input: ReitWorkbookInput): SheetModel {
  const sheet = createSheet(REIT_SHEET.notes, [110]);
  title(sheet, "Sources and notes", `${input.company.identity.name} (${input.company.identity.ticker})`);
  let row = 4;
  section(sheet, row, "Sources", 1);
  row += 1;
  setValue(sheet, `A${row}`, `Company filings on SEC EDGAR, ${input.savedData ? "saved" : "retrieved"} ${input.company.source.retrievedAt.slice(0, 10)}. CIK ${input.company.identity.cik}.`, { role: "note", wrap: true });
  row += 1;
  setValue(sheet, `A${row}`, input.quote ? `Share price: ${input.quote.manual ? "entered by hand" : `${input.quote.source}, ${input.quote.asOf}`}.` : "Share price: none available.", { role: "note", wrap: true });
  row += 2;
  section(sheet, row, "What to know about this company's figures", 1);
  row += 1;
  for (const note of [...input.company.warnings.filter((warning) => !warning.code.endsWith("-not-possible") && !isOmittedLineWarning(warning)).map((warning) => warning.message), ...input.notes]) {
    setValue(sheet, `A${row}`, note, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;
  setValue(sheet, `A${row}`, "Educational tool. Not investment advice.", { role: "note", bold: true });
  return sheet;
}

/** The three statements as the page shows them: the lines a REIT does not carry are left out, as on the Financials tab. */
function buildStatements(company: CompanyFinancials): SheetModel {
  const caveats = caveatsFor(company, []);
  const tables = statementTables(company, "annual", caveats);
  const sheet = createSheet(REIT_SHEET.financials, [46, ...new Array<number>(tables.columns.length).fill(13)]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Financial statements: ${company.identity.name}`, `${moneyUnit()}. Green is read from an SEC filing, italic is derived from the filings. Left out, as a REIT does not carry them: ${NOT_A_REIT_STATEMENT_WORDS}.`);
  let row = 4;
  for (const [heading, rows, statement] of [
    ["Income statement", tables.income, "income"],
    ["Balance sheet", tables.balance, "balance"],
    ["Cash flow statement", tables.cashFlow, "cashFlow"],
  ] as const) {
    const marked = annotate([reitStatementRows(rows, statement)], caveats);
    row = writeTable(sheet, row, heading, moneyUnit(), { columns: tables.columns, rows: marked.tables[0]! }, marked.notes);
  }
  return sheet;
}

/** The REIT's workbook, every formula evaluated. */
export function buildReitWorkbook(input: ReitWorkbookInput): WorkbookModel {
  setDisplayCurrency(input.company.currency);
  return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [buildCover(input), buildNavSheet(input), buildLinesSheet(input), buildStatements(input.company), buildNotesSheet(input)],
  });
}

export const reitWorkbookFileName = (input: Pick<ReitWorkbookInput, "company" | "generatedOn">): string => `${input.company.identity.ticker}-valuation-${input.generatedOn}.xlsx`;
