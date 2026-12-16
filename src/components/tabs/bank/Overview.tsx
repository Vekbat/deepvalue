"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { METHOD_LABEL, METHOD_ORDER, type ValuationMethod, type ValuationRange } from "@/engines/football/engine";
import type { MarketQuote } from "@/data/providers/types";
import { moneyUnit } from "@/workspace/format";
import type { BankResults } from "@/workspace/kinds/bank";
import type { KindSpec } from "@/workspace/kinds/types";
import type { ViewId } from "../kinds";
import { BANK_TERMS, keyFigureRows, modelCell, overviewNotices, plainMethod, plainRangeLabel, possessive, valueTitle, withArticle } from "./tables";
import { filingsLine, priceLine, useBank } from "./useBank";
import { heldTitle } from "@/data/universe/filingHolds";

const COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Value" },
  { key: "high", label: "High" },
];

/** The headline first, then a row for each bar of the chart, so every bar has its figures in a table. */
function methodRows(results: BankResults, ranges: ValuationRange[], quote: MarketQuote | null): SheetRow[] {
  const h = results.headline;
  const rows: SheetRow[] = [
    {
      key: "headline",
      label: `Value per share: ${plainMethod(h.method)}`,
      style: "total",
      cells: [
        modelCell(h.low, "perShare", `The low end of ${h.method}: see the ${h.method.startsWith("excess") ? "Excess return" : "Comps"} tab.`),
        modelCell(h.perShare, "perShare", `${h.method.charAt(0).toUpperCase()}${h.method.slice(1)}, on the settings in use.${h.fellBack ? ` ${h.fellBack}` : ""}${h.caveat ? ` ${h.caveat}` : ""}`),
        modelCell(h.high, "perShare", `The high end of ${h.method}.`),
      ],
    },
  ];
  if (quote && results.price !== null && h.perShare !== null) {
    rows.push({ key: "againstPrice", label: "Value against the price", style: "ratio", cells: [null, modelCell(h.perShare / results.price - 1, "percent", "Value per share ÷ share price − 1.", 1), null] });
  }
  for (const range of ranges) {
    const market = range.method === "market";
    const label = plainRangeLabel(range);
    const source = (value: number | null) =>
      market && quote
        ? value === null
          ? { value: null, kind: "perShare" as const, source: { kind: "missing" as const, reason: "A trading range has a low and a high; it has no value between them to show." } }
          : { value, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }
        : modelCell(value, "perShare", `${label}: ${range.basis}.`);
    rows.push({ key: range.id, label, cells: [source(range.low), source(range.mid), source(range.high)] });
  }
  return rows;
}

const select = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

export function BankOverview({ onOpen }: { onOpen: (view: ViewId) => void }) {
  const { company, quote, results, spec, context, notes, coverage, sources, warnings: filed, filingHold } = useBank();
  const name = company.identity.name;
  const ranges = useMemo(() => (spec as KindSpec<unknown, BankResults>).footballRows(results, context, quote), [spec, results, context, quote]);
  const [hidden, setHidden] = useState<ValuationMethod[]>([]);
  const onChart = METHOD_ORDER.filter((method) => ranges.some((range) => range.method === method));
  const chartRows: RangeRow[] = ranges
    .filter((range) => !hidden.includes(range.method))
    .map((range) => ({
      key: range.id,
      label: plainRangeLabel(range),
      basis: range.basis,
      low: range.low,
      high: range.high,
      ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? "Value on the settings in use" : "Median" } : {}),
      context: range.method === "market",
      onSelect: select(`bank-overview-methods/${range.id}/${range.mid !== null ? "mid" : "low"}`),
    }));
  const methods = useMemo(() => methodRows(results, ranges, quote), [results, ranges, quote]);
  const figures = useMemo(() => keyFigureRows(results, company, quote), [results, company, quote]);
  const checks = useMemo(() => spec.outputChecks(results, quote), [spec, results, quote]);
  const review = coverage?.review ?? null;
  const { banner, failed } = overviewNotices(results, checks, review);
  const passed = checks.filter((check) => check.ok);
  const used = filed.shown;
  const leftOut = filed.leftOut.length;
  const warnings = used.filter((warning) => warning.severity === "warning");
  const info = used.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible"));
  const count = failed.length + warnings.length + info.length + notes.length + results.notes.length + (review ? 1 : 0) + (results.headline.fellBack ? 1 : 0) + (banner ? 1 : 0);
  const f = results.figures;
  const period = f ? (f.latest.isLtm ? "the last twelve months" : f.latest.label) : "the latest period";
  const figuresTitle = f
    ? `${name} earned ${f.rotce.returnOnBook !== null ? `${withArticle(`${(f.rotce.returnOnBook * 100).toFixed(1)}%`)} return` : "an unmeasured return"} on tangible common equity over ${period}${f.cet1Ratio !== null ? `, with ${withArticle(`${(f.cet1Ratio * 100).toFixed(1)}%`)} common equity tier 1 (CET1) ratio` : ""}`
    : `${possessive(name)} filings give no bank lines`;

  return (
    <>
      <Exhibit
        lead
        title={filingHold ? heldTitle(name) : valueTitle(results, name, quote)}
        description={`${chartRows.length ? "Value per share by method. The tick marks the value on the settings in use, or the median of the peers or deals. Select a bar to see how its figure is reached. " : ""}${BANK_TERMS}`}
        descriptionSummary={chartRows.length ? "The chart, and what ROTCE, P/TBV and CET1 are" : "What ROTCE, P/TBV and CET1 are"}
        actions={
          <>
            <TextButton onClick={() => onOpen("dcf")}>Open the excess return valuation</TextButton>
            <TextButton onClick={() => onOpen("comps")}>Open the comps</TextButton>
            <TextButton onClick={() => onOpen("precedents")}>Open the precedents</TextButton>
            <TextButton onClick={() => onOpen("lbo")}>Open the capital and credit stress</TextButton>
          </>
        }
        source={`Source: model output on the settings in each tab; peers' and deals' multiples from their filings.${priceLine(quote)}`}
      >
        {results.headline.fellBack && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">{results.headline.fellBack}</Notice>
          </div>
        )}
        {banner && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">{banner}</Notice>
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
                {method === "dcf" ? "Excess return" : METHOD_LABEL[method]}
              </label>
            ))}
          </fieldset>
        )}
        {chartRows.length > 0 ? (
          <div className="mb-5 pt-1">
            <RangeChart label="Value per share by method" rows={chartRows} reference={quote ? { value: quote.price, label: quote.manual ? "Share price entered" : "Market price" } : undefined} />
          </div>
        ) : (
          <p className="mb-4 max-w-[68ch] text-ink-2">No method gives a range of value per share from this bank&rsquo;s filings: the reasons are in the table below and in the notes further down.</p>
        )}
        <div className="max-w-[48rem]">
          <Sheet id="bank-overview-methods" caption="Value per share by method" columns={COLUMNS} rows={methods} />
        </div>
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit title={figuresTitle} source={`${filingsLine(sources.demoFinancials, company.source.retrievedAt)}${priceLine(quote)}`}>
          <Sheet compact id="bank-overview-figures" caption="The key bank figures" unit={moneyUnit()} columns={[{ key: "period", label: f?.latest.label === "LTM" ? "Last twelve months" : (f?.latest.label ?? "Latest") }]} rows={figures} />
        </Exhibit>

        <Exhibit
          title={count === 0 ? "The filings supplied every bank line the value needs, and every check on it passes" : `${count} ${count === 1 ? "thing" : "things"} to know about this bank's figures`}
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
            {[...results.notes, ...notes].map((note) => (
              <li key={note}>
                <Notice>{note}</Notice>
              </li>
            ))}
          </ul>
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
          {leftOut > 0 && (
            <p className="mt-3 max-w-[78ch] text-ink-2">
              {leftOut} {leftOut === 1 ? "check" : "checks"} on statement lines a bank&rsquo;s value does not use (current assets and liabilities, cost of revenue, operating income, capital expenditure and the like) {leftOut === 1 ? "is" : "are"} not shown.
            </p>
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
