"use client";

import { discountStress, effectiveTerminalMethod, terminalCashFlow } from "@/engines/dcf/engine";
import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { longDate, millions, percent, perShare, priceAttribution, priceName, projectionStart, signedPercent, money, moneyMillions, moneyUnit } from "@/workspace/format";
import type { DcfSettings, WorkspaceResults } from "@/workspace/model";
import { setDcfSetting, setInvestmentsAsCash, setValuationDate } from "@/workspace/store";
import {
  CASE_LABEL,
  dcfProjectionRows,
  dcfSummaryRows,
  impliedTitle,
  reverseRows,
  sensitivityRows,
  terminalRows,
  waccRows,
} from "@/workspace/tables/dcf";
import { Checkbox } from "@/components/ui/Checkbox";
import { useValuationLead } from "./useFootballField";
import { DIAGNOSTIC_DCF } from "@/workspace/valuationNotice";
import { possessive } from "@/workspace/kinds/operating";
import { AssumptionsExhibit } from "./AssumptionsExhibit";

/** What the valuation date means against the accounts and the rates, in a line. */
function staleValuation(periodEnd: string, valuationDate: string | null, ratesAsOf: string | null): string {
  const at = valuationDate ?? periodEnd;
  const years = (Date.parse(at) - Date.parse(periodEnd)) / (365 * 86_400_000);
  const rates = ratesAsOf ? ` The rates are those of ${longDate(ratesAsOf)}.` : "";
  if (years > 1) {
    return `More than a year after the accounts' period end (${longDate(periodEnd)}): the first projected year has passed, so newer accounts would value it better.${rates}`;
  }
  if (ratesAsOf && Math.abs(Date.parse(ratesAsOf) - Date.parse(at)) > 180 * 86_400_000) {
    return `Valued at ${longDate(at)}, the accounts' period end. The rates are those of ${longDate(ratesAsOf)}: set the date nearer to them, or the rates to that date.`;
  }
  return `The part of year one already passed follows from this date.${rates}`;
}

export function DcfTab() {
  const { store, notes, results, previousResults, defaults, quote, company, industry, referenceNotes, fieldNotes } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const previous = useWorkspaceState((state) => state.previous);
  const edit = store.getState().edit;
  const activeCase = inputs.activeCase;
  const { withheld } = useValuationLead(activeCase);
  const output = results.dcf[activeCase];
  const marketPrice = quote?.price ?? null;
  const name = company.identity.name;

  const set = <K extends keyof DcfSettings>(field: K, value: DcfSettings[K]): void =>
    edit((current) => setDcfSetting(current, field, value));

  // Each table is built twice: on the current inputs, and on the inputs before
  // the last edit, so the figures that moved can be marked.
  const build = useMemo(() => {
    const tables = (r: WorkspaceResults, i: typeof inputs) => {
      const o = r.dcf[i.activeCase];
      return {
        summary: dcfSummaryRows(r, marketPrice, i),
        projection: dcfProjectionRows(o, r.dcfAssumptions[i.activeCase], projectionStart(company), r.financeArm ?? null),
        wacc: waccRows(i, defaults, o, industry, edit),
        terminal: terminalRows(i, defaults, o, edit),
        growthGrid: sensitivityRows(o.sensitivityWACCvsTerminalGrowth, "percent", "Value per share at this WACC and terminal growth rate, with the other assumptions unchanged."),
        // This grid values the terminal year on the exit multiple alone. Unless that is the method in use, its centre is
        // not the headline value, so it is not reversed out as if it were.
        multipleGrid: sensitivityRows(
          o.sensitivityWACCvsExitMultiple,
          "multiple",
          "Value per share at this WACC and exit multiple, valuing the terminal year on the exit multiple alone.",
          i.dcf.terminalValueMethod === "exitMultiple",
        ),
        reverse: reverseRows(o, i.dcf.terminalGrowthRate, quote, r.financeArm?.arm ?? null),
      };
    };
    return { now: tables(results, inputs), before: previous && previousResults ? tables(previousResults, previous) : null };
  }, [results, previousResults, inputs, previous, defaults, industry, edit, marketPrice, company, quote]);
  const { now, before } = build;

  // Rows that rest on an estimated or missing line carry a reference mark, with the note at the exhibit's foot.
  const marked = useMemo(() => {
    const caveats = caveatsFor(company, fieldNotes);
    return {
      summary: annotate([now.summary.rows], caveats, { evEbitda: "ebitda" }),
      projection: annotate([now.projection.rows], caveats),
    };
  }, [now, company, fieldNotes]);

  if (output.projectedFinancials.length === 0) {
    // The assumptions stay on screen below the error, with Undo beside it, so the edit that caused it can be changed.
    return (
      <>
        <Exhibit title="The DCF cannot be computed with these assumptions" source="Change the assumptions below, or undo the last edit.">
          <div className="space-y-2">
            {output.errors.map((error) => (
              <Notice key={error} tone="error" action={<TextButton onClick={() => store.getState().undo()}>Undo</TextButton>}>
                {error}
              </Notice>
            ))}
          </div>
        </Exhibit>
        <AssumptionsExhibit scope="dcf" />
      </>
    );
  }

  const selectedValue = output.impliedSharePrice;
  const low = results.dcf.downside.impliedSharePrice;
  const high = results.dcf.upside.impliedSharePrice;
  // When terminal growth reaches WACC the perpetuity method has no value, and a blend falls back to the exit multiple alone.
  // The page says so in the title and in plain words, rather than showing a "blend" that is not one.
  const fellBack = output.terminalValue.perpetuityGrowthTV === null && inputs.dcf.terminalValueMethod !== "exitMultiple";
  const opening = fellBack ? `On the exit multiple alone, the discounted cash flow (DCF) values` : `A discounted cash flow (DCF) values`;
  const summaryTitle = withheld ? DIAGNOSTIC_DCF :
    marketPrice !== null && marketPrice > 0
      ? `${opening} ${name} at ${perShare(selectedValue)} a share in the ${CASE_LABEL[activeCase].toLowerCase()} case, ${signedPercent(selectedValue / marketPrice - 1, 0).replace("+", "").replace("−", "")} ${selectedValue >= marketPrice ? "above" : "below"} the ${perShare(marketPrice)} ${priceName(quote!)}`
      : `${opening} ${name} at ${perShare(selectedValue)} a share in the ${CASE_LABEL[activeCase].toLowerCase()} case, in a range of ${perShare(low)} to ${perShare(high)}`;
  const plainError = (message: string): string =>
    /^WACC \(.*must exceed terminal growth/.test(message)
      ? `Terminal growth (${percent(inputs.dcf.terminalGrowthRate, 2)}) is at or above WACC (${percent(output.wacc.wacc, 2)}), so the perpetuity method has no finite value${
          fellBack ? " and the value below uses the exit multiple alone" : ""
        }. Lower terminal growth or raise WACC, or undo the last edit.`
      : message;

  const years = output.projectedFinancials;
  const assumptions = results.dcfAssumptions[activeCase];
  const perpetuity = effectiveTerminalMethod(assumptions) !== "exitMultiple";
  const riskCases = [
    ["WACC −100 bp", discountStress(output, assumptions, -0.01)],
    ["WACC +100 bp", discountStress(output, assumptions, 0.01)],
    ...(perpetuity ? [["WACC +100 bp, terminal growth −50 bp", discountStress(output, assumptions, 0.01, -0.005)] as const] : []),
  ] as const;
  const affiliate = notes.find(note => note.startsWith("Affiliate review."));
  const firstCashFlow = years[0]!.ufcf;
  const lastCashFlow = years.at(-1)!.ufcf;
  const projectionTitle = `Unlevered free cash flow ${lastCashFlow >= firstCashFlow ? "grows" : "falls"} from ${money()}${millions(firstCashFlow)} million to ${money()}${millions(lastCashFlow)} million over ${years.length} years`;

  const waccTitle = output.wacc.isOverride
    ? `A ${percent(output.wacc.wacc, 2)} discount rate, set directly`
    : `A ${percent(output.wacc.wacc, 2)} discount rate, from a ${percent(output.wacc.costOfEquity, 2)} cost of equity and a ${percent(output.wacc.afterTaxCostOfDebt, 2)} after-tax cost of debt`;

  const terminalShare = output.terminalValue.tvAsPctOfEV;
  const terminalTitle = `Terminal value is ${percent(terminalShare, 0)} of enterprise value`;

  const grid = output.sensitivityWACCvsTerminalGrowth;
  const mid = Math.floor(grid.rowValues.length / 2);
  const step = grid.matrix[mid - 1]?.[mid] !== undefined && grid.matrix[mid + 1]?.[mid] !== undefined
    ? (grid.matrix[mid - 1]![mid]! - grid.matrix[mid + 1]![mid]!) / 2
    : null;
  const sensitivityTitle =
    step !== null && Number.isFinite(step)
      ? `Half a point of WACC moves the value by about ${perShare(Math.abs(step))} a share`
      : "Value per share across WACC and terminal assumptions";

  const reverseTitle = (marketPrice !== null ? impliedTitle(output, quote, results.financeArm?.arm ?? null) : null) ?? "Enter a share price in the bar above to see the growth and margin it implies";

  // With no share price the engine notes that it skipped the reverse DCF; that exhibit says so itself.
  const modelWarnings = output.warnings.filter((message) => !message.startsWith("Current price"));

  const caseNote = `Showing the ${CASE_LABEL[activeCase].toLowerCase()} case.`;
  const modelSource = `Source: model output on the assumptions shown. ${caseNote} Amounts in ${moneyMillions()} unless stated.`;
  const riskFree = referenceNotes.find((note) => note.label === "Risk-free rate");
  const premium = referenceNotes.find((note) => note.label.startsWith("Equity risk premium"));

  return (
    <>
      <Exhibit lead title={summaryTitle} notes={marked.summary.notes} source={`Source: model output for each case.${quote ? ` ${priceAttribution(quote)}` : ""}`}>
        {withheld && <Notice tone="warning">{withheld} These calculations are excluded from valuation rankings.</Notice>}
        {affiliate && <Notice tone="warning">{affiliate}</Notice>}
        {output.errors.length + modelWarnings.length > 0 && (
          <div className="mb-3 space-y-2">
            {output.errors.map((message) => (
              <Notice key={message} tone="error" action={<TextButton onClick={() => store.getState().undo()}>Undo</TextButton>}>
                {plainError(message)}
              </Notice>
            ))}
            {modelWarnings.map((message) => (
              <Notice key={message} tone="warning">
                {message}
              </Notice>
            ))}
          </div>
        )}
        {terminalShare > 0.8 && (
          <div className="mb-3">
            <Notice tone="warning">
              {percent(terminalShare, 0)} of the value comes from the terminal value, so the result depends mostly on the
              terminal growth rate and exit multiple.
            </Notice>
          </div>
        )}
        <Sheet id="dcf-summary" caption="DCF valuation by case" unit={moneyUnit()} columns={now.summary.columns} rows={marked.summary.tables[0]!} previousRows={before?.summary.rows} />
      </Exhibit>

      {!withheld && !output.errors.length && (
        <Exhibit
          title={CASE_LABEL[activeCase] + " case · discount rate stress"}
          source="Per share, holding the operating forecast and equity bridge fixed. A negative result represents a shortfall after senior claims."
        >
          <dl className="grid gap-x-5 gap-y-2 text-sm tabular-nums sm:grid-cols-3">
            {riskCases.map(([label, price]) => (
              <div key={label} className="flex items-baseline justify-between gap-2 border-b border-rule pb-2 sm:block">
                <dt className="text-ink-2">{label}</dt>
                <dd className="font-semibold">{price === null ? "Unavailable" : perShare(price)}</dd>
              </div>
            ))}
          </dl>
          {perpetuity && (
            <p className="mt-3 text-sm text-ink-2">
              Free cash flow moves from {money()}{millions(lastCashFlow)}m in year {years.length} to{" "}
              {money()}{millions(terminalCashFlow(years.at(-1)!, assumptions.terminalGrowthRate, assumptions))}m
              in the first perpetuity year at {percent(assumptions.terminalGrowthRate, 2)} growth.
              {" "}{assumptions.normaliseTerminalYear
                ? "Replacement investment and growth in fixed assets and working capital determine the transition."
                : "The last forecast cash flow grows at the terminal rate without a separate replacement schedule."}
            </p>
          )}
        </Exhibit>
      )}

      <Exhibit
        id="dcf-reverse"
        title={reverseTitle}
        description="The market-implied view: what would have to be true for the DCF to agree with the share price. Each implied figure moves one assumption alone, the rest held as in the DCF."
        source={`${modelSource}${quote ? ` ${priceAttribution(quote)}` : ""}`}
      >
        <Sheet id={`dcf-reverse-${activeCase}`} caption="The DCF beside what the share price implies" columns={now.reverse.columns} rows={now.reverse.rows} previousRows={before?.reverse.rows} />
      </Exhibit>

      <PageIndex
        items={[
          { id: "assumptions", label: "Operating assumptions" },
          { id: "dcf-projection", label: "Projection" },
          { id: "dcf-wacc", label: "Discount rate" },
          { id: "dcf-terminal", label: "Terminal value" },
          { id: "dcf-sensitivity", label: "Sensitivity" },
        ]}
      />

      <AssumptionsExhibit scope="dcf" />

      <Exhibit id="dcf-projection" title={projectionTitle} notes={marked.projection.notes} source={modelSource}>
        {results.financeArm && (
          <div className="mb-4 max-w-[78ch]">
            <Notice>
              To estimate industrial cash flow, {possessive(results.financeArm.arm)} EBITDA ({money()}{millions(results.financeArm.ebitda)} million over the last twelve months) and its D&amp;A ({money()}
              {millions(results.financeArm.da)} million) are taken out of each year at their share of revenue ({percent(results.financeArm.ebitdaShare, 1)} and {percent(results.financeArm.daShare, 1)}), so
              EBITDA and the EBITDA margin here are below the consolidated figures in the assumptions above. The margin is still measured against consolidated revenue. Capital spending and working capital use consolidated ratios. {results.financeArm.arm} is added in the bridge at {results.financeArm.multiple.toFixed(2)}x its book equity.
            </Notice>
          </div>
        )}
        <Sheet id={`dcf-projection-${activeCase}`} caption="DCF projections" unit={moneyUnit()} columns={now.projection.columns} rows={marked.projection.tables[0]!} previousRows={before?.projection.rows} />
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit id="dcf-wacc"
          title={waccTitle}
          source={
            <>
              Source: {riskFree ? `${riskFree.source}, ${longDate(riskFree.asOf)}` : "US Treasury"}; {premium ? `${premium.source}, ${premium.asOf}` : "Damodaran"}.
              {!industry.matched && " No industry match was found for this company, so the whole-market beta is the starting value."}
            </>
          }
        >
          <Sheet id="dcf-wacc" caption="Cost of capital" columns={now.wacc.columns} rows={now.wacc.rows} previousRows={before?.wacc.rows} />
        </Exhibit>

        <Exhibit id="dcf-terminal"
          title={terminalTitle}
          actions={
            <Segmented
              label="Terminal value method"
              value={inputs.dcf.terminalValueMethod}
              onChange={(value) => set("terminalValueMethod", value)}
              options={[
                { value: "perpetuity", label: "Perpetuity" },
                { value: "exitMultiple", label: "Exit multiple" },
                { value: "blended", label: "Blend" },
              ]}
            />
          }
          source={modelSource}
        >
          <Sheet id="dcf-terminal" caption="Terminal value and equity bridge inputs" unit={moneyUnit()} columns={now.terminal.columns} rows={now.terminal.rows} previousRows={before?.terminal.rows} />
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5">
            <Checkbox checked={inputs.dcf.useMidYearConvention} onChange={(checked) => set("useMidYearConvention", checked)}>
              Discount at mid-year
            </Checkbox>
            <Checkbox checked={inputs.dcf.addBackSBC} onChange={(checked) => set("addBackSBC", checked)}>
              Add back stock-based compensation
            </Checkbox>
            <Checkbox checked={inputs.dcf.normaliseTerminalYear} onChange={(checked) => set("normaliseTerminalYear", checked)}>
              Normalise the final year (reinvest for growth)
            </Checkbox>
            <Checkbox checked={inputs.investmentsAsCash} onChange={(checked) => edit((current) => setInvestmentsAsCash(current, checked))}>
              Count long-term investments as cash
            </Checkbox>
            <Checkbox checked={inputs.dcf.includeLeases} onChange={(checked) => set("includeLeases", checked)}>
              Take lease liabilities off equity value
            </Checkbox>
          </div>
          {inputs.dcf.periodEnd && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <label className="flex items-center gap-2">
                <span>Valuation date</span>
                <input
                  type="date"
                  className="h-8 rounded-control border border-rule-strong bg-paper px-2 tabular-nums"
                  value={(inputs.dcf.valuationDate ?? inputs.dcf.periodEnd).slice(0, 10)}
                  min={inputs.dcf.periodEnd.slice(0, 10)}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value) edit((current) => setValuationDate(current, value));
                  }}
                />
              </label>
              <span className="text-note text-ink-2">
                {staleValuation(inputs.dcf.periodEnd, inputs.dcf.valuationDate, riskFree?.asOf ?? null)}
              </span>
            </div>
          )}
        </Exhibit>
      </div>

      <Exhibit id="dcf-sensitivity"
        title={sensitivityTitle}
        description="Value per share. Rows are WACC. The heavier row and column are the assumptions in use, and the reversed cell is the value they give."
        source={modelSource}
      >
        <div className="space-y-6">
          <div>
            <h3 className="mb-1.5 font-semibold">Against terminal growth rate</h3>
            <Sheet id={`dcf-grid-growth-${activeCase}`} caption="Value per share by WACC and terminal growth" columns={now.growthGrid.columns} rows={now.growthGrid.rows} previousRows={before?.growthGrid.rows} />
          </div>
          <div>
            <h3 className="mb-1.5 font-semibold">
              Against exit multiple
              {inputs.dcf.terminalValueMethod !== "exitMultiple" && (
                <span className="font-normal text-ink-2"> · on the exit multiple alone, so its centre is not the value in use</span>
              )}
            </h3>
            <Sheet id={`dcf-grid-multiple-${activeCase}`} caption="Value per share by WACC and exit multiple" columns={now.multipleGrid.columns} rows={now.multipleGrid.rows} previousRows={before?.multipleGrid.rows} />
          </div>
        </div>
      </Exhibit>

    </>
  );
}
