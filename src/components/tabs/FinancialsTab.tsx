"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { useWorkspace } from "@/components/workspace/WorkspaceProvider";
import { percent } from "@/workspace/format";
import { statementTables, type StatementView } from "@/workspace/tables/statements";
import { AssumptionsExhibit } from "./AssumptionsExhibit";

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function FinancialsTab() {
  const { company, financials, sources } = useWorkspace();
  const [view, setView] = useState<StatementView>("annual");
  const tables = useMemo(() => statementTables(company, view), [company, view]);

  const retrieved = dateFormat.format(new Date(company.source.retrievedAt));
  const sourceLine = (
    <>
      Source: company filings on SEC EDGAR, {sources.demoFinancials ? "saved" : "retrieved"} {retrieved}. Figures in
      green are as reported; figures in black are derived. Select a figure to see its filing.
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
      ? `Free cash flow is ${percent(conversion, 0)} of net income over the latest twelve months`
      : "Cash flow statement";

  const toggle = (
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
      <Exhibit title={incomeTitle} actions={toggle} source={sourceLine}>
        <Sheet id={`income-${view}`} caption="Income statement" unit="$ in millions" columns={tables.columns} rows={tables.income} />
      </Exhibit>
      <Exhibit title={balanceTitle} source={sourceLine}>
        <Sheet id={`balance-${view}`} caption="Balance sheet" unit="$ in millions" columns={tables.columns} rows={tables.balance} />
      </Exhibit>
      <Exhibit title={cashFlowTitle} source={sourceLine}>
        <Sheet id={`cashflow-${view}`} caption="Cash flow statement" unit="$ in millions" columns={tables.columns} rows={tables.cashFlow} />
      </Exhibit>
      <AssumptionsExhibit scope="shared" />
    </>
  );
}
