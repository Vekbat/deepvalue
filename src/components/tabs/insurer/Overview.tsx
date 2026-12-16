"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { METHOD_LABEL, METHOD_ORDER, type ValuationMethod, type ValuationRange } from "@/engines/football/engine";
import type { MarketQuote } from "@/data/providers/types";
import { moneyUnit } from "@/workspace/format";
import type { InsurerResults } from "@/workspace/kinds/insurer";
import type { KindSpec } from "@/workspace/kinds/types";
import type { ViewId } from "../kinds";
import { BASIS_WORDS, capitalize, INSURER_TERMS, latestReturn, modelCell, plainMethod, plainRangeLabel, possessive, valueTitle, withArticle } from "./cells";
import { keyFigureRows, peRestsOn } from "./tables";
import { filingsLine, priceLine, useInsurer } from "./useInsurer";
import { heldTitle } from "@/data/universe/filingHolds";

const COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Value" },
  { key: "high", label: "High" },
];

/** A bar's plain label, marked where the bar is indicative (drawn hatched: too few deals of the line, or the deals' P/E). */
const rangeLabel = (range: ValuationRange): string => `${plainRangeLabel(range)}${range.illustrative ? " (indicative)" : ""}`;

/** The headline first, then a row for each bar of the chart, so every bar has its figures in a table. */
function methodRows(results: InsurerResults, ranges: ValuationRange[], quote: MarketQuote | null): SheetRow[] {
  const h = results.headline;
  const tab = h.method.startsWith("excess") ? "Excess return" : "Comps";
  const rows: SheetRow[] = [
    {
      key: "headline",
      label: `Value per share: ${plainMethod(h.method)}`,
      style: "total",
      cells: [
        modelCell(h.low, "perShare", `The low end of ${h.method}: see the ${tab} tab.`),
        modelCell(h.perShare, "perShare", `${capitalize(h.method)}, on the settings in use.${h.fellBack ? ` ${h.fellBack}` : ""}`),
        modelCell(h.high, "perShare", `The high end of ${h.method}.`),
      ],
    },
  ];
  if (quote && results.price !== null && h.perShare !== null) {
    rows.push({ key: "againstPrice", label: "Value against the price", style: "ratio", cells: [null, modelCell(h.perShare / results.price - 1, "percent", "Value per share ÷ share price − 1.", 1), null] });
  }
  for (const range of ranges) {
    const market = range.method === "market";
    const label = rangeLabel(range);
    const cell = (value: number | null) =>
      market && quote
        ? value === null
          ? { value: null, kind: "perShare" as const, source: { kind: "missing" as const, reason: "A trading range has a low and a high; it has no value between them to show." } }
          : { value, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }
        : modelCell(value, "perShare", `${label}: ${range.basis}.`);
    rows.push({ key: range.id, label, cells: [cell(range.low), cell(range.mid), cell(range.high)] });
  }
  return rows;
}

/** The bars Ameriprise's chart leaves off: price to its book excluding AOCI read from insurers' books, and insurers' deals. */
const AMP_LEFT_OFF = new Set(["priceToBookExAoci", "dealPriceToBook", "dealPriceToBookExAoci", "dealPriceEarnings"]);

/** The setting notes shown open; the rest fold behind a line, as the notes on how the filings were read do. */
const NOTES_SHOWN = 3;

const select = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

export function InsurerOverview({ onOpen }: { onOpen: (view: ViewId) => void }) {
  const { company, quote, results, spec, context, notes, coverage, sources, warnings: split, filingHold } = useInsurer();
  const name = company.identity.name;
  // Ameriprise's peers' P/B ex-AOCI bar is left off (a fee business earning 50% on its book, against life insurers'
  // books), and so are the deals' bars: they are insurers' deals, and Ameriprise is not an insurer.
  const ranges = useMemo(
    () => (spec as KindSpec<unknown, InsurerResults>).footballRows(results, context, quote).filter((range) => !(results.family === "amp" && AMP_LEFT_OFF.has(range.id))),
    [spec, results, context, quote],
  );
  const [hidden, setHidden] = useState<ValuationMethod[]>([]);
  const onChart = METHOD_ORDER.filter((method) => ranges.some((range) => range.method === method));
  const chartRows: RangeRow[] = ranges
    .filter((range) => !hidden.includes(range.method))
    .map((range) => ({
      key: range.id,
      label: rangeLabel(range),
      basis: range.basis,
      low: range.low,
      high: range.high,
      ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? "Value on the settings in use" : "Median" } : {}),
      context: range.method === "market",
      sample: range.illustrative,
      onSelect: select(`insurer-overview-methods/${range.id}/${range.mid !== null ? "mid" : "low"}`),
    }));
  const methods = useMemo(() => methodRows(results, ranges, quote), [results, ranges, quote]);
  const figures = useMemo(() => keyFigureRows(results, company, quote), [results, company, quote]);
  const checks = useMemo(() => spec.outputChecks(results, quote), [spec, results, quote]);
  const review = coverage?.review ?? null;
  // The review banner repeats a failed check's words: the check is then said once, in the banner.
  const failed = checks.filter((check) => !check.ok && check.message !== review);
  const passed = checks.filter((check) => check.ok);
  const used = split.shown;
  const leftOut = split.leftOut.length;
  const warnings = used.filter((warning) => warning.severity === "warning");
  const info = used.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible"));
  const count = failed.length + warnings.length + info.length + notes.length + results.notes.length + (review ? 1 : 0) + (results.headline.fellBack ? 1 : 0);
  const settingNotes = [...results.notes, ...notes];
  // Where P/E leads for Ameriprise, the line under the figures says which peers the range rests on: its insurers and
  // the companies of another kind (asset managers) whose P/E the operating companies' saved multiples carry.
  const indicative = results.family === "amp" && results.headline.method === "P/E against peers" ? peRestsOn(results) : null;
  const f = results.figures;
  const words = BASIS_WORDS[results.settings.equityBasis];
  const period = f ? (f.latest.isLtm ? "the last twelve months" : f.latest.label) : "the latest period";
  const ret = latestReturn(results);
  const year = results.underwriting.latest;
  const combined = results.underwriting.combinedRatioApplies && year?.combinedRatio != null ? `, at ${withArticle(`${(year.combinedRatio * 100).toFixed(1)}%`)} whole-company combined ratio (derived)` : "";
  const stated = results.underwriting.stated;
  const statedLine = stated.length
    ? `The 10-K states a combined ratio of ${stated.map((e) => `${(e.value * 100).toFixed(1)}% for ${e.scope}${e.gap !== null && Math.abs(e.gap) >= 0.0005 ? ` (ours ${(Math.abs(e.gap) * 100).toFixed(1)} points ${e.gap > 0 ? "higher" : "lower"})` : ""}`).join(" and ")} for ${stated[0]!.fiscalYear}; ours, worked the same way for every insurer on the whole company's statements, stays the model's.${results.underwriting.approximate ? ` ${results.underwriting.approximate}` : ""}`
    : undefined;
  const figuresTitle = f
    ? `${name} earned ${ret !== null ? `${withArticle(`${(ret * 100).toFixed(1)}%`)} return` : "an unmeasured return"} on ${words.book} over ${period}${combined}`
    : `${possessive(name)} filings give no insurer lines`;

  return (
    <>
      <Exhibit
        lead
        title={filingHold ? heldTitle(name) : valueTitle(results, name, quote)}
        descriptionSummary="What this shows, and what ROE, P/B, AOCI and the combined ratio are"
        description={`${chartRows.length ? "Value per share by method. The tick marks the value on the settings in use, or the median of the peers or deals. Select a bar to see how its figure is reached. " : ""}${chartRows.some((row) => row.sample) ? "A hatched bar is indicative, and its basis says why. " : ""}${INSURER_TERMS}`}
        actions={
          <>
            <TextButton onClick={() => onOpen("dcf")}>Open the excess return valuation</TextButton>
            <TextButton onClick={() => onOpen("comps")}>Open the trading comparables</TextButton>
            <TextButton onClick={() => onOpen("lbo")}>Open the underwriting and capital</TextButton>
          </>
        }
        source={`Source: model output on the settings in each tab; peers' multiples from their filings.${priceLine(quote)}`}
      >
        {results.headline.fellBack && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">{results.headline.fellBack}</Notice>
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
          <p className="mb-4 max-w-[68ch] text-ink-2">No method gives a range of value per share from this insurer&rsquo;s filings: the reasons are in the table below and in the notes further down.</p>
        )}
        <div className="max-w-[48rem]">
          <Sheet id="insurer-overview-methods" caption="Value per share by method" columns={COLUMNS} rows={methods} />
        </div>
        {indicative && <p className="mt-2 max-w-[78ch] text-note text-ink-2">{indicative}</p>}
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit title={figuresTitle} description={statedLine} source={`${filingsLine(sources.demoFinancials, company.source.retrievedAt)}${priceLine(quote)}`}>
          <Sheet compact id="insurer-overview-figures" caption="The key insurer figures" unit={moneyUnit()} columns={[{ key: "period", label: f?.latest.isLtm ? "Last twelve months" : (f?.latest.label ?? "Latest") }]} rows={figures} />
        </Exhibit>

        <Exhibit
          title={count === 0 ? "The filings supplied every insurer line the value needs, and every check on it passes" : `${count} ${count === 1 ? "thing" : "things"} to know about this insurer's figures`}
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
            {warnings.map((warning) => (
              <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}`}>
                <Notice tone="warning">{warning.message}</Notice>
              </li>
            ))}
            {settingNotes.slice(0, NOTES_SHOWN).map((note) => (
              <li key={note}>
                <Notice>{note}</Notice>
              </li>
            ))}
          </ul>
          {settingNotes.length > NOTES_SHOWN && (
            <details className="mt-3 max-w-[78ch]">
              <summary className="cursor-pointer font-semibold">
                {settingNotes.length - NOTES_SHOWN} more {settingNotes.length - NOTES_SHOWN === 1 ? "note" : "notes"} on the starting settings
              </summary>
              <ul className="mt-2 space-y-2">
                {settingNotes.slice(NOTES_SHOWN).map((note) => (
                  <li key={note}>
                    <Notice>{note}</Notice>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {leftOut > 0 && (
            <p className="mt-3 max-w-[78ch] text-ink-2">
              {leftOut} {leftOut === 1 ? "check" : "checks"} on statement lines an insurer&rsquo;s value does not use (current assets and liabilities, cost of revenue, operating income, debt and the like) {leftOut === 1 ? "is" : "are"} not
              shown.
            </p>
          )}
          {info.length > 0 && (
            <details className="mt-3 max-w-[78ch]">
              <summary className="cursor-pointer font-semibold">
                {info.length} {info.length === 1 ? "note" : "notes"} on how the filings were read
              </summary>
              <ul className="mt-2 space-y-2">
                {info.map((warning) => (
                  <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}`}>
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
