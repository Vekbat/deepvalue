"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Sheet } from "@/components/ui/Sheet";
import { millions, money, moneyUnit, percent, perShare, priceAttribution } from "@/workspace/format";
import { evGrid } from "@/engines/reit";
import { capRateColumns, evGridColumns, evGridRows, gridRows, impliedCapRateRows, LADDER_COLUMNS, ladderRows, leverageRows } from "./navTables";
import { useReit } from "./useReit";

function evTitle(grid: NonNullable<ReturnType<typeof evGrid>>): string {
  const row = grid.perShare[1] ?? [];
  const low = row[0];
  const high = row.at(-1);
  return low !== null && low !== undefined && high !== null && high !== undefined
    ? `Two turns of EV/EBITDA either side of the peers' median move value from ${perShare(low)} to ${perShare(high)} a share`
    : "Value per share by EV/EBITDA multiple";
}

/** The kind's tool: the cap rate the price implies, NAV across cap rates and NOI growth, leverage and the debt ladder. */
export function ReitCapRate() {
  const { company, quote, results, previousResults } = useReit();
  const name = company.identity.name;
  const { valuation, settings } = results;
  const implied = valuation.impliedCapRate;
  const grid = valuation.capRate.grid;

  const tables = useMemo(() => {
    const evOf = (r: typeof results) => (r.settings.lead === "evToEbitda" ? evGrid(r.valuation.comps.evToEbitda?.statistics.median ?? null, r.figures.ebitda, r.valuation.claimsAhead, r.valuation.claims?.sharesAndUnits ?? null) : null);
    const of = (r: typeof results) => {
      const ev = evOf(r);
      return {
        implied: impliedCapRateRows(r, quote, company),
        grid: gridRows(r.valuation.capRate.grid, r.settings, r.valuation.nav.reason),
        ev,
        evRows: ev && r.figures.ebitda !== null ? evGridRows(ev, r.figures.ebitda) : null,
        leverage: leverageRows(r, company),
        ladder: ladderRows(r, company),
      };
    };
    return { now: of(results), before: previousResults ? of(previousResults) : null };
  }, [results, previousResults, quote, company]);
  const { now, before } = tables;

  const title =
    implied === null
      ? quote
        ? `The price leaves nothing for ${name}'s operating properties once its debt and other claims are paid`
        : `With no share price there is no cap rate the market implies for ${name}`
      : `The price implies a ${percent(implied, 2)} cap rate on in-place NOI, ${Math.abs(Math.round((settings.capRate - implied) * 10000))} basis points ${settings.capRate >= implied ? "below" : "above"} the ${percent(settings.capRate, 2)} assumed`;

  const low = grid.perShare[0]?.at(-1) ?? null;
  const high = grid.perShare.at(-1)?.[0] ?? null;
  const gridTitle = low !== null && high !== null ? `Across half a point of cap rate and a point of NOI growth, net asset value runs from ${perShare(low)} to ${perShare(high)} a share` : "Net asset value by cap rate and NOI growth";

  const lev = valuation.capRate.leverage;
  const leverageTitle =
    lev.netDebtToEbitda !== null && lev.debtToGrossAssets !== null
      ? `Net debt is ${lev.netDebtToEbitda.toFixed(1)}x EBITDA and debt ${percent(lev.debtToGrossAssets, 0)} of gross assets`
      : lev.debtToGrossAssets !== null
        ? `Debt is ${percent(lev.debtToGrossAssets, 0)} of gross assets`
        : "Leverage";
  const ladder = valuation.capRate.maturities;
  const filed = results.ladder;
  const ladderTitle = !ladder.ok
    ? results.ladderGap
      ? "The 10-K gives no schedule of all the debt's maturities"
      : "The debt's maturities are not tagged in the filing"
    : !ladder.complete
      ? `The filing's maturity ladder holds ${money()}${millions((ladder.total ?? 0) / 1e6)} million, not within 10% of the debt it is checked against, so no year's share is given`
      : ladder.dueWithinTwoYears !== null
        ? `${percent(ladder.dueWithinTwoYears, 0)} of the debt's principal falls due by ${filed.withinTwoYearsTo ?? "two years on"}`
        : "Debt maturity ladder";
  const ladderFrom = filed.form && filed.accession ? `as ${filed.form} ${filed.accession} states it${filed.date ? ` at ${filed.date}` : ""}` : "from the debt note's table";
  const ladderDescription = `Principal falling due by year, ${ladderFrom}; it differs from debt at book by discounts, premiums and issue costs.${filed.note ? ` ${filed.note}` : ""}${!ladder.ok && results.ladderGap ? ` ${results.ladderGap}.` : ""}`;
  const source = `Source: model output on the settings in use; NOI, the balance sheet and the share count from the company's filings on SEC EDGAR.${quote ? ` ${priceAttribution(quote)}` : ""}`;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description="A cap rate is net operating income (NOI, rent less property costs) ÷ what is paid for the properties: the yield a buyer accepts. This is what the share price pays for the operating properties once everything else on the balance sheet is counted, and the yield that is on in-place NOI."
        source={source}
      >
        <div className="max-w-[44rem]">
          <Sheet id="caprate-implied" caption="The cap rate the price implies" unit={moneyUnit()} columns={[{ key: "value", label: results.period?.label ?? "Latest" }]} rows={now.implied} previousRows={before?.implied} />
        </div>
      </Exhibit>

      {now.ev && now.evRows && (
        <Exhibit
          id="caprate-ev"
          title={evTitle(now.ev)}
          description={`EV/EBITDA leads this REIT's value. Value per share and unit at a turn or two either side of the peers' median multiple, ${now.ev.median.toFixed(1)}x, and with EBITDA for real estate 5% lower or higher. ${results.evToEbitdaPeers.note}`}
          source={source}
        >
          <Sheet id="caprate-ev" caption="Value per share by EV/EBITDA multiple and EBITDA" unit={`${money()} per share`} columns={evGridColumns(now.ev)} rows={now.evRows} previousRows={before?.evRows ?? undefined} />
        </Exhibit>
      )}

      <PageIndex
        items={[
          ...(now.ev ? [{ id: "caprate-ev", label: "EV/EBITDA" }] : []),
          { id: "caprate-grid", label: "Cap rate and NOI growth" },
          { id: "caprate-leverage", label: "Leverage" },
          { id: "caprate-ladder", label: "Debt maturities" },
        ]}
      />

      <Exhibit
        id="caprate-grid"
        title={gridTitle}
        description="Net asset value per share and unit. Rows are the NOI capitalised: in-place, and in-place moved by a year's growth either way; columns are the cap rate. The heavier row and column are the assumptions in use, and the reversed cell is the value they give."
        source={source}
      >
        {!valuation.nav.ok && (
          <div className="mb-3">
            <Notice tone="warning">{valuation.nav.reason}</Notice>
          </div>
        )}
        <Sheet id="caprate-grid" caption="Net asset value per share by cap rate and NOI growth" unit={`${money()} per share`} columns={capRateColumns(grid.capRates, settings.capRate)} rows={now.grid} previousRows={before?.grid} />
      </Exhibit>

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit id="caprate-leverage" title={leverageTitle} source={source}>
          <Sheet id="caprate-leverage" caption="Leverage" unit={moneyUnit()} columns={[{ key: "value", label: results.period?.label ?? "Latest" }]} rows={now.leverage} previousRows={before?.leverage} />
        </Exhibit>
        <Exhibit id="caprate-ladder" title={ladderTitle} description={ladderDescription} source={source}>
          <Sheet id="caprate-ladder" caption="Debt maturity ladder" unit={moneyUnit()} columns={LADDER_COLUMNS} rows={now.ladder} previousRows={before?.ladder} />
        </Exhibit>
      </div>
    </>
  );
}
