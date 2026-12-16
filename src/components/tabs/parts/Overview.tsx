"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { METHOD_LABEL, METHOD_ORDER, type ValuationMethod, type ValuationRange } from "@/engines/football/engine";
import type { MarketQuote } from "@/data/providers/types";
import type { PartsResults } from "@/workspace/kinds/parts";
import { kindTabs } from "@/workspace/kinds";
import type { KindSpec } from "@/workspace/kinds/types";
import { perShare, percent } from "@/workspace/format";
import type { ViewId } from "../kinds";
import { amount, capitalize, listed, modelCell, negativePartWords, nothingParts, possessive, termWords, unvaluedParts, valueTitle } from "./cells";
import { crossCheckNotes, GLANCE_COLUMNS, glanceRows, marketRows } from "./tables";
import { filingsLine, priceLine, useParts } from "./useParts";
import { heldTitle } from "@/data/universe/filingHolds";

const COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Value" },
  { key: "high", label: "High" },
];

/** The chart's names for its bars: the value tab's and the fourth tab's as this company's tabs are named (kindTabs). */
const chartNames = (tabs: { value: string; fourth: string }): Partial<Record<ValuationMethod, string>> => ({ dcf: tabs.value, comps: "Cross-check", lbo: tabs.fourth });

/** The headline first, then a row for each bar of the chart, so every bar has its figures in a table. */
function methodRows(results: PartsResults, ranges: ValuationRange[], quote: MarketQuote | null): SheetRow[] {
  const h = results.headline;
  const rows: SheetRow[] = [
    {
      key: "headline",
      label: `Value per share: ${h.method}`,
      style: "total",
      cells: [
        modelCell(h.low, "perShare", "The low end of the sum of the parts: the grid on the Sum of the parts tab, one step in from its edges."),
        modelCell(h.perShare, "perShare", "The sum of the parts on the settings in use: see the Sum of the parts tab.", undefined, undefined, results.headline.short === "Partial sum" ? results.headline.method : "No share count is filed, or no part can be valued."),
        modelCell(h.high, "perShare", "The high end of the sum of the parts."),
      ],
    },
  ];
  if (quote && results.price !== null && h.perShare !== null) {
    rows.push({ key: "againstPrice", label: "Value against the price", style: "ratio", cells: [null, modelCell(h.perShare / results.price - 1, "percent", "Value per share ÷ share price − 1.", 1), null] });
  }
  for (const range of ranges) {
    const market = range.method === "market";
    const cell = (value: number | null) =>
      market && quote
        ? value === null
          ? null
          : { value, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }
        : modelCell(value, "perShare", `${range.label}: ${range.basis}.`);
    // The cross-check's row carries its one note, on whose prices pay for an insurer too.
    const marks = range.method === "comps" && results.crossCheck.insurers ? { marks: ["1"] } : {};
    rows.push({ key: range.id, label: range.label, ...marks, cells: [cell(range.low), cell(range.mid), cell(range.high)] });
  }
  return rows;
}

const select = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

export function PartsOverview({ onOpen }: { onOpen: (view: ViewId) => void }) {
  const { kind, company, quote, results, spec, context, notes, coverage, sources, warnings: split, filingHold } = useParts();
  const name = company.identity.name;
  const ranges = useMemo(() => (spec as KindSpec<unknown, PartsResults>).footballRows(results, context, quote), [spec, results, context, quote]);
  const [hidden, setHidden] = useState<ValuationMethod[]>([]);
  const onChart = METHOD_ORDER.filter((method) => ranges.some((range) => range.method === method));
  const chartRows: RangeRow[] = ranges
    .filter((range) => !hidden.includes(range.method))
    .map((range) => ({
      key: range.id,
      label: range.label,
      basis: range.basis,
      low: range.low,
      high: range.high,
      ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? "Value on the settings in use" : range.method === "lbo" ? "At the target return" : "Median" } : {}),
      context: range.method === "market",
      onSelect: select(`parts-overview-methods/${range.id}/${range.mid !== null ? "mid" : "low"}`),
    }));
  const methods = useMemo(() => methodRows(results, ranges, quote), [results, ranges, quote]);
  const glance = useMemo(() => [...glanceRows(results), ...marketRows(results, quote)], [results, quote]);
  const checks = useMemo(() => spec.outputChecks(results, quote), [spec, results, quote]);
  const failed = checks.filter((check) => !check.ok);
  const passed = checks.filter((check) => check.ok);
  // Checks on statement lines no part reads (current assets, cost of revenue and the like) are left out, and counted.
  const warnings = split.shown.filter((warning) => warning.severity === "warning");
  const info = split.shown.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible"));
  const leftOut = split.leftOut.length;
  const review = coverage?.review ?? null;
  // Each part's own note is numbered beside it on the Sum of the parts tab; the rest are listed here.
  const allNotes = [...new Set([...results.notes, ...notes.filter((note) => !results.valuation.parts.some((part) => note.startsWith(`${part.label}: `)))])];
  const count = failed.length + warnings.length + allNotes.length + (review ? 1 : 0);
  const unvalued = unvaluedParts(results);
  const valued = results.valuation.parts.filter((p) => p.included && p.value !== null).sort((a, b) => b.value! - a.value!);
  const largest = valued[0];
  const period = results.latest ? (results.latest.isLtm ? "the last twelve months" : results.latest.label) : "the latest period";
  const glanceTitle = largest
    ? `${valued.length} ${valued.length === 1 ? "part adds" : "parts add"} to ${amount(results.valuation.bridge.sumOfParts)}; ${largest.label} is the largest, at ${percent(largest.shareOfTotal, 0)}`
    : `${possessive(name)} filings give no part a value`;
  const tabs = kindTabs(kind, context);
  const names = chartNames(tabs);
  const tools = `Open the ${tabs.fourth.charAt(0).toLowerCase()}${tabs.fourth.slice(1)}`;

  return (
    <>
      <Exhibit
        lead
        title={filingHold ? heldTitle(name) : valueTitle(results, name, quote)}
        description={`${chartRows.length ? "Value per share by method. The tick marks the value on the settings in use, or the median of the peers. Select a bar to see how its figure is reached. " : ""}${termWords(results)}`}
        actions={
          <>
            <TextButton onClick={() => onOpen("dcf")}>Open the sum of the parts</TextButton>
            <TextButton onClick={() => onOpen("comps")}>Open the comps</TextButton>
            <TextButton onClick={() => onOpen("lbo")}>{tools}</TextButton>
          </>
        }
        notes={ranges.some((range) => range.method === "comps") ? crossCheckNotes(results) : undefined}
        source={`Source: model output on the settings in each tab; the peers' multiples from their filings at their saved prices.${priceLine(quote)}`}
      >
        {unvalued.length > 0 && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">
              {capitalize(listed(unvalued.map((part) => part.label)))} {unvalued.length === 1 ? "is" : "are"} not valued: {unvalued.length === 1 ? "its figure is" : "their figures are"} not filed. The sum leaves {unvalued.length === 1 ? "it" : "them"} out rather than count {unvalued.length === 1 ? "it" : "them"} as zero, so {perShare(results.valuation.bridge.perShare)} a share is not the whole company.
            </Notice>
          </div>
        )}
        {nothingParts(results).length > 0 && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">
              The subtotal excludes {listed(results.excluded.map((x) => x.name))}. The insurance book and investment balances need reconciliation before comparison with the share price.
            </Notice>
          </div>
        )}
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
                  className="size-3.5 accent-(--ink)"
                />
                {names[method] ?? METHOD_LABEL[method]}
              </label>
            ))}
          </fieldset>
        )}
        {chartRows.length > 0 ? (
          <div className="mb-5 pt-1">
            <RangeChart label="Value per share by method" rows={chartRows} reference={quote ? { value: quote.price, label: quote.manual ? "Share price entered" : "Market price" } : undefined} />
          </div>
        ) : (
          <p className="mb-4 max-w-[68ch] text-ink-2">No method gives a range of value per share from this company&rsquo;s filings: the reasons are in the table below and in the notes further down.</p>
        )}
        <div className="max-w-[48rem]">
          <Sheet id="parts-overview-methods" caption="Value per share by method" columns={COLUMNS} rows={methods} />
        </div>
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit
          title={glanceTitle}
          description={`Each part's value over ${period}, its share of the sum and its value per share, then the bridge in brief. A part with no filed figure says so; it is never counted as zero.`}
          source={`${filingsLine(sources.demoFinancials, company.source.retrievedAt)}${priceLine(quote)}`}
        >
          <Sheet compact id="parts-overview-glance" caption="The parts at a glance" unit="$ millions" columns={GLANCE_COLUMNS} rows={glance} />
          {negativePartWords(results) && <p className="mt-2 max-w-[68ch] text-note text-ink-2">{negativePartWords(results)}</p>}
        </Exhibit>

        <Exhibit
          title={count === 0 ? "The filings supplied every line the parts need, and every check on the value passes" : `${count} ${count === 1 ? "thing" : "things"} to know about this company's parts`}
          source="Source: checks made when the filings were read, when the starting assumptions were set, and on the value they give."
        >
          <ul className="max-w-[78ch] space-y-2">
            {review && (
              <li>
                <Notice tone="warning">
                  <span className="font-semibold">Default figures under review.</span> {review}
                </Notice>
              </li>
            )}
            {failed.map((check) => (
              <li key={check.id}>
                <Notice tone="warning">{check.message}</Notice>
              </li>
            ))}
            {warnings.map((warning, i) => (
              <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}-${i}`}>
                <Notice tone="warning">{warning.message}</Notice>
              </li>
            ))}
            {allNotes.map((note) => (
              <li key={note}>
                <Notice>{note}</Notice>
              </li>
            ))}
          </ul>
          {leftOut > 0 && (
            <p className="mt-3 max-w-[78ch] text-ink-2">
              {leftOut} {leftOut === 1 ? "check" : "checks"} on statement lines no part of the value reads (current assets and liabilities, cost of revenue, operating income, debt and the like){" "}
              {leftOut === 1 ? "is" : "are"} not shown.
            </p>
          )}
          {info.length > 0 && (
            <details className="mt-3 max-w-[78ch]">
              <summary className="cursor-pointer font-semibold">
                {info.length} {info.length === 1 ? "note" : "notes"} on how the filings were read
              </summary>
              <ul className="mt-2 space-y-2">
                {info.map((warning, i) => (
                  <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}-${i}`}>
                    <Notice>{warning.message}</Notice>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {passed.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1 font-semibold">Checks that pass</h3>
              <ul className="max-w-[78ch] list-disc space-y-0.5 pl-5 text-ink-2">
                {passed.map((check) => (
                  <li key={check.id}>{check.message}</li>
                ))}
              </ul>
            </div>
          )}
        </Exhibit>
      </div>
    </>
  );
}
