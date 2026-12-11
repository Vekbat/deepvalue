// =============================================================================
// THE PARTS VIEWS' TABLES: SEGMENTS, THE PARTS AT A GLANCE, COMPS, DEALS, MEMO
// Turns a sum-of-the-parts company's results (workspace/kinds/parts.ts) into
// the rows the Overview, Financials, Comps, Precedents and Memo views show.
// The benchmarks and the cross-check are the spec's own, on the peer set in
// use (KindProvider applies the reader's peer edits to the context): nothing
// is valued twice. Every cell carries its source. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import type { SegmentLine } from "@/data/sector";
import { median } from "@/engines/equity";
import { rangeEnd, type PartsFamily, type PartsPeerMultiples, type PartsResults } from "@/workspace/kinds/parts";
import type { KindBenchmarkFigures, KindCheck, KindMemoFact, KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, perShare, type FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { periodLabel, type StatementLines, type StatementName } from "@/workspace/tables/statements";
import { tape, term, type TermForm } from "@/workspace/terms";
import {
  amount,
  derivedCell,
  finite,
  lineCell,
  lineOf,
  listed as listedWords,
  m,
  marketCell,
  MILLION,
  modelCell,
  partsBlock,
  possessive,
  priceSource,
  textCell,
  wordsCell,
  type Part,
  type PartsStatement,
  type Scale,
} from "./cells";

/**
 * The base statements' lines a sum-of-the-parts company's own statements do not carry, or that no part of its value
 * reads: an operating company's cost of revenue, gross profit, operating income, EBITDA and their margins (no part is
 * valued on them; a manager's parts are on fee-related earnings, Berkshire's on each segment's own EBITDA), current
 * assets and liabilities (neither files a classified balance sheet), the weighted diluted share count (the bridge
 * divides by the shares outstanding the cover states), debt and net debt (the bridge reads the corporate debt the
 * company states; the base tags mix in what the funds or the subsidiaries borrow), working capital and free cash flow.
 * Berkshire also leaves out stock-based compensation, which it does not pay.
 */
const NOT_A_PARTS_STATEMENT_LINE: Record<StatementName, readonly string[]> = {
  income: ["costOfRevenue", "grossProfit", "grossMargin", "operatingIncome", "operatingMargin", "ebitda", "ebitdaMargin", "weightedAverageSharesOutDiluted"],
  balance: ["totalCurrentAssets", "totalCurrentLiabilities", "totalDebt", "netDebt"],
  cashFlow: ["changeInWorkingCapital", "freeCashFlow"],
};

/** In plain words, the lines left out of a sum-of-the-parts company's base statements, for the page and the workbook to say so. */
export function notAPartsStatementWords(family: PartsFamily): string {
  return `cost of revenue, gross profit, operating income, EBITDA and their margins, current assets and liabilities, the diluted share count, debt and net debt, working capital${family === "conglomerate" ? ", stock-based compensation" : ""} and free cash flow`;
}

/**
 * The base statements as a sum-of-the-parts company's Financials tab and workbook show them (statementTables' lines):
 * the lines above left out, and revenue named as the consolidated total, so it does not read against the segments'
 * revenue above it (a manager's carries performance allocations, investment income and, for KKR and Apollo, the
 * insurer's premiums; Berkshire's, every business's sales and the insurers' premiums and investment income).
 */
export function partsStatementLines(family: PartsFamily): StatementLines {
  return {
    omit: { ...NOT_A_PARTS_STATEMENT_LINE, cashFlow: [...NOT_A_PARTS_STATEMENT_LINE.cashFlow, ...(family === "conglomerate" ? ["stockBasedCompensation"] : [])] },
    labels: { income: { revenue: "Total revenues, as consolidated" } },
  };
}

export type PeriodView = "annual" | "quarterly";

// ── The segments and the parts lines, by period ──────────────────────────────

/** The periods a parts table shows: fiscal years and the last twelve months where they differ, or the quarters. */
export function partsPeriods(company: CompanyFinancials, view: PeriodView): PartsStatement[] {
  const block = partsBlock(company);
  if (!block) return [];
  if (view === "quarterly") return block.quarterly;
  const last = block.annual.at(-1);
  return [...block.annual, ...(block.ltm && block.ltm.date !== last?.date ? [block.ltm] : [])];
}

const columnsOf = (periods: PartsStatement[]): SheetColumn[] => periods.map((p) => ({ key: `${p.period}-${p.date}`, label: periodLabel(p) }));

/** Every segment over the periods, in the order of the latest period that names it. */
function segmentIds(periods: PartsStatement[]): { id: string; name: string; measure: string }[] {
  const seen = new Map<string, { id: string; name: string; measure: string }>();
  for (const p of [...periods].reverse()) for (const s of p.segments) if (!seen.has(s.id)) seen.set(s.id, { id: s.id, name: s.name, measure: s.measure });
  return [...seen.values()];
}

const segmentOf = (p: PartsStatement, id: string): SegmentLine | null => p.segments.find((s) => s.id === id) ?? null;
const segmentFigure = (s: SegmentLine | null, name: "interestExpense" | "depreciation" | "debt"): SourcedValue | null => {
  const value = s ? (s as unknown as Record<string, unknown>)[name] : null;
  return value && typeof value === "object" && typeof (value as SourcedValue).value === "number" ? (value as SourcedValue) : null;
};

/** The measure the segment note reports earnings on, where every segment shares it. */
export function commonMeasure(periods: PartsStatement[]): string | null {
  const measures = new Set(segmentIds(periods).map((s) => s.measure));
  return measures.size === 1 ? [...measures][0]! : null;
}

interface PartsLineSpec {
  key: string;
  label: string;
  scale?: Scale;
  style?: SheetRow["style"];
}

/** The parts lines (data/sector/parts.ts) in the order an analyst reads them: earnings, what the parts hold, the bridge, the shares. */
export const PARTS_LINE_SECTIONS: { section: string; lines: PartsLineSpec[] }[] = [
  {
    section: "Earnings",
    lines: [
      { key: "netIncomeToCommon", label: "Net income to common", style: "total" },
      { key: "dividendsDeclaredPerShare", label: "Dividends declared per share ($)", scale: "perShare" },
    ],
  },
  {
    section: "What the parts hold",
    lines: [
      { key: "accruedPerformanceFees", label: "Net accrued performance fees" },
      { key: "balanceSheetInvestments", label: "Balance-sheet investments" },
      { key: "ownedInsurerBook", label: "Owned insurer's book value excluding AOCI" },
      { key: "listedHoldings", label: "Listed equity holdings at market" },
      { key: "listedHoldingsCost", label: "Listed equity holdings at cost", style: "indent" },
      { key: "cashAndTreasuries", label: "Cash and US Treasury bills" },
      { key: "insuranceOtherInvestments", label: "The insurers' other investments at book" },
      { key: "insuranceFloat", label: "Insurance float" },
    ],
  },
  {
    section: "The bridge",
    lines: [
      { key: "corporateDebt", label: "Corporate debt" },
      { key: "preferredStock", label: "Preferred stock" },
      { key: "noncontrollingInterests", label: "Noncontrolling interests" },
      { key: "corporateCash", label: "Corporate cash" },
    ],
  },
  {
    section: "Shares",
    lines: [
      { key: "sharesOutstanding", label: "Shares outstanding (millions)", scale: "shares" },
      { key: "exchangeableUnits", label: "Units exchangeable for shares (millions)", scale: "shares" },
    ],
  },
];

const notTagged = (label: string): string => `${label.replace(/ \(.*\)$/, "")} is not tagged in the filings for this period, and the mapping could not derive it.`;

/** The segments' earnings and revenue over the periods (with a segment's interest, depreciation and debt where filed), then the parts lines. */
export function segmentTable(company: CompanyFinancials, view: PeriodView): { columns: SheetColumn[]; rows: SheetRow[] } {
  const periods = partsPeriods(company, view);
  const ids = segmentIds(periods);
  const measure = commonMeasure(periods);
  const rows: SheetRow[] = [];
  const band = (section: string, pick: (s: SegmentLine | null) => SourcedValue | null, what: string, total?: { label: string; formula: string }): void => {
    const body: SheetRow[] = [];
    for (const segment of ids) {
      const values = periods.map((p) => pick(segmentOf(p, segment.id)));
      if (values.every((value) => value === null)) continue;
      const label = measure || section !== "earnings" ? segment.name : `${segment.name} (${segment.measure.toLowerCase()})`;
      body.push({ key: `${section}-${segment.id}`, label, cells: values.map((value) => lineCell(company, value, "millions", `${segment.name}'s ${what} is not filed for this period.`)) });
    }
    if (!body.length) return;
    const heading =
      section === "earnings"
        ? measure
          ? `${measure} by segment`
          : "Segment earnings, each on its own measure"
        : section === "revenue"
          ? "Segment revenue"
          : section === "interest"
            ? "Segment interest expense"
            : section === "depreciation"
              ? "Segment depreciation and amortization"
              : "Debt the segments carry themselves";
    rows.push({ key: `section-${section}`, label: heading }, ...body);
    if (total) {
      const sums = periods.map((p) => {
        const figures = p.segments.map(pick).filter((v): v is SourcedValue => v !== null);
        return figures.length ? figures.reduce((sum, v) => sum + v.value, 0) / MILLION : null;
      });
      rows.push({ key: `${section}-sum`, label: total.label, style: "total", cells: sums.map((sum) => derivedCell(sum, "millions", total.formula, 0, undefined, `No segment's ${what} is filed for this period.`)) });
    }
  };
  band("earnings", (s) => s?.earnings ?? null, "earnings", { label: "Sum of the segments", formula: "The segments' earnings above, added; the reconciliation below sets it against the total the segment note gives." });
  band("revenue", (s) => s?.revenue ?? null, "revenue", { label: "Sum of the segments' revenue", formula: "The segments' revenue above, added." });
  band("interest", (s) => segmentFigure(s, "interestExpense"), "interest expense");
  band("depreciation", (s) => segmentFigure(s, "depreciation"), "depreciation and amortization");
  band("debt", (s) => segmentFigure(s, "debt"), "own debt");
  for (const { section, lines } of PARTS_LINE_SECTIONS) {
    const body: SheetRow[] = [];
    for (const line of lines) {
      const values = periods.map((p) => lineOf(p, line.key));
      if (values.every((value) => value === null)) continue;
      body.push({ key: line.key, label: line.label, style: line.style, cells: values.map((value) => lineCell(company, value, line.scale ?? "millions", notTagged(line.label))) });
    }
    if (body.length) rows.push({ key: `section-${section}`, label: section }, ...body);
  }
  return { columns: columnsOf(periods), rows };
}

/** The segments' earnings added up against the total the segment note gives, and the consolidated figure it reconciles to, by fiscal year. */
/**
 * The years the segment earnings have a gap, each in a sentence for a numbered note (design fix 14): a year with no
 * segment's earnings tagged though their revenue is (Berkshire's FY2021), and a year where a segment the others report
 * has no tagged figure, so the segments add to less than the note's total (Blackstone's FY2021, without Multi-Asset
 * Investing). The sentences say what the filings tag, not why.
 */
export function segmentGapNotes(company: CompanyFinancials): string[] {
  const periods = partsPeriods(company, "annual");
  const ids = segmentIds(periods);
  const notes: string[] = [];
  for (const p of periods) {
    const label = periodLabel(p);
    const earning = p.segments.filter((s) => s.earnings);
    if (!earning.length) {
      if (p.segments.some((s) => s.revenue)) notes.push(`${label}: no segment's earnings are tagged in the filings for that year, though their revenue is, so the earnings and their sum are dashes.`);
      continue;
    }
    const missing = ids.filter((id) => !segmentOf(p, id.id)?.earnings && periods.some((other) => segmentOf(other, id.id)?.earnings));
    const total = lineOf(p, "segmentEarningsTotal");
    if (!missing.length || !total) continue;
    const gap = total.value - earning.reduce((sum, s) => sum + s.earnings!.value, 0);
    // A segment not yet held that year (Berkshire's Pilot in FY2022) leaves no gap: the segments still add to the total.
    if (Math.abs(gap) <= 0.005 * Math.max(Math.abs(total.value), 1)) continue;
    const names = listedWords(missing.map((x) => x.name));
    notes.push(
      `${label}: ${names} ${missing.length === 1 ? "has" : "have"} no tagged figure for that year, so the ${earning.length === 1 ? "one segment tagged adds" : `${earning.length} segments tagged add`} to ${amount(Math.abs(gap))} ${gap >= 0 ? "less" : "more"} than the total the segment note gives.`,
    );
  }
  return notes;
}

export function reconciliationTable(company: CompanyFinancials): { columns: SheetColumn[]; rows: SheetRow[] } {
  const periods = partsPeriods(company, "annual");
  const sums = periods.map((p) => {
    const figures = p.segments.map((s) => s.earnings).filter((v): v is SourcedValue => v !== null);
    return figures.length ? figures.reduce((sum, v) => sum + v.value, 0) : null;
  });
  const totals = periods.map((p) => lineOf(p, "segmentEarningsTotal"));
  const consolidated = periods.map((p) => lineOf(p, "reconciledTo"));
  if (sums.every((s) => s === null) && totals.every((t) => t === null)) return { columns: columnsOf(periods), rows: [] };
  const rows: SheetRow[] = [
    {
      key: "sum",
      label: "Sum of the segments",
      cells: sums.map((sum) => derivedCell(m(sum), "millions", "The segments' earnings, added, as the table above lists them.", 0, undefined, "No segment's earnings are filed for this period.")),
    },
    { key: "total", label: "Segment total, as the segment note gives it", style: "total", cells: totals.map((t) => lineCell(company, t, "millions", "The segment note's total is not tagged for this period.")) },
    {
      key: "gap",
      label: "Difference: the segments less the total",
      style: "ratio",
      cells: periods.map((_, i) => {
        const sum = sums[i];
        const total = totals[i];
        return derivedCell(finite(sum) && total ? (sum - total.value) / MILLION : null, "millions", "Sum of the segments − the segment note's total: zero when every segment is read once.", 0, undefined, "The sum or the total is not filed for this period.");
      }),
    },
    { key: "consolidated", label: "Consolidated figure the note reconciles to", style: "total", cells: consolidated.map((c) => lineCell(company, c, "millions", "The consolidated figure the segment note reconciles to is not tagged for this period.")) },
    {
      key: "reconciling",
      label: "Reconciling items: consolidated less the segment total",
      style: "indent",
      cells: periods.map((_, i) => {
        const total = totals[i];
        const c = consolidated[i];
        return derivedCell(
          total && c ? (c.value - total.value) / MILLION : null,
          "millions",
          "The consolidated figure − the segment total: what the segment measure leaves out (consolidated funds, investment gains, amortization, items the company calls non-recurring), as the segment note's reconciliation lists them.",
          0,
          undefined,
          "The total or the consolidated figure is not filed for this period.",
        );
      }),
    },
  ];
  return { columns: columnsOf(periods), rows };
}

// ── The parts at a glance ────────────────────────────────────────────────────

const formOf = (source: FigureSource): TermForm => (source.kind === "reported" ? "reported" : source.kind === "market" ? "market" : source.kind === "input" ? "input" : source.kind === "model" ? "model" : "derived");

/** Where a part's value comes from: its steps' formulas, with the metric and the setting on the tape. */
export function partValueSource(part: Part): FigureSource {
  if (part.value === null) return { kind: "missing", reason: partMissing(part) };
  const formula = part.steps.map((step) => step.formula).join("; then ");
  const terms = tape(
    part.metric ? term(`${part.metricLabel}, millions`, part.metric.value / MILLION, "millions", formOf(part.metric.source)) : null,
    part.multiple ? term(part.multipleLabel ?? "Multiple", part.multiple.value, "multiple", "input", "×", 2) : null,
    part.haircut ? term("Counted share", 1 - part.haircut.value, "percent", "input", "×", 0) : null,
    part.tax ? term("Tax on the unrealized gain, millions", part.tax / MILLION, "millions", "model", "−") : null,
    ...part.claims.map((claim) => term(`${claim.label}, millions`, claim.value / MILLION, "millions", formOf(claim.source), "−")),
  );
  return { kind: "model", formula: `${part.label}: ${formula}.`, ...(terms ? { terms } : {}) };
}

/** Why a part has no value, in the page's words: never zero. */
export function partMissing(part: Part, note?: string): string {
  const why = part.missing ?? "A figure it needs is not filed.";
  return `Not valued: ${why} The sum leaves ${part.label} out rather than count it as zero.${note ? ` ${note}` : ""}`;
}

/** A part's value in millions: the figure, "Not valued" with the reason, or "Left out" where the reader took it out. */
export function partValueCell(part: Part, note?: string): SheetCell {
  if (!part.included && part.metric === null) return wordsCell("Valued at nothing", `${part.label} is out of the sum: no filing states a figure to value it on, so the value excludes it rather than estimate it. It is worth more than nothing, so the sum is not a floor.${note ? ` ${note}` : ""}`);
  if (!part.included) return wordsCell("Left out", `${part.label} is taken out of the sum on the Sum of the parts tab.${part.value !== null ? ` On its settings it would add ${Math.round(part.value / MILLION).toLocaleString("en-US")} million.` : ""}`);
  if (part.value === null) return { value: null, kind: "millions", display: "Not valued", source: { kind: "missing", reason: partMissing(part, note) } };
  return { value: part.value / MILLION, kind: "millions", decimals: 0, source: partValueSource(part) };
}

export const GLANCE_COLUMNS: SheetColumn[] = [
  { key: "value", label: "Value" },
  { key: "share", label: "Share" },
  { key: "perShare", label: "Per share" },
];

/** Each part's value, share of the sum and value per share; then the bridge in brief to the value per share. */
export function glanceRows(results: PartsResults): SheetRow[] {
  const { parts, bridge } = results.valuation;
  const rows: SheetRow[] = [{ key: "section-parts", label: "The parts" }];
  for (const part of parts) {
    const note = results.partNotes[part.id];
    rows.push({
      key: part.id,
      label: part.label,
      cells: [
        partValueCell(part, note),
        part.included && part.value !== null ? modelCell(part.shareOfTotal, "percent", `${possessive(part.label)} value ÷ the sum of the parts.`, 0, undefined, "The sum of the parts is not positive.") : null,
        part.included && part.value !== null ? modelCell(part.perShare, "perShare", `${possessive(part.label)} value ÷ the shares the value is spread over.`, undefined, undefined, "No share count is filed.") : null,
      ],
    });
  }
  const shares = bridge.shares;
  const ps = (value: number): number | null => (shares ? value / shares : null);
  const claims = bridge.corporateDebt + bridge.preferred + bridge.noncontrollingInterests - bridge.corporateCash;
  rows.push(
    { key: "sum", label: "Sum of the parts", style: "total", cells: [modelCell(m(bridge.sumOfParts), "millions", `${bridge.steps[0]!.formula}.`, 0), null, modelCell(ps(bridge.sumOfParts), "perShare", "Sum of the parts ÷ shares.")] },
    {
      key: "claims",
      label: "Less corporate debt, preferred and minorities, plus cash",
      style: "indent",
      cells: [
        modelCell(m(-claims), "millions", "− corporate debt − preferred − noncontrolling interests + corporate cash: see the bridge on the Sum of the parts tab.", 0),
        null,
        modelCell(ps(-claims), "perShare", "The bridge's claims, net of corporate cash, ÷ shares."),
      ],
    },
    {
      key: "equity",
      label: "Equity value; value per share",
      style: "total",
      cells: [
        modelCell(m(bridge.equityValue), "millions", "Sum of the parts − corporate debt − preferred − noncontrolling interests + corporate cash.", 0),
        null,
        modelCell(bridge.perShare, "perShare", "Equity value ÷ shares.", undefined, tape(term("Equity value, millions", m(bridge.equityValue), "millions", "model"), term("Shares, millions", m(shares), "shares", "derived", "÷")), "No share count is filed: the value cannot be put per share."),
      ],
    },
  );
  return rows;
}

// ── Comps: the benchmarks each part is valued on ─────────────────────────────

export const BENCHMARK_COLUMNS = (figureLabel: string): SheetColumn[] => [
  { key: "figure", label: figureLabel },
  { key: "asOf", label: "Price date", text: true },
];

export interface BenchmarkTable {
  id: string;
  title: string;
  description: string;
  rows: SheetRow[];
  columns: SheetColumn[];
  /** The parts valued on it. */
  parts: string[];
}

const FILE_WORDS: Record<string, string> = { "peer-multiples.json": "the app's saved peer multiples", "kind-peer-figures.json": "the app's saved figures of its own kind" };
const FIGURE_FORMULA: Record<string, string> = {
  evEbitda: "enterprise value ÷ EBITDA, last twelve months",
  priceToBookExAoci: "share price ÷ book value per share excluding AOCI",
  impliedFeeMultiple: "the multiple of fee-related earnings at which its parts add to its share price, its other parts on their starting settings",
};

/** One table per peer group a part's default multiple comes from: each peer's saved figure and its date, the median, and the multiple in use. */
export function benchmarkTables(results: PartsResults, benchmarks: Record<string, KindBenchmarkFigures> | undefined): BenchmarkTable[] {
  const byGroup = new Map<string, PartsPeerMultiples[]>();
  for (const pm of results.peerMultiples) {
    const key = `${pm.reading.group.id}${pm.reference ? "-reference" : ""}`;
    byGroup.set(key, [...(byGroup.get(key) ?? []), pm]);
  }
  const label = (id: string): string => results.valuation.parts.find((p) => p.id === id)?.label ?? id;
  const self = results.ticker.toUpperCase().replace(".", "-");
  return [...byGroup.entries()].map(([id, readings]) => {
    const { reading } = readings[0]!;
    const g = reading.group;
    const reference = readings.every((r) => r.reference);
    const saved = new Map(reading.values.map((x) => [x.ticker, x]));
    const rows: SheetRow[] = [{ key: "section-peers", label: g.label }];
    for (const ticker of g.tickers) {
      if (g.leaveOut && ticker === self) {
        rows.push({ key: ticker, label: ticker, logo: { ticker, name: ticker }, cells: [wordsCell("Left out", `${ticker}'s own price does not set its own value: it is left out of the median.`), null] });
        continue;
      }
      const left = reading.leftOut.find((l) => l.ticker === ticker);
      if (left) {
        rows.push({ key: ticker, label: ticker, logo: { ticker, name: ticker }, cells: [wordsCell("Left out", `${left.why}.`), null] });
        continue;
      }
      if (g.excluded?.[ticker]) continue;
      const x = saved.get(ticker);
      const from = benchmarks?.[ticker]?.from?.[g.figure];
      const fileWords = from ? FILE_WORDS[from.file] ?? from.file : "the app's saved figures";
      const caveat = x?.caveat;
      rows.push({
        key: ticker,
        label: caveat ? `${ticker}: ${caveat.split(":")[0]}` : ticker,
        logo: { ticker, name: ticker },
        cells: x
          ? [
              { value: x.value, kind: "multiple", decimals: 2, source: { kind: "model", formula: `${ticker}'s ${g.figureLabel} (${FIGURE_FORMULA[g.figure] ?? g.figureLabel}), from its filings at its saved share price${x.priceAsOf ? ` of ${longDate(x.priceAsOf)}` : ""}; read from ${fileWords}.${caveat ? ` It ${caveat.replace(/^an /, "is an ")}.` : ""}` } },
              textCell(x.priceAsOf ? longDate(x.priceAsOf) : "Not dated", x.priceAsOf ? `The saved share price ${ticker}'s ${g.figureLabel} is measured at, ${longDate(x.priceAsOf)}.` : `${ticker}'s saved figure carries no price date.`),
            ]
          : [{ value: null, kind: "multiple", source: { kind: "missing", reason: `No saved ${g.figureLabel} for ${ticker}: it is left out of the median.` } }, null],
      });
    }
    // Peers the group names and leaves out, each with why, its saved figure in the reason.
    for (const ticker of Object.keys(g.excluded ?? {})) {
      const left = reading.leftOut.find((l) => l.ticker === ticker);
      if (left) rows.push({ key: ticker, label: `${ticker} (left out)`, logo: { ticker, name: ticker }, cells: [wordsCell("Left out", `${left.why}.`), null] });
    }
    const used = readings.map((r) => r.used).filter(finite);
    const usedSame = used.length > 0 && used.every((u) => Math.abs(u - used[0]!) < 1e-9);
    const parts = readings.map((r) => label(r.partId));
    // Fewer than the group's minimum, shown beside the multiple in use: the peers' figures as a range, with no median.
    if (reference && reading.median === null && reading.range && g.leaveOut) {
      const r = reading.range;
      const listed = reading.values.map((x) => x.ticker).join(", ");
      // An end that carries more than the fee business says so beside it, as the peer's own row does.
      const endNote = (value: number): string => {
        const at = reading.values.find((x) => x.value === value);
        return at?.caveat ? ` (${at.ticker}: ${at.caveat.split(":")[0]})` : "";
      };
      rows.push(
        { key: "low", label: `Lowest${endNote(r.low)}`, style: "total", cells: [modelCell(r.low, "multiple", `The lowest ${g.figureLabel} of ${listed}.`, 2), null] },
        { key: "high", label: `Highest${endNote(r.high)}`, style: "total", cells: [modelCell(r.high, "multiple", `The highest ${g.figureLabel} of ${listed}.`, 2), null] },
        { key: "spread", label: "Spread", cells: [modelCell(r.spread, "percent", "Highest ÷ lowest − 1: how far apart they are.", 0), null] },
      );
      return {
        id: `parts-comps-benchmark-${id}`,
        title:
          reading.values.length > 1
            ? `Beside it, not used: ${g.label.toLowerCase()}' ${g.figureLabel}s, ${rangeEnd(reading, r.low)} to ${rangeEnd(reading, r.high)}, a spread of ${(r.spread * 100).toFixed(0)}%, fewer than ${g.minimum}`
            : `Beside it, not used: one other ${g.figureLabel}, ${rangeEnd(reading, r.low)}, fewer than ${g.minimum}`,
        description: `${g.why} Fewer than ${g.minimum} have one, so no median is taken: ${parts.join(", ")} ${parts.length === 1 ? "is" : "are"} valued on the figure above, and these are shown as a range.`,
        rows,
        columns: BENCHMARK_COLUMNS(g.figureLabel),
        parts,
      };
    }
    rows.push({
      key: "median",
      label: `Median of the ${reading.values.length} with a figure`,
      style: "total",
      cells: [modelCell(reading.median, "multiple", `The median ${g.figureLabel} of ${reading.values.map((x) => x.ticker).join(", ")}.`, 2, undefined, `Fewer than ${g.minimum} ${g.label.toLowerCase()} have a saved ${g.figureLabel}: no median is taken.`), null],
    });
    if (reading.withExcluded) {
      const back = reading.withExcluded.values.map((x) => x.ticker);
      rows.push({
        key: "medianWithExcluded",
        label: `Median with ${back.join(" and ")} (not used)`,
        style: "indent",
        cells: [modelCell(reading.withExcluded.median, "multiple", `The median ${g.figureLabel} of ${[...reading.values.map((x) => x.ticker), ...back].join(", ")}: what leaving ${back.join(" and ")} out moves.`, 2), null],
      });
    }
    const lq = readings.find((r) => r.atLowerQuartile)?.atLowerQuartile;
    if (reading.lowerQuartile !== null && g.lowerQuartileBeside) {
      rows.push({
        key: "lowerQuartile",
        label: "Lower quartile (beside the median, not used)",
        style: "indent",
        cells: [modelCell(reading.lowerQuartile, "multiple", `The lower quartile ${g.figureLabel} of ${reading.values.map((x) => x.ticker).join(", ")} (QUARTILE.INC): a quarter are at or below it.`, 2), null],
      });
      if (lq) {
        rows.push(
          { key: "perShareAtLowerQuartile", label: "Value per share at the lower quartile", style: "indent", cells: [modelCell(lq.perShare, "perShare", `The sum of the parts with ${parts.join(", ")} on ${lq.multiple.toFixed(2)}x, every other setting as it is.`), null] },
          { key: "perShareInUse", label: "Value per share on the multiple in use", style: "indent", cells: [modelCell(lq.inUse, "perShare", "The sum of the parts on the settings in use."), null] },
        );
      }
    }
    if (g.scale !== 1) {
      rows.push({ key: "scale", label: "Scaled for the part", style: "indent", cells: [{ value: g.scale, kind: "multiple", decimals: 1, source: { kind: "model", formula: g.why } }, null] });
    }
    rows.push({
      key: "default",
      label: reference ? "For reference, not used" : "Starting multiple",
      cells: [modelCell(reading.multiple, "multiple", `${reading.basis}.${reference ? " Shown beside the multiple in use; not used." : ""}`, 2, undefined, `${reading.basis}: no multiple can be set from them.`), null],
    });
    if (reference) {
      return {
        id: `parts-comps-benchmark-${id}`,
        title:
          reading.multiple !== null
            ? `For reference, ${reading.multiple.toFixed(2)}x: ${g.scale !== 1 ? `${g.scale} times ` : ""}the median ${g.figureLabel} of ${reading.values.length} ${g.label.toLowerCase()} (this version's default), not used`
            : `For reference: fewer than ${g.minimum} ${g.label.toLowerCase()} have a saved ${g.figureLabel}`,
        description: `${g.why} Shown beside the multiple ${parts.join(", ")} ${parts.length === 1 ? "is" : "are"} valued on.`,
        rows,
        columns: BENCHMARK_COLUMNS(g.figureLabel),
        parts,
      };
    }
    rows.push({
      key: "used",
      label: usedSame || used.length <= 1 ? "Multiple in use" : "Multiples in use (they differ by part)",
      style: "total",
      cells: [
        usedSame
          ? { value: used[0]!, kind: "multiple", decimals: 2, source: { kind: "input", basis: `A setting on the Sum of the parts tab, for ${readings.map((r) => label(r.partId)).join(", ")}.${reading.multiple !== null && Math.abs(used[0]! - reading.multiple) > 1e-9 ? ` You have changed it from the starting ${reading.multiple.toFixed(2)}x.` : ""}` } }
          : used.length
            ? wordsCell(readings.map((r) => `${label(r.partId)} ${finite(r.used) ? `${r.used.toFixed(2)}x` : "none"}`).join("; "), "Each part's multiple is a setting on the Sum of the parts tab.")
            : { value: null, kind: "multiple", source: { kind: "missing", reason: "No multiple is set for these parts: enter one on the Sum of the parts tab." } },
        null,
      ],
    });
    // An owned insurer on the life insurers' median: what 0.1x of the multiple moves the value, in dollars a share, and that the
    // median is theirs, not an estimate of the insurer's own multiple (parts round 4).
    const insurers = results.valuation.parts.filter((p) => p.method === "insurer" && p.included && readings.some((r) => r.partId === p.id) && p.metric);
    const shares = results.valuation.bridge.shares;
    const step = insurers.length && finite(shares) && shares > 0 ? (insurers.reduce((sum, p) => sum + p.metric!.value, 0) * 0.1) / shares : null;
    if (step !== null) {
      rows.push({
        key: "perTenth",
        label: "Each 0.1x of the multiple, a share",
        cells: [
          modelCell(
            step,
            "perShare",
            `0.1 × ${insurers.map((p) => `${p.label}'s ${p.metricLabel.toLowerCase()}`).join(" + ")} ÷ the shares the value is spread over: what each 0.1x of the multiple moves the value.`,
          ),
          null,
        ],
      });
    }
    const byValue = [...reading.values].sort((a, b) => a.value - b.value);
    const end = (x: { ticker: string; value: number } | undefined): string => (x ? `${rangeEnd(reading, x.value)} (${x.ticker})` : "");
    const names = insurers.map((p) => /\(([^)]+)\)/.exec(p.label)?.[1] ?? p.label).join(" or ");
    const stepWords = step !== null ? `, and each 0.1x moves the value ${perShare(step)} a share` : "";
    const insurerWords =
      insurers.length && reading.multiple !== null && byValue.length
        ? ` The life insurers' median, not an estimate of ${names}'s own multiple: they range from ${end(byValue[0])} to ${end(byValue.at(-1))}${stepWords}.`
        : "";
    const title =
      reading.multiple !== null
        ? `${parts.length === 1 ? parts[0] : `${parts.length} parts`} on ${reading.multiple.toFixed(2)}x: ${g.scale !== 1 ? `${g.scale} times ` : ""}the median ${g.figureLabel} of ${reading.values.length} ${g.label.toLowerCase()}`
        : `Fewer than ${g.minimum} ${g.label.toLowerCase()} have a saved ${g.figureLabel}, so ${parts.length === 1 ? parts[0] : "these parts"} ${parts.length === 1 ? "has" : "have"} no peer multiple`;
    const leftWords = Object.keys(g.excluded ?? {}).length ? ` ${reading.leftOut.filter((l) => g.excluded?.[l.ticker]).map((l) => `${l.why}.`).join(" ")}` : "";
    const lqWords =
      lq && finite(lq.perShare) && finite(lq.inUse)
        ? ` At their lower quartile, ${lq.multiple.toFixed(2)}x, the value would be ${perShare(lq.perShare)} a share, against ${perShare(lq.inUse)} on the multiple in use.`
        : "";
    const description = `${g.why} Valued on it: ${parts.join(", ")}.${insurerWords}${leftWords}${lqWords}`;
    return { id: `parts-comps-benchmark-${id}`, title, description, rows, columns: BENCHMARK_COLUMNS(g.figureLabel), parts };
  });
}

// ── Comps: the company's own multiples against the other managers ────────────

export const PEER_COLUMNS: SheetColumn[] = [
  { key: "price", label: "Price" },
  { key: "priceToFre", label: "P / FRE" },
  { key: "priceEarnings", label: "P / E" },
  { key: "priceToBook", label: "P / B" },
  { key: "dividendYield", label: "Yield" },
  { key: "roe", label: "ROE" },
];

/** The peer table's columns for a family: a holding company has no fee-related earnings, so no P / FRE column. */
export const peerColumnKeys = (family: PartsFamily): string[] => PEER_COLUMNS.map((column) => column.key).filter((key) => family === "altManager" || key !== "priceToFre");

/** The peer table with only a family's columns, each row's cells to match. */
export function peerTableFor(family: PartsFamily, rows: SheetRow[]): { columns: SheetColumn[]; rows: SheetRow[] } {
  const keys = peerColumnKeys(family);
  const keep = PEER_COLUMNS.map((column, i) => (keys.includes(column.key) ? i : -1)).filter((i) => i >= 0);
  return { columns: keep.map((i) => PEER_COLUMNS[i]!), rows: rows.map((row) => (row.cells ? { ...row, cells: keep.map((i) => row.cells![i] ?? null) } : row)) };
}

/** A peer group longer than this opens on its first PEERS_SHOWN peers, the rest a tap away (Berkshire's 25 utilities). */
export const PEERS_FOLDED_ABOVE = 10;
export const PEERS_SHOWN = 8;

/** A benchmark table's rows with only its first PEERS_SHOWN peers (rows with a logo) where it has more than PEERS_FOLDED_ABOVE; the summary rows stay. */
export function foldedPeers(rows: SheetRow[]): { rows: SheetRow[]; hidden: number } {
  const peers = rows.filter((row) => row.logo);
  if (peers.length <= PEERS_FOLDED_ABOVE) return { rows, hidden: 0 };
  const shown = new Set(peers.slice(0, PEERS_SHOWN).map((row) => row.key));
  return { rows: rows.filter((row) => !row.logo || shown.has(row.key)), hidden: peers.length - PEERS_SHOWN };
}

const PEER_FORMULA: Record<string, string> = {
  priceToFre: "Share price ÷ fee-related earnings per share (over shares and exchangeable units)",
  priceEarnings: "Share price ÷ earnings per share (diluted as filed, else net income to common ÷ the common shares)",
  priceToBook: "Share price ÷ book value per share (stockholders' equity ÷ the company's own common shares, without units exchangeable for them)",
  dividendYield: "Dividends declared per share ÷ share price",
  roe: "Net income to common ÷ stockholders' equity, latest twelve months",
};
const PEER_KIND: Record<string, FigureKind> = { priceToFre: "multiple", priceEarnings: "multiple", priceToBook: "multiple", dividendYield: "percent", roe: "percent" };
const PEER_DECIMALS: Record<string, number> = { priceToFre: 1, priceEarnings: 1, priceToBook: 2, dividendYield: 2, roe: 1 };

function peerCells(figures: Record<string, number | null>, price: number | null, priceFrom: FigureSource, whose: string, formulas: Record<string, string> = {}): SheetCell[] {
  return PEER_COLUMNS.map((column): SheetCell => {
    if (column.key === "price") return finite(price) ? { value: price, kind: "usdPerShare", source: priceFrom } : { value: null, kind: "usdPerShare", source: { kind: "missing", reason: `No saved share price for ${whose}.` } };
    const value = figures[column.key] ?? null;
    const driver = column.key === "roe";
    const formula = `${formulas[column.key] ?? PEER_FORMULA[column.key]}, from ${whose}'s filings${driver ? "" : " at the share price in this row"}.`;
    const missing = `Not available for ${whose}: ${PEER_FORMULA[column.key]!.charAt(0).toLowerCase()}${PEER_FORMULA[column.key]!.slice(1)} cannot be computed from its filings${driver ? "" : " at its price"}.`;
    return driver ? derivedCell(value, PEER_KIND[column.key]!, formula, PEER_DECIMALS[column.key], undefined, missing) : modelCell(value, PEER_KIND[column.key]!, formula, PEER_DECIMALS[column.key], undefined, missing);
  });
}

/** The company's own P/E formula: how its earnings per share were found. */
const ownFormulas = (results: PartsResults): Record<string, string> =>
  results.own.earningsPerShareBasis ? { priceEarnings: `Share price ÷ earnings per share: ${results.own.earningsPerShareBasis.charAt(0).toLowerCase()}${results.own.earningsPerShareBasis.slice(1)}` } : {};

/** The company's own row, each peer's (the other managers in use, with their saved prices), and the peers' median. */
/** The peer table's unit: prices in dollars a share, the rest multiples and percentages. */
export const PEER_UNIT = "$ per share; multiples";

/** A peer's figure read with care: a multiple above 50x, or a negative return on equity. */
const OUTLIER_MULTIPLE = 50;
const isOutlier = (key: string, value: number | null | undefined): boolean =>
  finite(value) && (PEER_KIND[key] === "multiple" ? value > OUTLIER_MULTIPLE : key === "roe" ? value < 0 : false);

/**
 * The peer table's notes, one per peer figure read with care (a multiple above 50x, a negative return), numbered in the
 * table's order; each peer's row carries its marks (peerTableRows). Where a column has two figures, its median is their
 * mean, which one outlier sets.
 */
export function peerOutlierNotes(results: PartsResults): { mark: string; text: string; ticker: string }[] {
  const peers = results.crossCheck.peers;
  const notes: { mark: string; text: string; ticker: string }[] = [];
  for (const peer of peers) {
    for (const column of PEER_COLUMNS) {
      const value = peer.figures[column.key];
      if (!isOutlier(column.key, value)) continue;
      const count = peers.filter((p) => finite(p.figures[column.key])).length;
      const figure = PEER_KIND[column.key] === "multiple" ? `${value!.toFixed(1)}x` : `${(value! * 100).toFixed(1)}%`;
      const what = PEER_KIND[column.key] === "multiple" ? `is above ${OUTLIER_MULTIPLE}x` : "is negative";
      notes.push({
        mark: String(notes.length + 1),
        ticker: peer.ticker,
        text: `${peer.ticker}'s ${column.label}, ${figure}, ${what}: read the median with it in mind${count === 2 ? " (with two figures, the median is their mean)" : ""}.`,
      });
    }
  }
  return notes;
}

export function peerTableRows(results: PartsResults, peerFigures: Record<string, KindPeerFigures>, name: string, quote: MarketQuote | null): SheetRow[] {
  const ownPrice: FigureSource = quote ? priceSource(quote) : { kind: "missing", reason: "No share price." };
  const saved = new Map(Object.values(peerFigures).map((peer) => [peer.ticker.toUpperCase(), peer]));
  const peers = results.crossCheck.peers;
  const outliers = peerOutlierNotes(results);
  const rows: SheetRow[] = [{ key: "own", label: `${name} (valued here)`, style: "total", logo: { ticker: results.ticker, name }, cells: peerCells(results.crossCheck.own, results.price, ownPrice, name, ownFormulas(results)) }];
  for (const peer of peers) {
    const s = saved.get(peer.ticker.toUpperCase());
    const source: FigureSource = { kind: "market", source: "the app's saved prices", asOf: s?.priceAsOf ?? "" };
    const marks = outliers.filter((note) => note.ticker === peer.ticker).map((note) => note.mark);
    rows.push({ key: peer.ticker, label: `${peer.name} (${peer.ticker})`, logo: { ticker: peer.ticker, name: peer.name }, ...(marks.length ? { marks } : {}), cells: peerCells(peer.figures, s?.price ?? null, source, peer.ticker) });
  }
  if (peers.length) {
    // Each column's median is over the peers with that figure, so the count is by column (two P/Es where three peers).
    const count = (id: string): number => peers.filter((peer) => finite(peer.figures[id])).length;
    const med = (id: string): number | null => median(peers.map((peer) => peer.figures[id]).filter(finite));
    rows.push(
      {
        key: "median",
        label: "Peers' median",
        style: "total",
        cells: PEER_COLUMNS.map((column) =>
          column.key === "price"
            ? null
            : modelCell(
                med(column.key),
                PEER_KIND[column.key]!,
                `The median of the ${count(column.key)} peers' ${PEER_FORMULA[column.key]!.split(" ÷ ")[0]!.toLowerCase()} figures above${count(column.key) === 2 ? " (with two, their mean)" : ""}.`,
                PEER_DECIMALS[column.key],
                undefined,
                "No peer has this figure.",
              ),
        ),
      },
      {
        key: "count",
        label: "Peers with the figure",
        cells: PEER_COLUMNS.map((column) => (column.key === "price" ? null : modelCell(count(column.key), "number", `The peers above with a ${column.label} figure.`, 0))),
      },
    );
  }
  return rows;
}

export const IMPLIED_COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Mid" },
  { key: "high", label: "High" },
];

const BASE_WORDS: Record<string, string> = { priceToFre: "fee-related earnings per share", priceEarnings: "earnings per share", priceToBook: "book value per share" };

/** The cross-check's one numbered note: whose prices pay for an owned insurer too (crossCheck.insurers), or none. */
export const crossCheckNotes = (results: PartsResults): { mark: string; text: string }[] => (results.crossCheck.insurers ? [{ mark: "1", text: results.crossCheck.insurers }] : []);

/** The cross-check: the peers' quartiles of the multiple applied to the company's own figure, beside the sum of the parts. */
export function crossCheckRows(results: PartsResults): SheetRow[] {
  const c = results.crossCheck;
  const r = c.range;
  const rows: SheetRow[] = [];
  if (r && c.method) {
    const what = `the ${r.statistics.count} peers' ${c.label}`;
    const base = BASE_WORDS[c.method] ?? "the company's figure";
    rows.push(
      { key: "section-cross", label: `${c.label} of the other managers`, ...(c.insurers ? { marks: ["1"] } : {}) },
      {
        key: "multiple",
        label: `${c.label}: quartiles`,
        cells: [modelCell(r.statistics.lowerQuartile, "multiple", `Lower quartile of ${what}.`, 1), modelCell(r.statistics.median, "multiple", `Median of ${what}.`, 1), modelCell(r.statistics.upperQuartile, "multiple", `Upper quartile of ${what}.`, 1)],
      },
      {
        key: "value",
        label: "Value per share",
        style: "total",
        cells: [modelCell(r.low, "perShare", `Lower quartile × ${base} of ${perShare(r.base)}.`), modelCell(r.mid, "perShare", `Median × ${base} of ${perShare(r.base)}.`), modelCell(r.high, "perShare", `Upper quartile × ${base} of ${perShare(r.base)}.`)],
      },
    );
  }
  rows.push(
    { key: "section-parts", label: "Against the sum of the parts" },
    {
      key: "sotp",
      label: "Sum of the parts, per share",
      cells: [
        modelCell(results.headline.low, "perShare", "The low end of the sum of the parts: the grid one step in from its edges."),
        modelCell(results.headline.perShare, "perShare", "The sum of the parts on the settings in use."),
        modelCell(results.headline.high, "perShare", "The high end of the sum of the parts."),
      ],
    },
  );
  const own = c.method ? (c.own[c.method] ?? null) : null;
  rows.push({
    key: "own",
    label: `${c.label} at the share price`,
    cells: [null, modelCell(own, "multiple", `${PEER_FORMULA[c.method ?? "priceToFre"]}, at the share price.`, c.method === "priceToBook" ? 2 : 1, undefined, c.method === "priceToBook" ? "Book value per share cannot be found: no share count is filed for this company." : "The company's figure or its share price is not available."), null],
  });
  return rows;
}

// ── Precedents ───────────────────────────────────────────────────────────────

export const DEAL_COLUMNS: SheetColumn[] = [
  { key: "announced", label: "Announced", text: true },
  { key: "acquirer", label: "Acquirer", text: true },
  { key: "equityValue", label: "Deal value" },
  { key: "percentOfAum", label: "EV / AUM" },
  { key: "evEbitda", label: "EV / EBITDA" },
  { key: "priceEarnings", label: "P / E" },
];

/**
 * The parts kind's deals for one family of company, newest first. A deal names the family it is a reference for; with no
 * family given, every parts deal is returned. A conglomerate has no deals, so its tab keeps the honest empty state.
 */
export const partsDeals = (deals: KindDeal[], family?: "altManager" | "conglomerate"): KindDeal[] =>
  [...deals].filter((deal) => deal.kind === "parts" && (family === undefined || deal.partsFamily === family)).sort((a, b) => b.announced.localeCompare(a.announced));

const DEAL_METRIC: Record<string, { kind: FigureKind; decimals: number; label: string }> = {
  percentOfAum: { kind: "percent", decimals: 1, label: "Enterprise value as a percent of assets under management" },
  evEbitda: { kind: "multiple", decimals: 1, label: "Enterprise value to EBITDA" },
  priceEarnings: { kind: "multiple", decimals: 1, label: "Price to earnings" },
};

/** The filing a deal's figure is read from, with the adviser's words. */
export function dealSource(deal: KindDeal, metric: string): FigureSource {
  const quote = deal.quotes.find((q) => q.metric === metric);
  return {
    kind: "reported",
    tag: `proxy:${DEAL_METRIC[metric]?.label ?? metric}`,
    form: deal.filing.form,
    filed: deal.filing.filed,
    accession: deal.filing.accession,
    url: deal.filing.url,
    end: deal.announced,
    note: quote ? `is the financial adviser's figure in the merger filing, not an XBRL tag. The filing says: “${quote.words}”` : "is the financial adviser's figure in the merger filing, not an XBRL tag",
  };
}

/** One row per manager deal, newest first, each figure opening the merger filing it is read from. */
export function dealRows(deals: KindDeal[], family?: "altManager" | "conglomerate"): SheetRow[] {
  return partsDeals(deals, family).map((deal) => {
    const metric = (id: string): SheetCell => {
      const value = deal.multiples[id];
      const spec = DEAL_METRIC[id]!;
      return finite(value)
        ? { value, kind: spec.kind, decimals: spec.decimals, source: dealSource(deal, id) }
        : { value: null, kind: spec.kind, source: { kind: "missing", reason: `The adviser's analysis in the ${deal.filing.form} does not state a ${spec.label.toLowerCase()} for this deal.` } };
    };
    return {
      key: deal.id,
      label: deal.target,
      logo: { ticker: deal.targetTicker ?? "", name: deal.target },
      cells: [
        textCell(longDate(deal.announced), `Announced ${longDate(deal.announced)}, as the ${deal.filing.form} states.`),
        textCell(deal.acquirer, `Acquired by ${deal.acquirer}, as the ${deal.filing.form} states.`),
        finite(deal.equityValue)
          ? { value: deal.equityValue / MILLION, kind: "millions", source: deal.equityValueDerived ? { kind: "derived", formula: `The per-share price in the ${deal.filing.form} × the target's shares.` } : dealSource(deal, "equityValue") }
          : { value: null, kind: "millions", source: { kind: "missing", reason: "The filing states no aggregate value." } },
        metric("percentOfAum"),
        metric("evEbitda"),
        metric("priceEarnings"),
      ],
    };
  });
}

// ── Memo ─────────────────────────────────────────────────────────────────────

export const MEMO_COLUMN: SheetColumn[] = [{ key: "value", label: "Figure" }];

/**
 * The longest fact the figure column holds: "$527.98 ($487.83 to $568.13)" fits beside its label on a 390px phone. A
 * longer fact is a sentence (how a part is valued, a peer multiple's basis, the cross-check), and a sentence is not set in
 * a table of figures: it is given in words beneath it, as the insurer's memo does.
 */
export const MEMO_FIGURE_LENGTH = 30;

/** A memo fact with its place: keyed by its group and its index in that group, as the table's rows are. */
export interface MemoFactAt {
  key: string;
  group: string;
  label: string;
  value: string;
  source: FigureSource;
}

/** A fact that is a figure (it starts with one and is short), as against a sentence given in words. */
export const isMemoFigure = (fact: KindMemoFact): boolean => fact.value.length <= MEMO_FIGURE_LENGTH && /^[-−($\d]/.test(fact.value);

/** Each fact keyed by its group and its index in the group, with its source; a fact with no source is a setting or an entry. */
function memoFactsAt(facts: KindMemoFact[]): MemoFactAt[] {
  const seen = new Map<string, number>();
  return facts.map((fact) => {
    const i = seen.get(fact.group) ?? 0;
    seen.set(fact.group, i + 1);
    const source: FigureSource =
      fact.source ?? (fact.group === "Assumptions" ? { kind: "input", basis: `${fact.label}: a setting on the Sum of the parts tab.` } : { kind: "entry", note: `${fact.label}, as the model states it.` });
    return { key: `${fact.group}-${i}`, group: fact.group, label: fact.label, value: fact.value, source };
  });
}

/** The spec's memo facts that are figures, a band for each group in the order they first appear. */
export function memoRows(facts: KindMemoFact[]): SheetRow[] {
  const placed = memoFactsAt(facts).filter((_, i) => isMemoFigure(facts[i]!));
  const groups: string[] = [];
  for (const fact of placed) if (!groups.includes(fact.group)) groups.push(fact.group);
  const rows: SheetRow[] = [];
  for (const group of groups) {
    rows.push({ key: `band-${group}`, label: group });
    for (const fact of placed.filter((f) => f.group === group)) rows.push({ key: fact.key, label: fact.label, cells: [{ value: null, kind: "number", display: fact.value, source: fact.source }] });
  }
  return rows;
}

/** The facts that are sentences, in the order given: set left as words beneath the table, each opening its source. */
export function memoWords(facts: KindMemoFact[]): MemoFactAt[] {
  return memoFactsAt(facts).filter((_, i) => !isMemoFigure(facts[i]!));
}

export const CHECK_COLUMN: SheetColumn[] = [{ key: "result", label: "Result", text: true }];

const CHECK_LABEL: Record<string, string> = {
  valueToPrice: "Value against the price",
  partsValued: "Every part is valued",
  segmentsReconcile: "Segments add to the note's total",
  shares: "Shares to spread the value over",
  partsSumToBridge: "The parts add to the bridge",
};

/** The output checks on the value, failed first, each with what it found. */
export function checkRows(checks: KindCheck[]): SheetRow[] {
  return [...checks]
    .sort((a, b) => Number(a.ok) - Number(b.ok))
    .map((check) => ({
      key: check.id,
      label: CHECK_LABEL[check.id] ?? check.id,
      cells: [{ value: null, kind: "number" as const, text: check.ok ? "Passes" : "For review", source: { kind: "entry" as const, note: check.message } }],
    }));
}

/** A market section for the overview's figures: the price and what the market pays for the company's own figures. */
export function marketRows(results: PartsResults, quote: MarketQuote | null): SheetRow[] {
  if (!quote) return [];
  const own = results.crossCheck.own;
  return [
    { key: "section-market", label: quote.manual ? "At the share price entered" : `Market, ${longDate(quote.asOf)}` },
    { key: "price", label: "Share price", cells: [marketCell(quote.price, quote), null, null] },
    { key: "marketValue", label: "Equity market value", cells: [modelCell(m(results.marketValue), "millions", "Share price × the shares the value is spread over (with exchangeable units).", 0, undefined, "No share count is filed."), null, null] },
    ...(results.family === "altManager"
      ? [{ key: "priceToFre", label: "Price to fee-related earnings", cells: [modelCell(own.priceToFre, "multiple", `${PEER_FORMULA.priceToFre}.`, 1), null, null] } satisfies SheetRow]
      : []),
    { key: "priceEarnings", label: "Price to earnings", cells: [modelCell(own.priceEarnings, "multiple", `${ownFormulas(results).priceEarnings ?? PEER_FORMULA.priceEarnings}.`, 1, undefined, "Earnings per share are not positive or not filed for the latest twelve months."), null, null] },
    { key: "priceToBook", label: "Price to book", cells: [modelCell(own.priceToBook, "multiple", `${PEER_FORMULA.priceToBook}.`, 2, undefined, "Book value per share cannot be found: no share count is filed for this company."), null, null] },
  ];
}
