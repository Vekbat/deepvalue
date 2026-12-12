"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Sheet } from "@/components/ui/Sheet";
import { kindTabs } from "@/workspace/kinds";
import type { PartsSettings } from "@/workspace/kinds/parts";
import { moneyUnit, multiple, percent, perShare } from "@/workspace/format";
import { amount, possessive } from "./cells";
import { HOLDINGS_COLUMNS, holdingsSummaryRows, holdingsTable, LBO_ASSUMPTION_COLUMNS, LBO_SUMMARY_COLUMN, lboAssumptionRows, lboSummaryRows, lboYearTable, phoneYearKeys } from "./lboTables";
import { withColumns } from "./valueTables";
import { usePhone } from "@/components/hooks/usePhone";
import { filingsLine, priceLine, useParts, usePartsEdit } from "./useParts";

/** The fourth tab: an LBO of a manager's fee business alone; for a conglomerate, the holdings the value rests on. */
export function PartsFeeLbo() {
  const { results } = useParts();
  return results.feeLbo ? <FeeBusinessLbo /> : <Holdings />;
}

function FeeBusinessLbo() {
  const { kind, context, company, quote, results, previousResults, defaults, store } = useParts();
  const tab = kindTabs(kind, context).fourth;
  const edit = usePartsEdit();
  const name = company.identity.name;
  const fieldNotes = useMemo(() => defaults.fieldNotes ?? {}, [defaults]);
  const starting = (defaults.settings as PartsSettings).feeLbo;
  // A phone shows years 1, 3 and 5 of the hold; a wider screen every year.
  const phone = usePhone();
  const years = useMemo(() => (phone ? (table: ReturnType<typeof lboYearTable>) => withColumns(table, phoneYearKeys(results)) : (table: ReturnType<typeof lboYearTable>) => table), [phone, results]);
  const tables = useMemo(
    () => ({
      assumptions: lboAssumptionRows(results, starting, fieldNotes, edit),
      summary: lboSummaryRows(results, quote),
      years: years(lboYearTable(results)),
    }),
    [results, starting, fieldNotes, edit, quote, years],
  );
  const before = useMemo(
    () => (previousResults ? { assumptions: lboAssumptionRows(previousResults, starting, fieldNotes, undefined), summary: lboSummaryRows(previousResults, quote), years: years(lboYearTable(previousResults)) } : null),
    [previousResults, starting, fieldNotes, quote, years],
  );
  const lbo = results.feeLbo!;
  const r = lbo.result;
  const modelSource = `Source: model output on the settings shown, from the fee parts on the Sum of the parts tab. Amounts in ${moneyUnit().replace(" in ", " ")}.`;
  const s = lbo.settings;

  const assumptions = (
    <Exhibit
      id="parts-lbo-assumptions"
      title={`Bought with ${multiple(s.leverage, 1)} fee-related earnings of debt at ${percent(s.interestRate, 2)}, growing ${percent(s.growth)} a year, held ${s.years} years for a ${percent(s.targetIrr, 0)} return`}
      description="Blue figures are yours to change: press Enter on one, or type over it. The numbered notes say where each starting value comes from. The fee business alone is bought: the performance fees, the balance sheet and any owned insurer stay as valued."
      notes={tables.assumptions.notes}
      source="Source: the fee parts' earnings and multiple from the Sum of the parts tab; the risk-free rate as of the reference date; conventional sponsor terms where noted."
    >
      <div className="max-w-[44rem]">
        <Sheet id="parts-lbo-assumptions" caption={`${tab} settings`} columns={LBO_ASSUMPTION_COLUMNS} rows={tables.assumptions.rows} previousRows={before?.assumptions.rows} />
      </div>
    </Exhibit>
  );

  if (!r || !r.ok) {
    return (
      <>
        <Exhibit lead title={`The fee business LBO cannot be run for ${name} on these settings`} source="Change the settings below, or undo the last edit.">
          <Notice tone="error" action={<TextButton onClick={() => store.getState().undo()}>Undo</TextButton>}>
            {r && !r.ok ? r.reason : "No fee part is valued: there are no fee-related earnings to buy."}
          </Notice>
        </Exhibit>
        {lbo.input && assumptions}
      </>
    );
  }

  const input = lbo.input!;
  const leadTitle = `A buyer paying the parts' ${multiple(input.entryMultiple, 2)} for the fee business earns ${percent(r.irr)} a year; a ${percent(s.targetIrr, 0)} return allows ${multiple(r.affordableMultiple, 2)}, ${results.headline.perShare === null ? "a partial sum of " : ""}${perShare(lbo.perShareAtTarget)} a share`;
  const last = r.years.at(-1)!;

  return (
    <>
      <Exhibit
        lead
        id="parts-lbo"
        title={leadTitle}
        descriptionSummary="What a fee business LBO is"
        description={`What a sponsor could pay for ${possessive(name)} fee-related earnings alone: bought at the parts' multiple with debt, the earnings grow, interest and tax are paid and the rest repays the debt; sold after ${s.years} years. The multiple a target return allows is set beside the parts' own, and the value per share it gives with every other part as valued.`}
        source={`${modelSource}${priceLine(quote)}`}
      >
        {r.affordableMultiple < input.entryMultiple && (
          <div className="mb-3 max-w-[78ch]">
            <Notice>
              At the parts&rsquo; multiple a leveraged buyer falls short of a {percent(s.targetIrr, 0)} return: the fee business is worth more to a public holder than to a sponsor on these terms, by {perShare((input.entryMultiple - r.affordableMultiple) * input.feeEarnings / (results.valuation.bridge.shares ?? 1))} a share.
            </Notice>
          </div>
        )}
        <div className="max-w-[44rem]">
          <Sheet id="parts-lbo" caption={tab} unit={moneyUnit()} columns={LBO_SUMMARY_COLUMN} rows={tables.summary} previousRows={before?.summary} />
        </div>
      </Exhibit>

      <PageIndex
        items={[
          { id: "parts-lbo-assumptions", label: "Assumptions" },
          { id: "parts-lbo-years", label: "Year by year" },
        ]}
      />

      {assumptions}

      <Exhibit
        id="parts-lbo-years"
        title={`${last.debtEnd <= 0.5e6 ? `The ${amount(r.entry.debt)} of debt is repaid within` : `Debt falls from ${amount(r.entry.debt)} to ${amount(last.debtEnd)} over`} ${r.years.length} years${last.cashEnd > 0 ? `, with ${amount(last.cashEnd)} of cash built` : ""}`}
        description={`Year by year: fee-related earnings grown, interest on the opening debt, tax, and every dollar left repaying debt.${phone ? " On a phone: the first, middle and last years; a wider screen shows every year." : ""}`}
        source={modelSource}
      >
        <Sheet id="parts-lbo-years" caption="Fee business year by year" unit={moneyUnit()} columns={tables.years.columns} rows={tables.years.rows} previousRows={before?.years.rows} />
      </Exhibit>
    </>
  );
}

function Holdings() {
  const { kind, context, company, quote, results, sources } = useParts();
  const tab = kindTabs(kind, context).fourth;
  const name = company.identity.name;
  const summary = useMemo(() => holdingsSummaryRows(results), [results]);
  const byYear = useMemo(() => holdingsTable(company), [company]);
  const filings = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const listed = results.valuation.parts.find((p) => p.id === "listedEquities");
  const cash = results.valuation.parts.find((p) => p.id === "cashAndTreasuries");
  const insurance = results.valuation.parts.find((p) => p.claims.some((claim) => /float/i.test(claim.label)));
  const float = insurance?.claims.find((claim) => /float/i.test(claim.label)) ?? null;
  const title =
    listed?.metric && cash?.metric
      ? `${name} holds ${amount(listed.metric.value)} of listed equities and ${amount(cash.metric.value)} of cash and Treasuries${float ? `, funded in part by ${amount(float.value)} of float` : ""}`
      : `The holdings ${possessive(name)} value rests on`;
  const held = [listed?.value, cash?.value, insurance?.value].filter((v): v is number => typeof v === "number").reduce((s, v) => s + v, 0);

  return (
    <>
      <Exhibit
        lead
        id="parts-holdings"
        title={title}
        descriptionSummary="What the holdings and float are"
        description={`${name} has no fee business to buy, so this tab shows what its value rests on beside its businesses: the listed equities at market less tax on the gain, the cash and Treasuries at face, and the insurers' other investments at book less the float, which is a claim on all of them. Together they are ${amount(held)} of the sum of the parts.`}
        source={`${filings}${priceLine(quote)}`}
      >
        {summary.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="parts-holdings" caption="The holdings in the sum" unit={moneyUnit()} columns={HOLDINGS_COLUMNS} rows={summary} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">No holdings are filed for {name}.</p>
        )}
      </Exhibit>
      <Exhibit
        id="parts-holdings-years"
        title="The holdings and the float, by year"
        description="Each as filed or derived from the filings, with the gain the tax is taken on and the share of the investments the float funds."
        source={filings}
      >
        {byYear.rows.length > 0 ? (
          <Sheet startAtEnd id="parts-holdings-years" caption={`${tab} by year`} unit={moneyUnit()} columns={byYear.columns} rows={byYear.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No holdings are filed for any fiscal year.</p>
        )}
      </Exhibit>
    </>
  );
}
