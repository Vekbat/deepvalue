"use client";

import { RateRiskNote } from "../RateRiskNote";
import { useMemo } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { usePhone } from "@/components/hooks/usePhone";
import { useKindState } from "@/components/workspace/KindProvider";
import { METHOD_LABEL, type InsurerHeadlineMethod, type InsurerSettings } from "@/workspace/kinds/insurer";
import { longDate, millions, money, moneyUnit, percent, perShare } from "@/workspace/format";
import { BASIS_WORDS, capitalize, latestReturn, possessive, withArticle } from "./cells";
import { ASSUMPTION_COLUMNS, assumptionRows, buildUpTable, excessSummaryRows, gridTable, IMPLIED_PRICE_COLUMNS, impliedRows, phoneBuildUpKeys, SUMMARY_COLUMN, withColumns } from "./valueTables";
import { priceLine, useInsurer, useInsurerEdit } from "./useInsurer";

const LEAD_OPTIONS: { value: InsurerHeadlineMethod; label: string }[] = [
  { value: "excessReturn", label: "Excess return" },
  { value: "priceEarnings", label: "P / E" },
];

/** The value tab: assumptions, the result, the year-by-year build-up, the grid, and the return the price implies. */
export function InsurerValue() {
  const { company, quote, results, previousResults, defaults, referenceNotes, store } = useInsurer();
  const edit = useInsurerEdit();
  const settings = useKindState<InsurerSettings, InsurerSettings>((state) => state.settings);
  const previous = useKindState<InsurerSettings, InsurerSettings | null>((state) => state.previous);
  const name = company.identity.name;
  const er = results.excessReturn;
  const fieldNotes = useMemo(() => defaults.fieldNotes ?? {}, [defaults]);
  const starting = defaults.settings as InsurerSettings;
  const words = BASIS_WORDS[settings.equityBasis];
  // A phone shows the build-up's first year, the end of the hold, the end of the fade and the terminal value.
  const phone = usePhone();

  const tables = useMemo(() => {
    const now = {
      summary: excessSummaryRows(results, quote),
      build: phone ? withColumns(buildUpTable(results), phoneBuildUpKeys(results)) : buildUpTable(results),
      grid: gridTable(results, phone),
      implied: impliedRows(results, quote),
      assumptions: assumptionRows(settings, starting, fieldNotes, edit),
    };
    const before =
      previousResults && previous
        ? {
            summary: excessSummaryRows(previousResults, quote),
            build: phone ? withColumns(buildUpTable(previousResults), phoneBuildUpKeys(results)) : buildUpTable(previousResults),
            grid: gridTable(previousResults, phone),
            implied: impliedRows(previousResults, quote),
            assumptions: assumptionRows(previous, starting, fieldNotes, undefined),
          }
        : null;
    return { now, before };
  }, [results, previousResults, quote, settings, previous, starting, fieldNotes, edit, phone]);
  const { now, before } = tables;

  const riskFree = referenceNotes.find((note) => note.label === "Risk-free rate");
  const premium = referenceNotes.find((note) => note.label.startsWith("Equity risk premium"));
  const modelSource = `Source: model output on the settings shown. Amounts in ${moneyUnit().replace(" in ", " ")}.`;
  const assumptionsSource = `Source: the insurer's filings for its returns, premiums and assets; ${riskFree ? `${riskFree.source}, ${longDate(riskFree.asOf)}` : "US Treasury"} for the risk-free rate; ${premium ? `${premium.source}, ${premium.asOf}` : "Damodaran"} for the equity risk premium; the peers' measured betas.`;

  const assumptionsExhibit = (
    <Exhibit
      id="insurer-assumptions"
      title={`${capitalize(withArticle(percent(settings.costOfEquity, 2)))} cost of equity against ${withArticle(percent(settings.startingReturn))} ${words.roe} fading to ${percent(settings.terminalReturn)} by year ${settings.fadeEndYear}`}
      description="Blue figures are yours to change: press Enter on one, or type over it. The numbered notes say where each starting value comes from."
      actions={<Segmented label="The headline leads with" value={settings.headline} onChange={(value) => edit((current) => ({ ...current, headline: value }))} options={LEAD_OPTIONS} />}
      notes={now.assumptions.notes}
      source={assumptionsSource}
    >
      <div className="max-w-[44rem]">
        <Sheet id="insurer-er-assumptions" caption="Excess return settings" columns={ASSUMPTION_COLUMNS} rows={now.assumptions.rows} previousRows={before?.assumptions.rows} />
        {settings.capitalTarget !== null && (
          <div className="mt-3">
            <Checkbox checked={settings.addExcessCapital} onChange={(checked) => edit((current) => ({ ...current, addExcessCapital: checked }))}>
              Add equity above the target to the value at face, and take a shortfall off it
            </Checkbox>
          </div>
        )}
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
        ? `The excess return on ${words.book} puts ${name} at ${perShare(value)} a share, ${percent(Math.abs(value / price - 1), 0)} ${value >= price ? "above" : "below"} the ${perShare(price)} ${quote?.manual ? "share price entered" : "market price"}`
        : `The excess return on ${words.book} puts ${name} at ${perShare(value)} a share`;
  const grid = results.grid;
  const mid = grid ? Math.floor(grid.costsOfEquity.length / 2) : 0;
  const step = grid ? (grid.perShare[mid - 1]?.[mid] ?? null) : null;
  const centre = grid ? (grid.perShare[mid]?.[mid] ?? null) : null;
  const gridTitle =
    step !== null && centre !== null
      ? `A point lower cost of equity adds about ${perShare(Math.abs(step - centre))} a share; each column is two points of terminal ${words.roe}`
      : `Value per share across the cost of equity and the terminal ${words.roe}`;
  const implied = results.impliedReturn;
  const impliedTitle =
    implied !== null
      ? `The ${perShare(price)} price implies ${withArticle(percent(implied))} ${words.roe} held flat, against ${percent(latestReturn(results))} as filed and the ${percent(settings.startingReturn)} starting ${words.roe} in use`
      : quote
        ? `The ${words.roe} the price implies cannot be solved on these settings`
        : `Enter a share price in the bar above to see the ${words.roe} it implies`;
  const sum = (amount: number): string => `${amount < 0 ? "−" : ""}${money()}${millions(Math.abs(amount) / 1e6)} million`;
  const buildTitle = `Excess returns worth ${sum(er.presentValueOfExcessReturns)} over ${er.years.length} years and ${sum(er.terminal.presentValueOfExcess)} after, in today's money`;
  const lead = results.headline.method !== METHOD_LABEL[settings.equityBasis];

  return (
    <>
      <Exhibit
        lead
        title={leadTitle}
        descriptionSummary="What an excess return valuation is"
        description={`An excess return valuation: ${words.book} today, plus what the insurer is expected to earn above its cost of equity (what owners require) each year, in today's money. ${capitalize(words.plainRoe)} is net income to common over that ${words.short}.`}
        source={`${modelSource}${priceLine(quote)}`}
      >
        {lead && (
          <div className="mb-3 max-w-[78ch]">
            <Notice>
              {possessive(name).replace("'", "’")} headline value is on {results.headline.method}, {perShare(results.headline.perShare)} a share{results.headline.fellBack ? ` (${results.headline.fellBack})` : ""}. The excess return is shown here beside it.
            </Notice>
          </div>
        )}
        {er.terminal.presentValueOfExcess > 0.6 * Math.max(er.equityValue - er.composition.book, 1) && er.equityValue > er.composition.book && (
          <div className="mb-3 max-w-[78ch]">
            <Notice tone="warning">
              More than 60% of the value above {words.book} comes after year {er.inputs.fadeEndYear}, so it rests mostly on the terminal {words.roe} and the cost of equity: the grid below shows how far.
            </Notice>
          </div>
        )}
        <div className="max-w-[44rem]">
          <Sheet id="insurer-er-summary" caption="Excess return valuation" unit={moneyUnit()} columns={SUMMARY_COLUMN} rows={now.summary} previousRows={before?.summary} />
        </div>
      </Exhibit>

      <Exhibit
        id="insurer-er-implied"
        title={impliedTitle}
        description={`The market-implied view: the ${words.roe}, the same in every year and after, at which the excess return on the other settings equals the market value.`}
        source={`${modelSource}${priceLine(quote)}`}
      >
        {now.implied.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="insurer-er-implied" caption={`The ${words.roe} the price implies`} columns={IMPLIED_PRICE_COLUMNS} rows={now.implied} previousRows={before?.implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">No share price is available for {name}.</p>
        )}
      </Exhibit>

      <PageIndex
        items={[
          { id: "insurer-assumptions", label: "Assumptions" },
          { id: "insurer-er-build", label: "Build-up" },
          { id: "insurer-er-grid", label: "Sensitivity" },
        ]}
      />

      {assumptionsExhibit}

      <Exhibit
        id="insurer-er-build"
        title={buildTitle}
        description={`Year by year: ${words.roe} on the opening ${words.short}, what growth at the capital target keeps, what is paid out, and the return above the cost of equity, discounted.${phone ? ` On a phone: year 1, year ${er.inputs.holdYears}, the last at the starting ${words.roe}, year ${er.inputs.fadeEndYear}, where the fade ends, and the terminal value; a wider screen shows every year.` : ""}`}
        source={modelSource}
      >
        <Sheet startAtEnd id="insurer-er-build" caption="Excess return year by year" unit={moneyUnit()} columns={now.build.columns} rows={now.build.rows} previousRows={before?.build.rows} />
      </Exhibit>

      <Exhibit
        id="insurer-er-grid"
        title={gridTitle}
        description={`Value per share. Rows are the cost of equity, columns the terminal ${words.roe}; the heavier row and column are the settings in use, and the reversed cell is the value they give.`}
        source="Source: model output on the settings shown. Values in $ a share."
      >
        <RateRiskNote risk={results.rateRisk} />
        <Sheet id="insurer-er-grid" caption={`Value per share by cost of equity and terminal ${words.roe}`} columns={now.grid.columns} rows={now.grid.rows} previousRows={before?.grid.rows} />
      </Exhibit>
    </>
  );
}
