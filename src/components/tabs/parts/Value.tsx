"use client";

import { useMemo } from "react";
import { usePhone } from "@/components/hooks/usePhone";
import { Checkbox } from "@/components/ui/Checkbox";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Sheet } from "@/components/ui/Sheet";
import { useKindState } from "@/components/workspace/KindProvider";
import type { PartsSettings } from "@/workspace/kinds/parts";
import { moneyUnit, multiple, percent, perShare } from "@/workspace/format";
import { amount, capitalize, excludedParts, excludingWords, listed, negativePartWords, nothingParts, possessive, unvaluedParts } from "./cells";
import { crossCheckNotes, crossCheckRows, IMPLIED_COLUMNS } from "./tables";
import {
  axisRange,
  axisStep,
  bridgeRows,
  gridTable,
  IMPLIED_PRICE_COLUMNS,
  impliedRows,
  INVESTMENTS_BRIDGE_COLUMNS,
  investmentsBridgeRows,
  lowerLabel,
  PARTS_COLUMNS,
  partsColumnKeys,
  partsTableRows,
  SUMMARY_COLUMN,
  phonePartsColumns,
  withColumns,
  withPart,
} from "./valueTables";
import { priceLine, useParts, usePartsEdit } from "./useParts";

/** The value tab: the parts table, the bridge to equity per share, what the price implies, the grid and the cross-check. */
export function PartsValue() {
  const { company, quote, results, previousResults, defaults, sources } = useParts();
  const edit = usePartsEdit();
  const settings = useKindState<PartsSettings, PartsSettings>((state) => state.settings);
  const previous = useKindState<PartsSettings, PartsSettings | null>((state) => state.previous);
  const name = company.identity.name;
  const fieldNotes = useMemo(() => defaults.fieldNotes ?? {}, [defaults]);
  const starting = defaults.settings as PartsSettings;
  // A phone shows each part's setting, value and value per share; the method, metric, gross value and claims are a tap on the value.
  const phone = usePhone();

  const { now, before } = useMemo(() => {
    const now = {
      parts: partsTableRows(results, starting, fieldNotes, edit),
      partsTable: withColumns({ columns: PARTS_COLUMNS, rows: partsTableRows(results, starting, fieldNotes, edit).rows }, partsColumnKeys(results, phone)),
      bridge: bridgeRows(results, quote),
      grid: gridTable(results),
      implied: impliedRows(results, quote),
      cross: crossCheckRows(results),
      investments: investmentsBridgeRows(company, results),
    };
    const before =
      previousResults && previous
        ? {
            parts: partsTableRows(previousResults, starting, fieldNotes, undefined),
            partsTable: withColumns({ columns: PARTS_COLUMNS, rows: partsTableRows(previousResults, starting, fieldNotes, undefined).rows }, partsColumnKeys(results, phone)),
            bridge: bridgeRows(previousResults, quote),
            grid: gridTable(previousResults),
            implied: impliedRows(previousResults, quote),
            cross: crossCheckRows(previousResults),
          }
        : null;
    return { now, before };
  }, [results, previousResults, previous, quote, starting, fieldNotes, edit, company, phone]);

  const b = results.valuation.bridge;
  const value = b.perShare;
  const price = results.price;
  const unvalued = unvaluedParts(results);
  const excluded = excludedParts(results, starting);
  const nothing = nothingParts(results);
  const excluding = excludingWords(results);
  const leadTitle =
    value === null
      ? results.valuation.parts.length === 0
        ? `${possessive(name)} filings give no parts to value`
        : `The parts add to ${amount(b.equityValue)} of equity, but no share count is filed to put it per share`
      : results.headline.perShare === null
        ? `Partial sum of ${perShare(value)} a share${excluding}`
        : price !== null
          ? `The parts add to ${perShare(value)} a share${excluding}, ${percent(Math.abs(value / price - 1), 0)} ${value >= price ? "above" : "below"} the ${perShare(price)} ${quote?.manual ? "share price entered" : "market price"}`
          : `The parts add to ${perShare(value)} a share${excluding}`;
  const modelSource = `Source: model output on the settings shown; each metric opens the filing it is read from. Amounts in ${moneyUnit().replace(" in ", " ")}.`;
  const assumptionsSource = `Source: the company's filings for each part's metric and the bridge; the peers' saved figures for each multiple (see the Comps tab); the settings shown. ${sources.demoFinancials ? "Saved data." : ""}`.trim();

  const grid = results.grid;
  const midRow = grid ? Math.floor(grid.rows.values.length / 2) : 0;
  const midColumn = grid ? Math.floor(grid.columns.values.length / 2) : 0;
  const centre = grid?.perShare[midRow]?.[midColumn] ?? null;
  const rowStep = grid?.perShare[midRow + 1]?.[midColumn] ?? null;
  const columnStep = grid && grid.columns.values.length > 1 ? (grid.perShare[midRow]?.[midColumn + 1] ?? null) : null;
  const gridTitle =
    grid && centre !== null && rowStep !== null
      ? `${capitalize(axisStep(grid.rows))} moves the value ${perShare(Math.abs(rowStep - centre))} a share${columnStep !== null ? `; ${axisStep(grid.columns)}, ${perShare(Math.abs(columnStep - centre))}` : ""}`
      : "Value per share across the two settings it rests on most";
  const implied = results.priceImplied;
  const impliedTitle = implied
    ? implied.what === "feeMultiple"
      ? implied.inUse !== null
        ? `The ${perShare(price)} price implies ${multiple(implied.implied, 2)} fee-related earnings${implied.caveat ? ` (${implied.caveat.split(":")[0]})` : ""}, against the ${multiple(implied.inUse, 2)} in use, the other parts as valued`
        : `The ${perShare(price)} price implies ${Math.abs(implied.implied).toFixed(2)} turns ${implied.implied >= 0 ? "more" : "less"} on every fee multiple, the other parts as valued`
      : `The ${perShare(price)} price implies the operating businesses at ${implied.implied.toFixed(2)} times their peers' multiples, the other parts as valued`
    : quote
      ? "The multiple the price implies cannot be solved on these settings"
      : "Enter a share price in the bar above to see the multiple it implies";
  const c = results.crossCheck;
  const crossTitle = c.range
    ? `Cross-check: the other managers' ${c.label.replace(/ \/ /g, "/")} puts ${name} at ${perShare(c.range.low)} to ${perShare(c.range.high)} a share${results.headline.perShare === null ? "" : `, against ${perShare(value)} for its parts`}`
    : results.family === "conglomerate" && c.method === "priceToBook"
      ? `${possessive(name)} price to book is ${multiple(c.own.priceToBook ?? null, 2)}, against ${perShare(value)} for its parts`
      : `Cross-check: ${c.note.replace(/\.$/, "")}`;
  const bridgeTitle =
    value !== null && b.shares
      ? `From ${amount(b.sumOfParts)} of parts to ${amount(b.equityValue)} of equity, over ${(b.shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million shares`
      : "From the sum of the parts to equity value";

  return (
    <>
      <Exhibit
        lead
        id="parts-sotp"
        title={leadTitle}
        descriptionSummary="How each part is valued"
        description={`Each part on its own method: its metric (select it to see its filing), the multiple or rate it is valued on (blue figures are yours to change: press Enter on one, or type over it), the claims it carries, and its value. The numbered notes say where each starting value comes from.${phone ? " On a phone: each part's multiple or rate, value and value per share; tap a value for its method, metric and claims, which a wider screen and the Excel export show in columns." : ""}`}
        notes={now.parts.notes}
        source={`${assumptionsSource}${priceLine(quote)}`}
      >
        {unvalued.length > 0 && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">
              {capitalize(listed(unvalued.map((part) => part.label)))} {unvalued.length === 1 ? "is" : "are"} shown as not valued: {unvalued.length === 1 ? "its metric is" : "their metrics are"} not filed, and the notes say what the 10-K does state. The sum leaves {unvalued.length === 1 ? "it" : "them"} out; {unvalued.length === 1 ? "it is" : "they are"} never counted as zero.
            </Notice>
          </div>
        )}
        {nothing.length > 0 && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">
              The subtotal excludes {listed(results.excluded.map((x) => x.name))} until its book is reconciled on the peer basis.
              {results.excluded.map(({ name, supplement }) => supplement && (
                <details key={name} className="mt-1">
                  <summary className="cursor-pointer py-2.5">Book reconciliation and source</summary>
                  {supplement.detail}{" "}
                  <a className="underline" href={supplement.url} target="_blank" rel="noreferrer">SEC exhibit · 9 Nov 2026</a>
                </details>
              ))}
            </Notice>
          </div>
        )}
        {excluded.length > 0 && (
          <div className="mb-3 max-w-[78ch]">
            <Notice>You have taken {listed(excluded.map((part) => part.label))} out of the sum. Tick {excluded.length === 1 ? "it" : "them"} below to count {excluded.length === 1 ? "it" : "them"} again.</Notice>
          </div>
        )}
        <Sheet id="parts-sotp" caption="The parts" unit={moneyUnit()} columns={phone ? phonePartsColumns(now.partsTable.columns) : now.partsTable.columns} rows={now.partsTable.rows} previousRows={before?.partsTable.rows} />
        {negativePartWords(results) && <p className="mt-2 max-w-[68ch] text-note text-ink-2">{negativePartWords(results)}</p>}
        {settings.parts.length > 0 && (
          <fieldset className="mt-3 max-w-[78ch]">
            <legend className="mb-1 font-semibold">Parts counted in the sum</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {settings.parts.map((part) => (
                <Checkbox key={part.id} checked={part.included} onChange={(checked) => edit((current) => withPart(current, part.id, (p) => ({ ...p, included: checked })))}>
                  {part.label}
                </Checkbox>
              ))}
            </div>
          </fieldset>
        )}
      </Exhibit>

      <Exhibit id="parts-bridge" title={bridgeTitle} description="Corporate debt, preferred stock and minority interests are claims ahead of the common shares; corporate cash is added. Each line opens the figure it is read from." source={`${modelSource}${priceLine(quote)}`}>
        <div className="max-w-[44rem]">
          <Sheet id="parts-bridge" caption="Bridge to equity value per share" unit={moneyUnit()} columns={SUMMARY_COLUMN} rows={now.bridge} previousRows={before?.bridge} />
        </div>
      </Exhibit>

      {results.investmentsBridge && (
        <Exhibit
          id="parts-investments-bridge"
          title={
            results.investmentsBridge.ties
              ? `The ${amount(results.investmentsBridge.valued)} of investments bridge to the filing's ${amount(results.investmentsBridge.segment)}, every line named`
              : `The ${amount(results.investmentsBridge.valued)} of investments do not bridge to the filing's ${amount(results.investmentsBridge.segment)}: ${amount(results.investmentsBridge.unsplit)} is not split by the filing`
          }
          descriptionSummary="Why this bridge"
          description={`${results.investmentsBridge.summary}${results.investmentsBridge.cashNote ? ` ${results.investmentsBridge.cashNote}` : ""}`}
          source={`Source: the balance sheet and the consolidated VIEs' note (tagged), the MD&A's fund tables and its reconciliation of the segment figure (stated, with their words), at ${results.investmentsBridge.date}.`}
        >
          {!results.investmentsBridge.ties && (
            <div className="mb-3 max-w-[78ch]">
              <Notice tone="warning">
                {`${results.investmentsBridge.takeOut ? `${results.investmentsBridge.takeOut.words} ` : ""}Until the filing names every line, the company is under review.`}
              </Notice>
            </div>
          )}
          {now.investments.length > 0 && (
            <div className="max-w-[52rem]">
              <Sheet id="parts-investments-bridge" caption="Investments, bridged to the filing's segment figure" unit={moneyUnit()} columns={INVESTMENTS_BRIDGE_COLUMNS} rows={now.investments} />
            </div>
          )}
        </Exhibit>
      )}

      <Exhibit
        id="parts-implied"
        title={impliedTitle}
        description={
          implied?.what === "operatingScale"
            ? "The market-implied view: one scale on every operating business's multiple at which the sum of the parts equals the market value, the holdings and the bridge as they are."
            : `The market-implied view: the multiple on the fee business at which the sum of the parts equals the market value, the other parts and the bridge as they are.${implied?.caveat ? ` It ${implied.caveat.replace(/^an /, "is an ")}.` : ""}`
        }
        source={`${modelSource}${priceLine(quote)}`}
      >
        {now.implied.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="parts-implied" caption="The multiple the price implies" columns={IMPLIED_PRICE_COLUMNS} rows={now.implied} previousRows={before?.implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">
            {results.headline.short === "Partial sum" ? "The share price includes the whole company. An incomplete subtotal cannot support an implied multiple." : `No share price is available for ${name}, or no part is valued on a multiple.`}
          </p>
        )}
      </Exhibit>

      <PageIndex
        items={[
          { id: "parts-sotp", label: "Parts" },
          { id: "parts-bridge", label: "Bridge" },
          ...(results.investmentsBridge ? [{ id: "parts-investments-bridge", label: "Investments" }] : []),
          { id: "parts-grid", label: "Sensitivity" },
          { id: "parts-cross", label: "Cross-check" },
        ]}
      />

      <Exhibit
        id="parts-grid"
        title={gridTitle}
        description={grid ? `${results.headline.perShare === null ? "Subtotal" : "Value"} per share. Rows are the ${lowerLabel(grid.rows.label)}${grid.columns.values.length > 1 ? `, columns the ${lowerLabel(grid.columns.label)}` : ""}; the heavier row and column are the settings in use, and the reversed cell is the value they give. The headline range is the inner square, ${axisRange(grid.rows, grid.rows.values[midRow - 1] ?? grid.rows.values[midRow]!, grid.rows.values[midRow + 1] ?? grid.rows.values[midRow]!)}.` : undefined}
        source={modelSource}
      >
        {now.grid.rows.length > 0 ? (
          <Sheet id="parts-grid" caption="Value per share by the two settings" columns={now.grid.columns} rows={now.grid.rows} previousRows={before?.grid.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No part is valued on a multiple, so there is no grid.</p>
        )}
      </Exhibit>

      <Exhibit
        id="parts-cross"
        title={crossTitle}
        description="The company's own multiple against its peers', applied to its own figure: a check on the sum, not a part of it."
        notes={crossCheckNotes(results)}
        source={`Source: the peers' saved figures on the Comps tab.${priceLine(quote)}`}>
        <div className="max-w-[48rem]">
          <Sheet id="parts-cross" caption="The cross-check" columns={IMPLIED_COLUMNS} rows={now.cross} previousRows={before?.cross} />
        </div>
      </Exhibit>
    </>
  );
}
