"use client";

// =============================================================================
// THE CROSS-CHECK ON A DIFFERENT LENS (operating companies)
// Shown on the overview after the lead, for the two groups the DCF does not
// fit: a sum of the parts for the captive finance industrials (DE, GM, CAT)
// and a three-stage dividend discount for the regulated utilities. Each is
// offered, not leading: its settings are kept with the page (not the model's
// inputs), so it moves no headline and no saved value. Every figure opens its
// filing or its formula (src/workspace/kinds/operating.ts).
// =============================================================================

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetCell, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { useKept, useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import type { MarketQuote } from "@/data/providers/types";
import {
  ARM_BOOK_MAX,
  ARM_BOOK_MIN,
  captiveContextFrom,
  captiveFiguresFor,
  captiveParts,
  FADE_YEARS,
  filedSource,
  oneOffAfterTax,
  oneOffSource,
  PLANT_TAG_WORDS,
  possessive,
  ROE_BAND,
  ROE_BAND_WORDS,
  ROE_YEARS,
  STAGE_ONE_YEARS,
  STAGES_BASIS,
  STATUTORY_TAX_RATE,
  utilityContextFrom,
  utilityDividendDiscount,
  utilityFiguresFor,
  type CaptiveParts,
  type CaptiveSettings,
  type DividendSettings,
  type OneOffItem,
  type UtilityDividendDiscount,
  type UtilityFigures,
} from "@/workspace/kinds/operating";
import type { ExhibitNote } from "@/workspace/caveats";
import { money, moneyUnit, multiple as times, percent, perShare, priceAttribution, type FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { tape, term } from "@/workspace/terms";

const MILLION = 1_000_000;
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const m = (value: number | null | undefined): number | null => (finite(value) ? value / MILLION : null);
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
const millionsWords = (value: number): string => `${(value / MILLION).toLocaleString("en-US", { maximumFractionDigits: 0 })} million`;

function cell(value: number | null | undefined, kind: FigureKind, source: FigureSource, decimals?: number): SheetCell {
  return finite(value) ? { value, kind, decimals, source } : { value: null, kind, decimals, source: source.kind === "missing" ? source : { kind: "missing", reason: "Not available." } };
}
const modelCell = (value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: ReturnType<typeof tape>): SheetCell =>
  cell(value, kind, { kind: "model", formula, ...(terms ? { terms } : {}) }, decimals);
const textCell = (text: string, note: string): SheetCell => ({ value: null, kind: "number", display: text, source: { kind: "entry", note } });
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
  const { company, financials, quote, results } = useWorkspace();
  const dcf = useWorkspaceState((state) => state.inputs.dcf);
  const addBacks = useWorkspaceState((state) => state.inputs.ebitdaAdjustments);
  const wacc = results.dcf.base.wacc;
  const [kept, setKept] = useKept<CaptiveSettings | null>("lens/captiveParts", null);
  const figures = captiveFiguresFor(company.identity.ticker)!;
  const price = quote?.price ?? null;
  const view = useMemo(
    () => captiveParts(captiveContextFrom(company, financials, price, dcf, wacc, addBacks), figures, kept ?? undefined),
    [company, financials, price, dcf, wacc, addBacks, figures, kept],
  );
  if (!view) return null;
  const edit = (change: Partial<CaptiveSettings>) => setKept({ ...view.settings, ...change });
  const value = view.result.bridge.perShare;
  const arm = figures.arm.short;
  const changed = kept !== null && (kept.industrialMultiple !== view.defaults.industrialMultiple || kept.armBookMultiple !== view.defaults.armBookMultiple);
  const grid = gridRows(view);
  const onFiled = view.onFiledEbitda;
  const addBackTotal = view.ebitda.addBacks.reduce((sum, a) => sum + a.value, 0);
  const notes: ExhibitNote[] = [
    { mark: "1", text: `Industrial multiple: ${view.multiple.basis}` },
    { mark: "2", text: `${arm}: ${view.armBook.basis}` },
    {
      mark: "3",
      text:
        figures.arm.cik === null
          ? `${arm} covers ${figures.arm.scope}. What it puts into EBITDA is tagged by segment in Deere's 10-Q and 10-K; its equity, its net income and equity for each of its last five fiscal years (from its 10-Ks), and the equipment operations' borrowings and cash, are not tagged and are read from the supplemental consolidating data, each figure with the row it is read from. Its own debt is left with it: a lender's debt is its raw material, not a claim on the industrial business.`
          : `${arm} is ${figures.arm.scope}; its equity, pre-tax income, depreciation and cash are taken from them at ${figures.date}, ${company.identity.name}'s latest balance sheet date, and its net income and equity for each of its last five fiscal years from its 10-Ks. Its debt is left with it: a lender's debt is its raw material, not a claim on the industrial business.`,
    },
  ];
  if (onFiled && view.ebitda.addBacks.length) {
    notes.push({
      mark: "4",
      text: `The industrial EBITDA starts from the models' figure, the one the lead DCF uses, which adds back ${view.ebitda.addBacks.map((a) => `${lowerFirst(a.label)} of ${millionsWords(a.value)}`).join(" and ")} (${millionsWords(addBackTotal)} in all) to the EBITDA filed. On filed EBITDA the same settings give ${
        finite(onFiled.perShare) ? `${perShare(onFiled.perShare)} a share${againstPrice(onFiled.toPrice)}` : "no value"
      }: a stated sensitivity, not the view's figure. Whether recurring restructuring should be added back is a question for every company the app values, not settled here.`,
    });
  }
  const indicative = view.multiple.kind === "indicative";
  const [dominant] = view.multiple.dominant;
  const dominantWords = view.multiple.dominant.length === 1 && dominant ? `: ${dominant.ticker}, at ${dominant.evEbitda.toFixed(2)}x, drives the test alone` : "";
  const exArmPeers = figures.multiple.eligible.filter((p) => p.exArm).length;
  return (
    <Exhibit
      id="lens-cross-check"
      title={`Sum of the parts: ${finite(value) ? perShare(value) : "no value"} a share${againstPrice(view.toPrice)}${indicative ? ", indicative" : ""}`}
      description={`A cross-check beside the lead, not a replacement for it: the industrial business on EV / EBITDA, ${arm} at its justified price to book, and a bridge over the industrial business's own debt and cash. Its settings stay on this page and change no headline.`}
      actions={changed ? <TextButton onClick={() => setKept(null)}>Back to the starting settings</TextButton> : undefined}
      notes={notes}
      source={`Source: ${company.identity.name}'s${figures.arm.cik ? ` and ${possessive(arm)}` : ""} filings on SEC EDGAR, saved; peers' multiples at the saved prices and Damodaran's industry multiples (${figures.multiple.industry.asOf}); model output.${quote ? ` ${priceAttribution(quote)}` : ""} Select a figure to see its filing or formula.`}
    >
      {indicative && (
        <div className="mb-4 max-w-[78ch]">
          <Notice tone="warning">
            The industrial multiple is indicative: it rests on {figures.multiple.eligible.length === 1 ? "one peer" : `${figures.multiple.eligible.length} peers`}
            {exArmPeers ? ", valued without its finance arm the way this view values the company," : ""} because the industry figure is dominated by one company{dominantWords}. The range beside it is in the table of multiples.
          </Notice>
        </div>
      )}
      <div className="space-y-5">
        <Sheet id="lens-parts" caption="The parts" unit={moneyUnit()} columns={PARTS_COLUMNS} rows={partsRows(view, edit)} />
        <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[110rem]:grid-cols-1">
          <div className="max-w-[40rem]">
            <Sheet id="lens-bridge" caption="From the parts to value per share" unit={moneyUnit()} columns={[{ key: "value", label: "Value" }]} rows={captiveBridgeRows(view, quote)} />
          </div>
          <div className="max-w-[40rem]">
            <Sheet id="lens-ebitda" caption="The industrial business's EBITDA" unit={moneyUnit()} columns={[{ key: "value", label: "Twelve months" }]} rows={ebitdaRows(view)} />
          </div>
          <div className="max-w-[40rem]">
            <Sheet id="lens-multiples" caption="The industrial multiple and the range beside it" columns={[{ key: "value", label: "EV / EBITDA" }]} rows={multipleRows(view)} />
          </div>
          <div className="max-w-[40rem]">
            <Sheet id="lens-arm-book" caption={`${possessive(arm)} justified price to book`} unit={moneyUnit()} columns={[{ key: "value", label: "Figure" }]} rows={armRows(view)} />
          </div>
        </div>
        <Sheet id="lens-grid" caption={`Value per share by industrial EV / EBITDA and ${possessive(arm)} price to book`} columns={grid.columns} rows={grid.rows} />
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
      marks: part.id === "industrial" ? (view.onFiledEbitda && view.ebitda.addBacks.length ? ["1", "4"] : ["1"]) : part.id === "arm" ? ["2", "3"] : undefined,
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
  const onFiled = view.onFiledEbitda;
  if (onFiled && view.ebitda.addBacks.length && finite(onFiled.perShare)) {
    rows.push({
      key: "onFiled",
      label: "On filed EBITDA, value per share",
      style: "ratio",
      marks: ["4"],
      cells: [
        modelCell(
          onFiled.perShare,
          "perShare",
          `The same settings with the industrial EBITDA worked from EBITDA as filed (${millionsWords(view.ebitda.filed!.value)}): ${millionsWords(onFiled.industrialEbitda)} × ${times(view.settings.industrialMultiple, 2)}, the rest unchanged. A sensitivity, not the view's figure.`,
        ),
      ],
    });
  }
  return rows;
}

function ebitdaRows(view: CaptiveParts): SheetRow[] {
  const e = view.ebitda;
  const rows: SheetRow[] = [];
  if (e.filed && e.addBacks.length) {
    rows.push({ key: "filed", label: "Consolidated EBITDA, as filed", cells: [cell(m(e.filed.value), "millions", e.filed.source, 0)] });
    e.addBacks.forEach((a, i) =>
      rows.push({
        key: `addBack-${i}`,
        label: a.value >= 0 ? `Plus ${lowerFirst(a.label)}` : `Less ${lowerFirst(a.label).replace(", taken off", "")}`,
        style: "indent",
        marks: ["4"],
        cells: [modelCell(m(Math.abs(a.value)), "millions", `${a.label}, as the models add them back to EBITDA (the one-off items in the model's settings).`, 0)],
      }),
    );
  }
  rows.push(
    { key: "consolidated", label: "Consolidated EBITDA, as the models use it", style: e.filed && e.addBacks.length ? "total" : undefined, cells: [cell(m(e.consolidated.value), "millions", e.consolidated.source, 0)] },
    ...e.arm.map((t, i) => ({ key: `arm-${i}`, label: `Less ${t.label}`, style: "indent" as const, cells: [cell(m(t.figure.value), "millions", t.figure.source, 0)] })),
    { key: "industrial", label: "Industrial EBITDA", style: "total", cells: [cell(m(e.industrial.value), "millions", e.industrial.source, 0)] },
  );
  return rows;
}

function multipleRows(view: CaptiveParts): SheetRow[] {
  const used = view.settings.industrialMultiple;
  const f = view.figures.multiple;
  const peers = new Map(f.eligible.map((p) => [p.ticker, p]));
  const rows: SheetRow[] = view.multiple.range.map((r, i) => {
    const peer = peers.get(r.label.split(" ")[0]!);
    const source: FigureSource = r.label.startsWith("Damodaran")
      ? { kind: "market", source: `Damodaran, US industry EV / EBITDA, ${r.label.replace("Damodaran ", "")}`, asOf: f.industry.asOf }
      : peer?.exArm
        ? { kind: "derived", formula: `${peer.ticker} ${peer.exArm} = ${peer.evEbitda.toFixed(2)}x.` }
        : peer
          ? { kind: "market", source: `${peer.ticker}'s EV / EBITDA at the saved price, ${peer.period}`, asOf: f.priceDate ?? "" }
          : { kind: "derived", formula: `The median of the starting peers less finance arms: ${f.exCaptive.map((x) => `${x.ticker} ${x.evEbitda.toFixed(2)}x`).join(", ")}.` };
    return { key: `range-${i}`, label: r.label, style: "indent" as const, cells: [cell(r.value, "multiple", source, 2)] };
  });
  if (view.multiple.dominated) {
    rows.push({
      key: "dominated",
      label: `Damodaran ${f.industry.name}, not used`,
      style: "indent",
      cells: [
        cell(
          f.industry.evEbitda,
          "multiple",
          { kind: "entry", note: `More than twice the median of the starting peers less finance arms (${view.multiple.exCaptiveMedian?.toFixed(2)}x), so one company dominates the industry figure and it is not used.` },
          2,
        ),
      ],
    });
  }
  for (const e of f.excluded) {
    rows.push({
      key: `out-${e.ticker}`,
      label: `${e.ticker}, left out`,
      style: "indent",
      cells: [finite(e.evEbitda) ? cell(e.evEbitda, "multiple", { kind: "entry", note: `${e.ticker} ${e.reason}.` }, 2) : textCell("None", `${e.ticker} ${e.reason}.`)],
    });
  }
  rows.push({
    key: "used",
    label: `In use${view.multiple.kind === "indicative" ? ", indicative" : ""}`,
    style: "total",
    marks: ["1"],
    cells: [cell(used, "multiple", { kind: "input", basis: used === view.defaults.industrialMultiple ? view.multiple.basis : "The multiple you set." }, 2)],
  });
  return rows;
}

function armRows(view: CaptiveParts): SheetRow[] {
  const f = view.figures;
  const a = view.armBook;
  return [
    { key: "equity", label: `Equity, ${f.equity.end}`, cells: [cell(m(f.equity.value), "millions", filedSource(f.equity), 0)] },
    { key: "roeYears", label: "ROE, net income ÷ average equity", style: "section" },
    ...a.years.map((y) => ({ key: `roe${y.end}`, label: `Fiscal year to ${y.end}`, style: "indent" as const, cells: [cell(y.roe, "percent", y.source, 1)] })),
    {
      key: "roe",
      label: `ROE, median of ${a.years.length} years`,
      style: "ratio",
      cells: [modelCell(a.roe, "percent", `The median of ${possessive(f.arm.short)} last ${a.years.length} fiscal years' returns on equity, so no single year sets the multiple; each year's working opens from its row.`, 1)],
    },
    { key: "ke", label: "ke, the parent's in the DCF", style: "ratio", cells: [modelCell(a.costOfEquity, "percent", "The cost of equity the DCF uses for the parent.", 2)] },
    { key: "g", label: "g, the DCF's terminal growth", style: "ratio", cells: [modelCell(a.growth, "percent", "The terminal growth the DCF uses.", 2)] },
    { key: "justified", label: "Justified, (ROE − g) ÷ (ke − g)", style: "ratio", cells: [modelCell(a.justified, "multiple", a.basis, 2)] },
    {
      key: "inUse",
      label: a.held
        ? `In use, held at the ${(a.held === "ceiling" ? ARM_BOOK_MAX : ARM_BOOK_MIN).toFixed(1)}x ${a.held}`
        : `In use, within ${ARM_BOOK_MIN.toFixed(1)}–${ARM_BOOK_MAX.toFixed(1)}x`,
      style: "total",
      marks: ["2"],
      cells: [modelCell(view.defaults.armBookMultiple, "multiple", a.basis, 2)],
    },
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
  const dcf = useWorkspaceState((state) => state.inputs.dcf);
  const wacc = results.dcf.base.wacc;
  const [kept, setKept] = useKept<DividendSettings | null>("lens/dividendDiscount", null);
  const figures = utilityFiguresFor(company.identity.ticker)!;
  const price = quote?.price ?? null;
  const context = useMemo(() => utilityContextFrom(company, price, dcf, wacc), [company, price, dcf, wacc]);
  const view = useMemo(() => utilityDividendDiscount(context, figures, kept ?? undefined), [context, figures, kept]);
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
    { mark: "5", text: STAGES_BASIS },
    {
      mark: "6",
      text: `The long-run payout is what long-run growth leaves to pay out: a company earning its ROE on equity must keep g ÷ ROE of its earnings to grow at g, so it pays 1 − g ÷ ROE. The ROE is the median of the last ${ROE_YEARS} fiscal years' returns, held within the ${ROE_BAND_WORDS} band regulators' allowed returns sit in, so no single year's gain or charge sets the payout for ever.`,
    },
    { mark: "7", text: ONE_OFF_BASIS },
  ];
  const grid = dividendGridRows(view);
  const title = view.notMeaningful ? "Dividend discount: not meaningful" : `Dividend discount: ${finite(value) ? perShare(value) : "no value"} a share${againstPrice(view.toPrice)}`;
  return (
    <Exhibit
      id="lens-cross-check"
      title={title}
      description={`A cross-check beside the lead, not a replacement for it: the dividend grown with the rate base for ${STAGE_ONE_YEARS} years, faded to long-run growth over ${FADE_YEARS} more, then long-run growth for ever on the payout it supports, at the DCF's cost of equity. Its settings stay on this page and change no headline.`}
      actions={changed ? <TextButton onClick={() => setKept(null)}>Back to the starting settings</TextButton> : undefined}
      notes={notes}
      source={`Source: ${company.identity.name}'s 10-K and 10-Q filings on SEC EDGAR, saved; the DCF's cost of equity and risk-free rate; model output.${quote ? ` ${priceAttribution(quote)}` : ""} Select a figure to see its filing or formula.`}
    >
      {(view.driver || d.growthWarning || view.roeWarning) && (
        <div className="mb-4 max-w-[78ch] space-y-2">
          {view.driver && <Notice>{view.driver}</Notice>}
          {d.growthWarning && <Notice tone="warning">{d.growthWarning}</Notice>}
          {view.roeWarning && <Notice tone="warning">{view.roeWarning}</Notice>}
        </div>
      )}
      {view.reason && <p className="mb-4 max-w-[78ch] text-ink-2">{view.notMeaningful ? view.reason : `No value: ${view.reason}`}</p>}
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[110rem]:grid-cols-1">
          <div className="max-w-[40rem]">
            <Sheet id="lens-dividend-settings" caption="The dividend discount's settings" columns={[{ key: "value", label: "Setting" }]} rows={settingsRows(view, edit, context.capmCostOfEquity, context.costOfEquityFloored)} />
          </div>
          <div className="max-w-[40rem] space-y-5">
            <Sheet id="lens-dividend-history" caption="Dividends per share as filed" unit={`${money()} a share`} columns={[{ key: "value", label: "Per share" }]} rows={historyRows(view)} />
            {view.earnings && (
              <Sheet id="lens-roe" caption="Return on equity, each fiscal year" columns={[{ key: "value", label: "ROE" }]} rows={roeRows(view)} />
            )}
            {view.earnings && (figures.oneOffs?.length ?? 0) > 0 && (
              <Sheet id="lens-one-offs" caption="One-offs the filings state, taken out after tax" unit={moneyUnit()} columns={[{ key: "value", label: "After tax" }]} rows={oneOffRows(view, figures)} />
            )}
            {d.plant && <Sheet id="lens-plant" caption="The rate base's proxy, at each fiscal year end" unit={moneyUnit()} columns={[{ key: "value", label: "Plant" }]} rows={plantRows(view)} />}
          </div>
        </div>
        {!view.notMeaningful && (
          <>
            <div className="max-w-[40rem]">
              <Sheet
                id="lens-dividend-value"
                caption="From the dividends to value per share"
                unit={`${money()} a share`}
                columns={[{ key: "value", label: "Per share" }]}
                rows={dividendValueRows(view, quote, context.capmCostOfEquity)}
              />
            </div>
            <Sheet id="lens-dividend-grid" caption={`Value per share by cost of equity and growth in years 1 to ${STAGE_ONE_YEARS}`} columns={grid.columns} rows={grid.rows} />
          </>
        )}
      </div>
    </Exhibit>
  );
}

function settingsRows(view: UtilityDividendDiscount, edit: (change: Partial<DividendSettings>) => void, capm: number, floored: boolean): SheetRow[] {
  const s = view.settings;
  const d = view.defaults;
  const e = view.earnings;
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
      cells: [
        s.dividend === d.dividend
          ? { value: s.dividend, kind: "perShare", source: d.dividendSource, onEdit: (value) => edit({ dividend: value }), min: 0, max: 100 }
          : input(s.dividend, "perShare", "The dividend you set.", (value) => edit({ dividend: value }), 0, 100),
      ],
    },
    ...(e && e.oneOffNet !== 0
      ? [
          { key: "epsFiled", label: "Diluted EPS, last twelve months, as filed", cells: [cell(e.epsFiled, "perShare", e.epsFiledSource)] },
          { key: "eps", label: "Diluted EPS, without one-offs", marks: ["7"], cells: [cell(e.eps, "perShare", e.epsSource)] },
        ]
      : [{ key: "eps", label: "Diluted EPS, last twelve months", cells: [e ? cell(e.eps, "perShare", e.epsSource) : textCell("Not filed", "Diluted EPS is not filed.")] }]),
    { key: "payout", label: "Payout today, dividend ÷ EPS", style: "ratio", cells: [modelCell(view.payout, "percent", "The dividend per share ÷ diluted EPS over the last twelve months.", 1)] },
    {
      key: "growth",
      label: `Growth, years 1 to ${STAGE_ONE_YEARS}`,
      marks: ["2", "5"],
      cells: [input(s.growth, "percent", s.growth === d.growth ? `${d.growthBasis} ${formulaOf(d.growthSource)}` : "The growth you set.", (value) => edit({ growth: value }), -0.1, 0.2, 2)],
    },
    { key: "stages", label: `Years ${STAGE_ONE_YEARS + 1} to ${STAGE_ONE_YEARS + FADE_YEARS}`, marks: ["5"], cells: [textCell("Fading", STAGES_BASIS)] },
    {
      key: "terminalGrowth",
      label: "Growth after, for ever",
      marks: ["3"],
      cells: [input(s.terminalGrowth, "percent", s.terminalGrowth === d.terminalGrowth ? d.terminalGrowthBasis : "The long-run growth you set.", (value) => edit({ terminalGrowth: value }), -0.02, 0.06, 2)],
    },
    {
      key: "roe",
      label: e?.roeHeld ? `ROE, five-year median held at ${percent(e.roe, 0)}` : "ROE, five-year median",
      style: "ratio",
      marks: ["6"],
      cells: [e ? cell(e.roe, "percent", e.roeSource, 2) : textCell("Not filed", "Net income or equity is not filed.")],
    },
    {
      key: "terminalPayout",
      label: "Payout after, 1 − g ÷ ROE",
      style: "ratio",
      marks: ["6"],
      cells: [modelCell(view.terminalPayout, "percent", "1 − long-run growth ÷ ROE.", 1, tape(term("Long-run growth", s.terminalGrowth, "percent", "input"), term("ROE", e?.roe, "percent", "derived", "÷")))],
    },
    {
      key: "costOfEquity",
      label: "Cost of equity, the DCF's",
      marks: ["4"],
      cells: [input(s.costOfEquity, "percent", s.costOfEquity === d.costOfEquity ? d.costOfEquityBasis : "The cost of equity you set.", (value) => edit({ costOfEquity: value }), 0.01, 0.25, 2)],
    },
    { key: "setBy", label: "Set by", cells: [textCell(floored ? "The floor" : "CAPM", d.costOfEquityBasis)] },
    { key: "capm", label: "Cost of equity, CAPM alone", style: "ratio", marks: ["4"], cells: [modelCell(capm, "percent", "Risk-free rate + beta × equity risk premium (and any size or company premium), as the DCF builds it, before its floor.", 2)] },
  ];
}

const formulaOf = (source: FigureSource): string => (source.kind === "derived" || source.kind === "model" ? source.formula : "");

function dividendValueRows(view: UtilityDividendDiscount, quote: MarketQuote | null, capm: number): SheetRow[] {
  const r = view.result;
  const ke = view.settings.costOfEquity;
  const last = STAGE_ONE_YEARS + FADE_YEARS;
  const rows: SheetRow[] = r.years.map((year) => ({
    key: `y${year.year}`,
    label: `Year ${year.year} dividend, discounted`,
    style: "indent",
    cells: [
      modelCell(
        year.presentValue,
        "perShare",
        `Year ${year.year}: EPS grown ${percent(year.growth, 2)} to ${year.eps.toFixed(2)}, × a ${percent(year.payout, 1)} payout = ${year.dividend.toFixed(2)}, ÷ (1 + cost of equity) ^ ${year.year}.`,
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
          `Year ${last + 1}'s dividend (year ${last}'s EPS × (1 + long-run growth) × the long-run payout) ÷ (cost of equity − long-run growth), discounted ${last} years.`,
          undefined,
          tape(
            term(`Dividend, year ${last + 1}`, r.terminalDividend, "perShare", "model"),
            term("Cost of equity − growth after", ke - view.settings.terminalGrowth, "percent", "model", "÷"),
            term(`Discount factor, year ${last}`, r.years.at(-1)?.discountFactor, "number", "model", "×"),
          ),
        ),
      ],
    },
    { key: "value", label: "Value per share", style: "total", cells: [modelCell(r.perShare, "perShare", `The ${last} years' dividends discounted (${perShare(pvYears)}) + the dividends after, discounted.`)] },
  );
  if (quote && finite(r.perShare)) {
    rows.push(
      { key: "price", label: "Share price", cells: [cell(quote.price, "perShare", priceSource(quote))] },
      { key: "againstPrice", label: "Value against the price", style: "ratio", cells: [modelCell(r.perShare / quote.price - 1, "percent", "Value per share ÷ share price − 1.", 1)] },
    );
  }
  if (view.atCapm && finite(view.atCapm.perShare)) {
    rows.push({
      key: "capm",
      label: `At CAPM alone, ${percent(capm, 2)}`,
      style: "total",
      marks: ["4"],
      cells: [modelCell(view.atCapm.perShare, "perShare", `The same three stages discounted at CAPM's cost of equity, ${percent(capm, 2)}, in place of the DCF's floored ${percent(ke, 2)}.`)],
    });
    if (quote) rows.push({ key: "capmAgainstPrice", label: "Against the price, at CAPM alone", style: "ratio", cells: [modelCell(view.capmToPrice, "percent", "Value per share at CAPM alone ÷ share price − 1.", 1)] });
  }
  if (quote && finite(view.impliedReturn)) {
    rows.push({
      key: "impliedReturn",
      label: "Return the price implies",
      style: "ratio",
      cells: [modelCell(view.impliedReturn, "percent", "The cost of equity at which the same three stages give the share price: what a buyer at the price earns if the dividend follows them.", 2)],
    });
  }
  return rows;
}

function historyRows(view: UtilityDividendDiscount): SheetRow[] {
  const figures = utilityFiguresFor(view.ticker)!;
  const rows: SheetRow[] = figures.years.map((year) => ({ key: year.end, label: `Fiscal year to ${year.end}`, cells: [{ value: year.value, kind: "perShare", decimals: decimalsFor(year.value), source: filedSource(year) }] }));
  if (figures.ltm) {
    rows.push({ key: "ltm", label: `Twelve months to ${figures.ltm.terms[1]!.figure.end}`, style: "total", cells: [{ value: figures.ltm.value, kind: "perShare", decimals: decimalsFor(figures.ltm.value), source: view.defaults.dividendSource }] });
  } else if (!figures.years.length || view.defaults.dividend !== figures.years.at(-1)!.value) {
    rows.push({ key: "inForce", label: "Dividend in force, a year", style: "total", cells: [{ value: view.defaults.dividend, kind: "perShare", source: view.defaults.dividendSource }] });
  }
  return rows;
}

function roeRows(view: UtilityDividendDiscount): SheetRow[] {
  const e = view.earnings!;
  const outside = (roe: number): boolean => roe > ROE_BAND.high || roe < ROE_BAND.low;
  const rows: SheetRow[] = e.roeYears.map((y) => ({
    key: y.end,
    label: `Fiscal year to ${y.end}${y.oneOff ? ", without one-offs" : ""}${outside(y.roe) ? ", outside the band" : ""}`,
    cells: [cell(y.roe, "percent", y.source, 1)],
  }));
  rows.push({
    key: "median",
    label: `Median of ${e.roeYears.length} years`,
    style: "ratio",
    cells: [modelCell(e.roeMedian, "percent", `The median of the ${e.roeYears.length} fiscal years' returns above.`, 1)],
  });
  rows.push({
    key: "inUse",
    label: `In use, held within ${ROE_BAND_WORDS}`,
    style: "total",
    marks: ["6"],
    cells: [cell(e.roe, "percent", e.roeSource, 1)],
  });
  return rows;
}

const ONE_OFF_BASIS = `Earnings are read without the one-off gains and charges the filings state, the project's rule for EBITDA carried to earnings: impairments and write-offs, gains and losses on selling a business or an investment, restructuring, and legal or wildfire claims and their recoveries, every one the filings state, at any size. Each is after tax as the filing states it; where the filing states only the pre-tax amount it is taken at ${percent(STATUTORY_TAX_RATE, 0)}, the US federal statutory rate. A gain comes off the EPS and the year's net income, a charge goes back on.`;

/** Each saved one-off, by period, after tax (a gain positive), then the net the last twelve months' EPS takes out. */
function oneOffRows(view: UtilityDividendDiscount, figures: UtilityFigures): SheetRow[] {
  const e = view.earnings!;
  const period = (item: OneOffItem): string => (item.window === "year" ? `Fiscal year to ${item.end}` : `Year to date to ${item.end}`);
  const rows: SheetRow[] = [];
  figures.oneOffs!.forEach((item, i) => {
    const heading = period(item);
    if (rows.at(-1)?.key !== heading && !rows.some((row) => row.key === heading)) rows.push({ key: heading, label: heading, style: "section" });
    rows.push({
      key: `${item.window}-${item.end}-${i}`,
      label: `${item.label}${item.basis === "pre-tax" ? `, pre-tax at ${percent(STATUTORY_TAX_RATE, 0)}` : ""}`,
      style: "indent",
      marks: ["7"],
      cells: [cell(oneOffAfterTax(item) / 1e6, "millions", oneOffSource(item), 0)],
    });
  });
  rows.push({
    key: "ltm",
    label: "Net in the last twelve months, taken off EPS",
    style: "total",
    cells: [
      e.oneOffNet !== 0
        ? cell(e.oneOffNet / 1e6, "millions", e.epsSource, 0)
        : modelCell(0, "millions", "None of the one-offs above falls in the last twelve months: the fiscal year's are matched by the year to date a year earlier, or fall before.", 0),
    ],
  });
  return rows;
}

function plantRows(view: UtilityDividendDiscount): SheetRow[] {
  const plant = view.defaults.plant!;
  const series = utilityFiguresFor(view.ticker)!.plant.find((p) => p.tag === plant.tag)!;
  const words = PLANT_TAG_WORDS[plant.tag] ?? plant.tag;
  const rows: SheetRow[] = series.values
    .filter((v) => v.end >= plant.from.end)
    .map((v) => ({ key: v.end, label: `${v.end}`, style: "indent" as const, cells: [cell(m(v.value), "millions", filedSource(v), 0)] }));
  rows.unshift({ key: "what", label: words.charAt(0).toUpperCase() + words.slice(1), style: "section" });
  rows.push({ key: "growth", label: `Growth a year, over ${plant.years} years`, style: "ratio", marks: ["2"], cells: [cell(plant.measured, "percent", view.defaults.growthSource, 2)] });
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
        ...modelCell(v, "perShare", `Value per share at a ${percent(value, 2)} cost of equity and ${percent(g.columns.values[c]!, 2)} growth in years 1 to ${STAGE_ONE_YEARS}, the rest unchanged.`),
        base: r === midRow && c === midColumn,
      })),
    })),
  };
}
