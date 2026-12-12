// =============================================================================
// THE CHECKS
// What a covered company's figures are held to before its default answer is
// trusted, each failure with a plain sentence that names its driver. Input
// checks read the statements (the five fiscal years and the last twelve
// months); output checks read the default models' figures. A company that fails
// one opens under review. Quote-only warnings preserve the valuation method.
// A mixed reporting basis withholds the headline. Pure: no server imports, so the workspace can run the
// output checks again when the analyst edits an assumption.
// =============================================================================

import type { DCFAssumptions, DCFOutput, DcfHistoricals } from "@/engines/dcf/types";
import { NET_INTEREST_FORMULA } from "@/data/mapping/formulas";
import { ratioText } from "@/workspace/kinds/shared";

/** A check a company failed: a short code and the sentence a reader sees. */
export interface CheckFailure {
  code: CheckCode;
  /** A plain sentence naming the driver, e.g. "Capex is above EBITDA in every projected year." */
  reason: string;
  /**
   * For a DCF outside the range a default should land in: what drives it, when one stands out (the first year's
   * EBITDA, the market's multiple, the claims ahead of the equity, the discount rate, cash conversion, growth).
   * Absent when the check could name nothing more than the ratio itself.
   */
  driver?: DcfDriver;
}

export type CheckCode =
  // Input checks: the statements.
  | "lineAboveRevenue"
  | "lineJump"
  | "minorityShare"
  | "operatingIncome"
  | "capexAndDa"
  | "capexBelowDepreciation"
  | "marginSpike"
  | "ltmBasis"
  // Output checks: the default models.
  | "forecastGrowth"
  | "cashFlowNegative"
  | "ufcfAboveEbitda"
  | "terminalShare"
  | "evToEbitda"
  | "dcfToPrice";

/** Price differences are useful warnings, not a basis for selecting the method. */
export const advisoryOnly = (checks: readonly Pick<CheckFailure, "code">[]): boolean =>
  checks.length > 0 && checks.every(({ code }) => code === "dcfToPrice" || code === "evToEbitda");

export type DcfDriver = "firstYearEbitda" | "marketMultiple" | "claims" | "discountRate" | "debtWeight" | "cashConversion" | "growth" | "margin";

// ── Figures ─────────────────────────────────────────────────────────────────

/** A line as either a sourced value (saved statements) or a plain number (the workspace's statements). */
type Line = number | { value: number } | null | undefined;
/** Any statement: the saved snapshots' sourced lines or the engines' plain numbers, read by line name. */
type Statement = object & { fiscalYear?: number; date?: string };

const num = (line: unknown): number | null => {
  if (typeof line === "number") return Number.isFinite(line) ? line : null;
  if (line && typeof line === "object" && "value" in line && typeof (line as { value: unknown }).value === "number") return (line as { value: number }).value;
  return null;
};
const get = (statement: Statement | null | undefined, key: string): number | null => (statement ? num((statement as Record<string, unknown>)[key] as Line) : null);

/** An amount in dollars, as a reader writes it: "25.8bn", "681m". */
export function amount(dollars: number): string {
  const abs = Math.abs(dollars);
  const sign = dollars < 0 ? "−" : "";
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}bn`;
  return `${sign}${Math.round(abs / 1e6).toLocaleString("en-US")}m`;
}
const times = (x: number): string => `${x >= 10 ? Math.round(x).toLocaleString("en-US") : x.toFixed(1)}x`;
const pct = (x: number): string => `${x < 0 ? "−" : ""}${Math.abs(Math.round(x * 100)).toLocaleString("en-US")}%`;
const pct1 = (x: number): string => `${(x * 100).toFixed(1)}%`;
const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;

// ── Input checks ────────────────────────────────────────────────────────────

/** The statements the input checks read: any company's, saved (sourced values) or in the workspace (plain numbers). */
export interface CheckedFinancials {
  annual: { incomeStatements: readonly Statement[]; cashFlowStatements: readonly Statement[]; balanceSheets?: readonly Statement[] };
  ltm: { incomeStatement: Statement | null; cashFlowStatement: Statement | null; balanceSheet?: Statement | null };
}

/** A line moving by more than this factor from one year to the next is a scale or tagging error until shown otherwise. */
export const JUMP_FACTOR = 10;
/** A jump counts only when the larger figure is at least this share of revenue: a line from 2m to 30m is noise. */
const JUMP_MATERIALITY = 0.01;
/** The minority holders' share of profit above this share of net income needs a look. */
export const MINORITY_SHARE_LIMIT = 0.2;
/** Operating income may sit this far, as a share of revenue, from pre-tax income plus net interest. */
export const OPERATING_GAP_LIMIT = 0.08;

interface Period {
  label: string;
  income: Statement | undefined;
  cashFlow: Statement | undefined;
  /** The balance sheet at the period's end, when the caller has one. */
  balance?: Statement;
}

/** The last five fiscal years and the last twelve months, oldest first. */
function periodsOf(financials: CheckedFinancials): Period[] {
  const years = financials.annual.incomeStatements.slice(-5);
  const sheets = financials.annual.balanceSheets ?? [];
  const periods: Period[] = years.map((income) => ({
    label: `FY${income.fiscalYear}`,
    income,
    cashFlow: financials.annual.cashFlowStatements.find((c) => c.fiscalYear === income.fiscalYear && c.date === income.date) ??
      financials.annual.cashFlowStatements.find((c) => c.fiscalYear === income.fiscalYear),
    ...(financials.annual.balanceSheets ? { balance: sheets.find((b) => b.date === income.date) ?? sheets.find((b) => b.fiscalYear === income.fiscalYear) } : {}),
  }));
  if (financials.ltm.incomeStatement || financials.ltm.cashFlowStatement) {
    periods.push({
      label: "the last twelve months",
      income: financials.ltm.incomeStatement ?? undefined,
      cashFlow: financials.ltm.cashFlowStatement ?? undefined,
      ...(financials.ltm.balanceSheet !== undefined ? { balance: financials.ltm.balanceSheet ?? sheets.at(-1) } : {}),
    });
  }
  return periods;
}

const depreciation = (p: Period): number | null => get(p.cashFlow, "depreciationAndAmortization") ?? get(p.income, "depreciationAndAmortization");
const capex = (p: Period): number | null => {
  const value = get(p.cashFlow, "capitalExpenditure");
  return value === null ? null : Math.abs(value);
};
const sbc = (p: Period): number | null => get(p.cashFlow, "stockBasedCompensation");

/** The cost lines held to revenue, each with the multiple of revenue it may not pass. */
const COST_LINES: { label: string; read: (p: Period) => number | null; limit: number }[] = [
  { label: "D&A", read: depreciation, limit: 1 },
  { label: "Capex", read: capex, limit: 2 },
  { label: "Stock-based compensation", read: sbc, limit: 1 },
];
/** A step by one of these factors is a figure tagged in thousands or millions as dollars, or the reverse. */
const SCALE_FACTORS = [1_000, 1_000_000] as const;

/**
 * The statements' own sanity, across the last five fiscal years and the last twelve months: D&A, capex or stock-based
 * compensation above revenue; a line moving more than tenfold from one year to the next; the minority holders' share
 * of profit above a fifth of net income; operating income worked out by a route that does not tie to pre-tax income;
 * capex or D&A missing in the latest year or the twelve months. Each failure says which line, which year and by how much.
 */
export function inputChecks(financials: CheckedFinancials): CheckFailure[] {
  const failures: CheckFailure[] = [];
  const periods = periodsOf(financials);

  // A cost line above revenue: no business spends more on D&A or share awards than it sells, or more than twice its
  // revenue on capex (a build-out at its height: Oracle's data centres, a utility's grid, run near one times), so a year
  // of it is a figure tagged in the wrong scale. A year whose revenue collapsed (a cruise line's 2021, under half its
  // best year's) is exempt, unless the line is ten times revenue or more, which no collapse explains.
  const bestRevenue = Math.max(0, ...periods.map((p) => get(p.income, "revenue") ?? 0));
  for (const { label, read, limit } of COST_LINES) {
    for (const period of periods) {
      const revenue = get(period.income, "revenue");
      const value = read(period);
      if (revenue === null || !(revenue > 0) || value === null || !(value > limit * revenue)) continue;
      const ratio = value / revenue;
      if (revenue < 0.5 * bestRevenue && ratio < 10) continue;
      failures.push({
        code: "lineAboveRevenue",
        reason: `${label} of ${amount(value)} in ${period.label} is ${times(ratio)} revenue (${amount(revenue)})${ratio >= 50 ? ": a scale error in the filing" : ""}.`,
      });
      break;
    }
  }

  // A line that moves more than tenfold in a year and back the next (a spike), or by a factor of a thousand or a
  // million (a figure tagged in thousands as dollars, or the reverse). A step that stays is a business change (an
  // acquisition's amortisation: AMD's after Xilinx; a listing's share awards) or a stock split, not a scale error.
  const JUMP_LINES: { label: string; read: (p: Period) => number | null; flow: boolean }[] = [
    { label: "Revenue", read: (p) => get(p.income, "revenue"), flow: false },
    ...COST_LINES.map((line) => ({ ...line, flow: true })),
    { label: "The diluted share count", read: (p) => get(p.income, "weightedAverageSharesOutDiluted"), flow: false },
  ];
  const step = (a: number | null, b: number | null): number | null =>
    a === null || b === null || a === 0 || b === 0 || Math.sign(a) !== Math.sign(b) ? null : Math.max(Math.abs(b / a), Math.abs(a / b));
  const scaleStep = (factor: number): boolean => SCALE_FACTORS.some((scale) => Math.abs(factor / scale - 1) <= 0.05);
  jumps: for (const { label, read, flow } of JUMP_LINES) {
    const values = periods.map(read);
    for (let i = 1; i < periods.length; i += 1) {
      const factor = step(values[i - 1]!, values[i]!);
      if (factor === null || factor <= JUMP_FACTOR) continue;
      const back = i + 1 < periods.length ? step(values[i]!, values[i + 1]!) : null;
      const spike = back !== null && back > JUMP_FACTOR && Math.sign(values[i]! - values[i - 1]!) !== Math.sign(values[i + 1]! - values[i]!);
      if (!spike && !scaleStep(factor)) continue;
      if (flow) {
        const revenue = Math.max(get(periods[i - 1]!.income, "revenue") ?? 0, get(periods[i]!.income, "revenue") ?? 0);
        if (!(revenue > 0) || Math.max(Math.abs(values[i - 1]!), Math.abs(values[i]!)) < JUMP_MATERIALITY * revenue) continue;
      }
      const isShares = label.startsWith("The diluted");
      const show = (x: number): string => (isShares ? `${(x / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m shares` : amount(x));
      failures.push({
        code: "lineJump",
        reason: spike
          ? `${label} moves ${times(factor)} from ${show(values[i - 1]!)} in ${periods[i - 1]!.label} to ${show(values[i]!)} in ${periods[i]!.label}, then back to ${show(values[i + 1]!)} in ${periods[i + 1]!.label}: a figure in the wrong scale.`
          : `${label} moves ${times(factor)} from ${show(values[i - 1]!)} in ${periods[i - 1]!.label} to ${show(values[i]!)} in ${periods[i]!.label}: a figure in the wrong scale.`,
      });
      break jumps;
    }
  }

  // The minority holders' share of profit above a fifth of net income when the balance sheet carries no minority
  // interest to earn it (none at the period's start or its end), or equal to the whole of net income: the tag holds the
  // parent's profit or another line (Keurig Dr Pepper's 2023 net income of 2,181m, tagged again as the minority's share
  // in its 2025 10-K). A large minority the balance sheet carries (HCA's partners, MPLX's unitholders at Marathon, a
  // subsidiary spun off during the year) is real, and its value is the models' to weigh, not a fault in the filing.
  for (let i = 0; i < periods.length; i += 1) {
    const period = periods[i]!;
    const netIncome = get(period.income, "netIncome");
    const minority = get(period.income, "minorityShareOfProfit");
    if (netIncome === null || !(netIncome > 0) || minority === null || !(Math.abs(minority) > MINORITY_SHARE_LIMIT * netIncome)) continue;
    const whole = Math.abs(Math.abs(minority) - netIncome) <= 0.005 * netIncome;
    const none = (sheet: Statement | undefined): boolean => sheet !== undefined && Math.abs(get(sheet, "minorityInterest") ?? 0) <= 0.05 * Math.abs(minority);
    const opening = i > 0 ? periods[i - 1]!.balance : undefined;
    const unsupported = minority > 0 && none(period.balance) && (opening === undefined || none(opening));
    if (!whole && !unsupported) continue;
    failures.push({
      code: "minorityShare",
      reason: whole
        ? `The minority holders' share of profit in ${period.label} (${amount(minority)}) equals the whole of net income: the filing's tag holds the parent's profit, not the minority's.`
        : `The minority holders' share of profit in ${period.label} (${amount(minority)}) is ${pct(minority / netIncome)} of net income, with no minority interest on the balance sheet to earn it.`,
    });
    break;
  }

  const capexGap = capexBelowDepreciation(periods);
  if (capexGap) failures.push(capexGap);

  failures.push(...statementChecks(financials));
  return failures;
}

/** Capex under this share of depreciation... */
export const CAPEX_DEPRECIATION_FLOOR = 0.25;
/** ...at a capital-heavy business, whose D&A is above this share of revenue and net property this share of it... */
const CAPITAL_HEAVY_DA = 0.05;
const CAPITAL_HEAVY_PPE = 0.25;
/** ...in each of this many fiscal years running. */
const CAPEX_GAP_YEARS = 3;

/**
 * Capex under a quarter of depreciation in each of the last three fiscal years, at a business whose D&A is above 5% of
 * revenue and net property, plant and equipment above a quarter of it: a capital-heavy business does not stop replacing its assets for three years, so the line read is a part of
 * capital spending, not the whole (EOG's "other property, plant and equipment", 212m to 1,019m a year against D&A of
 * 3.5bn to 4.5bn, before its oil and gas property additions were added). Depreciation is D&A less the amortization of
 * acquired intangibles where the filings give it, as intangibles are not replaced.
 */
function capexBelowDepreciation(periods: Period[]): CheckFailure | null {
  const years = periods.filter((p) => p.label.startsWith("FY")).slice(-CAPEX_GAP_YEARS);
  if (years.length < CAPEX_GAP_YEARS) return null;
  const measured = years.map((p) => {
    const da = depreciation(p);
    const amortization = get(p.income, "amortizationOfIntangibles") ?? 0;
    const revenue = get(p.income, "revenue");
    const spent = capex(p);
    const assets = da === null ? null : da - Math.max(Math.min(amortization, da), 0);
    // Net property, plant and equipment, where the caller has the balance sheets; a software company's D&A is mostly
    // acquired intangibles (and capitalised software), whose replacement is not capital expenditure.
    const property = p.balance === undefined ? undefined : get(p.balance, "propertyPlantEquipmentNet");
    return { label: p.label, da, assets, revenue, spent, property };
  });
  const low = measured.every(
    (y) =>
      y.da !== null && y.assets !== null && y.assets > 0 && y.revenue !== null && y.revenue > 0 && y.da > CAPITAL_HEAVY_DA * y.revenue &&
      (y.property === undefined || (y.property !== null && y.property > CAPITAL_HEAVY_PPE * y.revenue)) &&
      y.spent !== null && y.spent < CAPEX_DEPRECIATION_FLOOR * y.assets,
  );
  if (!low) return null;
  const last = measured.at(-1)!;
  return {
    code: "capexBelowDepreciation",
    reason: `Capex of ${amount(last.spent!)} in ${last.label} is ${pct(last.spent! / last.assets!)} of depreciation (${amount(last.assets!)}), and under a quarter of it in each of the ${CAPEX_GAP_YEARS} years to ${last.label}, at a business whose D&A is ${pct(last.da! / last.revenue!)} of revenue${last.property ? ` and net property ${pct(last.property / last.revenue!)}` : ""}: the capital spending read from the filings is a part of it, not the whole.`,
  };
}

/**
 * Operating income against pre-tax income plus net interest, where operating income was worked out rather than filed
 * (the two differ only by other non-operating items), and capex and D&A present in the latest year and the twelve
 * months. A filed operating income that differs is explained by the company's own non-operating lines (Alphabet's
 * and Amazon's gains on their stakes), so it is not held to this; on plain numbers, with no source, it is not checked.
 */
function statementChecks(financials: CheckedFinancials): CheckFailure[] {
  const failures: CheckFailure[] = [];
  const latestIncome = financials.annual.incomeStatements.at(-1);
  const latest: Period[] = [
    { label: latestIncome ? `FY${latestIncome.fiscalYear}` : "the latest year", income: latestIncome, cashFlow: financials.annual.cashFlowStatements.at(-1) },
    { label: "the last twelve months", income: financials.ltm.incomeStatement ?? undefined, cashFlow: financials.ltm.cashFlowStatement ?? undefined },
  ];

  for (const { label, income } of latest) {
    const source = ((income as Record<string, unknown> | undefined)?.operatingIncome as { source?: { kind: string; formula?: string } } | null | undefined)?.source;
    // Filed, or the twelve months summed from filed operating income: the company's own figure.
    if (!source || source.kind === "reported" || (source.kind === "derived" && /\(OperatingIncomeLoss\)/.test(source.formula ?? ""))) continue;
    const revenue = get(income, "revenue");
    const operating = get(income, "operatingIncome");
    const pretax = get(income, "incomeBeforeTax");
    const interest = get(income, "interestExpense");
    if (revenue === null || !(revenue > 0) || operating === null || pretax === null || interest === null) continue;
    // Interest expense filled from the net figure already has interest income in it: not taken off a second time.
    const interestSource = ((income as Record<string, unknown>).interestExpense as { source?: { kind: string; formula?: string } } | null | undefined)?.source;
    const netted = interestSource?.kind === "derived" && (interestSource.formula ?? "").startsWith(NET_INTEREST_FORMULA);
    const bridge = pretax + interest - (netted ? 0 : (get(income, "interestIncome") ?? 0));
    if (Math.abs(operating - bridge) > OPERATING_GAP_LIMIT * revenue) {
      failures.push({
        code: "operatingIncome",
        reason: `Operating income for ${label} (${amount(operating)}) is ${amount(Math.abs(operating - bridge))} away from pre-tax income plus net interest (${amount(bridge)}), more than 8% of revenue.`,
      });
      break;
    }
  }

  const missing: string[] = [];
  for (const { label, income, cashFlow } of latest) {
    if (!income && !cashFlow) continue;
    const lines: string[] = [];
    if (get(cashFlow, "capitalExpenditure") === null) lines.push("capital spending");
    if (get(cashFlow, "depreciationAndAmortization") === null && get(income, "depreciationAndAmortization") === null) lines.push("D&A");
    if (lines.length) missing.push(`${lines.join(" and ")} for ${label}`);
  }
  if (missing.length) failures.push({ code: "capexAndDa", reason: `The filings as read give no ${missing.join(", nor ")}, so the models take it as zero.` });
  return failures;
}

// ── The last twelve months' basis ───────────────────────────────────────────

/** Last-twelve-months revenue may differ from the last four quarters' by this share before the twelve months are held unreliable. */
export const LTM_QUARTERS_GAP = 0.05;

/** What the twelve months' check reads: the mapping's warnings and the statements, saved (sourced) or plain. */
export interface LtmBasisInput {
  warnings: readonly { code: string; message: string }[];
  ltm: { incomeStatement: Statement | null };
  quarterly: { incomeStatements: readonly Statement[] };
}

/**
 * Last twelve months that mix two bases, or that stop short of the latest quarter, are no starting point for the models:
 *   - a business sold or spun off since the latest annual report, which the latest 10-Q restated last year without while
 *     the fiscal year the twelve months build on still holds it (the mapping's "ltm-restated-basis", naming the business
 *     where the registry knows it: Honeywell's Aerospace Technologies);
 *   - twelve months that end before the latest quarter, the fiscal year standing in because the quarterly filings since
 *     could not be added to it;
 *   - twelve months whose revenue differs from the last four quarters' by more than 5%, after a filing restated some
 *     periods and not others.
 * The models stay open on them, under review, with the reason naming the driver.
 */
export function ltmBasisChecks(company: LtmBasisInput): CheckFailure[] {
  const restated = company.warnings.find((w) => w.code === "ltm-restated-basis");
  if (restated) return [{ code: "ltmBasis", reason: restated.message }];
  const ltm = company.ltm.incomeStatement;
  const quarters = company.quarterly.incomeStatements;
  const latestQuarter = quarters.at(-1);
  if (!ltm) return [];
  if (latestQuarter?.date && ltm.date && ltm.date < latestQuarter.date) {
    return [
      {
        code: "ltmBasis",
        reason: `The last twelve months end on ${ltm.date}, the latest fiscal year, not with the latest quarter to ${latestQuarter.date}: the quarterly filings since could not be added to the year, so the twelve months are out of date.`,
      },
    ];
  }
  const lastFour = quarters.slice(-4).map((q) => get(q, "revenue"));
  const revenue = get(ltm, "revenue");
  if (company.warnings.some((w) => w.code === "ltm-mixes-bases") && lastFour.length === 4 && lastFour.every((x) => x !== null) && revenue !== null && revenue > 0) {
    const sum = lastFour.reduce<number>((a, b) => a + b!, 0);
    const gap = sum / revenue - 1;
    if (Math.abs(gap) > LTM_QUARTERS_GAP) {
      return [
        {
          code: "ltmBasis",
          reason: `Last-twelve-months revenue of ${amount(revenue)} differs from the last four quarters' ${amount(sum)} by ${pct(Math.abs(gap))}: a filing restated some periods and not others, so the twelve months mix two bases.`,
        },
      ];
    }
  }
  return [];
}

/**
 * The starting values the history could not set with confidence, as the operating defaults flagged them (a field note
 * with a review line): an upside one-off in the starting margin, kept out of it (src/engines/shared/defaults.ts).
 */
export function startingValueChecks(fieldNotes: readonly { review?: string }[]): CheckFailure[] {
  return fieldNotes.filter((note) => note.review).map((note) => ({ code: "marginSpike" as const, reason: note.review! }));
}

// ── Output checks ───────────────────────────────────────────────────────────

/** Market EV ÷ EBITDA outside this range says EBITDA, the debt or the share count is wrong. */
export const EV_EBITDA_RANGE = { low: 2, high: 100 } as const;
/** The default DCF ÷ the share price outside this range needs a person to look. */
export const DCF_TO_PRICE_RANGE = { low: 0.33, high: 3 } as const;

/** What the output checks read from a run of the models: the base case unless another is named. */
export interface OutputCheckInput {
  results: {
    dcf: Record<string, Pick<DCFOutput, "projectedFinancials" | "terminalValue" | "enterpriseValue" | "equityValue" | "impliedSharePrice" | "wacc">>;
    dcfHistoricals: Pick<DcfHistoricals, "ltmEbitda" | "ltmRevenue" | "revenue" | "ebitda" | "dilutedShares" | "currentEV">;
    dcfAssumptions: Record<
      string,
      Pick<DCFAssumptions, "terminalGrowthRate" | "netDebt" | "minorityInterest" | "preferredEquity" | "otherAdjustments"> &
        Partial<Pick<DCFAssumptions, "beta" | "presTaxCostOfDebt" | "riskFreeRate" | "erp">>
    >;
  };
  quote: { price: number } | null;
  /** The case to check; the base case by default. */
  valuationCase?: string;
  /**
   * The market's enterprise value ÷ LTM EBITDA as the Overview states it, when the caller has it (price × diluted
   * shares plus every claim ahead of the equity). Otherwise worked out from the DCF's own view of the history.
   */
  evToEbitda?: number | null;
  /** The filings show an acquisition since the last fiscal year end whose EBITDA the twelve months do not yet carry. */
  acquisitionSinceYearEnd?: boolean;
}

/** A typical market multiple of EBITDA, against which a growth premium or a discount is measured. */
const TYPICAL_MULTIPLE = 12;
/** A typical discount rate. */
const TYPICAL_WACC = 0.09;
/** A driver is named when it explains at least this factor of the gap between the DCF and the price. */
const DRIVER_FACTOR = 1.5;
/** Short of one such driver, two are named together when each explains at least this factor of the gap. */
const DRIVER_PART_FACTOR = 1.1;

/**
 * The default answer's sanity: unlevered free cash flow negative in every projected year (capex above EBITDA) or above
 * EBITDA in one; the terminal value below zero or above all of enterprise value; the market's EV ÷ EBITDA outside 2x to
 * 100x; and the DCF outside a third to three times the share price, with what drives it. In $ millions, as the DCF reads.
 */
export function outputChecks(input: OutputCheckInput): CheckFailure[] {
  const failures: CheckFailure[] = [];
  const valuationCase = input.valuationCase ?? "base";
  const dcf = input.results.dcf[valuationCase];
  const assumptions = input.results.dcfAssumptions[valuationCase];
  const history = input.results.dcfHistoricals;
  if (!dcf || !assumptions) return failures;
  const projected = dcf.projectedFinancials;
  const m = (millions: number): string => amount(millions * 1e6);

  // Unlevered free cash flow negative in every projected year: the DCF values only the terminal year.
  if (projected.length > 0 && projected.every((year) => year.ufcf < 0)) {
    const capexOver = projected.filter((year) => year.capex > year.ebitda).length;
    const reason = projected.every((year) => year.ebitda <= 0)
      ? "EBITDA is negative in every projected year, so unlevered free cash flow is too."
      : capexOver === projected.length
        ? `Capex is above EBITDA in every projected year (${m(projected[0]!.capex)} against ${m(projected[0]!.ebitda)} in the first), so unlevered free cash flow is negative throughout.`
        : `Unlevered free cash flow is negative in every projected year (${m(projected[0]!.ufcf)} in the first): capex, tax and working capital take more than EBITDA of ${m(projected[0]!.ebitda)}.`;
    failures.push({ code: "cashFlowNegative", reason });
  }

  // Unlevered free cash flow above EBITDA: cash the business does not earn, from working capital, a tax credit or share
  // awards added back, carried into every later year.
  const above = projected.find((year) => year.ebitda > 0 && year.ufcf > year.ebitda * 1.001);
  if (above) {
    const tax = above.ebit - above.nopat;
    const sbcAddBack = above.ufcf - (above.nopat + above.da - above.capex - above.deltaWC);
    const sources = [
      { amount: -above.deltaWC, text: `working capital releases ${m(-above.deltaWC)}` },
      { amount: sbcAddBack, text: `${m(sbcAddBack)} of stock-based compensation is added back` },
      { amount: -tax, text: `tax is a credit of ${m(-tax)}` },
    ].filter((source) => source.amount > 0.2 * (above.ufcf - above.ebitda)).sort((a, b) => b.amount - a.amount);
    failures.push({
      code: "ufcfAboveEbitda",
      reason: `Unlevered free cash flow (${m(above.ufcf)}) is above EBITDA (${m(above.ebitda)}) in ${above.year}${sources.length ? `: ${sources.map((x) => x.text).join(" and ")}` : ""}.`,
    });
  }

  // The terminal value as a share of enterprise value outside 0 to 100%: the forecast years have negative present value.
  const tvShare = dcf.terminalValue.tvAsPctOfEV;
  if (Number.isFinite(tvShare) && (tvShare < 0 || tvShare > 1)) {
    const sumPv = dcf.enterpriseValue - dcf.terminalValue.pvTerminalValue;
    failures.push({
      code: "terminalShare",
      reason:
        dcf.enterpriseValue <= 0
          ? `The terminal value is ${pct(tvShare)} of enterprise value: the projected years' cash flow (${m(sumPv)} in present value) outweighs it and enterprise value is ${m(dcf.enterpriseValue)}.`
          : `The terminal value is ${pct(tvShare)} of enterprise value: the projected years' cash flow is ${m(sumPv)} in present value, so the whole value is the terminal year's.`,
    });
  }

  // The market's multiple of EBITDA.
  const price = input.quote?.price ?? null;
  const ltmEbitda = history.ltmEbitda ?? history.ebitda.at(-1) ?? null;

  // The forecast's final year against the last twelve months: EBITDA more than doubled in five years is a forecast
  // that needs a person to look, whether revenue growth or a margin returning to its average drives it.
  const growth = forecastGrowth(projected, history, ltmEbitda);
  if (growth) failures.push(growth);
  const marketEv = history.currentEV ?? null;
  const evToEbitda =
    input.evToEbitda !== undefined ? input.evToEbitda : marketEv !== null && ltmEbitda !== null && ltmEbitda > 0 ? marketEv / ltmEbitda : null;
  if (evToEbitda !== null && (evToEbitda < EV_EBITDA_RANGE.low || evToEbitda > EV_EBITDA_RANGE.high)) {
    failures.push({
      code: "evToEbitda",
      reason: `Market value is ${times(evToEbitda)} EBITDA over the last twelve months, outside the ${EV_EBITDA_RANGE.low}x to ${EV_EBITDA_RANGE.high}x a correct EBITDA, debt and share count give.`,
    });
  }

  // The DCF against the price, with what drives the gap.
  if (price && price > 0 && Number.isFinite(dcf.impliedSharePrice)) {
    const ratio = dcf.impliedSharePrice / price;
    if (ratio < DCF_TO_PRICE_RANGE.low || ratio > DCF_TO_PRICE_RANGE.high) {
      const found = dcfDriver({ ratio, dcf, assumptions, history, evToEbitda, ltmEbitda, acquisition: input.acquisitionSinceYearEnd ?? false });
      const head = ratio <= 0 ? "The default DCF gives no positive value for the shares" : `The default DCF is ${ratioText(ratio, DCF_TO_PRICE_RANGE)}x the share price`;
      failures.push(
        found
          ? { code: "dcfToPrice", reason: sentence(`${head}: ${found.text}`), driver: found.driver }
          : { code: "dcfToPrice", reason: sentence(`${head}, outside the ${DCF_TO_PRICE_RANGE.low}x to ${DCF_TO_PRICE_RANGE.high}x a default should land in`) },
      );
    }
  }
  return failures;
}

/** The forecast's final-year EBITDA above this multiple of the last twelve months' needs a look. */
export const FORECAST_EBITDA_MULTIPLE = 2;

/**
 * Year-five EBITDA above twice the last twelve months', with what drives it: revenue compounding, or the margin moving
 * (Diamondback's 41% margin returning to the 61% of its three-year average, on 12% a year of revenue growth). Not when
 * the forecast's own first year already stands above half its final year: the twelve months then carry a one-off dip
 * the starting margin leaves out (Gilead's, after a charge the filings did not tag), and the forecast itself does not
 * double.
 */
function forecastGrowth(projected: OutputCheckInput["results"]["dcf"][string]["projectedFinancials"], history: OutputCheckInput["results"]["dcfHistoricals"], ltmEbitda: number | null): CheckFailure | null {
  const last = projected.at(-1);
  const first = projected[0];
  const revenue = history.ltmRevenue ?? history.revenue.at(-1) ?? null;
  if (!last || !first || ltmEbitda === null || !(ltmEbitda > 0) || revenue === null || !(revenue > 0)) return null;
  const multiple = last.ebitda / ltmEbitda;
  if (!(multiple > FORECAST_EBITDA_MULTIPLE) || !(last.ebitda > FORECAST_EBITDA_MULTIPLE * first.ebitda)) return null;
  const m = (millions: number): string => amount(millions * 1e6);
  const revenueFactor = last.revenue / revenue;
  const marginNow = ltmEbitda / revenue;
  const marginFactor = last.ebitdaMargin / marginNow;
  const cagr = revenueFactor ** (1 / projected.length) - 1;
  const revenueText = `revenue grows ${pct1(cagr)} a year, from ${m(revenue)} to ${m(last.revenue)}`;
  const marginText = `the EBITDA margin moves from ${pct1(marginNow)} to ${pct1(last.ebitdaMargin)}`;
  // A margin that barely moves is not a driver; the revenue growth is.
  const parts = Math.abs(last.ebitdaMargin - marginNow) < 0.01 ? [revenueText] : marginFactor > revenueFactor ? [marginText, revenueText] : [revenueText, marginText];
  return {
    code: "forecastGrowth",
    reason: `The forecast's year-${projected.length} EBITDA of ${m(last.ebitda)} is ${times(multiple)} the last twelve months' ${m(ltmEbitda)}: ${parts.join(", and ")}.`,
  };
}

interface DriverInput {
  ratio: number;
  dcf: OutputCheckInput["results"]["dcf"][string];
  assumptions: OutputCheckInput["results"]["dcfAssumptions"][string];
  history: OutputCheckInput["results"]["dcfHistoricals"];
  evToEbitda: number | null;
  ltmEbitda: number | null;
  acquisition: boolean;
}

/** Net debt above this multiple of EBITDA is heavy: more than a buyout would put on (LEVERAGE_CAP, 6x) less a turn. */
const HEAVY_LEVERAGE = 5;

/**
 * What lifts a high discount rate, in words: the cost of equity held at the cost of debt plus two points (a weak
 * rating), or a high beta. Empty when neither stands out.
 */
function discountRateCause(dcf: DriverInput["dcf"], assumptions: DriverInput["assumptions"]): string {
  const wacc = dcf.wacc;
  if (wacc.costOfEquityFloored && assumptions.presTaxCostOfDebt !== undefined) {
    return `, the cost of equity (${pct1(wacc.costOfEquity)}) held two points above a cost of debt of ${pct1(assumptions.presTaxCostOfDebt)} that its weak interest cover sets`;
  }
  if (assumptions.beta !== undefined && assumptions.beta > 1.3) return `, on a beta of ${assumptions.beta.toFixed(2)}`;
  return "";
}

/**
 * What drives a DCF far from the price: each candidate is scored by the factor of the gap it accounts for, and the
 * largest names the driver, if it explains at least half as much again. A DCF below the price: a first year's EBITDA
 * cut below the last twelve months', a market multiple that prices growth a five-year forecast fading to the terminal
 * rate does not, claims that take most of enterprise value, a high discount rate, or cash conversion eaten by capex.
 * Above the price: the reverse, plus a discount rate held down by a heavy debt weight, and fast forecast growth.
 */
function dcfDriver(
  { ratio, dcf, assumptions, history, evToEbitda, ltmEbitda, acquisition }: DriverInput,
  options: { largest?: boolean } = {},
): { driver: DcfDriver; text: string; factor: number } | null {
  const m = (millions: number): string => amount(millions * 1e6);
  const projected = dcf.projectedFinancials;
  const first = projected[0];
  const claims = assumptions.netDebt + Math.max(assumptions.minorityInterest, 0) + Math.max(assumptions.preferredEquity, 0) - (assumptions.otherAdjustments ?? 0);
  const ev = dcf.enterpriseValue;
  const wacc = dcf.wacc.wacc;

  // No positive value: the claims ahead of the equity exceed enterprise value.
  if (ratio <= 0) {
    if (ev > 0 && claims > ev) return { driver: "claims", text: `net debt and other claims of ${m(claims)} exceed the DCF's enterprise value of ${m(ev)}`, factor: Infinity };
    if (ev <= 0) return { driver: "cashConversion", text: `enterprise value comes out at ${m(ev)}, the projected cash flow negative`, factor: Infinity };
    return null;
  }

  const candidates: { driver: DcfDriver; factor: number; text: string }[] = [];
  const conversion = projected.length ? projected.reduce((s, y) => s + y.ufcf, 0) / Math.max(projected.reduce((s, y) => s + y.ebitda, 0), 1e-9) : null;
  const capexShare = projected.length ? projected.reduce((s, y) => s + y.capex, 0) / Math.max(projected.reduce((s, y) => s + y.ebitda, 0), 1e-9) : null;

  if (ratio < 1) {
    if (first && ltmEbitda && ltmEbitda > 0 && first.ebitda < ltmEbitda) {
      candidates.push({
        driver: "firstYearEbitda",
        factor: ltmEbitda / Math.max(first.ebitda, ltmEbitda * 0.05),
        text: `the forecast's first-year EBITDA of ${m(first.ebitda)} is ${pct(first.ebitda / ltmEbitda)} of the last twelve months' ${m(ltmEbitda)}`,
      });
    }
    if (evToEbitda !== null && evToEbitda > TYPICAL_MULTIPLE) {
      const dcfMultiple = ltmEbitda && ltmEbitda > 0 ? ev / ltmEbitda : null;
      candidates.push({
        driver: "marketMultiple",
        factor: evToEbitda / TYPICAL_MULTIPLE,
        text: `market value is ${times(evToEbitda)} EBITDA${dcfMultiple !== null && dcfMultiple > 0 ? ` against the DCF's ${times(dcfMultiple)}` : ""}: the price holds growth beyond a five-year forecast fading to ${pct1(assumptions.terminalGrowthRate)}`,
      });
    }
    // Claims ahead of the equity magnify a low enterprise value; they drive the gap only for a company the market
    // itself sees as heavily geared (claims above half its enterprise value at the price).
    const marketEv = history.currentEV ?? null;
    // Or for one whose debt is a heavy multiple of the EBITDA the figures carry: debt raised for an acquisition whose
    // earnings are not yet in the twelve months (Martin Marietta's 12.7bn of net debt against 2.1bn of EBITDA).
    const leverage = ltmEbitda !== null && ltmEbitda > 0 ? assumptions.netDebt / ltmEbitda : null;
    const geared = marketEv !== null && marketEv > 0 && claims > 0.5 * marketEv;
    const heavy = leverage !== null && leverage > HEAVY_LEVERAGE;
    if (ev > 0 && claims > 0 && claims < ev && (geared || heavy)) {
      candidates.push({
        driver: "claims",
        factor: ev / (ev - claims) / 1.5,
        text: heavy
          ? `net debt of ${m(assumptions.netDebt)} is ${times(leverage!)} the last twelve months' EBITDA of ${m(ltmEbitda!)}${acquisition ? ", debt raised for an acquisition whose earnings are not yet in the twelve months," : ""} and with the other claims takes ${pct(claims / ev)} of the DCF's enterprise value of ${m(ev)}`
          : `net debt and other claims of ${m(claims)} take ${pct(claims / ev)} of the DCF's enterprise value of ${m(ev)}`,
      });
    }
    if (wacc > TYPICAL_WACC) candidates.push({ driver: "discountRate", factor: (wacc / TYPICAL_WACC) ** 2, text: `the discount rate is ${pct1(wacc)}${discountRateCause(dcf, assumptions)}` });
    // The margin the forecast fades to: a margin above its average falling back to it lowers every later year.
    const lastYear = projected.at(-1);
    const revenueNow = history.ltmRevenue ?? history.revenue.at(-1) ?? null;
    if (lastYear && lastYear.ebitdaMargin > 0 && revenueNow && revenueNow > 0 && ltmEbitda && ltmEbitda > 0 && ltmEbitda / revenueNow > lastYear.ebitdaMargin) {
      const now = ltmEbitda / revenueNow;
      candidates.push({
        driver: "margin",
        factor: now / lastYear.ebitdaMargin,
        text: `the forecast's EBITDA margin falls from ${pct1(now)} over the last twelve months to ${pct1(lastYear.ebitdaMargin)} by year ${projected.length}, the average of earlier years`,
      });
    }
    if (conversion !== null && conversion > 0 && conversion < 0.4 && capexShare !== null) {
      candidates.push({
        driver: "cashConversion",
        factor: 0.6 / conversion,
        text: `unlevered free cash flow is ${pct(conversion)} of EBITDA over the forecast, capex taking ${pct(capexShare)}`,
      });
    }
  } else {
    if (first && ltmEbitda && ltmEbitda > 0 && first.ebitda > ltmEbitda) {
      candidates.push({
        driver: "firstYearEbitda",
        factor: first.ebitda / ltmEbitda,
        text: `the forecast lifts EBITDA from ${m(ltmEbitda)} over the last twelve months to ${m(first.ebitda)} in its first year`,
      });
    }
    if (evToEbitda !== null && evToEbitda > 0 && evToEbitda < TYPICAL_MULTIPLE) {
      const dcfMultiple = ltmEbitda && ltmEbitda > 0 ? ev / ltmEbitda : null;
      candidates.push({
        driver: "marketMultiple",
        factor: TYPICAL_MULTIPLE / evToEbitda,
        text: `market value is ${times(evToEbitda)} EBITDA${dcfMultiple !== null ? ` against the DCF's ${times(dcfMultiple)}` : ""}: the price expects a decline the forecast does not`,
      });
    }
    if (wacc < TYPICAL_WACC) {
      const debtWeight = dcf.wacc.debtWeightUsed;
      candidates.push(
        debtWeight > 0.5
          ? { driver: "debtWeight", factor: (TYPICAL_WACC / wacc) ** 2, text: `the discount rate of ${pct1(wacc)} rests on a ${pct(debtWeight)} debt weight` }
          : { driver: "discountRate", factor: (TYPICAL_WACC / wacc) ** 2, text: `the discount rate is ${pct1(wacc)}, ${(wacc - assumptions.terminalGrowthRate) * 100 < 5 ? `${((wacc - assumptions.terminalGrowthRate) * 100).toFixed(1)} points above terminal growth` : "low"}` },
      );
    }
    const last = projected.at(-1);
    const base = history.ltmRevenue ?? history.revenue.at(-1) ?? null;
    // The margin the forecast moves to: a margin below its average returning to it lifts every later year.
    if (last && base && base > 0 && ltmEbitda && ltmEbitda > 0 && last.ebitdaMargin > ltmEbitda / base) {
      const now = ltmEbitda / base;
      candidates.push({
        driver: "margin",
        factor: last.ebitdaMargin / now,
        text: `the forecast's EBITDA margin rises from ${pct1(now)} over the last twelve months to ${pct1(last.ebitdaMargin)} by year ${projected.length}, the average of earlier years`,
      });
    }
    if (last && base && base > 0 && projected.length > 0) {
      const cagr = (last.revenue / base) ** (1 / projected.length) - 1;
      if (cagr > 0.08) {
        candidates.push({
          driver: "growth",
          factor: (1 + cagr) ** projected.length / 1.4,
          text: `the forecast grows revenue ${pct1(cagr)} a year, from ${m(base)} to ${m(last.revenue)} in year ${projected.length}`,
        });
      }
    }
  }

  const sorted = candidates.sort((a, b) => b.factor - a.factor);
  const best = sorted[0];
  // A gap inside the DCF check's own band takes its largest candidate, whatever its size.
  if (best && (best.factor >= DRIVER_FACTOR || options.largest)) return { driver: best.driver, text: best.text, factor: best.factor };
  // No one driver explains half as much again on its own: the two that explain most, together, when each explains a
  // tenth or more (DuPont at 0.32x: a market multiple of 14.7x, and a margin falling from 21.4% to the 17.7% average).
  const parts = sorted.filter((c) => c.factor >= DRIVER_PART_FACTOR).slice(0, 2);
  if (parts.length < 2) return null;
  return { driver: parts[0]!.driver, text: `${parts[0]!.text}; and ${parts[1]!.text}`, factor: parts[0]!.factor };
}

/** Where the terminal value is more than this share of enterprise value, it is a driver of a DCF above the price. */
const TYPICAL_TERMINAL_SHARE = 0.7;

/**
 * The DCF's driver when the headline it leads is outside a band of the price narrower than the DCF check's own (0.5x to
 * 2x, as the other kinds): the largest gap among the margin path, the forecast's growth, the discount rate and the
 * terminal value's share of enterprise value, whatever its size; where none stands out, the rule the default rests on,
 * with its figures. The lead is not changed by it.
 */
export function dcfGapDriver(input: OutputCheckInput): { driver: DcfDriver | "terminalShare" | "statedRule"; text: string } | null {
  const valuationCase = input.valuationCase ?? "base";
  const dcf = input.results.dcf[valuationCase];
  const assumptions = input.results.dcfAssumptions[valuationCase];
  const history = input.results.dcfHistoricals;
  const price = input.quote?.price ?? null;
  if (!dcf || !assumptions || !price || !(price > 0) || !Number.isFinite(dcf.impliedSharePrice)) return null;
  const ratio = dcf.impliedSharePrice / price;
  const ltmEbitda = history.ltmEbitda ?? history.ebitda.at(-1) ?? null;
  const marketEv = history.currentEV ?? null;
  const evToEbitda = input.evToEbitda !== undefined ? input.evToEbitda : marketEv !== null && ltmEbitda !== null && ltmEbitda > 0 ? marketEv / ltmEbitda : null;
  const found = dcfDriver({ ratio, dcf, assumptions, history, evToEbitda, ltmEbitda, acquisition: input.acquisitionSinceYearEnd ?? false }, { largest: true });
  const tvShare = dcf.terminalValue.tvAsPctOfEV;
  const terminal =
    ratio > 1 && Number.isFinite(tvShare) && tvShare > TYPICAL_TERMINAL_SHARE
      ? {
          driver: "terminalShare" as const,
          factor: tvShare / TYPICAL_TERMINAL_SHARE,
          text: `the terminal value is ${pct(tvShare)} of enterprise value, on growth of ${pct1(assumptions.terminalGrowthRate)} a year for ever at a discount rate of ${pct1(dcf.wacc.wacc)}`,
        }
      : null;
  if (found && (!terminal || found.factor >= terminal.factor)) return { driver: found.driver, text: found.text };
  if (terminal) return { driver: terminal.driver, text: terminal.text };
  const lastYear = dcf.projectedFinancials.at(-1);
  return {
    driver: "statedRule",
    text: `no one input stands out: the default rules give a discount rate of ${pct1(dcf.wacc.wacc)}, terminal growth of ${pct1(assumptions.terminalGrowthRate)}${lastYear ? `, an EBITDA margin of ${pct1(lastYear.ebitdaMargin)} by year ${dcf.projectedFinancials.length}` : ""} and a terminal value of ${pct(tvShare)} of enterprise value`,
  };
}

/** The one line a covered-with-review company's page shows: the first reason, and how many more checks it failed. */
export function reviewReason(failures: readonly Pick<CheckFailure, "reason">[]): string | null {
  if (failures.length === 0) return null;
  const more = failures.length - 1;
  return `${failures[0]!.reason}${more > 0 ? ` ${more === 1 ? "One more check" : `${more} more checks`} failed too.` : ""}`;
}

// ── A different lens ────────────────────────────────────────────────────────

/** Managed care insurers outside GICS Managed Health Care (Cigna sits in Health Care Services). */
const MANAGED_CARE_TICKERS: readonly string[] = ["UNH", "CI", "ELV", "HUM", "CNC"];
/** Groups that own a managed care insurer (CVS Health and Aetna), valued the same way. */
const OWNS_MANAGED_CARE: readonly string[] = ["CVS"];
/** Industrials whose captive finance arm's debt and interest the consolidated filings do not separate. */
const CAPTIVE_TICKERS: readonly string[] = ["GM", "DE", "CAT"];

/**
 * Why a company is valued on a different lens, in a plain sentence; null for one the DCF fits. Permanent: a regulated
 * utility, a managed care insurer, or an industrial with a captive finance arm the filings do not separate. Such a
 * company opens, its headline leading with the comparables and the DCF shown beside them.
 */
/**
 * Generators that sell power at market prices but that GICS files under Electric Utilities: Constellation's nuclear fleet
 * and Vistra's are merchant businesses, valued on EBITDA and cash flow, not on an allowed return.
 */
const MERCHANT_GENERATORS = ["CEG", "VST"];

export function differentLens(entry: { ticker: string; group?: string | null; gicsSector?: string | null }): string | null {
  const ticker = entry.ticker.toUpperCase();
  // Regulated utilities only: independent power producers (Constellation, Vistra, NRG) sell into markets, not on an allowed
  // return, and are valued on EBITDA and cash flow like other energy companies.
  if (entry.gicsSector?.trim().toLowerCase() === "utilities" && !/independent power|renewable electricity/i.test(entry.group ?? "") && !MERCHANT_GENERATORS.includes(ticker)) {
    return "A regulated utility: its allowed return on a growing rate base sets its value, so it is valued mainly on earnings multiples; the DCF is shown beside them.";
  }
  if (OWNS_MANAGED_CARE.includes(ticker)) {
    return "A pharmacy group that owns a managed care insurer: the insurer's investments back its medical reserves rather than serving as cash, and its margin is regulated, so it is valued mainly on P/E; the DCF is shown beside it.";
  }
  if (entry.group?.trim().toLowerCase() === "managed health care" || MANAGED_CARE_TICKERS.includes(ticker)) {
    return "A managed care insurer: its investments back medical reserves and its margin is regulated, so it is valued mainly on P/E; the DCF is shown beside it.";
  }
  if (CAPTIVE_TICKERS.includes(ticker)) {
    return "An industrial with a captive finance arm: the filings mix the finance arm's debt and interest with the industrial business's, so it is valued mainly on the comparables; the DCF is shown beside them.";
  }
  return null;
}

/** The few words a directory row or a search result shows under a company valued on a different lens. */
export function differentLensNote(entry: { ticker: string; group?: string | null; gicsSector?: string | null }): string | null {
  const reason = differentLens(entry);
  if (!reason) return null;
  return `Opens; a different lens: ${reason.split(":")[0]!.replace(/^An? /, "").toLowerCase()}`;
}
