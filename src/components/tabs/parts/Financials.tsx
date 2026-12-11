"use client";

import { useMemo, useState } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { moneyUnit, percent } from "@/workspace/format";
import { statementTables } from "@/workspace/tables/statements";
import { amount, possessive } from "./cells";
import { commonMeasure, notAPartsStatementWords, partsPeriods, partsStatementLines, reconciliationTable, segmentGapNotes, segmentTable, type PeriodView } from "./tables";
import { filingsLine, useParts } from "./useParts";

/** Each segment's figures by period and the parts lines, the reconciliation to the consolidated total, then the three base statements. */
export function PartsFinancials() {
  const { company, results, sources } = useParts();
  const [view, setView] = useState<PeriodView>("annual");
  const segments = useMemo(() => segmentTable(company, view), [company, view]);
  // A year with a gap in the segments' earnings (a segment, or every segment, not tagged) is a numbered note on the sums.
  const gaps = useMemo(() => segmentGapNotes(company).map((text, i) => ({ mark: String(i + 1), text })), [company]);
  const marks = gaps.map((gap) => gap.mark);
  const markSum = (rows: SheetRow[], key: string): SheetRow[] => (marks.length ? rows.map((row) => (row.key === key ? { ...row, marks } : row)) : rows);
  const reconciliation = useMemo(() => reconciliationTable(company), [company]);
  const statements = useMemo(() => {
    const caveats = caveatsFor(company, []);
    const built = statementTables(company, view, caveats, partsStatementLines(results.family));
    return { columns: built.columns, income: annotate([built.income], caveats), balance: annotate([built.balance], caveats), cashFlow: annotate([built.cashFlow], caveats) };
  }, [company, view, results.family]);
  const source = filingsLine(sources.demoFinancials, company.source.retrievedAt);
  const name = company.identity.name;
  const measure = commonMeasure(partsPeriods(company, "annual"));
  const period = results.latest ? (results.latest.isLtm ? "the last twelve months" : results.latest.label) : "the latest period";
  const earning = results.segments.filter((s) => s.earnings);
  const total = earning.reduce((sum, s) => sum + s.earnings!.value, 0);
  const top = [...earning].sort((a, b) => b.earnings!.value - a.earnings!.value)[0];
  const segmentsTitle = earning.length
    ? `${earning.length} segments earned ${amount(total)}${measure ? ` of ${measure.toLowerCase()}` : ""} over ${period}${top && total > 0 ? `; ${top.name} ${percent(top.earnings!.value / total, 0)} of it` : ""}`
    : `${possessive(name)} filings give no segment figures`;
  const { sumOfSegments, segmentTotal, reconciledTo, gap } = results.reconciliation;
  const reconTitle =
    sumOfSegments !== null && segmentTotal
      ? Math.abs(gap ?? 0) <= 0.005 * Math.max(Math.abs(segmentTotal.value), 1)
        ? `The segments add to the ${amount(segmentTotal.value)} the segment note totals${reconciledTo ? `, which the note reconciles to ${amount(reconciledTo.value)} on the consolidated statements` : ""}`
        : `The segments add to ${amount(sumOfSegments)}, against the ${amount(segmentTotal.value)} the segment note totals: a segment is missing or read twice`
      : "The segments' earnings, against the total the segment note gives";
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
        title={segmentsTitle}
        description={`Each segment's ${measure ? measure.toLowerCase() : "earnings on its own measure"} and revenue as the segment note gives them${results.family === "conglomerate" ? ", with the interest, depreciation and debt it states for a segment" : ""}; then the lines the parts are valued on, and the claims and shares the bridge reads.`}
        actions={toggle}
        notes={view === "annual" ? gaps : undefined}
        source={source}
      >
        {segments.rows.length > 0 ? (
          <Sheet startAtEnd id={`parts-segments-${view}`} caption="Segments and parts lines" unit={moneyUnit()} columns={segments.columns} rows={view === "annual" ? markSum(segments.rows, "earnings-sum") : segments.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">No segment or parts lines are filed for {view === "annual" ? "any fiscal year" : "any quarter"}.</p>
        )}
      </Exhibit>
      <Exhibit
        id="parts-reconciliation"
        title={reconTitle}
        description="The segment note's own reconciliation: its segments added up, against the total it gives, then the consolidated figure it reconciles that total to. The gap between the two is what the company's segment measure leaves out."
        notes={gaps}
        source={source}
      >
        {reconciliation.rows.length > 0 ? (
          <Sheet startAtEnd id="parts-reconciliation" caption="Reconciliation of the segments" unit={moneyUnit()} columns={reconciliation.columns} rows={markSum(reconciliation.rows, "sum")} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">The segment note&rsquo;s total is not filed for any fiscal year.</p>
        )}
      </Exhibit>
      <Exhibit
        title={netIncome !== null ? `Net income of ${amount(netIncome)} over ${incomePeriod}, as the base income statement reads it` : "The base income statement, as filed"}
        description={`The base statements are read on the same rules as every other company's, as consolidated, so total revenues here are not the segments' revenue above${results.family === "altManager" ? ": they carry the funds a manager controls, with their investments and income" : ""}; the parts above are the company's own. Left out, as ${possessive(name)} statements do not carry them or no part of the value reads them: ${notAPartsStatementWords(results.family)}.`}
        notes={statements.income.notes}
        source={source}
      >
        <Sheet startAtEnd id={`parts-income-${view}`} caption="Income statement" unit={moneyUnit()} columns={statements.columns} rows={statements.income.tables[0]!} />
      </Exhibit>
      <Exhibit title={assets !== null ? `Total assets of ${amount(assets)}, consolidated` : "The base balance sheet, as filed"} notes={statements.balance.notes} source={source}>
        <Sheet startAtEnd id={`parts-balance-${view}`} caption="Balance sheet" unit={moneyUnit()} columns={statements.columns} rows={statements.balance.tables[0]!} />
      </Exhibit>
      <Exhibit
        title={returned !== null ? `${amount(returned)} returned to shareholders in dividends and buybacks over ${incomePeriod}` : "The base cash flow statement, as filed"}
        notes={statements.cashFlow.notes}
        source={source}
      >
        <Sheet startAtEnd id={`parts-cashflow-${view}`} caption="Cash flow statement" unit={moneyUnit()} columns={statements.columns} rows={statements.cashFlow.tables[0]!} />
      </Exhibit>
    </>
  );
}
