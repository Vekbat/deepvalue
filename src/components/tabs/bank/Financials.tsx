"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { millions, money, moneyUnit, percent } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { bankLinesTable, bankStatementRows, NOT_A_BANK_STATEMENT_WORDS, type PeriodView, possessive, withArticle } from "./tables";
import { filingsLine, useBank } from "./useBank";

/** An amount in a title, in the tables' unit: "$1,584,641 million". */
const amount = (value: number | null | undefined): string =>
  typeof value === "number" && Number.isFinite(value) ? `${value < 0 ? "−" : ""}${money()}${millions(Math.abs(value) / 1e6)} million` : "an unknown sum";

/** The bank lines a bank is valued on, then the three base statements, by fiscal year or quarter. */
export function BankFinancials() {
  const { company, results, sources } = useBank();
  const [view, setView] = useState<PeriodView>("annual");
  const lines = useMemo(() => bankLinesTable(company, view), [company, view]);
  const statements = useMemo(() => {
    const caveats = caveatsFor(company, []);
    const built = statementTables(company, view, caveats);
    // A bank's statements carry no revenue, EBITDA, current totals or free cash flow: those lines are left out before the
    // notes are drawn, so no note is kept for a line that is not shown.
    return {
      columns: built.columns,
      income: annotate([bankStatementRows(built.income, "income")], caveats),
      balance: annotate([bankStatementRows(built.balance, "balance")], caveats),
      cashFlow: annotate([bankStatementRows(built.cashFlow, "cashFlow")], caveats),
    };
  }, [company, view]);
  const source = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const f = results.figures;
  const revenue = f && f.netInterestIncome !== null && f.nonInterestIncome !== null ? f.netInterestIncome + f.nonInterestIncome : null;
  const linesTitle =
    f && revenue !== null && revenue > 0
      ? `Net interest income is ${percent(f.netInterestIncome! / revenue, 0)} of ${amount(revenue)} of revenue (net interest and non-interest income) over ${f.latest.isLtm ? "the last twelve months" : f.latest.label}, at ${withArticle(percent(f.efficiency, 0))} efficiency ratio`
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
        title={netIncome !== null ? `Net income of ${amount(netIncome)} over ${incomePeriod}, after tax and before preferred dividends` : "The base income statement, as filed"}
        description={`The base statements, read on the same rules as every other company's. The lines a bank does not carry (${NOT_A_BANK_STATEMENT_WORDS}) are left out; interest income and expense are in the bank lines above, as the bank files them.`}
        notes={statements.income.notes}
        source={source}
      >
        <Sheet startAtEnd id={`bank-income-${view}`} caption="Income statement" unit={moneyUnit()} columns={statements.columns} rows={statements.income.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={
          loans !== null && deposits !== null && assets !== null
            ? `Loans of ${amount(loans)} and deposits of ${amount(deposits)} on ${amount(assets)} of total assets`
            : "The base balance sheet, as filed"
        }
        notes={statements.balance.notes} source={source}>
        <Sheet startAtEnd id={`bank-balance-${view}`} caption="Balance sheet" unit={moneyUnit()} columns={statements.columns} rows={statements.balance.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={returned !== null ? `${amount(returned)} returned to shareholders in dividends and buybacks over ${incomePeriod}` : "The base cash flow statement, as filed"}
        notes={statements.cashFlow.notes} source={source}>
        <Sheet startAtEnd id={`bank-cashflow-${view}`} caption="Cash flow statement" unit={moneyUnit()} columns={statements.columns} rows={statements.cashFlow.tables[0]!} />
      </Exhibit>
    </>
  );
}
