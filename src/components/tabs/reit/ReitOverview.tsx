"use client";

import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet } from "@/components/ui/Sheet";
import { buildFootballField, METHOD_ORDER, type ValuationMethod, type ValuationRange } from "@/engines/football/engine";
import { moneyUnit, percent, perShare, priceAttribution, priceName } from "@/workspace/format";
import type { ViewId } from "../kinds";
import { isOmittedLineWarning } from "./lines";
import { keyFigureRows, mergeRepeatedNotes, METHOD_COLUMNS, methodRows, plainLabel, REIT_TERMS } from "./overviewTables";
import { useReit } from "./useReit";
import { heldTitle } from "@/data/universe/filingHolds";

/** The REIT's methods by the football field's groups, named for a REIT. */
const METHOD_NAME: Record<ValuationMethod, string> = {
  market: "Market",
  comps: "Trading comparables",
  precedents: "Precedent deals",
  dcf: "Net asset value and dividend discount",
  lbo: "Buyout",
};

/** The bars in the chart's order (by method, as the football field sorts them), for the table beneath it. */
const inChartOrder = (ranges: ValuationRange[]): ValuationRange[] => [...ranges].sort((a, b) => METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method));

const selectCell = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

export function ReitOverview({ onOpen }: { onOpen: (view: ViewId) => void }) {
  const { company, quote, results, previousResults, peerContext, spec, notes, coverage, filingHold } = useReit();
  const name = company.identity.name;
  const [hidden, setHidden] = useState<ValuationMethod[]>([]);

  const football = useMemo(() => spec.footballRows(results, peerContext, quote), [spec, results, peerContext, quote]);
  const previousFootball = useMemo(() => (previousResults ? spec.footballRows(previousResults, peerContext, quote) : null), [spec, previousResults, peerContext, quote]);
  const onChart = METHOD_ORDER.filter((method) => football.some((range) => range.method === method));
  const shown = useMemo(() => buildFootballField({ ranges: football.filter((range) => !hidden.includes(range.method)), sharePrice: quote?.price ?? null }), [football, hidden, quote]);
  const chartRows: RangeRow[] = shown.ranges.map((range) => ({
    key: range.id,
    label: plainLabel(range),
    basis: range.basis,
    low: range.low,
    high: range.high,
    ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "comps" || range.method === "precedents" ? "Median" : "Central value" } : {}),
    context: range.method === "market",
    sample: range.illustrative,
    onSelect: selectCell(`overview-methods/${range.id}/${range.mid !== null ? "mid" : "low"}`),
  }));

  // The table lists the methods in the chart's order.
  const methods = useMemo(() => methodRows(inChartOrder(football), quote), [football, quote]);
  const previousMethods = useMemo(() => (previousFootball ? methodRows(inChartOrder(previousFootball), quote) : null), [previousFootball, quote]);
  const figures = useMemo(() => keyFigureRows(results, company, quote), [results, company, quote]);
  const previousFigures = useMemo(() => (previousResults ? keyFigureRows(previousResults, company, quote) : null), [previousResults, company, quote]);

  const head = results.headline;
  const price = quote?.price ?? null;
  // The method's own aside ("relative value, not a private-market appraisal") goes to the description, not the title.
  const aside = /^(.*?) \((.+)\)$/.exec(head.method);
  const method = aside ? aside[1]! : head.method;
  const title = filingHold
    ? heldTitle(name)
    : head.perShare === null
      ? `No method gives ${name} a value per share on the figures filed`
      : price !== null && price > 0
        ? `${method} puts ${name} at ${perShare(head.perShare)} a share, ${percent(Math.abs(head.perShare / price - 1), 0)} ${head.perShare >= price ? "above" : "below"} the ${perShare(price)} ${priceName(quote!)}`
        : `${method} puts ${name} at ${perShare(head.perShare)} a share`;

  const checks = spec.outputChecks(results, quote);
  const failed = checks.filter((check) => !check.ok);
  const review = coverage?.state === "covered-with-review" ? coverage.review : null;
  // A warning about a line the REIT statements leave out (cost of revenue, current totals) is not shown, as the line is not.
  const warnings = company.warnings.filter((warning) => warning.severity === "warning" && !isOmittedLineWarning(warning));
  // How the filings were read, one note per line read from a company's own tags: said once where they repeat, and folded.
  const infos = mergeRepeatedNotes(company.warnings.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible")));
  const caveatCount = (review ? 1 : 0) + (head.fellBack ? 1 : 0) + failed.length + warnings.length + notes.length + infos.length;

  const period = results.period;
  const ps = results.valuation.perShare;
  const figuresTitle =
    ps.ffoDerived !== null && ps.affoDerived !== null
      ? `${name} earned ${perShare(ps.ffoDerived)} of FFO and about ${perShare(ps.affoDerived)} of AFFO a share and unit over ${period?.isLtm ? "the last twelve months" : (period?.label ?? "the latest period")}`
      : "Headline figures";

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={`${aside ? `The headline is ${method.charAt(0).toLowerCase()}${method.slice(1)}: ${aside[2]}. ` : ""}${chartRows.length > 0 ? "Value per share by method. The tick marks the central value, or the peers' median. Select a bar to see how its figure is reached. " : ""}${chartRows.some((row) => row.sample) ? "Hatched bars are reference bands: peers of other property types, not a value to quote. " : ""}${REIT_TERMS}`}
        actions={
          <>
            <TextButton onClick={() => onOpen("comps")}>Open the comparables</TextButton>
            <TextButton onClick={() => onOpen("dcf")}>Open the net asset value tab</TextButton>
            <TextButton onClick={() => onOpen("lbo")}>Open the cap rate tab</TextButton>
          </>
        }
        source={`Source: model output on the settings in each tab.${quote ? ` ${priceAttribution(quote)}` : ""}`}
      >
        {/* The lead description, which says what the short forms mean, is not shown on a phone: the words fold here instead. */}
        <details className="group mb-3 min-[40rem]:hidden">
          <summary className="cursor-pointer list-none font-semibold text-ink-2">
            What NOI, FFO, AFFO, NAV and a cap rate are
            <ChevronRight aria-hidden size={13} strokeWidth={1.75} className="ml-0.5 inline-block align-[-2px] transition-transform group-open:rotate-90" />
          </summary>
          <p className="mt-1 max-w-[62ch] text-ink-2">
            {REIT_TERMS}
          </p>
        </details>
        {results.capRateStart.basis === "convention" && head.method.startsWith("Net asset value") && (
          <div className="mb-3">
            <Notice tone="warning">
              Low confidence in the starting cap rate. Fewer than three same-type peers qualify, so the model starts at a {percent(results.capRateStart.capRate, 2)} property-type assumption.
              {results.capRateStart.scenarios?.length ? <strong className="mt-1 block">Sensitivity only</strong> : null}
              {results.capRateStart.scenarios?.map((s) => (
                <span key={s.label} className="mt-1 block">
                  {s.label} ({s.tickers.join(", ")}) · {percent(s.capRate, 2)} implies {perShare(s.perShare)} per share.
                </span>
              ))}
            </Notice>
          </div>
        )}
        {head.fellBack && (
          <div className="mb-3">
            <Notice tone="warning">{head.fellBack}</Notice>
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
                {METHOD_NAME[method]}
              </label>
            ))}
          </fieldset>
        )}
        {chartRows.length > 0 && (
          <div className="mb-5 pt-1">
            <RangeChart label="Value per share by method" rows={chartRows} reference={quote ? { value: quote.price, label: quote.manual ? "Share price entered" : "Market price" } : undefined} />
          </div>
        )}
        {methods.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="overview-methods" caption="Value per share by method" columns={METHOD_COLUMNS} rows={methods} previousRows={previousMethods} />
          </div>
        ) : (
          <p className="max-w-[68ch] text-ink-2">No method can be drawn on the figures filed: the notes below say what is missing.</p>
        )}
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit title={figuresTitle} source="Source: company filings on SEC EDGAR, saved; derived and model figures name their formula. Select a figure to see its source.">
          <Sheet compact id="overview-figures" caption="Headline figures" unit={moneyUnit()} columns={[{ key: "latest", label: period?.label ?? "Latest" }]} rows={figures} previousRows={previousFigures} />
        </Exhibit>

        <Exhibit
          title={caveatCount === 0 ? "The filings supplied every line the valuation needs" : `${caveatCount} ${caveatCount === 1 ? "thing" : "things"} to know about this REIT's figures`}
          source="Source: checks made when the filings were read, when the starting assumptions were set, and on the results."
        >
          <ul className="max-w-[78ch] space-y-2">
            {review && (
              <li>
                <Notice tone="warning">
                  <span className="font-semibold">Under review.</span> {review}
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
            {notes.map((note) => (
              <li key={note}>
                <Notice>{note}</Notice>
              </li>
            ))}
            {checks
              .filter((check) => check.ok)
              .map((check) => (
                <li key={check.id} className="text-ink-2">
                  {check.message}
                </li>
              ))}
          </ul>
          {infos.length > 0 && (
            <details className="group mt-3 max-w-[78ch]">
              <summary className="cursor-pointer list-none font-semibold text-ink-2">
                How the filings were read: {infos.length} {infos.length === 1 ? "note" : "notes"}
                <ChevronRight aria-hidden size={13} strokeWidth={1.75} className="ml-0.5 inline-block align-[-2px] transition-transform group-open:rotate-90" />
              </summary>
              <ul className="mt-2 space-y-2">
                {infos.map((warning, i) => (
                  <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}-${i}`}>
                    <Notice>{warning.message}</Notice>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Exhibit>
      </div>
    </>
  );
}
