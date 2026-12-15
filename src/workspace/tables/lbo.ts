// =============================================================================
// LBO TABLES
// The rows the LBO tab shows, built from the model's results. Pure.
// Amounts leave the engine in dollars and are shown in $ millions.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { LBOOutput, TransactionStructure } from "@/engines/lbo";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { riskFreeBond } from "@/data/reference/local";
import { displayCurrency, multiple, percent, projectionYearLabel, type FigureKind, moneyMillions } from "@/workspace/format";
import {
  entryEnterpriseValue,
  SPONSOR_RETURN_BAND,
  type DealTranche,
  type EntryFigures,
  type LboDeal,
  type LboResult,
  type WorkspaceInputs,
  type WorkspaceResults,
} from "@/workspace/model";
import { setBaseRate, setDeal, setTranche } from "@/workspace/store";
import { CASE_LABEL } from "./dcf";

type Edit = (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;

const MILLION = 1_000_000;

const model = (value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number): SheetCell => {
  const available = typeof value === "number" && Number.isFinite(value);
  return {
    value: available ? value : null,
    kind,
    decimals,
    source: available
      ? { kind: "model", formula }
      : { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` },
  };
};

const dollars = (value: number | null | undefined, formula: string): SheetCell =>
  model(typeof value === "number" ? value / MILLION : null, "millions", formula);

const valueColumn: SheetColumn[] = [{ key: "value", label: "Value" }];

/** Returns for each case, side by side. A withheld valuation keeps the returns
 * as diagnostics but leaves out what a sponsor could pay per share. */
export function lboSummaryRows(results: WorkspaceResults, { withheld = false }: { withheld?: boolean } = {}): { columns: SheetColumn[]; rows: SheetRow[] } {
  const each = (build: (output: LBOOutput) => SheetCell, formula: string): SheetCell[] =>
    VALUATION_CASES.map((c) => {
      const result: LboResult = results.lbo[c];
      return result.ok ? build(result.output) : { value: null, kind: "number", source: { kind: "missing", reason: `${formula} The model could not be computed: ${result.error}` } };
    });
  const row = (key: string, label: string, build: (output: LBOOutput) => SheetCell, style?: SheetRow["style"]): SheetRow => ({
    key,
    label,
    style,
    cells: each(build, ""),
  });

  return {
    columns: VALUATION_CASES.map((c) => ({ key: c, label: CASE_LABEL[c] })),
    rows: [
      row("entryEv", "Enterprise value at entry", (o) => dollars(o.entryValuation.entryEnterpriseValue, "Offer price × diluted shares + net debt and other claims, or the entry multiple × last-twelve-months EBITDA.")),
      row("entryMultiple", "Entry EV / EBITDA", (o) => model(o.entryValuation.entryMultiple, "multiple", "Enterprise value at entry ÷ last-twelve-months EBITDA."), "ratio"),
      row("equity", "Sponsor equity invested", (o) => dollars(o.returns.sponsorEquityInvested, "Total uses of funds − debt raised − management rollover + sponsor contributions to cover shortfalls before the exit year.")),
      row("exitEbitda", "EBITDA in the exit year", (o) => dollars(o.exitAnalysis.exitEbitda, "Projected EBITDA in the year of exit.")),
      row("exitMultiple", "Exit EV / EBITDA", (o) => model(o.exitAnalysis.exitMultiple, "multiple", "The exit multiple assumption. The downside case is one turn lower and the upside one turn higher."), "ratio"),
      row("exitEv", "Enterprise value at exit", (o) => dollars(o.exitAnalysis.exitEnterpriseValue, "Exit-year EBITDA × exit multiple.")),
      row("exitNetDebt", "Less: net debt at exit", (o) => dollars(o.exitAnalysis.netDebtAtExit, "Debt outstanding at exit less cash on the balance sheet.")),
      row("exitCosts", "Less: costs of sale", (o) => dollars(o.exitAnalysis.exitCosts + o.exitAnalysis.managementDilution, "Enterprise value at exit × exit costs, plus the management incentive pool's share of equity.")),
      row("exitEquity", "Sponsor proceeds at exit", (o) => dollars(o.returns.sponsorExitEquity, "Equity value at exit, never below nothing, × the sponsor's share of the equity, less any shortfall in the exit year settled from the sale."), "total"),
      row("moic", "Multiple of money", (o) => model(o.returns.grossMoic, "multiple", "Sponsor proceeds, including any dividends, ÷ sponsor equity invested.", 2), "total"),
      row("irr", "Internal rate of return", (o) => model(o.returns.grossIrr, "percent", "The yearly rate at which the sponsor's proceeds, discounted, equal the equity invested."), "total"),
      ...(withheld ? [] : sponsorPriceRows(results)),
    ],
  };
}

/**
 * The price per share at which the buyout earns each end of a sponsor's target
 * return, with the debt package and exit terms as entered. Shown on the LBO tab
 * and beside the other methods on the Overview.
 */
export function sponsorPriceRows(results: WorkspaceResults): SheetRow[] {
  const cells = (pick: "atMinimumReturn" | "atDemandingReturn", target: number): SheetCell[] =>
    VALUATION_CASES.map((c): SheetCell => {
      const price = results.sponsorPrice[c];
      const formula = `The price per share at which the buyout returns ${percent(target, 0)} a year to the sponsor, found by repricing the offer with the debt raised and the exit terms unchanged.`;
      const reason = price.reason ?? (pick === "atDemandingReturn" ? price.demandingReason : null);
      return !reason
        ? model(price[pick], "perShare", price.tooLarge ? `${formula} ${price.tooLarge}` : formula)
        : { value: null, kind: "perShare", source: { kind: "missing", reason } };
    });
  return [
    { key: "section-pay", label: "What a sponsor could pay, per share" },
    { key: "payAtMinimum", label: `For a ${percent(SPONSOR_RETURN_BAND.minimum, 0)} yearly return`, style: "total", cells: cells("atMinimumReturn", SPONSOR_RETURN_BAND.minimum) },
    { key: "payAtDemanding", label: `For a ${percent(SPONSOR_RETURN_BAND.demanding, 0)} yearly return`, cells: cells("atDemandingReturn", SPONSOR_RETURN_BAND.demanding) },
  ];
}

interface DealSpec {
  field: keyof LboDeal;
  label: string;
  kind: FigureKind;
  basis: string;
  min: number;
  max: number;
  decimals?: number;
  /** Deal amounts are stored in dollars and edited in $ millions. */
  inDollars?: boolean;
}

function dealRow(spec: DealSpec, inputs: WorkspaceInputs, defaults: WorkspaceInputs, edit: Edit): SheetRow {
  const scale = spec.inDollars ? MILLION : 1;
  const value = (inputs.deal[spec.field] as number) / scale;
  const start = (defaults.deal[spec.field] as number) / scale;
  const changed = Math.abs(value - start) > 1e-12;
  const startText = spec.kind === "percent" ? percent(start) : spec.kind === "multiple" ? multiple(start) : start.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return {
    key: spec.field,
    label: spec.label,
    cells: [
      {
        value,
        kind: spec.kind,
        decimals: spec.decimals,
        min: spec.min,
        max: spec.max,
        onEdit: (next) => edit((current) => setDeal(current, spec.field, (next * scale) as never)),
        source: { kind: "input", basis: changed ? `Your assumption. The starting value was ${startText}.` : spec.basis },
      },
    ],
  };
}

/** The terms of the buyout: how it is priced, and how it ends. */
export function dealRows(
  inputs: WorkspaceInputs,
  defaults: WorkspaceInputs,
  entry: EntryFigures,
  transaction: TransactionStructure,
  edit: Edit,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const deal = inputs.deal;
  const row = (spec: DealSpec): SheetRow => dealRow(spec, inputs, defaults, edit);
  const enterpriseValue = entryEnterpriseValue(deal, entry);
  const byPremium = deal.entryMode === "premium" && deal.sharePrice !== null;

  const pricing: SheetRow[] = byPremium
    ? [
        row({ field: "sharePrice", label: "Share price before the offer ($)", kind: "perShare", min: 0.01, max: 1e6, basis: "Starting value: the latest share price." }),
        row({ field: "premiumPct", label: "Premium paid", kind: "percent", min: -0.5, max: 3, basis: "Starting value: 30%, a typical premium in a public-company buyout." }),
        { key: "offerPrice", label: "Offer price per share", cells: [model(deal.sharePrice! * (1 + deal.premiumPct), "perShare", "Share price × (1 + premium).")] },
        { key: "impliedMultiple", label: "Implied EV / EBITDA", style: "ratio", cells: [model(transaction.entry.entryEbitdaMultiple, "multiple", "Enterprise value at entry ÷ last-twelve-months EBITDA.")] },
      ]
    : [
        row({ field: "entryMultiple", label: "Entry EV / EBITDA", kind: "multiple", min: 1, max: 60, basis: "Starting value: 10x, used because no share price is available to price the offer from." }),
      ];

  return {
    columns: valueColumn,
    rows: [
      { key: "section-entry", label: "Entry" },
      ...pricing,
      { key: "enterpriseValue", label: "Enterprise value at entry", style: "total", cells: [dollars(enterpriseValue, byPremium ? "Offer price × diluted shares + net debt and continuing claims, less equity-method stakes and separately valued strategic holdings, as in the DCF equity bridge." : "Entry multiple × last-twelve-months EBITDA.")] },
      ...(Math.abs(entry.otherClaims) > 0.5e6
        ? [{ key: "otherClaims", label: "Claims that stay in place", cells: [dollars(entry.otherClaims, `The DCF equity bridge includes noncontrolling interests, preferred stock, pension deficits and any selected lease liabilities, less equity-method stakes and separately valued strategic holdings. These net claims reduce the equity price at entry and sale proceeds at exit.${(inputs.dcf.minorityProfit ?? 0) > 0 ? ` The model also assumes annual minority distributions of ${(inputs.dcf.minorityProfit ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 })} million, based on estimated minority earnings.` : ""}`)] }]
        : []),
      { key: "ltmEbitda", label: "Last-twelve-months EBITDA", cells: [dollars(entry.ltmEbitda, "From the company's filings; see the Financials tab.")] },
      row({ field: "feesPct", label: "Transaction fees, % of enterprise value", kind: "percent", min: 0, max: 0.2, basis: "Starting value: 2%, for advisers, lawyers and accountants." }),
      row({ field: "financingFeesPct", label: "Financing fees, % of debt raised", kind: "percent", decimals: 2, min: 0, max: 0.1, basis: "Starting value: 2.5%, a typical arrangement fee and original issue discount on buyout debt." }),
      row({ field: "managementRolloverPct", label: "Management rollover, % of equity", kind: "percent", min: 0, max: 0.9, basis: "Starting value: none." }),
      row({ field: "minimumCash", label: "Cash reserve for early repayments", kind: "millions", inDollars: true, min: 0, max: 1e6, basis: "The reserve starts at 2% of trailing revenue. Cash below this amount is protected from voluntary repayments. Operating deficits and mandatory debt service can still draw it down." }),
      { key: "section-exit", label: "Exit" },
      row({ field: "exitYear", label: "Exit year", kind: "number", min: 1, max: inputs.shared.projectionYears, basis: "Starting value: year 5." }),
      row({ field: "exitMultiple", label: "Exit EV / EBITDA", kind: "multiple", min: 1, max: 60, basis: defaults.deal.exitNote ?? "Starting value: the same multiple as at entry, so returns do not depend on a re-rating." }),
      row({ field: "exitCostsPct", label: "Costs of sale, % of enterprise value", kind: "percent", min: 0, max: 0.2, basis: "Starting value: 2%." }),
      row({ field: "managementDilutionPct", label: "Management incentive pool, % of equity", kind: "percent", min: 0, max: 0.5, basis: "Starting value: none." }),
      { key: "section-tax", label: "Tax" },
      row({ field: "interestDeductionCap", label: "Interest deductible, most as % of EBITDA", kind: "percent", min: 0, max: 1, basis: "The model approximates deductible interest at up to 30% of EBITDA. It assumes no tax relief or carryforward for excess interest. Actual treatment depends on the borrower and jurisdiction." }),
    ],
  };
}

/** Where the money comes from and where it goes. */
export function sourcesAndUsesRows(transaction: TransactionStructure): { columns: SheetColumn[]; rows: SheetRow[] } {
  const { sources, uses, totalSources, totalUses } = transaction.sourcesAndUses;
  const share = (amount: number, total: number): SheetCell =>
    model(total !== 0 ? amount / total : null, "percent", "This line ÷ the total.");
  return {
    columns: [
      { key: "amount", label: `${moneyMillions()}` },
      { key: "share", label: "% of total" },
    ],
    rows: [
      { key: "section-uses", label: "Uses" },
      ...uses.map((use) => ({
        key: `use-${use.name}`,
        label: use.name,
        cells: [dollars(use.amount, "Part of what the buyer has to fund at close."), share(use.amount, totalUses)],
      })),
      { key: "totalUses", label: "Total uses", style: "total" as const, cells: [dollars(totalUses, "Equity purchase price + refinanced debt + fees."), share(totalUses, totalUses)] },
      { key: "section-sources", label: "Sources" },
      ...sources
        .filter((source) => source.amount !== 0 || !source.name.includes("Revolver"))
        .map((source) => ({
          key: `source-${source.name}`,
          label: source.name.replace(" (debt)", ""),
          cells: [
            dollars(source.amount, source.name === "Sponsor equity" ? "Total uses − debt raised − management rollover: the amount left for the sponsor to fund." : "Raised at close."),
            share(source.amount, totalSources),
          ],
        })),
      { key: "totalSources", label: "Total sources", style: "total" as const, cells: [dollars(totalSources, "Equal to total uses."), share(totalSources, totalSources)] },
    ],
  };
}

interface TrancheSpec {
  field: keyof DealTranche;
  label: string;
  kind: FigureKind;
  basis: string;
  min: number;
  max: number;
  decimals?: number;
  /** Only shown for tranches this applies to. */
  when?: (tranche: DealTranche) => boolean;
}

const TRANCHE_ROWS: TrancheSpec[] = [
  { field: "multipleOfEbitda", label: "Amount, x EBITDA", kind: "multiple", min: 0, max: 15, basis: "Starting value: the debt the company can carry, two thirds term loan and one third notes." },
  { field: "commitmentMultiple", label: "Facility size, x EBITDA", kind: "multiple", min: 0, max: 5, basis: "Starting value: half a turn of EBITDA, undrawn at close.", when: (t) => t.type === "revolver" },
  { field: "spread", label: "Margin over base rate", kind: "percent", decimals: 2, min: 0, max: 0.2, basis: "Starting value: a margin that widens with the deal's total leverage: 2.5% up to 4x EBITDA, 3% to 5x, 3.5% to 6x, 4.5% beyond.", when: (t) => t.rateType === "floating" },
  { field: "fixedRate", label: "Fixed coupon", kind: "percent", decimals: 2, min: 0, max: 0.3, basis: "Starting value: the base rate plus a high-yield spread that widens with total leverage: 2.5% up to 4x EBITDA, 3.5% to 5x, 4.5% to 6x, 6% beyond.", when: (t) => t.rateType === "fixed" },
  { field: "amortizationPct", label: "Required repayment a year", kind: "percent", min: 0, max: 1, basis: "Starting value: 1% a year for a term loan B, none for notes." },
  { field: "cashSweepPct", label: "Share of excess cash swept", kind: "percent", min: 0, max: 1, basis: "Starting value: the term loan takes all excess cash; the notes cannot be repaid early." },
  { field: "maturityYears", label: "Maturity (years)", kind: "number", min: 1, max: 15, basis: "Starting value: five years for the revolver, seven for the term loan, eight for the notes." },
];

/** Each debt tranche as a column, with its terms. */
export function trancheRows(
  inputs: WorkspaceInputs,
  defaults: WorkspaceInputs,
  transaction: TransactionStructure,
  edit: Edit,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const tranches = inputs.deal.tranches;
  return {
    columns: tranches.map((tranche, i) => ({ key: `t${i}`, label: tranche.name })),
    rows: [
      {
        key: "amount",
        label: `Amount at close (${moneyMillions()})`,
        style: "total",
        cells: tranches.map((_, i) => dollars(transaction.debtTranches[i]?.initialBalance, "Amount in turns of EBITDA × last-twelve-months EBITDA.")),
      },
      ...TRANCHE_ROWS.map((spec): SheetRow => ({
        key: spec.field,
        label: spec.label,
        cells: tranches.map((tranche, i): SheetCell | null => {
          if (spec.when && !spec.when(tranche)) return null;
          const value = (tranche[spec.field] as number | null) ?? 0;
          const start = ((defaults.deal.tranches[i]?.[spec.field] as number | null | undefined) ?? 0);
          const changed = Math.abs(value - start) > 1e-12;
          return {
            value,
            kind: spec.kind,
            decimals: spec.decimals,
            min: spec.min,
            max: spec.max,
            onEdit: (next) => edit((current) => setTranche(current, i, spec.field, next as never)),
            source: {
              kind: "input",
              basis: changed
                ? "Your assumption."
                : spec.field === "multipleOfEbitda" && tranche.type !== "revolver" && defaults.deal.sizingNote
                  ? defaults.deal.sizingNote
                  : spec.basis,
            },
          };
        }),
      })),
    ],
  };
}

/** Cash flow, debt and credit ratios, year by year, for one case. */
export function lboProjectionRows(
  output: LBOOutput,
  inputs: WorkspaceInputs,
  lastFiscalYear: number,
  edit: Edit,
  startsAt: string | null = null,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const years = output.projectedFinancials.years;
  const waterfall = output.cashFlowWaterfall.years;
  const credit = output.creditMetrics.years;
  const editable = inputs.activeCase === "base";
  const columns: SheetColumn[] = years.map((year) => ({ key: `y${year.year}`, label: projectionYearLabel(year.year - 1, lastFiscalYear, startsAt), projected: true }));
  const perYear = (pick: (i: number) => number | null | undefined, formula: string): SheetCell[] => years.map((_, i) => dollars(pick(i), formula));

  return {
    columns,
    rows: [
      { key: "section-cash", label: "Cash flow" },
      { key: "revenue", label: "Revenue", cells: perYear((i) => years[i]!.revenue, "Prior-year revenue × (1 + growth).") },
      { key: "ebitda", label: "EBITDA", style: "total", cells: perYear((i) => years[i]!.ebitda, "Revenue × EBITDA margin.") },
      { key: "interest", label: "Less: cash interest", cells: perYear((i) => waterfall[i]!.lessCashInterest, "Interest on each tranche's average balance, plus fees on the undrawn revolver.") },
      { key: "taxes", label: "Less: cash taxes", cells: perYear((i) => waterfall[i]!.lessCashTaxes, "(EBITDA − D&A − deductible interest) × tax rate, floored at zero. The interest deduction is subject to the deal's assumed cap.") },
      { key: "capex", label: "Less: capital expenditure", cells: perYear((i) => waterfall[i]!.lessCapex, "Revenue × capital expenditure as a share of revenue.") },
      { key: "nwc", label: "Less: increase in working capital", cells: perYear((i) => waterfall[i]!.lessChangeInNwc, "Change in revenue × working capital as a share of revenue growth.") },
      { key: "amortization", label: "Less: required debt repayment", cells: perYear((i) => waterfall[i]!.lessMandatoryAmortization, "Each tranche's scheduled repayment.") },
      ...(waterfall.some((y) => y.lessClaimsPayout) ? [{ key: "claimsPayout", label: "Less: minority distributions", cells: perYear((i) => waterfall[i]!.lessClaimsPayout, "Assumes annual distributions equal to the noncontrolling interests’ estimated profit, held flat. These payments reduce cash available for debt service.") }] : []),
      ...(waterfall.some((y) => y.lessManagementFee) ? [{ key: "managementFee", label: "Less: management fee", cells: perYear((i) => waterfall[i]!.lessManagementFee, "Annual management fee assumed in the deal terms.") }] : []),
      { key: "preSweep", label: "Cash flow before early repayment", style: "total", cells: perYear((i) => waterfall[i]!.preSweepCashFlow, "EBITDA less interest, taxes, capital expenditure, working capital, required repayment, distributions to minority holders and fees.") },
      { key: "sweep", label: "Other debt repaid early", cells: perYear((i) => waterfall[i]!.totalCashSweep - output.debtSchedule.reduce((sum, t) => sum + (t.trancheType === "revolver" ? t.years[i]!.cashSweepRepayment : 0), 0), "Excess cash applied to debt, excluding revolver repayments shown separately.") },
      { key: "revolver", label: "Revolver drawn / (repaid)", cells: perYear((i) => waterfall[i]!.revolverDrawOrRepayment, "Drawn to cover a cash shortfall; repaid first when cash allows.") },
      ...(waterfall.some((y) => y.liquidityShortfall > 1) ? [{ key: "shortfall", label: "Funding shortfall", cells: perYear((i) => waterfall[i]!.liquidityShortfall, "Unfunded cash needs are met by equity before exit and settled out of sale proceeds in the exit year. Later years are outside the holding period.") }] : []),
      { key: "cash", label: "Cash at year end", style: "total", cells: perYear((i) => waterfall[i]!.endingCashBalance, "Opening cash + cash flow before early repayment + net revolver draw − other early repayments + shortfall funding.") },
      { key: "section-debt", label: "Debt at year end" },
      ...output.debtSchedule
        .filter((tranche) => tranche.years.some((year) => year.endingBalance !== 0 || year.beginningBalance !== 0))
        .map((tranche) => ({
          key: `debt-${tranche.trancheName}`,
          label: tranche.trancheName,
          cells: tranche.years.map((year) => dollars(year.endingBalance, "Opening balance + interest added to principal − required repayment − early repayment + amounts drawn.")),
        })),
      { key: "totalDebt", label: "Total debt", style: "total", cells: perYear((i) => credit[i]!.totalDebt, "The sum of every tranche.") },
      { key: "netDebt", label: "Net debt", cells: perYear((i) => credit[i]!.netDebt, "Total debt − cash at year end.") },
      { key: "section-credit", label: "Credit ratios" },
      { key: "leverage", label: "Total debt / EBITDA", cells: years.map((_, i) => model(credit[i]!.totalLeverage, "multiple", "Total debt ÷ EBITDA.")) },
      { key: "netLeverage", label: "Net debt / EBITDA", cells: years.map((_, i) => model(credit[i]!.netLeverage, "multiple", "Net debt ÷ EBITDA.")) },
      { key: "coverage", label: "EBITDA / cash interest", cells: years.map((_, i) => model(credit[i]!.cashInterestCoverage, "multiple", "EBITDA ÷ cash interest.")) },
      { key: "section-rates", label: "Base rate" },
      {
        key: "baseRate",
        label: "Base rate for floating debt",
        cells: years.map((_, i): SheetCell => {
          const value = inputs.deal.baseRateForecast[Math.min(i, inputs.deal.baseRateForecast.length - 1)] ?? 0;
          return editable
            ? {
                value,
                kind: "percent",
                decimals: 2,
                min: 0,
                max: 0.25,
                onEdit: (next) => edit((current) => setBaseRate(current, i, next)),
                source: { kind: "input", basis: `Starting value: half a point below the ${riskFreeBond(displayCurrency())}, held flat.` },
              }
            : model(value, "percent", "The base rate forecast is the same in every case. Switch to Base to edit.", 2);
        }),
      },
    ],
  };
}

/** A grid of returns from the engine's flat list of cells. */
export function lboSensitivityRows<T extends { irr: number | null }>(
  cells: T[],
  rowOf: (cell: T) => number,
  columnOf: (cell: T) => number,
  rowLabel: (value: number) => string,
  columnLabel: (value: number) => string,
  formula: string,
  /** The column value at the assumptions in use, when it is one of the columns. */
  baseColumnValue?: number,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const unique = (values: number[]): number[] => [...new Set(values.map((value) => Number(value.toFixed(6))))];
  const rowValues = unique(cells.map(rowOf));
  const columnValues = unique(cells.map(columnOf));
  const find = (row: number, column: number): T | undefined =>
    cells.find((cell) => Math.abs(rowOf(cell) - row) < 1e-5 && Math.abs(columnOf(cell) - column) < 1e-5);
  const middle = Math.floor(rowValues.length / 2);
  // The column in use is named by the caller; the engine centres rows on the assumption in use.
  const baseColumn = baseColumnValue === undefined ? -1 : columnValues.findIndex((value) => Math.abs(value - baseColumnValue) < 1e-5);
  return {
    columns: columnValues.map((value, i) => ({ key: `c${i}`, label: columnLabel(value), base: i === baseColumn })),
    rows: rowValues.map((row, r) => ({
      key: `r${r}`,
      label: rowLabel(row),
      style: r === middle ? ("total" as const) : undefined,
      cells: columnValues.map((column, c) => ({ ...model(find(row, column)?.irr ?? null, "percent", formula), base: r === middle && c === baseColumn })),
    })),
  };
}
