"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { combinedRatioApplies } from "@/workspace/kinds/insurer";
import { moneyUnit, percent } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { possessive } from "./cells";
import { insurerLinesTable, type PeriodView } from "./tables";
import { filingsLine, useInsurer } from "./useInsurer";

const billions = (value: number | null | undefined): string => (typeof value === "number" && Number.isFinite(value) ? `$${(value / 1e9).toFixed(1)} billion` : "an unknown sum");

/** The insurer lines an insurer is valued on, then the three base statements, by fiscal year or quarter. */
export function InsurerFinancials() {
  const { company, results, sources } = useInsurer();
  const [view, setView] = useState<PeriodView>("annual");
  const lines = useMemo(() => insurerLinesTable(company, view, results.family), [company, view, results.family]);
  const statements = useMemo(() => {
    const caveats = caveatsFor(company, []);
    const built = statementTables(company, view, caveats);
    return { columns: built.columns, income: annotate([built.income], caveats), balance: annotate([built.balance], caveats), cashFlow: annotate([built.cashFlow], caveats) };
  }, [company, view]);
  const source = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const f = results.figures;
  const name = company.identity.name;
  const period = f ? (f.latest.isLtm ? "the last twelve months" : f.latest.label) : "the latest period";
  const premiums = f?.premiumsEarned ?? null;
  const investments = f?.investments ?? null;
  const linesTitle =
    f && premiums !== null && premiums > 0
      ? `${billions(premiums)} of premiums earned over ${period}${investments !== null ? `, on ${billions(investments)} of investments` : ""}${f.aoci !== null && f.commonEquity ? `; AOCI is ${percent(f.aoci / f.commonEquity, 0)} of common equity` : ""}`
      : f
        ? `${possessive(name)} insurer lines, as filed`
        : `${possessive(name)} filings give no insurer lines`;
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
        description={`The lines an insurer is valued on, read from its filings: underwriting (premiums, ${combinedRatioApplies(results.family) ? "losses" : "benefits"} and expenses), investment income, and the balance sheet's investments, reserves and equity with and without AOCI.`}
        actions={toggle}
        source={source}
      >
        {lines.rows.length > 0 ? (
          <Sheet startAtEnd id={`insurer-lines-${view}`} caption="Insurer lines" unit={moneyUnit()} columns={lines.columns} rows={lines.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No insurer lines are filed for {view === "annual" ? "any fiscal year" : "any quarter"}.</p>
        )}
      </Exhibit>
      <Exhibit
        title={netIncome !== null ? `Net income of ${billions(netIncome)} over ${incomePeriod}, as the base income statement reads it` : "The base income statement, as filed"}
        description="The base statements are read on the same rules as every other company's; some operating lines (gross profit, EBITDA) do not describe an insurer and are left as filed."
        notes={statements.income.notes}
        source={source}
      >
        <Sheet startAtEnd id={`insurer-income-${view}`} caption="Income statement" unit={moneyUnit()} columns={statements.columns} rows={statements.income.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={investments !== null && assets !== null ? `Investments of ${billions(investments)} are ${percent(investments / assets, 0)} of ${billions(assets)} of total assets` : "The base balance sheet, as filed"}
        notes={statements.balance.notes}
        source={source}
      >
        <Sheet startAtEnd id={`insurer-balance-${view}`} caption="Balance sheet" unit={moneyUnit()} columns={statements.columns} rows={statements.balance.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={returned !== null ? `${billions(returned)} returned to shareholders in dividends and buybacks over ${incomePeriod}` : "The base cash flow statement, as filed"}
        notes={statements.cashFlow.notes}
        source={source}
      >
        <Sheet startAtEnd id={`insurer-cashflow-${view}`} caption="Cash flow statement" unit={moneyUnit()} columns={statements.columns} rows={statements.cashFlow.tables[0]!} />
      </Exhibit>
    </>
  );
}
