"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetCell, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace } from "@/components/workspace/WorkspaceProvider";
import type { SourcedValue } from "@/data/model";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { percent, perShare, type FigureKind } from "@/workspace/format";
import type { WorkspaceResults } from "@/workspace/model";
import { CASE_LABEL } from "@/workspace/tables/dcf";
import { figureSource, periodLabel } from "@/workspace/tables/statements";

const MILLION = 1_000_000;

const computed = (value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number): SheetCell => {
  const available = typeof value === "number" && Number.isFinite(value);
  return {
    value: available ? value : null,
    kind,
    decimals,
    source: available ? { kind: "model", formula } : { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` },
  };
};

function methodRows(results: WorkspaceResults): SheetRow[] {
  const dcf = (pick: (c: (typeof VALUATION_CASES)[number]) => SheetCell): SheetCell[] => VALUATION_CASES.map(pick);
  return [
    { key: "section-dcf", label: "Discounted cash flow" },
    { key: "dcfPerShare", label: "Value per share", style: "total", cells: dcf((c) => computed(results.dcf[c].impliedSharePrice, "perShare", "Equity value ÷ diluted shares. See the DCF tab.")) },
    { key: "dcfEv", label: "Enterprise value ($ millions)", cells: dcf((c) => computed(results.dcf[c].enterpriseValue, "millions", "Present value of projected cash flows + present value of terminal value.")) },
    { key: "dcfMultiple", label: "Implied EV / next-year EBITDA", cells: dcf((c) => computed(results.dcf[c].impliedMultiples.evToNtmEbitda, "multiple", "Enterprise value ÷ first projected year's EBITDA.")) },
    { key: "section-lbo", label: "Leveraged buyout" },
    {
      key: "lboIrr",
      label: "Sponsor internal rate of return",
      style: "total",
      cells: dcf((c) => {
        const result = results.lbo[c];
        return computed(result.ok ? result.output.returns.grossIrr : null, "percent", "The yearly return on the sponsor's equity. See the LBO tab.");
      }),
    },
    {
      key: "lboMoic",
      label: "Multiple of money",
      cells: dcf((c) => {
        const result = results.lbo[c];
        return computed(result.ok ? result.output.returns.grossMoic : null, "multiple", "Sponsor proceeds ÷ sponsor equity invested.", 2);
      }),
    },
  ];
}

export function OverviewTab({ onOpen }: { onOpen: (view: string) => void }) {
  const { company, quote, results, previousResults, notes, unsupportedIndustry, sources } = useWorkspace();
  const name = company.identity.name;

  const base = results.dcf.base.impliedSharePrice;
  const low = Math.min(results.dcf.downside.impliedSharePrice, results.dcf.upside.impliedSharePrice);
  const high = Math.max(results.dcf.downside.impliedSharePrice, results.dcf.upside.impliedSharePrice);
  const dcfWorks = results.dcf.base.projectedFinancials.length > 0 && Number.isFinite(base);

  const chartRows: RangeRow[] = [];
  if (quote && quote.yearLow !== null && quote.yearHigh !== null) {
    chartRows.push({ key: "range", label: "52-week trading range", basis: "Low to high", low: quote.yearLow, high: quote.yearHigh, context: true });
  }
  if (dcfWorks) {
    chartRows.push({ key: "dcf", label: "Discounted cash flow", basis: "Downside to upside case", low, high, mid: base, midLabel: "Base case" });
  }

  const title = !dcfWorks
    ? `The DCF for ${name} cannot be computed on the current assumptions`
    : quote
      ? `The DCF puts ${name} at ${perShare(low)} to ${perShare(high)} a share, against ${perShare(quote.price)} in the market`
      : `The DCF puts ${name} at ${perShare(low)} to ${perShare(high)} a share, with ${perShare(base)} in the base case`;

  const caseColumns = VALUATION_CASES.map((c) => ({ key: c, label: CASE_LABEL[c] }));
  const methods = useMemo(() => methodRows(results), [results]);
  const previousMethods = useMemo(() => (previousResults ? methodRows(previousResults) : null), [previousResults]);

  // Headline figures, each carrying the filing it came from.
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const balance = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const cashFlow = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const period = income ? periodLabel(income) : "Latest";

  const figures = useMemo(() => {
    const sourced = (value: SourcedValue | null | undefined, label: string): SheetCell => ({
      value: value ? value.value / MILLION : null,
      kind: "millions",
      source: figureSource(company, value ?? null, `${label} is not available from the company's filings for this period.`),
    });
    const ratio = (top: SourcedValue | null | undefined, bottom: SourcedValue | null | undefined, kind: FigureKind, formula: string): SheetCell =>
      computed(top && bottom && bottom.value !== 0 ? top.value / bottom.value : null, kind, formula);

    const rows: SheetRow[] = [
      { key: "revenue", label: "Revenue", cells: [sourced(income?.revenue, "Revenue")] },
      { key: "ebitda", label: "EBITDA", cells: [sourced(income?.ebitda, "EBITDA")] },
      { key: "ebitdaMargin", label: "EBITDA margin", style: "ratio", cells: [ratio(income?.ebitda, income?.revenue, "percent", "EBITDA ÷ revenue.")] },
      { key: "netIncome", label: "Net income", cells: [sourced(income?.netIncome, "Net income")] },
      { key: "freeCashFlow", label: "Free cash flow", cells: [sourced(cashFlow?.freeCashFlow, "Free cash flow")] },
      { key: "netDebt", label: "Net debt", cells: [sourced(balance?.netDebt, "Net debt")] },
      { key: "leverage", label: "Net debt / EBITDA", style: "ratio", cells: [ratio(balance?.netDebt, income?.ebitda, "multiple", "Net debt ÷ EBITDA.")] },
    ];

    if (quote) {
      const shares = income?.weightedAverageSharesOutDiluted?.value ?? null;
      const marketValue = shares !== null ? quote.price * shares : null;
      const enterpriseValue = marketValue !== null && balance?.netDebt ? marketValue + balance.netDebt.value : marketValue;
      rows.push(
        { key: "section-market", label: `Market, ${quote.asOf}` },
        { key: "marketValue", label: "Equity market value", cells: [computed(marketValue !== null ? marketValue / MILLION : null, "millions", "Share price × diluted shares.")] },
        { key: "enterpriseValue", label: "Enterprise value", cells: [computed(enterpriseValue !== null ? enterpriseValue / MILLION : null, "millions", "Equity market value + net debt.")] },
        { key: "evEbitda", label: "EV / EBITDA", style: "ratio", cells: [computed(enterpriseValue !== null && income?.ebitda ? enterpriseValue / income.ebitda.value : null, "multiple", "Enterprise value ÷ EBITDA.")] },
      );
    }
    return rows;
  }, [company, income, balance, cashFlow, quote]);

  const revenue = income?.revenue?.value ?? null;
  const margin = income?.ebitda && revenue ? income.ebitda.value / revenue : null;
  const figuresTitle =
    revenue !== null && margin !== null
      ? `${name} earned $${(revenue / 1e9).toFixed(1)} billion of revenue at a ${percent(margin)} EBITDA margin over ${period === "Latest" ? "the latest period" : period.startsWith("LTM") ? "the last twelve months" : period}`
      : "Headline figures";

  // Everything the reader should know before trusting the numbers.
  const dataWarnings = company.warnings.filter((warning) => warning.severity === "warning");
  const dataNotes = company.warnings.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible"));
  const caveats = dataWarnings.length + dataNotes.length + notes.length + (unsupportedIndustry ? 1 : 0);
  const caveatTitle =
    caveats === 0
      ? "The filings supplied every line the models need"
      : `${caveats} ${caveats === 1 ? "thing" : "things"} to know about this company's data`;

  return (
    <>
      <Exhibit
        title={title}
        description={chartRows.length > 0 ? "Value per share by method. The tick marks the base case." : undefined}
        actions={
          <>
            <TextButton onClick={() => onOpen("dcf")}>Open the DCF</TextButton>
            <TextButton onClick={() => onOpen("lbo")}>Open the LBO</TextButton>
          </>
        }
        source={
          <>
            Source: model output on the assumptions in each tab.
            {quote ? ` Market price and trading range from ${quote.source}, ${quote.asOf}.` : " No share price is available, so the ranges are not compared with the market."}
          </>
        }
      >
        {chartRows.length > 0 && (
          <div className="mb-5 max-w-[60rem] pt-1">
            <RangeChart
              label="Value per share by method"
              rows={chartRows}
              reference={quote ? { value: quote.price, label: "Market price" } : undefined}
            />
          </div>
        )}
        <div className="max-w-[46rem]">
          <Sheet id="overview-methods" caption="Valuation by method and case" columns={caseColumns} rows={methods} previousRows={previousMethods} />
        </div>
      </Exhibit>

      <Exhibit
        title={figuresTitle}
        source={`Source: company filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}. Select a figure to see its filing.`}
      >
        <div className="max-w-[34rem]">
          <Sheet id="overview-figures" caption="Headline figures" unit="$ in millions" columns={[{ key: "period", label: period }]} rows={figures} />
        </div>
      </Exhibit>

      <Exhibit title={caveatTitle} source="Source: checks made when the filings were read, and when the starting assumptions were set.">
        {caveats === 0 ? (
          <p className="max-w-[70ch] text-ink-2">
            Each balance sheet balances, each cash flow statement sums to the change in cash, and no line had to be
            estimated.
          </p>
        ) : (
          <ul className="max-w-[78ch] space-y-2">
            {unsupportedIndustry && (
              <li>
                <Notice tone="warning">
                  {name} is a {unsupportedIndustry}. A DCF on unlevered cash flow and an LBO on EBITDA do not describe
                  how such a company is valued, so treat the results here as illustration only.
                </Notice>
              </li>
            )}
            {dataWarnings.map((warning) => (
              <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}`}>
                <Notice tone="warning">{warning.message}</Notice>
              </li>
            ))}
            {notes.map((note) => (
              <li key={note}>
                <Notice>{note}</Notice>
              </li>
            ))}
            {dataNotes.map((warning) => (
              <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}`}>
                <Notice>{warning.message}</Notice>
              </li>
            ))}
          </ul>
        )}
      </Exhibit>
    </>
  );
}
