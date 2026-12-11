// =============================================================================
// THE BANK VIEWS' TABLES
// Turns a bank's results (workspace/kinds/bank.ts) into the rows its seven
// views show: the key bank figures, the bank lines by period, the peers and
// the P/TBV-on-ROTCE line, the bank deals, the excess return year by year and
// its grid, the capital position and the credit stress, and the memo's facts.
// Every cell carries its source: a filing (tag and accession), a market price,
// a formula from filed figures, a setting, or the model. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import { sectorOf, type SectorBlockOf, type SectorStatement } from "@/data/sector";
import { median, multipleOnLine, peerRange, type ExcessReturnYear, type MultipleOnLine, type PeerPoint, type PeerRange } from "@/engines/equity";
import { CLASS_A_ONLY, figuresAtPrice, SMALL_PEER_SET, tangibleBookComparable, tangibleBookPoints, type BankResults, type BankSettings } from "@/workspace/kinds/bank";
import type { KindCheck, KindMemoFact, KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, multiple, percent, perShare, projectionYearLabel, type FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { figureSource, periodLabel } from "@/workspace/tables/statements";
import { tape, term, type Term } from "@/workspace/terms";

const MILLION = 1_000_000;

export type BankEdit = (change: (settings: BankSettings) => BankSettings) => void;

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

// ── Cells ────────────────────────────────────────────────────────────────────

/** A figure the model computed, or a dash that says why it is not there. */
export function modelCell(value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: Term[]): SheetCell {
  return finite(value)
    ? { value, kind, decimals, source: { kind: "model", formula, ...(terms ? { terms } : {}) } }
    : { value: null, kind, decimals, source: { kind: "missing", reason: `Not available: ${lower(formula)}` } };
}

/** A figure derived from filed figures (italic), or a dash that says why it is not there. */
export function derivedCell(value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: Term[], missing?: string): SheetCell {
  return finite(value)
    ? { value, kind, decimals, source: { kind: "derived", formula, ...(terms ? { terms } : {}) } }
    : { value: null, kind, decimals, source: { kind: "missing", reason: missing ?? `Not available: ${lower(formula)}` } };
}

type Scale = "millions" | "perShare" | "shares" | "percent";
const SCALE: Record<Scale, { kind: FigureKind; divisor: number; decimals?: number }> = {
  millions: { kind: "millions", divisor: MILLION, decimals: 0 },
  perShare: { kind: "perShare", divisor: 1 },
  shares: { kind: "shares", divisor: MILLION },
  percent: { kind: "percent", divisor: 1, decimals: 2 },
};

/** A bank line as filed (green), or derived by the mapping with its formula (italic), with its filing. */
export function lineCell(company: CompanyFinancials, value: SourcedValue | null | undefined, scale: Scale, missing: string): SheetCell {
  const { kind, divisor, decimals } = SCALE[scale];
  return { value: value ? value.value / divisor : null, kind, decimals, source: figureSource(company, value ?? null, missing) };
}

/** A setting the analyst may change: blue, with the note that explains its starting value. */
export function inputCell(
  value: number | null,
  kind: FigureKind,
  basis: string,
  onEdit: ((value: number) => void) | undefined,
  range: { min?: number; max?: number; rangeNote?: string; decimals?: number } = {},
): SheetCell {
  return { value, kind, decimals: range.decimals, source: { kind: "input", basis }, onEdit, min: range.min, max: range.max, rangeNote: range.rangeNote };
}

const marketCell = (value: number | null | undefined, quote: MarketQuote): SheetCell =>
  finite(value)
    ? { value, kind: "perShare", source: quote.manual ? { kind: "input", basis: "The share price you entered in the bar at the top." } : { kind: "market", source: quote.source, asOf: quote.asOf } }
    : { value: null, kind: "perShare", source: { kind: "missing", reason: "No share price is available." } };

// ── The bank lines ───────────────────────────────────────────────────────────

type BankStatement = SectorStatement<"bank">;
type LineKey = Exclude<keyof BankStatement, "date" | "period" | "fiscalYear">;

export const bankBlock = (company: CompanyFinancials): SectorBlockOf<"bank"> | null => sectorOf(company.sector, "bank");

/** The period the value starts from, as the spec reads it: the last twelve months where filed, else the last fiscal year. */
export const latestStatement = (company: CompanyFinancials): BankStatement | null => {
  const block = bankBlock(company);
  return block ? (block.ltm ?? block.annual.at(-1) ?? null) : null;
};

interface LineSpec {
  key: LineKey;
  label: string;
  scale?: Scale;
  style?: SheetRow["style"];
}

/** The bank lines (data/sector/bank.ts) in the order a bank analyst reads them. */
export const BANK_LINE_SECTIONS: { section: string; lines: LineSpec[] }[] = [
  {
    section: "Income",
    lines: [
      { key: "interestIncome", label: "Interest income" },
      { key: "interestExpense", label: "Interest expense" },
      { key: "interestOnDeposits", label: "Interest on deposits, within interest expense", style: "indent" },
      { key: "netInterestIncome", label: "Net interest income", style: "total" },
      { key: "nonInterestIncome", label: "Non-interest income" },
      { key: "nonInterestExpense", label: "Non-interest expense" },
      { key: "provisionForCreditLosses", label: "Provision for credit losses" },
      { key: "netChargeOffs", label: "Net charge-offs" },
      { key: "netIncomeToCommon", label: "Net income to common", style: "total" },
      { key: "dividendsDeclaredPerShare", label: "Dividends declared per share ($)", scale: "perShare" },
    ],
  },
  {
    section: "Balance sheet",
    lines: [
      { key: "loans", label: "Loans and leases" },
      { key: "allowanceForCreditLosses", label: "Allowance for credit losses", style: "indent" },
      { key: "deposits", label: "Deposits" },
      { key: "averageEarningAssets", label: "Average earning assets" },
      { key: "commonEquity", label: "Common equity" },
      { key: "preferredStock", label: "Preferred stock" },
      { key: "goodwill", label: "Goodwill" },
      { key: "intangibleAssets", label: "Other intangible assets" },
      { key: "tangibleCommonEquity", label: "Tangible common equity", style: "total" },
      { key: "deferredTaxOnIntangibles", label: "Deferred tax on goodwill and intangibles" },
      { key: "sharesOutstanding", label: "Shares outstanding (millions)", scale: "shares" },
    ],
  },
  {
    section: "Regulatory capital",
    lines: [
      { key: "cet1Capital", label: "Common equity tier 1 capital" },
      { key: "riskWeightedAssets", label: "Risk-weighted assets" },
      { key: "cet1Ratio", label: "CET1 ratio, as filed", scale: "percent" },
      { key: "requiredCet1Ratio", label: "CET1 ratio required (minimum and buffers)", scale: "percent" },
    ],
  },
];

export type PeriodView = "annual" | "quarterly";

/**
 * The base statements' lines a bank's own statements do not carry: an operating company's revenue, costs, margins,
 * EBITDA and current totals, the enterprise-value bridge, capital expenditure and free cash flow. Interest income and
 * expense are left out too, as the base statement reads them on an operating company's rules (interest on its cash and
 * its debt), which would contradict the bank lines; intangible assets likewise, where the bank lines read the other
 * intangibles tangible equity deducts.
 */
export const NOT_A_BANK_STATEMENT_LINE: Record<"income" | "balance" | "cashFlow", ReadonlySet<string>> = {
  income: new Set([
    "revenue",
    "costOfRevenue",
    "grossProfit",
    "grossMargin",
    "researchAndDevelopmentExpenses",
    "sellingGeneralAndAdministrativeExpenses",
    "operatingIncome",
    "operatingMargin",
    "depreciationAndAmortization",
    "ebitda",
    "ebitdaMargin",
    "restructuringCharges",
    "impairmentCharges",
    "gainOnDisposal",
    "rightOfUseDepreciation",
    "amortizationOfIntangibles",
    "interestExpense",
    "leaseInterest",
    "interestIncome",
    "netMargin",
  ]),
  balance: new Set([
    "accountsReceivable",
    "inventory",
    "otherCurrentAssets",
    "totalCurrentAssets",
    "intangibleAssets",
    "accountsPayable",
    "deferredRevenue",
    "otherCurrentLiabilities",
    "totalCurrentLiabilities",
    "totalDebt",
    "netDebt",
    "pensionDeficit",
    "leaseLiabilities",
  ]),
  cashFlow: new Set(["changeInWorkingCapital", "capitalExpenditure", "freeCashFlow"]),
};

/** In plain words, the lines left out of a bank's base statements, for the page to say so. */
export const NOT_A_BANK_STATEMENT_WORDS = "revenue, cost of revenue, operating income, EBITDA and their margins, current assets and liabilities, accounts payable, net debt, capital expenditure and free cash flow";

/** A base statement's rows as a bank carries them: the operating lines taken out, and any band left empty after them. */
export function bankStatementRows<Row extends { key: string; cells?: unknown }>(rows: Row[], statement: keyof typeof NOT_A_BANK_STATEMENT_LINE): Row[] {
  const kept = rows.filter((row) => !row.cells || !NOT_A_BANK_STATEMENT_LINE[statement].has(row.key));
  return kept.filter((row, i) => row.cells !== undefined || kept[i + 1]?.cells !== undefined);
}

/** The periods a bank lines table shows: fiscal years and the last twelve months where they differ, or the quarters. */
export function bankPeriods(company: CompanyFinancials, view: PeriodView): BankStatement[] {
  const block = bankBlock(company);
  if (!block) return [];
  if (view === "quarterly") return block.quarterly;
  const last = block.annual.at(-1);
  return [...block.annual, ...(block.ltm && block.ltm.date !== last?.date ? [block.ltm] : [])];
}

const ratioOf = (top: number | null | undefined, bottom: number | null | undefined): number | null => (finite(top) && finite(bottom) && bottom !== 0 ? top / bottom : null);
const amountOf = (value: SourcedValue | null | undefined): number | null => value?.value ?? null;

/** The bank lines over the periods, a band for each part, with the ratios a bank is read on under them. */
export function bankLinesTable(company: CompanyFinancials, view: PeriodView): { columns: SheetColumn[]; rows: SheetRow[] } {
  const periods = bankPeriods(company, view);
  const columns: SheetColumn[] = periods.map((p) => ({ key: `${p.period}-${p.date}`, label: periodLabel(p) }));
  const rows: SheetRow[] = [];
  for (const { section, lines } of BANK_LINE_SECTIONS) {
    const body: SheetRow[] = [];
    for (const line of lines) {
      const values = periods.map((p) => p[line.key] as SourcedValue | null);
      if (values.every((value) => value === null)) continue;
      const reason = `${line.label.replace(/ \(.*\)$/, "")} is not tagged in the filings for this period, and the mapping could not derive it.`;
      body.push({ key: line.key, label: line.label, style: line.style, cells: values.map((value) => lineCell(company, value, line.scale ?? "millions", reason)) });
    }
    if (body.length) rows.push({ key: `section-${section}`, label: section }, ...body);
  }
  // Ratios read from the lines above, as the Financials tab's ratio rows are.
  const ratio = (key: string, label: string, formula: string, compute: (p: BankStatement) => number | null): SheetRow | null => {
    const cells = periods.map((p) => derivedCell(compute(p), "percent", formula, 1, undefined, `${formula} cannot be computed: a line it needs is not available for this period.`));
    return cells.some((cell) => cell.value !== null) ? { key, label, style: "ratio", cells } : null;
  };
  const ratios = [
    ratio("efficiency", "Efficiency ratio", "Non-interest expense ÷ (net interest income + non-interest income)", (p) => {
      const revenue = finite(amountOf(p.netInterestIncome)) && finite(amountOf(p.nonInterestIncome)) ? amountOf(p.netInterestIncome)! + amountOf(p.nonInterestIncome)! : null;
      return ratioOf(amountOf(p.nonInterestExpense), revenue);
    }),
    ratio("cet1Derived", "CET1 ratio, capital ÷ risk-weighted assets", "CET1 capital ÷ risk-weighted assets", (p) => ratioOf(amountOf(p.cet1Capital), amountOf(p.riskWeightedAssets))),
    ratio("loansToDeposits", "Loans to deposits", "Loans ÷ deposits", (p) => ratioOf(amountOf(p.loans), amountOf(p.deposits))),
    ratio("reserveCoverage", "Allowance to loans", "Allowance for credit losses ÷ loans", (p) => ratioOf(amountOf(p.allowanceForCreditLosses), amountOf(p.loans))),
  ].filter((row): row is SheetRow => row !== null);
  if (ratios.length) rows.push({ key: "section-ratios", label: "Ratios" }, ...ratios);
  return { columns, rows };
}

// ── Overview: the key bank figures ───────────────────────────────────────────

/** The figures a bank is read on, for the latest period: book, returns, capital, efficiency and credit, and the market. */
/**
 * Tangible common equity and ROTCE with the deferred tax on goodwill and intangibles added back, beside the model's own,
 * where the filings tag or state that deferred tax; with the company's own stated figures where it gives them.
 */
function withDeferredTaxRows(f: NonNullable<BankResults["figures"]>, ticker: string): SheetRow[] {
  const d = f.withDeferredTax;
  if (!d) return [];
  const own = d.stated;
  const whose = own ? `${ticker}'s own definition` : "the add-back many banks' own definitions make";
  const added = `Deferred tax liability on goodwill and intangibles of ${(d.deferredTax / MILLION).toLocaleString("en-US", { maximumFractionDigits: 0 })}m, ${d.source}`;
  const statedTce = own?.tangibleCommonEquity != null ? ` ${ticker} states ${(own.tangibleCommonEquity / MILLION).toLocaleString("en-US", { maximumFractionDigits: 0 })}m at ${own.asOf}.` : "";
  const statedRotce = own?.rotce != null ? ` ${ticker} states ${percent(own.rotce)} for the year to ${own.asOf}, on earnings before the amortisation of intangibles.` : "";
  return [
    {
      key: "tceWithDeferredTax",
      label: "Tangible common equity, deferred tax added back",
      cells: [derivedCell(d.tangibleCommonEquity / MILLION, "millions", `Tangible common equity + the deferred tax on goodwill and intangibles, ${whose}; shown beside the model's, which stays its basis. ${added}.${statedTce}`, 0)],
    },
    {
      key: "rotceWithDeferredTax",
      label: "ROTCE, deferred tax added back",
      cells: [
        derivedCell(
          d.rotce,
          "percent",
          `Net income to common ÷ average tangible common equity with the deferred tax on goodwill and intangibles added back, ${whose}; the model uses the ROTCE above.${statedRotce}`,
          1,
          undefined,
          "The deferred tax at the opening date is not filed, so the return on the average cannot be measured.",
        ),
      ],
    },
  ];
}

/**
 * The overview's warnings, each said once: a failed check whose words the review already carries is not listed again, and
 * the headline's caveat (AXP's no like-for-like peer) is shown above the chart only where neither carries it.
 */
export function overviewNotices(results: BankResults, checks: KindCheck[], review: string | null): { banner: string | null; failed: KindCheck[] } {
  const failed = checks.filter((check) => !check.ok && !(review && review.includes(check.message)));
  const caveat = results.headline.caveat ?? null;
  const listed = [review, ...failed.map((check) => check.message)].some((text) => caveat !== null && text !== null && text.includes(caveat));
  return { banner: listed ? null : caveat, failed };
}

/** The company's own ROTCE (or, where it states none, the ROTCE with the deferred tax added back), to print beside the model's start. */
export interface OwnRotce {
  value: number;
  /** "BNY's own", or "with the deferred tax added back". */
  label: string;
  /** One line: why the model's start and this figure differ. */
  reason: string;
}

/** Where the filings tag or state the deferred tax on goodwill and intangibles: the figure the model's start is set beside. */
export function ownRotce(results: BankResults): OwnRotce | null {
  const d = results.figures?.withDeferredTax;
  if (!d) return null;
  const stated = d.stated?.rotce ?? null;
  const value = stated ?? d.rotce;
  if (!finite(value)) return null;
  const t = results.ticker;
  const model =
    results.capital.excessAdded !== 0
      ? "on tangible equity held at the CET1 target, the excess's own yield taken out, with goodwill and intangibles deducted in full"
      : "on all tangible common equity, with goodwill and intangibles deducted in full";
  return stated !== null
    ? { value, label: `${t}'s own`, reason: `The model's start is ${model}; ${t}'s own ${percent(value)} (year to ${d.stated!.asOf}) adds back the deferred tax on them and is on earnings before the amortisation of intangibles.` }
    : { value, label: "with the deferred tax added back", reason: `The model's start is ${model}; the ${percent(value)} beside it adds back the deferred tax on them, as many banks' own definitions do.` };
}

/** The model's starting ROTCE and the company's own in one row, where the filings give the add-back. */
function startAgainstOwnRows(results: BankResults): SheetRow[] {
  const own = ownRotce(results);
  if (!own) return [];
  return [
    {
      key: "startingAgainstOwn",
      label: `Starting ROTCE in the model; ${own.label}`,
      cells: [{ value: null, kind: "percent", display: `${percent(results.settings.startingReturn)}; ${percent(own.value)}`, source: { kind: "model", formula: own.reason } }],
    },
  ];
}

export function keyFigureRows(results: BankResults, company: CompanyFinancials, quote: MarketQuote | null): SheetRow[] {
  const f = results.figures;
  const s = latestStatement(company);
  if (!f || !s) return [];
  const period = f.latest.label === "LTM" ? "the last twelve months" : f.latest.label;
  const tceTerm = term("Tangible common equity, millions", finite(f.tangibleCommonEquity) ? f.tangibleCommonEquity / MILLION : null, "millions", s.tangibleCommonEquity?.source.kind === "reported" ? "reported" : "derived");
  const sharesTerm = term("Shares outstanding, millions", finite(f.shares) ? f.shares / MILLION : null, "shares", "reported", "÷");
  const rows: SheetRow[] = [
    { key: "section-book", label: "Book" },
    {
      key: "tbvps",
      label: "Tangible book per share",
      style: "total",
      cells: [derivedCell(f.tangibleBookPerShare, "perShare", `Tangible common equity (${f.tangibleCommonEquityBasis ?? "not available"}) ÷ shares outstanding.`, undefined, tape(tceTerm, sharesTerm))],
    },
    {
      key: "bvps",
      label: "Book value per share",
      cells: [derivedCell(f.bookPerShare, "perShare", "Common equity ÷ shares outstanding.", undefined, tape(term("Common equity, millions", finite(f.commonEquity) ? f.commonEquity / MILLION : null, "millions", "derived"), sharesTerm))],
    },
    { key: "tce", label: "Tangible common equity", cells: [s.tangibleCommonEquity ? lineCell(company, s.tangibleCommonEquity, "millions", "") : derivedCell(finite(f.tangibleCommonEquity) ? f.tangibleCommonEquity / MILLION : null, "millions", f.tangibleCommonEquityBasis ?? "Common equity − goodwill − other intangible assets", 0)] },
    { key: "section-returns", label: `Returns, ${period}` },
    {
      key: "rotce",
      label: "Return on tangible common equity",
      style: "total",
      cells: [
        derivedCell(
          f.rotce.returnOnBook,
          "percent",
          `Net income to common ÷ ${f.rotce.basis === "average" ? "average of opening and closing" : "closing"} tangible common equity.`,
          1,
          tape(term("Net income to common, millions", finite(f.netIncomeToCommon) ? f.netIncomeToCommon / MILLION : null, "millions", "reported"), term("Average tangible common equity, millions", finite(f.rotce.averageBook) ? f.rotce.averageBook / MILLION : null, "millions", "derived", "÷")),
        ),
      ],
    },
    ...withDeferredTaxRows(f, results.ticker),
    ...startAgainstOwnRows(results),
    { key: "roe", label: "Return on common equity", cells: [derivedCell(f.roe.returnOnBook, "percent", "Net income to common ÷ average common equity.", 1)] },
    {
      key: "nim",
      label: "Net interest margin",
      cells: [derivedCell(f.netInterestMargin, "percent", "Net interest income ÷ average earning assets.", 2, undefined, "Average earning assets are not tagged in this bank's filings, so the margin on them cannot be measured. Net interest income to total assets is shown below.")],
    },
    {
      key: "niiToAssets",
      label: "Net interest income to total assets",
      style: "ratio",
      cells: [derivedCell(ratioOf(f.netInterestIncome, f.totalAssets), "percent", "Net interest income ÷ total assets at the period end: a stand-in for the margin where earning assets are not tagged.", 2)],
    },
    { key: "efficiency", label: "Efficiency ratio", cells: [derivedCell(f.efficiency, "percent", "Non-interest expense ÷ (net interest income + non-interest income).", 1)] },
    {
      key: "creditCost",
      label: "Credit cost (provision to loans)",
      cells: [derivedCell(f.creditCost, "percent", "Provision for credit losses ÷ average loans.", 2, undefined, "Provision or loans are not filed for the latest period: the credit cost cannot be measured.")],
    },
    {
      key: "peakChargeOffs",
      label: "Peak net charge-off rate, last five years",
      style: "ratio",
      cells: [
        derivedCell(
          f.chargeOffs.peak?.rate,
          "percent",
          f.chargeOffs.peak ? `Net charge-offs ÷ average loans in FY${f.chargeOffs.peak.fiscalYear}, the highest of the last ${f.chargeOffs.years} fiscal years.` : "Net charge-offs ÷ average loans.",
          2,
          undefined,
          "Net charge-offs or loans are not filed for any fiscal year.",
        ),
      ],
    },
    { key: "section-capital", label: "Capital" },
    {
      key: "cet1",
      label: "Common equity tier 1 (CET1) ratio",
      style: "total",
      cells: [
        s.cet1Capital && s.riskWeightedAssets
          ? derivedCell(f.cet1Ratio, "percent", "CET1 capital ÷ risk-weighted assets, on the approach that binds: the standardised, unless the filing says the advanced.", 2)
          : s.cet1Ratio
            ? lineCell(company, s.cet1Ratio, "percent", "")
            : derivedCell(null, "percent", "", 2, undefined, "No CET1 ratio is filed: a broker outside a bank holding company, or a lender with no regulatory capital ratio."),
      ],
    },
    { key: "required", label: "CET1 required (minimum and buffers)", cells: [lineCell(company, s.requiredCet1Ratio, "percent", "The regulator's requirement for this bank is not tagged in its filings.")] },
    {
      key: "target",
      label: "CET1 target the payout holds",
      cells: [
        finite(results.settings.capitalTarget)
          ? { value: results.settings.capitalTarget, kind: "percent", decimals: 2, source: { kind: "input", basis: "A setting on the Excess return tab: the CET1 ratio the payout holds." } }
          : derivedCell(null, "percent", "", 2, undefined, "No CET1 ratio is filed, so there is no capital target."),
      ],
    },
    {
      key: "excess",
      label: "CET1 above the target",
      cells: [modelCell(results.capital.position ? results.capital.position.excess / MILLION : null, "millions", "CET1 capital − target ratio × risk-weighted assets.", 0)],
    },
  ];
  if (quote) {
    const own = results.comps.own;
    rows.push(
      { key: "section-market", label: quote.manual ? "At the share price entered" : `Market, ${longDate(quote.asOf)}` },
      { key: "price", label: "Share price", cells: [marketCell(quote.price, quote)] },
      {
        key: "ptbv",
        label: "Price to tangible book",
        style: "total",
        cells: [modelCell(own.priceToTangibleBook, "multiple", "Share price ÷ tangible book per share.", 2, tape(term("Share price", quote.price, "perShare", "market"), term("Tangible book per share", f.tangibleBookPerShare, "perShare", "derived", "÷")))],
      },
      { key: "pe", label: "Price to earnings", cells: [modelCell(own.priceEarnings, "multiple", "Share price ÷ earnings per share (net income to common ÷ diluted shares).", 1)] },
      { key: "pb", label: "Price to book", cells: [modelCell(own.priceToBook, "multiple", "Share price ÷ book value per share.", 2)] },
      { key: "yield", label: "Dividend yield", cells: [modelCell(own.dividendYield, "percent", "Dividends declared per share ÷ share price.", 2)] },
      { key: "marketValue", label: "Equity market value", cells: [modelCell(finite(results.marketValue) ? results.marketValue / MILLION : null, "millions", "Share price × shares outstanding.", 0)] },
    );
  }
  // The company's own multiples against its peers' medians, always shown, whichever method leads.
  const against = againstPeers(results, results.comps.peers);
  if (results.price !== null && against.some((a) => a.own !== null)) {
    rows.push({ key: "section-peers", label: `Against the ${results.comps.peers.length} peers` });
    for (const a of against) {
      const label = a.label.replace(/\s/g, "");
      rows.push({
        key: `own-${a.id}`,
        label: a.label,
        cells: [modelCell(a.own, "multiple", `Share price ÷ ${a.id === "priceEarnings" ? "earnings" : "tangible book"} per share.${a.median !== null ? ` The ${a.count} peers' median is ${a.median.toFixed(a.id === "priceEarnings" ? 1 : 2)}x.` : ""}${a.aside ? ` ${a.aside}.` : ""}`, a.id === "priceEarnings" ? 1 : 2)],
      });
      rows.push({
        key: `gap-${a.id}`,
        label: `${label} against the peers' median`,
        style: "ratio",
        cells: [
          a.aside
            ? { value: null, kind: "percent", source: { kind: "missing", reason: `${a.aside}: its ${label} is not set against the peers'.` } }
            : modelCell(a.gap, "percent", `Own ${label} ÷ the ${a.count} peers' median ${label}${a.median !== null ? ` of ${a.median.toFixed(a.id === "priceEarnings" ? 1 : 2)}x` : ""} − 1.`, 0),
        ],
      });
    }
  }
  return rows;
}

/** A figure with its article, as it is read aloud: "an 84%", "an 11.5%", "a 22.2%". */
export const withArticle = (figure: string): string => `${/^(8|1[18](?!\d))/.test(figure) ? "an" : "a"} ${figure}`;

/** A name's possessive: "Goldman Sachs'", "PNC Financial Services'", "JPMorgan Chase's". */
export const possessive = (name: string): string => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** A method's name with its multiple spelled out, for its first use on a page: "price to earnings (P/E) against peers". */
export const plainMethod = (method: string): string =>
  method.replace(/^P\/E\b/, "price to earnings (P/E)").replace(/^P\/TBV\b/, "price to tangible book (P/TBV)");

/**
 * What each bar of the overview's chart is, in plain words: the spec labels its ranges in a banker's shorthand
 * (P/TBV against ROTCE, Deal P / E), which a reader outside a bank cannot read.
 */
const PLAIN_RANGE_LABEL: Record<string, string> = {
  excessReturn: "Excess return on tangible book",
  ptbvOnRotce: "Peers' price to tangible book, for its return",
  priceToTangibleBook: "Peers' price to tangible book",
  priceEarnings: "Peers' price to earnings",
  dealPriceToTangibleBook: "Deals' price to tangible book",
  dealPriceEarnings: "Deals' price to earnings",
};
export const plainRangeLabel = (range: { id: string; label: string }): string => PLAIN_RANGE_LABEL[range.id] ?? range.label;

/** The overview's one line on the shorthand the bank tabs use, so each is in plain words where it is first met. */
export const BANK_TERMS =
  "ROTCE is the return on tangible common equity: earnings to common shareholders over their equity less goodwill and intangibles. P/TBV is the share price over that tangible book per share. CET1 is common equity tier 1 capital over risk-weighted assets, the regulator's measure of a bank's capital.";

/** The headline sentence of the overview, from the results. */
export function valueTitle(results: BankResults, name: string, quote: MarketQuote | null): string {
  const value = results.headline.perShare;
  const method = plainMethod(results.headline.method);
  if (!finite(value)) return `${name} cannot be valued on ${method} from its filings`;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const lead = `${name} is valued at ${perShare(value)} a share on ${method}`;
  if (price === null) return `${lead}, in a range of ${perShare(results.headline.low)} to ${perShare(results.headline.high)}`;
  const gap = value / price - 1;
  return `${lead}, ${percent(Math.abs(gap), 0)} ${gap >= 0 ? "above" : "below"} the ${perShare(price)} ${quote!.manual ? "share price entered" : "market price"}`;
}

// ── Comps ────────────────────────────────────────────────────────────────────

export interface BankPeer extends KindPeerFigures {
  /** Added in this session, not one of the starting peers. */
  added: boolean;
}

export interface BankCompsView {
  own: Record<string, number | null>;
  peers: BankPeer[];
  line: (MultipleOnLine & { perShare: { low: number; mid: number; high: number } | null }) | null;
  ranges: Record<"priceToTangibleBook" | "priceEarnings" | "priceToBook", PeerRange | null>;
  dividendYield: { median: number | null; count: number };
  points: PeerPoint[];
}

/** The comparables on the peers in use: the starting peers less any taken out, plus any added. As the spec's own comps. */
export function bankCompsView(results: BankResults, starting: Record<string, KindPeerFigures>, added: KindPeerFigures[], removed: string[]): BankCompsView {
  const f = results.figures;
  const own = figuresAtPrice(f, results.price);
  const seen = new Set<string>([results.ticker.toUpperCase()]);
  const peers: BankPeer[] = [];
  for (const peer of [...Object.values(starting).map((p) => ({ ...p, added: false })), ...added.map((p) => ({ ...p, added: true }))]) {
    const key = peer.ticker.toUpperCase();
    if (seen.has(key) || removed.includes(key)) continue;
    seen.add(key);
    peers.push(peer);
  }
  const column = (id: string): (number | null)[] => peers.map((peer) => peer.figures[id] ?? null);
  const points = tangibleBookPoints(peers);
  const line = multipleOnLine(points, f?.rotce.returnOnBook ?? null, own.priceToTangibleBook ?? null);
  const tbvps = f?.tangibleBookPerShare ?? null;
  const tangible = peers.map((peer) => (tangibleBookComparable(peer.ticker) ? (peer.figures.priceToTangibleBook ?? null) : null));
  const yields = column("dividendYield").filter(finite);
  return {
    own,
    peers,
    line: line ? { ...line, perShare: finite(tbvps) && tbvps > 0 ? { low: line.low * tbvps, mid: Math.max(line.fitted, 0) * tbvps, high: line.high * tbvps } : null } : null,
    ranges: {
      priceToTangibleBook: peerRange(tangible, tbvps),
      priceEarnings: peerRange(column("priceEarnings"), f?.earningsPerShare ?? null),
      priceToBook: peerRange(column("priceToBook"), f?.bookPerShare ?? null),
    },
    dividendYield: { median: median(yields), count: yields.length },
    points,
  };
}

/**
 * Statement lines the bank model does not use: the generic checks on them (current assets and liabilities, cost of
 * revenue, revenue's quarters, operating income, debt, capital expenditure) describe a non-financial company's
 * statements, so the bank overview leaves them out and says how many it left out.
 */
const NOT_USED_BY_BANKS = new Set([
  "totalCurrentAssets",
  "totalCurrentLiabilities",
  "costOfRevenue",
  "revenue",
  "operatingIncome",
  "totalDebt",
  "stockBasedCompensation",
  "depreciationAndAmortization",
  "capitalExpenditure",
]);

/** Whether a filing warning is about a line the bank model uses (shown) or one it does not (left out). */
export const bankWarning = (warning: { line?: string | null }): boolean => !warning.line || !NOT_USED_BY_BANKS.has(warning.line);

export const PEER_COLUMNS: SheetColumn[] = [
  { key: "price", label: "Price" },
  { key: "priceToTangibleBook", label: "P / TBV" },
  { key: "priceEarnings", label: "P / E" },
  { key: "priceToBook", label: "P / B" },
  { key: "dividendYield", label: "Yield" },
  { key: "rotce", label: "ROTCE" },
];

const PEER_FORMULA: Record<string, string> = {
  priceToTangibleBook: "Share price ÷ tangible book per share",
  priceEarnings: "Share price ÷ earnings per share (net income to common ÷ diluted shares)",
  priceToBook: "Share price ÷ book value per share",
  dividendYield: "Dividends declared per share ÷ share price",
  rotce: "Net income to common ÷ average tangible common equity, latest twelve months",
};
const PEER_KIND: Record<string, FigureKind> = { priceToTangibleBook: "multiple", priceEarnings: "multiple", priceToBook: "multiple", dividendYield: "percent", rotce: "percent" };
const PEER_DECIMALS: Record<string, number> = { priceToTangibleBook: 2, priceEarnings: 1, priceToBook: 2, dividendYield: 2, rotce: 1 };

/** The columns on a company's tangible book, labelled where its tangible book is one class's (CLASS_A_ONLY). */
const TANGIBLE_COLUMNS = new Set(["priceToTangibleBook", "rotce"]);

function peerCells(figures: Record<string, number | null>, price: number | null, priceSource: FigureSource, whose: string, ticker: string): SheetCell[] {
  const classA = CLASS_A_ONLY[ticker.toUpperCase()];
  return PEER_COLUMNS.map((column): SheetCell => {
    if (column.key === "price") return finite(price) ? { value: price, kind: "usdPerShare", source: priceSource } : { value: null, kind: "usdPerShare", source: { kind: "missing", reason: `No saved share price for ${whose}.` } };
    const value = figures[column.key];
    const formula = `${PEER_FORMULA[column.key]}, from ${whose}'s filings${column.key === "rotce" ? "" : " at the share price in this row"}.${classA && TANGIBLE_COLUMNS.has(column.key) ? ` ${classA}` : ""}`;
    return column.key === "rotce" ? derivedCell(value, PEER_KIND[column.key]!, formula, PEER_DECIMALS[column.key]) : modelCell(value, PEER_KIND[column.key]!, formula, PEER_DECIMALS[column.key]);
  });
}

/** The company's own row, each peer's, and the peers' median. */
export function peerTableRows(view: BankCompsView, results: BankResults, name: string, quote: MarketQuote | null): SheetRow[] {
  const ownFigures: Record<string, number | null> = { ...view.own, rotce: results.figures?.rotce.returnOnBook ?? null };
  const ownPrice: FigureSource = quote?.manual ? { kind: "input", basis: "The share price you entered in the bar at the top." } : quote ? { kind: "market", source: quote.source, asOf: quote.asOf } : { kind: "missing", reason: "No share price." };
  const rows: SheetRow[] = [
    { key: "own", label: `${name} (valued here)${tangibleBookComparable(results.ticker) ? "" : ": Class A only, P/TBV and ROTCE not comparable"}`, style: "total", logo: { ticker: results.ticker, name }, cells: peerCells(ownFigures, results.price, ownPrice, name, results.ticker) },
  ];
  for (const peer of view.peers) {
    const source: FigureSource = { kind: "market", source: "the app's saved prices", asOf: peer.priceAsOf ?? "" };
    const label = `${peer.name} (${peer.ticker})${tangibleBookComparable(peer.ticker) ? "" : ": Class A only, P/TBV and ROTCE not comparable"}`;
    rows.push({ key: peer.ticker, label, logo: { ticker: peer.ticker, name: peer.name }, cells: peerCells(peer.figures, peer.price, source, peer.ticker, peer.ticker) });
  }
  const counted = (id: string) => view.peers.filter((peer) => !TANGIBLE_COLUMNS.has(id) || tangibleBookComparable(peer.ticker));
  const med = (id: string): number | null => median(counted(id).map((peer) => peer.figures[id]).filter(finite));
  const aside = view.peers.filter((peer) => !tangibleBookComparable(peer.ticker)).map((peer) => peer.ticker);
  rows.push({
    key: "median",
    label: `Peers' median (${view.peers.length})`,
    style: "total",
    cells: PEER_COLUMNS.map((column) =>
      column.key === "price"
        ? null
        : modelCell(
            med(column.key),
            PEER_KIND[column.key]!,
            `The median of the ${counted(column.key).length} peers' ${PEER_FORMULA[column.key]!.split(" ÷ ")[0]!.toLowerCase()} figures above${TANGIBLE_COLUMNS.has(column.key) && aside.length ? `, without ${aside.join(", ")} (Class A only: not comparable)` : ""}.`,
            PEER_DECIMALS[column.key],
          ),
    ),
  });
  const ownTangible = tangibleBookComparable(results.ticker);
  rows.push({
    key: "gap",
    label: `${name} against the median`,
    style: "ratio",
    cells: PEER_COLUMNS.map((column) => {
      if (!MULTIPLE_COLUMNS.has(column.key)) return null;
      const label = column.label.replace(/\s/g, "");
      if (TANGIBLE_COLUMNS.has(column.key) && !ownTangible) return { value: null, kind: "percent", source: { kind: "missing", reason: `${CLASS_A_ONLY[results.ticker.toUpperCase()]!.split(".")[0]}: its ${label} is not set against the peers'.` } };
      const own = ownFigures[column.key];
      const mid = med(column.key);
      return modelCell(finite(own) && finite(mid) && mid > 0 ? own / mid - 1 : null, "percent", `${possessive(name)} own ${label} ÷ the peers' median ${label} − 1.`, 0);
    }),
  });
  return rows;
}

/** The multiples a company is set against its peers' median on: its own, the median, and the gap. */
const MULTIPLE_COLUMNS = new Set(["priceToTangibleBook", "priceEarnings", "priceToBook"]);

export interface AgainstPeers {
  id: "priceToTangibleBook" | "priceEarnings";
  label: string;
  own: number | null;
  median: number | null;
  count: number;
  /** Own ÷ median − 1. */
  gap: number | null;
  /** Why the company's own multiple is not set against the peers', where it is not (CLASS_A_ONLY). */
  aside: string | null;
}

/** The company's own P/TBV and P/E against its peers' medians, on the peers in use; P/TBV leaves out Class A only peers. */
export function againstPeers(results: BankResults, peers: { ticker: string; figures: Record<string, number | null> }[]): AgainstPeers[] {
  const own = figuresAtPrice(results.figures, results.price);
  return (
    [
      ["priceToTangibleBook", "P / TBV"],
      ["priceEarnings", "P / E"],
    ] as const
  ).map(([id, label]) => {
    const values = peers.filter((peer) => id !== "priceToTangibleBook" || tangibleBookComparable(peer.ticker)).map((peer) => peer.figures[id]).filter(finite);
    const mid = median(values);
    const aside = id === "priceToTangibleBook" && !tangibleBookComparable(results.ticker) ? CLASS_A_ONLY[results.ticker.toUpperCase()]!.split(".")[0]! : null;
    const value = own[id] ?? null;
    return { id, label, own: value, median: mid, count: values.length, gap: !aside && finite(value) && finite(mid) && mid > 0 ? value / mid - 1 : null, aside };
  });
}

export const IMPLIED_COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Mid" },
  { key: "high", label: "High" },
];

/** What the peers' multiples make the company worth: the regression line first, then each multiple's quartiles. */
export function compsImpliedRows(view: BankCompsView, results: BankResults): SheetRow[] {
  const f = results.figures;
  const rows: SheetRow[] = [];
  const line = view.line;
  if (line) {
    const basis = `The least-squares line of P/TBV on ROTCE through ${line.fit.points.length} peers (R² ${line.fit.rSquared.toFixed(2)}), at ${results.ticker}'s ROTCE of ${percent(line.x)}; low and high one standard error (${line.fit.residualStandardError.toFixed(2)}x) either side.`;
    rows.push(
      { key: "section-line", label: "P / TBV on the peers' ROTCE line" },
      { key: "lineMultiple", label: "P / TBV the line gives", cells: [modelCell(line.low, "multiple", basis, 2), modelCell(line.fitted, "multiple", basis, 2), modelCell(line.high, "multiple", basis, 2)] },
      {
        key: "lineValue",
        label: "Value per share",
        style: "total",
        cells: (["low", "mid", "high"] as const).map((end) => modelCell(line.perShare?.[end], "perShare", `P/TBV from the line × tangible book per share of ${perShare(f?.tangibleBookPerShare)}.`)),
      },
    );
  }
  const quartileRows = (id: keyof BankCompsView["ranges"], label: string, base: string): SheetRow[] => {
    const r = view.ranges[id];
    if (!r) return [];
    const small = r.statistics.count < SMALL_PEER_SET ? ` (only ${r.statistics.count} peers: high ${r.statistics.max.toFixed(2)}x, low ${r.statistics.min.toFixed(2)}x)` : "";
    const what = `the ${r.statistics.count} peers' ${label}${small}`;
    return [
      { key: `section-${id}`, label },
      {
        key: `${id}-multiple`,
        label: "Quartiles",
        cells: [modelCell(r.statistics.lowerQuartile, "multiple", `Lower quartile of ${what}.`, 2), modelCell(r.statistics.median, "multiple", `Median of ${what}.`, 2), modelCell(r.statistics.upperQuartile, "multiple", `Upper quartile of ${what}.`, 2)],
      },
      {
        key: `${id}-value`,
        label: "Value per share",
        style: "total",
        cells: [modelCell(r.low, "perShare", `Lower quartile × ${base} of ${perShare(r.base)}.`), modelCell(r.mid, "perShare", `Median × ${base} of ${perShare(r.base)}.`), modelCell(r.high, "perShare", `Upper quartile × ${base} of ${perShare(r.base)}.`)],
      },
    ];
  };
  rows.push(
    ...quartileRows("priceToTangibleBook", "P / TBV", "tangible book per share"),
    ...quartileRows("priceEarnings", "P / E", "earnings per share"),
    ...quartileRows("priceToBook", "P / B", "book value per share"),
  );
  return rows;
}

// ── Precedents ───────────────────────────────────────────────────────────────

/** The multiples a deal is read on come last, so a phone, which opens the table at its right edge, shows them first. */
export const DEAL_COLUMNS: SheetColumn[] = [
  { key: "announced", label: "Announced", text: true },
  { key: "acquirer", label: "Acquirer", text: true },
  { key: "equityValue", label: "Deal value" },
  { key: "coreDepositPremium", label: "Core deposit premium" },
  { key: "basis", label: "P / E on", text: true },
  { key: "priceEarnings", label: "P / E" },
  { key: "priceToTangibleBook", label: "P / TBV" },
];

/** How long an acquirer's name may run in the deal table on the page: past it, the name is cut at a word, with an ellipsis. */
export const ACQUIRER_LENGTH = 21;

/** A name cut short at a word boundary with an ellipsis, so every long name is cut the same way; the full name is in its source. */
export function shortName(name: string, max: number): string {
  if (name.length <= max) return name;
  const cut = name.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,.(&-]+$/, "")}…`;
}

const DEAL_METRIC: Record<string, { kind: FigureKind; decimals: number; label: string }> = {
  priceToTangibleBook: { kind: "multiple", decimals: 2, label: "Price to tangible book" },
  priceEarnings: { kind: "multiple", decimals: 1, label: "Price to earnings" },
  coreDepositPremium: { kind: "percent", decimals: 1, label: "Core deposit premium" },
};

/** The filing a deal's figures are read from, as the sources panel shows a filed figure, with the adviser's words. */
export function dealSource(deal: KindDeal, metric: string, override?: { tag: string; note: string }): FigureSource {
  // A quote of the aggregate equity value is the adviser's sum, not a multiple: it is not offered as one.
  const quote = deal.quotes.find((q) => q.metric === metric && q.metric !== "equityValue");
  const label = DEAL_METRIC[metric]?.label ?? metric;
  return {
    kind: "reported",
    tag: `proxy:${label}`,
    form: deal.filing.form,
    filed: deal.filing.filed,
    accession: deal.filing.accession,
    url: deal.filing.url,
    end: deal.announced,
    note: quote ? `is the financial adviser's figure in the merger filing, not an XBRL tag. The filing says: “${quote.words}”` : "is the financial adviser's figure in the merger filing, not an XBRL tag",
    ...override,
  };
}

/**
 * One row per bank deal, newest first, each figure opening the merger filing it is read from. The page passes a length
 * to cut long acquirers' names at; the workbook keeps them whole.
 */
export function dealRows(deals: KindDeal[], acquirerLength?: number): SheetRow[] {
  return [...deals]
    .filter((deal) => deal.kind === "bank")
    .sort((a, b) => b.announced.localeCompare(a.announced))
    .map((deal) => {
      const metric = (id: string): SheetCell => {
        const value = deal.multiples[id];
        const spec = DEAL_METRIC[id]!;
        return finite(value)
          ? { value, kind: spec.kind, decimals: spec.decimals, source: dealSource(deal, id) }
          : { value: null, kind: spec.kind, source: { kind: "missing", reason: `The adviser's analysis in the ${deal.filing.form} does not state a ${spec.label.toLowerCase()} for this deal.` } };
      };
      const basis = deal.basis?.priceEarnings;
      const equity: SheetCell = finite(deal.equityValue)
        ? deal.equityValueDerived
          ? { value: deal.equityValue / MILLION, kind: "millions", source: { kind: "derived", formula: `The per-share price in the ${deal.filing.form} × the target's shares, filed ${longDate(deal.filing.filed)}.` } }
          : { value: deal.equityValue / MILLION, kind: "millions", source: dealSource(deal, "equityValue", { tag: "proxy:Aggregate deal value", note: "is the aggregate value the merger filing states, not an XBRL tag" }) }
        : { value: null, kind: "millions", source: { kind: "missing", reason: `The ${deal.filing.form} states no aggregate deal value, and no per-share price and share count to derive one from.` } };
      return {
        key: deal.id,
        label: deal.target,
        logo: { ticker: deal.targetTicker ?? "", name: deal.target },
        cells: [
          { value: null, kind: "number", text: longDate(deal.announced), source: { kind: "entry", note: `Announced ${longDate(deal.announced)}, as the ${deal.filing.form} states.` } },
          {
            value: null,
            kind: "number",
            text: acquirerLength ? shortName(deal.acquirer, acquirerLength) : deal.acquirer,
            source: { kind: "entry", note: `Acquired by ${deal.acquirer}, as the ${deal.filing.form} states.` },
          },
          equity,
          metric("coreDepositPremium"),
          basis
            ? { value: null, kind: "number", text: basis === "ltm" ? "LTM" : "Forward", source: { kind: "entry", note: `The adviser's P/E is on ${basis === "ltm" ? "the last twelve months'" : "forward (estimated)"} earnings.` } }
            : null,
          metric("priceEarnings"),
          metric("priceToTangibleBook"),
        ],
      };
    });
}

/** The deals' P/TBV and P/E quartiles applied to the company, and the core deposit premiums' median. */
export function precedentImpliedRows(results: BankResults, deals: KindDeal[]): SheetRow[] {
  const p = results.precedents;
  const rows: SheetRow[] = [];
  const add = (id: "priceToTangibleBook" | "priceEarnings", label: string, base: string): void => {
    const r = p[id];
    if (!r) return;
    rows.push(
      { key: `section-${id}`, label: `Deal ${label}` },
      {
        key: `${id}-multiple`,
        label: "Quartiles",
        cells: [
          modelCell(r.statistics.lowerQuartile, "multiple", `Lower quartile of ${r.statistics.count} bank deals' ${label}.`, 2),
          modelCell(r.statistics.median, "multiple", `Median of ${r.statistics.count} bank deals' ${label}.`, 2),
          modelCell(r.statistics.upperQuartile, "multiple", `Upper quartile of ${r.statistics.count} bank deals' ${label}.`, 2),
        ],
      },
      {
        key: `${id}-value`,
        label: "Value per share",
        style: "total",
        cells: [modelCell(r.low, "perShare", `Lower quartile × ${base} of ${perShare(r.base)}.`), modelCell(r.mid, "perShare", `Median × ${base} of ${perShare(r.base)}.`), modelCell(r.high, "perShare", `Upper quartile × ${base} of ${perShare(r.base)}.`)],
      },
    );
  };
  add("priceToTangibleBook", "P / TBV", "tangible book per share");
  add("priceEarnings", "P / E", "earnings per share");
  const premiums = deals.filter((d) => d.kind === "bank").map((d) => d.multiples.coreDepositPremium).filter(finite);
  if (premiums.length) {
    rows.push(
      { key: "section-cdp", label: "Core deposit premium" },
      { key: "cdp", label: "Median of the deals that state one", cells: [null, modelCell(median(premiums), "percent", `Median of ${premiums.length} deals' core deposit premium: the price above tangible book, as a share of core deposits. Shown for reference; it is not applied.`, 1), null] },
    );
  }
  return rows;
}

// ── The value tab: excess return ─────────────────────────────────────────────

type SettingKey = "costOfEquity" | "startingReturn" | "terminalReturn" | "holdYears" | "fadeEndYear" | "growth" | "terminalGrowth" | "capitalTarget";

const SETTING_LABEL: Record<SettingKey, string> = {
  costOfEquity: "Cost of equity",
  startingReturn: "Starting ROTCE",
  terminalReturn: "Terminal ROTCE",
  holdYears: "Years at the starting ROTCE",
  fadeEndYear: "Year the fade ends",
  growth: "Tangible book growth",
  terminalGrowth: "Terminal growth",
  capitalTarget: "CET1 target",
};

/** The excess return's settings, each editable, each with the note on why it starts where it does. */
export function assumptionRows(settings: BankSettings, defaults: BankSettings, fieldNotes: Record<string, string>, edit: BankEdit | undefined, own: OwnRotce | null = null): SheetRow[] {
  const basis = (key: SettingKey, fallback: string): string => {
    const note = fieldNotes[key] ?? fieldNotes[key === "holdYears" ? "fadeEndYear" : key === "terminalGrowth" ? "fadeEndYear" : key];
    const changed = settings[key] !== defaults[key];
    return `${note ?? fallback}${changed ? ` You have changed it from the starting ${key === "holdYears" || key === "fadeEndYear" ? defaults[key] : percent(defaults[key] as number, 2)}.` : ""}`;
  };
  const set = (key: SettingKey) => (value: number) => edit?.((current) => {
    if (key === "holdYears") return { ...current, holdYears: Math.min(Math.round(value), current.fadeEndYear) };
    if (key === "fadeEndYear") {
      const end = Math.max(1, Math.round(value));
      return { ...current, fadeEndYear: end, holdYears: Math.min(current.holdYears, end) };
    }
    return { ...current, [key]: value };
  });
  const row = (key: SettingKey, kind: FigureKind, range: { min?: number; max?: number; rangeNote?: string; decimals?: number }, fallback: string, style?: SheetRow["style"]): SheetRow => ({
    key,
    label: SETTING_LABEL[key],
    style,
    cells: [inputCell(settings[key] as number | null, kind, basis(key, fallback), edit ? set(key) : undefined, range)],
  });
  const rows: SheetRow[] = [
    { key: "section-return", label: "Return on tangible equity" },
    row("costOfEquity", "percent", { min: settings.terminalGrowth + 0.005, max: 0.25, decimals: 2, rangeNote: `it must stay above terminal growth, ${percent(settings.terminalGrowth, 2)}` }, "CAPM on the peers' levered beta."),
    own
      ? {
          key: "startingReturn",
          label: `${SETTING_LABEL.startingReturn} (${own.label}: ${percent(own.value)})`,
          cells: [inputCell(settings.startingReturn, "percent", `${own.reason} ${basis("startingReturn", "Measured from the filings.")}`, edit ? set("startingReturn") : undefined, { min: -0.5, max: 1, decimals: 1 })],
        }
      : row("startingReturn", "percent", { min: -0.5, max: 1, decimals: 1 }, "Measured from the filings."),
    row("terminalReturn", "percent", { min: -0.2, max: 0.6, decimals: 1 }, "The return the bank settles at."),
    row("holdYears", "number", { min: 0, max: settings.fadeEndYear, rangeNote: `it cannot pass the year the fade ends, ${settings.fadeEndYear}` }, "Years 1 to 5 at the starting return."),
    row("fadeEndYear", "number", { min: 1, max: 30 }, "A straight fade to the terminal return by year 10."),
    { key: "section-growth", label: "Growth" },
    row("growth", "percent", { min: -0.1, max: 0.2, decimals: 1 }, "Tangible book grows with risk-weighted assets."),
    row("terminalGrowth", "percent", { min: -0.02, max: Math.min(0.06, settings.costOfEquity - 0.005), decimals: 1, rangeNote: `it must stay below the cost of equity, ${percent(settings.costOfEquity, 2)}` }, "The app's terminal growth."),
    { key: "section-capital", label: "Capital" },
  ];
  rows.push(
    settings.capitalTarget === null
      ? { key: "capitalTarget", label: SETTING_LABEL.capitalTarget, cells: [{ value: null, kind: "percent", source: { kind: "missing", reason: fieldNotes.capitalTarget ?? "No CET1 ratio is filed: there is no capital target." } }] }
      : row("capitalTarget", "percent", { min: 0.045, max: 0.3, decimals: 2 }, "The CET1 ratio the payout holds."),
  );
  return rows;
}

export const SUMMARY_COLUMN: SheetColumn[] = [{ key: "value", label: "Value" }];

/** From tangible book to value per share, with the dividend discount on the same forecast beside it. */
/** What tangible common equity is here: one sentence, shown where the value and the capital rest on it. */
export const TCE_DEFINITION = "Tangible common equity deducts goodwill and other intangibles in full, without adding back the deferred tax liability on them that some banks' own figures add back.";

export function excessSummaryRows(results: BankResults, quote: MarketQuote | null): SheetRow[] {
  const er = results.excessReturn;
  if (!er.ok) return [];
  const m = (value: number) => value / MILLION;
  const rows: SheetRow[] = [
    { key: "book", label: "Tangible common equity held at the target", cells: [modelCell(m(er.inputs.book), "millions", `Tangible common equity − CET1 above the target (where added). ${TCE_DEFINITION}`, 0)] },
    { key: "excessCapital", label: "Plus CET1 above the target, at face", style: "indent", cells: [modelCell(m(er.inputs.excessCapital), "millions", "CET1 capital − target ratio × risk-weighted assets; valued once, today. Zero where it is not added.", 0)] },
    {
      key: "explicit",
      label: `Plus present value of excess returns, years 1 to ${er.inputs.fadeEndYear}`,
      style: "indent",
      cells: [modelCell(m(er.presentValueOfExcessReturns), "millions", "The sum of each year's (ROTCE − cost of equity) × opening tangible book, discounted at the cost of equity. See the build-up below.", 0)],
    },
    {
      key: "terminal",
      label: "Plus present value of the terminal excess",
      style: "indent",
      cells: [
        modelCell(
          m(er.terminal.presentValueOfExcess),
          "millions",
          `(Justified multiple ${multiple(er.terminal.multipleOfBook, 2)} − 1) × tangible book at year ${er.inputs.fadeEndYear}, discounted. The multiple is (terminal ROTCE − growth) ÷ (cost of equity − growth).`,
          0,
        ),
      ],
    },
    {
      key: "equityValue",
      label: "Equity value",
      style: "total",
      cells: [
        modelCell(
          m(er.equityValue),
          "millions",
          "Tangible book held + excess capital + present value of the excess returns + present value of the terminal excess.",
          0,
          tape(
            term("Tangible book held", m(er.inputs.book), "millions", "model"),
            term("Excess capital", m(er.inputs.excessCapital), "millions", "model", "+"),
            term("Excess returns, years 1 to 10", m(er.presentValueOfExcessReturns), "millions", "model", "+"),
            term("Terminal excess", m(er.terminal.presentValueOfExcess), "millions", "model", "+"),
          ),
        ),
      ],
    },
    { key: "shares", label: "Shares outstanding (millions)", cells: [finite(er.inputs.shares) ? { value: er.inputs.shares / MILLION, kind: "shares", source: { kind: "derived", formula: "Common shares outstanding at the period end, from the cover page or the balance sheet." } } : derivedCell(null, "shares", "", undefined, undefined, "No share count is filed for the latest period: the value cannot be put per share.")] },
    {
      key: "perShare",
      label: "Value per share",
      style: "total",
      cells: [modelCell(er.perShare, "perShare", "Equity value ÷ shares outstanding.", undefined, tape(term("Equity value, millions", m(er.equityValue), "millions", "model"), term("Shares, millions", finite(er.inputs.shares) ? er.inputs.shares / MILLION : null, "shares", "derived", "÷")))],
    },
    { key: "multipleOfBook", label: "Value to tangible book", style: "ratio", cells: [modelCell(er.multipleOfBook, "multiple", "Equity value ÷ tangible common equity held today (book + excess capital).", 2)] },
    { key: "ddm", label: "Cross-check: dividend discount per share", cells: [modelCell(er.dividendDiscount.perShare, "perShare", "Excess capital + present value of each year's distributions + present value of the terminal equity, ÷ shares. On clean-surplus book it equals the excess return.")] },
  ];
  if (quote && finite(results.price) && finite(er.perShare)) {
    rows.push(
      { key: "price", label: "Share price", cells: [marketCell(results.price, quote)] },
      { key: "againstPrice", label: "Value against the price", style: "ratio", cells: [modelCell(er.perShare / results.price - 1, "percent", "Value per share ÷ share price − 1.", 1)] },
    );
  }
  return rows;
}

/** The forecast year by year: the return, the earnings, what is kept and paid out, and the excess over the cost of equity. */
export function buildUpTable(results: BankResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const er = results.excessReturn;
  if (!er.ok) return { columns: [], rows: [] };
  const f = results.figures;
  const startsAt = f?.latest.isLtm ? f.latest.date : null;
  const lastFy = f?.periods.at(-1)?.fiscalYear ?? 0;
  const columns: SheetColumn[] = [...er.years.map((y, i) => ({ key: `y${y.year}`, label: projectionYearLabel(i, lastFy, startsAt), projected: true })), { key: "terminal", label: "Terminal", projected: true }];
  const m = (value: number) => value / MILLION;
  const yearRow = (key: string, label: string, pick: (y: ExcessReturnYear) => number, kind: FigureKind, formula: string, style?: SheetRow["style"], decimals?: number): SheetRow => ({
    key,
    label,
    style,
    cells: [...er.years.map((y) => modelCell(kind === "millions" ? m(pick(y)) : pick(y), kind, formula, decimals ?? (kind === "millions" ? 0 : undefined))), null],
  });
  const t = er.terminal;
  return {
    columns,
    rows: [
      yearRow("openingBook", "Opening tangible book", (y) => y.openingBook, "millions", "Last year's closing tangible book; year 1 opens on tangible book held at the target."),
      yearRow("rotce", "ROTCE", (y) => y.returnOnBook, "percent", "The starting ROTCE through the hold, then a straight fade to the terminal ROTCE.", "ratio", 1),
      yearRow("earnings", "Earnings to common", (y) => y.earnings, "millions", "ROTCE × opening tangible book."),
      yearRow("retained", "Kept to grow the book", (y) => y.retained, "millions", "Growth × opening tangible book: what a constant CET1 ratio needs.", "indent"),
      yearRow("distributions", "Paid out: dividends and buybacks", (y) => y.distributions, "millions", "Earnings − what is kept.", "indent"),
      { ...yearRow("closingBook", "Closing tangible book", (y) => y.closingBook, "millions", "Opening tangible book + what is kept."), cells: [...er.years.map((y) => modelCell(m(y.closingBook), "millions", "Opening tangible book + what is kept.", 0)), modelCell(m(t.book), "millions", `Tangible book at the end of year ${er.inputs.fadeEndYear}.`, 0)] },
      yearRow("charge", "Cost of equity on the book", (y) => er.inputs.costOfEquity * y.openingBook, "millions", "Cost of equity × opening tangible book: what owners require."),
      {
        key: "excessReturn",
        label: "Excess return",
        style: "total",
        cells: [...er.years.map((y) => modelCell(m(y.excessReturn), "millions", "(ROTCE − cost of equity) × opening tangible book.", 0)), modelCell(m(t.excessValue), "millions", `(Justified multiple ${multiple(t.multipleOfBook, 2)} − 1) × closing tangible book: the terminal excess, at year ${er.inputs.fadeEndYear}.`, 0)],
      },
      { ...yearRow("discount", "Discount factor", (y) => y.discountFactor, "number", "1 ÷ (1 + cost of equity) ^ year.", "ratio", 3), cells: [...er.years.map((y) => modelCell(y.discountFactor, "number", "1 ÷ (1 + cost of equity) ^ year.", 3)), modelCell(er.years.at(-1)!.discountFactor, "number", `The last year's factor: the terminal value is at the end of year ${er.inputs.fadeEndYear}.`, 3)] },
      {
        key: "pvExcess",
        label: "Present value of the excess",
        style: "total",
        cells: [...er.years.map((y) => modelCell(m(y.presentValueOfExcessReturn), "millions", "Excess return × discount factor.", 0)), modelCell(m(t.presentValueOfExcess), "millions", "Terminal excess × the last year's discount factor.", 0)],
      },
      {
        key: "pvDistributions",
        label: "Present value of the payout (cross-check)",
        cells: [...er.years.map((y) => modelCell(m(y.presentValueOfDistributions), "millions", "Distributions × discount factor: the dividend discount's terms.", 0)), modelCell(m(t.presentValueOfEquity), "millions", "Terminal equity (justified multiple × closing book) × the last year's discount factor.", 0)],
      },
    ],
  };
}

/**
 * The build-up's columns a phone shows: the first year, the last year at the starting ROTCE, the year the fade ends and
 * the terminal value, so the table is no wider than an operating company's five-year DCF table at 390 wide.
 */
export function phoneBuildUpKeys(results: BankResults): string[] {
  const er = results.excessReturn;
  if (!er.ok) return [];
  const years = [...new Set([1, Math.min(er.inputs.holdYears, er.years.length), er.years.length])].filter((year) => year >= 1);
  return [...years.map((year) => `y${er.years[year - 1]!.year}`), "terminal"];
}

/** A table cut to some of its columns, in their order, the rows' cells with them. */
export function withColumns(table: { columns: SheetColumn[]; rows: SheetRow[] }, keys: string[]): { columns: SheetColumn[]; rows: SheetRow[] } {
  const keep = table.columns.map((column, i) => (keys.includes(column.key) ? i : -1)).filter((i) => i >= 0);
  return { columns: keep.map((i) => table.columns[i]!), rows: table.rows.map((row) => (row.cells ? { ...row, cells: keep.map((i) => row.cells![i] ?? null) } : row)) };
}

/** Value per share by cost of equity (rows) and terminal ROTCE (columns); the centre is the value in use. */
export function gridTable(results: BankResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const grid = results.grid;
  if (!grid) return { columns: [], rows: [] };
  const midRow = Math.floor(grid.costsOfEquity.length / 2);
  const midColumn = Math.floor(grid.terminalReturns.length / 2);
  return {
    columns: grid.terminalReturns.map((value, i) => ({ key: `c${i}`, label: `ROTCE ${percent(value, 1)}`, base: i === midColumn })),
    rows: grid.costsOfEquity.map((coe, r) => ({
      key: `r${r}`,
      label: `Cost of equity ${percent(coe, 2)}`,
      style: r === midRow ? "total" : undefined,
      cells: grid.perShare[r]!.map((value, c) => ({
        ...modelCell(value, "perShare", `Value per share at ${withArticle(percent(coe, 2))} cost of equity and ${withArticle(percent(grid.terminalReturns[c], 1))} terminal ROTCE, the other settings unchanged.`),
        base: r === midRow && c === midColumn,
      })),
    })),
  };
}

/** What the price implies: the flat ROTCE at which the excess return equals the market value, against the settings. */
export function impliedRows(results: BankResults, quote: MarketQuote | null): SheetRow[] {
  if (!quote || !results.excessReturn.ok) return [];
  const s = results.settings;
  const implied = results.impliedRotce;
  return [
    { key: "price", label: "Share price", cells: [marketCell(results.price, quote), null] },
    { key: "marketValue", label: "Equity market value ($ millions)", cells: [modelCell(finite(results.marketValue) ? results.marketValue / MILLION : null, "millions", "Share price × shares outstanding.", 0), null] },
    {
      key: "impliedRotce",
      label: "ROTCE the price implies, held flat",
      style: "total",
      cells: [
        modelCell(implied, "percent", `The ROTCE, the same in every year and after, at which the excess return on these settings equals the market value, at ${withArticle(percent(s.costOfEquity, 2))} cost of equity.`, 1),
        { value: null, kind: "number", display: "Implied", source: { kind: "entry", note: "Solved from the share price: the value is linear in a flat ROTCE, so two evaluations give it exactly." } },
      ],
    },
    {
      key: "starting",
      label: "Starting ROTCE in use",
      cells: [inputCell(s.startingReturn, "percent", "A setting above.", undefined, { decimals: 1 }), modelCell(finite(implied) ? s.startingReturn - implied : null, "percent", "Starting ROTCE − the ROTCE the price implies: above zero, the settings ask more of the bank than the price does.", 1)],
    },
    {
      key: "terminal",
      label: "Terminal ROTCE in use",
      cells: [inputCell(s.terminalReturn, "percent", "A setting above.", undefined, { decimals: 1 }), modelCell(finite(implied) ? s.terminalReturn - implied : null, "percent", "Terminal ROTCE − the ROTCE the price implies.", 1)],
    },
    { key: "measured", label: "ROTCE as filed, on all tangible common equity", cells: [derivedCell(results.figures?.rotce.returnOnBook, "percent", "Net income to common ÷ average tangible common equity.", 1), null] },
  ];
}

export const IMPLIED_PRICE_COLUMNS: SheetColumn[] = [
  { key: "value", label: "Figure" },
  { key: "gap", label: "Against implied" },
];

// ── The fourth tab: capital ──────────────────────────────────────────────────

/** CET1 against the target and the requirement, and what sits above the target. */
export function capitalRows(results: BankResults, company: CompanyFinancials): SheetRow[] {
  const f = results.figures;
  const s = latestStatement(company);
  const pos = results.capital.position;
  const m = (value: number | null | undefined) => (finite(value) ? value / MILLION : null);
  if (!f || !s) return [];
  return [
    { key: "cet1Capital", label: "CET1 capital", cells: [lineCell(company, s.cet1Capital, "millions", "CET1 capital is not tagged in this bank's filings.")] },
    { key: "rwa", label: "Risk-weighted assets", cells: [lineCell(company, s.riskWeightedAssets, "millions", "Risk-weighted assets are not tagged in this bank's filings.")] },
    {
      key: "ratio",
      label: "CET1 ratio",
      style: "total",
      cells: [s.cet1Capital && s.riskWeightedAssets ? derivedCell(f.cet1Ratio, "percent", "CET1 capital ÷ risk-weighted assets.", 2) : lineCell(company, s.cet1Ratio, "percent", "No CET1 ratio is filed.")],
    },
    { key: "required", label: "Required (minimum and buffers)", style: "ratio", cells: [lineCell(company, s.requiredCet1Ratio, "percent", "The regulator's requirement for this bank is not tagged in its filings.")] },
    {
      key: "target",
      label: "Target the payout holds",
      style: "ratio",
      cells: [finite(results.settings.capitalTarget) ? { value: results.settings.capitalTarget, kind: "percent", decimals: 2, source: { kind: "input", basis: "A setting on the Excess return tab." } } : derivedCell(null, "percent", "", 2, undefined, "No CET1 ratio is filed, so there is no capital target.")],
    },
    { key: "atTarget", label: "CET1 the target needs", cells: [modelCell(m(pos?.required), "millions", "Target ratio × risk-weighted assets.", 0)] },
    {
      key: "excess",
      label: "CET1 above the target",
      style: "total",
      cells: [modelCell(m(pos?.excess), "millions", "CET1 capital − target ratio × risk-weighted assets; negative for a shortfall.", 0, tape(term("CET1 capital", m(pos?.held), "millions", "reported"), term("CET1 the target needs", m(pos?.required), "millions", "model", "−")))],
    },
    { key: "excessPerShare", label: "Per share, in the value", cells: [modelCell(results.capital.excessPerShare, "perShare", results.settings.addExcessCapital ? "CET1 above the target ÷ shares: added to the excess return at face." : "Zero: excess capital is not added to the value (a setting on the Excess return tab).")] },
  ];
}

/** Each fiscal year's CET1 ratio and the rule that sets the target from them. */
export function cet1HistoryTable(results: BankResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const f = results.figures;
  if (!f) return { columns: [], rows: [] };
  const years = f.cet1Years;
  const rule = results.capital.rule;
  return {
    columns: years.map((y) => ({ key: `fy${y.fiscalYear}`, label: `FY${y.fiscalYear}` })),
    rows: [
      { key: "ratio", label: "CET1 ratio", cells: years.map((y) => derivedCell(y.ratio, "percent", "CET1 capital ÷ risk-weighted assets at the year end, or the ratio as filed.", 2, undefined, `No CET1 ratio is filed for FY${y.fiscalYear}.`)) },
      ...(rule
        ? [
            {
              key: "ownAverage",
              label: `Own ${rule.ratios.length}-year average`,
              style: "ratio" as const,
              cells: years.map((_, i) => (i === years.length - 1 ? modelCell(rule.ownAverage, "percent", `The average of the last ${rule.ratios.length} fiscal years' CET1 ratios: shown beside the target, not used to set it.`, 2) : null)),
            },
            ...(rule.required !== null
              ? [
                  {
                    key: "required",
                    label: "Required by the regulator",
                    style: "ratio" as const,
                    cells: years.map((_, i) =>
                      i === years.length - 1 ? modelCell(rule.required, "percent", `The minimum plus the stress capital buffer and any G-SIB surcharge, ${f.requiredCet1Source ?? "from the filings"}.`, 2) : null,
                    ),
                  },
                ]
              : []),
            {
              key: "ruleTarget",
              label: "Target by the rule",
              style: "total" as const,
              cells: years.map((_, i) =>
                i !== years.length - 1
                  ? null
                  : rule.setBy === "leverage"
                    ? derivedCell(null, "percent", "", 2, undefined, "No target: leverage, not CET1, is this broker's binding capital limit, so no excess is added and the value is on all tangible common equity.")
                    : modelCell(
                        rule.target,
                        "percent",
                        rule.setBy === "required"
                          ? `The requirement (${percent(rule.required, 2)}: minimum + stress capital buffer + any G-SIB surcharge) + a ${percent(rule.buffer, 1)} buffer, never below ${percent(rule.floor, 0)}. The own average is shown, not used.`
                          : `The ${percent(rule.floor, 0)} floor${rule.required !== null ? `: the requirement (${percent(rule.required, 2)}) + a ${percent(rule.buffer, 1)} buffer is below it` : ": no requirement is tagged or stated in the filings"}. The own average is shown, not used.`,
                        2,
                      ),
              ),
            },
          ]
        : []),
    ],
  };
}

/** What the coming year could return: excess today, next year's earnings beyond growth, less dividends. */
export function payoutRows(results: BankResults): SheetRow[] {
  const p = results.capital.payout;
  if (!p) return [];
  const m = (value: number) => value / MILLION;
  return [
    { key: "excessToday", label: "CET1 above the target today", cells: [modelCell(m(p.excessToday), "millions", "CET1 above the target, where positive; a shortfall is not paid out.", 0)] },
    { key: "distributable", label: "Plus next year's earnings beyond growth", style: "indent", cells: [modelCell(m(p.distributableNextYear), "millions", "Year 1's earnings − what growth at the target needs: the excess return's year-1 payout.", 0)] },
    { key: "dividends", label: "Less dividends at today's rate", style: "indent", cells: [modelCell(-m(p.dividends), "millions", "Dividends declared per share × shares outstanding.", 0)] },
    { key: "buybacks", label: "Buyback capacity, next year", style: "total", cells: [modelCell(m(p.buybacks), "millions", "Excess today + distributable next year − dividends, floored at zero.", 0)] },
    { key: "share", label: "As a share of market value", style: "ratio", cells: [modelCell(p.shareOfMarketValue, "percent", "Buyback capacity ÷ equity market value.", 1)] },
    { key: "retired", label: "Shares it would retire (millions)", cells: [modelCell(finite(p.sharesRetired) ? p.sharesRetired / MILLION : null, "shares", "Buyback capacity ÷ share price.")] },
  ];
}

/** Net charge-offs over average loans each fiscal year, the peak of the last five marked. */
export function chargeOffTable(results: BankResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const h = results.stress.history;
  if (!h.rates.length) return { columns: [], rows: [] };
  const columns = h.rates.map((r) => ({ key: `fy${r.fiscalYear}`, label: `FY${r.fiscalYear}`, base: h.peak?.fiscalYear === r.fiscalYear }));
  return {
    columns,
    rows: [
      { key: "nco", label: "Net charge-offs", cells: h.rates.map((r) => modelCell(r.netChargeOffs / MILLION, "millions", "Net charge-offs for the fiscal year, as filed.", 0)) },
      { key: "loans", label: "Average loans", cells: h.rates.map((r) => modelCell(r.averageLoans / MILLION, "millions", r.basis === "average" ? "(Opening + closing loans) ÷ 2." : "Closing loans: the opening is not filed.", 0)) },
      {
        key: "rate",
        label: "Net charge-off rate",
        style: "total",
        // The peak year's column is set heavier (600), not reversed: reversal is kept for the cell that is the answer.
        cells: h.rates.map((r) => derivedCell(r.rate, "percent", `Net charge-offs ÷ average loans.${h.peak?.fiscalYear === r.fiscalYear ? " The highest of these years: the stress is run at a multiple of it." : ""}`, 2)),
      },
    ],
  };
}

/** One year at 1x, 2x and 3x the peak charge-off rate: what it takes from earnings and from CET1. Never from the value. */
export function stressTable(results: BankResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const cases = results.stress.cases;
  if (!cases.length) return { columns: [], rows: [] };
  const peak = results.stress.history.peak;
  const m = (value: number) => value / MILLION;
  const columns = cases.map((c) => ({ key: `x${c.multiple}`, label: `${c.multiple}x peak` }));
  const each = (key: string, label: string, pick: (c: (typeof cases)[number]) => number | null, kind: FigureKind, formula: string, style?: SheetRow["style"], decimals?: number): SheetRow => ({
    key,
    label,
    style,
    cells: cases.map((c) => modelCell(pick(c), kind, formula, decimals)),
  });
  const verdict = (key: string, label: string, pick: (c: (typeof cases)[number]) => boolean | null, what: string): SheetRow => ({
    key,
    label,
    cells: cases.map((c) => {
      const ok = pick(c);
      return ok === null
        ? { value: null, kind: "number" as const, source: { kind: "missing" as const, reason: `No ${what} to compare with.` } }
        : { value: null, kind: "number" as const, display: ok ? "Yes" : "No", source: { kind: "model" as const, formula: `CET1 ratio after the stress ${ok ? "at or above" : "below"} the ${what}.` } };
    }),
  });
  return {
    columns,
    rows: [
      each("rate", "Charge-off rate", (c) => c.chargeOffRate, "percent", `Multiple × the peak rate of ${percent(peak?.rate, 2)} (FY${peak?.fiscalYear ?? ""}).`, undefined, 2),
      each("cost", "Credit cost of a year at that rate", (c) => m(c.creditCost), "millions", "Rate × loans today.", undefined, 0),
      each("additional", "Above the latest provision, before tax", (c) => m(c.additionalBeforeTax), "millions", "Credit cost − the provision already taken over the last twelve months, floored at zero.", "indent", 0),
      each("afterTax", "After tax", (c) => m(c.additionalAfterTax), "millions", `Before tax × (1 − ${percent(results.stress.taxRate, 1)}); ${lower(results.stress.taxRateBasis)}.`, "indent", 0),
      { key: "section-earnings", label: "Earnings" },
      each("netIncome", "Net income to common after the stress", (c) => m(c.netIncomeToCommon), "millions", "Net income to common − the after-tax cost.", "total", 0),
      each("earningsChange", "Change in earnings", (c) => c.earningsChange, "percent", "− After-tax cost ÷ net income to common.", "ratio", 1),
      { key: "section-capital", label: "CET1" },
      each("cet1After", "CET1 ratio after", (c) => c.cet1RatioAfter, "percent", "(CET1 capital − after-tax cost) ÷ risk-weighted assets, held.", "total", 2),
      each("cet1Change", "Change, points", (c) => (c.cet1RatioChange !== null ? c.cet1RatioChange * 100 : null), "number", "CET1 ratio after − CET1 ratio today, in percentage points.", "ratio", 2),
      verdict("aboveTarget", "Still at or above the target", (c) => c.aboveTarget, "target"),
      verdict("aboveRequired", "Still at or above the requirement", (c) => c.aboveRequired, "requirement"),
    ],
  };
}

// ── Memo ─────────────────────────────────────────────────────────────────────

export const MEMO_COLUMN: SheetColumn[] = [{ key: "value", label: "Figure" }];

/**
 * The longest fact the figure column holds: "$241.57 ($203.96 to $292.88)" fits beside its label on a 390px phone.
 * A longer fact is a sentence (ROTCE by year, a CET1 ratio against its target), and a sentence is not set in a table.
 */
export const MEMO_FIGURE_LENGTH = 30;

/** A memo fact with its place: keyed by its group and its index in that group, as the table's rows are. */
export interface MemoFactAt {
  key: string;
  group: string;
  label: string;
  value: string;
  source: FigureSource;
}

/** A fact that is a figure (it starts with one and is short), as against a sentence given in words. */
export const isMemoFigure = (fact: KindMemoFact): boolean => fact.value.length <= MEMO_FIGURE_LENGTH && /^[-−($\d]/.test(fact.value);

/** Each fact keyed by its group and its index in the group, with its source; a fact with no source is a setting or an entry. */
function memoFactsAt(facts: KindMemoFact[]): MemoFactAt[] {
  const seen = new Map<string, number>();
  return facts.map((fact) => {
    const i = seen.get(fact.group) ?? 0;
    seen.set(fact.group, i + 1);
    const source: FigureSource =
      fact.source ?? (fact.group === "Assumptions" ? { kind: "input", basis: `${fact.label}: a setting on the Excess return tab.` } : { kind: "entry", note: `${fact.label}, as the model states it.` });
    return { key: `${fact.group}-${i}`, group: fact.group, label: fact.label, value: fact.value, source };
  });
}

/** The spec's memo facts that are figures, a band for each group in the order they first appear. */
export function memoRows(facts: KindMemoFact[]): SheetRow[] {
  const placed = memoFactsAt(facts).filter((_, i) => isMemoFigure(facts[i]!));
  const groups: string[] = [];
  for (const fact of placed) if (!groups.includes(fact.group)) groups.push(fact.group);
  const rows: SheetRow[] = [];
  for (const group of groups) {
    rows.push({ key: `band-${group}`, label: group });
    for (const fact of placed.filter((f) => f.group === group)) rows.push({ key: fact.key, label: fact.label, cells: [{ value: null, kind: "number", display: fact.value, source: fact.source }] });
  }
  return rows;
}

/** The facts that are sentences, in the order given: set left as words beneath the table, each opening its source. */
export function memoWords(facts: KindMemoFact[]): MemoFactAt[] {
  return memoFactsAt(facts).filter((_, i) => !isMemoFigure(facts[i]!));
}

/** For the regression chart: the line across the points' span, and the company's own point. */
export function regressionGeometry(view: BankCompsView): {
  points: PeerPoint[];
  line: { x1: number; y1: number; x2: number; y2: number } | null;
  own: { x: number; actual: number | null; fitted: number } | null;
  xRange: [number, number];
  yRange: [number, number];
} {
  const points = view.points;
  const line = view.line;
  const xs = [...points.map((p) => p.x), ...(line ? [line.x] : [])];
  const ys = [...points.map((p) => p.y), ...(line ? [line.fitted, ...(finite(line.actual) ? [line.actual] : [])] : [])];
  if (!xs.length) return { points, line: null, own: null, xRange: [0, 0.3], yRange: [0, 3] };
  const pad = (lo: number, hi: number, by: number): [number, number] => {
    const span = hi - lo || Math.abs(hi) || 1;
    return [lo - span * by, hi + span * by];
  };
  const [x0, x1] = pad(Math.min(...xs), Math.max(...xs), 0.12);
  const [y0, y1] = pad(Math.min(0, ...ys), Math.max(...ys), 0.08);
  return {
    points,
    line: line ? { x1: x0, y1: line.fit.intercept + line.fit.slope * x0, x2: x1, y2: line.fit.intercept + line.fit.slope * x1 } : null,
    own: line ? { x: line.x, actual: finite(line.actual) ? line.actual : null, fitted: line.fitted } : null,
    xRange: [x0, x1],
    yRange: [Math.max(0, y0), y1],
  };
}
