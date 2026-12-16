// =============================================================================
// A REIT'S WORKBOOK
// The REIT's export, in the order of the operating workbook: a cover with the
// headline as exported and recalculated; the net asset value in live formulas
// (the NAV build from NOI to per share, the implied cap rate, NAV by cap rate
// and the NOI capitalised, the FFO dividend discount, and the headline checked
// against the app's, whatever it leads with); the cap rate, leverage and debt
// maturities as values; the peers, with the EV/EBITDA, P/FFO and P/AFFO the
// value can lead with written live; the deals; the REIT lines; the base
// statements; and the notes. Pure; the browser writes the file (export/excel.ts).
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import { FORMAT as BUILD_FORMAT, label, section, title, writeStatement, writeTable } from "@/export/build";
import { evaluateWorkbook } from "@/export/formulas";
import {
  buildHeldKindWorkbook,
  buildKindCover,
  HEADLINE_CHECK_OFFSET,
  savedPriceWords,
  writeBases,
  writeHeadlineCheck,
  writeLiveMultiples,
  writeSources,
  type KindExportSources,
  type LiveMultipleCells,
} from "./common";
import { address, columnLetter, createSheet, onSheet, setFormula, setValue, type CellRole, type SheetModel, type WorkbookModel } from "@/export/model";
import { CAP_RATE_STEP, CAP_RATE_STEPS, evGrid, GROWTH_STEP, MIN_PEERS } from "@/engines/reit";
import { IMPLIED_COLUMNS, impliedRows, peerColumns, peerRows } from "@/components/tabs/reit/compsTables";
import { evGridColumns, evGridRows, impliedCapRateRows, LADDER_COLUMNS, ladderRows, leverageRows } from "@/components/tabs/reit/navTables";
import { dealColumns, dealRows, PRECEDENT_COLUMNS, precedentRangeRows } from "@/components/tabs/reit/precedentTables";
import { isOmittedLineWarning, NOT_A_REIT_STATEMENT_WORDS, reitLineColumns, reitLineRows, reitStatementRows } from "@/components/tabs/reit/lines";
import { reitPeriods } from "@/components/tabs/reit/periods";
import { SUBTYPES, type ReitResults } from "@/workspace/kinds/reit";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { money, moneyMillions, moneyUnit, setDisplayCurrency } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";

export interface ReitWorkbookInput extends KindExportSources {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  results: ReitResults;
  notes: string[];
  generatedOn: string;
  savedData: boolean;
  /** The peers in use (the context's, with the reader's edits applied), for their names and saved prices. */
  peerFigures?: Record<string, KindPeerFigures>;
  /** The deals the page reads (context.deals); without them the Precedents sheet holds the implied values only. */
  deals?: KindDeal[];
}

export const REIT_SHEET = {
  cover: "Cover",
  nav: "Net asset value",
  capRate: "Cap rate",
  comps: "Comps",
  precedents: "Precedents",
  lines: "REIT lines",
  financials: "Financials",
  notes: "Notes",
} as const;

const M = 1_000_000;
const FORMAT = {
  millions: "#,##0;(#,##0);0",
  /** In the company's currency, as the app shows it. */
  get perShare(): string {
    return BUILD_FORMAT.perShare();
  },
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
  /** The headline check, below the dividend discount (which starts at gridFirst + 5 and runs to its offset 16). */
  headlineCheck: 66,
  peerCapRate: 73,
  peerNav: 74,
  peerMultiple: 75,
  peerValue: 76,
  sensitivityFirst: 79,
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
  title(sheet, `Net asset value: ${input.company.identity.name}`, `${moneyUnit()}; per-share figures in ${money()}. Blue cells are inputs; the rest recalculate.`);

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
  value(R.capRate, "Cap rate on in-place NOI", settings.capRate, "input", FORMAT.percent(2), input.fieldNotes?.capRate ?? "The cap rate the app sets for the property type");
  value(R.noiGrowth, "A year's NOI growth (the grid's rows)", settings.noiGrowth, "input", FORMAT.percent(1), input.fieldNotes?.noiGrowth ?? "The app's NOI growth");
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
  const scenarios = results.capRateStart.scenarios;
  if (scenarios?.length) {
    section(sheet, R.sensitivityFirst - 1, "Thin peer sets · sensitivity only", 8);
    setValue(sheet, `B${R.sensitivityFirst - 1}`, "Cap rate", { role: "section" });
    setValue(sheet, `C${R.sensitivityFirst - 1}`, "NAV / share", { role: "section" });
    scenarios.forEach((scenario, i) => {
      const row = R.sensitivityFirst + i;
      value(row, scenario.label, scenario.capRate, "derived", FORMAT.percent(2), `Median implied cap rate of ${scenario.tickers.join(", ")} at export. Excluded from the headline.`);
      setFormula(sheet, `C${row}`, `IF(AND(${B(row)}>0,${B(R.sharesAndUnits)}>0,${B(R.capitalisedNoi)}>0),((${B(R.capitalisedNoi)}-${B(R.generalAndAdministrative)})/${B(row)}+${others})/${B(R.sharesAndUnits)},"—")`, { role: "model", numFmt: FORMAT.perShare });
    });
  }

  section(sheet, R.peerCapRate - 1, "P/NAV cross-check · each property type at its conventional cap", 8);
  value(R.peerCapRate, "Property type cap rate (assumption)", SUBTYPES[results.subtype].capRate, "model", FORMAT.percent(2), "Each saved peer uses its own property type’s conventional rate. Kept independent of the NAV assumption above.");
  formula(R.peerNav, "NAV per share on the peer basis", `IF(AND(${B(R.peerCapRate)}>0,${B(R.sharesAndUnits)}>0,${B(R.capitalisedNoi)}>0),((${B(R.capitalisedNoi)}-${B(R.generalAndAdministrative)})/${B(R.peerCapRate)}+${others})/${B(R.sharesAndUnits)},"—")`, FORMAT.perShare);
  formula(R.peerMultiple, "Price ÷ peer-basis NAV", `IF(AND(COUNT(${B(R.peerNav)})=1,${B(R.peerNav)}>0,${B(R.sharePrice)}>0),${B(R.sharePrice)}/${B(R.peerNav)},"—")`, FORMAT.multiple);
  return sheet;
}

/** Row numbers of the dividend discount block, from its first row. */
export const DDM_OFFSET = { section: 0, costOfEquity: 1, ffoPerShare: 2, payout: 3, growth: 4, terminalGrowth: 5, header: 7, ffo: 8, dividend: 9, factor: 10, presentValue: 11, terminalValue: 13, presentTerminal: 14, perShare: 15, appPerShare: 16 } as const;

/** The dividend discount's value per share, on the net asset value sheet. */
const DDM_PER_SHARE_ROW = NAV_ROW.gridFirst + 3 + 2 + DDM_OFFSET.perShare;
/** FFO per share and unit, as the dividend discount reads it. */
const DDM_FFO_ROW = NAV_ROW.gridFirst + 3 + 2 + DDM_OFFSET.ffoPerShare;

/**
 * The headline recalculated, with the app's order of methods (headlineOf): EV/EBITDA, then P/AFFO, then net asset
 * value for a REIT led by EV/EBITDA; net asset value for the rest; and where net asset value cannot be had or does not
 * apply, P/FFO, then the FFO dividend discount.
 */
function writeReitHeadlineCheck(sheet: SheetModel, input: ReitWorkbookInput, comps: Record<string, LiveMultipleCells>): void {
  const { settings } = input.results;
  const nav = B(NAV_ROW.navPerShare);
  label(sheet, NAV_ROW.peerValue, "Value at median peer P/NAV");
  setFormula(sheet, B(NAV_ROW.peerValue), comps.priceToNav!.perShare.mid, { role: "model", numFmt: FORMAT.perShare });
  const mid = (id: string, otherwise: string): string => (comps[id] ? `IF(${comps[id].gives},${comps[id].perShare.mid},${otherwise})` : otherwise);
  const tail = mid("priceToFfo", B(DDM_PER_SHARE_ROW));
  const navOr = SUBTYPES[settings.subtype].navApplies ? `IF(COUNT(${nav})=1,${nav},${tail})` : tail;
  const formula = settings.lead === "evToEbitda" ? mid("evToEbitda", mid("priceToAffo", navOr)) : navOr;
  writeHeadlineCheck(sheet, NAV_ROW.headlineCheck, "B", input.results.headline, formula, 8);
}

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
  const reported = valuation.perShare.ffoBasis === "reported";
  input1(O.costOfEquity, "Cost of equity", settings.costOfEquity, "input", FORMAT.percent(2));
  const noteColumn = columnLetter(Math.max(8, settings.forecastYears + 3));
  writeBases(sheet, noteColumn, input.fieldNotes, [
    [row(O.costOfEquity), "costOfEquity", "CAPM on the peers' levered beta."],
    [row(O.ffoPerShare), null, reported ? "As the 10-K reports it; REIT lines sheet." : "FFO over shares and operating partnership units; REIT lines sheet."],
    [row(O.payout), "payoutRatio", "Today's dividends per share over FFO per share and unit, held."],
    [row(O.growth), "dividendGrowth", "FFO grows with NOI through the forecast years."],
    [row(O.terminalGrowth), "terminalGrowth", "The app's terminal growth."],
  ]);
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

/** Peers' names, from the peers in use where passed, else the ticker. */
const peerName = (input: ReitWorkbookInput, ticker: string): string => {
  const peer = input.peerFigures?.[ticker.toUpperCase()];
  return peer ? `${peer.name} (${peer.ticker})` : ticker;
};

/** The peers and the values their multiples imply, with the multiples the value can lead with written live. */
function buildComps(input: ReitWorkbookInput): { sheet: SheetModel; cells: Record<string, LiveMultipleCells> } {
  const { results, company, quote } = input;
  const { valuation, figures } = results;
  const sheet = createSheet(REIT_SHEET.comps, [46, 12, 12, 12, 12, 12, 12, 12, 60]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Comparable REITs: ${company.identity.name}`, "Each peer's figures at its saved share price; peers' prices in US dollars.");
  let row = 4;
  const implied = impliedRows(results);
  if (implied.length) row = writeTable(sheet, row, "Value implied by the peers' multiples", `${money()} a share`, { columns: IMPLIED_COLUMNS, rows: implied }) + 1;
  if (input.peerFigures) {
    const peers = Object.values(input.peerFigures).filter((peer) => peer.ticker !== company.identity.ticker);
    row = writeTable(sheet, row, "Peers and their multiples", "", { columns: peerColumns(results), rows: peerRows(results, peers, { ticker: company.identity.ticker, name: company.identity.name }, quote) }) + 1;
  }

  const nav = (row: number): string => onSheet(REIT_SHEET.nav, `B${row}`);
  const m = (amount: number | null | undefined): number | null => (typeof amount === "number" && Number.isFinite(amount) ? amount / M : null);
  const counted = (amount: number | null | undefined): number | string => (typeof amount === "number" && Number.isFinite(amount) ? (amount > 0 ? amount : "Not positive") : "—");
  const ev = writeLiveMultiples(
    sheet,
    row + 1,
    "The peers' EV/EBITDA, live",
    `Quartiles as the app takes them, of the peers with a positive EV/EBITDA (at least ${MIN_PEERS}; the same property type's where enough have one), times the REIT's EBITDA, less what ranks ahead of the common net of cash, per share and unit.`,
    [
      { key: "ebitda", label: `EBITDA, ${results.period?.label ?? "latest period"} (${moneyMillions()})`, value: m(figures.ebitda), role: "derived", numFmt: FORMAT.millions, note: "Operating income plus depreciation and amortisation; REIT lines sheet" },
      { key: "claimsAhead", label: `Debt, preferred and other noncontrolling interests, less cash (${moneyMillions()})`, formula: `${nav(NAV_ROW.debt)}+${nav(NAV_ROW.preferred)}+${nav(NAV_ROW.otherNoncontrolling)}-${nav(NAV_ROW.cash)}`, role: "model", numFmt: FORMAT.millions, note: "From the Net asset value sheet" },
      { key: "sharesAndUnits", label: "Shares and units, millions", formula: nav(NAV_ROW.sharesAndUnits), role: "model", numFmt: FORMAT.shares, note: "From the Net asset value sheet" },
    ],
    [
      {
        id: "evToEbitda",
        label: "EV / EBITDA",
        decimals: 1,
        baseLabel: "EBITDA",
        baseFormat: FORMAT.millions,
        base: (c) => `IF(${c.sharesAndUnits}>0,${c.ebitda},0)`,
        perShare: (multiple, base, c) => `(${multiple}*${base}-${c.claimsAhead})/${c.sharesAndUnits}`,
        minimum: MIN_PEERS,
      },
    ],
    results.evToEbitdaPeers.peers.map((peer) => ({ label: peerName(input, peer.ticker), values: { evToEbitda: counted(peer.figures.evToEbitda) }, source: savedPriceWords(input.peerFigures?.[peer.ticker.toUpperCase()]) })),
  );
  const perShare = writeLiveMultiples(
    sheet,
    ev.next,
    "The peers' P/FFO, P/AFFO and P/NAV, live",
    `Quartiles as the app takes them, of the peers with a positive multiple (at least ${MIN_PEERS}), applied to the REIT's FFO, AFFO and conventional NAV per share and unit.`,
    [
      { key: "peerNav", label: "Conventional NAV per share and unit", formula: nav(NAV_ROW.peerNav), role: "model", numFmt: FORMAT.perShare, note: "Subject property type convention, matching the basis of the saved peer multiples" },
      { key: "ffo", label: "FFO per share and unit", formula: nav(DDM_FFO_ROW), role: "model", numFmt: FORMAT.perShare, note: "As the dividend discount reads it, on the Net asset value sheet" },
      { key: "affo", label: "AFFO per share and unit", value: valuation.perShare.affo, role: valuation.perShare.affoBasis === "reported" ? "reported" : "derived", numFmt: FORMAT.perShare, note: valuation.perShare.affoBasis === "reported" ? "As reported; REIT lines sheet" : "FFO less recurring capital spending, over shares and units; REIT lines sheet" },
    ],
    [
      { id: "priceToFfo", label: "P / FFO", decimals: 1, baseLabel: "FFO per share and unit", baseFormat: FORMAT.perShare, base: (c) => c.ffo, minimum: MIN_PEERS },
      { id: "priceToNav", label: "P / NAV", decimals: 2, baseLabel: "Conventional NAV per share", baseFormat: FORMAT.perShare, base: (c) => c.peerNav, minimum: MIN_PEERS },
      { id: "priceToAffo", label: "P / AFFO", decimals: 1, baseLabel: "AFFO per share and unit", baseFormat: FORMAT.perShare, base: (c) => c.affo, minimum: MIN_PEERS },
    ],
    valuation.comps.peers.map((peer) => ({
      label: peerName(input, peer.ticker),
      values: { priceToNav: counted(peer.figures.priceToNav), priceToFfo: counted(peer.figures.priceToFfo), priceToAffo: counted(peer.figures.priceToAffo) },
      source: savedPriceWords(input.peerFigures?.[peer.ticker.toUpperCase()]),
    })),
  );
  return { sheet, cells: { ...ev.cells, ...perShare.cells } };
}

/** The cap rate the price implies, the EV/EBITDA grid where the REIT leads with it, leverage and the debt maturities, as the app computed them. */
function buildCapRate(input: ReitWorkbookInput): SheetModel {
  const { results, company, quote } = input;
  const { valuation } = results;
  const sheet = createSheet(REIT_SHEET.capRate, [56, 13, 13, 13, 13, 13, 13, 13]);
  sheet.frozen = { rows: 0, columns: 1 };
  title(sheet, `Cap rate and leverage: ${company.identity.name}`, `${moneyUnit()}. Values as computed by the app; NAV by cap rate and NOI recalculates on the Net asset value sheet.`);
  const latest = [{ key: "value", label: results.period?.label ?? "Latest" }];
  let row = writeTable(sheet, 4, "The cap rate the price implies", moneyUnit(), { columns: latest, rows: impliedCapRateRows(results, quote, company) }) + 1;
  const grid = results.settings.lead === "evToEbitda" ? evGrid(valuation.comps.evToEbitda?.statistics.median ?? null, results.figures.ebitda, valuation.claimsAhead, valuation.claims?.sharesAndUnits ?? null) : null;
  if (grid && results.figures.ebitda !== null) row = writeTable(sheet, row, "Value per share by EV/EBITDA multiple and EBITDA", `${money()} a share`, { columns: evGridColumns(grid), rows: evGridRows(grid, results.figures.ebitda) }) + 1;
  row = writeTable(sheet, row, "Leverage", moneyUnit(), { columns: latest, rows: leverageRows(results, company) }) + 1;
  const ladder = ladderRows(results, company);
  if (ladder.length) writeTable(sheet, row, "Debt maturity ladder", moneyUnit(), { columns: LADDER_COLUMNS, rows: ladder });
  return sheet;
}

/** The REIT deals and what they make this REIT worth, as the page shows them; values. */
function buildPrecedents(input: ReitWorkbookInput): SheetModel {
  const sheet = createSheet(REIT_SHEET.precedents, [40, 14, 28, 12, 14, 12, 12, 12]);
  title(sheet, "REIT deals", "Each multiple is the financial adviser's, quoted in the target's merger filing.");
  let row = writeTable(sheet, 4, "Value implied by the deals' multiples", `${money()} a share`, { columns: PRECEDENT_COLUMNS, rows: precedentRangeRows(input.results) }) + 1;
  const deals = input.deals?.filter((deal) => deal.kind === "reit");
  if (!deals) {
    setValue(sheet, `A${row}`, "The deals themselves are on the page's Precedents tab.", { role: "note" });
    return sheet;
  }
  if (!deals.length) {
    setValue(sheet, `A${row}`, "No verified REIT deal is saved yet.", { role: "note" });
    return sheet;
  }
  row = writeTable(sheet, row, "REIT deals, newest first", "", { columns: dealColumns(), rows: dealRows(deals) }) + 1;
  setValue(sheet, `A${row}`, "Filings", { role: "subtitle", bold: true });
  for (const deal of [...deals].sort((a, b) => b.announced.localeCompare(a.announced))) {
    row += 1;
    setValue(sheet, `A${row}`, deal.target, { role: "label" });
    setValue(sheet, `B${row}`, `${deal.filing.form}, filed ${deal.filing.filed}`, { role: "label" });
    setValue(sheet, `C${row}`, deal.filing.url, { role: "note" });
  }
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
  const sheet = createSheet(REIT_SHEET.notes, [44, 110]);
  title(sheet, "Sources and notes", `${input.company.identity.name} (${input.company.identity.ticker})`);
  const peers = new Set([...input.results.valuation.comps.peers, ...input.results.evToEbitdaPeers.peers].map((peer) => peer.ticker.toUpperCase()));
  let row = writeSources(
    sheet,
    4,
    {
      company: input.company,
      quote: input.quote,
      savedData: input.savedData,
      peerPrices: [...peers].map((ticker) => ({ ticker, priceAsOf: input.peerFigures?.[ticker]?.priceAsOf ?? null })),
      referenceNotes: input.referenceNotes,
      marketSources: input.marketSources,
    },
    2,
  );
  section(sheet, row, "What to know about this company's figures", 2);
  row += 1;
  for (const note of new Set([...input.company.warnings.filter((warning) => !warning.code.endsWith("-not-possible") && !isOmittedLineWarning(warning)).map((warning) => warning.message), ...input.notes])) {
    setValue(sheet, `A${row}`, note, { role: "note", wrap: true });
    row += 1;
  }
  row += 1;
  section(sheet, row, "Method", 2);
  row += 1;
  for (const line of [
    "The Net asset value sheet is written in formulas that mirror the app's model (engines/reit), and ends with the headline recalculated, in the app's order of methods, against the app's own at export.",
    "The Comps sheet's live blocks hold the peers' EV/EBITDA, P/FFO and P/AFFO as values and their quartiles as formulas; type over a peer's multiple and the value moves.",
    "The Cap rate, Precedents, REIT lines and Financials sheets hold values as the app computed them.",
  ]) {
    setValue(sheet, `A${row}`, line, { role: "note", wrap: true });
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
    row = writeStatement(sheet, row, heading, company, { columns: tables.columns, rows: marked.tables[0]! }, marked.notes);
  }
  return sheet;
}

/** The REIT's workbook, every formula evaluated: the sheets in the order of the operating workbook, cover first. */
export function buildReitWorkbook(input: ReitWorkbookInput): WorkbookModel {
  setDisplayCurrency(input.company.currency);
  // Held for an unresolved SEC filing: the cover, the filed sheets and the sources; no sheet values the company.
  if (input.filingHold) return buildHeldKindWorkbook({ ...input, filingHold: input.filingHold, price: input.results.price, headline: input.results.headline }, [
    [buildLinesSheet(input), "NOI, the FFO and AFFO bridges, dividends and shares, by period, from SEC filings. Values."],
    [buildStatements(input.company), "The three statements from SEC filings, without the lines a REIT does not carry. Values."],
  ], REIT_SHEET.notes);
  const comps = buildComps(input);
  const nav = buildNavSheet(input);
  writeReitHeadlineCheck(nav, input, comps.cells);
  const cover = buildKindCover({
    filingHold: input.filingHold,
    filedReleases: input.filedReleases,
    company: input.company,
    quote: input.quote,
    price: input.results.price,
    headline: input.results.headline,
    liveHeadline: onSheet(REIT_SHEET.nav, `B${NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live}`),
    generatedOn: input.generatedOn,
    sheets: [
      [REIT_SHEET.nav, "The net asset value from NOI to per share, the implied cap rate, NAV by cap rate and NOI, the FFO dividend discount, and the headline checked against the app. Recalculates."],
      [REIT_SHEET.capRate, "The cap rate the price implies, leverage and the debt maturities, as the app computed them. Values."],
      [REIT_SHEET.comps, "The peers and the values they imply, and the EV/EBITDA, P/FFO and P/AFFO the value can lead with, live. Recalculates."],
      [REIT_SHEET.precedents, "REIT deals and what they make this REIT worth, each multiple quoted from the target's merger filing. Values."],
      [REIT_SHEET.lines, "NOI, the FFO and AFFO bridges, dividends and shares, by period, from SEC filings. Values."],
      [REIT_SHEET.financials, "The three statements from SEC filings, without the lines a REIT does not carry. Values."],
      [REIT_SHEET.notes, "Sources, what to know about this company's figures, and the method."],
    ],
  });
  return evaluateWorkbook({
    title: `${input.company.identity.name} valuation`,
    sheets: [cover, nav, buildCapRate(input), comps.sheet, buildPrecedents(input), buildLinesSheet(input), buildStatements(input.company), buildNotesSheet(input)],
  });
}

export const reitWorkbookFileName = (input: Pick<ReitWorkbookInput, "company" | "generatedOn">): string => `${input.company.identity.ticker}-valuation-${input.generatedOn}.xlsx`;
