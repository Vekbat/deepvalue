"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet } from "@/components/ui/Sheet";
import { millions, money, moneyUnit, percent } from "@/workspace/format";
import { capitalRows, cet1HistoryTable, chargeOffTable, payoutRows, stressTable, SUMMARY_COLUMN, TCE_DEFINITION } from "./tables";
import { filingsLine, priceLine, useBank } from "./useBank";

const bn = (value: number): string => `${value < 0 ? "−" : ""}${money()}${millions(Math.abs(value) / 1e9, 1)} billion`;

/** The fourth tab: CET1 against the target, excess capital, buyback capacity and the credit stress. None changes the value. */
export function BankCapital() {
  const { company, quote, results, previousResults, sources } = useBank();
  const name = company.identity.name;
  const ticker = company.identity.ticker;
  const tables = useMemo(
    () => ({
      position: capitalRows(results, company),
      history: cet1HistoryTable(results),
      payout: payoutRows(results),
      charge: chargeOffTable(results),
      stress: stressTable(results),
    }),
    [results, company],
  );
  const before = useMemo(() => (previousResults ? { position: capitalRows(previousResults, company), payout: payoutRows(previousResults), stress: stressTable(previousResults) } : null), [previousResults, company]);
  const filings = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const pos = results.capital.position;
  const f = results.figures;
  const target = results.settings.capitalTarget;
  const leadTitle = pos
    ? `A CET1 ratio of ${percent(pos.ratio, 2)} sits ${Math.abs((pos.ratio - pos.targetRatio) * 100).toFixed(1)} points ${pos.ratio >= pos.targetRatio ? "above" : "below"} ${ticker}'s ${percent(pos.targetRatio, 2)} target: ${bn(Math.abs(pos.excess))} of ${pos.excess >= 0 ? "excess capital" : "shortfall"}`
    : results.capital.rule?.setBy === "leverage" && f?.cet1Ratio != null
      ? `A CET1 ratio of ${percent(f.cet1Ratio, 2)}, but leverage, not CET1, limits what ${name} can pay out: no CET1 target is set and no excess is added`
      : f?.cet1Ratio !== null && f?.cet1Ratio !== undefined
        ? `A CET1 ratio of ${percent(f.cet1Ratio, 2)}, but no CET1 capital or risk-weighted assets are filed to measure the excess`
        : `${name} files no CET1 ratio: its capital is not measured against a regulatory target`;
  const payout = results.capital.payout;
  const payoutTitle = payout
    ? `${name} could return ${bn(payout.buybacks)} in buybacks over the coming year${payout.shareOfMarketValue !== null ? `, ${percent(payout.shareOfMarketValue)} of its market value` : ""}, after dividends`
    : "Buyback capacity cannot be measured without a valuation";
  const peak = results.stress.history.peak;
  const twice = results.stress.cases.find((c) => c.multiple === 2);
  const stressTitle =
    twice && peak
      ? `A year at twice the FY${peak.fiscalYear} peak charge-off rate would ${twice.earningsChange !== null && twice.earningsChange < 0 ? `cut earnings by ${percent(Math.abs(twice.earningsChange), 0)}` : "be covered by the provision already taken"}${twice.cet1RatioAfter !== null ? ` and leave CET1 at ${percent(twice.cet1RatioAfter, 2)}` : ""}`
      : results.stress.lender
        ? "The credit stress cannot be run from this bank's filings"
        : `${name} is not a lender, so no credit stress is run`;
  const historyTitle =
    results.capital.rule && f
      ? `${results.capital.rule.setBy === "leverage" ? "No CET1 target is set, as leverage binds" : `The rule sets the CET1 target at ${percent(results.capital.rule.target, 2)}${results.capital.rule.setBy === "required" ? `, the ${percent(results.capital.rule.required, 1)} requirement plus a point` : ", the floor"}`}; CET1 has averaged ${percent(results.capital.rule.ownAverage, 2)} over the last ${results.capital.rule.ratios.length} fiscal years${target !== null && Math.abs(target - results.capital.rule.target) > 1e-9 ? `, and you have set ${percent(target, 2)}` : ""}`
      : "No fiscal year's CET1 ratio is filed";

  return (
    <>
      <Exhibit
        lead
        title={leadTitle}
        description={
          <span className="block max-w-[62ch]">
            Capital is the parent company&rsquo;s common equity tier 1 (CET1) on the standardised approach, or the advanced where the filing says that binds (JPMorgan from 31 December 2025).
            Capital above the target the payout holds can be returned today; the excess return adds it to the value once, at face. {TCE_DEFINITION}
          </span>
        }
        descriptionSummary="What CET1 and tangible common equity are"
        source={filings}
      >
        <div className="mb-3 max-w-[78ch]">
          <Notice>Nothing on this tab changes the value. The excess capital is already in it (see the Excess return tab); the buyback capacity and the credit stress are shown beside it.</Notice>
        </div>
        {tables.position.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="bank-capital" caption="CET1 against the target" unit={moneyUnit()} columns={SUMMARY_COLUMN} rows={tables.position} previousRows={before?.position} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">No bank lines are filed.</p>
        )}
      </Exhibit>

      {tables.history.rows.length > 0 && (
        <Exhibit title={historyTitle} description="The target is the larger of the bank's own three-year average CET1 ratio less half a point, a 10% floor, and the regulator's requirement." source={filings}>
          <div className="max-w-[44rem]">
            <Sheet startAtEnd id="bank-capital-history" caption="CET1 ratio by fiscal year" columns={tables.history.columns} rows={tables.history.rows} />
          </div>
        </Exhibit>
      )}

      <Exhibit
        title={payoutTitle}
        description="CET1 above the target today, plus next year's earnings beyond what growth at the target keeps, less dividends at today's rate."
        source={`Source: model output on the settings in the Excess return tab.${priceLine(quote)}`}
      >
        {tables.payout.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="bank-capital-payout" caption="Buyback capacity" unit={moneyUnit()} columns={SUMMARY_COLUMN} rows={tables.payout} previousRows={before?.payout} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">The excess return cannot be computed on these settings, so next year&rsquo;s payout is not known.</p>
        )}
      </Exhibit>

      <Exhibit
        id="bank-capital-stress"
        title={stressTitle}
        description="One year of net charge-offs at one, two and three times the highest rate of the last five fiscal years, on today's loans, in place of the latest provision; the after-tax cost is taken from earnings and from CET1. It is a stress beside the value, and does not change it."
        source={`${filings} Stress: model output.`}
      >
        {results.stress.missing ? (
          <div className="max-w-[78ch]">
            <Notice>{results.stress.lender ? `No credit stress: ${results.stress.missing.charAt(0).toLowerCase()}${results.stress.missing.slice(1)}` : results.stress.missing}</Notice>
          </div>
        ) : (
          <div className="max-w-[44rem] space-y-6">
            {tables.charge.rows.length > 0 && (
              <div>
                <h3 className="mb-1.5 font-semibold">Net charge-offs over average loans; the peak of the last five years is heavier</h3>
                <Sheet startAtEnd id="bank-capital-chargeoffs" caption="Net charge-off rate by fiscal year" unit={moneyUnit()} columns={tables.charge.columns} rows={tables.charge.rows} />
              </div>
            )}
            <div>
              <h3 className="mb-1.5 font-semibold">A year at a multiple of the peak rate</h3>
              <Sheet id="bank-capital-stress" caption="Credit stress" unit={moneyUnit()} columns={tables.stress.columns} rows={tables.stress.rows} previousRows={before?.stress.rows} />
            </div>
          </div>
        )}
      </Exhibit>
    </>
  );
}
