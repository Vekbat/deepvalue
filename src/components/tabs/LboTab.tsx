"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { PageIndex } from "@/components/ui/PageIndex";
import { Sheet } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { multiple, percent, money, moneyMillions, moneyUnit, projectionStart } from "@/workspace/format";
import { entryExitGrid, entryFigures, offerPrice, otherClaimsOf, type WorkspaceResults } from "@/workspace/model";
import { CAPTIVE_LBO_REASON, isConsolidatedCaptive } from "@/workspace/lens";
import { setDeal } from "@/workspace/store";
import { CASE_LABEL } from "@/workspace/tables/dcf";
import {
  dealRows,
  lboProjectionRows,
  lboSensitivityRows,
  lboSummaryRows,
  sourcesAndUsesRows,
  trancheRows,
} from "@/workspace/tables/lbo";
import { DIAGNOSTIC_LBO } from "@/workspace/valuationNotice";
import { AssumptionsExhibit } from "./AssumptionsExhibit";
import { useValuationLead } from "./useFootballField";

export function LboTab() {
  const { store, results, previousResults, defaults, financials, quote, company, fieldNotes } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const previous = useWorkspaceState((state) => state.previous);
  const edit = store.getState().edit;
  const activeCase = inputs.activeCase;
  // Withheld exactly as on the Overview and the DCF: the returns stay as diagnostics, the price per share does not.
  const { withheld } = useValuationLead(activeCase);
  const result = results.lbo[activeCase];
  const asCash = inputs.investmentsAsCash;
  const offer = offerPrice(inputs.deal);
  const claims = otherClaimsOf(inputs);
  const entry = useMemo(() => entryFigures(financials, { price: offer, investmentsAsCash: asCash, otherClaims: claims }), [financials, offer, asCash, claims]);
  const lastFiscalYear = financials.annual.incomeStatements.at(-1)?.fiscalYear ?? new Date().getFullYear();
  const startsAt = projectionStart(financials);

  const build = useMemo(() => {
    const tables = (r: WorkspaceResults, i: typeof inputs) => {
      const active = r.lbo[i.activeCase];
      return {
        summary: lboSummaryRows(r, { withheld: !!withheld }),
        deal: dealRows(i, defaults, entry, r.transaction, edit),
        sourcesAndUses: sourcesAndUsesRows(r.transaction),
        tranches: trancheRows(i, defaults, r.transaction, edit),
        projection: active.ok ? lboProjectionRows(active.output, i, lastFiscalYear, edit, startsAt) : null,
        exitGrid: active.ok
          ? lboSensitivityRows(
              active.output.sensitivity.exitMultipleByYear,
              (cell) => cell.exitMultiple,
              (cell) => cell.exitYear,
              (value) => `Exit at ${multiple(value)}`,
              (value) => `Year ${value}`,
              "Sponsor IRR at this exit multiple and exit year, with the other assumptions unchanged.",
              active.output.exitAnalysis.exitYear,
            )
          : null,
        entryGrid: active.ok
          ? lboSensitivityRows(
              entryExitGrid(financials, i, i.activeCase, active.output.entryValuation.entryMultiple),
              (cell) => cell.entryMultiple,
              (cell) => cell.exitMultiple,
              // The row in use is labelled at the multiple actually paid, not a rounding of it.
              (value) => `Entry at ${multiple(value, Math.abs(value * 2 - Math.round(value * 2)) < 1e-6 ? 1 : 2)}`,
              (value) => `Exit ${multiple(value)}`,
              "Sponsor IRR at this entry and exit multiple, with the debt raised unchanged.",
              active.output.exitAnalysis.exitMultiple,
            )
          : null,
      };
    };
    return { now: tables(results, inputs), before: previous && previousResults ? tables(previousResults, previous) : null };
  }, [results, previousResults, inputs, previous, defaults, entry, edit, lastFiscalYear, startsAt, financials, withheld]);
  const { now, before } = build;

  // Rows that rest on an estimated or missing line carry a reference mark, with the note at the exhibit's foot.
  const marked = useMemo(() => {
    const caveats = caveatsFor(company, fieldNotes);
    return {
      summary: annotate([now.summary.rows], caveats, { entryMultiple: "ebitda", exitEbitda: "ebitda" }),
      deal: annotate([now.deal.rows], caveats, { impliedMultiple: "ebitda", entryMultiple: "ebitda" }),
      projection: now.projection ? annotate([now.projection.rows], caveats) : null,
    };
  }, [now, company, fieldNotes]);

  const base = results.lbo.base;
  const hold = inputs.deal.exitYear;
  const priced =
    inputs.deal.entryMode === "premium" && inputs.deal.sharePrice !== null
      ? `At a ${percent(inputs.deal.premiumPct, 0)} premium`
      : `At ${multiple(inputs.deal.entryMultiple)} EBITDA`;
  const summaryTitle = withheld ? DIAGNOSTIC_LBO :
    base.ok && base.output.returns.grossIrr !== null && base.output.returns.grossMoic !== null
      ? `${priced}, a leveraged buyout (LBO) of ${company.identity.name} returns ${percent(base.output.returns.grossIrr)} a year and ${multiple(base.output.returns.grossMoic)} the equity over ${hold} years in the base case`
      : base.ok
        ? `${priced}, the leveraged buyout (LBO) does not return the sponsor's equity in the base case`
        : "The leveraged buyout (LBO) cannot be computed with these terms";

  const entryValue = results.transaction.entry.entryEnterpriseValue ?? 0;
  const entryMultiple = multiple(results.transaction.entry.entryEbitdaMultiple ?? null);
  const dealTitle =
    inputs.deal.entryMode === "premium" && inputs.deal.sharePrice !== null
      ? `${priced}, the offer values the company at ${entryMultiple} last-twelve-months EBITDA`
      : `The company is bought for ${money()}${(entryValue / 1e9).toFixed(1)} billion, ${entryMultiple} last-twelve-months EBITDA`;

  const totalDebt = results.transaction.debtTranches.reduce((acc, tranche) => acc + tranche.initialBalance, 0);
  const totalUses = results.transaction.sourcesAndUses.totalUses;
  const structureTitle =
    totalUses > 0 && entry.ltmEbitda > 0
      ? `Debt funds ${percent(totalDebt / totalUses, 0)} of the purchase, at ${multiple(totalDebt / entry.ltmEbitda)} EBITDA`
      : "Sources and uses of funds";

  let projectionTitle = "Cash flow and debt";
  if (result.ok) {
    const credit = result.output.creditMetrics.years;
    const first = credit[0]?.totalLeverage;
    const atExit = credit[Math.min(hold, credit.length) - 1]?.totalLeverage;
    if (typeof first === "number" && typeof atExit === "number") {
      projectionTitle = `Debt ${atExit <= first ? "falls" : "rises"} from ${multiple(first)} to ${multiple(atExit)} EBITDA by the exit year`;
    }
  }

  let sensitivityTitle = "Returns across entry and exit assumptions";
  if (result.ok) {
    const returns = result.output.sensitivity.exitMultipleByYear.map((cell) => cell.irr).filter((irr): irr is number => irr !== null);
    if (returns.length > 0) {
      sensitivityTitle = `Returns run from ${percent(Math.min(...returns))} to ${percent(Math.max(...returns))} a year across exit multiples and exit years`;
    }
  }

  const caseNote = `Showing the ${CASE_LABEL[activeCase].toLowerCase()} case.`;
  const modelSource = `Source: model output on the terms shown. ${caseNote} Amounts in ${moneyMillions()} unless stated.`;
  const canPriceOffPremium = quote !== null && entry.dilutedShares > 0;

  // A captive finance company: no buyout is modelled, and the page says why rather than showing a return that means nothing.
  if (isConsolidatedCaptive(company.identity.ticker)) {
    return (
      <Exhibit lead title={`A leveraged buyout (LBO) does not fit ${company.identity.name}, a captive finance company`} source="Source: the company's consolidated filings on SEC EDGAR, which carry the finance arm's lending, borrowing and interest.">
        <div className="max-w-[78ch]">
          <Notice>{CAPTIVE_LBO_REASON}</Notice>
        </div>
      </Exhibit>
    );
  }

  return (
    <>
      <Exhibit lead title={summaryTitle} notes={marked.summary.notes} source="Source: model output for each case. The downside and upside also move the exit multiple one turn.">
        {withheld && (
          <div className="mb-3">
            <Notice tone="warning">{withheld} The buyout returns are diagnostics; no price a sponsor could pay is shown.</Notice>
          </div>
        )}
        {!result.ok && (
          <div className="mb-3">
            <Notice tone="error">{result.error}</Notice>
          </div>
        )}
        {result.ok && result.output.diagnostics.warnings.length > 0 && (
          <div className="mb-3 space-y-2">
            {result.output.diagnostics.warnings.map((warning) => (
              <Notice key={warning} tone="warning">
                {warning}
              </Notice>
            ))}
          </div>
        )}
        <Sheet id="lbo-summary" caption="LBO returns by case" unit={moneyUnit()} columns={now.summary.columns} rows={marked.summary.tables[0]!} previousRows={before?.summary.rows} />
      </Exhibit>

      <PageIndex
        items={[
          { id: "lbo-deal", label: "Deal terms" },
          { id: "lbo-structure", label: "Sources and uses" },
          { id: "lbo-debt", label: "Debt" },
          { id: "assumptions", label: "Operating assumptions" },
          { id: "lbo-projection", label: "Cash flow and debt" },
          { id: "lbo-sensitivity", label: "Sensitivity" },
        ]}
      />

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit id="lbo-deal"
          title={dealTitle}
          actions={
            canPriceOffPremium ? (
              <Segmented
                label="How the offer is priced"
                value={inputs.deal.entryMode}
                onChange={(value) => edit((current) => setDeal(current, "entryMode", value))}
                options={[
                  { value: "premium", label: "Premium to price" },
                  { value: "multiple", label: "EBITDA multiple" },
                ]}
              />
            ) : undefined
          }
          notes={marked.deal.notes}
          source={modelSource}
        >
          <Sheet id="lbo-deal" caption="Deal terms" unit={moneyUnit()} columns={now.deal.columns} rows={marked.deal.tables[0]!} previousRows={before?.deal.rows} />
        </Exhibit>

        <Exhibit id="lbo-structure" title={structureTitle} source={modelSource}>
          <Sheet id="lbo-sources-uses" caption="Sources and uses of funds" columns={now.sourcesAndUses.columns} rows={now.sourcesAndUses.rows} previousRows={before?.sourcesAndUses.rows} />
        </Exhibit>
      </div>

      <Exhibit id="lbo-debt"
        title="The debt package, tranche by tranche"
        description="Amounts are set in turns of last-twelve-months EBITDA. Sponsor equity is whatever the debt does not cover."
        source={modelSource}
      >
        <Sheet id="lbo-tranches" caption="Debt tranches" columns={now.tranches.columns} rows={now.tranches.rows} previousRows={before?.tranches.rows} />
      </Exhibit>

      <AssumptionsExhibit scope="lbo" />

      {now.projection && (
        <Exhibit id="lbo-projection" title={projectionTitle} notes={marked.projection?.notes} source={modelSource}>
          <Sheet id={`lbo-projection-${activeCase}`} caption="LBO cash flow, debt and credit ratios" unit={moneyUnit()} columns={now.projection.columns} rows={marked.projection?.tables[0] ?? now.projection.rows} previousRows={before?.projection?.rows} />
        </Exhibit>
      )}

      {now.exitGrid && now.entryGrid && (
        <Exhibit id="lbo-sensitivity" title={sensitivityTitle} description="Sponsor internal rate of return. The heavier row and column are the assumptions in use, and the reversed cell is the return they give." source={modelSource}>
          <div className="space-y-6">
            <div>
              <h3 className="mb-1.5 font-semibold">Exit multiple against exit year</h3>
              <Sheet id={`lbo-grid-exit-${activeCase}`} caption="IRR by exit multiple and exit year" columns={now.exitGrid.columns} rows={now.exitGrid.rows} previousRows={before?.exitGrid?.rows} />
            </div>
            <div>
              <h3 className="mb-1.5 font-semibold">Entry multiple against exit multiple</h3>
              <Sheet id={`lbo-grid-entry-${activeCase}`} caption="IRR by entry and exit multiple" columns={now.entryGrid.columns} rows={now.entryGrid.rows} previousRows={before?.entryGrid?.rows} />
            </div>
          </div>
        </Exhibit>
      )}
    </>
  );
}
