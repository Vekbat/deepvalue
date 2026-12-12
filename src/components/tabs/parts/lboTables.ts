// =============================================================================
// THE PARTS VIEWS' TABLES: THE FOURTH TAB
// For an alternative manager, an LBO of the fee business alone (the spec's
// feeLbo: its terms, each editable; entry and exit; the return; the multiple
// a target return allows; year by year). For Berkshire, which has no fee
// business to buy, the holdings the value rests on: the listed equities at
// market and the tax on their gain, the cash and Treasuries at face, and the
// insurance float that funds them, by year. Pure.
// =============================================================================

import type { SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { FeeLboYear } from "@/engines/parts";
import type { FeeLboSettings, PartsResults } from "@/workspace/kinds/parts";
import { percent, type FigureKind } from "@/workspace/format";
import { tape, term } from "@/workspace/terms";
import { derivedCell, finite, inputCell, lineCell, lineOf, m, marketCell, MILLION, modelCell, type PartsEdit } from "./cells";
import { partsPeriods } from "./tables";
import { periodLabel } from "@/workspace/tables/statements";

type Note = { mark: string; text: string };
type LboKey = "growth" | "leverage" | "interestRate" | "taxRate" | "years" | "targetIrr" | "exitMultiple";

export const LBO_ASSUMPTION_COLUMNS: SheetColumn[] = [
  { key: "value", label: "In use" },
  { key: "start", label: "Starting" },
];

const LBO_SPEC: Record<LboKey, { label: string; kind: FigureKind; decimals?: number; min: number; max: number; rangeNote?: string; fallback: string }> = {
  growth: { label: "Fee-related earnings growth, a year", kind: "percent", decimals: 1, min: -0.5, max: 0.5, fallback: "The compound growth of fee-related earnings over the years filed." },
  leverage: { label: "Debt at entry, times fee-related earnings", kind: "multiple", decimals: 1, min: 0, max: 15, rangeNote: "it must stay below the entry multiple", fallback: "A conventional sponsor's leverage on a recurring fee stream." },
  interestRate: { label: "Interest rate on the debt", kind: "percent", decimals: 2, min: 0, max: 0.3, fallback: "The risk-free rate plus a spread." },
  taxRate: { label: "Tax rate", kind: "percent", decimals: 0, min: 0, max: 0.6, fallback: "The 21% federal rate." },
  years: { label: "Years held", kind: "number", min: 1, max: 15, rangeNote: "a hold is 1 to 15 whole years", fallback: "A five-year hold." },
  targetIrr: { label: "Target return, a year", kind: "percent", decimals: 0, min: 0, max: 1, fallback: "A sponsor's 20% target return." },
  exitMultiple: { label: "Exit multiple of fee-related earnings", kind: "multiple", decimals: 2, min: 0, max: 100, fallback: "Exit at the entry multiple." },
};

const ORDER: LboKey[] = ["growth", "leverage", "interestRate", "taxRate", "years", "targetIrr", "exitMultiple"];

/** The fee business LBO's terms, each editable, each with a numbered note on its starting value. */
export function lboAssumptionRows(results: PartsResults, defaults: FeeLboSettings | null, fieldNotes: Record<string, string>, edit: PartsEdit | undefined): { rows: SheetRow[]; notes: Note[] } {
  const lbo = results.feeLbo;
  if (!lbo) return { rows: [], notes: [] };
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
  const entry = lbo.input?.entryMultiple ?? null;
  const set = (key: LboKey) => (value: number) =>
    edit?.((current) => (current.feeLbo ? { ...current, feeLbo: { ...current.feeLbo, [key]: key === "years" ? Math.min(Math.max(1, Math.round(value)), 15) : value } } : current));
  const rows: SheetRow[] = [];
  for (const key of ORDER) {
    const spec = LBO_SPEC[key];
    const raw = lbo.settings[key];
    const value = key === "exitMultiple" ? (raw ?? entry) : raw;
    const start = defaults ? (key === "exitMultiple" ? (defaults.exitMultiple ?? entry) : defaults[key]) : null;
    const note = fieldNotes[`feeLbo.${key}`];
    const changed = defaults && raw !== defaults[key] ? ` You have changed it from the starting ${start !== null && finite(start) ? (spec.kind === "percent" ? percent(start, spec.decimals) : spec.kind === "multiple" ? `${start.toFixed(spec.decimals ?? 1)}x` : String(start)) : "value"}.` : "";
    const basis = `${note ?? spec.fallback}${key === "exitMultiple" && raw === null ? " The entry multiple is the parts' own: the fee parts' value ÷ their fee-related earnings." : ""}${changed}`;
    rows.push({
      key,
      label: spec.label,
      marks: markFor(`feeLbo.${key}`),
      cells: [
        inputCell(finite(value) ? value : null, spec.kind, basis, edit ? set(key) : undefined, { min: spec.min, max: key === "leverage" && finite(entry) ? Math.min(spec.max, entry - 0.01) : spec.max, decimals: spec.decimals, rangeNote: spec.rangeNote }),
        finite(start) ? { value: start, kind: spec.kind, decimals: spec.decimals, source: { kind: "model", formula: `The starting value. ${note ?? spec.fallback}` } } : { value: null, kind: spec.kind, source: { kind: "missing", reason: "No starting value." } },
      ],
    });
  }
  return { rows, notes };
}

export const LBO_SUMMARY_COLUMN: SheetColumn[] = [{ key: "value", label: "Value" }];

/** Entry, exit, the return at the parts' multiple, and the multiple and value per share a target return allows. */
export function lboSummaryRows(results: PartsResults, quote: MarketQuote | null): SheetRow[] {
  const lbo = results.feeLbo;
  const r = lbo?.result;
  const input = lbo?.input;
  if (!lbo || !input || !r || !r.ok) return [];
  const years = lbo.settings.years;
  const b = results.valuation.bridge;
  const rows: SheetRow[] = [
    { key: "section-entry", label: "Entry" },
    { key: "feeEarnings", label: "Fee-related earnings, latest twelve months", cells: [modelCell(m(input.feeEarnings), "millions", "The fee parts' fee-related earnings, added: the metric of every fee part counted in the sum.", 0)] },
    { key: "entryMultiple", label: "Entry multiple: the parts' own", cells: [modelCell(input.entryMultiple, "multiple", "The fee parts' value ÷ their fee-related earnings: the buyer pays what the sum of the parts says the fee business is worth.", 2)] },
    { key: "entryEv", label: "Price paid for the fee business", style: "total", cells: [modelCell(m(r.entry.enterpriseValue), "millions", "Fee-related earnings × the entry multiple.", 0)] },
    { key: "entryDebt", label: "Debt", style: "indent", cells: [modelCell(m(r.entry.debt), "millions", "Fee-related earnings × the leverage.", 0)] },
    { key: "entryEquity", label: "Equity", style: "indent", cells: [modelCell(m(r.entry.equity), "millions", "Price − debt.", 0)] },
    { key: "section-exit", label: `Exit, after ${years} ${years === 1 ? "year" : "years"}` },
    { key: "exitFee", label: "Fee-related earnings", cells: [modelCell(m(r.exit.feeEarnings), "millions", `Fee-related earnings grown ${percent(input.growth)} a year for ${years} years.`, 0)] },
    { key: "exitMultiple", label: "Exit multiple", cells: [modelCell(input.exitMultiple, "multiple", lbo.settings.exitMultiple === null ? "The entry multiple: the return comes from growth and debt paid down, not a change in the multiple." : "As set above.", 2)] },
    { key: "exitEv", label: "Value at exit", cells: [modelCell(m(r.exit.enterpriseValue), "millions", "Exit fee-related earnings × the exit multiple.", 0)] },
    { key: "exitDebt", label: "Less debt left", style: "indent", cells: [modelCell(m(r.exit.debt), "millions", "Entry debt less every year's repayment.", 0)] },
    { key: "exitCash", label: "Plus cash built", style: "indent", cells: [modelCell(m(r.exit.cash), "millions", "Cash left after the debt is repaid, kept to exit.", 0)] },
    { key: "exitEquity", label: "Equity at exit", style: "total", cells: [modelCell(m(r.exit.equity), "millions", "Value at exit − debt + cash.", 0)] },
    { key: "section-return", label: "The return at the parts' multiple" },
    { key: "moic", label: "Multiple of money", cells: [modelCell(r.moic, "multiple", "Equity at exit ÷ equity at entry.", 2)] },
    { key: "irr", label: "Return a year", style: "total", cells: [modelCell(r.irr, "percent", `Multiple of money ^ (1 ÷ ${years}) − 1: no dividends are taken out during the hold.`, 1)] },
    { key: "section-target", label: `What a ${percent(lbo.settings.targetIrr, 0)} return allows` },
    {
      key: "affordableMultiple",
      label: "Entry multiple the target return allows",
      style: "total",
      cells: [
        modelCell(
          r.affordableMultiple,
          "multiple",
          `(Entry debt + equity at exit ÷ (1 + ${percent(lbo.settings.targetIrr, 0)})^${years}) ÷ fee-related earnings: the debt is set on earnings, so the exit equity does not depend on the price paid.`,
          2,
          tape(term("Entry debt, millions", m(r.entry.debt), "millions", "model"), term("Exit equity discounted, millions", m(r.exit.equity / (1 + lbo.settings.targetIrr) ** years), "millions", "model", "+"), term("Fee-related earnings, millions", m(input.feeEarnings), "millions", "model", "÷")),
        ),
      ],
    },
    { key: "affordableEv", label: "Price for the fee business at that multiple", cells: [modelCell(m(r.affordableEnterpriseValue), "millions", "Fee-related earnings × the multiple the target allows.", 0)] },
    {
      key: "perShareAtTarget",
      label: results.headline.perShare === null ? "Subtotal per share at that price" : "Value per share with the fee business at that price",
      style: "total",
      cells: [modelCell(lbo.perShareAtTarget, "perShare", "(Equity value − the fee parts' value + the price the target return allows) ÷ shares: the other parts and the bridge as valued.", undefined, undefined, "No share count is filed.")],
    },
    { key: "sotp", label: results.headline.perShare === null ? "Partial sum per share" : "Sum of the parts, per share", cells: [modelCell(b.perShare, "perShare", "The value per share on the Sum of the parts tab.")] },
  ];
  if (quote && finite(results.price) && results.headline.perShare !== null) rows.push({ key: "price", label: "Share price", cells: [marketCell(results.price, quote)] });
  return rows;
}

/** The fee business year by year: earnings, interest, tax, what is left, the debt repaid and what is left of it. */
/** The years a phone shows of the year-by-year table: the first, the middle and the last of the hold (years 1, 3 and 5). */
export function phoneYearKeys(results: PartsResults): string[] {
  const years = results.feeLbo?.result?.ok ? results.feeLbo.result.years.map((y) => `y${y.year}`) : [];
  return [...new Set([years[0], years[Math.floor((years.length - 1) / 2)], years.at(-1)].filter((key): key is string => !!key))];
}

export function lboYearTable(results: PartsResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const result = results.feeLbo?.result;
  if (!result || !result.ok) return { columns: [], rows: [] };
  const r = result;
  const columns: SheetColumn[] = r.years.map((y) => ({ key: `y${y.year}`, label: `Year ${y.year}`, projected: true }));
  const row = (key: string, label: string, pick: (y: FeeLboYear) => number, formula: string, style?: SheetRow["style"], kind: FigureKind = "millions", decimals = 0): SheetRow => ({
    key,
    label,
    style,
    cells: r.years.map((y) => modelCell(kind === "millions" ? m(pick(y)) : pick(y), kind, formula, decimals)),
  });
  return {
    columns,
    rows: [
      row("feeEarnings", "Fee-related earnings", (y) => y.feeEarnings, "Last year's fee-related earnings × (1 + growth)."),
      row("interest", "Interest", (y) => y.interest, "Debt at the start of the year × the interest rate.", "indent"),
      row("tax", "Tax", (y) => y.tax, "(Fee-related earnings − interest) × the tax rate, where positive.", "indent"),
      row("cash", "Cash after interest and tax", (y) => y.cashAfterDebtService, "Fee-related earnings − interest − tax: fee-related earnings are treated as cash, a manager's capital spending being small.", "total"),
      row("repayment", "Debt repaid", (y) => y.repayment, "Every dollar left repays debt until none is left.", "indent"),
      row("debtEnd", "Debt at the year end", (y) => y.debtEnd, "Debt at the start − repayment."),
      row("cashEnd", "Cash at the year end", (y) => y.cashEnd, "Cash left once the debt is repaid, kept."),
      row("leverage", "Debt to earnings", (y) => y.leverage, "Debt at the year end ÷ the year's fee-related earnings.", "ratio", "multiple", 1),
    ],
  };
}

// ── Berkshire: the holdings, cash and Treasuries, and the float ──────────────

const HOLDING_LINES: { key: string; label: string; style?: SheetRow["style"] }[] = [
  { key: "listedHoldings", label: "Listed equity holdings at market" },
  { key: "listedHoldingsCost", label: "At cost", style: "indent" },
  { key: "cashAndTreasuries", label: "Cash and US Treasury bills" },
  { key: "insuranceOtherInvestments", label: "The insurers' other investments at book" },
  // The float as the MD&A states it, to the nearest billion ("approximately"): read from the filing, not worked.
  { key: "insuranceFloat", label: "Insurance float, as stated (approximately)", style: "total" },
];

/** The holdings and the float by fiscal year (and the last twelve months), each as filed or derived, with the share of the investments the float funds. */
export function holdingsTable(company: CompanyFinancials): { columns: SheetColumn[]; rows: SheetRow[] } {
  const periods = partsPeriods(company, "annual");
  const columns: SheetColumn[] = periods.map((p) => ({ key: `${p.period}-${p.date}`, label: periodLabel(p) }));
  const rows: SheetRow[] = [];
  for (const line of HOLDING_LINES) {
    const values = periods.map((p) => lineOf(p, line.key));
    if (values.every((v) => v === null)) continue;
    rows.push({ key: line.key, label: line.label, style: line.style, cells: values.map((v) => lineCell(company, v, "millions", `${line.label} is not filed for this period.`)) });
  }
  if (!rows.length) return { columns, rows };
  const amount = (v: SourcedValue | null): number | null => v?.value ?? null;
  rows.push(
    { key: "section-ratios", label: "Ratios" },
    {
      key: "gain",
      label: "Unrealized gain on the listed equities",
      cells: periods.map((p) => {
        const market = amount(lineOf(p, "listedHoldings"));
        const cost = amount(lineOf(p, "listedHoldingsCost"));
        return derivedCell(finite(market) && finite(cost) ? (market - cost) / MILLION : null, "millions", "Listed equities at market − at cost.", 0, undefined, "Market value or cost is not filed for this period.");
      }),
    },
    {
      key: "floatShare",
      label: "Float as a share of the investments it funds",
      style: "ratio",
      cells: periods.map((p) => {
        const float = amount(lineOf(p, "insuranceFloat"));
        const parts = ["listedHoldings", "cashAndTreasuries", "insuranceOtherInvestments"].map((k) => amount(lineOf(p, k)));
        const total = parts.every(finite) ? parts.reduce((s, x) => s! + x!, 0)! : null;
        return derivedCell(finite(float) && finite(total) && total > 0 ? float / total : null, "percent", "Insurance float ÷ (listed equities + cash and Treasuries + the insurers' other investments).", 1, undefined, "A figure it needs is not filed for this period.");
      }),
    },
  );
  return { columns, rows };
}

/** The latest holdings as the sum values them: each part's value, and the float that is a claim on them. */
export function holdingsSummaryRows(results: PartsResults): SheetRow[] {
  const parts = results.valuation.parts;
  const listed = parts.find((p) => p.id === "listedEquities");
  const cash = parts.find((p) => p.id === "cashAndTreasuries");
  const insurance = parts.find((p) => p.claims.some((c) => /float/i.test(c.label)));
  const shares = results.valuation.bridge.shares;
  const ps = (v: number | null | undefined): number | null => (finite(v) && shares ? v / shares : null);
  const rows: SheetRow[] = [];
  if (listed) {
    const costStep = listed.steps.find((s) => / tax on /.test(s.label));
    const cost = costStep?.inputs.find((i) => i.label === "Cost") ?? null;
    rows.push(
      { key: "section-listed", label: "Listed equities" },
      { key: "listedMarket", label: "At market", cells: listed.metric ? [{ value: listed.metric.value / MILLION, kind: "millions", decimals: 0, source: listed.metric.source }, null] : [modelCell(null, "millions", "", 0, undefined, listed.missing ?? "Not filed."), null] },
      { key: "listedCost", label: "At cost", style: "indent", cells: [cost ? { value: cost.value / MILLION, kind: "millions", decimals: 0, source: cost.source } : modelCell(null, "millions", "", 0, undefined, "No cost is filed, so no tax on the gain is taken."), null] },
      {
        key: "listedTax",
        label: `Less tax on the gain${listed.taxRate ? ` at ${percent(listed.taxRate.value, 0)}` : ""}`,
        style: "indent",
        cells: [modelCell(m(listed.tax), "millions", costStep?.formula ?? "No tax is taken.", 0, undefined, "No tax is taken: no cost is filed."), null],
      },
      { key: "listedValue", label: "Value in the sum", style: "total", cells: [modelCell(m(listed.value), "millions", "At market − tax on the unrealized gain.", 0, undefined, listed.missing ?? "Not valued."), modelCell(ps(listed.value), "perShare", "Value ÷ shares.")] },
    );
  }
  if (cash) {
    rows.push(
      { key: "section-cash", label: "Cash and Treasuries" },
      { key: "cashValue", label: "At face, in the sum", style: "total", cells: [cash.metric ? { value: cash.metric.value / MILLION, kind: "millions", decimals: 0, source: cash.metric.source } : modelCell(null, "millions", "", 0, undefined, cash.missing ?? "Not filed."), modelCell(ps(cash.value), "perShare", "Value ÷ shares.")] },
    );
  }
  if (insurance) {
    const float = insurance.claims.find((c) => /float/i.test(c.label));
    rows.push(
      { key: "section-insurance", label: "Insurance and its float" },
      { key: "otherInvestments", label: "The insurers' other investments at book", cells: [insurance.metric ? { value: insurance.metric.value / MILLION, kind: "millions", decimals: 0, source: insurance.metric.source } : modelCell(null, "millions", "", 0, undefined, insurance.missing ?? "Not filed."), null] },
      { key: "float", label: "Less the insurance float, at face", style: "indent", cells: [float ? { value: float.value / MILLION, kind: "millions", decimals: 0, source: float.source } : modelCell(null, "millions", "", 0, undefined, "The float is not filed."), null] },
      {
        key: "insuranceValue",
        label: "Insurance in the sum",
        style: "total",
        cells: [modelCell(m(insurance.value), "millions", "The insurers' other investments at book − the float: the float is a claim on every investment it funds, the listed equities and cash included.", 0, undefined, insurance.missing ?? "Not valued."), modelCell(ps(insurance.value), "perShare", "Value ÷ shares.")],
      },
    );
  }
  return rows;
}

export const HOLDINGS_COLUMNS: SheetColumn[] = [
  { key: "value", label: "Value" },
  { key: "perShare", label: "Per share" },
];

