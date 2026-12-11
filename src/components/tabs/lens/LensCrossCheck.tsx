"use client";

// =============================================================================
// THE CROSS-CHECK ON A DIFFERENT LENS (operating companies)
// Shown on the overview after the lead, for the two groups the DCF does not
// fit: a sum of the parts for the captive finance industrials (DE, GM, CAT)
// and a dividend discount for the regulated utilities. Each is offered, not
// leading: its settings are kept with the page (not the model's inputs), so it
// moves no headline and no saved value. Every figure opens its filing or its
// formula (src/workspace/kinds/operating.ts).
// =============================================================================

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetCell, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { useKept, useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import type { MarketQuote } from "@/data/providers/types";
import {
  ARM_BOOK_BASIS,
  captiveFiguresFor,
  captiveParts,
  DIVIDEND_YEARS,
  DIVIDEND_YEARS_BASIS,
  filedSource,
  utilityDividendDiscount,
  utilityFiguresFor,
  type CaptiveParts,
  type CaptiveSettings,
  type DividendSettings,
  type UtilityDividendDiscount,
} from "@/workspace/kinds/operating";
import type { ExhibitNote } from "@/workspace/caveats";
import { money, moneyUnit, multiple as times, percent, perShare, priceAttribution, type FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { tape, term } from "@/workspace/terms";

const MILLION = 1_000_000;
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const m = (value: number | null | undefined): number | null => (finite(value) ? value / MILLION : null);

function cell(value: number | null | undefined, kind: FigureKind, source: FigureSource, decimals?: number): SheetCell {
  return finite(value) ? { value, kind, decimals, source } : { value: null, kind, decimals, source: source.kind === "missing" ? source : { kind: "missing", reason: "Not available." } };
}
const modelCell = (value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: ReturnType<typeof tape>): SheetCell =>
  cell(value, kind, { kind: "model", formula, ...(terms ? { terms } : {}) }, decimals);
const priceSource = (quote: MarketQuote): FigureSource => (quote.manual ? { kind: "input", basis: "The share price you entered in the bar at the top." } : { kind: "market", source: quote.source, asOf: quote.asOf });

/** "33% below the price", "12% above the price", "at the price". */
function againstPrice(toPrice: number | null): string {
  if (!finite(toPrice)) return "";
  if (Math.abs(toPrice) < 0.005) return ", at the price";
  return `, ${percent(Math.abs(toPrice), 0)} ${toPrice < 0 ? "below" : "above"} the price`;
}

export function LensCrossCheck() {
  const { company } = useWorkspace();
  const ticker = company.identity.ticker;
  if (captiveFiguresFor(ticker)) return <CaptiveCrossCheck />;
  if (utilityFiguresFor(ticker)) return <DividendCrossCheck />;
  return null;
}

// ── The captives ─────────────────────────────────────────────────────────────

function CaptiveCrossCheck() {
  const { company, financials, quote } = useWorkspace();
  const dcf = useWorkspaceState((state) => state.inputs.dcf);
  const [kept, setKept] = useKept<CaptiveSettings | null>("lens/captiveParts", null);
  const figures = captiveFiguresFor(company.identity.ticker)!;
  const price = quote?.price ?? null;
  const view = useMemo(() => captiveParts({ company, financials, price, dcf }, figures, kept ?? undefined), [company, financials, price, dcf, figures, kept]);
  if (!view) return null;
  const edit = (change: Partial<CaptiveSettings>) => setKept({ ...view.settings, ...change });
  const value = view.result.bridge.perShare;
  const arm = figures.arm.short;
  const changed = kept !== null && (kept.industrialMultiple !== view.defaults.industrialMultiple || kept.armBookMultiple !== view.defaults.armBookMultiple);
  const grid = gridRows(view);
  const notes: ExhibitNote[] = [
    { mark: "1", text: `Industrial multiple: ${view.multipleBasis}` },
    { mark: "2", text: `Finance arm: ${ARM_BOOK_BASIS}` },
    {
      mark: "3",
      text: `${arm} files its own 10-Q and 10-K with the SEC; its equity, cash, pre-tax income, interest and depreciation are taken from them at ${figures.date}, ${company.identity.name}'s latest balance sheet date. Its debt is left with it: a lender's debt is its raw material, not a claim on the industrial business.`,
    },
  ];
  return (
    <Exhibit
      id="lens-cross-check"
      title={`Sum of the parts: ${finite(value) ? perShare(value) : "no value"} a share${againstPrice(view.toPrice)}`}
      description={`A cross-check beside the lead, not a replacement for it: the industrial business on EV / EBITDA, ${arm} at a multiple of its book equity, and a bridge over the industrial business's own debt and cash. Its settings stay on this page and change no headline.`}
      actions={changed ? <TextButton onClick={() => setKept(null)}>Back to the starting settings</TextButton> : undefined}
      notes={notes}
      source={`Source: ${company.identity.name}'s and ${arm}'s filings on SEC EDGAR, saved; ${figures.multiple.industry ? `${figures.multiple.industry.source}'s industry multiples (${figures.multiple.industry.asOf})` : "peers' multiples at the saved prices"}; model output.${quote ? ` ${priceAttribution(quote)}` : ""} Select a figure to see its filing or formula.`}
    >
      <div className="space-y-5">
        <Sheet id="lens-parts" caption="The parts" unit={moneyUnit()} columns={PARTS_COLUMNS} rows={partsRows(view, edit)} />
        <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[110rem]:grid-cols-1">
          <div className="max-w-[40rem]">
            <Sheet id="lens-bridge" caption="From the parts to value per share" unit={moneyUnit()} columns={[{ key: "value", label: "Value" }]} rows={captiveBridgeRows(view, quote)} />
          </div>
          <div className="max-w-[40rem]">
            <Sheet id="lens-ebitda" caption="The industrial business's EBITDA" unit={moneyUnit()} columns={[{ key: "value", label: "Twelve months" }]} rows={ebitdaRows(view)} />
          </div>
        </div>
        <Sheet id="lens-grid" caption={`Value per share by industrial EV / EBITDA and ${arm}'s price to book`} columns={grid.columns} rows={grid.rows} />
      </div>
    </Exhibit>
  );
}

const PARTS_COLUMNS: SheetColumn[] = [
  { key: "metric", label: "Metric" },
  { key: "multiple", label: "Multiple" },
  { key: "value", label: "Value" },
  { key: "perShare", label: "Per share" },
];

function partsRows(view: CaptiveParts, edit: (change: Partial<CaptiveSettings>) => void): SheetRow[] {
  return view.result.parts.map((part) => {
    const input = view.input.parts.find((p) => p.id === part.id)!;
    const metric = input.metric.figure;
    const multipleCell: SheetCell | null =
      part.id === "industrial"
        ? { value: view.settings.industrialMultiple, kind: "multiple", decimals: 2, source: { kind: "input", basis: part.multiple?.basis ?? "" }, onEdit: (value) => edit({ industrialMultiple: value }), min: 0.5, max: 40 }
        : part.id === "arm"
          ? { value: view.settings.armBookMultiple, kind: "multiple", decimals: 2, source: { kind: "input", basis: part.multiple?.basis ?? "" }, onEdit: (value) => edit({ armBookMultiple: value }), min: 0, max: 3 }
          : null;
    const step = part.steps.at(-1);
    return {
      key: part.id,
      label: part.label,
      marks: part.id === "industrial" ? ["1"] : part.id === "arm" ? ["2", "3"] : undefined,
      cells: [
        metric ? cell(m(metric.value), "millions", metric.source, 0) : null,
        multipleCell,
        modelCell(m(part.value), "millions", step ? `${step.formula}.` : "Metric × multiple.", 0),
        modelCell(part.perShare, "perShare", `${part.label}'s value ÷ ${((view.result.bridge.shares ?? 0) / MILLION).toFixed(1)} million diluted shares.`),
      ],
    };
  });
}

function captiveBridgeRows(view: CaptiveParts, quote: MarketQuote | null): SheetRow[] {
  const b = view.result.bridge;
  const bridge = view.input.bridge;
  const line = (key: string, label: string, figure: { value: number; source: FigureSource } | null, none: string): SheetRow => ({
    key,
    label,
    style: "indent",
    cells: [figure ? cell(m(figure.value), "millions", figure.source, 0) : { value: null, kind: "number", display: "None", source: { kind: "entry", note: none } }],
  });
  const rows: SheetRow[] = [
    { key: "sum", label: "Sum of the parts", cells: [modelCell(m(b.sumOfParts), "millions", `${view.result.parts.filter((p) => p.value !== null).map((p) => p.label).join(" + ")}.`, 0)] },
    line("debt", "Less the industrial business's debt", bridge.corporateDebt, "No industrial debt."),
    line("preferred", "Less preferred stock", bridge.preferred, "No preferred stock in the DCF's bridge."),
    line("nci", "Less noncontrolling interests", bridge.noncontrollingInterests, "No noncontrolling interests in the DCF's bridge."),
    line("cash", "Plus the industrial business's cash", bridge.corporateCash, "No industrial cash."),
    {
      key: "equity",
      label: "Equity value",
      style: "total",
      cells: [
        modelCell(
          m(b.equityValue),
          "millions",
          "Sum of the parts − industrial debt − preferred − noncontrolling interests + industrial cash.",
          0,
          tape(
            term("Sum of the parts", m(b.sumOfParts), "millions", "model"),
            term("Industrial debt", m(b.corporateDebt), "millions", "derived", "−"),
            term("Preferred", m(b.preferred), "millions", "model", "−"),
            term("Noncontrolling interests", m(b.noncontrollingInterests), "millions", "model", "−"),
            term("Industrial cash", m(b.corporateCash), "millions", "derived", "+"),
          ),
        ),
      ],
    },
    { key: "shares", label: "Diluted shares (millions)", cells: [cell(m(b.shares), "shares", bridge.shares[0]!.figure.source)] },
    {
      key: "perShare",
      label: "Value per share",
      style: "total",
      cells: [modelCell(b.perShare, "perShare", "Equity value ÷ diluted shares.", undefined, tape(term("Equity value, millions", m(b.equityValue), "millions", "model"), term("Shares, millions", m(b.shares), "shares", "derived", "÷")))],
    },
  ];
  if (quote && finite(b.perShare)) {
    rows.push(
      { key: "price", label: "Share price", cells: [cell(quote.price, "perShare", priceSource(quote))] },
      { key: "againstPrice", label: "Value against the price", style: "ratio", cells: [modelCell(b.perShare / quote.price - 1, "percent", "Value per share ÷ share price − 1.", 1)] },
    );
  }
  return rows;
}

function ebitdaRows(view: CaptiveParts): SheetRow[] {
  const e = view.ebitda;
  return [
    { key: "consolidated", label: "Consolidated EBITDA, as the models use it", cells: [cell(m(e.consolidated.value), "millions", e.consolidated.source, 0)] },
    ...e.arm.map((t, i) => ({ key: `arm-${i}`, label: `Less ${t.label}`, style: "indent" as const, cells: [cell(m(t.figure.value), "millions", t.figure.source, 0)] })),
    { key: "industrial", label: "Industrial EBITDA", style: "total" as const, cells: [cell(m(e.industrial.value), "millions", e.industrial.source, 0)] },
    { key: "equity", label: `${view.figures.arm.short}'s equity, ${view.figures.date}`, cells: [cell(m(view.figures.equity.value), "millions", filedSource(view.figures.equity), 0)] },
  ];
}

function gridRows(view: CaptiveParts): { columns: SheetColumn[]; rows: SheetRow[] } {
  const g = view.grid;
  const midRow = Math.floor(g.rows.values.length / 2);
  const midColumn = Math.floor(g.columns.values.length / 2);
  return {
    columns: g.columns.values.map((value, i) => ({ key: `c${i}`, label: `${times(value, 1)} book`, base: i === midColumn })),
    rows: g.rows.values.map((value, r) => ({
      key: `r${r}`,
      label: `${times(value, 2)} EBITDA`,
      style: r === midRow ? ("total" as const) : undefined,
      cells: g.perShare[r]!.map((v, c) => ({
        ...modelCell(v, "perShare", `Value per share with the industrial business at ${times(value, 2)} EBITDA and ${view.figures.arm.short} at ${times(g.columns.values[c]!, 1)} book, the rest unchanged; each cell re-values the parts.`),
        base: r === midRow && c === midColumn,
      })),
    })),
  };
}

// ── The utilities ────────────────────────────────────────────────────────────

function DividendCrossCheck() {
  const { company, quote, results } = useWorkspace();
  const terminalGrowth = useWorkspaceState((state) => state.inputs.dcf.terminalGrowthRate);
  const costOfEquity = results.dcf.base.wacc.costOfEquity;
  const [kept, setKept] = useKept<DividendSettings | null>("lens/dividendDiscount", null);
  const figures = utilityFiguresFor(company.identity.ticker)!;
  const price = quote?.price ?? null;
  const view = useMemo(() => utilityDividendDiscount({ company, price, costOfEquity, terminalGrowth }, figures, kept ?? undefined), [company, price, costOfEquity, terminalGrowth, figures, kept]);
  if (!view) return null;
  const edit = (change: Partial<DividendSettings>) => setKept({ ...view.settings, ...change });
  const value = view.result.perShare;
  const d = view.defaults;
  const changed = kept !== null && (["dividend", "growth", "terminalGrowth", "costOfEquity"] as const).some((key) => kept[key] !== d[key]);
  const notes: ExhibitNote[] = [
    { mark: "1", text: d.dividendBasis },
    { mark: "2", text: d.growthBasis },
    { mark: "3", text: d.terminalGrowthBasis },
    { mark: "4", text: d.costOfEquityBasis },
    { mark: "5", text: DIVIDEND_YEARS_BASIS },
  ];
  const grid = dividendGridRows(view);
  return (
    <Exhibit
      id="lens-cross-check"
      title={`Dividend discount: ${finite(value) ? perShare(value) : "no value"} a share${againstPrice(view.toPrice)}`}
      description={`A cross-check beside the lead, not a replacement for it: the dividend per share as filed, grown at its own recent rate for ${DIVIDEND_YEARS} years and then at the DCF's terminal growth, discounted at the DCF's cost of equity. Its settings stay on this page and change no headline.`}
      actions={changed ? <TextButton onClick={() => setKept(null)}>Back to the starting settings</TextButton> : undefined}
      notes={notes}
      source={`Source: ${company.identity.name}'s 10-K and 10-Q filings on SEC EDGAR, saved; the DCF's cost of equity and terminal growth; model output.${quote ? ` ${priceAttribution(quote)}` : ""} Select a figure to see its filing or formula.`}
    >
      {view.reason && <p className="mb-3 max-w-[78ch] text-ink-2">No value: {view.reason}</p>}
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[110rem]:grid-cols-1">
          <div className="max-w-[40rem]">
            <Sheet id="lens-dividend-settings" caption="The dividend discount's settings" unit={`${money()} a share`} columns={[{ key: "value", label: "Setting" }]} rows={settingsRows(view, edit)} />
          </div>
          <div className="max-w-[40rem]">
            <Sheet id="lens-dividend-history" caption="Dividends per share as filed" unit={`${money()} a share`} columns={[{ key: "value", label: "Per share" }]} rows={historyRows(view)} />
          </div>
        </div>
        <div className="max-w-[40rem]">
          <Sheet id="lens-dividend-value" caption="From the dividends to value per share" unit={`${money()} a share`} columns={[{ key: "value", label: "Per share" }]} rows={dividendValueRows(view, quote)} />
        </div>
        <Sheet id="lens-dividend-grid" caption="Value per share by cost of equity and dividend growth" columns={grid.columns} rows={grid.rows} />
      </div>
    </Exhibit>
  );
}

function settingsRows(view: UtilityDividendDiscount, edit: (change: Partial<DividendSettings>) => void): SheetRow[] {
  const s = view.settings;
  const d = view.defaults;
  const input = (value: number, kind: FigureKind, basis: string, onEdit: (value: number) => void, min: number, max: number, decimals?: number): SheetCell => ({
    value,
    kind,
    decimals,
    source: { kind: "input", basis },
    onEdit,
    min,
    max,
  });
  return [
    {
      key: "dividend",
      label: "Dividend per share, latest",
      marks: ["1"],
      cells: [s.dividend === d.dividend ? { value: s.dividend, kind: "perShare", source: d.dividendSource, onEdit: (value) => edit({ dividend: value }), min: 0, max: 100 } : input(s.dividend, "perShare", "The dividend you set.", (value) => edit({ dividend: value }), 0, 100)],
    },
    { key: "years", label: "Years at the dividend's own growth", marks: ["5"], cells: [{ value: null, kind: "number", display: String(DIVIDEND_YEARS), source: { kind: "entry", note: DIVIDEND_YEARS_BASIS } }] },
    { key: "growth", label: `Growth, years 1 to ${DIVIDEND_YEARS}`, marks: ["2"], cells: [input(s.growth, "percent", s.growth === d.growth ? `${d.growthBasis} ${formulaOf(d.growthSource)}` : "The growth you set.", (value) => edit({ growth: value }), -0.1, 0.2, 2)] },
    {
      key: "terminalGrowth",
      label: "Growth after, for ever",
      marks: ["3"],
      cells: [input(s.terminalGrowth, "percent", s.terminalGrowth === d.terminalGrowth ? d.terminalGrowthBasis : "The terminal growth you set.", (value) => edit({ terminalGrowth: value }), -0.02, 0.06, 2)],
    },
    {
      key: "costOfEquity",
      label: "Cost of equity",
      marks: ["4"],
      cells: [input(s.costOfEquity, "percent", s.costOfEquity === d.costOfEquity ? d.costOfEquityBasis : "The cost of equity you set.", (value) => edit({ costOfEquity: value }), 0.01, 0.25, 2)],
    },
  ];
}

const formulaOf = (source: FigureSource): string => (source.kind === "derived" || source.kind === "model" ? source.formula : "");

function dividendValueRows(view: UtilityDividendDiscount, quote: MarketQuote | null): SheetRow[] {
  const r = view.result;
  const ke = view.settings.costOfEquity;
  const rows: SheetRow[] = r.years.map((year) => ({
    key: `y${year.year}`,
    label: `Year ${year.year} dividend, discounted`,
    style: "indent",
    cells: [
      modelCell(
        year.presentValue,
        "perShare",
        `Year ${year.year}'s dividend ÷ (1 + cost of equity) ^ ${year.year}.`,
        undefined,
        tape(term(`Dividend, year ${year.year}`, year.dividend, "perShare", "model"), term(`Discount factor at ${percent(ke, 2)}`, year.discountFactor, "number", "model", "×")),
      ),
    ],
  }));
  const pvYears = r.years.reduce((sum, y) => sum + y.presentValue, 0);
  rows.push(
    {
      key: "terminal",
      label: "Dividends after, discounted",
      style: "indent",
      cells: [
        modelCell(
          r.presentValueOfTerminal,
          "perShare",
          `Year ${DIVIDEND_YEARS + 1}'s dividend ÷ (cost of equity − growth after), discounted ${DIVIDEND_YEARS} years.`,
          undefined,
          tape(
            term(`Dividend, year ${DIVIDEND_YEARS + 1}`, r.terminalDividend, "perShare", "model"),
            term("Cost of equity − growth after", ke - view.settings.terminalGrowth, "percent", "model", "÷"),
            term(`Discount factor, year ${DIVIDEND_YEARS}`, r.years.at(-1)?.discountFactor, "number", "model", "×"),
          ),
        ),
      ],
    },
    { key: "value", label: "Value per share", style: "total", cells: [modelCell(r.perShare, "perShare", `The ${DIVIDEND_YEARS} years' dividends discounted (${perShare(pvYears)}) + the dividends after, discounted.`)] },
  );
  if (quote && finite(r.perShare)) {
    rows.push(
      { key: "price", label: "Share price", cells: [cell(quote.price, "perShare", priceSource(quote))] },
      { key: "againstPrice", label: "Value against the price", style: "ratio", cells: [modelCell(r.perShare / quote.price - 1, "percent", "Value per share ÷ share price − 1.", 1)] },
    );
  }
  if (quote && finite(view.impliedReturn)) {
    rows.push({
      key: "impliedReturn",
      label: "Return the price implies",
      style: "ratio",
      cells: [
        modelCell(
          view.impliedReturn,
          "percent",
          "Next year's dividend ÷ share price + the growth in years 1 to 5 (the Gordon formula at that growth): what a buyer at the price earns if the dividend grows at that rate for ever.",
          2,
        ),
      ],
    });
  }
  return rows;
}

function historyRows(view: UtilityDividendDiscount): SheetRow[] {
  const figures = utilityFiguresFor(view.ticker)!;
  const rows: SheetRow[] = figures.years.map((year) => ({ key: year.end, label: `Fiscal year to ${year.end}`, cells: [{ value: year.value, kind: "perShare", decimals: decimalsFor(year.value), source: filedSource(year) }] }));
  if (figures.ltm) rows.push({ key: "ltm", label: `Twelve months to ${figures.ltm.terms[1]!.figure.end}`, style: "total", cells: [{ value: figures.ltm.value, kind: "perShare", decimals: decimalsFor(figures.ltm.value), source: view.defaults.dividendSource }] });
  else if (!figures.years.length || view.defaults.dividend !== figures.years.at(-1)!.value)
    rows.push({ key: "inForce", label: "Dividend in force, a year", style: "total", cells: [{ value: view.defaults.dividend, kind: "perShare", source: view.defaults.dividendSource }] });
  return rows;
}

const decimalsFor = (value: number): number => (Math.abs(Math.round(value * 100) - value * 100) < 1e-6 ? 2 : 4);

function dividendGridRows(view: UtilityDividendDiscount): { columns: SheetColumn[]; rows: SheetRow[] } {
  const g = view.grid;
  const midRow = Math.floor(g.rows.values.length / 2);
  const midColumn = Math.floor(g.columns.values.length / 2);
  return {
    columns: g.columns.values.map((value, i) => ({ key: `c${i}`, label: `${percent(value, 2)} growth`, base: i === midColumn })),
    rows: g.rows.values.map((value, r) => ({
      key: `r${r}`,
      label: `${percent(value, 2)} cost of equity`,
      style: r === midRow ? ("total" as const) : undefined,
      cells: g.perShare[r]!.map((v, c) => ({
        ...modelCell(v, "perShare", `Value per share at a ${percent(value, 2)} cost of equity and ${percent(g.columns.values[c]!, 2)} growth in years 1 to ${DIVIDEND_YEARS}, the rest unchanged.`),
        base: r === midRow && c === midColumn,
      })),
    })),
  };
}
