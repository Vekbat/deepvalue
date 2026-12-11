"use client";
import { isNavMethod } from "@/workspace/kinds/reit";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Sheet } from "@/components/ui/Sheet";
import { longDate, money, moneyUnit, percent, perShare, priceAttribution, priceName } from "@/workspace/format";
import {
  ASSUMPTION_COLUMNS,
  assumptionRows,
  capRateColumns,
  capRateStripRows,
  DDM_FIELDS,
  ddmColumns,
  ddmRows,
  ddmSummaryRows,
  NAV_FIELDS,
  navBuildRows,
  navResultRows,
  phoneDdmKeys,
  withColumns,
} from "./navTables";
import { usePhone, useReit } from "./useReit";

/** What net asset value and a cap rate are, said once at the head of the tab. */
const NAV_TERMS =
  "Net asset value (NAV) is what the properties are worth at a cap rate (the yield on net operating income, NOI, rent less property costs, that a buyer accepts), plus other assets, less debt and everything that ranks ahead of the common shares.";

/** The value tab: net asset value, built from NOI to a value per share, with the FFO dividend discount beside it. */
export function ReitNav() {
  const { company, quote, results, previousResults, settings, defaultSettings, fieldNotes, set, store, referenceNotes, notes } = useReit();
  const name = company.identity.name;
  const { valuation } = results;
  const nav = valuation.nav;

  const build = useMemo(() => {
    const tables = (r: typeof results) => ({
      result: navResultRows(r, quote),
      build: navBuildRows(r, company, fieldNotes, set),
      ddm: ddmRows(r),
      ddmSummary: ddmSummaryRows(r),
      strip: capRateStripRows(r),
    });
    return { now: tables(results), before: previousResults ? tables(previousResults) : null };
  }, [results, previousResults, quote, company, fieldNotes, set]);
  const { now, before } = build;
  // On a phone the dividend discount's years are cut to the first, the last and the terminal value.
  const phone = usePhone();
  const ddmKeys = phone ? phoneDdmKeys(results) : ddmColumns(results).map((column) => column.key);
  const ddmTable = withColumns(ddmColumns(results), now.ddm, ddmKeys);
  const ddmBefore = before ? withColumns(ddmColumns(results), before.ddm, ddmKeys).rows : undefined;
  const navAssumptions = useMemo(() => assumptionRows(NAV_FIELDS, settings, defaultSettings, fieldNotes, set), [settings, defaultSettings, fieldNotes, set]);
  const ddmAssumptions = useMemo(() => assumptionRows(DDM_FIELDS, settings, defaultSettings, fieldNotes, set), [settings, defaultSettings, fieldNotes, set]);

  const price = quote?.price ?? null;
  const title =
    nav.perShare === null
      ? `Net asset value cannot be found for ${name}: ${nav.reason ?? valuation.claimsReason ?? "a figure it needs is not filed"}`
      : price !== null && price > 0
        ? `Net asset value is ${perShare(nav.perShare)} a share and unit at a ${percent(settings.capRate, 2)} cap rate, ${percent(Math.abs(nav.perShare / price - 1), 0)} ${nav.perShare >= price ? "above" : "below"} the ${perShare(price)} ${priceName(quote!)}`
        : `Net asset value is ${perShare(nav.perShare)} a share and unit at a ${percent(settings.capRate, 2)} cap rate`;
  const leads = isNavMethod(results.headline.method);
  const ddm = valuation.dividendDiscount;
  const ddmTitle = ddm.ok && ddm.perShare !== null
    ? `The FFO dividend discount gives ${perShare(ddm.perShare)} a share${nav.perShare !== null ? `, ${percent(Math.abs(ddm.perShare / nav.perShare - 1), 0)} ${ddm.perShare >= nav.perShare ? "above" : "below"} the net asset value` : ""}`
    : "The FFO dividend discount cannot be computed";
  const property = nav.propertyValue;
  const gross = nav.grossAssetValue;
  const buildTitle =
    property !== null && gross !== null && gross > 0
      ? `The operating properties are ${percent(property / gross, 0)} of gross asset value; debt and other claims take ${percent(1 - (nav.netAssetValue ?? 0) / gross, 0)} of it`
      : "From NOI to net asset value per share";
  const strip = valuation.capRate.byCapRate;
  const step = strip.length >= 3 && strip[1]?.perShare != null && strip[strip.length - 2]?.perShare != null ? Math.abs(strip[1]!.perShare! - strip[strip.length - 2]!.perShare!) / 2 : null;
  const stripTitle = step !== null ? `A quarter point on the cap rate moves net asset value by about ${perShare(step)} a share` : "Net asset value by cap rate";
  const riskFree = referenceNotes.find((note) => note.label === "Risk-free rate");
  const modelSource = `Source: model output on the settings shown; NOI, the balance sheet and the share count from the company's filings on SEC EDGAR. Amounts in ${moneyUnit().replace(" in ", " ")} unless stated.`;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={`${leads ? `The headline uses ${results.headline.method.charAt(0).toLowerCase()}${results.headline.method.slice(1)}.` : `The headline uses ${results.headline.method.toLowerCase()}; net asset value is shown beside it.`} ${NAV_TERMS}`}
        source={`Source: model output on the settings below.${quote ? ` ${priceAttribution(quote)}` : ""}`}
      >
        {!nav.ok && (
          <div className="mb-3">
            <Notice tone="error" action={<TextButton onClick={() => store.getState().undo()}>Undo</TextButton>}>
              {nav.reason}
            </Notice>
          </div>
        )}
        <div className="max-w-[40rem]">
          <Sheet id="nav-result" caption="Net asset value against the price" columns={[{ key: "value", label: "Per share" }]} rows={now.result} previousRows={before?.result} />
        </div>
      </Exhibit>

      <PageIndex
        items={[
          { id: "nav-assumptions", label: "Assumptions" },
          { id: "nav-build", label: "The build" },
          { id: "nav-ddm", label: "Dividend discount" },
          { id: "nav-cap-rate", label: "By cap rate" },
        ]}
      />

      <Exhibit
        id="nav-assumptions"
        title={`A ${percent(settings.capRate, 2)} cap rate on in-place NOI`}
        description="Figures in blue can be edited; press Enter on one, or type over it. The numbered notes say where each starting value comes from."
        notes={navAssumptions.notes}
        source={`Source: starting values from the property type and the peers' saved figures.${notes.length > 0 ? ` ${notes[0]}` : ""}`}
      >
        <div className="max-w-[44rem]">
          <Sheet id="nav-assumptions" caption="Net asset value assumptions" columns={ASSUMPTION_COLUMNS} rows={navAssumptions.rows} />
        </div>
      </Exhibit>

      <Exhibit id="nav-build" title={buildTitle} description="In-place NOI at the cap rate (the basis the peers' implied cap rates are on), plus what NOI does not earn at book, less everything that ranks ahead of the common, per share and operating partnership unit." source={modelSource}>
        <div className="max-w-[44rem]">
          <Sheet id="nav-build" caption="Net asset value build" unit={moneyUnit()} columns={[{ key: "value", label: results.period?.label ?? "Latest" }]} rows={now.build} previousRows={before?.build} />
        </div>
      </Exhibit>

      <Exhibit
        id="nav-ddm"
        title={ddmTitle}
        description="A cross-check: dividends as a held share of FFO per share, FFO growing for the forecast years and then at the terminal rate, discounted at the cost of equity."
        notes={ddmAssumptions.notes}
        source={`${modelSource}${riskFree ? ` Risk-free rate: ${riskFree.source}, ${longDate(riskFree.asOf)}.` : ""}`}
      >
        {!ddm.ok && (
          <div className="mb-3">
            <Notice tone="warning">{ddm.reason}</Notice>
          </div>
        )}
        <div className="grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)] gap-x-8 gap-y-4 max-[82.5rem]:grid-cols-1">
          <Sheet id="nav-ddm-assumptions" caption="Dividend discount assumptions" columns={ASSUMPTION_COLUMNS} rows={ddmAssumptions.rows} />
          <Sheet id="nav-ddm-summary" caption="Dividend discount value" columns={[{ key: "value", label: "Per share" }]} rows={now.ddmSummary} previousRows={before?.ddmSummary} />
        </div>
        {ddm.ok && (
          <div className="mt-4">
            {phone && results.valuation.dividendDiscount.years.length > 2 && <p className="mb-2 text-note text-ink-3">On a phone the table shows the first and last forecast years and the terminal value.</p>}
            <Sheet startAtEnd compact id="nav-ddm-years" caption="Dividend discount by year" unit={`${money()} per share`} columns={ddmTable.columns} rows={ddmTable.rows} previousRows={ddmBefore} />
          </div>
        )}
      </Exhibit>

      <Exhibit id="nav-cap-rate" title={stripTitle} description="Net asset value per share at the cap rate in use and a quarter and half point either side, with the price against each. The heavier column is the cap rate in use." source={modelSource}>
        <Sheet id="nav-cap-rate" caption="Net asset value by cap rate" unit={`${money()} per share`} columns={capRateColumns(strip.map((point) => point.capRate), settings.capRate)} rows={now.strip} previousRows={before?.strip} />
      </Exhibit>
    </>
  );
}
