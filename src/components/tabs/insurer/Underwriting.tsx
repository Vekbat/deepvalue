"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { PageIndex } from "@/components/ui/PageIndex";
import { Sheet } from "@/components/ui/Sheet";
import { money, moneyUnit, multiple, percent } from "@/workspace/format";
import { amount, BASIS_WORDS, CAPITAL_WORDS, capitalize, statedText } from "./cells";
import {
  capitalPositionRows,
  capitalRuleTable,
  investmentTable,
  payoutRows,
  POSITION_COLUMN,
  STATED_COLUMNS,
  statedRatioRows,
  statedRatioTitle,
  underwritingTable,
  underwritingTitle,
} from "./underwritingTables";
import { filingsLine, priceLine, useInsurer } from "./useInsurer";

/** The fourth tab: the combined ratio and its parts by year, the investment side, and the capital rule. None of it but the capital changes the value. */
export function InsurerUnderwriting() {
  const { company, quote, results, previousResults, sources } = useInsurer();
  const name = company.identity.name;
  const ticker = company.identity.ticker;
  const tables = useMemo(
    () => ({
      underwriting: underwritingTable(results, company),
      stated: statedRatioRows(results),
      investments: investmentTable(results, company),
      rule: capitalRuleTable(results),
      position: capitalPositionRows(results),
      payout: payoutRows(results),
    }),
    [results, company],
  );
  const before = useMemo(() => (previousResults ? { position: capitalPositionRows(previousResults), payout: payoutRows(previousResults) } : null), [previousResults]);
  const filings = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const u = results.underwriting;
  const words = BASIS_WORDS[results.settings.equityBasis];
  const cap = results.capital;
  const capital = CAPITAL_WORDS[cap.basis];
  const year = u.latest;

  const investmentTitle =
    year && year.netInvestmentYield !== null
      ? `Investments yield ${percent(year.netInvestmentYield, 2)}${year.investmentLeverage !== null ? ` and are ${multiple(year.investmentLeverage, 1)} ${words.book}` : ""}, ${year.label === "LTM" ? "over the last twelve months" : `in ${year.label}`}`
      : "Investment income and leverage, as far as the filings give them";
  const pos = cap.position;
  const capitalTitle = pos
    ? `${capital.label} of ${statedText(cap.basis, pos.stated)} against a ${statedText(cap.basis, pos.statedTarget)} target: ${amount(Math.abs(pos.excess))} of ${pos.excess >= 0 ? "equity above it" : "shortfall"}${cap.excessPerShare !== null && results.settings.addExcessCapital ? `, ${cap.excessPerShare >= 0 ? "adding" : "taking"} ${money()}${Math.abs(cap.excessPerShare).toFixed(2)} a share ${cap.excessPerShare >= 0 ? "to" : "off"} the value` : ""}`
    : `${capital.label} cannot be measured against a target from ${name}'s filings`;
  const ruleTitle = cap.rule && cap.rule.target !== null
    ? `${capital.label} has a ${cap.rule.years}-year median of ${statedText(cap.basis, cap.rule.target)}${results.settings.capitalTarget !== null && Math.abs(results.settings.capitalTarget - cap.rule.target) > 1e-9 ? `, and you have set ${statedText(cap.basis, results.settings.capitalTarget)}` : ": the target the payout holds"}`
    : `No fiscal year's ${capital.label.toLowerCase()} can be measured`;
  const payout = cap.payout;
  const payoutTitle = payout
    ? `${name} could return ${amount(payout.buybacks)} in buybacks over the coming year${payout.shareOfMarketValue !== null ? `, ${percent(payout.shareOfMarketValue)} of its market value` : ""}, after dividends`
    : "Buyback capacity cannot be measured without a valuation";
  const development = u.combinedRatioApplies && u.cumulativeDevelopmentRatio !== null
    ? ` Over the last ${u.medianYears || "few"} fiscal years, prior-year development came to ${percent(Math.abs(u.cumulativeDevelopmentRatio))} of premiums, ${u.cumulativeDevelopmentRatio <= 0 ? "favourable: reserves have proved prudent" : "adverse: reserves have had to be added to"}.`
    : "";

  return (
    <>
      <Exhibit
        lead
        title={underwritingTitle(results, name)}
        descriptionSummary={u.combinedRatioApplies ? "What the combined ratio and reserve development are" : undefined}
        description={
          u.combinedRatioApplies
            ? `The combined ratio is losses (the loss ratio) and underwriting expenses (the expense ratio) over premiums earned, by year: below 100% the insurer makes a profit on its policies before investment income. Beside ours is the ratio the company tags. Prior-year reserve development is how much the insurer added to (adverse) or released from (favourable) its reserves for claims from earlier years; it is taken out to show the accident year's own ratio.${development}`
            : "The ratios a property and casualty insurer is read on, shown for reference only."
        }
        source={filings}
      >
        {!u.combinedRatioApplies && (
          <div className="mb-3 max-w-[78ch]">
            <Notice>
              A combined ratio does not apply to {ticker}. {u.note ?? ""} Its underwriting is read through the return on {words.book} and the investment yield below.
            </Notice>
          </div>
        )}
        {tables.underwriting.rows.length > 0 ? (
          <Sheet startAtEnd id="insurer-underwriting" caption="Underwriting by year" unit={moneyUnit()} columns={tables.underwriting.columns} rows={tables.underwriting.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No insurer lines are filed for any fiscal year.</p>
        )}
      </Exhibit>

      {tables.stated.length > 0 && (
        <Exhibit
          id="insurer-stated-ratio"
          title={statedRatioTitle(results, name)}
          description={`The combined ratio as the company's own 10-K states it, on the basis it states it on, beside ours for the same year. Ours stays the model's: it is worked the same way every year and for every peer, on the whole company's statements, and it sets the normalised starting return. A ratio stated for property and casualty only, or for one segment, leaves out business ours keeps, and companies net fees or leave out costs differently.`}
          source={`Source: ${u.stated[0]!.form} filed ${u.stated[0]!.filed} (${u.stated[0]!.accession}), the passage quoted in each figure's source.`}
        >
          {u.approximate && (
            <div className="mb-3 max-w-[78ch]">
              <Notice tone="warning">{u.approximate}</Notice>
            </div>
          )}
          {u.stated.some((e) => e.note) && (
            <div className="mb-3 max-w-[78ch]">
              <Notice>{[...new Set(u.stated.map((e) => e.note).filter(Boolean))].join(" ")}</Notice>
            </div>
          )}
          <div className="max-w-[44rem]">
            <Sheet id="insurer-stated-ratio" caption="The combined ratio the 10-K states, against ours" unit="Basis" columns={STATED_COLUMNS} rows={tables.stated} />
          </div>
          <ul className="mt-3 max-w-[78ch] space-y-1 text-ink-2">
            {u.stated.map((e) => (
              <li key={`${e.segment ?? e.basis}`}>
                {capitalize(e.scope)}: {e.basisLabel}. &ldquo;{e.quote}&rdquo;
              </li>
            ))}
          </ul>
        </Exhibit>
      )}

      <PageIndex
        items={[
          ...(tables.stated.length > 0 ? [{ id: "insurer-stated-ratio", label: "Stated ratio" }] : []),
          { id: "insurer-investments", label: "Investments" },
          { id: "insurer-capital", label: "Capital" },
          { id: "insurer-payout", label: "Buybacks" },
        ]}
      />

      <Exhibit
        id="insurer-investments"
        title={investmentTitle}
        description={`Net investment income over average investments, and investments, reserves and premiums against ${words.book}: how hard each dollar of equity is worked. Most of the investments are float, premiums collected and held in reserve until claims or benefits are paid, invested meanwhile for the insurer.`}
        source={filings}
      >
        {tables.investments.rows.length > 0 ? (
          <Sheet startAtEnd id="insurer-investments" caption="Investments and leverage by year" unit={moneyUnit()} columns={tables.investments.columns} rows={tables.investments.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No investment lines are filed.</p>
        )}
      </Exhibit>

      <Exhibit
        id="insurer-capital"
        title={capitalTitle}
        description={`${capital.label} is held at its five-year median: equity above what that needs on today's ${cap.basis === "premiumsToEquity" ? "premiums" : "assets"} is added to the value once, at face, and a shortfall comes off it.${cap.basis === "equityToAssets" ? " Separate account assets are the policyholders' money and carry no capital of the insurer's." : ""}`}
        source={`${filings} Target: model output on the settings in the Excess return tab.`}
      >
        <div className="mb-3 max-w-[78ch]">
          <Notice>Only the capital on this tab changes the value, through the excess capital in the Excess return tab. The underwriting and investment ratios are shown beside it.</Notice>
        </div>
        <div className="space-y-6">
          {tables.position.length > 0 && (
            <div className="max-w-[44rem]">
              <Sheet id="insurer-capital" caption={`${capital.label} against the target`} unit={moneyUnit()} columns={POSITION_COLUMN} rows={tables.position} previousRows={before?.position} />
            </div>
          )}
          {tables.rule.rows.length > 0 && (
            <div>
              <h3 className="mb-1.5 font-semibold">{ruleTitle}</h3>
              <Sheet startAtEnd id="insurer-capital-rule" caption={`${capital.label} by fiscal year`} unit={moneyUnit()} columns={tables.rule.columns} rows={tables.rule.rows} />
            </div>
          )}
        </div>
      </Exhibit>

      <Exhibit
        id="insurer-payout"
        title={payoutTitle}
        description="Equity above the target today, plus next year's earnings beyond what growth at the target keeps, less dividends at today's rate."
        source={`Source: model output on the settings in the Excess return tab.${priceLine(quote)}`}
      >
        {tables.payout.length > 0 ? (
          <div className="max-w-[44rem]">
            <Sheet id="insurer-payout" caption="Buyback capacity" unit={moneyUnit()} columns={POSITION_COLUMN} rows={tables.payout} previousRows={before?.payout} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">The excess return cannot be computed on these settings, so next year&rsquo;s payout is not known.</p>
        )}
      </Exhibit>
    </>
  );
}
