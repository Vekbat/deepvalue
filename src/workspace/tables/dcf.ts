// =============================================================================
// DCF TABLES
// The rows the DCF tab shows, built from the model's results. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { DCFAssumptions, DCFOutput, SensitivityMatrix } from "@/engines/dcf";
import { VALUATION_CASES, type ValuationCase } from "@/engines/shared/defaults";
import { riskFreeBond } from "@/data/reference/local";
import { risklessLocalRate } from "@/data/reference";
import { displayCurrency, longDate, multiple, percent, perShare, projectionYearLabel, type FigureKind, moneyMillions, moneyUnit } from "@/workspace/format";
import { EBITDA_COVER_FLOOR, LOW_LEVERAGE, NET_CASH_RATING, type DcfSettings, type FinanceArmDcf, type WorkspaceInputs, type WorkspaceResults } from "@/workspace/model";
import type { PeerFigures } from "@/workspace/peers";
import { possessive } from "@/workspace/kinds/operating";
import { setDcfSetting } from "@/workspace/store";
import { tape, term, type Term } from "@/workspace/terms";

type Edit = (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;

export const CASE_LABEL: Record<ValuationCase, string> = { downside: "Downside", base: "Base", upside: "Upside" };

const model = (value: number | null, kind: FigureKind, formula: string, decimals?: number, terms?: Term[]): SheetCell => ({
  value: value !== null && Number.isFinite(value) ? value : null,
  kind,
  decimals,
  source:
    value !== null && Number.isFinite(value)
      ? { kind: "model", formula, ...(terms ? { terms } : {}) }
      : { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` },
});

const caseColumns: SheetColumn[] = VALUATION_CASES.map((valuationCase) => ({
  key: valuationCase,
  label: CASE_LABEL[valuationCase],
}));

/** Enterprise value to value per share, for each case side by side. */
export function dcfSummaryRows(
  results: WorkspaceResults,
  marketPrice: number | null,
  inputs?: Pick<WorkspaceInputs, "dcf" | "investmentsAsCash">,
  subject?: PeerFigures,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const each = (build: (output: DCFOutput, assumptions: DCFAssumptions) => SheetCell): SheetCell[] =>
    VALUATION_CASES.map((c) => build(results.dcf[c], results.dcfAssumptions[c]));
  const settings = inputs?.dcf;
  const shareSource = subject?.sources?.dilutedShares;
  const units = subject?.unitsIncome;
  const unitEstimate = units && !units.unitsAlreadyIncluded;
  const editedShares = unitEstimate && settings?.dilutedShares !== units.shares / 1e6;
  const estimatedShares = unitEstimate && !editedShares;
  // The lines between net debt and equity value, each shown when it has an amount.
  const bridgeLine = (key: string, label: string, amount: number, formula: string): SheetRow[] =>
    Math.abs(amount) > 0.05 ? [{ key, label, cells: each(() => model(amount, "millions", formula)) }] : [];
  // A consolidated captive's finance arm, at its price to book: the cash flows above estimate industrial cash flow.
  const arm = results.financeArm ?? null;
  const extras: SheetRow[] = settings
    ? [
        ...(arm ? bridgeLine("financeArm", `Plus: ${arm.arm}, at ${arm.multiple.toFixed(2)}x book`, arm.value, `${arm.basis} ${arm.ebitdaBasis}`) : []),
        ...bridgeLine("equityInvestments", "Plus: equity-method stakes", settings.equityInvestments, "Stakes in associates and joint ventures, from the latest balance sheet. Their earnings are not in EBITDA, so they are valued apart."),
        ...bridgeLine("strategicInvestments", "Plus: strategic investments", settings.strategicInvestments ?? 0, settings.strategicBasis ?? "Estimated proceeds after tax."),
        ...bridgeLine("pensionDeficit", "Less: pension deficit", settings.pensionDeficit, "Pension and retiree medical obligations in excess of plan assets, from the latest balance sheet: a debt-like claim."),
        ...(settings.includeLeases
          ? bridgeLine("leaseLiabilities", "Less: lease liabilities", settings.leaseLiabilities, "Lease liabilities from the latest balance sheet, taken off because EBITDA here is before rent.")
          : []),
      ]
    : [];

  const rows: SheetRow[] = [
    { key: "pvCashFlows", label: "Present value of projected cash flows", cells: each((o) => model(o.sumPVUFCFs, "millions", "Each year's unlevered free cash flow, discounted at WACC, summed.")) },
    { key: "pvTerminal", label: "Present value of terminal value", cells: each((o) => model(o.pvTerminalValue, "millions", "Terminal value at the end of the projection, discounted at WACC.")) },
    {
      key: "enterpriseValue",
      label: "Enterprise value",
      style: "total",
      cells: each((o) =>
        model(o.enterpriseValue, "millions", "Present value of projected cash flows + present value of terminal value.", undefined,
          tape(term("Present value of projected cash flows", o.sumPVUFCFs, "millions", "model"), term("Present value of terminal value", o.pvTerminalValue, "millions", "model", "+")),
        ),
      ),
    },
    {
      key: "netDebt",
      label: arm ? "Less: net debt (industrial business)" : "Less: net debt",
      cells: each((_, a) =>
        model(
          a.netDebt,
          "millions",
          settings?.financeArm && settings.netDebtBasis
            ? `${settings.netDebtBasis} Edit it under the equity bridge inputs.`
            : inputs?.investmentsAsCash === false
            ? "Total debt less cash and short-term investments, from the latest balance sheet. Long-term investments are left in the business. Edit both under the equity bridge inputs."
            : "Total debt less cash and short- and long-term investments, from the latest balance sheet. Edit both under the equity bridge inputs.",
        ),
      ),
    },
    { key: "minority", label: "Less: noncontrolling interests", cells: each((_, a) => model(a.minorityInterest, "millions", settings?.minorityBasis ?? "From the latest balance sheet.")) },
    { key: "preferred", label: "Less: preferred stock", cells: each((_, a) => model(a.preferredEquity, "millions", settings?.preferredBasis ?? "From the latest balance sheet.")) },
    ...extras,
    {
      key: "equityValue",
      label: "Equity value",
      style: "total",
      cells: each((o, a) => {
        const other = o.equityValue - (o.enterpriseValue - a.netDebt - a.minorityInterest - a.preferredEquity);
        return model(o.equityValue, "millions", `Enterprise value − net debt − noncontrolling interests − preferred stock${arm ? ` + ${arm.arm} at its price to book` : ""} + equity-method stakes − pension deficit (− lease liabilities, when taken).`, undefined,
          tape(
            term("Enterprise value", o.enterpriseValue, "millions", "model"),
            term("Net debt", a.netDebt, "millions", "derived", "−"),
            term("Noncontrolling interests", a.minorityInterest, "millions", "derived", "−"),
            term("Preferred stock", a.preferredEquity, "millions", "reported", "−"),
            ...(arm ? [term(`${arm.arm}, at ${arm.multiple.toFixed(2)}x book`, arm.value, "millions", "model", "+")] : []),
            ...(Math.abs(other - (arm?.value ?? 0)) > 0.5 ? [term("Stakes less pension deficit and leases", other - (arm?.value ?? 0), "millions", "input", "+")] : []),
          ),
        );
      }),
    },
    {
      key: "shares",
      label: estimatedShares ? "Est. diluted shares (m)" : "Diluted shares (millions)",
      cells: each((_, a) => {
        if (estimatedShares && shareSource?.kind === "estimated") {
          return { value: a.dilutedShares, kind: "shares", source: shareSource };
        }
        if (editedShares) return { value: a.dilutedShares, kind: "shares", source: { kind: "input", basis: "Diluted shares entered under the equity bridge inputs." } };
        return model(a.dilutedShares, "shares", settings?.shareBasis ?? "The diluted share count. Edit it under the equity bridge inputs.");
      }),
    },
    {
      key: "perShare",
      label: "Value per share",
      style: "total",
      cells: each((o, a) =>
        model(o.impliedSharePrice, "perShare", "Equity value ÷ diluted shares.", undefined,
          tape(term(`Equity value, ${moneyMillions()}`, o.equityValue, "millions", "model"), term(estimatedShares ? "Est. diluted shares, millions" : "Diluted shares, millions", a.dilutedShares, "shares", editedShares ? "input" : unitEstimate ? "estimated" : "reported", "÷")),
        ),
      ),
    },
  ];

  if (marketPrice !== null && marketPrice > 0) {
    rows.push({
      key: "vsMarket",
      label: "Against the market price",
      style: "ratio",
      cells: each((o) =>
        model(o.impliedSharePrice / marketPrice - 1, "percent", "Value per share ÷ market price − 1.", undefined,
          tape(term("Value per share", o.impliedSharePrice, "perShare", "model"), term("Market price", marketPrice, "perShare", "market", "÷"), term("Less one", 1, "number", "model", "−")),
        ),
      ),
    });
  }

  rows.push(
    { key: "section-checks", label: "Checks" },
    { key: "wacc", label: "WACC", cells: each((o) => model(o.wacc.wacc, "percent", "Weighted average cost of capital.", 2)) },
    { key: "terminalShare", label: "Terminal value, % of enterprise value", cells: each((o) => model(o.terminalValue.tvAsPctOfEV, "percent", "Present value of terminal value ÷ enterprise value. Above about 75%, the valuation rests mostly on the terminal assumptions.")) },
    { key: "evEbitda", label: "Implied EV / next-year EBITDA", cells: each((o) => model(o.impliedMultiples.evToNtmEbitda, "multiple", "Enterprise value ÷ first projected year's EBITDA.")) },
  );

  return { columns: caseColumns, rows };
}

/**
 * The projection that produces the cash flows, year by year, for one case. For a consolidated captive (`arm`, the
 * results' financeArm) the formulas say what the DCF takes out of each year: the finance arm's EBITDA and D&A.
 */
export function dcfProjectionRows(
  output: DCFOutput,
  assumptions: DCFAssumptions,
  startsAt: string | null = null,
  arm: FinanceArmDcf | null = null,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const years = output.projectedFinancials;
  const columns: SheetColumn[] = years.map((year, i) => ({ key: String(year.year), label: projectionYearLabel(i, year.year - i - 1, startsAt), projected: true }));
  const row = (
    key: string,
    label: string,
    pick: (year: (typeof years)[number]) => number,
    kind: FigureKind,
    formula: string,
    style?: SheetRow["style"],
    decimals?: number,
  ): SheetRow => ({ key, label, style, cells: years.map((year) => model(pick(year), kind, formula, decimals)) });

  return {
    columns,
    rows: [
      row("revenue", "Revenue", (y) => y.revenue, "millions", "Prior-year revenue × (1 + growth)."),
      row("growth", "Growth", (y) => y.revenueGrowthRate, "percent", "The revenue growth assumption for the year.", "ratio"),
      row("ebitda", arm ? "EBITDA without finance arm" : "EBITDA", (y) => y.ebitda, "millions", arm
        ? `Revenue less cost of revenue, SG&A, R&D, other operating costs and stock-based compensation, less ${possessive(arm.arm)} own EBITDA at ${percent(arm.ebitdaShare)} of revenue each year. The DCF also removes the arm's D&A to estimate industrial cash flow. Capital spending and working capital use consolidated ratios.`
        : "Revenue less cost of revenue, SG&A, R&D, other operating costs and stock-based compensation.", "total"),
      row("ebitdaMargin", arm ? "Margin without finance arm" : "EBITDA margin", (y) => y.ebitdaMargin, "percent", arm
        ? `EBITDA ÷ revenue. The DCF subtracts ${possessive(arm.arm)} EBITDA at ${percent(arm.ebitdaShare)} of revenue from its own operating assumptions. Revenue is the consolidated company's, ${possessive(arm.arm)} included, so this is not the industrial business's own margin.`
        : "EBITDA ÷ revenue.", "ratio"),
      row("da", "Less: depreciation and amortization", (y) => y.da, "millions", arm
        ? `Revenue × D&A as a share of revenue, less ${possessive(arm.arm)} own D&A at ${percent(arm.daShare)} of revenue each year, never below zero.`
        : "Revenue × D&A as a share of revenue."),
      row("ebit", "EBIT", (y) => y.ebit, "millions", "EBITDA − depreciation and amortization.", "total"),
      row("taxes", "Less: taxes on EBIT", (y) => y.ebit - y.nopat, "millions", "Tax on positive EBIT only. No refund or deferred tax benefit is assumed for an operating loss."),
      row("nopat", "Net operating profit after tax", (y) => y.nopat, "millions", "EBIT less modeled operating taxes."),
      row("daBack", "Plus: depreciation and amortization", (y) => y.da, "millions", "A non-cash charge, added back."),
      ...(assumptions.addBackSBC
        ? [row("sbcBack", "Plus: stock-based compensation", (y) => y.sbc, "millions", "Treated as a non-cash charge and added back, by the setting below.")]
        : []),
      row("capex", "Less: capital expenditure", (y) => y.capex, "millions", "Revenue × capital expenditure as a share of revenue."),
      row("nwc", "Less: increase in working capital", (y) => y.deltaWC, "millions", "Change in revenue × working capital as a share of revenue growth."),
      row("ufcf", "Unlevered free cash flow", (y) => y.ufcf, "millions", "Net operating profit after tax + D&A − capital expenditure − increase in working capital.", "total"),
      row("period", "Discount period (years)", (y) => y.discountPeriod, "number", assumptions.useMidYearConvention ? "Mid-year convention: cash arrives halfway through each year." : "End-of-year convention: cash arrives at the end of each year.", undefined, 1),
      row("factor", "Discount factor", (y) => y.discountFactor, "number", "1 ÷ (1 + WACC) to the power of the discount period.", undefined, 3),
      row("pv", "Present value of cash flow", (y) => y.pvUFCF, "millions", "Unlevered free cash flow × discount factor.", "total"),
    ],
  };
}

interface SettingSpec {
  field: keyof DcfSettings;
  label: string;
  kind: FigureKind;
  basis: string;
  min: number;
  max: number;
  decimals?: number;
  rangeNote?: string;
}

const valueColumn: SheetColumn[] = [{ key: "value", label: "Value" }];

function settingRow(spec: SettingSpec, inputs: WorkspaceInputs, defaults: WorkspaceInputs, edit: Edit): SheetRow {
  // A setting added after a session was saved takes its starting value.
  const start = defaults.dcf[spec.field] as number;
  const value = (inputs.dcf[spec.field] ?? start) as number;
  const changed = Math.abs(value - start) > 1e-12;
  const startText = spec.kind === "percent" ? percent(start, spec.decimals ?? 2) : spec.kind === "multiple" ? multiple(start) : start.toLocaleString("en-US", { maximumFractionDigits: 2 });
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
        rangeNote: spec.rangeNote,
        onEdit: (next) => edit((current) => setDcfSetting(current, spec.field, next as never)),
        source: { kind: "input", basis: changed && spec.field !== "costOfEquityFloorSpread" ? `Your assumption. The starting value was ${startText}.` : spec.basis },
      },
    ],
  };
}

/** Where the starting cost of debt came from: the rating the company's interest cover earns. */
function riskFreeBasis(currency: string): string {
  const adjusted = risklessLocalRate(currency, { value: 0, asOf: "", source: "", url: "" });
  if (!(adjusted.defaultSpread > 0)) return `Starting value: the ${riskFreeBond(currency)}.`;
  return `Starting value: the ${riskFreeBond(currency)} less ${adjusted.country}'s sovereign default spread of ${(adjusted.defaultSpread * 100).toFixed(2)}% (Damodaran). The government's own credit risk is in the country risk premium, so it is taken out here rather than counted twice.`;
}

/**
 * For a rating below investment grade whose company's year-one EBITDA is well above the twelve months': the floors'
 * tests on year one, and what they say. Empty otherwise.
 */
function yearOneBasis(yearOne: NonNullable<WorkspaceInputs["dcf"]["creditRating"]>["yearOne"]): string {
  if (!yearOne) return "";
  const millions = (x: number): string => `${Math.round(x / 1e6).toLocaleString("en-US")} million`;
  const passes = yearOne.applied;
  const cover = yearOne.ebitdaCover !== null ? ` and EBITDA would cover interest ${yearOne.ebitdaCover.toFixed(1)} times` : "";
  return ` These covers are on the statements as filed. The forecast's year-one EBITDA (about ${millions(yearOne.ebitda)}) is ${(yearOne.ebitda / yearOne.ltmEbitda).toFixed(1)} times the last twelve months' (${millions(yearOne.ltmEbitda)}): the twelve months carry costs the filings do not tag as one-off (for a company newly separated, the separation's costs booked in SG&A), which the starting margin leaves out and these covers keep, so they understate the credit the forecast assumes. On year one's EBITDA, net debt would be ${yearOne.leverage.toFixed(1)} times EBITDA${cover}: ${
    passes && yearOne.floorsHeld === 1
      ? `one of the two tests that hold a rating at ${NET_CASH_RATING} on filed figures (net debt under ${LOW_LEVERAGE} times EBITDA, EBITDA cover above ${EBITDA_COVER_FLOOR} times) passes, not both. A forecast earns less than filed figures, so the rating is held one notch below, at Ba1/BB+, and the cost of debt sits closer to the cash flows the DCF discounts.`
      : passes
      ? `inside both tests that hold a rating at ${NET_CASH_RATING} (net debt under ${LOW_LEVERAGE} times, and EBITDA cover above ${EBITDA_COVER_FLOOR} times), so it is held there, and the cost of debt matches the cash flows the DCF discounts.`
      : `still outside the ${LOW_LEVERAGE} times leverage and ${EBITDA_COVER_FLOOR} times cover that would lift it, so the rating stands even on the forecast's EBITDA.`
  }`;
}

function costOfDebtBasis(defaults: WorkspaceInputs): string {
  const rating = defaults.dcf.creditRating;
  if (!rating) return "Starting value: the risk-free rate plus a default spread from Damodaran.";
  const measure = rating.netCash
    ? "EBIT ÷ interest expense less interest income, as the company holds more cash than debt (EBIT plus interest income ÷ interest expense once its interest income covers its interest)"
    : "EBIT ÷ interest expense";
  const periods = rating.periods ?? [];
  const covers = periods.map((p) => `${p.cover === null ? "no interest" : `${p.cover.toFixed(1)}x`} in ${p.label}`).join(", ");
  const cover =
    periods.length > 1 && periods.every((p) => p.cover === null)
      ? `no interest to cover in ${periods.map((p) => p.label).join(", ")}${rating.cappedFrom ? ", with an operating loss," : ""}`
      : periods.length > 1
      ? `a median interest cover (${measure}, on EBIT with one-off items out) of ${rating.interestCover === null ? "no interest to cover" : `${rating.interestCover.toFixed(1)}x`} over ${covers}`
      : rating.interestCover === null
        ? rating.netCash
          ? "net cash, with interest income covering interest expense"
          : "no interest expense"
        : `interest cover (${measure}) of ${rating.interestCover.toFixed(1)}x`;
  const tail = `${yearOneBasis(rating.yearOne)} What the company pays on old debt can sit well below what new debt would cost.`;
  if (rating.cappedFrom && rating.yearOne?.applied) {
    const grade = rating.yearOne.floorsHeld === 1 ? "the table's highest grade below investment grade" : "the table's lowest investment grade";
    return `Starting value: the risk-free rate plus Damodaran's default spread for a ${rating.rating.replace("-", "−")} rating, ${grade}. ${cover.charAt(0).toUpperCase()}${cover.slice(1)} alone earns ${rating.cappedFrom.replace("-", "−")}.${tail}`;
  }
  if (rating.cappedFrom && rating.heldForCash) {
    return `Starting value: the risk-free rate plus Damodaran's default spread for a ${rating.rating.replace("-", "−")} rating, the table's lowest investment grade. ${cover.charAt(0).toUpperCase()}${cover.slice(1)} alone earns ${rating.cappedFrom}, but the company holds more cash than debt and could repay its lenders from it, so its debt is not a junk credit.${tail}`;
  }
  if (rating.cappedFrom && rating.ebitdaCover !== undefined && rating.ebitdaCoverPeriod !== undefined) {
    return `Starting value: the risk-free rate plus Damodaran's default spread for a ${rating.rating.replace("-", "−")} rating, the table's lowest investment grade. ${cover.charAt(0).toUpperCase()}${cover.slice(1)} alone earns ${rating.cappedFrom}, but EBITDA covers interest ${rating.ebitdaCover.toFixed(1)} times in ${rating.ebitdaCoverPeriod}, more than the four times an investment-grade borrower's does. The latest period carries the interest on the company's debt as it stands now; the years before it may carry debt since repaid.${tail}`;
  }
  if (rating.cappedFrom && rating.leverage !== undefined) {
    return `Starting value: the risk-free rate plus Damodaran's default spread for a ${rating.rating.replace("-", "−")} rating, the table's lowest investment grade. ${cover.charAt(0).toUpperCase()}${cover.slice(1)} alone earns ${rating.cappedFrom}, but net debt is ${rating.leverage.toFixed(1)} times the last twelve months' EBITDA, under the ${LOW_LEVERAGE} times at the middle of what S&P's corporate method calls intermediate financial risk (2 to 3 times), which for a business of satisfactory risk anchors at bbb/bbb−.${tail}`;
  }
  if (rating.cappedFrom && rating.ebitdaCover !== undefined) {
    return `Starting value: the risk-free rate plus Damodaran's default spread for a ${rating.rating.replace("-", "−")} rating, the table's lowest investment grade. ${cover.charAt(0).toUpperCase()}${cover.slice(1)} alone earns ${rating.cappedFrom}, but EBIT is after depreciation and the amortisation of acquired intangibles, neither paid out in cash in the year: EBITDA covers interest ${rating.ebitdaCover.toFixed(1)} times over the same periods, more than the four times an investment-grade borrower's does.${tail}`;
  }
  if (rating.cappedFrom) {
    return `Starting value: the risk-free rate plus Damodaran's default spread for a B3/B− rating, the weakest single-B grade. ${cover.charAt(0).toUpperCase()}${cover.slice(1)} alone earns ${rating.cappedFrom}, but a member of the index is a going concern, and a CCC or lower spread prices a default the market expects, not what the company pays to borrow.${tail}`;
  }
  const capped = rating.cappedAtEquity
    ? " That came out above the cost of equity, so it is held at the cost of equity: debt ranks ahead of the shares and does not cost more."
    : "";
  return `Starting value: the risk-free rate plus Damodaran's default spread for a ${rating.rating} rating, the grade ${cover} earns.${capped}${tail}`;
}

/** What the beta was relevered at, as the starting capital structure was set. */
function leverageBasis(defaults: WorkspaceInputs): string {
  switch (defaults.dcf.capitalBasis) {
    case "peers":
      return "the target debt ÷ equity, the peers' median";
    case "netCash":
      return "no debt: with no share price, a company holding more cash than debt is taken as financed by its equity";
    case "industry":
      return "the industry's debt ÷ equity, as there is no share price";
    default:
      return "this company's debt ÷ market value of equity";
  }
}

function debtWeightBasis(defaults: WorkspaceInputs): string {
  if (defaults.dcf.debtWeightBasis) return defaults.dcf.debtWeightBasis;
  switch (defaults.dcf.capitalBasis) {
    case "netCash":
      return "Starting value: none. There is no share price to weigh debt against, and the company holds more cash than debt, so it is taken as financed by its equity rather than at the industry's borrowing.";
    case "industry":
      return "Starting value: the industry's debt as a share of capital, as there is no share price to weigh the company's own debt against.";
    default:
      return "Starting value: total debt ÷ (total debt + market value of equity).";
  }
}

/** The build-up of the discount rate. */
export function waccRows(
  inputs: WorkspaceInputs,
  defaults: WorkspaceInputs,
  output: DCFOutput,
  industry: string | { name: string; region?: string; premiumBasis?: string },
  edit: Edit,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const setting = (spec: SettingSpec): SheetRow => settingRow(spec, inputs, defaults, edit);
  const info = typeof industry === "string" ? { name: industry } : industry;
  const tableName = info.region && info.region !== "US" ? `${info.name} industry's beta from Damodaran's ${info.region} table` : `${info.name} industry's beta from Damodaran`;
  const premiumBasis = info.premiumBasis ?? "Damodaran's implied equity risk premium for the US";
  return {
    columns: valueColumn,
    rows: [
      { key: "section-equity", label: "Cost of equity" },
      setting({ field: "riskFreeRate", label: "Risk-free rate", kind: "percent", decimals: 2, min: 0, max: 0.2, basis: riskFreeBasis(displayCurrency()) }),
      setting({ field: "beta", label: "Beta", kind: "number", decimals: 2, min: 0, max: 4, basis: defaults.dcf.betaBasis ?? `Starting value: the ${tableName}, with debt and cash taken out, relevered at ${leverageBasis(defaults)}.` }),
      setting({ field: "equityRiskPremium", label: "Equity risk premium", kind: "percent", decimals: 2, min: 0, max: 0.2, basis: `Starting value: ${premiumBasis}.` }),
      setting({ field: "sizePremium", label: "Size premium", kind: "percent", decimals: 2, min: 0, max: 0.2, basis: "Starting value: none. Add one for a small company." }),
      setting({ field: "companySpecificPremium", label: "Company-specific premium", kind: "percent", decimals: 2, min: -0.1, max: 0.2, basis: "Starting value: none." }),
      setting({
        field: "costOfEquityFloorSpread",
        label: "Least cost of equity, over the cost of debt",
        kind: "percent",
        decimals: 2,
        min: 0,
        max: 0.1,
        basis: `Starting value: ${percent(defaults.dcf.costOfEquityFloorSpread ?? 0.02, 2)}. Equity ranks behind debt, so the cost of equity is held at no less than the pre-tax cost of debt plus this spread: a low measured beta on an indebted company would otherwise price its shares below its own bonds. At zero spread, the pre-tax cost of debt still sets the floor.`,
      }),
      {
        key: "costOfEquity",
        label: "Cost of equity",
        style: "total",
        cells: [
          model(
            output.wacc.costOfEquity,
            "percent",
            output.wacc.costOfEquityFloored
              ? `Pre-tax cost of debt + the least spread over it: the build-up (risk-free rate + beta × equity risk premium + size premium + company-specific premium) gives ${percent(output.wacc.costOfEquityBuildUp ?? Number.NaN, 2)}, below the floor.`
              : "Risk-free rate + beta × equity risk premium + size premium + company-specific premium, and no less than the pre-tax cost of debt plus the least spread over it.",
            2,
          ),
        ],
      },
      { key: "section-debt", label: "Cost of debt" },
      setting({ field: "preTaxCostOfDebt", label: "Pre-tax cost of debt", kind: "percent", decimals: 2, min: 0, max: 0.3, basis: costOfDebtBasis(defaults) }),
      { key: "afterTax", label: "After-tax cost of debt", style: "total", cells: [model(output.wacc.afterTaxCostOfDebt, "percent", "Pre-tax cost of debt × (1 − tax rate).", 2)] },
      { key: "section-weights", label: "Capital structure" },
      setting({ field: "debtWeight", label: "Debt, % of capital", kind: "percent", min: 0, max: 1, basis: debtWeightBasis(defaults) }),
      setting({ field: "equityWeight", label: "Equity, % of capital", kind: "percent", min: 0, max: 1, basis: "Starting value: 100% less debt as a share of capital." }),
      { key: "wacc", label: "WACC", style: "total", cells: [model(output.wacc.wacc, "percent", output.wacc.isOverride ? "Set directly, replacing the build-up above." : "Equity share × cost of equity + debt share × after-tax cost of debt. Shares are rescaled if they do not add to 100%.", 2)] },
    ],
  };
}

/** Terminal value, by both methods, and the bridge inputs. */
export function terminalRows(inputs: WorkspaceInputs, defaults: WorkspaceInputs, output: DCFOutput, edit: Edit): { columns: SheetColumn[]; rows: SheetRow[] } {
  const setting = (spec: SettingSpec): SheetRow => settingRow(spec, inputs, defaults, edit);
  const terminal = output.terminalValue;
  return {
    columns: valueColumn,
    rows: [
      { key: "section-perpetuity", label: "Perpetuity growth method" },
      setting({
        field: "terminalGrowthRate",
        label: "Terminal growth rate",
        kind: "percent",
        decimals: 2,
        min: -0.05,
        // A growth rate at or above the discount rate has no finite value, so the entry stops a quarter point below WACC.
        max: Math.min(0.08, Math.floor((output.wacc.wacc - 0.0025) * 10000) / 10000),
        rangeNote: `it must stay below WACC, ${percent(output.wacc.wacc, 2)}`,
        basis: `Starting value: ${percent(defaults.dcf.terminalGrowthRate, 2)}, long-run nominal growth of 2.5% capped at the risk-free rate in the company's currency (${percent(defaults.dcf.riskFreeRate, 2)}): no business outgrows its economy for ever. It must stay below WACC.`,
      }),
      ...(inputs.dcf.normaliseTerminalYear
        ? [setting({
            field: "terminalFixedAssetPercent",
            label: "Net fixed assets, % of revenue",
            kind: "percent",
            min: 0,
            max: Math.max(3, defaults.dcf.terminalFixedAssetPercent),
            basis: "Starting value: net property, plant and equipment ÷ last-twelve-months revenue, from the latest balance sheet. Growing at the terminal rate takes capital spending of depreciation plus growth × these assets, as it takes working capital. Set it to zero for capital spending equal to depreciation.",
          }),
          setting({
            field: "terminalAmortizationShare",
            label: "Amortization of intangibles, % of D&A",
            kind: "percent",
            min: 0,
            max: 1,
            basis: "Starting value: amortization of intangibles ÷ D&A in the latest fiscal year, from the filings (zero when they do not state it). Intangibles that acquisitions brought are not bought again, so the final year spends only depreciation, the rest of D&A, to stand still. Set it to zero for capital spending equal to all of D&A.",
          })]
        : []),
      {
        key: "perpetuityValue",
        label: "Terminal value",
        cells: [
          terminal.perpetuityGrowthTV === null
            ? { value: null, kind: "millions", source: { kind: "missing", reason: `Not computed: terminal growth (${percent(inputs.dcf.terminalGrowthRate, 2)}) is at or above WACC (${percent(output.wacc.wacc, 2)}), so the perpetuity method has no finite value.` } }
            : model(
                terminal.perpetuityGrowthTV,
                "millions",
                inputs.dcf.normaliseTerminalYear
                  ? "A normalised final year grown one year ÷ (WACC − terminal growth): after-tax operating profit plus the amortization of intangibles, less the working capital and fixed assets growth ties up (capital spending of depreciation, D&A less that amortization, plus growth × net fixed assets)."
                  : "Final-year cash flow × (1 + terminal growth) ÷ (WACC − terminal growth).",
              ),
        ],
      },
      { key: "impliedMultiple", label: "Implied exit multiple", style: "ratio", cells: [model(terminal.impliedExitMultipleFromPerpetuit, "multiple", "Perpetuity terminal value ÷ final-year EBITDA. A cross-check on the growth rate.")] },
      { key: "section-multiple", label: "Exit multiple method" },
      setting({ field: "exitMultiple", label: "Exit EV / EBITDA multiple", kind: "multiple", min: 1, max: 60, basis: defaults.dcf.exitMultipleBasis ?? "Starting value: what companies in the industry trade at, EV ÷ EBITDA for those with positive EBITDA, from Damodaran. Not the company's own multiple, which would take today's price as right." }),
      { key: "multipleValue", label: "Terminal value", cells: [model(terminal.exitMultipleTV, "millions", "Final-year EBITDA × exit multiple.")] },
      { key: "impliedGrowth", label: "Implied terminal growth", style: "ratio", cells: [model(terminal.impliedGrowthFromExitMultiple, "percent", "The growth rate at which the perpetuity method gives the same terminal value. A cross-check on the multiple.", 2)] },
      { key: "section-used", label: "Used in the valuation" },
      ...(inputs.dcf.terminalValueMethod === "blended"
        ? [setting({ field: "blendWeight", label: "Weight on the perpetuity method", kind: "percent", min: 0, max: 1, basis: "Starting value: 50%, an even blend of the two methods." })]
        : []),
      { key: "used", label: "Terminal value", style: "total", cells: [model(terminal.blendedTV, "millions", terminal.method === "blended" ? "A weighted blend of the two methods." : terminal.method === "perpetuity" ? "The perpetuity growth method." : "The exit multiple method.")] },
      { key: "section-bridge", label: `Equity bridge inputs (${moneyUnit()})` },
      setting({ field: "netDebt", label: "Net debt, before long-term investments", kind: "millions", min: -5e6, max: 5e6, basis: defaults.dcf.netDebtBasis ?? "Starting value: total debt less cash and short-term investments, from the latest balance sheet." }),
      setting({
        field: "otherAdjustments",
        label: inputs.investmentsAsCash ? "Long-term investments, counted as cash" : "Long-term investments, left in the business",
        kind: "millions",
        min: -5e6,
        max: 5e6,
        basis: inputs.investmentsAsCash
          ? "Starting value: long-term investments from the latest balance sheet. They earn nothing in the projected cash flows, so they are netted against debt like cash. Untick the switch below if they support the business."
          : "Starting value: long-term investments from the latest balance sheet. The switch below leaves them in the business, so they add nothing to value.",
      }),
      setting({ field: "minorityInterest", label: "Noncontrolling interests", kind: "millions", min: 0, max: 5e6, basis: `Starting value: ${defaults.dcf.minorityBasis ?? "from the latest balance sheet."}` }),
      setting({ field: "preferredEquity", label: "Preferred stock", kind: "millions", min: 0, max: 5e6, basis: `Starting value: ${defaults.dcf.preferredBasis ? defaults.dcf.preferredBasis.charAt(0).toLowerCase() + defaults.dcf.preferredBasis.slice(1) : "from the latest balance sheet."}` }),
      setting({ field: "equityInvestments", label: "Equity-method stakes, added", kind: "millions", min: 0, max: 5e6, basis: "Starting value: investments in associates and joint ventures from the latest balance sheet. Their share of profit is not in EBITDA, so they are added at book value; replace it with a market value where there is one." }),
      ...(defaults.dcf.strategicBasis ? [setting({ field: "strategicInvestments", label: "Strategic investments, added", kind: "millions", min: 0, max: 5e6, basis: defaults.dcf.strategicBasis })] : []),
      setting({ field: "pensionDeficit", label: "Pension deficit, taken off", kind: "millions", min: -5e6, max: 5e6, basis: "Starting value: pension and retiree medical obligations in excess of plan assets, from the latest balance sheet, before tax. A surplus is negative." }),
      setting({
        field: "leaseLiabilities",
        label: inputs.dcf.includeLeases ? "Lease liabilities, taken off" : "Lease liabilities, not taken off",
        kind: "millions",
        min: 0,
        max: 5e6,
        basis: "Starting value: lease liabilities outside debt, from the latest balance sheet. Not taken off by default: EBITDA here is after rent (US GAAP, or IFRS 16 adjusted), so the leases are already paid for in the cash flows. Taking them off as well would count them twice.",
      }),
      setting({ field: "dilutedShares", label: "Diluted shares (millions)", kind: "shares", min: 0.001, max: 1e6, basis: `Starting value: ${defaults.dcf.shareBasis ?? "weighted average diluted shares from the latest income statement."}` }),
      { key: "section-date", label: "Valuation date" },
      setting({ field: "stubFraction", label: "Part of year one already passed", kind: "percent", decimals: 1, min: 0, max: 0.99, basis: stubBasis(defaults) }),
    ],
  };
}

/** Where the starting stub came from: the days between the latest period end and the valuation date. */
function stubBasis(defaults: WorkspaceInputs): string {
  const { periodEnd, valuationDate } = defaults.dcf;
  if (!periodEnd || !valuationDate) return "Starting value: none. The company is valued at the end of its latest period.";
  if (periodEnd === valuationDate) {
    return `Starting value: none. With no share price, the company is valued at the end of its latest period, ${longDate(periodEnd)}.`;
  }
  return `Starting value: the time from the end of the latest period, ${longDate(periodEnd)}, to the share price's date, ${longDate(valuationDate)}, as a share of a year. That part of year one's cash flow is already in the balance sheet, so it is left out and every cash flow is discounted that much less far.`;
}

/** A sensitivity grid as a table: one row per discount rate, one column per value of the other input. */
export function sensitivityRows(
  matrix: SensitivityMatrix,
  columnKind: "percent" | "multiple",
  formula: string,
  /** False when the grid values the company on another basis than the headline, so its centre is not the value in use. */
  centreIsValue = true,
): { columns: SheetColumn[]; rows: SheetRow[]; centre: string | null } {
  const middleRow = Math.floor(matrix.rowValues.length / 2);
  const middleColumn = Math.floor(matrix.colValues.length / 2);
  const columns: SheetColumn[] = matrix.colValues.map((value, i) => ({
    key: `c${i}`,
    label: columnKind === "percent" ? percent(value, 2) : multiple(value),
    base: i === middleColumn,
  }));
  return {
    columns,
    rows: matrix.rowValues.map((wacc, r) => ({
      key: `r${r}`,
      label: `WACC ${percent(wacc, 2)}`,
      style: r === middleRow ? ("total" as const) : undefined,
      cells: matrix.matrix[r]!.map((value, c) => ({ ...model(value, "perShare", formula), base: centreIsValue && r === middleRow && c === middleColumn })),
    })),
    centre: matrix.rowValues.length > 0 ? `r${middleRow}/c${middleColumn}` : null,
  };
}

/** The average of a projection's yearly figures. */
const meanOf = (values: number[]): number | null => (values.length > 0 ? values.reduce((x, y) => x + y, 0) / values.length : null);

/** For a consolidated captive's reverse DCF: what its margins are measured on. Empty for any other company. */
const armMargin = (arm: string | null): string =>
  arm ? ` As in the DCF, ${possessive(arm)} EBITDA is taken out and the margin is measured against consolidated revenue.` : "";

/**
 * What the market price implies beside what the DCF assumes: revenue growth with the DCF's margins held, the EBITDA
 * margin with its growth held, and terminal growth with both held. Each implied figure moves one assumption alone
 * until the DCF's value equals the price. `arm`, a consolidated captive's finance arm, names the margins' basis.
 */
export function reverseRows(
  output: DCFOutput,
  terminalGrowth: number,
  quote: { price: number; source: string; asOf: string; manual?: boolean } | null,
  arm: string | null = null,
): { columns: SheetColumn[]; rows: SheetRow[] } {
  const years = output.projectedFinancials;
  const growth = meanOf(years.map((year) => year.revenueGrowthRate));
  const margin = meanOf(years.map((year) => year.ebitdaMargin));
  const implied = output.reverseDCF;
  const price: SheetCell = quote
    ? quote.manual
      ? { value: quote.price, kind: "perShare", source: { kind: "input", basis: "The share price you entered in the bar at the top." } }
      : { value: quote.price, kind: "perShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } }
    : model(null, "perShare", "The share price, when there is one.");
  return {
    columns: [
      { key: "dcf", label: "In the DCF" },
      { key: "implied", label: "Implied by the price" },
    ],
    rows: [
      {
        key: "impliedGrowth",
        label: "Revenue growth, a year",
        cells: [
          model(growth, "percent", "The average of the projected years' revenue growth."),
          model(implied.impliedRevenueCAGR, "percent", "The single growth rate, applied to every projected year with the DCF's margins and other assumptions held, at which the DCF value equals the price."),
        ],
      },
      {
        key: "impliedMargin",
        label: arm ? "EBITDA margin without finance arm" : "EBITDA margin",
        cells: [
          model(margin, "percent", `The average of the projected years' EBITDA margin.${armMargin(arm)}`),
          model(implied.impliedEbitdaMargin ?? null, "percent", `The single EBITDA margin, in every projected year with the DCF's growth and other assumptions held, at which the DCF value equals the price.${armMargin(arm)}`),
        ],
      },
      {
        key: "impliedTerminal",
        label: "Terminal growth",
        cells: [
          model(terminalGrowth, "percent", "The terminal growth rate in use.", 2),
          model(implied.impliedTerminalGrowthRate, "percent", "The terminal growth rate, under the perpetuity method with everything else held, at which the DCF value equals the price.", 2),
        ],
      },
      {
        key: "impliedValue",
        label: "Value per share",
        style: "total",
        cells: [model(output.impliedSharePrice, "perShare", "Equity value ÷ diluted shares. See the DCF tab."), price],
      },
    ],
  };
}

/** "a" or "an" before a percentage as it is read aloud: an 8.0%, an 11%, an 18%, a 12%. */
export const articleFor = (text: string): string => (/^(8|11|18)(?![0-9])|^8/.test(text) ? "an" : "a");

/** The takeaway for the market-implied view, or null without a price. */
export function impliedTitle(output: DCFOutput, quote: { price: number; manual?: boolean } | null, arm: string | null = null): string | null {
  if (!quote) return null;
  // A consolidated captive's DCF margins are without its finance arm's EBITDA: the title says so where it gives one.
  const basis = arm ? " without finance arm" : "";
  const years = output.projectedFinancials;
  const growth = meanOf(years.map((year) => year.revenueGrowthRate));
  const margin = meanOf(years.map((year) => year.ebitdaMargin));
  const { impliedRevenueCAGR: g, impliedEbitdaMargin: m } = output.reverseDCF;
  const at = `At ${perShare(quote.price)} the ${quote.manual ? "price entered" : "market"}`;
  const assumed = growth !== null && margin !== null ? `. The DCF averages ${percent(growth)} and ${percent(margin)}` : "";
  if (g !== null && m !== null && m !== undefined) return `${at} implies ${percent(g)} revenue growth a year, or ${articleFor(percent(m))} ${percent(m)} EBITDA margin${basis}${assumed}`;
  if (g !== null) return `${at} implies ${percent(g)} revenue growth a year at the DCF's margins${growth !== null ? `, against ${percent(growth)} in the DCF` : ""}`;
  if (m !== null && m !== undefined) return `${at} implies ${articleFor(percent(m))} ${percent(m)} EBITDA margin${basis} at the DCF's growth${margin !== null ? `, against ${percent(margin)} in the DCF` : ""}`;
  return `${at} is beyond what any one growth rate or margin explains on the DCF's other assumptions`;
}
