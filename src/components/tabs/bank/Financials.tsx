"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { moneyUnit, percent } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { bankLinesTable, type PeriodView, possessive, withArticle } from "./tables";
import { filingsLine, useBank } from "./useBank";

const billions = (value: number | null | undefined): string => (typeof value === "number" && Number.isFinite(value) ? `$${(value / 1e9).toFixed(1)} billion` : "an unknown sum");

/** The bank lines a bank is valued on, then the three base statements, by fiscal year or quarter. */
export function BankFinancials() {
  const { company, results, sources } = useBank();
  const [view, setView] = useState<PeriodView>("annual");
  const lines = useMemo(() => bankLinesTable(company, view), [company, view]);
  const statements = useMemo(() => {
    const caveats = caveatsFor(company, []);
    const built = statementTables(company, view, caveats);
    return { columns: built.columns, income: annotate([built.income], caveats), balance: annotate([built.balance], caveats), cashFlow: annotate([built.cashFlow], caveats) };
  }, [company, view]);
  const source = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const f = results.figures;
  const revenue = f && f.netInterestIncome !== null && f.nonInterestIncome !== null ? f.netInterestIncome + f.nonInterestIncome : null;
  const linesTitle =
    f && revenue !== null && revenue > 0
      ? `Net interest income is ${percent(f.netInterestIncome! / revenue, 0)} of ${billions(revenue)} of revenue over ${f.latest.isLtm ? "the last twelve months" : f.latest.label}, at ${withArticle(percent(f.efficiency, 0))} efficiency ratio`
      : f
        ? `${possessive(company.identity.name)} bank lines, as filed`
        : `${possessive(company.identity.name)} filings give no bank lines`;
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
  const assets = (company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1))?.totalAssets?.value ?? null;
  const deposits = f?.deposits ?? null;
  const loans = f?.loans ?? null;
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const incomePeriod = income?.period === "LTM" ? "the last twelve months" : income ? `FY${income.fiscalYear}` : "the latest period";
  const netIncome = income?.netIncome?.value ?? null;
  const cash = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const paid = [cash?.dividendsPaid?.value, cash?.commonStockRepurchased?.value].filter((v): v is number => typeof v === "number");
  const returned = paid.length ? Math.abs(paid.reduce((sum, v) => sum + Math.abs(v), 0)) : null;

  return (
    <>
      <Exhibit
        lead
        title={linesTitle}
        description="The lines a bank is valued on, read from its filings: income, the balance sheet's loans, deposits and equity, and regulatory capital. Capital is the parent company's on the standardised approach, or the advanced where the filing says that binds (JPMorgan from 31 December 2025)."
        actions={toggle}
        source={source}
      >
        {lines.rows.length > 0 ? (
          <Sheet startAtEnd id={`bank-lines-${view}`} caption="Bank lines" unit={moneyUnit()} columns={lines.columns} rows={lines.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No bank lines are filed for {view === "annual" ? "any fiscal year" : "any quarter"}.</p>
        )}
      </Exhibit>
      <Exhibit
        title={netIncome !== null ? `Net income of ${billions(netIncome)} over ${incomePeriod}, as the base income statement reads it` : "The base income statement, as filed"}
        description="The base statements are read on the same rules as every other company's; some operating lines (revenue, EBITDA) do not describe a bank and are left as filed."
        notes={statements.income.notes}
        source={source}
      >
        <Sheet startAtEnd id={`bank-income-${view}`} caption="Income statement" unit={moneyUnit()} columns={statements.columns} rows={statements.income.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={
          loans !== null && deposits !== null && assets !== null
            ? `Loans of ${billions(loans)} and deposits of ${billions(deposits)} on ${billions(assets)} of total assets`
            : "The base balance sheet, as filed"
        }
        notes={statements.balance.notes} source={source}>
        <Sheet startAtEnd id={`bank-balance-${view}`} caption="Balance sheet" unit={moneyUnit()} columns={statements.columns} rows={statements.balance.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={returned !== null ? `${billions(returned)} returned to shareholders in dividends and buybacks over ${incomePeriod}` : "The base cash flow statement, as filed"}
        notes={statements.cashFlow.notes} source={source}>
        <Sheet startAtEnd id={`bank-cashflow-${view}`} caption="Cash flow statement" unit={moneyUnit()} columns={statements.columns} rows={statements.cashFlow.tables[0]!} />
      </Exhibit>
    </>
  );
}
