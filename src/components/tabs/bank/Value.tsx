"use client";

import { RateRiskNote } from "../RateRiskNote";
import { useMemo } from "react";
import { usePhone } from "@/components/hooks/usePhone";
import { Checkbox } from "@/components/ui/Checkbox";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { useKindState } from "@/components/workspace/KindProvider";
import { METHOD_LABEL, type BankHeadlineMethod, type BankSettings } from "@/workspace/kinds/bank";
import { longDate, millions, money, moneyUnit, percent, perShare } from "@/workspace/format";
import { assumptionRows, buildUpTable, excessSummaryRows, gridTable, IMPLIED_PRICE_COLUMNS, impliedRows, ownRotce, phoneBuildUpKeys, possessive, SUMMARY_COLUMN, withArticle, withColumns } from "./tables";
import { priceLine, useBank, useBankEdit } from "./useBank";

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const LEAD_OPTIONS: { value: BankHeadlineMethod; label: string }[] = [
  { value: "excessReturn", label: "Excess return" },
  { value: "priceEarnings", label: "P / E" },
  { value: "priceToTangibleBook", label: "P / TBV" },
];

/** The value tab: assumptions, the year-by-year build-up, the result, the grid, and the ROTCE the price implies. */
export function BankValue() {
  const { company, quote, results, previousResults, defaults, referenceNotes, store } = useBank();
  const edit = useBankEdit();
  const settings = useKindState<BankSettings, BankSettings>((state) => state.settings);
  const previous = useKindState<BankSettings, BankSettings | null>((state) => state.previous);
  const name = company.identity.name;
  const er = results.excessReturn;
  const fieldNotes = useMemo(() => defaults.fieldNotes ?? {}, [defaults]);
  const starting = defaults.settings as BankSettings;
  // A phone shows the build-up's first year, the end of the hold, the end of the fade and the terminal value.
  const phone = usePhone();

  const tables = useMemo(() => {
    const now = {
      summary: excessSummaryRows(results, quote),
      build: phone ? withColumns(buildUpTable(results), phoneBuildUpKeys(results)) : buildUpTable(results),
      grid: gridTable(results),
      implied: impliedRows(results, quote),
      assumptions: assumptionRows(settings, starting, fieldNotes, edit, ownRotce(results)),
    };
    const before = previousResults && previous
      ? {
          summary: excessSummaryRows(previousResults, quote),
          build: phone ? withColumns(buildUpTable(previousResults), phoneBuildUpKeys(results)) : buildUpTable(previousResults),
          grid: gridTable(previousResults),
          implied: impliedRows(previousResults, quote),
          assumptions: assumptionRows(previous, starting, fieldNotes, undefined, ownRotce(previousResults)),
        }
      : null;
    return { now, before };
  }, [results, previousResults, quote, settings, previous, starting, fieldNotes, edit, phone]);
  const { now, before } = tables;

  const riskFree = referenceNotes.find((note) => note.label === "Risk-free rate");
  const premium = referenceNotes.find((note) => note.label.startsWith("Equity risk premium"));
  const modelSource = `Source: model output on the settings shown. Amounts in ${moneyUnit().replace(" in ", " ")}.`;
  const assumptionsSource = `Source: the bank's filings for its returns and capital; ${riskFree ? `${riskFree.source}, ${longDate(riskFree.asOf)}` : "US Treasury"} for the risk-free rate; ${premium ? `${premium.source}, ${premium.asOf}` : "Damodaran"} for the equity risk premium; the peers' measured betas.`;

  const assumptionsExhibit = (
    <Exhibit
      id="bank-assumptions"
      title={`${capitalize(withArticle(percent(settings.costOfEquity, 2)))} cost of equity against a ROTCE of ${percent(settings.startingReturn)} fading to ${percent(settings.terminalReturn)} by year ${settings.fadeEndYear}`}
      description="Blue figures are yours to change: press Enter on one, or type over it. Each opens the note on why it starts where it does."
      actions={<Segmented label="The headline leads with" value={settings.headline} onChange={(value) => edit((current) => ({ ...current, headline: value }))} options={LEAD_OPTIONS} />}
      source={assumptionsSource}
    >
      <div className="grid grid-cols-[minmax(0,30rem)_minmax(0,1fr)] gap-x-8 gap-y-4 max-[82.5rem]:grid-cols-1">
        <div>
          <Sheet id="bank-er-assumptions" caption="Excess return settings" columns={SUMMARY_COLUMN} rows={now.assumptions} previousRows={before?.assumptions} />
          <div className="mt-3">
            <Checkbox checked={settings.addExcessCapital} onChange={(checked) => edit((current) => ({ ...current, addExcessCapital: checked }))}>
              Add CET1 above the target to the value, at face
            </Checkbox>
          </div>
        </div>
        <ol className="max-w-[78ch] list-decimal space-y-1.5 pl-5 text-ink-2 [overflow-wrap:anywhere]">
          {(defaults.notes ?? []).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ol>
      </div>
    </Exhibit>
  );

  if (!er.ok) {
    return (
      <>
        <Exhibit lead title={`The excess return cannot value ${name} on these settings`} source="Change the settings below, or undo the last edit.">
          <Notice tone="error" action={<TextButton onClick={() => store.getState().undo()}>Undo</TextButton>}>
            {er.reason}
          </Notice>
        </Exhibit>
        {assumptionsExhibit}
      </>
    );
  }

  const value = er.perShare;
  const price = results.price;
  const leadTitle =
    value === null
      ? `The excess return values ${possessive(name)} equity, but no share count is filed to put it per share`
      : price !== null
        ? `The excess return values ${name} at ${perShare(value)} a share, ${percent(Math.abs(value / price - 1), 0)} ${value >= price ? "above" : "below"} the ${perShare(price)} ${quote?.manual ? "share price entered" : "market price"}`
        : `The excess return values ${name} at ${perShare(value)} a share`;
  const grid = results.grid;
  const mid = grid ? Math.floor(grid.costsOfEquity.length / 2) : 0;
  const step = grid ? (grid.perShare[mid - 1]?.[mid] ?? null) : null;
  const centre = grid ? (grid.perShare[mid]?.[mid] ?? null) : null;
  const gridTitle =
    step !== null && centre !== null
      ? `A point lower cost of equity adds about ${perShare(Math.abs(step - centre))} a share; each column is two points of terminal ROTCE`
      : "Value per share across the cost of equity and the terminal ROTCE";
  const implied = results.impliedRotce;
  const impliedTitle =
    implied !== null
      ? `The ${perShare(price)} price implies a ROTCE of ${percent(implied)} held flat, against ${percent(results.figures?.rotce.returnOnBook)} as filed and the ${percent(settings.startingReturn)} starting ROTCE in use`
      : quote
        ? "The ROTCE the price implies cannot be solved on these settings"
        : "Enter a share price in the bar above to see the ROTCE it implies";
  const years = er.years;
  const sum = (value: number): string => `${value < 0 ? "−" : ""}${money()}${millions(Math.abs(value) / 1e6)} million`;
  const buildTitle = `Excess returns worth ${sum(er.presentValueOfExcessReturns)} over ${years.length} years and ${sum(er.terminal.presentValueOfExcess)} after, in today's money`;
  const lead = results.headline.method !== METHOD_LABEL.excessReturn;

  return (
    <>
      <Exhibit lead title={leadTitle} source={`${modelSource}${priceLine(quote)}`}>
        {lead && (
          <div className="mb-3 max-w-[78ch]">
            <Notice>
              {possessive(name).replace("'", "\u2019")} headline value is on {results.headline.method}, {perShare(results.headline.perShare)} a share{results.headline.fellBack ? ` (${results.headline.fellBack})` : ""}.{results.headline.caveat ? ` ${results.headline.caveat}` : ""} The excess return is shown here beside it.
            </Notice>
          </div>
        )}
        {er.terminal.presentValueOfExcess > 0.6 * Math.max(er.equityValue - er.composition.book, 1) && er.equityValue > er.composition.book && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">More than 60% of the value above tangible book comes after year {er.inputs.fadeEndYear}, so it rests mostly on the terminal ROTCE and the cost of equity: the grid below shows how far.</Notice>
          </div>
        )}
        <div className="max-w-[44rem]">
          <Sheet id="bank-er-summary" caption="Excess return valuation" unit={moneyUnit()} columns={SUMMARY_COLUMN} rows={now.summary} previousRows={before?.summary} />
        </div>
      </Exhibit>

      <Exhibit
        id="bank-er-implied"
        title={impliedTitle}
        description="The market-implied view: the ROTCE, the same in every year and after, at which the excess return on the other settings equals the market value."
        source={`${modelSource}${priceLine(quote)}`}
      >
        {now.implied.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="bank-er-implied" caption="The ROTCE the price implies" columns={IMPLIED_PRICE_COLUMNS} rows={now.implied} previousRows={before?.implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">No share price is available for {name}.</p>
        )}
      </Exhibit>

      <PageIndex
        items={[
          { id: "bank-assumptions", label: "Assumptions" },
          { id: "bank-er-build", label: "Build-up" },
          { id: "bank-er-grid", label: "Sensitivity" },
        ]}
      />

      {assumptionsExhibit}

      <Exhibit
        id="bank-er-build"
        title={buildTitle}
        description={`Year by year: ROTCE on the opening tangible book, what growth at the CET1 target keeps, what is paid out, and the return above the cost of equity, discounted.${phone ? ` On a phone: year 1, year ${er.inputs.holdYears}, the last at the starting ROTCE, year ${er.inputs.fadeEndYear}, where the fade ends, and the terminal value; a wider screen shows every year.` : ""}`}
        source={modelSource}
      >
        <Sheet startAtEnd id="bank-er-build" caption="Excess return year by year" unit={moneyUnit()} columns={now.build.columns} rows={now.build.rows} previousRows={before?.build.rows} />
      </Exhibit>

      <Exhibit
        id="bank-er-grid"
        title={gridTitle}
        description="Value per share. Rows are the cost of equity, columns the terminal ROTCE; the heavier row and column are the settings in use, and the reversed cell is the value they give."
        source={modelSource}
      >
        <RateRiskNote risk={results.rateRisk} />
        <Sheet id="bank-er-grid" caption="Value per share by cost of equity and terminal ROTCE" columns={now.grid.columns} rows={now.grid.rows} previousRows={before?.grid.rows} />
      </Exhibit>
    </>
  );
}
