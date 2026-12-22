"use client";

import { useMemo, useState } from "react";
import { LensCrossCheck } from "./lens/LensCrossCheck";
import { ProFormaNotice } from "./ProFormaNotice";
import { ValuationAnalysis, ValuationHero } from "./ValuationAnalysis";
import { useFootballField } from "./useFootballField";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { FilingHoldNotice } from "@/components/ui/FilingHoldNotice";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetCell, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import type { SourcedValue } from "@/data/model";
import { buildFootballField, METHOD_LABEL, METHOD_ORDER, type ValuationMethod, type ValuationRange } from "@/engines/football/engine";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { longDate, percent, priceAttribution, type FigureKind, money, moneyMillions, moneyUnit } from "@/workspace/format";
import { captiveMarketClaims, ENTERED_PRICE_NOTE, netDebtAsValued, NO_PRICE_NOTE, type WorkspaceResults } from "@/workspace/model";
import { possessive } from "@/workspace/kinds/operating";
import { SAMPLE_DEALS } from "@/workspace/deals";
import { claimsAhead } from "@/workspace/peers";
import { addDeals } from "@/workspace/store";
import { articleFor, CASE_LABEL, impliedTitle, reverseRows } from "@/workspace/tables/dcf";
import { ACQUISITION_WARNING } from "@/workspace/tables/adjustments";
import { sponsorPriceRows } from "@/workspace/tables/lbo";
import { relativeSummaryTable } from "@/workspace/tables/relative";
import { estimateNote, figureSource, periodLabel } from "@/workspace/tables/statements";
import { tape, term, type Term } from "@/workspace/terms";

const MILLION = 1_000_000;

const computed = (value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: Term[]): SheetCell => {
  const available = typeof value === "number" && Number.isFinite(value);
  return {
    value: available ? value : null,
    kind,
    decimals,
    source: available ? { kind: "model", formula, ...(terms ? { terms } : {}) } : { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` },
  };
};

function methodRows(results: WorkspaceResults): SheetRow[] {
  const each = (pick: (c: (typeof VALUATION_CASES)[number]) => SheetCell): SheetCell[] => VALUATION_CASES.map(pick);
  return [
    { key: "section-dcf", label: "Discounted cash flow" },
    { key: "dcfPerShare", label: "Value per share", style: "total", cells: each((c) => computed(results.dcf[c].impliedSharePrice, "perShare", "Equity value ÷ diluted shares. See the DCF tab.")) },
    { key: "dcfEv", label: `Enterprise value (${moneyMillions()})`, cells: each((c) => computed(results.dcf[c].enterpriseValue, "millions", "Present value of projected cash flows + present value of terminal value.")) },
    { key: "dcfMultiple", label: "Implied EV / next-year EBITDA", cells: each((c) => computed(results.dcf[c].impliedMultiples.evToNtmEbitda, "multiple", "Enterprise value ÷ first projected year's EBITDA.")) },
    { key: "section-lbo", label: "Leveraged buyout, on the terms in the LBO tab" },
    {
      key: "lboIrr",
      label: "Sponsor internal rate of return",
      style: "total",
      cells: each((c) => {
        const result = results.lbo[c];
        return computed(result.ok ? result.output.returns.grossIrr : null, "percent", "The yearly return on the sponsor's equity. See the LBO tab.");
      }),
    },
    {
      key: "lboMoic",
      label: "Multiple of money",
      cells: each((c) => {
        const result = results.lbo[c];
        return computed(result.ok ? result.output.returns.grossMoic : null, "multiple", "Sponsor proceeds ÷ sponsor equity invested.", 2);
      }),
    },
    ...sponsorPriceRows(results),
  ];
}

/** Clicks the cell a chart bar stands for, so the bar's figure is selected like any other. */
const selectCell = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

export function OverviewTab({ onOpen }: { onOpen: (view: string) => void }) {
  const { company, quote, results, previousResults, notes: allNotes, fieldNotes, unsupportedIndustry, sources, comps, precedents, previousComps, previousPrecedents, subject, store, lens: companyLens, financials } =
    useWorkspace();
  const deals = useWorkspaceState((state) => state.inputs.deals);
  const investmentsAsCash = useWorkspaceState((state) => state.inputs.investmentsAsCash);
  const dcfInputs = useWorkspaceState((state) => state.inputs.dcf);
  const previousDeals = useWorkspaceState((state) => state.previous?.deals ?? null);
  const terminalGrowth = useWorkspaceState((state) => state.inputs.dcf.terminalGrowthRate);
  const previousTerminalGrowth = useWorkspaceState((state) => state.previous?.dcf.terminalGrowthRate ?? null);
  // Methods the reader has taken off the chart. A view of the chart, not part of the model.
  const [hidden, setHidden] = useState<ValuationMethod[]>([]);
  const name = company.identity.name;
  const caveats = useMemo(() => caveatsFor(company, fieldNotes), [company, fieldNotes]);

  // ── Value per share by method ─────────────────────────────────────────────
  const activeCase = useWorkspaceState((state) => state.inputs.activeCase);
  const { field, titleFor, lens } = useFootballField(activeCase);
  const withheld = lens.withheld;
  const leadId = lens.lead === "comps" ? `comps-${lens.multiple}` : lens.lead;

  // The chart is drawn from the methods left switched on; its axis is refitted to them.
  const onChart = METHOD_ORDER.filter((method) => field.ranges.some((range) => range.method === method));
  const shownField = useMemo(
    () => buildFootballField({ ranges: field.ranges.filter((range) => !hidden.includes(range.method)), sharePrice: field.sharePrice }),
    [field, hidden],
  );

  const CELL_BEHIND: Record<string, string> = {
    market: "overview-figures/yearHigh/period",
    dcf: `overview-methods/dcfPerShare/${activeCase}`,
    lbo: `overview-methods/payAtMinimum/${activeCase}`,
  };
  // Every bar has its figure in a table below, and selects it: the chart never stands in for the table.
  const cellBehind = (range: ValuationRange): string | undefined =>
    CELL_BEHIND[range.id] ?? (range.method === "comps" || range.method === "precedents" ? `overview-relative/${range.id}/mid` : undefined);
  const chartRows: RangeRow[] = shownField.ranges.map((range) => ({
    key: range.id,
    lead: range.id === leadId,
    label: range.label,
    basis: range.basis,
    low: range.low,
    high: range.high,
    ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? CASE_LABEL[activeCase] + " case" : "Median" } : {}),
    context: range.method === "market",
    sample: range.illustrative,
    onSelect: cellBehind(range) ? selectCell(cellBehind(range)!) : undefined,
  }));

  const relative = useMemo(() => relativeSummaryTable(comps.result, precedents, deals), [comps, precedents, deals]);
  const previousRelative = useMemo(
    () => (previousComps && previousPrecedents && previousDeals ? relativeSummaryTable(previousComps.result, previousPrecedents, previousDeals) : null),
    [previousComps, previousPrecedents, previousDeals],
  );

  const title = titleFor(shownField);


  // The market-implied view beside the default DCF: the growth and margin the share price implies, base case.
  // A consolidated captive's DCF takes its finance arm's EBITDA out: its margins here say so.
  const implied = useMemo(() => reverseRows(results.dcf.base, terminalGrowth, quote, results.financeArm?.arm ?? null), [results, terminalGrowth, quote]);
  const previousImplied = useMemo(
    () => (previousResults && previousTerminalGrowth !== null ? reverseRows(previousResults.dcf.base, previousTerminalGrowth, quote, previousResults.financeArm?.arm ?? null) : null),
    [previousResults, previousTerminalGrowth, quote],
  );
  const impliedHeading = impliedTitle(results.dcf.base, quote, results.financeArm?.arm ?? null);

  const caseColumns = VALUATION_CASES.map((c) => ({ key: c, label: CASE_LABEL[c] }));
  const methods = useMemo(() => methodRows(results), [results]);
  const previousMethods = useMemo(() => (previousResults ? methodRows(previousResults) : null), [previousResults]);

  // ── Headline figures, each carrying the filing it came from ───────────────
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const cashFlow = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const period = income ? periodLabel(income) : "Latest";

  const netDebt = useMemo(() => netDebtAsValued(financials, { investmentsAsCash, dcf: dcfInputs }), [financials, investmentsAsCash, dcfInputs]);
  // A consolidated captive's DCF nets the industrial business's own debt and cash, while the comparables and the market's
  // enterprise value take consolidated net debt less the finance arm's receivables: each figure says which it is.
  const arm = netDebt.arm ?? null;

  const figures = useMemo(() => {
    const sourced = (value: SourcedValue | null | undefined, label: string, line: string): SheetCell => ({
      value: value ? value.value / MILLION : null,
      kind: "millions",
      source: figureSource(
        company,
        value ?? null,
        `${label} is not available from the company's filings for this period.`,
        estimateNote(caveats, line, value, income),
      ),
    });
    // A ratio of two filed figures is derived from the filings, and is set as one, as on the Financials tab.
    const ratio = (top: SourcedValue | null | undefined, bottom: SourcedValue | null | undefined, kind: FigureKind, formula: string): SheetCell => {
      const cell = computed(top && bottom && bottom.value !== 0 ? top.value / bottom.value : null, kind, formula);
      return cell.value === null ? cell : { ...cell, source: { kind: "derived", formula } };
    };

    const rows: SheetRow[] = [
      { key: "revenue", label: "Revenue", cells: [sourced(income?.revenue, "Revenue", "revenue")] },
      { key: "ebitda", label: "EBITDA before adjustments", cells: [sourced(income?.ebitda, "EBITDA", "ebitda")] },
      {
        key: "ebitdaMargin",
        label: arm ? "EBITDA margin, consolidated" : "EBITDA margin before adjustments",
        style: "ratio",
        cells: [ratio(income?.ebitda, income?.revenue, "percent", arm ? `EBITDA ÷ revenue, both the consolidated company's, ${possessive(arm)} included.` : "EBITDA ÷ revenue.")],
      },
      { key: "adjustedEbitda", label: "Adjusted EBITDA", cells: [computed(subject.ebitda === null ? null : subject.ebitda / MILLION, "millions", "EBITDA after the adjustments shown on Financials.")] },
      { key: "netIncome", label: "Net income", cells: [sourced(income?.netIncome, "Net income", "netIncome")] },
      { key: "freeCashFlow", label: "Free cash flow", cells: [sourced(cashFlow?.freeCashFlow, "Free cash flow", "freeCashFlow")] },
      // Net debt as the DCF's bridge takes it: one figure in the panel, not the filed debt less cash beside a sum that also
      // nets investments (GE Aerospace's 10,562 against (25,159)). The enterprise value below adds the same figure, except
      // for a consolidated captive, whose rows name the two bases.
      { key: "netDebt", label: arm ? "Net debt in the DCF (industrial business)" : "Net debt", cells: [computed(netDebt.value, "millions", netDebt.formula, undefined, netDebt.terms)] },
      {
        key: "leverage",
        label: arm ? "Net debt in the DCF / consolidated adjusted EBITDA" : "Net debt / adjusted EBITDA",
        style: "ratio",
        cells: [
          computed(
            subject.ebitda ? (netDebt.value * MILLION) / subject.ebitda : null,
            "multiple",
            arm
              ? `The DCF's net debt above ÷ adjusted EBITDA, which is the consolidated company's, ${possessive(arm)} included. See the Financials reconciliation.`
              : "Net debt ÷ adjusted EBITDA. See the Financials reconciliation.",
          ),
        ],
      },
    ];

    if (quote) {
      const shares = subject.dilutedShares;
      const shareSource = subject.sources?.dilutedShares;
      const estimate = shareSource?.kind === "estimated" ? shareSource : null;
      const marketValue = shares !== null ? quote.price * shares : null;
      // One definition of enterprise value at the market price, as on the Comps tab: what ranks ahead of the common equity
      // (net debt, noncontrolling interests, preferred stock) is added. Long-term investments are netted only where they
      // count as cash (not for a managed care insurer). For a consolidated captive the net debt here is the comparables'
      // (consolidated, less the finance arm's receivables), not the DCF bridge's industrial net debt above.
      const claims = claimsAhead(subject, investmentsAsCash);
      const enterpriseValue = marketValue !== null && claims !== null ? marketValue + claims : null;
      const captive = captiveMarketClaims(financials, { investmentsAsCash, dcf: dcfInputs }, subject, marketValue);
      const consolidatedDebt = captive ? `consolidated net debt${captive.receivables ? ` less ${possessive(captive.arm)} receivables` : ""}` : null;
      rows.push(
        { key: "section-market", label: quote.manual ? "At the share price entered" : `Market, ${longDate(quote.asOf)}` },
        {
          key: "sharePrice",
          label: `Share price (${money()})`,
          cells: [
            quote.manual
              ? { value: quote.price, kind: "perShare", source: { kind: "input", basis: "The share price you entered in the bar at the top. No market data source supplied one." } }
              : { value: quote.price, kind: "perShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } },
          ],
        },
        ...(quote.yearLow !== null && quote.yearHigh !== null
          ? [
              { key: "yearLow", label: `52-week low (${money()})`, cells: [{ value: quote.yearLow, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }] },
              { key: "yearHigh", label: `52-week high (${money()})`, cells: [{ value: quote.yearHigh, kind: "perShare" as const, source: { kind: "market" as const, source: quote.source, asOf: quote.asOf } }] },
            ]
          : []),
        {
          key: "marketValue",
          label: "Equity market value",
          cells: [
            computed(marketValue !== null ? marketValue / MILLION : null, "millions", estimate
              ? `Share price × estimated diluted shares. ${estimate.formula}`
              : "Share price × current diluted shares, including exchangeable units.", undefined,
              tape(term("Share price", quote.price, "perShare", quote.manual ? "input" : "market"), term(estimate ? "Est. diluted shares, millions" : "Diluted shares and units, millions", shares !== null ? shares / MILLION : null, "shares", estimate ? "estimated" : "model", "×")),
            ),
          ],
        },
        {
          key: "claims",
          // A captive's claims name its net debt's basis; what else is in them is listed, with amounts, in the sources panel.
          label: captive
            ? captive.receivables ? "Plus net debt less finance receivables, and other claims" : "Plus consolidated net debt and other claims"
            : `Plus net debt${investmentsAsCash ? "" : " (long-term investments not counted as cash)"}, noncontrolling interests and preferred stock`,
          style: "indent",
          cells: [
            captive
              ? computed(claims !== null ? claims / MILLION : null, "millions", captive.formula, undefined, captive.terms)
              : computed(claims !== null ? claims / MILLION : null, "millions", "Net debt + noncontrolling interests + preferred stock, from the latest balance sheet."),
          ],
        },
        {
          key: "enterpriseValue",
          label: "Enterprise value",
          cells: [
            computed(
              enterpriseValue !== null ? enterpriseValue / MILLION : null,
              "millions",
              captive
                ? `Equity market value + the claims above: ${consolidatedDebt}, and the other claims ahead of the common equity, as on the Comps tab. It does not use the DCF's net debt.`
                : "Equity market value + net debt + noncontrolling interests + preferred stock, as on the Comps tab.",
              undefined,
              tape(
                term("Equity market value", marketValue !== null ? marketValue / MILLION : null, "millions", "model"),
                term(captive ? "Consolidated net debt and other claims" : "Net debt and other claims", claims !== null ? claims / MILLION : null, "millions", "derived", "+"),
              ),
            ),
          ],
        },
        {
          key: "evEbitda",
          label: "EV / adjusted EBITDA",
          style: "ratio",
          cells: [
            computed(enterpriseValue !== null && subject.ebitda ? enterpriseValue / subject.ebitda : null, "multiple", "Enterprise value ÷ adjusted EBITDA. See the Financials reconciliation.", undefined,
              tape(term("Enterprise value", enterpriseValue !== null ? enterpriseValue / MILLION : null, "millions", "model"), term("Adjusted EBITDA, last twelve months", subject.ebitda !== null ? subject.ebitda / MILLION : null, "millions", "model", "÷")),
            ),
          ],
        },
      );
    }
    // A stale cash or earnings bridge also invalidates market EV and leverage.
    const bridge = new Set(["netDebt", "leverage", "claims", "enterpriseValue", "evEbitda"]);
    return annotate([companyLens?.withheld ? rows.filter(row => !bridge.has(row.key)) : rows], caveats);
  }, [company, income, cashFlow, quote, caveats, subject, investmentsAsCash, netDebt, arm, financials, dcfInputs, companyLens?.withheld]);

  const revenue = income?.revenue?.value ?? null;
  const margin = subject.ebitda !== null && revenue ? subject.ebitda / revenue : null;
  const figuresTitle =
    revenue !== null && margin !== null
      ? `${name} earned ${money()}${(revenue / 1e9).toFixed(1)} billion of revenue at ${articleFor(percent(margin))} ${percent(margin)} adjusted EBITDA margin${arm ? `, ${arm} included,` : ""} over ${period === "Latest" ? "the latest period" : period.startsWith("LTM") ? "the last twelve months" : period}`
      : "Headline figures";

  // ── Everything the reader should know before trusting the numbers ─────────
  // An acquisition since the year end is set out at the head of the page, with the acquired EBITDA to enter.
  const dataWarnings = company.warnings.filter((warning) => warning.severity === "warning" && warning.code !== ACQUISITION_WARNING);
  const dataNotes = company.warnings.filter((warning) => warning.severity === "info" && !warning.code.endsWith("-not-possible"));
  const reason = companyLens?.review;
  const review = reason && !withheld?.includes(reason)
    ? (companyLens?.withheld && reason.startsWith(companyLens.withheld) ? reason.slice(companyLens.withheld.length).trim() : reason)
    : null;
  const notes = allNotes.filter(note => !withheld || note !== "Valuation withheld. " + companyLens?.withheld);
  const caveatCount = dataWarnings.length + dataNotes.length + notes.length + (unsupportedIndustry ? 1 : 0) + (review ? 1 : 0);
  const caveatTitle =
    caveatCount === 0
      ? "The filings supplied every line the models need"
      : `${caveatCount} ${caveatCount === 1 ? "thing" : "things"} to know about this company's data`;

  return (
    <>
      <ProFormaNotice />
      {withheld && companyLens?.filingHold ? (
        <FilingHoldNotice hold={companyLens.filingHold} id="withheld-heading" action={
          <button type="button" className="min-h-11 justify-self-start font-semibold text-claret underline underline-offset-2" onClick={() => onOpen("financials")}>
            Open the filed statements →
          </button>
        } />
      ) : withheld ? (
        <section className="mb-6" aria-labelledby="withheld-heading">
          <Notice tone="warning">
            <div className="grid items-start gap-x-5 sm:grid-cols-[1fr_auto]">
              <div>
                <h2 className="font-semibold" id="withheld-heading">Valuation withheld</h2>
                <p className="mt-1 max-w-[85ch]">{withheld}</p>
              </div>
              <button type="button" className="min-h-11 justify-self-start font-semibold text-claret underline underline-offset-2" onClick={() => onOpen("dcf")}>
                Open diagnostic DCF →
              </button>
            </div>
          </Notice>
        </section>
      ) : (
        <>
          <ValuationHero selectCell={selectCell} />
          <Exhibit
            title="Valuation ranges"
            actions={<span className="text-ink-2">{money()} per share</span>}
            source={`Source: model output on the assumptions in each tab.${quote ? ` ${priceAttribution(quote)}` : ""}`}
          >
            {chartRows.length > 0 && (
              <div className="mb-5 pt-1">
                <RangeChart
                  label="Value per share by method"
                  rows={chartRows}
                  reference={quote ? { value: quote.price, label: quote.manual ? "Share price entered" : "Market price" } : undefined}
                />
              </div>
            )}
            <details className="mb-4 text-ink-2">
              <summary className="cursor-pointer font-semibold">Methods and assumptions</summary>
              <p className="my-2">
                {title} {lens.reason ?? lens.notMeaningful}
              </p>
              {onChart.length > 1 && (
                <fieldset className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <legend className="sr-only">Methods shown on the chart</legend>
                  <span aria-hidden className="text-ink-2">
                    Show
                  </span>
                  {onChart.map((method) => (
                    <label key={method} className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={!hidden.includes(method)}
                        onChange={(event) => setHidden((current) => (event.target.checked ? current.filter((entry) => entry !== method) : [...current, method]))}
                        className="size-3.5 accent-(--ink)"
                      />
                      {METHOD_LABEL[method]}
                    </label>
                  ))}
                </fieldset>
              )}
            </details>
            <div className="min-[73.8125rem]:hidden">
              <ValuationAnalysis onOpen={onOpen} compact />
            </div>

            {field.missing.length > 0 && (
              <ul className="mb-4 space-y-1 text-ink-2">
                {field.missing.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span>
                      <span className="font-semibold text-ink">Not on the chart: {entry.label.charAt(0).toLowerCase()}{entry.label.slice(1)}.</span> {entry.reason}
                    </span>
                    {/* With no deals yet, the method can still be seen at work on the sample deals, marked as samples throughout. */}
                    {entry.method === "precedents" && deals.length === 0 && (
                      <TextButton onClick={() => store.getState().edit((current) => addDeals(current, SAMPLE_DEALS))}>Load the sample deals</TextButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {shownField.ranges.some((range) => range.illustrative && range.method === "lbo") && (
              <p className="mb-4 max-w-[78ch] text-ink-2">
                The hatched buyout range is for reference only. The transaction is too large for the sponsor comparison.
              </p>
            )}
            {shownField.ranges.some((range) => range.illustrative && range.method === "precedents") && (
              <p className="mb-4 max-w-[78ch] text-ink-2">
                The hatched precedent range uses invented sample deals. It shows how the method works and takes no part
                in the comparison above.
              </p>
            )}
            {relative.rows.length > 0 && (
              <div className="mb-5">
                <Sheet id="overview-relative" caption="Value per share on peers' and deals' multiples" columns={relative.columns} rows={relative.rows} previousRows={previousRelative?.rows} />
              </div>
            )}
            <Sheet id="overview-methods" caption="Valuation by method and case" columns={caseColumns} rows={methods} previousRows={previousMethods} />
          </Exhibit>

          <LensCrossCheck />

          {impliedHeading && results.dcf.base.projectedFinancials.length > 0 && (
            <Exhibit
              title={impliedHeading}
              description="The market-implied view beside the default DCF, base case. Each implied figure moves one assumption alone, the rest held as in the DCF, until the DCF's value equals the share price."
              actions={<TextButton onClick={() => onOpen("dcf")}>Open the DCF</TextButton>}
              source={`Source: model output on the assumptions in the DCF tab. ${priceAttribution(quote!)}`}
            >
              <div className="max-w-[40rem]">
                <Sheet id="overview-implied" caption="The DCF beside what the share price implies" columns={implied.columns} rows={implied.rows} previousRows={previousImplied?.rows} />
              </div>
            </Exhibit>
          )}
        </>
      )}

      <div className="grid grid-cols-2 gap-x-8 max-[82.5rem]:grid-cols-1">
        <Exhibit
          title={figuresTitle}
          notes={figures.notes}
          source={`Source: ${company.report ? `${company.report.fileName}, read by AI and checked against the report's text. Select a figure to see where it is in the report.` : `company filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}. Select a figure to see its filing.`}${quote ? ` ${priceAttribution(quote)}` : ""}`}
        >
          <Sheet compact id="overview-figures" caption="Headline figures" unit={moneyUnit()} columns={[{ key: "period", label: period }]} rows={figures.tables[0]!} />
        </Exhibit>

        <Exhibit title={caveatTitle} source="Source: checks made when the filings were read, and when the starting assumptions were set.">
          {caveatCount === 0 ? (
            <p className="max-w-[60ch] text-ink-2">
              Each balance sheet balances, each cash flow statement sums to the change in cash, and no line had to be
              estimated.
            </p>
          ) : (
            <ul className="max-w-[78ch] space-y-2">
              {review && (
                <li>
                  <Notice tone="warning">
                    <span className="font-semibold">{companyLens?.reviewEdited ? "Under review on the assumptions in use." : "Default figures under review."}</span> {review}
                  </Notice>
                </li>
              )}
              {unsupportedIndustry && (
                <li>
                  <Notice tone="warning">
                    {name} is {unsupportedIndustry}. A DCF on unlevered cash flow and an LBO on EBITDA do not describe
                    how such a company is valued, so treat the results here as illustration only.
                  </Notice>
                </li>
              )}
              {dataWarnings.map((warning, i) => (
                <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}-${i}`}>
                  <Notice tone="warning">{warning.message}</Notice>
                </li>
              ))}
              {notes.map((note) => (
                <li key={note}>
                  <Notice>{note === NO_PRICE_NOTE && quote?.manual ? ENTERED_PRICE_NOTE : note}</Notice>
                </li>
              ))}
              {dataNotes.map((warning, i) => (
                <li key={`${warning.code}-${warning.line ?? ""}-${warning.period ?? ""}-${i}`}>
                  <Notice>{warning.message}</Notice>
                </li>
              ))}
            </ul>
          )}
        </Exhibit>
      </div>
    </>
  );
}
