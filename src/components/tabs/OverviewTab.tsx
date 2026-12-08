"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetCell, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import type { SourcedValue } from "@/data/model";
import { buildFootballField, METHOD_LABEL, METHOD_ORDER, type MissingRange, type ValuationMethod, type ValuationRange } from "@/engines/football/engine";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { percent, perShare, priceAttribution, type FigureKind } from "@/workspace/format";
import { ENTERED_PRICE_NOTE, NO_PRICE_NOTE, SPONSOR_RETURN_BAND, type WorkspaceResults } from "@/workspace/model";
import { relativeRanges } from "@/workspace/relative";
import { CASE_LABEL } from "@/workspace/tables/dcf";
import { sponsorPriceRows } from "@/workspace/tables/lbo";
import { relativeSummaryTable } from "@/workspace/tables/relative";
import { estimateNote, figureSource, periodLabel } from "@/workspace/tables/statements";

const MILLION = 1_000_000;

const computed = (value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number): SheetCell => {
  const available = typeof value === "number" && Number.isFinite(value);
  return {
    value: available ? value : null,
    kind,
    decimals,
    source: available ? { kind: "model", formula } : { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` },
  };
};

function methodRows(results: WorkspaceResults): SheetRow[] {
  const each = (pick: (c: (typeof VALUATION_CASES)[number]) => SheetCell): SheetCell[] => VALUATION_CASES.map(pick);
  return [
    { key: "section-dcf", label: "Discounted cash flow" },
    { key: "dcfPerShare", label: "Value per share", style: "total", cells: each((c) => computed(results.dcf[c].impliedSharePrice, "perShare", "Equity value ÷ diluted shares. See the DCF tab.")) },
    { key: "dcfEv", label: "Enterprise value ($ millions)", cells: each((c) => computed(results.dcf[c].enterpriseValue, "millions", "Present value of projected cash flows + present value of terminal value.")) },
    { key: "dcfMultiple", label: "Implied EV / next-year EBITDA", cells: each((c) => computed(results.dcf[c].impliedMultiples.evToNtmEbitda, "multiple", "Enterprise value ÷ first projected year's EBITDA.")) },
    { key: "section-lbo", label: "Leveraged buyout, on the terms in the LBO tab" },
    {
      key: "lboIrr",
      label: "Sponsor internal rate of return",
      style: "total",
      cells: each((c) => {
        const result = results.lbo[c];
        return computed(result.ok ? result.output.returns.grossIrr : null, "percent", "The yearly return on the sponsor's equity. See the LBO tab.");
      }),
    },
    {
      key: "lboMoic",
      label: "Multiple of money",
      cells: each((c) => {
        const result = results.lbo[c];
        return computed(result.ok ? result.output.returns.grossMoic : null, "multiple", "Sponsor proceeds ÷ sponsor equity invested.", 2);
      }),
    },
    ...sponsorPriceRows(results),
  ];
}

/** Clicks the cell a chart bar stands for, so the bar's figure is selected like any other. */
const selectCell = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

export function OverviewTab({ onOpen }: { onOpen: (view: string) => void }) {
  const { company, quote, results, previousResults, notes, fieldNotes, unsupportedIndustry, sources, comps, precedents, previousComps, previousPrecedents } =
    useWorkspace();
  const deals = useWorkspaceState((state) => state.inputs.deals);
  const previousDeals = useWorkspaceState((state) => state.previous?.deals ?? null);
  // Methods the reader has taken off the chart. A view of the chart, not part of the model.
  const [hidden, setHidden] = useState<ValuationMethod[]>([]);
  const name = company.identity.name;
  const caveats = useMemo(() => caveatsFor(company, fieldNotes), [company, fieldNotes]);

  // ── Value per share by method ─────────────────────────────────────────────
  const base = results.dcf.base.impliedSharePrice;
  const dcfWorks = results.dcf.base.projectedFinancials.length > 0 && Number.isFinite(base);
  const sponsor = results.sponsorPrice.base;

  const field = useMemo(() => {
    const ranges: ValuationRange[] = [];
    const missing: MissingRange[] = [];
    if (quote && quote.yearLow !== null && quote.yearHigh !== null) {
      ranges.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow, mid: null, high: quote.yearHigh });
    }
    if (dcfWorks) {
      ranges.push({
        id: "dcf",
        method: "dcf",
        label: METHOD_LABEL.dcf,
        basis: "Downside to upside case",
        low: results.dcf.downside.impliedSharePrice,
        mid: base,
        high: results.dcf.upside.impliedSharePrice,
      });
    } else {
      missing.push({ id: "dcf", method: "dcf", label: METHOD_LABEL.dcf, reason: "It cannot be computed on the current assumptions." });
    }
    if (sponsor.reason === null && sponsor.atDemandingReturn !== null && sponsor.atMinimumReturn !== null) {
      ranges.push({
        id: "lbo",
        method: "lbo",
        label: METHOD_LABEL.lbo,
        basis: `What a sponsor can pay for a ${percent(SPONSOR_RETURN_BAND.demanding, 0)} to ${percent(SPONSOR_RETURN_BAND.minimum, 0)} return`,
        low: sponsor.atDemandingReturn,
        mid: null,
        high: sponsor.atMinimumReturn,
      });
    } else {
      missing.push({ id: "lbo", method: "lbo", label: METHOD_LABEL.lbo, reason: sponsor.reason ?? "No price reaches the target return." });
    }
    const relative = relativeRanges(comps, precedents, deals);
    return buildFootballField({ ranges: [...ranges, ...relative.ranges], missing: [...missing, ...relative.missing], sharePrice: quote?.price ?? null });
  }, [quote, dcfWorks, base, results.dcf.downside.impliedSharePrice, results.dcf.upside.impliedSharePrice, sponsor, comps, precedents, deals]);

  // The chart is drawn from the methods left switched on; its axis is refitted to them.
  const onChart = METHOD_ORDER.filter((method) => field.ranges.some((range) => range.method === method));
  const shownField = useMemo(
    () => buildFootballField({ ranges: field.ranges.filter((range) => !hidden.includes(range.method)), sharePrice: field.sharePrice }),
    [field, hidden],
  );

  const CELL_BEHIND: Record<string, string> = {
    market: "overview-figures/yearHigh/period",
    dcf: "overview-methods/dcfPerShare/base",
    lbo: "overview-methods/payAtMinimum/base",
  };
  // Every bar has its figure in a table below, and selects it: the chart never stands in for the table.
  const cellBehind = (range: ValuationRange): string | undefined =>
    CELL_BEHIND[range.id] ?? (range.method === "comps" || range.method === "precedents" ? `overview-relative/${range.id}/mid` : undefined);
  const chartRows: RangeRow[] = shownField.ranges.map((range) => ({
    key: range.id,
    label: range.label,
    basis: range.basis,
    low: range.low,
    high: range.high,
    ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? "Base case" : "Median" } : {}),
    context: range.method === "market",
    sample: range.illustrative,
    onSelect: cellBehind(range) ? selectCell(cellBehind(range)!) : undefined,
  }));

  const relative = useMemo(() => relativeSummaryTable(comps.result, precedents, deals), [comps, precedents, deals]);
  const previousRelative = useMemo(
    () => (previousComps && previousPrecedents && previousDeals ? relativeSummaryTable(previousComps.result, previousPrecedents, previousDeals) : null),
    [previousComps, previousPrecedents, previousDeals],
  );

  const dcfRange = field.ranges.find((range) => range.id === "dcf");
  const lboRange = field.ranges.find((range) => range.id === "lbo");
  const against = quote ? `, against ${perShare(quote.price)} ${quote.manual ? "entered as the share price" : "in the market"}` : "";
  // With more than two methods on the chart the title speaks for all of them. Sample bars are not methods.
  const weighed = shownField.ranges.filter((range) => range.method !== "market" && !range.illustrative);
  const methodCount = new Set(weighed.map((range) => range.method)).size;
  const COUNT_WORD: Record<number, string> = { 3: "Three", 4: "Four" };
  const title = !dcfRange
    ? `The DCF for ${name} cannot be computed on the current assumptions`
    : methodCount >= 3
      ? `${COUNT_WORD[methodCount] ?? methodCount} methods put ${name} between ${perShare(Math.min(...weighed.map((range) => range.low)))} and ${perShare(Math.max(...weighed.map((range) => range.high)))} a share${
          shownField.overlap ? `; every one of them covers ${perShare(shownField.overlap.low)} to ${perShare(shownField.overlap.high)}` : "; no single price sits inside every method's range"
        }${against}`
      : lboRange
      ? `The DCF puts ${name} at ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)} a share; a buyout supports ${perShare(lboRange.low)} to ${perShare(lboRange.high)}${against}`
      : `The DCF puts ${name} at ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)} a share${against || `, with ${perShare(base)} in the base case`}`;

  const caseColumns = VALUATION_CASES.map((c) => ({ key: c, label: CASE_LABEL[c] }));
  const methods = useMemo(() => methodRows(results), [results]);
  const previousMethods = useMemo(() => (previousResults ? methodRows(previousResults) : null), [previousResults]);

  // ── Headline figures, each carrying the filing it came from ───────────────
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const balance = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const cashFlow = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const period = income ? periodLabel(income) : "Latest";

  const figures = useMemo(() => {
    const sourced = (value: SourcedValue | null | undefined, label: string, line: string): SheetCell => ({
      value: value ? value.value / MILLION : null,
      kind: "millions",
      source: figureSource(
        company,
        value ?? null,
        `${label} is not available from the company's filings for this period.`,
        estimateNote(caveats, line, value, income),
      ),
    });
    // A ratio of two filed figures is derived from the filings, and is set as one, as on the Financials tab.
    const ratio = (top: SourcedValue | null | undefined, bottom: SourcedValue | null | undefined, kind: FigureKind, formula: string): SheetCell => {
      const cell = computed(top && bottom && bottom.value !== 0 ? top.value / bottom.value : null, kind, formula);
      return cell.value === null ? cell : { ...cell, source: { kind: "derived", formula } };
    };

    const rows: SheetRow[] = [
      { key: "revenue", label: "Revenue", cells: [sourced(income?.revenue, "Revenue", "revenue")] },
      { key: "ebitda", label: "EBITDA", cells: [sourced(income?.ebitda, "EBITDA", "ebitda")] },
      { key: "ebitdaMargin", label: "EBITDA margin", style: "ratio", cells: [ratio(income?.ebitda, income?.revenue, "percent", "EBITDA ÷ revenue.")] },
      { key: "netIncome", label: "Net income", cells: [sourced(income?.netIncome, "Net income", "netIncome")] },
      { key: "freeCashFlow", label: "Free cash flow", cells: [sourced(cashFlow?.freeCashFlow, "Free cash flow", "freeCashFlow")] },
      { key: "netDebt", label: "Net debt", cells: [sourced(balance?.netDebt, "Net debt", "netDebt")] },
      { key: "leverage", label: "Net debt / EBITDA", style: "ratio", cells: [ratio(balance?.netDebt, income?.ebitda, "multiple", "Net debt ÷ EBITDA.")] },
    ];

    if (quote) {
      const shares = income?.weightedAverageSharesOutDiluted?.value ?? null;
      const marketValue = shares !== null ? quote.price * shares : null;
      const enterpriseValue = marketValue !== null && balance?.netDebt ? marketValue + balance.netDebt.value : marketValue;
      rows.push(
        { key: "section-market", label: quote.manual ? "At the share price entered" : `Market, ${quote.asOf}` },
        {
          key: "sharePrice",
          label: "Share price ($)",
          cells: [
            quote.manual
              ? { value: quote.price, kind: "perShare", source: { kind: "input", basis: "The share price you entered in the bar at the top. No market data source supplied one." } }
              : { value: quote.price, kind: "perShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } },
          ],
        },
        ...(quote.yearLow !== null && quote.yearHigh !== null
          ? [
              { key: "yearLow", label: "52-week low ($)", cells: [{ value: quote.yearLow, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }] },
              { key: "yearHigh", label: "52-week high ($)", cells: [{ value: quote.yearHigh, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }] },
            ]
          : []),
        { key: "marketValue", label: "Equity market value", cells: [computed(marketValue !== null ? marketValue / MILLION : null, "millions", "Share price × diluted shares.")] },
        { key: "enterpriseValue", label: "Enterprise value", cells: [computed(enterpriseValue !== null ? enterpriseValue / MILLION : null, "millions", "Equity market value + net debt.")] },
        { key: "evEbitda", label: "EV / EBITDA", style: "ratio", cells: [computed(enterpriseValue !== null && income?.ebitda ? enterpriseValue / income.ebitda.value : null, "multiple", "Enterprise value ÷ EBITDA.")] },
      );
    }
    return annotate([rows], caveats);
  }, [company, income, balance, cashFlow, quote, caveats]);

  const revenue = income?.revenue?.value ?? null;
  const margin = income?.ebitda && revenue ? income.ebitda.value / revenue : null;
  const figuresTitle =
    revenue !== null && margin !== null
      ? `${name} earned $${(revenue / 1e9).toFixed(1)} billion of revenue at a ${percent(margin)} EBITDA margin over ${period === "Latest" ? "the latest period" : period.startsWith("LTM") ? "the last twelve months" : period}`
      : "Headline figures";

  // ── Everything the reader should know before trusting the numbers ─────────
  const dataWarnings = company.warnings.filter((warning) => warning.severity === "warning");
  const dataNotes = company.warnings.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible"));
  const caveatCount = dataWarnings.length + dataNotes.length + notes.length + (unsupportedIndustry ? 1 : 0);
  const caveatTitle =
    caveatCount === 0
      ? "The filings supplied every line the models need"
      : `${caveatCount} ${caveatCount === 1 ? "thing" : "things"} to know about this company's data`;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={
          chartRows.length > 0
            ? `Value per share by method.${dcfRange ? " The tick marks the base case, or the median of the peers or deals." : ""} Select a bar to see how its figure is reached.`
            : undefined
        }
        actions={
          <>
            <TextButton onClick={() => onOpen("comps")}>Open the comps</TextButton>
            <TextButton onClick={() => onOpen("precedents")}>Open the precedents</TextButton>
            <TextButton onClick={() => onOpen("dcf")}>Open the DCF</TextButton>
            <TextButton onClick={() => onOpen("lbo")}>Open the LBO</TextButton>
          </>
        }
        source={`Source: model output on the assumptions in each tab.${quote ? ` ${priceAttribution(quote)}` : ""}`}
      >
        {onChart.length > 1 && (
          <fieldset className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <legend className="sr-only">Methods shown on the chart</legend>
            <span aria-hidden className="text-ink-2">
              Show
            </span>
            {onChart.map((method) => (
              <label key={method} className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!hidden.includes(method)}
                  onChange={(event) => setHidden((current) => (event.target.checked ? current.filter((entry) => entry !== method) : [...current, method]))}
                  className="size-3.5 accent-(--claret)"
                />
                {METHOD_LABEL[method]}
              </label>
            ))}
          </fieldset>
        )}
        {chartRows.length > 0 && (
          <div className="mb-5 pt-1">
            <RangeChart
              label="Value per share by method"
              rows={chartRows}
              reference={quote ? { value: quote.price, label: quote.manual ? "Share price entered" : "Market price" } : undefined}
            />
          </div>
        )}
        {field.missing.length > 0 && (
          <ul className="mb-4 space-y-1 text-ink-2">
            {field.missing.map((entry) => (
              <li key={entry.id}>
                <span className="font-semibold text-ink">{entry.label} is not on the chart.</span> {entry.reason}
              </li>
            ))}
          </ul>
        )}
        {chartRows.some((row) => row.sample) && (
          <p className="mb-4 max-w-[78ch] text-ink-2">
            The hatched bar is built on sample deals, which are invented. It shows how the method works and takes no part
            in the comparison above.
          </p>
        )}
        {relative.rows.length > 0 && (
          <div className="mb-5">
            <Sheet id="overview-relative" caption="Value per share on peers' and deals' multiples" columns={relative.columns} rows={relative.rows} previousRows={previousRelative?.rows} />
          </div>
        )}
        <Sheet id="overview-methods" caption="Valuation by method and case" columns={caseColumns} rows={methods} previousRows={previousMethods} />
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[1320px]:grid-cols-1">
        <Exhibit
          title={figuresTitle}
          notes={figures.notes}
          source={`Source: company filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}. Select a figure to see its filing.${quote ? ` ${priceAttribution(quote)}` : ""}`}
        >
          <Sheet id="overview-figures" caption="Headline figures" unit="$ in millions" columns={[{ key: "period", label: period }]} rows={figures.tables[0]!} />
        </Exhibit>

        <Exhibit title={caveatTitle} source="Source: checks made when the filings were read, and when the starting assumptions were set.">
          {caveatCount === 0 ? (
            <p className="max-w-[70ch] text-ink-2">
              Each balance sheet balances, each cash flow statement sums to the change in cash, and no line had to be
              estimated.
            </p>
          ) : (
            <ul className="max-w-[78ch] space-y-2">
              {unsupportedIndustry && (
                <li>
                  <Notice tone="warning">
                    {name} is a {unsupportedIndustry}. A DCF on unlevered cash flow and an LBO on EBITDA do not describe
                    how such a company is valued, so treat the results here as illustration only.
                  </Notice>
                </li>
              )}
              {dataWarnings.map((warning) => (
                <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}`}>
                  <Notice tone="warning">{warning.message}</Notice>
                </li>
              ))}
              {notes.map((note) => (
                <li key={note}>
                  <Notice>{note === NO_PRICE_NOTE && quote?.manual ? ENTERED_PRICE_NOTE : note}</Notice>
                </li>
              ))}
              {dataNotes.map((warning) => (
                <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}`}>
                  <Notice>{warning.message}</Notice>
                </li>
              ))}
            </ul>
          )}
        </Exhibit>
      </div>
    </>
  );
}
