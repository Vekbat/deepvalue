// =============================================================================
// WHAT EVERY KIND'S WORKBOOK SHARES
// The operating workbook (export/build.ts) is the standard: a cover that
// states the value as exported and links to it recalculated, a key to how
// figures are marked, the sheets in the order of the app's views, the value
// sheet in live formulas with a check against the app, and notes that say
// where every figure came from. A bank's, insurer's, REIT's or sum-of-the-parts
// company's workbook builds its own value sheet and uses these for the rest:
// the cover, the sources, and the peers' multiples a headline is read from,
// written so that the quartiles and the value they give recalculate. Pure.
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { SourceLine } from "../market";
import type { RateRisk } from "@/workspace/kinds/rateRisk";
import { carriedAsOf, carriedFrom, contained, day, filingLink, heldValuation, holdNote, holdTitle, releaseNote, statementBasis, type FiledRelease, type FilingHold } from "@/data/universe/filingHolds";
import { moneyUnit } from "@/workspace/format";
import { FORMAT, heldLines, heldSheetsNote, label, section, title, type ReferenceLine } from "../build";
import { evaluateWorkbook } from "../formulas";
import { address, columnLetter, createSheet, onSheet, setFormula, setValue, type CellRole, type SheetModel, type WorkbookModel } from "../model";

/** What the page hands a kind's workbook beyond its results, where the page has it: each setting's basis and the reference rates. */
export interface KindExportSources {
  marketSources?: SourceLine[];
  /** The starting assumptions' notes (the kind's defaults.notes). */
  notes?: string[];
  /** Each setting's basis, by setting (the kind's defaults.fieldNotes): written beside the setting's blue cell. */
  fieldNotes?: Record<string, string>;
  /** The reference figures the cost of equity rests on (the workspace's referenceNotes): the risk-free rate, the premium. */
  referenceNotes?: ReferenceLine[];
  /** An unresolved SEC filing: the cover withholds the value and cites the filings and the last published value. */
  filingHold?: FilingHold;
  /** Earnings releases on the filed statements, not yet reflected: cited on the cover. */
  filedReleases?: FiledRelease[];
}

/** The headline as the app gives it, with why its method fell back and what to know about it. */
export interface ExportHeadline {
  perShare: number | null;
  method: string;
  low?: number | null;
  high?: number | null;
  fellBack?: string | null;
  caveat?: string | null;
}

/** Rows on every kind's cover, by meaning; values in column B (column C on the first row's central figure). */
export const COVER_ROW = {
  valueSection: 4,
  asExported: 5,
  liveSection: 7,
  live: 8,
  price: 9,
  againstPrice: 10,
  notes: 12,
} as const;

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export interface CoverInput {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  /** The share price the valuation used (null when none). */
  price: number | null;
  headline: ExportHeadline;
  /** The formula, on another sheet, of the headline as the workbook recalculates it. */
  liveHeadline: string | null;
  /** Each sheet after the cover, with what it holds, in order. */
  sheets: [string, string][];
  generatedOn: string;
  /** Held for an unresolved SEC filing: no value per share is stated, current or recalculated. */
  filingHold?: FilingHold;
  /** Earnings releases on the filed statements, not yet reflected: a cited note, not a hold. */
  filedReleases?: FiledRelease[];
}

/** The cover: the headline as exported (low, central, high), the same figure recalculated, the key, the sheets. */
export function buildKindCover(input: CoverInput): SheetModel {
  const { company, quote, headline, price, filingHold: hold } = input;
  const sheet = createSheet("Cover", [60, 16, 16, 16]);
  const R = COVER_ROW;
  title(sheet, `${company.identity.name} (${company.identity.ticker})`, `DeepValue · exported ${input.generatedOn} · ${moneyUnit()} unless stated`);
  // The same words as the page's filing notice: the last published value, dated, and each filing with its link.
  // The same words as the page's notice; a carried issuer's flag names why it is not updated and its values' date.
  const from = hold ? carriedFrom(hold) : null;
  if (hold) setValue(sheet, "A3", holdNote(hold), { role: "header", wrap: true, span: 4 });

  section(sheet, R.valueSection, "Value per share", 4);
  ["Low", "Central", "High"].forEach((text, i) => setValue(sheet, address(i + 2, R.valueSection), text, { role: "section", align: "right" }));
  label(sheet, R.asExported, `${capitalise(headline.method)}, as exported`, { bold: true });
  [headline.low ?? null, headline.perShare, headline.high ?? null].forEach((amount, i) =>
    hold
      ? setValue(sheet, address(i + 2, R.asExported), from ? "Not rebuilt" : "Withheld", { role: "missing", bold: i === 1, align: "right" })
      : setValue(sheet, address(i + 2, R.asExported), amount ?? "—", { role: amount === null ? "missing" : "model", numFmt: FORMAT.perShare(), bold: i === 1, align: "right" }),
  );

  section(sheet, R.liveSection, "Live in this workbook", 4);
  label(sheet, R.live, `${capitalise(headline.method)}, recalculated`, { bold: true });
  if (hold) setValue(sheet, `B${R.live}`, from ? "Not rebuilt" : "Withheld", { role: "missing", bold: true, align: "right" });
  else if (input.liveHeadline === null) setValue(sheet, `B${R.live}`, "—", { role: "missing", align: "right" });
  else setFormula(sheet, `B${R.live}`, input.liveHeadline, { role: "model", numFmt: FORMAT.perShare(), bold: true });
  label(sheet, R.price, from ? "Share price, " + day(from.asOf) + " close" : quote?.manual ? "Share price (entered by hand)" : "Share price");
  setValue(sheet, `B${R.price}`, price ?? "—", { role: price === null ? "missing" : quote?.manual ? "input" : "reported", numFmt: FORMAT.perShare(), align: "right" });
  label(sheet, R.againstPrice, "Value against the price");
  if (price !== null && input.liveHeadline !== null && !hold) setFormula(sheet, `B${R.againstPrice}`, `IF(B${R.live}="N/M","N/M",IF(AND(B${R.price}>0,B${R.live}<>"—"),B${R.live}/B${R.price}-1,"—"))`, { role: "model", numFmt: FORMAT.percent(1), align: "right" });
  else setValue(sheet, `B${R.againstPrice}`, "—", { role: "missing", align: "right" });

  let row = R.notes;
  // Held: the value last published, dated, and why no sheet values the company. The headline's fallback and caveat
  // describe this week's value, so they are left out with it.
  const held = hold ? [(from ? carriedAsOf(from) + " " : "") + heldValuation(hold.held), heldSheetsNote(hold)] : [];
  const releases = hold ? [] : (input.filedReleases ?? []).map(release => releaseNote(release, statementBasis(company)) + " " + filingLink(release.event));
  for (const note of [...held, ...releases, ...(hold ? [] : [headline.fellBack, headline.caveat])].filter((text): text is string => Boolean(text))) {
    setValue(sheet, `A${row}`, note, { role: "note", wrap: true });
    row += 1;
  }
  if (row > R.notes) row += 1;

  section(sheet, row, "How figures are marked", 4);
  row += 1;
  const key: [CellRole, string][] = [
    ["input", "An assumption you can change"],
    ["reported", "Read from an SEC filing, or a market price"],
    ["derived", "Derived from the filings"],
    ["estimated", "Estimated: not stated in the filings; see the note beside it"],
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
  for (const [name, purpose] of input.sheets) {
    setValue(sheet, `A${row}`, `${name}: ${purpose}`, { role: "label" });
    row += 1;
  }
  row += 1;
  setValue(sheet, `A${row}`, "Educational tool. Not investment advice.", { role: "note", bold: true });
  return sheet;
}

/** What a held specialist's workbook is built from: the cover's figures and the sources. */
export interface HeldKindInput extends KindExportSources {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  price: number | null;
  headline: ExportHeadline;
  generatedOn: string;
  savedData?: boolean;
  filingHold: FilingHold;
}

/**
 * A specialist held for an unresolved SEC filing or a failed weekly check (plan P4): the cover (the value last published,
 * dated, and the filings or checks), the filed sheets its page keeps, and the sources. No sheet computes a value per share, so none can appear as a value, a
 * formula or a cached result until a reviewer records a decision.
 */
export function buildHeldKindWorkbook(input: HeldKindInput, filed: [sheet: SheetModel, purpose: string][], notesName: string): WorkbookModel {
  const { company, filingHold: hold } = input;
  const notes = createSheet(notesName, [44, 110]);
  title(notes, "Sources and notes", `${company.identity.name} (${company.identity.ticker})`);
  let row = writeSources(notes, 4, { company, quote: input.quote, savedData: input.savedData ?? true, marketSources: input.marketSources, referenceNotes: input.referenceNotes }, 2);
  section(notes, row, holdTitle(hold), 2);
  row += 1;
  const lines = [...heldLines(hold), "Educational tool. Not investment advice."];
  for (const line of lines) {
    setValue(notes, `A${row}`, line, { role: "note", wrap: true });
    row += 1;
  }
  const cover = buildKindCover({
    ...input, liveHeadline: null,
    sheets: [...filed.map(([sheet, purpose]): [string, string] => [sheet.name, purpose]), [notesName, carriedFrom(hold) ? "Sources, why the company is not updated and the value published then." : contained(hold) || hold.carry ? "Sources and why the valuation is withheld." : "Sources and the filings awaiting review."]],
  });
  return evaluateWorkbook({ title: `${company.identity.name} valuation`, sheets: [cover, ...filed.map(([sheet]) => sheet), notes] });
}

/**
 * Where the figures come from, from `top` down in column A (and the reference rates' values in column B): the filings,
 * the share price, the peers' saved prices, and the reference rates where the page passed them. Returns the next free row.
 */
export function writeSources(
  sheet: SheetModel,
  top: number,
  input: { company: CompanyFinancials; quote: MarketQuote | null; savedData: boolean; marketSources?: SourceLine[]; peerPrices?: { ticker: string; priceAsOf: string | null }[]; referenceNotes?: ReferenceLine[] },
  width: number,
): number {
  const { company, quote } = input;
  let row = top;
  section(sheet, row, "Sources", width);
  row += 1;
  setValue(sheet, `A${row}`, `Company filings on SEC EDGAR, ${input.savedData ? "saved" : "retrieved"} ${company.source.retrievedAt.slice(0, 10)}. CIK ${company.identity.cik}.`, { role: "note", wrap: true });
  row += 1;
  setValue(sheet, `A${row}`, quote ? `Share price: ${quote.manual ? "entered by hand" : `${quote.source}, ${quote.asOf}`}.` : "Share price: none available.", { role: "note", wrap: true });
  row += 1;
  for (const [what, where] of input.marketSources ?? []) {
    setValue(sheet, `A${row}`, what + " · " + where, { role: "note", wrap: true });
    row += 1;
  }
  const peers = input.peerPrices ?? [];
  if (peers.length) {
    const dates = [...new Set(peers.map((peer) => peer.priceAsOf ?? "undated"))].sort();
    setValue(sheet, `A${row}`, `Peers' multiples: each peer's own filings at the app's saved share price (${dates.join(", ")}): ${peers.map((peer) => peer.ticker).join(", ")}.`, { role: "note", wrap: true });
    row += 1;
  }
  for (const reference of input.referenceNotes ?? []) {
    setValue(sheet, `A${row}`, `${reference.label}: ${reference.source}, ${reference.asOf}. ${reference.url}`, { role: "note", wrap: true });
    setValue(sheet, `B${row}`, reference.value, { role: "reported", numFmt: reference.label.toLowerCase().includes("beta") ? "0.00" : FORMAT.percent(2) });
    row += 1;
  }
  return row + 1;
}

/** One figure of the company's own that a peer multiple is applied to. */
export interface BaseFigure {
  key: string;
  label: string;
  /** A constant (in the sheet's units) or a formula. */
  value?: number | null;
  formula?: string;
  role: CellRole;
  numFmt: string;
  note?: string;
}

/** One peer multiple: the peers' figures in a column, and the value per share their quartiles give. */
export interface LiveMultiple {
  id: string;
  label: string;
  /** Decimal places the app shows the multiple with. */
  decimals: number;
  /** The formula of the figure the multiple is applied to, from the base figures' cells (by key). */
  base: (cells: Record<string, string>) => string;
  baseLabel: string;
  baseFormat: string;
  /** Value per share at a multiple (a cell or a formula), from the base cell and the figures' cells. Default: multiple × base. */
  perShare?: (multiple: string, base: string, cells: Record<string, string>) => string;
  /** Fewest peers the multiple needs (the engines' minimum). */
  minimum: number;
}

/** A peer's row: each multiple's figure (a number counted in its column; text for one left out, saying why) and its source. */
export interface LivePeer {
  label: string;
  values: Record<string, number | string | null>;
  source: string;
}

/** The cells of one multiple's block, each qualified with its sheet's name so another sheet can read it. */
export interface LiveMultipleCells {
  count: string;
  low: string;
  mid: string;
  high: string;
  base: string;
  /** Per share at the lower quartile, the median and the upper quartile. */
  perShare: { low: string; mid: string; high: string };
  /** True in Excel when the multiple gives a value: enough peers and a positive base. */
  gives: string;
}

const qualified = (sheet: SheetModel, cell: string): string => onSheet(sheet.name, cell.replace(/\$/g, ""));

/**
 * The peers' multiples a value is read from, as values, with their count, quartiles and the value per share they give
 * written as formulas (COUNT, QUARTILE, MEDIAN), so a peer's figure typed over in Excel moves the value. A peer left out
 * of a multiple, as the app leaves it out, holds text saying why, which the functions skip. Returns the cells and the
 * next free row.
 */
export function writeLiveMultiples(
  sheet: SheetModel,
  top: number,
  heading: string,
  description: string,
  figures: BaseFigure[],
  multiples: LiveMultiple[],
  peers: LivePeer[],
): { next: number; cells: Record<string, LiveMultipleCells>; figureCells: Record<string, string> } {
  const last = multiples.length + 2;
  const sourceColumn = columnLetter(last);
  let row = top;
  section(sheet, row, heading, last);
  row += 1;
  setValue(sheet, `A${row}`, description, { role: "note" });
  row += 1;

  const figureCells: Record<string, string> = {};
  for (const figure of figures) {
    label(sheet, row, figure.label);
    const at = `$B$${row}`;
    figureCells[figure.key] = at;
    if (figure.formula !== undefined) setFormula(sheet, `B${row}`, figure.formula, { role: "model", numFmt: figure.numFmt });
    else setValue(sheet, `B${row}`, figure.value ?? null, figure.value === null || figure.value === undefined ? { role: "missing" } : { role: figure.role, numFmt: figure.numFmt });
    if (figure.note) setValue(sheet, `${sourceColumn}${row}`, figure.note, { role: "note" });
    row += 1;
  }
  row += 1;

  setValue(sheet, `A${row}`, "Peer", { role: "header" });
  multiples.forEach((multiple, i) => setValue(sheet, address(i + 2, row), multiple.label, { role: "header", align: "right" }));
  setValue(sheet, `${sourceColumn}${row}`, "Source", { role: "header" });
  row += 1;
  const first = row;
  for (const peer of peers) {
    label(sheet, row, peer.label);
    multiples.forEach((multiple, i) => {
      const value = peer.values[multiple.id] ?? null;
      const at = address(i + 2, row);
      if (typeof value === "number") setValue(sheet, at, value, { role: "model", numFmt: FORMAT.multiple(multiple.decimals) });
      else setValue(sheet, at, value ?? "—", { role: "missing", align: "right" });
    });
    setValue(sheet, `${sourceColumn}${row}`, peer.source, { role: "note" });
    row += 1;
  }
  const lastPeer = row - 1;

  const cells: Record<string, LiveMultipleCells> = {};
  const rows = { count: row, low: row + 1, mid: row + 2, high: row + 3, base: row + 4, perLow: row + 5, perMid: row + 6, perHigh: row + 7 };
  label(sheet, rows.count, "Peers counted", { ruleAbove: true });
  label(sheet, rows.low, "Lower quartile");
  label(sheet, rows.mid, "Median", { bold: true });
  label(sheet, rows.high, "Upper quartile");
  label(sheet, rows.base, "Applied to: the company's own figure");
  label(sheet, rows.perLow, "Value per share at the lower quartile");
  label(sheet, rows.perMid, "Value per share at the median", { bold: true });
  label(sheet, rows.perHigh, "Value per share at the upper quartile");
  multiples.forEach((multiple, i) => {
    const column = columnLetter(i + 2);
    const range = peers.length ? `${column}${first}:${column}${lastPeer}` : null;
    const count = `${column}${rows.count}`;
    const base = `${column}${rows.base}`;
    const enough = `${count}>=${multiple.minimum}`;
    const multipleFormat = FORMAT.multiple(multiple.decimals);
    setFormula(sheet, count, range ? `COUNT(${range})` : "0", { role: "model", numFmt: "0", ruleAbove: true });
    const stat = (r: number, fn: string, bold = false): void =>
      setFormula(sheet, `${column}${r}`, range ? `IF(${enough},${fn},"—")` : '"—"', { role: "model", numFmt: multipleFormat, align: "right", bold });
    stat(rows.low, `QUARTILE(${range},1)`);
    stat(rows.mid, `MEDIAN(${range})`, true);
    stat(rows.high, `QUARTILE(${range},3)`);
    setFormula(sheet, base, multiple.base(figureCells), { role: "model", numFmt: multiple.baseFormat });
    setValue(sheet, `${sourceColumn}${rows.base}`, multiples.map((m) => `${m.label}: ${m.baseLabel}`).join("; "), { role: "note" });
    const gives = `AND(${enough},${base}>0)`;
    const perShare = (statCell: string): string => (multiple.perShare ? multiple.perShare(statCell, base, figureCells) : `${statCell}*${base}`);
    const value = (r: number, statRow: number, bold = false): void =>
      setFormula(sheet, `${column}${r}`, range ? `IF(${gives},${perShare(`${column}${statRow}`)},"—")` : '"—"', { role: "model", numFmt: FORMAT.perShare(), align: "right", bold });
    value(rows.perLow, rows.low);
    value(rows.perMid, rows.mid, true);
    value(rows.perHigh, rows.high);
    const q = (cell: string): string => qualified(sheet, cell);
    cells[multiple.id] = {
      count: q(count),
      low: q(`${column}${rows.low}`),
      mid: q(`${column}${rows.mid}`),
      high: q(`${column}${rows.high}`),
      base: q(base),
      perShare: { low: q(`${column}${rows.perLow}`), mid: q(`${column}${rows.perMid}`), high: q(`${column}${rows.perHigh}`) },
      gives: `AND(${q(count)}>=${multiple.minimum},${q(base)}>0)`,
    };
  });
  return { next: rows.perHigh + 2, cells, figureCells };
}

/** Rows of the check block every value sheet ends with, from its section row. */
export const HEADLINE_CHECK_OFFSET = { section: 0, method: 1, live: 2, app: 3, difference: 4 } as const;

/**
 * The headline check: the lead method in words, the headline recalculated (a formula the kind gives: its value sheet's
 * figure, or the peers' median value with the same fallback the app takes), the headline in the app at export, and the
 * difference, zero until an input is changed. Values in the given column. Returns the headline cell's address.
 */
export function writeHeadlineCheck(sheet: SheetModel, top: number, column: string, headline: ExportHeadline, formula: string, width: number): string {
  const O = HEADLINE_CHECK_OFFSET;
  const at = (offset: number): string => `${column}${top + offset}`;
  section(sheet, top + O.section, "Headline, checked against the app", width);
  label(sheet, top + O.method, "Method the value leads with");
  setValue(sheet, at(O.method), capitalise(headline.method), { role: "label", align: "right" });
  label(sheet, top + O.live, "Headline value per share, recalculated", { bold: true });
  setFormula(sheet, at(O.live), formula, { role: "model", numFmt: FORMAT.perShare(), bold: true });
  label(sheet, top + O.app, "Headline value per share in the app when exported");
  setValue(sheet, at(O.app), headline.perShare, headline.perShare === null ? { role: "missing" } : { role: "model", numFmt: FORMAT.perShare() });
  label(sheet, top + O.difference, "Difference (zero until an input is changed)");
  setFormula(sheet, at(O.difference), `IF(${at(O.live)}="N/M","N/M",IF(OR(${at(O.live)}="—",${at(O.app)}=""),"—",${at(O.live)}-${at(O.app)}))`, { role: "model", numFmt: FORMAT.perShare() });
  return at(O.live);
}

/** Where a peer's multiples come from: its own filings at its saved price, with the price and its date where saved. */
export function savedPriceWords(saved: { price: number | null; priceAsOf: string | null } | undefined): string {
  if (!saved || saved.price === null || !Number.isFinite(saved.price)) return "Its own filings at the app's saved share price";
  return `Its own filings at its saved share price, $${saved.price.toFixed(2)}${saved.priceAsOf ? ` on ${saved.priceAsOf}` : ""}`;
}

/**
 * Where each input comes from, in the given column beside it: for a setting, its basis as the page states it (the
 * page's field notes, by key), else the words given; for a figure (no key), the words given.
 */
export function writeBases(sheet: SheetModel, column: string, fieldNotes: Record<string, string> | undefined, rows: [row: number, key: string | null, words: string][]): void {
  for (const [row, key, words] of rows) setValue(sheet, `${column}${row}`, (key ? fieldNotes?.[key] : undefined) ?? words, { role: "note" });
}

/**
 * Mirror the editor bounds and make each dependent formula safe even when a
 * paste bypasses Excel validation. The epsilon absorbs decimal representation
 * error at exactly 50 bp (e.g. 3.00% less 2.50%).
 */
export function writeRateGuard(sheet: SheetModel, rows: { costOfEquity: number; terminalGrowth: number }) {
  const k = `$B$${rows.costOfEquity}`;
  const g = `$B$${rows.terminalGrowth}`;
  const checkRow = rows.terminalGrowth + 1;
  const valid = `IF(COUNT(${k},${g})=2,AND(${k}-${g}>=0.005-0.000000000001,${k}<=0.25,${g}>=-0.02,${g}<=0.06),0)`;
  const error = "Cost of equity must be at least 0.50 percentage points above terminal growth and at most 25%. Growth must be between −2% and 6%.";
  sheet.validations = [rows.costOfEquity, rows.terminalGrowth].map((row) => ({ address: `B${row}`, formula: valid, error }));
  label(sheet, checkRow, "Cost of equity at least 0.50 percentage points above growth");
  setFormula(sheet, `B${checkRow}`, `IF(${valid},"OK","N/M")`, { role: "model", bold: true });
  setValue(sheet, `C${checkRow}`, "Maximum cost of equity 25%. Growth range −2% to 6%.", { role: "note" });
  return (cell: string, formula: string, style?: Parameters<typeof setFormula>[3]) =>
    setFormula(sheet, cell, `IF($B$${checkRow}="OK",${formula},"N/M")`, style);
}

/** Independent dividend-discount calculation for a fixed return path. Cells B
 * and C hold rate and value. All distributions and terminal book stay linked. */
export function writeRateRisk(sheet: SheetModel, rows: {
  headlineCheck: number; costOfEquity: number; distributions: number; excessCapital: number;
  terminalReturn: number; terminalGrowth: number; bookAtEnd: number; shares: number;
}, firstYear: number, years: number, risk: RateRisk) {
  const top = rows.headlineCheck + HEADLINE_CHECK_OFFSET.difference + 2;
  section(sheet, top, "Discount rate sensitivity · fixed return path", 2 + years);
  const rate = { role: "model" as const, numFmt: FORMAT.percent(2) };
  label(sheet, top + 1, risk.fallback ? "Assumed market beta" : "Peer beta");
  setValue(sheet, `B${top + 1}`, risk.beta, { role: "input", numFmt: FORMAT.number(3) });
  label(sheet, top + 2, "Risk-free rate");
  setValue(sheet, `B${top + 2}`, risk.riskFreeRate, { ...rate, role: "input" });
  label(sheet, top + 3, "Equity risk premium");
  setValue(sheet, `B${top + 3}`, risk.equityRiskPremium, { ...rate, role: "input" });
  label(sheet, top + 4, "Policy minimum (assumption)");
  setValue(sheet, `B${top + 4}`, risk.floor, rate);
  label(sheet, top + 5, "Excess-return scenarios");
  setValue(sheet, `B${top + 5}`, "Rate", { role: "header" });
  setValue(sheet, `C${top + 5}`, "$ / share", { role: "header" });
  const scenarios = [
    ["Unbounded CAPM", `B${top + 2}+B${top + 1}*B${top + 3}`],
    ["Selected rate − 100 bp", `B${rows.costOfEquity}-0.01`],
    ["Selected rate + 100 bp", `B${rows.costOfEquity}+0.01`],
  ] as const;
  scenarios.forEach(([name, formula], i) => {
    const row = top + 6 + i;
    const k = `B${row}`;
    const g = `B${rows.terminalGrowth}`;
    label(sheet, row, name);
    setFormula(sheet, k, i === 0 ? formula : `IF(COUNT(B${rows.costOfEquity})=1,${formula},"N/M")`, rate);
    const distributions = Array.from({ length: years }, (_, y) => `${address(firstYear + y, rows.distributions)}/(1+${k})^${y + 1}`).join("+");
    const terminal = `B${rows.bookAtEnd}*(B${rows.terminalReturn}-${g})/(${k}-${g})/(1+${k})^${years}`;
    setFormula(sheet, `C${row}`, `IF(AND($B$${rows.terminalGrowth + 1}="OK",COUNT(${k},${g})=2,B${rows.shares}>0),IF(${k}-${g}>0.000000000001,(B${rows.excessCapital}+${distributions}+${terminal})/B${rows.shares},"N/M"),"N/M")`, { role: "model", numFmt: FORMAT.perShare() });
  });
}
