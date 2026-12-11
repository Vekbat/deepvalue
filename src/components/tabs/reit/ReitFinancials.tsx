"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { annotate, caveatsFor, type ExhibitNote } from "@/workspace/caveats";
import { longDate, moneyUnit, percent, perShare } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { NOT_A_REIT_STATEMENT_WORDS, reitLineColumns, reitLineRows, reitStatementRows } from "./lines";
import { reitPeriods, type ReitPeriodView } from "./periods";
import { withColumns } from "./navTables";
import { usePhone, useReit } from "./useReit";

/** The periods the REIT lines show on a phone. */
const PHONE_PERIODS = 3;

/** Notes that may quote an XBRL tag name, one long word: let it break rather than push the page wider on a phone. */
const breakable = (notes: ExhibitNote[] | undefined): ExhibitNote[] | undefined =>
  notes?.map((note) => ({ ...note, text: <span className="[overflow-wrap:anywhere]">{note.text}</span> }));

export function ReitFinancials() {
  const { company, settings, sources, results } = useReit();
  const [view, setView] = useState<ReitPeriodView>("annual");
  const periods = useMemo(() => reitPeriods(company, view), [company, view]);
  // On a phone the REIT lines (the FFO and AFFO build-ups) show the latest three periods, no wider than KO's DCF table.
  const phone = usePhone();
  const lines = useMemo(() => {
    const columns = reitLineColumns(periods);
    const rows = reitLineRows(company, periods, settings.recurringCapexShare);
    return phone ? withColumns(columns, rows, columns.slice(-PHONE_PERIODS).map((column) => column.key)) : { columns, rows };
  }, [company, periods, settings.recurringCapexShare, phone]);
  const statements = useMemo(() => {
    const caveats = caveatsFor(company, []);
    const built = statementTables(company, view, caveats);
    // A REIT's statements carry no cost of revenue, current totals or free cash flow, and the shared EBITDA is not the
    // REIT's: those lines are left out before the notes are drawn, so no note is kept for a line that is not shown.
    return {
      columns: built.columns,
      income: annotate([reitStatementRows(built.income, "income")], caveats),
      balance: annotate([reitStatementRows(built.balance, "balance")], caveats),
      cashFlow: annotate([reitStatementRows(built.cashFlow, "cashFlow")], caveats),
    };
  }, [company, view]);

  const retrieved = longDate(company.source.retrievedAt.slice(0, 10));
  const sourceLine = `Source: company filings on SEC EDGAR, ${sources.demoFinancials ? "saved" : "retrieved"} ${retrieved}. Figures in green are read from a filing; figures in italic are derived from them; an estimate carries a ring. Select a figure to see its filing or its arithmetic.`;

  // The title reads the latest FFO bridge: what depreciation adds to net income, and FFO per share against the reported.
  const ffo = results.valuation.ffo;
  const income = ffo.bridge.find((line) => line.id === "netIncomeToCommon")?.amount ?? null;
  const reported = results.reportedFfo;
  const linesTitle =
    ffo.ok && income !== null && income > 0 && ffo.ffo !== null
      ? `FFO is ${(ffo.ffo / income).toFixed(1)} times net income to common over ${results.period?.isLtm ? "the last twelve months" : (results.period?.label ?? "the latest period")}, once real estate depreciation is added back${
          reported.perShare !== null && reported.oursPerShare !== null
            ? `; ours for fiscal ${reported.fiscalYear ?? "the last year"} is ${perShare(reported.oursPerShare)} a share and unit against the ${perShare(reported.perShare)} reported`
            : ""
        }`
      : ffo.ok && ffo.ffo !== null
        ? `FFO is ${perShare(results.valuation.perShare.ffoDerived)} a share and unit over the latest period, from net income to common and real estate depreciation`
        : "The REIT lines: NOI, FFO and AFFO";

  // The statements' titles say what each shows, from the statements themselves.
  const annual = company.annual.incomeStatements;
  const first = annual[0]?.revenue?.value ?? null;
  const last = annual.at(-1)?.revenue?.value ?? null;
  const growth = first !== null && last !== null && first > 0 && last > 0 && annual.length > 1 ? (last / first) ** (1 / (annual.length - 1)) - 1 : null;
  const incomeTitle = growth !== null ? `Total revenue ${growth >= 0 ? "grew" : "fell"} ${percent(Math.abs(growth))} a year from FY${annual[0]!.fiscalYear} to FY${annual.at(-1)!.fiscalYear}` : "Income statement";
  const leverage = results.valuation.capRate.leverage.debtToGrossAssets;
  const balanceTitle = leverage !== null ? `Debt is ${percent(leverage, 0)} of gross assets (before depreciation) at the latest balance sheet` : "Balance sheet";
  const flows = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const operating = flows?.operatingCashFlow?.value ?? null;
  const paid = flows?.dividendsPaid?.value ?? null;
  const cashFlowTitle =
    operating !== null && paid !== null && paid !== 0 && operating > 0
      ? `Operating cash flow covered dividends paid ${(operating / Math.abs(paid)).toFixed(1)} times over the latest twelve months`
      : "Cash flow statement";

  const noiMargin = results.figures.noi !== null && results.figures.rentalRevenue ? results.figures.noi / results.figures.rentalRevenue : null;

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
      <Exhibit
        lead
        title={linesTitle}
        description={`The lines a REIT is valued on: net operating income (NOI, rent less property costs) from rental revenue, funds from operations (FFO, net income with real estate depreciation and gains on sale taken out) on the Nareit definition, and an approximate adjusted FFO (AFFO, FFO less straight-line rent and recurring capital expenditure).${noiMargin !== null ? ` NOI is ${percent(noiMargin)} of rental revenue in the latest period.` : ""}`}
        actions={toggle}
        source={sourceLine}
      >
        {results.baseOnly || periods.length === 0 ? (
          <Notice>No REIT lines are saved for this company yet: FFO is approximated from net income and all depreciation, and NAV needs NOI, which only the REIT lines give.</Notice>
        ) : (
          <>
            {!ffo.ok && (
              <div className="mb-3">
                <Notice tone="warning">FFO cannot be derived for the latest period: {ffo.reason}</Notice>
              </div>
            )}
            {phone && periods.length > PHONE_PERIODS && <p className="mb-2 text-note text-ink-3">On a phone the table shows the latest {PHONE_PERIODS} periods; a wider screen shows all {periods.length}.</p>}
            <Sheet startAtEnd id={`reit-lines-${view}`} caption="REIT lines: NOI, FFO and AFFO" unit={moneyUnit()} columns={lines.columns} rows={lines.rows} />
          </>
        )}
      </Exhibit>
      <Exhibit
        title={incomeTitle}
        description={`The three statements as filed, with the lines a REIT does not carry left out: ${NOT_A_REIT_STATEMENT_WORDS}.`}
        notes={breakable(statements.income.notes)}
        source={sourceLine}
      >
        <Sheet startAtEnd id={`income-${view}`} caption="Income statement" unit={moneyUnit()} columns={statements.columns} rows={statements.income.tables[0]!} />
      </Exhibit>
      <Exhibit title={balanceTitle} notes={breakable(statements.balance.notes)} source={sourceLine}>
        <Sheet startAtEnd id={`balance-${view}`} caption="Balance sheet" unit={moneyUnit()} columns={statements.columns} rows={statements.balance.tables[0]!} />
      </Exhibit>
      <Exhibit title={cashFlowTitle} notes={breakable(statements.cashFlow.notes)} source={sourceLine}>
        <Sheet startAtEnd id={`cashflow-${view}`} caption="Cash flow statement" unit={moneyUnit()} columns={statements.columns} rows={statements.cashFlow.tables[0]!} />
      </Exhibit>
    </>
  );
}
