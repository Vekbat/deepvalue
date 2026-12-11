// =============================================================================
// THE BANK LINES
// A bank's, card lender's or broker's own lines (data/sector/bank.ts), read for
// every period the base statements show, through the same resolver. Each line
// lists its tags in priority order, its own filed tag (DeepValueSector_<line>,
// where a cited rule in sectorSupplements/bank.ts supplies it) first. Lines no
// tag gives are derived where a banker would derive them, each with its formula.
// Owned by the bank data builder.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import { BANK_LINES, type BankLines } from "@/data/sector/bank";
import type { SectorBlockOf, SectorHeader, SectorLines, SectorStatement } from "@/data/sector";
import { sectorTag } from "../applySupplements";
import type { LineRule, StatementKind, TagCandidate } from "../lineItems";
import type { SectorContext, SectorLinesRead } from "./context";

type Unit = LineRule["unit"];

/** A rule whose first tag is the line's own, where a cited rule files its figure. */
function rule(statement: StatementKind, line: string, tags: (string | TagCandidate)[], options: { unit?: Unit; additive?: boolean; pick?: LineRule["pick"]; own?: boolean } = {}): LineRule {
  const candidates = tags.map((tag) => (typeof tag === "string" ? { tag } : tag));
  return {
    line,
    statement,
    unit: options.unit ?? "USD",
    additive: options.additive ?? statement !== "balance",
    candidates: options.own === false ? candidates : [{ tag: sectorTag(line) }, ...candidates],
    ...(options.pick ? { pick: options.pick } : {}),
  };
}

/** A helper line, read only to derive a bank line (never shown); it has no filed tag of its own. */
const helper = (statement: StatementKind, line: string, tags: (string | TagCandidate)[], unit: Unit = "USD"): LineRule => rule(statement, line, tags, { own: false, unit });

export const BANK_RULES: LineRule[] = [
  // ── Income statement ──────────────────────────────────────────────────────
  // Total interest and dividend income. Banks tag it InterestAndDividendIncomeOperating; brokers and some others
  // InterestIncomeOperating. KeyCorp and Morgan Stanley also use the second for a part (624m of 8,386m), so it comes second.
  rule("income", "interestIncome", ["InterestAndDividendIncomeOperating", "InterestIncomeOperating"]),
  rule("income", "interestExpense", ["InterestExpenseOperating", "InterestExpense"]),
  rule("income", "netInterestIncome", ["InterestIncomeExpenseNet", "InterestIncomeExpenseOperatingNet"]),
  rule("income", "nonInterestIncome", ["NoninterestIncome"]),
  // Total revenue net of interest expense: non-interest income is this less net interest income where a filer tags
  // no non-interest total (Schwab, Robinhood, Rocket).
  helper("income", "_netRevenue", ["RevenuesNetOfInterestExpense", "Revenues"]),
  helper("income", "_otherNonoperating", ["OtherNonoperatingIncomeExpense"]),
  // Brokers and lenders that do not call their costs non-interest expense tag their total expenses (Robinhood's
  // operating expenses, Rocket's costs and expenses): read only where no bank tag has a value.
  rule("income", "nonInterestExpense", [
    "NoninterestExpense",
    { tag: "OperatingExpenses", fallback: true, note: "total operating expenses: the filer presents no non-interest expense line" },
    { tag: "CostsAndExpenses", fallback: true, note: "total costs and expenses: the filer presents no non-interest expense line" },
  ]),
  // The income statement's provision, where tagged under a standard name.
  rule("income", "provisionForCreditLosses", ["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForLoanLossesExpensed", "ProvisionForLoanAndLeaseLosses"]),
  // Net interest income after the provision: net interest income less it gives the provision.
  helper("income", "_niiAfterProvision", ["InterestIncomeExpenseAfterProvisionForLoanLoss"]),
  // The credit-loss notes' expense by asset (loans, unfunded commitments, securities): their sum is the provision where
  // the income statement's line carries a company tag.
  helper("income", "_loanCreditLossExpense", ["FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal", "FinancingReceivableCreditLossExpenseReversal"]),
  helper("income", "_offBalanceCreditLossExpense", ["OffBalanceSheetCreditLossLiabilityCreditLossExpenseReversal"]),
  helper("income", "_heldToMaturityCreditLossExpense", ["DebtSecuritiesHeldToMaturityCreditLossExpenseReversal", "DebtSecuritiesHeldToMaturityExcludingAccruedInterestCreditLossExpenseReversal"]),
  helper("income", "_availableForSaleCreditLossExpense", ["DebtSecuritiesAvailableForSaleCreditLossExpenseReversal"]),
  // Robinhood's provision for credit losses sits in its operating expenses, tagged as doubtful accounts.
  helper("income", "_doubtfulAccounts", ["ProvisionForDoubtfulAccounts"]),
  rule("income", "netChargeOffs", [
    "FinancingReceivableExcludingAccruedInterestAllowanceForCreditLossWriteoffAfterRecovery",
    "FinancingReceivableAllowanceForCreditLossWriteoffAfterRecovery",
    "AllowanceForLoanAndLeaseLossesWriteOffsNet",
  ]),
  helper("income", "_writeOffs", ["FinancingReceivableExcludingAccruedInterestAllowanceForCreditLossWriteoff", "FinancingReceivableAllowanceForCreditLossesWriteOffs"]),
  helper("income", "_recoveries", [
    "FinancingReceivableExcludingAccruedInterestAllowanceForCreditLossRecovery",
    "FinancingReceivableAllowanceForCreditLossesRecovery",
    // Capital One tags its recoveries only as the cash they bring in (5,064m in 2025 against 18,166m of write-offs).
    { tag: "ProceedsFromRecoveriesOfLoanPreviouslyChargedOff", note: "Recoveries of loans written off, as the cash flow statement shows them" },
  ]),
  rule("income", "netIncomeToCommon", ["NetIncomeLossAvailableToCommonStockholdersBasic"]),
  helper("income", "_preferredDividends", ["DividendsPreferredStock", "PreferredStockDividendsIncomeStatementImpact", "PreferredStockDividendsAndOtherAdjustments"]),
  // Per share, added up over a period like an amount (the year is the sum of its quarters' dividends).
  rule("income", "dividendsDeclaredPerShare", ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], { unit: "USD/shares", additive: true }),
  rule("income", "interestOnDeposits", ["InterestExpenseDeposits"]),
  // No standard tag carries average earning assets: only a cited rule fills it.
  rule("income", "averageEarningAssets", [], { additive: false }),

  // ── Balance sheet ─────────────────────────────────────────────────────────
  // Loans before the allowance as the note gives them; the balance sheet's own figure is net loans plus the allowance
  // (it can include loans held for sale and at fair value the note leaves out: JPMorgan's 1,493bn against 1,409bn).
  rule("balance", "loans", ["FinancingReceivableExcludingAccruedInterestBeforeAllowanceForCreditLoss", "LoansAndLeasesReceivableGrossCarryingAmount", "NotesReceivableGross"]),
  helper("balance", "_loansNet", ["FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss", "LoansAndLeasesReceivableNetReportedAmount", "NotesReceivableNet"]),
  rule("balance", "allowanceForCreditLosses", [
    "FinancingReceivableAllowanceForCreditLossExcludingAccruedInterest",
    "FinancingReceivableAllowanceForCreditLosses",
    "LoansAndLeasesReceivableAllowance",
  ]),
  rule("balance", "deposits", ["Deposits"]),
  // Interest-bearing and non-interest-bearing deposits, whose sum is total deposits where a 10-Q tags no total (Truist).
  helper("balance", "_interestBearingDeposits", ["InterestBearingDepositLiabilities"]),
  helper("balance", "_noninterestBearingDeposits", ["NoninterestBearingDepositLiabilities"]),
  // The balance sheet's preferred stock at its carrying amount: with its paid-in capital where the filer shows it so, as
  // the par value alone can be nil (Capital One's 0 par against 5,407m carried).
  rule("balance", "preferredStock", [
    "PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount",
    "PreferredStockIncludingAdditionalPaidInCapital",
    "PreferredStockValue",
    "PreferredStockValueOutstanding",
  ], { pick: "largest" }),
  rule("balance", "goodwill", ["Goodwill"]),
  // Other intangible assets; mortgage servicing rights are not among them (they are tagged apart and stay in tangible equity).
  rule("balance", "intangibleAssets", ["IntangibleAssetsNetExcludingGoodwill", "OtherIntangibleAssetsNet"]),
  helper("balance", "_finiteIntangibles", ["FiniteLivedIntangibleAssetsNet"]),
  helper("balance", "_indefiniteIntangibles", ["IndefiniteLivedIntangibleAssetsExcludingGoodwill"]),
  // Goodwill and other intangibles as one total, where a filing gives neither apart (Rocket's 2025 10-Qs).
  helper("balance", "_goodwillAndIntangibles", ["IntangibleAssetsNetIncludingGoodwill"]),
  // Regulatory capital, the parent on the standardised approach. The parent's figures carry a legal-entity or
  // approach dimension in most filings, so cited rules (sectorSupplements/bank.ts) read them; the plain tags are the
  // filer's own undimensioned figure (Citizens, Huntington, Morgan Stanley, Capital One, BNY).
  rule("balance", "cet1Capital", ["CommonEquityTierOneCapital"]),
  rule("balance", "riskWeightedAssets", ["RiskWeightedAssets"]),
  rule("balance", "cet1Ratio", ["CommonEquityTierOneCapitalRatio"], { unit: "pure" }),
  // The minimum plus buffers: filers tag the bare 4.5% minimum under the standard tags, so only a cited rule fills it.
  rule("balance", "requiredCet1Ratio", [], { unit: "pure" }),
  rule("balance", "sharesOutstanding", ["CommonStockSharesOutstanding"], { unit: "shares" }),
  helper("balance", "_sharesIssued", ["CommonStockSharesIssued"], "shares"),
  // The income tax note's deferred tax liability on goodwill and intangibles (only the total: some banks tag the
  // goodwill or the intangibles part alone, which would understate it).
  rule("balance", "deferredTaxOnIntangibles", ["DeferredTaxLiabilitiesGoodwillAndIntangibleAssets"]),
  helper("balance", "_treasuryShares", ["TreasuryStockCommonShares", "TreasuryStockShares"], "shares"),
];

/** Lines the mapping works out from others; never read from a tag. */
const DERIVED_ONLY = new Set<keyof BankLines>(["commonEquity", "tangibleCommonEquity"]);

const CLOSE = 0.005;
const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * CLOSE;
const tagOf = (value: SourcedValue): string => (value.source.kind === "reported" ? value.source.tag : "derived");
/** The tag a value was read from, also when the twelve months' roll derived it from that tag ("… (OperatingExpenses)"). */
const tagRead = (value: SourcedValue): string | null =>
  value.source.kind === "reported" ? value.source.tag : (/\(([A-Za-z]+)\)$/.exec(value.source.kind === "derived" ? value.source.formula : "")?.[1] ?? null);

/** One period: the tags read for it and the base statements of the same period. */
export interface BankPeriod {
  header: SectorHeader;
  lines: SectorLinesRead;
  income: { netIncome?: SourcedValue | null } | null;
  balance: { totalStockholdersEquity?: SourcedValue | null; sharesOutstanding?: SourcedValue | null } | null;
}

/**
 * One period's bank lines from the tags read and the base statements: each line as read, else derived as a banker
 * would, with its formula. Pure.
 */
export function bankLines(period: BankPeriod, context: Pick<SectorContext, "derived">): SectorLines<BankLines> {
  const { lines, income, balance } = period;
  const get = (line: string): SourcedValue | null => lines[line] ?? null;
  const val = (line: string): number | null => get(line)?.value ?? null;
  const d = context.derived;
  const out = Object.fromEntries(BANK_LINES.map((line) => [line, DERIVED_ONLY.has(line) ? null : get(line)])) as SectorLines<BankLines>;

  // Net interest income, and whichever of its parts is missing.
  const ii = val("interestIncome");
  const ie = val("interestExpense");
  if (!out.netInterestIncome && ii !== null && ie !== null) {
    out.netInterestIncome = d(ii - ie, `Interest income (${tagOf(get("interestIncome")!)}) − interest expense (${tagOf(get("interestExpense")!)})`);
  }
  const nii = out.netInterestIncome?.value ?? null;
  if (!out.interestIncome && nii !== null && ie !== null) out.interestIncome = d(nii + ie, "Net interest income + interest expense");

  // Non-interest income: total net revenue less net interest income, where no non-interest total is tagged.
  const netRevenue = get("_netRevenue");
  if (!out.nonInterestIncome && netRevenue && nii !== null) {
    // Its other income below the operating line (Robinhood's) is non-interest income too, so pre-tax income adds up.
    const other = val("_otherNonoperating");
    out.nonInterestIncome = d(
      netRevenue.value - nii + (other ?? 0),
      `Total net revenue (${tagOf(netRevenue)}) − net interest income${other !== null ? " + other non-operating income (OtherNonoperatingIncomeExpense)" : ""}: the filer tags no non-interest income total`,
    );
  }

  // The provision: the income statement's line; else net interest income less net interest income after the provision;
  // else the credit-loss notes' expense, on loans plus unfunded commitments plus securities.
  if (!out.provisionForCreditLosses) {
    const after = val("_niiAfterProvision");
    const loans = val("_loanCreditLossExpense");
    if (nii !== null && after !== null) {
      out.provisionForCreditLosses = d(nii - after, "Net interest income − net interest income after the provision for credit losses (InterestIncomeExpenseAfterProvisionForLoanLoss)");
    } else if (loans !== null) {
      const parts: [string, string][] = [
        ["_offBalanceCreditLossExpense", "unfunded commitments"],
        ["_heldToMaturityCreditLossExpense", "held-to-maturity securities"],
        ["_availableForSaleCreditLossExpense", "available-for-sale securities"],
      ];
      const present = parts.filter(([line]) => val(line) !== null);
      out.provisionForCreditLosses = d(
        loans + present.reduce((sum, [line]) => sum + val(line)!, 0),
        `Credit-loss expense on loans${present.map(([, label]) => ` + on ${label}`).join("")}, from the credit-loss notes: the income statement's provision carries a company tag`,
      );
    } else if (val("_doubtfulAccounts") !== null) {
      out.provisionForCreditLosses = d(val("_doubtfulAccounts")!, "Provision for credit losses inside operating expenses (ProvisionForDoubtfulAccounts)");
      // A broker's operating expense total includes that provision (Robinhood): the bank's non-interest expense leaves it out.
      const expense = out.nonInterestExpense;
      const total = expense ? tagRead(expense) : null;
      if (expense && (total === "OperatingExpenses" || total === "CostsAndExpenses")) {
        out.nonInterestExpense = d(expense.value - val("_doubtfulAccounts")!, `Operating expenses (${total}) − the provision for credit losses they include (ProvisionForDoubtfulAccounts)`);
      }
    }
  }

  // Net charge-offs: write-offs less recoveries where no net figure is tagged.
  if (!out.netChargeOffs && val("_writeOffs") !== null && val("_recoveries") !== null) {
    out.netChargeOffs = d(val("_writeOffs")! - val("_recoveries")!, "Loans written off − recoveries (the allowance roll-forward)");
  }

  // Preferred stock: none, when no preferred tag has a value and no preferred dividend was paid in the period.
  const preferredDividends = get("_preferredDividends");
  if (!out.preferredStock && (!preferredDividends || preferredDividends.value === 0)) {
    out.preferredStock = d(0, "No preferred stock tagged and no preferred dividends in the period: taken as none");
  }

  // Net income to common: net income less preferred dividends where the filer tags no available-to-common figure.
  const netIncome = income?.netIncome ?? null;
  if (!out.netIncomeToCommon && netIncome) {
    if (preferredDividends) out.netIncomeToCommon = d(netIncome.value - preferredDividends.value, `Net income − preferred dividends (${tagOf(preferredDividends)})`);
    else if (out.preferredStock?.value === 0) out.netIncomeToCommon = d(netIncome.value, "Net income: no preferred stock");
  }

  // Loans before the allowance: the balance sheet's net loans plus the allowance, where that differs from the note's gross.
  const net = get("_loansNet");
  const allowance = out.allowanceForCreditLosses;
  if (net && allowance) {
    const sum = net.value + allowance.value;
    if (!out.loans || !near(out.loans.value, sum)) {
      out.loans = d(sum, `Loans net of the allowance (${tagOf(net)}) + the allowance for credit losses (${tagOf(allowance)}): the balance sheet's loans before the allowance`);
    }
  }

  // Deposits: interest-bearing plus non-interest-bearing where no total is tagged.
  if (!out.deposits) {
    const [bearing, free] = [get("_interestBearingDeposits"), get("_noninterestBearingDeposits")];
    if (bearing && free) out.deposits = d(bearing.value + free.value, "Interest-bearing deposits + non-interest-bearing deposits");
  }

  // Other intangible assets: finite-lived plus indefinite-lived where no total is tagged.
  if (!out.intangibleAssets) {
    const finite = get("_finiteIntangibles");
    const indefinite = get("_indefiniteIntangibles");
    if (finite && indefinite) out.intangibleAssets = d(finite.value + indefinite.value, "Finite-lived intangible assets + indefinite-lived intangible assets (excluding goodwill)");
    else out.intangibleAssets = finite ?? indefinite;
  }

  // Goodwill and other intangibles filed only as one total: the total stands as goodwill, the intangibles in it.
  const combined = !out.goodwill && !out.intangibleAssets ? get("_goodwillAndIntangibles") : null;
  if (combined) out.goodwill = d(combined.value, "Goodwill and other intangible assets, filed only as one total (IntangibleAssetsNetIncludingGoodwill)");

  // Common equity and tangible common equity.
  const equity = balance?.totalStockholdersEquity ?? null;
  if (equity && out.preferredStock) {
    out.commonEquity =
      out.preferredStock.value === 0 ? d(equity.value, "Shareholders' equity: no preferred stock") : d(equity.value - out.preferredStock.value, "Shareholders' equity − preferred stock");
  }
  if (out.commonEquity) {
    const missing = [!out.goodwill && "goodwill", !out.intangibleAssets && "other intangible assets"].filter(Boolean);
    out.tangibleCommonEquity = d(
      out.commonEquity.value - (out.goodwill?.value ?? 0) - (out.intangibleAssets?.value ?? 0),
      combined
        ? "Common equity − goodwill and other intangible assets (filed as one total, IntangibleAssetsNetIncludingGoodwill; mortgage servicing rights not deducted)"
        : `Common equity − goodwill − other intangible assets (mortgage servicing rights not deducted)${missing.length ? `; no ${missing.join(" or ")} tagged, taken as none` : ""}`,
    );
  }

  // Capital: any two of CET1 capital, risk-weighted assets and the CET1 ratio give the third.
  const cet1 = out.cet1Capital?.value ?? null;
  const rwa = out.riskWeightedAssets?.value ?? null;
  const ratio = out.cet1Ratio?.value ?? null;
  if (cet1 !== null && ratio !== null && ratio > 0 && rwa === null) {
    out.riskWeightedAssets = d(cet1 / ratio, `CET1 capital ÷ CET1 ratio (${(ratio * 100).toFixed(2)}%): the filing states no risk-weighted assets, and the ratio rounded, so this is approximate`);
  } else if (cet1 !== null && rwa !== null && rwa > 0 && ratio === null) {
    out.cet1Ratio = d(cet1 / rwa, "CET1 capital ÷ risk-weighted assets");
  } else if (ratio !== null && rwa !== null && cet1 === null) {
    out.cet1Capital = d(ratio * rwa, "CET1 ratio × risk-weighted assets");
  }

  // Shares outstanding: the base statements' count (the cover page's for the last twelve months), else issued less treasury.
  const baseShares = balance?.sharesOutstanding ?? null;
  if (baseShares && (period.header.period === "LTM" || !out.sharesOutstanding)) out.sharesOutstanding = baseShares;
  if (!out.sharesOutstanding && val("_sharesIssued") !== null) {
    const treasury = val("_treasuryShares");
    out.sharesOutstanding = d(val("_sharesIssued")! - (treasury ?? 0), `Common shares issued − treasury shares${treasury === null ? " (none tagged)" : ""}`);
  }
  return out;
}

/** Balance lines a quarterly filing often leaves out: the last twelve months take the latest annual figure, marked so. */
const CARRIED = ["cet1Capital", "riskWeightedAssets", "cet1Ratio", "requiredCet1Ratio", "goodwill", "intangibleAssets", "preferredStock", "deferredTaxOnIntangibles"] as const;

/**
 * A year's dividends declared per share as the sum of its four quarters', where the filer tags only quarterly figures
 * (Citigroup: four 3-month facts in the 10-K, none for the year). Only where all four quarters of the fiscal year are
 * shown with a figure. Fills the year's statement in place.
 */
export function yearDividendsFromQuarters(year: SectorStatement<"bank">, quarters: SectorStatement<"bank">[], context: Pick<SectorContext, "derived">): void {
  if (year.dividendsDeclaredPerShare || year.period !== "FY") return;
  const parts = (["Q1", "Q2", "Q3", "Q4"] as const).map((q) => quarters.find((s) => s.fiscalYear === year.fiscalYear && s.period === q && s.date <= year.date)?.dividendsDeclaredPerShare ?? null);
  if (parts.some((part) => part === null)) return;
  const values = parts.map((part) => part!.value);
  year.dividendsDeclaredPerShare = context.derived(
    values.reduce((a, b) => a + b, 0),
    `Dividends declared per share, the sum of the four quarters' (${values.map((v, i) => `Q${i + 1} ${v.toFixed(2)}`).join(" + ")}): the filer tags no figure for the year`,
  );
}

/** The balance lines a quarter takes from the latest annual report where its own filing does not state them. */
const QUARTER_CARRIED = ["goodwill", "intangibleAssets", "preferredStock"] as const;

/**
 * One quarter's lines with goodwill, other intangibles and preferred stock carried from the latest annual report at
 * or before it where the quarter's filing does not state them. Goodwill and intangibles are not carried where the
 * quarter files them as one total (that total is read instead); a positive preferred stock a cited rule read for the year
 * replaces a quarter's 0 under PreferredStockValue, the par a filer tags while it carries the stock in paid-in capital. Pure.
 */
export function carryIntoQuarter(lines: SectorLinesRead, lastYear: SectorStatement<"bank"> | null, header: SectorHeader, context: Pick<SectorContext, "derived">): SectorLinesRead {
  if (!lastYear || lastYear.date === header.date) return lines;
  const out: SectorLinesRead = { ...lines };
  for (const line of QUARTER_CARRIED) {
    const carried = lastYear[line];
    if (!carried) continue;
    if ((line === "goodwill" || line === "intangibleAssets") && out._goodwillAndIntangibles) continue;
    // Intangibles the quarter files by life (finite, indefinite) are its own: bankLines adds them up.
    if (line === "intangibleAssets" && (out._finiteIntangibles || out._indefiniteIntangibles)) continue;
    const own = out[line] ?? null;
    if (line === "preferredStock") {
      // Preferred stock taken as none is not carried: it is worked out again for the period.
      if (carried.source.kind === "derived") continue;
      // A quarter's 0 under PreferredStockValue gives way only to a cited rule's figure (sectorSupplements/bank.ts), read
      // because that tag holds the par: where the annual figure is the same tag's, a 0 is a redemption (Raymond James, 2026).
      const cited = carried.source.kind === "reported" && carried.source.taxonomy === "filing";
      const par = own !== null && own.value === 0 && tagOf(own) === "PreferredStockValue";
      if (own !== null && !(par && cited && carried.value > 0)) continue;
    } else if (own !== null) continue;
    out[line] = context.derived(carried.value, `As at ${lastYear.date}, from the annual report; the quarterly filing does not state it`);
  }
  return out;
}

/**
 * The last twelve months' lines with the balance lines the latest quarterly filing omits carried from the latest annual
 * report, marked so; and which were carried. CET1, risk-weighted assets and the ratio go together: where the quarter
 * states any of them, none is carried. Goodwill and intangibles follow the quarter's own filing as carryIntoQuarter does:
 * intangibles the quarter files by life (finite, indefinite) are its own and bankLines adds them up, and a quarter that
 * files goodwill and intangibles only as one total has that total read, so neither is carried over it. Pure.
 */
export function carryIntoLtm(filed: SectorLinesRead, lastYear: SectorStatement<"bank"> | null, header: SectorHeader, context: Pick<SectorContext, "derived">): { lines: SectorLinesRead; carried: string[] } {
  const lines: SectorLinesRead = { ...filed };
  const carried: string[] = [];
  if (!lastYear || lastYear.date === header.date) return { lines, carried };
  const quarterCapital = (["cet1Capital", "riskWeightedAssets", "cet1Ratio"] as const).some((line) => lines[line]);
  for (const line of CARRIED) {
    if (lines[line] || !lastYear[line]) continue;
    if (quarterCapital && (line === "cet1Capital" || line === "riskWeightedAssets" || line === "cet1Ratio")) continue;
    if ((line === "goodwill" || line === "intangibleAssets") && lines._goodwillAndIntangibles) continue;
    if (line === "intangibleAssets" && (lines._finiteIntangibles || lines._indefiniteIntangibles)) continue;
    // Preferred stock taken as none is not carried: it is worked out again for the period.
    if (line === "preferredStock" && lastYear.preferredStock!.source.kind === "derived") continue;
    lines[line] = context.derived(lastYear[line]!.value, `As at ${lastYear.date}, from the annual report; the latest quarterly filing does not state it`);
    carried.push(line);
  }
  return { lines, carried };
}

export function bankSector(context: SectorContext): SectorBlockOf<"bank"> {
  const read = context.read(BANK_RULES);
  const { base } = context;
  const at = <T extends { date: string }>(list: T[], date: string): T | null => list.find((s) => s.date === date) ?? null;
  const statement = (header: SectorHeader, lines: SectorLines<BankLines>): SectorStatement<"bank"> => ({ ...header, ...lines });

  const annual = read.annual.map(({ header, lines }) =>
    statement(header, bankLines({ header, lines, income: at(base.annual.incomeStatements, header.date), balance: at(base.annual.balanceSheets, header.date) }, context)),
  );
  // A quarter whose filing omits goodwill, other intangibles or the preferred stock a cited rule reads carries the latest
  // annual figure, marked so, as the twelve months do: the quarter a year back is the opening book of their ROTCE.
  const quarterly = read.quarterly.map(({ header, lines: filed }) => {
    const lines = carryIntoQuarter(filed, annual.filter((year) => year.date <= header.date).at(-1) ?? null, header, context);
    return statement(header, bankLines({ header, lines, income: at(base.quarterly.incomeStatements, header.date), balance: at(base.quarterly.balanceSheets, header.date) }, context));
  });

  for (const year of annual) yearDividendsFromQuarters(year, quarterly, context);

  let ltm: SectorStatement<"bank"> | null = null;
  if (read.ltm) {
    const { header } = read.ltm;
    // Most regional banks state their capital only in the 10-K, and some their intangibles: where the latest quarterly
    // filing does not state a balance line, the twelve months carry the latest annual figure, marked so.
    const lastYear = annual.filter((year) => year.date <= header.date).at(-1) ?? null;
    const { lines, carried } = carryIntoLtm(read.ltm.lines, lastYear, header, context);
    ltm = statement(header, bankLines({ header, lines, income: base.ltm.incomeStatement, balance: base.ltm.balanceSheet }, context));
    if (carried.length) {
      context.warn({
        code: "bank-lines-carried-forward",
        severity: "info",
        period: "LTM",
        message: `The latest quarterly filing does not state ${carried.join(", ")}: the last twelve months carry the figures of the annual report to ${lastYear!.date}.`,
      });
    }
  }

  const latest = ltm ?? annual.at(-1);
  if (latest && !latest.cet1Ratio) {
    context.warn({
      code: "bank-capital-missing",
      severity: "info",
      line: "cet1Ratio",
      message: "No common equity tier 1 ratio for the latest period: the filer is not a bank holding company that reports one, or tags it in a way no rule reads.",
    });
  }
  return { kind: "bank", annual, quarterly, ltm };
}
