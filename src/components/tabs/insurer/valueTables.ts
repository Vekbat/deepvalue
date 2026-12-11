// =============================================================================
// THE INSURER VIEWS' TABLES: THE EXCESS RETURN
// The value tab's rows, as the DCF tab orders them: the assumptions (each with
// its numbered note), the result from book to value per share, the year-by-year
// build-up, the cost of equity × terminal return grid, and the return the price
// implies. The value is built on book (P&C, reinsurers, multi-line) or book
// excluding AOCI (life, Ameriprise), as the spec's settings say. Pure.
// =============================================================================

import type { SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { MarketQuote } from "@/data/providers/types";
import type { ExcessReturnYear } from "@/engines/equity";
import { bookBeside, type InsurerResults, type InsurerSettings } from "@/workspace/kinds/insurer";
import { multiple, percent, projectionYearLabel, type FigureKind } from "@/workspace/format";
import { tape, term } from "@/workspace/terms";
import { BASIS_WORDS, CAPITAL_WORDS, capitalize, capitalKind, derivedCell, finite, inputCell, m, marketCell, modelCell, statedText, withArticle, wordsCell, type InsurerEdit } from "./cells";

type SettingKey = "costOfEquity" | "startingReturn" | "terminalReturn" | "holdYears" | "fadeEndYear" | "growth" | "terminalGrowth" | "capitalTarget";

export const ASSUMPTION_COLUMNS: SheetColumn[] = [
  { key: "value", label: "In use" },
  { key: "start", label: "Starting" },
];

const FAMILY_WORDS: Record<InsurerSettings["family"], string> = {
  pc: "Property and casualty",
  reinsurer: "Reinsurer",
  multiLine: "Multi-line",
  life: "Life",
  amp: "Ameriprise",
};

/** The labels of the settings, on the equity basis in use. */
function settingLabel(key: SettingKey, settings: InsurerSettings): string {
  const words = BASIS_WORDS[settings.equityBasis];
  switch (key) {
    case "costOfEquity":
      return "Cost of equity";
    case "startingReturn":
      return `Starting ${words.roe}`;
    case "terminalReturn":
      return `Terminal ${words.roe}`;
    case "holdYears":
      return `Years at the starting ${words.roe}`;
    case "fadeEndYear":
      return "Year the fade ends";
    case "growth":
      return `${capitalize(words.short)} growth`;
    case "terminalGrowth":
      return "Terminal growth";
    case "capitalTarget":
      return `${CAPITAL_WORDS[settings.capitalBasis].label} target`;
  }
}

/** Which note explains a setting that has none of its own. */
const NOTE_FOR: Partial<Record<SettingKey, string>> = { holdYears: "fadeEndYear", terminalGrowth: "fadeEndYear" };

/**
 * The excess return's settings, each editable, each with a numbered note on why it starts where it does; the method
 * (family, equity basis, capital basis, lead) above them, with its notes. Notes are numbered in the order they first
 * appear; a note two settings share is printed once.
 */
export function assumptionRows(
  settings: InsurerSettings,
  defaults: InsurerSettings,
  fieldNotes: Record<string, string>,
  edit: InsurerEdit | undefined,
): { rows: SheetRow[]; notes: { mark: string; text: string }[] } {
  const notes: { mark: string; text: string }[] = [];
  const markFor = (key: string): string[] => {
    const text = fieldNotes[key];
    if (!text) return [];
    const found = notes.find((note) => note.text === text);
    if (found) return [found.mark];
    const mark = String(notes.length + 1);
    notes.push({ mark, text });
    return [mark];
  };
  const noteOf = (key: SettingKey): string | undefined => fieldNotes[key] ?? (NOTE_FOR[key] ? fieldNotes[NOTE_FOR[key]!] : undefined);
  const set = (key: SettingKey) => (value: number) =>
    edit?.((current) => {
      if (key === "holdYears") return { ...current, holdYears: Math.min(Math.max(0, Math.round(value)), current.fadeEndYear) };
      if (key === "fadeEndYear") {
        const end = Math.max(1, Math.round(value));
        return { ...current, fadeEndYear: end, holdYears: Math.min(current.holdYears, end) };
      }
      return { ...current, [key]: value };
    });
  const ck = capitalKind(settings.capitalBasis);
  const spec: Record<SettingKey, { kind: FigureKind; range: { min?: number; max?: number; rangeNote?: string; decimals?: number }; fallback: string }> = {
    costOfEquity: { kind: "percent", range: { min: settings.terminalGrowth + 0.005, max: 0.25, decimals: 2, rangeNote: `it must stay above terminal growth, ${percent(settings.terminalGrowth, 2)}` }, fallback: "CAPM on the peers' levered beta." },
    startingReturn: { kind: "percent", range: { min: -0.5, max: 1, decimals: 1 }, fallback: "Measured from the filings." },
    terminalReturn: { kind: "percent", range: { min: -0.2, max: 0.6, decimals: 1 }, fallback: "The return the insurer settles at." },
    holdYears: { kind: "number", range: { min: 0, max: settings.fadeEndYear, rangeNote: `it cannot pass the year the fade ends, ${settings.fadeEndYear}` }, fallback: "Years 1 to 5 at the starting return." },
    fadeEndYear: { kind: "number", range: { min: 1, max: 30 }, fallback: "A straight fade to the terminal return by year 10." },
    growth: { kind: "percent", range: { min: -0.1, max: 0.2, decimals: 1 }, fallback: "Book grows with premiums or assets at the capital target." },
    terminalGrowth: { kind: "percent", range: { min: -0.02, max: Math.min(0.06, settings.costOfEquity - 0.005), decimals: 1, rangeNote: `it must stay below the cost of equity, ${percent(settings.costOfEquity, 2)}` }, fallback: "The app's terminal growth." },
    capitalTarget: {
      kind: ck.kind,
      range: settings.capitalBasis === "premiumsToEquity" ? { min: 0.1, max: 10, decimals: 2 } : { min: 0.01, max: 0.5, decimals: 2 },
      fallback: "The ratio the payout holds.",
    },
  };
  const startText = (key: SettingKey): string => {
    const value = defaults[key];
    if (!finite(value)) return "none";
    if (key === "holdYears" || key === "fadeEndYear") return String(value);
    if (key === "capitalTarget") return statedText(settings.capitalBasis, value);
    return percent(value, 2);
  };
  const row = (key: SettingKey, style?: SheetRow["style"]): SheetRow => {
    const { kind, range, fallback } = spec[key];
    const note = noteOf(key);
    const changed = settings[key] !== defaults[key];
    const basis = `${note ?? fallback}${changed ? ` You have changed it from the starting ${startText(key)}.` : ""}`;
    const start = defaults[key];
    return {
      key,
      label: settingLabel(key, settings),
      style,
      marks: markFor(fieldNotes[key] ? key : (NOTE_FOR[key] ?? key)),
      cells: [
        inputCell(settings[key] as number | null, kind, basis, edit ? set(key) : undefined, range),
        finite(start)
          ? { value: start, kind, decimals: range.decimals, source: { kind: "model", formula: `The starting value. ${note ?? fallback}` } }
          : { value: null, kind, source: { kind: "missing", reason: note ?? "No starting value." } },
      ],
    };
  };
  const words = BASIS_WORDS[settings.equityBasis];
  const methodNote = (key: string, fallback: string): string => fieldNotes[key] ?? fallback;
  const rows: SheetRow[] = [
    { key: "section-method", label: "Method" },
    {
      key: "family",
      label: "Family",
      marks: markFor("family"),
      cells: [wordsCell(FAMILY_WORDS[settings.family], methodNote("family", "The insurer's family, from the runbook's list or its GICS sub-industry: it sets the equity, the capital rule and the lead.")), null],
    },
    {
      key: "equityBasis",
      label: "Valued on",
      marks: markFor("equityBasis"),
      cells: [wordsCell(capitalize(words.book), methodNote("equityBasis", "Property and casualty insurers and reinsurers are valued on book value as filed.")), null],
    },
    {
      key: "capitalBasis",
      label: "Capital held as",
      cells: [wordsCell(CAPITAL_WORDS[settings.capitalBasis].label, settings.capitalBasis === "premiumsToEquity" ? "Premiums earned ÷ equity: how much business each dollar of equity writes." : "Equity ÷ (total assets − separate account assets): the life measure of leverage."), null],
    },
    ...(settings.headline === "priceEarnings"
      ? [{ key: "headline", label: "The headline leads with", marks: markFor("headline"), cells: [wordsCell("P / E", methodNote("headline", "P/E against the peers.")), null] } satisfies SheetRow]
      : []),
    { key: "section-return", label: `Return on ${words.book}` },
    row("costOfEquity"),
    row("startingReturn"),
    row("terminalReturn"),
    row("holdYears"),
    row("fadeEndYear"),
    { key: "section-growth", label: "Growth" },
    row("growth"),
    row("terminalGrowth"),
    { key: "section-capital", label: "Capital" },
    settings.capitalTarget === null && defaults.capitalTarget === null
      ? {
          key: "capitalTarget",
          label: settingLabel("capitalTarget", settings),
          marks: markFor("capitalTarget"),
          cells: [
            { value: null, kind: ck.kind, source: { kind: "missing", reason: fieldNotes.capitalTarget ?? "No capital ratio can be measured: there is no capital target." } },
            { value: null, kind: ck.kind, source: { kind: "missing", reason: "No starting value." } },
          ],
        }
      : row("capitalTarget"),
  ];
  return { rows, notes };
}

export const SUMMARY_COLUMN: SheetColumn[] = [{ key: "value", label: "Value" }];

/** From book to value per share, with the dividend discount on the same forecast beside it. */
export function excessSummaryRows(results: InsurerResults, quote: MarketQuote | null): SheetRow[] {
  const er = results.excessReturn;
  if (!er.ok) return [];
  const words = BASIS_WORDS[results.settings.equityBasis];
  const capital = CAPITAL_WORDS[results.settings.capitalBasis];
  const mm = (value: number) => value / 1e6;
  const rows: SheetRow[] = [
    {
      key: "book",
      label: `${capitalize(words.book)} held at the target`,
      cells: [modelCell(mm(er.inputs.book), "millions", `${capitalize(words.book)} − equity above the ${capital.label.toLowerCase()} target (where added): the equity the premiums or assets need.`, 0)],
    },
    {
      key: "excessCapital",
      label: "Plus equity above the target, at face",
      style: "indent",
      cells: [modelCell(mm(er.inputs.excessCapital), "millions", `${capitalize(words.book)} − ${capital.equityNeeds.toLowerCase()}; valued once, today. Zero where it is not added; negative for a shortfall.`, 0)],
    },
    {
      key: "explicit",
      label: `Plus present value of excess returns, years 1 to ${er.inputs.fadeEndYear}`,
      style: "indent",
      cells: [modelCell(mm(er.presentValueOfExcessReturns), "millions", `The sum of each year's (${words.roe} − cost of equity) × opening ${words.short}, discounted at the cost of equity. See the build-up below.`, 0)],
    },
    {
      key: "terminal",
      label: "Plus present value of the terminal excess",
      style: "indent",
      cells: [
        modelCell(
          mm(er.terminal.presentValueOfExcess),
          "millions",
          `(Justified multiple ${multiple(er.terminal.multipleOfBook, 2)} − 1) × ${words.short} at year ${er.inputs.fadeEndYear}, discounted. The multiple is (terminal ${words.roe} − growth) ÷ (cost of equity − growth).`,
          0,
        ),
      ],
    },
    {
      key: "equityValue",
      label: "Equity value",
      style: "total",
      cells: [
        modelCell(
          mm(er.equityValue),
          "millions",
          `${capitalize(words.book)} held + excess capital + present value of the excess returns + present value of the terminal excess.`,
          0,
          tape(
            term(`${capitalize(words.short)} held`, mm(er.inputs.book), "millions", "model"),
            term("Excess capital", mm(er.inputs.excessCapital), "millions", "model", "+"),
            term(`Excess returns, years 1 to ${er.inputs.fadeEndYear}`, mm(er.presentValueOfExcessReturns), "millions", "model", "+"),
            term("Terminal excess", mm(er.terminal.presentValueOfExcess), "millions", "model", "+"),
          ),
        ),
      ],
    },
    {
      key: "shares",
      label: "Shares outstanding (millions)",
      cells: [
        finite(er.inputs.shares)
          ? { value: er.inputs.shares / 1e6, kind: "shares", source: { kind: "derived", formula: "Common shares outstanding at the period end, from the cover page or the balance sheet." } }
          : derivedCell(null, "shares", "", undefined, undefined, "No share count is filed for the latest period: the value cannot be put per share."),
      ],
    },
    {
      key: "perShare",
      label: "Value per share",
      style: "total",
      cells: [
        modelCell(er.perShare, "perShare", "Equity value ÷ shares outstanding.", undefined, tape(term("Equity value, millions", mm(er.equityValue), "millions", "model"), term("Shares, millions", m(er.inputs.shares), "shares", "derived", "÷")), "No share count is filed: the value cannot be put per share."),
      ],
    },
    { key: "multipleOfBook", label: `Value to ${words.short}`, style: "ratio", cells: [modelCell(er.multipleOfBook, "multiple", `Equity value ÷ ${words.book} held today (book + excess capital).`, 2)] },
    {
      key: "ddm",
      label: "Cross-check: dividend discount per share",
      cells: [modelCell(er.dividendDiscount.perShare, "perShare", "Excess capital + present value of each year's distributions + present value of the terminal equity, ÷ shares. On clean-surplus book it equals the excess return.", undefined, undefined, "No share count is filed.")],
    },
  ];
  if (quote && finite(results.price) && finite(er.perShare)) {
    rows.push(
      { key: "price", label: "Share price", cells: [marketCell(results.price, quote)] },
      { key: "againstPrice", label: "Value against the price", style: "ratio", cells: [modelCell(er.perShare / results.price - 1, "percent", "Value per share ÷ share price − 1.", 1)] },
    );
  }
  return rows;
}

/** The forecast year by year: the return, the earnings, what is kept and paid out, and the excess over the cost of equity. */
export function buildUpTable(results: InsurerResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const er = results.excessReturn;
  if (!er.ok) return { columns: [], rows: [] };
  const f = results.figures;
  const words = BASIS_WORDS[results.settings.equityBasis];
  const target = CAPITAL_WORDS[results.settings.capitalBasis].label.toLowerCase();
  const startsAt = f?.latest.isLtm ? f.latest.date : null;
  const lastFy = f?.periods.at(-1)?.fiscalYear ?? 0;
  const columns: SheetColumn[] = [...er.years.map((y, i) => ({ key: `y${y.year}`, label: projectionYearLabel(i, lastFy, startsAt), projected: true })), { key: "terminal", label: "Terminal", projected: true }];
  const mm = (value: number) => value / 1e6;
  const yearRow = (key: string, label: string, pick: (y: ExcessReturnYear) => number, kind: FigureKind, formula: string, style?: SheetRow["style"], decimals?: number): SheetRow => ({
    key,
    label,
    style,
    cells: [...er.years.map((y) => modelCell(kind === "millions" ? mm(pick(y)) : pick(y), kind, formula, decimals ?? (kind === "millions" ? 0 : undefined))), null],
  });
  const t = er.terminal;
  const last = er.years.at(-1)!;
  return {
    columns,
    rows: [
      yearRow("openingBook", `Opening ${words.short}`, (y) => y.openingBook, "millions", `Last year's closing ${words.short}; year 1 opens on ${words.book} held at the target.`),
      yearRow("return", words.roe, (y) => y.returnOnBook, "percent", `The starting ${words.roe} through the hold, then a straight fade to the terminal ${words.roe}.`, "ratio", 1),
      yearRow("earnings", "Earnings to common", (y) => y.earnings, "millions", `${words.roe} × opening ${words.short}.`),
      yearRow("retained", "Kept to grow the book", (y) => y.retained, "millions", `Growth × opening ${words.short}: what a constant ${target} ratio needs.`, "indent"),
      yearRow("distributions", "Paid out: dividends and buybacks", (y) => y.distributions, "millions", "Earnings − what is kept.", "indent"),
      {
        key: "closingBook",
        label: `Closing ${words.short}`,
        cells: [...er.years.map((y) => modelCell(mm(y.closingBook), "millions", `Opening ${words.short} + what is kept.`, 0)), modelCell(mm(t.book), "millions", `${capitalize(words.short)} at the end of year ${er.inputs.fadeEndYear}.`, 0)],
      },
      yearRow("charge", "Cost of equity on the book", (y) => er.inputs.costOfEquity * y.openingBook, "millions", `Cost of equity × opening ${words.short}: what owners require.`),
      {
        key: "excessReturn",
        label: "Excess return",
        style: "total",
        cells: [
          ...er.years.map((y) => modelCell(mm(y.excessReturn), "millions", `(${words.roe} − cost of equity) × opening ${words.short}.`, 0)),
          modelCell(mm(t.excessValue), "millions", `(Justified multiple ${multiple(t.multipleOfBook, 2)} − 1) × closing ${words.short}: the terminal excess, at year ${er.inputs.fadeEndYear}.`, 0),
        ],
      },
      {
        key: "discount",
        label: "Discount factor",
        style: "ratio",
        cells: [...er.years.map((y) => modelCell(y.discountFactor, "number", "1 ÷ (1 + cost of equity) ^ year.", 3)), modelCell(last.discountFactor, "number", `The last year's factor: the terminal value is at the end of year ${er.inputs.fadeEndYear}.`, 3)],
      },
      {
        key: "pvExcess",
        label: "Present value of the excess",
        style: "total",
        cells: [...er.years.map((y) => modelCell(mm(y.presentValueOfExcessReturn), "millions", "Excess return × discount factor.", 0)), modelCell(mm(t.presentValueOfExcess), "millions", "Terminal excess × the last year's discount factor.", 0)],
      },
      {
        key: "pvDistributions",
        label: "Present value of the payout (cross-check)",
        cells: [
          ...er.years.map((y) => modelCell(mm(y.presentValueOfDistributions), "millions", "Distributions × discount factor: the dividend discount's terms.", 0)),
          modelCell(mm(t.presentValueOfEquity), "millions", "Terminal equity (justified multiple × closing book) × the last year's discount factor.", 0),
        ],
      },
    ],
  };
}

/**
 * The build-up's columns a phone shows: the first year, the last year at the starting return, the year the fade ends and
 * the terminal value, so the table is no wider than an operating company's five-year DCF table at 390 wide.
 */
export function phoneBuildUpKeys(results: InsurerResults): string[] {
  const er = results.excessReturn;
  if (!er.ok) return [];
  const years = [...new Set([1, Math.min(er.inputs.holdYears, er.years.length), er.years.length])].filter((year) => year >= 1);
  return [...years.map((year) => `y${er.years[year - 1]!.year}`), "terminal"];
}

/** A table cut to some of its columns, in their order, the rows' cells with them. */
export function withColumns(table: { columns: SheetColumn[]; rows: SheetRow[] }, keys: string[]): { columns: SheetColumn[]; rows: SheetRow[] } {
  const keep = table.columns.map((column, i) => (keys.includes(column.key) ? i : -1)).filter((i) => i >= 0);
  return { columns: keep.map((i) => table.columns[i]!), rows: table.rows.map((row) => (row.cells ? { ...row, cells: keep.map((i) => row.cells![i] ?? null) } : row)) };
}

/**
 * Value per share by cost of equity (rows) and terminal return (columns); the centre is the value in use. On a phone
 * the columns are headed by the return alone ("7.5%"), as the caption names it, so the grid is no wider than KO's.
 */
export function gridTable(results: InsurerResults, phone = false): { columns: SheetColumn[]; rows: SheetRow[] } {
  const grid = results.grid;
  if (!grid) return { columns: [], rows: [] };
  const roe = BASIS_WORDS[results.settings.equityBasis].roe;
  const midRow = Math.floor(grid.costsOfEquity.length / 2);
  const midColumn = Math.floor(grid.terminalReturns.length / 2);
  return {
    columns: grid.terminalReturns.map((value, i) => ({ key: `c${i}`, label: phone ? percent(value, 1) : `${roe} ${percent(value, 1)}`, base: i === midColumn })),
    rows: grid.costsOfEquity.map((coe, r) => ({
      key: `r${r}`,
      label: `Cost of equity ${percent(coe, 2)}`,
      style: r === midRow ? "total" : undefined,
      cells: grid.perShare[r]!.map((value, c) => ({
        ...modelCell(value, "perShare", `Value per share at ${withArticle(percent(coe, 2))} cost of equity and ${withArticle(percent(grid.terminalReturns[c], 1))} terminal ${roe}, the other settings unchanged.`, undefined, undefined, "These settings cannot be valued: the cost of equity must stay above growth."),
        base: r === midRow && c === midColumn,
      })),
    })),
  };
}

export const IMPLIED_PRICE_COLUMNS: SheetColumn[] = [
  { key: "value", label: "Figure" },
  { key: "gap", label: "Against implied" },
];

/** What the price implies: the flat return at which the excess return equals the market value, against the settings. */
/** On book as filed (P&C, reinsurers, multi-line): P/B and ROE excluding AOCI beside the book figures, as P&C bankers quote them. */
function exAociRows(results: InsurerResults): SheetRow[] {
  if (results.settings.equityBasis !== "book") return [];
  const b = bookBeside(results.figures, results.price);
  return [
    { key: "priceToBook", label: "Price to book", cells: [modelCell(b.priceToBook, "multiple", "Share price ÷ book value per share.", 2), null] },
    { key: "priceToBookExAoci", label: "Price to book excluding AOCI", cells: [modelCell(b.priceToBookExAoci, "multiple", "Share price ÷ book value per share excluding AOCI: shown beside book, not used.", 2), null] },
    {
      key: "roeExAoci",
      label: `ROE excluding AOCI, ${results.figures?.latest.isLtm ? "last twelve months" : (results.figures?.latest.label ?? "latest")}`,
      cells: [derivedCell(b.roeExAoci, "percent", "Net income to common ÷ average book excluding AOCI: shown beside the ROE on book, not used.", 1), null],
    },
    {
      key: "roeExAociMedian",
      label: `ROE excluding AOCI, ${b.years}-year median`,
      cells: [derivedCell(b.roeExAociMedian, "percent", "The median of the last fiscal years' ROE excluding AOCI: shown beside the ROE on book, not used.", 1, undefined, "No fiscal year's return can be measured."), null],
    },
  ];
}

export function impliedRows(results: InsurerResults, quote: MarketQuote | null): SheetRow[] {
  if (!quote || !results.excessReturn.ok) return [];
  const s = results.settings;
  const roe = BASIS_WORDS[s.equityBasis].roe;
  const implied = results.impliedReturn;
  const f = results.figures;
  const latest = f ? (s.equityBasis === "book" ? f.roe.returnOnBook : f.roeExAoci.returnOnBook) : null;
  return [
    { key: "price", label: "Share price", cells: [marketCell(results.price, quote), null] },
    { key: "marketValue", label: "Equity market value", cells: [modelCell(m(results.marketValue), "millions", "Share price × shares outstanding.", 0), null] },
    {
      key: "impliedReturn",
      label: `${roe} the price implies, held flat`,
      style: "total",
      cells: [
        modelCell(implied, "percent", `The ${roe}, the same in every year and after, at which the excess return on these settings equals the market value, at ${withArticle(percent(s.costOfEquity, 2))} cost of equity.`, 1, undefined, "The return the price implies cannot be solved on these settings."),
        { value: null, kind: "number", display: "Implied", source: { kind: "entry", note: "Solved from the share price: the value is linear in a flat return, so two evaluations give it exactly." } },
      ],
    },
    {
      key: "starting",
      label: `Starting ${roe} in use`,
      cells: [
        inputCell(s.startingReturn, "percent", "A setting above.", undefined, { decimals: 1 }),
        modelCell(finite(implied) ? s.startingReturn - implied : null, "percent", `Starting ${roe} − the ${roe} the price implies: above zero, the settings ask more of the insurer than the price does.`, 1),
      ],
    },
    {
      key: "terminal",
      label: `Terminal ${roe} in use`,
      cells: [inputCell(s.terminalReturn, "percent", "A setting above.", undefined, { decimals: 1 }), modelCell(finite(implied) ? s.terminalReturn - implied : null, "percent", `Terminal ${roe} − the ${roe} the price implies.`, 1)],
    },
    {
      key: "measured",
      label: `${roe} as filed, on average ${BASIS_WORDS[s.equityBasis].book}, ${f?.latest.isLtm ? "last twelve months" : (f?.latest.label ?? "latest")}`,
      cells: [derivedCell(latest, "percent", `Net income to common ÷ average ${BASIS_WORDS[s.equityBasis].book}.`, 1), modelCell(finite(latest) && finite(implied) ? latest - implied : null, "percent", `${roe} as filed − the ${roe} the price implies.`, 1)],
    },
    {
      key: "median",
      label: `${roe}, ${results.starting?.years ?? 0}-year median`,
      cells: [derivedCell(results.starting?.median, "percent", `The median of the last fiscal years' ${roe}.`, 1, undefined, "No fiscal year's return can be measured."), null],
    },
    ...exAociRows(results),
    ...(results.starting?.normalised
      ? [
          {
            key: "normalised",
            label: `${roe} with underwriting at the ${results.starting.normalised.medianYears}-year median whole-company combined ratio${results.underwriting.approximate ? ", approximate" : ""}`,
            cells: [
              derivedCell(
                results.starting.normalised.value,
                "percent",
                `(Net income to common + (latest − median combined ratio) × premiums earned × (1 − ${percent(results.starting.normalised.taxRate, 0)} tax)) ÷ average ${BASIS_WORDS[s.equityBasis].book}: the starting ${roe} the defaults use.` +
                  (results.underwriting.approximate ? ` ${results.underwriting.approximate}` : ""),
                1,
              ),
              null,
            ],
          } satisfies SheetRow,
        ]
      : []),
  ];
}
