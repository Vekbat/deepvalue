"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { useWorkspace } from "@/components/workspace/WorkspaceProvider";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { percent, moneyUnit } from "@/workspace/format";
import { statementTables, type StatementView } from "@/workspace/tables/statements";
import { AssumptionsExhibit } from "./AssumptionsExhibit";

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function FinancialsTab() {
  const { company, financials, sources, fieldNotes } = useWorkspace();
  const [view, setView] = useState<StatementView>("annual");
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
