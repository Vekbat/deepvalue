"use client";

import { useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { toHistoricalFinancials } from "@/data/model";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { percent, moneyUnit } from "@/workspace/format";
import { setEbitdaAdjustment } from "@/workspace/store";
import { ACQUISITION_WARNING, ebitdaAdjustmentRows } from "@/workspace/tables/adjustments";
import { statementTables, type StatementView } from "@/workspace/tables/statements";
import { AssumptionsExhibit } from "./AssumptionsExhibit";

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function FinancialsTab() {
  const { company, financials, sources, fieldNotes, store, defaults } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const previous = useWorkspaceState((state) => state.previous);
  const edit = store.getState().edit;
  const [view, setView] = useState<StatementView>("annual");
  const filed = useMemo(() => toHistoricalFinancials(company), [company]);
  // A company that has made an acquisition since its last year end takes the acquired business's EBITDA here too.
  const proForma = company.warnings.some((warning) => warning.code === ACQUISITION_WARNING);
  const bridge = useMemo(() => ebitdaAdjustmentRows(filed, inputs, defaults, edit, proForma), [filed, inputs, defaults, edit, proForma]);
  const bridgeBefore = useMemo(() => (previous ? ebitdaAdjustmentRows(filed, previous, defaults, edit, proForma) : null), [filed, previous, defaults, edit, proForma]);
  const withAcquired = Math.abs(inputs.ebitdaAdjustments.acquired ?? 0) > 1e-9;
  const bridgeTitle =
    (!inputs.ebitdaAdjustments.apply && !withAcquired) || bridge.reported === null || bridge.adjusted === null || Math.abs(bridge.adjusted - bridge.reported) < 0.5
      ? "EBITDA is used as reported: the filings show no one-off items in the last twelve months"
      : `Adjusted EBITDA is ${percent(Math.abs(bridge.adjusted / bridge.reported - 1))} ${bridge.adjusted > bridge.reported ? "above" : "below"} EBITDA as reported, ${withAcquired ? "with the acquired business's EBITDA added pro forma" : "once one-off items are taken out"}`;
  // Each statement carries its own run of reference marks, with the notes at its foot.
  const tables = useMemo(() => {
    const caveats = caveatsFor(company, fieldNotes);
    const built = statementTables(company, view, caveats);
    return {
      columns: built.columns,
      income: annotate([built.income], caveats),
      balance: annotate([built.balance], caveats),
      cashFlow: annotate([built.cashFlow], caveats),
    };
  }, [company, fieldNotes, view]);

  const retrieved = dateFormat.format(new Date(company.source.retrievedAt));
  const sourceLine = company.report ? (
    <>
      Source: {company.report.fileName}, read by Claude on {retrieved} and checked against the report&rsquo;s text. Figures in green
      are read from the report; figures in italic are derived from them. Select a figure to see the page and passage it came from.
    </>
  ) : (
    <>
      Source: company filings on SEC EDGAR, {sources.demoFinancials ? "saved" : "retrieved"} {retrieved}. Figures in
      green are read from a filing; figures in italic are derived from them. Select a figure to see its filing.
    </>
  );

  // Titles state what the statements show, from the statements themselves.
  const annual = financials.annual.incomeStatements;
  const first = annual[0];
  const last = annual.at(-1);
  const growth =
    first?.revenue && last?.revenue && annual.length > 1
      ? (last.revenue / first.revenue) ** (1 / (annual.length - 1)) - 1
      : null;
  const margin = last?.revenue && last.operatingIncome !== null && last.operatingIncome !== undefined ? last.operatingIncome / last.revenue : null;
  const incomeTitle =
    growth !== null && margin !== null && first && last
      ? `Revenue grew ${percent(growth)} a year from FY${first.fiscalYear} to FY${last.fiscalYear}, at a ${percent(margin)} operating margin in the latest year`
      : "Income statement";

  const sheet = financials.ltm.balanceSheet ?? financials.annual.balanceSheets.at(-1);
  const ebitda = financials.ltm.incomeStatement?.ebitda ?? last?.ebitda ?? null;
  const leverage = sheet?.netDebt !== null && sheet?.netDebt !== undefined && ebitda ? sheet.netDebt / ebitda : null;
  const balanceTitle =
    leverage !== null
      ? leverage > 0
        ? `Net debt is ${leverage.toFixed(1)}x EBITDA at the latest balance sheet`
        : "The company holds more cash than debt at the latest balance sheet"
      : "Balance sheet";

  const cashFlow = financials.ltm.cashFlowStatement ?? financials.annual.cashFlowStatements.at(-1);
  const netIncome = financials.ltm.incomeStatement?.netIncome ?? last?.netIncome ?? null;
  const conversion = cashFlow?.freeCashFlow !== null && cashFlow?.freeCashFlow !== undefined && netIncome ? cashFlow.freeCashFlow / netIncome : null;
  const cashFlowTitle =
    conversion !== null && netIncome !== null && netIncome > 0
      ? `Free cash flow is ${percent(conversion, 0)} of net income to shareholders over the latest twelve months`
      : "Cash flow statement";

  // A report gives full years only: there is no quarterly set to switch to.
  const toggle = company.report ? undefined : (
    <Segmented
      label="Periods"
      value={view}
      onChange={setView}
      options={[
        { value: "annual", label: "Annual" },
        { value: "quarterly", label: "Quarterly" },
      ]}
    />
  );

  return (
    <>
      <Exhibit lead title={incomeTitle} actions={toggle} notes={tables.income.notes} source={sourceLine}>
        <Sheet startAtEnd id={`income-${view}`} caption="Income statement" unit={moneyUnit()} columns={tables.columns} rows={tables.income.tables[0]!} />
      </Exhibit>
      <Exhibit
        id="ebitda-adjustments"
        title={bridgeTitle}
        description="Comparables, the buyout and the DCF's starting margins all read adjusted EBITDA. Each fiscal year is adjusted for the items it filed; the last twelve months use the figures below, which you can change. Impairments are never EBITDA and are added back in full, with the asset write-downs the filings split out of restructuring charges; restructuring (its cash costs) or acquired in-process R&D booked (at 0.5% of revenue or more) in at least four of the last five fiscal years recurs, and only its part above the booked years' median is added back."
        notes={bridge.notes}
        source={sourceLine}
      >
        <Sheet id="ebitda-bridge" caption="Reported to adjusted EBITDA" unit={moneyUnit()} columns={bridge.columns} rows={bridge.rows} previousRows={bridgeBefore?.rows} />
        <div className="mt-3">
          <Checkbox
            checked={inputs.ebitdaAdjustments.apply}
            onChange={(checked) => edit((current) => setEbitdaAdjustment(current, "apply", checked))}
          >
            Adjust EBITDA for one-off items
          </Checkbox>
        </div>
      </Exhibit>
      <Exhibit title={balanceTitle} notes={tables.balance.notes} source={sourceLine}>
        <Sheet startAtEnd id={`balance-${view}`} caption="Balance sheet" unit={moneyUnit()} columns={tables.columns} rows={tables.balance.tables[0]!} />
      </Exhibit>
      <Exhibit title={cashFlowTitle} notes={tables.cashFlow.notes} source={sourceLine}>
        <Sheet startAtEnd id={`cashflow-${view}`} caption="Cash flow statement" unit={moneyUnit()} columns={tables.columns} rows={tables.cashFlow.tables[0]!} />
      </Exhibit>
      <AssumptionsExhibit scope="shared" />
    </>
  );
}
