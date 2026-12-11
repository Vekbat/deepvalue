// =============================================================================
// THE INSURER VIEWS' TABLES: LINES, KEY FIGURES, COMPS, DEALS AND THE MEMO
// Turns an insurer's results (workspace/kinds/insurer.ts) into the rows the
// Overview, Financials, Comps, Precedents and Memo views show. The comparables
// are the spec's own, on the peer set in use (KindProvider applies the
// reader's peer edits to the context): nothing is valued twice. Every cell
// carries its source. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import { median, type PeerPoint } from "@/engines/equity";
import {
  andList,
  combinedRatioApplies,
  combinedRatioAppliesTo,
  dealsCounted,
  insurerDeal,
  savedFrom,
  statedRatioSource,
  type InsurerDealFamily,
  type InsurerFamily,
  type InsurerResults,
} from "@/workspace/kinds/insurer";
import type { KindCheck, KindMemoFact, KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, multiple, percent, perShare, type FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { periodLabel, type StatementLines, type StatementName } from "@/workspace/tables/statements";
import { tape, term } from "@/workspace/terms";
import {
  BASIS_WORDS,
  CAPITAL_WORDS,
  capitalKind,
  derivedCell,
  finite,
  insurerBlock,
  latestStatement,
  lineCell,
  m,
  marketCell,
  MILLION,
  modelCell,
  priceSource,
  ratioOf,
  amountOf,
  wordsCell,
  type InsurerStatement,
  type Scale,
} from "./cells";

// ── The insurer lines ────────────────────────────────────────────────────────

type LineKey = Exclude<keyof InsurerStatement, "date" | "period" | "fiscalYear">;

interface LineSpec {
  key: LineKey;
  label: string;
  /** The label for a life insurer, where it differs. */
  lifeLabel?: string;
  scale?: Scale;
  style?: SheetRow["style"];
  /** Shown only where the combined ratio is the measure of underwriting. */
  pcOnly?: boolean;
}

/** The insurer lines (data/sector/insurer.ts) in the order an insurance analyst reads them. */
export const INSURER_LINE_SECTIONS: { section: string; lines: LineSpec[] }[] = [
  {
    section: "Underwriting",
    lines: [
      { key: "premiumsEarned", label: "Premiums earned" },
      { key: "claimsIncurred", label: "Losses and loss adjustment expenses", lifeLabel: "Policyholder benefits and claims" },
      { key: "acquisitionCosts", label: "Acquisition costs" },
      { key: "otherUnderwritingExpense", label: "Other underwriting expense" },
      { key: "underwritingExpenses", label: "Total underwriting expense", style: "indent" },
      { key: "priorYearDevelopment", label: "Prior-year reserve development (adverse +)" },
      { key: "combinedRatio", label: "Combined ratio, whole company, as tagged or derived", scale: "percent", pcOnly: true },
    ],
  },
  {
    section: "Investments and earnings",
    lines: [
      { key: "netInvestmentIncome", label: "Net investment income" },
      { key: "realizedGains", label: "Net investment gains (losses) in net income" },
      { key: "netIncomeToCommon", label: "Net income to common", style: "total" },
      { key: "discontinuedOperations", label: "Of which discontinued operations", style: "indent" },
      { key: "dividendsDeclaredPerShare", label: "Dividends declared per share ($)", scale: "perShare" },
    ],
  },
  {
    section: "Balance sheet",
    lines: [
      { key: "investments", label: "Total investments" },
      { key: "reserves", label: "Reserves for losses and loss adjustment expenses", lifeLabel: "Future policy benefits and claim reserves" },
      { key: "separateAccountAssets", label: "Separate account assets" },
      { key: "commonEquity", label: "Common equity" },
      { key: "preferredStock", label: "Preferred stock" },
      { key: "aoci", label: "Accumulated other comprehensive income" },
      { key: "bookValueExcludingAoci", label: "Book value excluding AOCI", style: "total" },
      { key: "sharesOutstanding", label: "Shares outstanding (millions)", scale: "shares" },
    ],
  },
];

export type PeriodView = "annual" | "quarterly";

/**
 * The base statements' lines an insurer's own statements do not carry: an operating company's cost of revenue, gross
 * profit, operating income, EBITDA and their margins, current assets and liabilities, working capital and free cash
 * flow. Debt is left out too: the base mapping reads it on an operating company's tags, which miss most insurers'
 * senior notes (Progressive shows none for five years), and no insurer value uses it. Interest income is left out, as
 * net investment income in the insurer lines above is the figure an insurer files.
 */
export const NOT_AN_INSURER_STATEMENT_LINE: Record<StatementName, readonly string[]> = {
  income: [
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
    "leaseInterest",
    "interestIncome",
  ],
  balance: [
    "accountsReceivable",
    "inventory",
    "otherCurrentAssets",
    "totalCurrentAssets",
    "accountsPayable",
    "shortTermDebt",
    "deferredRevenue",
    "otherCurrentLiabilities",
    "totalCurrentLiabilities",
    "longTermDebt",
    "totalDebt",
    "netDebt",
    "pensionDeficit",
    "leaseLiabilities",
  ],
  cashFlow: ["changeInWorkingCapital", "freeCashFlow"],
};

/** In plain words, the lines left out of an insurer's base statements, for the page and the workbook to say so. */
export const NOT_AN_INSURER_STATEMENT_WORDS =
  "cost of revenue, gross profit, operating income, EBITDA and their margins, current assets and liabilities, accounts payable, debt and net debt, working capital and free cash flow";

/**
 * The base statements as an insurer's Financials tab and workbook show them (statementTables' lines): the operating
 * lines left out, with any ratio on them and any band left empty, and revenue under the name an insurer files it by
 * (total revenues, not premiums earned).
 */
export const INSURER_STATEMENT_LINES: StatementLines = {
  omit: NOT_AN_INSURER_STATEMENT_LINE,
  labels: { income: { revenue: "Total revenues (premiums, investment income, fees and gains)" } },
};

/** The periods an insurer lines table shows: fiscal years and the last twelve months where they differ, or the quarters. */
export function insurerPeriods(company: CompanyFinancials, view: PeriodView): InsurerStatement[] {
  const block = insurerBlock(company);
  if (!block) return [];
  if (view === "quarterly") return block.quarterly;
  const last = block.annual.at(-1);
  return [...block.annual, ...(block.ltm && block.ltm.date !== last?.date ? [block.ltm] : [])];
}

const isLife = (family: InsurerFamily): boolean => !combinedRatioApplies(family);

/** The insurer lines over the periods, a band for each part, with the ratios an insurer is read on under them. */
export function insurerLinesTable(company: CompanyFinancials, view: PeriodView, family: InsurerFamily): { columns: SheetColumn[]; rows: SheetRow[] } {
  const periods = insurerPeriods(company, view);
  const life = isLife(family);
  // No combined ratio for a life insurer, or where the data marks it as not meaningful (Loews, Assurant).
  const noCombined = !combinedRatioAppliesTo(family, company);
  const columns: SheetColumn[] = periods.map((p) => ({ key: `${p.period}-${p.date}`, label: periodLabel(p) }));
  const rows: SheetRow[] = [];
  for (const { section, lines } of INSURER_LINE_SECTIONS) {
    const body: SheetRow[] = [];
    for (const line of lines) {
      if (line.pcOnly && noCombined) continue;
      const values = periods.map((p) => p[line.key] as SourcedValue | null);
      if (values.every((value) => value === null)) continue;
      const label = life && line.lifeLabel ? line.lifeLabel : line.label;
      const reason = `${label.replace(/ \(.*\)$/, "")} is not tagged in the filings for this period, and the mapping could not derive it.`;
      body.push({ key: line.key, label, style: line.style, cells: values.map((value) => lineCell(company, value, line.scale ?? "millions", reason)) });
    }
    if (body.length) rows.push({ key: `section-${section}`, label: section }, ...body);
  }
  /** A fiscal year's return on the average of its opening (the year before's closing) and closing book; none for a quarter or the twelve months. */
  const exAoci = (s: InsurerStatement): number | null => {
    const line = amountOf(s.bookValueExcludingAoci);
    if (line !== null) return line;
    const common = amountOf(s.commonEquity);
    const aoci = amountOf(s.aoci);
    return common !== null && aoci !== null ? common - aoci : null;
  };
  const yearReturn = (p: InsurerStatement, book: (s: InsurerStatement) => number | null): number | null => {
    if (p.period !== "FY") return null;
    const prior = periods.find((q) => q.period === "FY" && q.fiscalYear === p.fiscalYear - 1);
    const close = book(p);
    const open = prior ? book(prior) : null;
    const earnings = amountOf(p.netIncomeToCommon);
    return earnings !== null && close !== null && open !== null && open + close > 0 ? earnings / ((open + close) / 2) : null;
  };
  const ratio = (key: string, label: string, formula: string, compute: (p: InsurerStatement) => number | null): SheetRow | null => {
    const cells = periods.map((p) => derivedCell(compute(p), "percent", formula, 1, undefined, `${formula} cannot be computed: a line it needs is not available for this period.`));
    return cells.some((cell) => cell.value !== null) ? { key, label, style: "ratio", cells } : null;
  };
  const expenses = (p: InsurerStatement): number | null => {
    const total = amountOf(p.underwritingExpenses);
    if (total !== null) return total;
    const a = amountOf(p.acquisitionCosts);
    const o = amountOf(p.otherUnderwritingExpense);
    return a === null && o === null ? null : (a ?? 0) + (o ?? 0);
  };
  const ratios = [
    ratio("lossRatio", life ? "Benefits and claims to premiums" : "Loss ratio", life ? "Policyholder benefits and claims ÷ premiums earned" : "Losses and loss adjustment expenses ÷ premiums earned", (p) =>
      ratioOf(amountOf(p.claimsIncurred), amountOf(p.premiumsEarned)),
    ),
    ratio("expenseRatio", "Expense ratio", "Underwriting expense (acquisition costs + other underwriting expense) ÷ premiums earned", (p) => ratioOf(expenses(p), amountOf(p.premiumsEarned))),
    ...(noCombined
      ? []
      : [
          ratio("combinedDerived", "Combined ratio, whole company, derived", "(Losses + acquisition costs + other underwriting expense) ÷ premiums earned", (p) => {
            const loss = ratioOf(amountOf(p.claimsIncurred), amountOf(p.premiumsEarned));
            const exp = ratioOf(expenses(p), amountOf(p.premiumsEarned));
            return loss !== null && exp !== null ? loss + exp : null;
          }),
        ]),
    ratio("aociToEquity", "AOCI to common equity", "Accumulated other comprehensive income ÷ common equity", (p) => ratioOf(amountOf(p.aoci), amountOf(p.commonEquity))),
    // ROE on book and on book excluding AOCI side by side, each fiscal year on its opening and closing book (K10 round 1, decision 7).
    ratio("roe", "Return on common equity", "Net income to common ÷ average common equity (the year's opening and closing)", (p) => yearReturn(p, (s) => amountOf(s.commonEquity))),
    ratio("roeExAoci", "Return on book excluding AOCI", "Net income to common ÷ average book excluding AOCI (the year's opening and closing)", (p) => yearReturn(p, exAoci)),
  ].filter((row): row is SheetRow => row !== null);
  if (ratios.length) rows.push({ key: "section-ratios", label: "Ratios" }, ...ratios);
  return { columns, rows };
}

// ── Overview: the key insurer figures ────────────────────────────────────────

/** The figures an insurer is read on, for the latest period: book, returns, underwriting, capital and the market. */
/** The latest return's earnings: net income to common, less discontinued operations where the business left in the period. */
const leftOutNow = (f: NonNullable<InsurerResults["figures"]>): boolean => f.discontinuedLeftOut !== null && f.discontinuedLeftOut.date === f.current.date;
const earningsWords = (f: NonNullable<InsurerResults["figures"]>): string => (leftOutNow(f) ? "Net income to common less discontinued operations" : "Net income to common");
const earningsKind = (f: NonNullable<InsurerResults["figures"]>): "reported" | "derived" => (leftOutNow(f) ? "derived" : "reported");

export function keyFigureRows(results: InsurerResults, company: CompanyFinancials, quote: MarketQuote | null): SheetRow[] {
  const f = results.figures;
  const s = latestStatement(company);
  if (!f || !s) return [];
  const basis = results.settings.equityBasis;
  const period = f.latest.isLtm ? "the last twelve months" : f.latest.label;
  const sharesTerm = term("Shares outstanding, millions", m(f.shares), "shares", "reported", "÷");
  const life = !results.underwriting.combinedRatioApplies;
  const rows: SheetRow[] = [
    { key: "section-book", label: "Book" },
    {
      key: "bvps",
      label: "Book value per share",
      style: basis === "book" ? "total" : undefined,
      cells: [derivedCell(f.bookPerShare, "perShare", "Common equity ÷ shares outstanding.", undefined, tape(term("Common equity, millions", m(f.commonEquity), "millions", "reported"), sharesTerm))],
    },
    {
      key: "bvpsExAoci",
      label: "Book value per share excluding AOCI",
      style: basis === "bookExAoci" ? "total" : undefined,
      cells: [
        derivedCell(
          f.bookExAociPerShare,
          "perShare",
          `Book excluding AOCI (${f.bookExAociBasis ?? "common equity − AOCI"}) ÷ shares outstanding.`,
          undefined,
          tape(term("Book excluding AOCI, millions", m(f.bookExAoci), "millions", "derived"), sharesTerm),
          "AOCI is not filed for the latest period, so book excluding it cannot be found.",
        ),
      ],
    },
    {
      key: "commonEquity",
      label: "Common equity",
      cells: [s.commonEquity ? lineCell(company, s.commonEquity, "millions", "") : derivedCell(m(f.commonEquity), "millions", "Total stockholders' equity − preferred stock, from the balance sheet.", 0)],
    },
    { key: "aoci", label: "AOCI (unrealised gains and losses on bonds)", style: "indent", cells: [lineCell(company, s.aoci, "millions", "Accumulated other comprehensive income is not tagged for the latest period.")] },
    { key: "section-returns", label: `Returns, ${period}` },
    {
      key: "roe",
      label: "Return on common equity",
      style: basis === "book" ? "total" : undefined,
      cells: [
        derivedCell(
          f.roe.returnOnBook,
          "percent",
          `${earningsWords(f)} ÷ ${f.roe.basis === "closing" ? "closing" : "average of opening and closing"} common equity.`,
          1,
          tape(term(`${earningsWords(f)}, millions`, m(f.roe.earnings), "millions", earningsKind(f)), term("Average common equity, millions", m(f.roe.averageBook), "millions", "derived", "÷")),
        ),
      ],
    },
    {
      key: "roeExAoci",
      label: "Return on book excluding AOCI",
      style: basis === "bookExAoci" ? "total" : undefined,
      cells: [
        derivedCell(
          f.roeExAoci.returnOnBook,
          "percent",
          `${earningsWords(f)} ÷ ${f.roeExAoci.basis === "closing" ? "closing" : "average of opening and closing"} book excluding AOCI.`,
          1,
          tape(term(`${earningsWords(f)}, millions`, m(f.roeExAoci.earnings), "millions", earningsKind(f)), term("Average book excluding AOCI, millions", m(f.roeExAoci.averageBook), "millions", "derived", "÷")),
        ),
      ],
    },
    {
      key: "medianReturn",
      label: `${BASIS_WORDS[basis].roe}, median of the last ${results.starting?.years ?? 0} fiscal years`,
      style: "ratio",
      cells: [
        derivedCell(
          results.starting?.median,
          "percent",
          results.starting?.method === "normalised"
            ? `The median of the last fiscal years' ${BASIS_WORDS[basis].roe}, shown beside the starting return: the latest earnings with underwriting at the median combined ratio.`
            : results.starting?.method === "average"
              ? `The median of the last fiscal years' ${BASIS_WORDS[basis].roe}: the starting return the excess return uses is its average with the latest.`
              : `The median of the last fiscal years' ${BASIS_WORDS[basis].roe}: the starting return the excess return uses.`,
          1,
          undefined,
          "No fiscal year's return can be measured.",
        ),
      ],
    },
  ];
  const year = results.underwriting.latest;
  rows.push({ key: "section-underwriting", label: `Underwriting, ${year ? (year.label === "LTM" ? "last twelve months" : year.label) : "latest"}` });
  if (life) {
    rows.push({
      key: "combined",
      label: "Combined ratio",
      cells: [wordsCell("Does not apply", results.underwriting.note ?? "A combined ratio measures a property and casualty book, not a life insurer's.")],
    });
  } else {
    rows.push(
      {
        key: "combined",
        label: "Combined ratio, whole company (derived)",
        style: "total",
        cells: [
          derivedCell(
            year?.combinedRatio,
            "percent",
            `(Losses + acquisition costs + other underwriting expense) ÷ premiums earned, on the whole company's statements.${results.underwriting.approximate ? ` ${results.underwriting.approximate}` : ""}`,
            1,
            undefined,
            "Premiums, losses or underwriting expenses are not filed: no combined ratio can be derived.",
          ),
        ],
      },
      { key: "lossRatio", label: "Loss ratio", style: "indent", cells: [derivedCell(year?.lossRatio, "percent", "Losses and loss adjustment expenses ÷ premiums earned.", 1)] },
      { key: "expenseRatio", label: "Expense ratio", style: "indent", cells: [derivedCell(year?.expenseRatio, "percent", "Underwriting expense ÷ premiums earned.", 1)] },
      {
        key: "medianCombined",
        label: `Median whole-company combined ratio, last ${results.underwriting.medianYears} fiscal years`,
        style: "ratio",
        cells: [derivedCell(results.underwriting.medianCombinedRatio, "percent", "The median of the fiscal years' derived combined ratios.", 1, undefined, "No fiscal year's combined ratio can be derived.")],
      },
    );
  }
  // The ratio the 10-K states, on its own basis, beside ours: shown, never used.
  for (const entry of results.underwriting.stated) {
    const key = entry.segment ?? entry.basis;
    rows.push({ key: `stated-${key}`, label: `Combined ratio the 10-K states, ${entry.scope}, ${entry.fiscalYear}`, style: "indent", cells: [{ value: entry.value, kind: "percent", decimals: 1, source: statedRatioSource(entry) }] });
    if (entry.gap !== null) {
      rows.push({
        key: `stated-gap-${key}`,
        label: `Ours for ${entry.fiscalYear} less the stated, points`,
        style: "indent",
        cells: [modelCell(entry.gap * 100, "number", `Our whole-company combined ratio for ${entry.fiscalYear} (${percent(entry.ours)}) − the stated one, in percentage points. The stated ratio covers ${entry.basisLabel}.`, 1)],
      });
    }
  }
  // Ameriprise earns on fees: its premiums are a small annuity book, so their growth says nothing of the business.
  if (results.family !== "amp") rows.push({ key: "premiumsGrowth", label: "Premiums earned growth", cells: [derivedCell(year?.premiumsGrowth, "percent", "Premiums earned ÷ the same twelve months a year earlier − 1.", 1, undefined, "Premiums earned a year earlier are not filed.")] });
  rows.push(
    {
      key: "investmentYield",
      label: "Net investment yield",
      cells: [derivedCell(year?.netInvestmentYield, "percent", year?.investmentYieldBasis === "closing" ? "Net investment income ÷ closing investments (the opening is not filed)." : "Net investment income ÷ average investments.", 2, undefined, "Net investment income or investments are not filed.")],
    },
  );
  const cap = results.capital;
  const ck = capitalKind(cap.basis);
  rows.push(
    { key: "section-capital", label: "Capital" },
    {
      key: "capitalRatio",
      label: CAPITAL_WORDS[cap.basis].label,
      style: "total",
      cells: [
        derivedCell(
          cap.position?.stated,
          ck.kind,
          cap.basis === "premiumsToEquity" ? `Premiums earned ÷ ${BASIS_WORDS[basis].book}.` : `${BASIS_WORDS[basis].book} ÷ (total assets − separate account assets).`,
          ck.decimals,
          undefined,
          `${CAPITAL_WORDS[cap.basis].label} cannot be measured: a figure it needs is not filed for the latest period.`,
        ),
      ],
    },
    {
      key: "capitalTarget",
      label: "Target the payout holds",
      cells: [
        finite(results.settings.capitalTarget)
          ? { value: results.settings.capitalTarget, kind: ck.kind, decimals: ck.decimals, source: { kind: "input", basis: "A setting on the Excess return tab: the five-year median, unless you have changed it." } }
          : derivedCell(null, ck.kind, "", ck.decimals, undefined, "No fiscal year's ratio can be measured, so there is no capital target."),
      ],
    },
    {
      key: "excess",
      label: cap.position && cap.position.excess < 0 ? "Equity short of the target" : "Equity above the target",
      cells: [modelCell(m(cap.position?.excess), "millions", `${BASIS_WORDS[basis].book} − what the target needs (${CAPITAL_WORDS[cap.basis].equityNeeds.toLowerCase()}).`, 0)],
    },
  );
  if (quote) {
    const own = results.comps.own;
    rows.push(
      { key: "section-market", label: quote.manual ? "At the share price entered" : `Market, ${longDate(quote.asOf)}` },
      { key: "price", label: "Share price", cells: [marketCell(quote.price, quote)] },
      {
        key: "pb",
        label: "Price to book",
        style: basis === "book" ? "total" : undefined,
        cells: [modelCell(own.priceToBook, "multiple", "Share price ÷ book value per share.", 2, tape(term("Share price", quote.price, "perShare", "market"), term("Book value per share", f.bookPerShare, "perShare", "derived", "÷")))],
      },
      {
        key: "pbExAoci",
        label: "Price to book excluding AOCI",
        style: basis === "bookExAoci" ? "total" : undefined,
        cells: [modelCell(own.priceToBookExAoci, "multiple", "Share price ÷ book value per share excluding AOCI.", 2)],
      },
      { key: "pe", label: "Price to earnings", cells: [modelCell(own.priceEarnings, "multiple", "Share price ÷ earnings per share (net income to common ÷ diluted shares).", 1)] },
      { key: "yield", label: "Dividend yield", cells: [modelCell(own.dividendYield, "percent", "Dividends declared per share ÷ share price.", 2, undefined, "No dividend per share is declared in the filings.")] },
      { key: "marketValue", label: "Equity market value", cells: [modelCell(m(results.marketValue), "millions", "Share price × shares outstanding.", 0)] },
    );
  }
  return rows;
}

// ── Comps ────────────────────────────────────────────────────────────────────

export const PEER_COLUMNS: SheetColumn[] = [
  { key: "price", label: "Price" },
  { key: "priceToBook", label: "P / B" },
  { key: "priceToBookExAoci", label: "P / B ex-AOCI" },
  { key: "priceEarnings", label: "P / E" },
  { key: "dividendYield", label: "Yield" },
  { key: "roe", label: "ROE" },
  { key: "roeExAoci", label: "ROE ex-AOCI" },
];

const PEER_FORMULA: Record<string, string> = {
  priceToBook: "Share price ÷ book value per share",
  priceToBookExAoci: "Share price ÷ book value per share excluding AOCI",
  priceEarnings: "Share price ÷ earnings per share (net income to common ÷ diluted shares)",
  dividendYield: "Dividends declared per share ÷ share price",
  roe: "Net income to common ÷ average common equity, latest twelve months",
  roeExAoci: "Net income to common ÷ average book excluding AOCI, latest twelve months",
};
const PEER_KIND: Record<string, FigureKind> = { priceToBook: "multiple", priceToBookExAoci: "multiple", priceEarnings: "multiple", dividendYield: "percent", roe: "percent", roeExAoci: "percent" };
const PEER_DECIMALS: Record<string, number> = { priceToBook: 2, priceToBookExAoci: 2, priceEarnings: 1, dividendYield: 2, roe: 1, roeExAoci: 1 };
const DRIVERS = new Set(["roe", "roeExAoci"]);

/** The one column a peer of another kind brings to an insurer's comparables (insurerComps). */
const ACROSS_KINDS = new Set(["price", "priceEarnings"]);

function peerCells(figures: Record<string, number | null>, price: number | null, priceFrom: FigureSource, whose: string, kind = "insurer"): SheetCell[] {
  const insurer = kind === "insurer";
  return PEER_COLUMNS.map((column): SheetCell => {
    if (column.key === "price") return finite(price) ? { value: price, kind: "usdPerShare", source: priceFrom } : { value: null, kind: "usdPerShare", source: { kind: "missing", reason: `No saved share price for ${whose}.` } };
    if (!insurer && !ACROSS_KINDS.has(column.key)) {
      return {
        value: null,
        kind: PEER_KIND[column.key]!,
        source: { kind: "missing", reason: `${whose} is not an insurer: its P/E counts beside the insurers', but its book, return and yield are not read as an insurer's.` },
      };
    }
    if (!insurer && !finite(figures[column.key])) {
      const from = savedFrom(kind);
      return { value: null, kind: PEER_KIND[column.key]!, source: { kind: "missing", reason: `${from.charAt(0).toUpperCase()}${from.slice(1)} give ${whose} no P/E.` } };
    }
    const value = figures[column.key];
    const driver = DRIVERS.has(column.key);
    const formula = insurer
      ? `${PEER_FORMULA[column.key]}, from ${whose}'s filings${driver ? "" : " at the share price in this row"}.`
      : kind === "operating"
        ? `Market value (price × diluted shares) ÷ net income over the last twelve months, from ${whose}'s filings at the share price in this row, as the operating companies' saved multiples read it.`
        : `${PEER_FORMULA[column.key]}, from ${whose}'s filings at the share price in this row, as ${savedFrom(kind)} read it.`;
    const missing = `Not available for ${whose}: ${PEER_FORMULA[column.key]!.charAt(0).toLowerCase()}${PEER_FORMULA[column.key]!.slice(1)} cannot be computed from its filings${driver ? "" : " at its price"}.`;
    return driver ? derivedCell(value, PEER_KIND[column.key]!, formula, PEER_DECIMALS[column.key], undefined, missing) : modelCell(value, PEER_KIND[column.key]!, formula, PEER_DECIMALS[column.key], undefined, missing);
  });
}

/** The peers in use, with each one's saved price from the context (the spec's comps keep only the figures). */
export function peersInUse(results: InsurerResults, peerFigures: Record<string, KindPeerFigures>): (KindPeerFigures & { figures: Record<string, number | null> })[] {
  const byTicker = new Map(Object.values(peerFigures).map((peer) => [peer.ticker.toUpperCase(), peer]));
  return results.comps.peers.map((peer) => {
    const saved = byTicker.get(peer.ticker.toUpperCase());
    return { ticker: peer.ticker, name: peer.name, kind: peer.kind, price: saved?.price ?? null, priceAsOf: saved?.priceAsOf ?? null, figures: peer.figures };
  });
}

/** The company's own row, each peer's, and the peers' median. */
export function peerTableRows(results: InsurerResults, peerFigures: Record<string, KindPeerFigures>, name: string, quote: MarketQuote | null): SheetRow[] {
  const ownPrice: FigureSource = quote ? priceSource(quote) : { kind: "missing", reason: "No share price." };
  const peers = peersInUse(results, peerFigures);
  const rows: SheetRow[] = [
    { key: "own", label: `${name} (valued here)`, style: "total", logo: { ticker: results.ticker, name }, cells: peerCells(results.comps.own, results.price, ownPrice, name) },
  ];
  for (const peer of peers) {
    const source: FigureSource = { kind: "market", source: "the app's saved prices", asOf: peer.priceAsOf ?? "" };
    rows.push({
      key: peer.ticker,
      label: `${peer.name} (${peer.ticker})`,
      logo: { ticker: peer.ticker, name: peer.name },
      cells: peerCells(peer.figures, peer.price, source, peer.ticker, peer.kind),
    });
  }
  // A peer of another kind counts in the P/E median only, as in the comparables (insurerComps).
  const among = (id: string) => (ACROSS_KINDS.has(id) ? peers : peers.filter((peer) => peer.kind === "insurer"));
  const med = (id: string): number | null => median(among(id).map((peer) => peer.figures[id]).filter(finite));
  rows.push({
    key: "median",
    label: `Peers' median (${peers.length})`,
    style: "total",
    cells: PEER_COLUMNS.map((column) => {
      if (column.key === "price") return null;
      const counted = among(column.key);
      const whose = counted.length === peers.length ? `${peers.length} peers'` : `${counted.length} insurer peers'`;
      return modelCell(med(column.key), PEER_KIND[column.key]!, `The median of the ${whose} ${PEER_FORMULA[column.key]!.split(" ÷ ")[0]!.toLowerCase()} figures above.`, PEER_DECIMALS[column.key], undefined, "No peer has this figure.");
    }),
  });
  return rows;
}

const tickers = (peers: { ticker: string }[]): string => peers.map((peer) => peer.ticker).join(", ");

/** "(TROW, BEN), from the operating companies' saved multiples", or with banks among them "(TROW and BEN from …, RJF and SCHW from …)". */
function fromEach(peers: { ticker: string; kind: string }[]): string {
  const kinds = [...new Set(peers.map((peer) => peer.kind))];
  if (kinds.length === 1) return `(${tickers(peers)}), from ${savedFrom(kinds[0]!)}`;
  return `(${kinds.map((kind) => `${andList(peers.filter((peer) => peer.kind === kind).map((peer) => peer.ticker))} from ${savedFrom(kind)}`).join(", ")})`;
}

/** What a P/E range rests on: the peers with a P/E, insurers and others apart, and any peer without one. */
export function peRestsOn(results: InsurerResults): string | null {
  const range = results.comps.priceEarnings;
  if (!range) return null;
  const withPe = results.comps.peers.filter((peer) => typeof peer.figures.priceEarnings === "number" && Number.isFinite(peer.figures.priceEarnings));
  const insurers = withPe.filter((peer) => peer.kind === "insurer");
  const others = withPe.filter((peer) => peer.kind !== "insurer");
  const without = results.comps.peers.filter((peer) => !withPe.includes(peer));
  const parts = [
    insurers.length ? `${insurers.length} ${insurers.length === 1 ? "insurer" : "insurers"} (${tickers(insurers)})` : null,
    others.length ? `${others.length} ${others.length === 1 ? "company" : "companies"} of another kind ${fromEach(others)}` : null,
  ].filter((part): part is string => part !== null);
  const missing = without.length ? `; ${tickers(without)} ${without.length === 1 ? "has" : "have"} no P/E and ${without.length === 1 ? "is" : "are"} left out` : "";
  return `The P/E range rests on ${range.statistics.count} ${range.statistics.count === 1 ? "peer" : "peers"}: ${parts.join(" and ")}${missing}.`;
}

export const IMPLIED_COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Mid" },
  { key: "high", label: "High" },
];

/** What the peers' multiples make the company worth: the regression line first, then each multiple's quartiles. */
export function compsImpliedRows(results: InsurerResults): SheetRow[] {
  const f = results.figures;
  const c = results.comps;
  const basis = results.settings.equityBasis;
  const words = BASIS_WORDS[basis];
  const rows: SheetRow[] = [];
  const line = c.pbOnRoe;
  if (line) {
    const what = basis === "book" ? "P/B on ROE" : "P/B ex-AOCI on ROE ex-AOCI";
    const why = `The line of best fit of ${what} through ${line.fit.points.length} peers (it explains ${percent(line.fit.rSquared, 0)} of the spread in their multiples), at ${results.ticker}'s ${words.roe} of ${percent(line.x)}; low and high one standard error (${line.fit.residualStandardError.toFixed(2)}x) either side.`;
    const base = basis === "book" ? f?.bookPerShare : f?.bookExAociPerShare;
    rows.push(
      { key: "section-line", label: `${basis === "book" ? "P / B" : "P / B ex-AOCI"} on the peers' ${words.roe} line` },
      { key: "lineMultiple", label: `${basis === "book" ? "P / B" : "P / B ex-AOCI"} the line gives`, cells: [modelCell(line.low, "multiple", why, 2), modelCell(line.fitted, "multiple", why, 2), modelCell(line.high, "multiple", why, 2)] },
      {
        key: "lineValue",
        label: "Value per share",
        style: "total",
        cells: (["low", "mid", "high"] as const).map((end) =>
          modelCell(line.perShare?.[end], "perShare", `The multiple from the line × ${words.perShare} of ${perShare(base)}.`, undefined, undefined, `${words.perShare} is not positive: the line cannot be applied.`),
        ),
      },
    );
  }
  const quartileRows = (id: "priceToBook" | "priceToBookExAoci" | "priceEarnings", label: string, base: string): SheetRow[] => {
    const r = c[id];
    if (!r) return [];
    const what = `the ${r.statistics.count} peers' ${label}`;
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
    ...quartileRows("priceToBook", "P / B", "book value per share"),
    ...(basis === "bookExAoci" ? quartileRows("priceToBookExAoci", "P / B ex-AOCI", "book value per share excluding AOCI") : []),
    ...quartileRows("priceEarnings", "P / E", "earnings per share"),
  );
  if (c.dividendYield.median !== null) {
    rows.push(
      { key: "section-yield", label: "Dividend yield" },
      // Each yield in the middle column, as no yield is a low or a high: the peers' median, then the company's own.
      { key: "yield", label: "Peers' median, for reference", cells: [null, modelCell(c.dividendYield.median, "percent", `Median of ${c.dividendYield.count} peers' dividend yield. Shown for reference; it is not applied.`, 2), null] },
      {
        key: "ownYield",
        label: `${results.ticker}'s own`,
        cells: [null, modelCell(c.own.dividendYield, "percent", "The company's own dividends declared per share ÷ share price.", 2, undefined, "The company declares no dividend per share in its filings."), null],
      },
    );
  }
  return rows;
}

export interface RegressionGeometry {
  points: PeerPoint[];
  line: { x1: number; y1: number; x2: number; y2: number } | null;
  own: { x: number; actual: number | null; fitted: number } | null;
  xRange: [number, number];
  yRange: [number, number];
}

/** The peers' (return, multiple) points on the equity basis in use: those the line is fitted on, or, with too few for a line, every peer that has both. */
export function regressionPoints(results: InsurerResults): PeerPoint[] {
  const line = results.comps.pbOnRoe;
  if (line) return line.fit.points;
  const [driver, multiple] = results.settings.equityBasis === "book" ? ["roe", "priceToBook"] : ["roeExAoci", "priceToBookExAoci"];
  return results.comps.peers
    .map((peer) => ({ ticker: peer.ticker, x: peer.figures[driver!] ?? Number.NaN, y: peer.figures[multiple!] ?? Number.NaN }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && point.y > 0);
}

/** For the regression chart: the line across the points' span, and the company's own point. */
export function regressionGeometry(results: InsurerResults): RegressionGeometry {
  const points = regressionPoints(results);
  const line = results.comps.pbOnRoe;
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

// ── Precedents ───────────────────────────────────────────────────────────────

/** The multiples a deal is read on come last, so a phone, which opens the table at its right edge, shows them first. */
export const DEAL_COLUMNS: SheetColumn[] = [
  { key: "announced", label: "Announced", text: true },
  { key: "acquirer", label: "Acquirer", text: true },
  { key: "equityValue", label: "Deal value" },
  { key: "earningsOn", label: "Earnings on", text: true },
  { key: "priceEarnings", label: "P / E" },
  { key: "priceToBookExAoci", label: "P / B ex-AOCI" },
  { key: "priceToBook", label: "P / B" },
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
  priceToBook: { kind: "multiple", decimals: 2, label: "Price to book" },
  priceToBookExAoci: { kind: "multiple", decimals: 2, label: "Price to book excluding AOCI" },
  priceEarnings: { kind: "multiple", decimals: 1, label: "Price to earnings" },
};

/** "Price to book excluding AOCI" as it reads mid-sentence: the first letter lower, the abbreviation kept. */
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** The insurer deals, newest first; given a line, only that line's (life, or property and casualty). */
export const insurerDeals = (deals: KindDeal[], line?: InsurerDealFamily): KindDeal[] =>
  [...deals]
    .filter((deal) => deal.kind === "insurer" && (line === undefined || insurerDeal(deal).family === line))
    .sort((a, b) => b.announced.localeCompare(a.announced));

/** What a deal's P/E is on, as the builder read it from the filing: "IBES 2016E operating", "LTM adjusted". */
export function earningsOnText(deal: KindDeal): string | null {
  const on = insurerDeal(deal).earningsOn;
  if (on) return on.label;
  const basis = deal.basis?.priceEarnings;
  return basis ? (basis === "ltm" ? "LTM" : "Forward") : null;
}

/** A flag a deal's multiple needs on its face (Phoenix's distressed sale), with the filing's words. */
export function dealFlagText(deal: KindDeal): string | null {
  const flag = insurerDeal(deal).flag;
  return flag ? `${flag.label}: the filing reports “${flag.words}”.` : null;
}

/**
 * Property and casualty deals left out because their book multiple is stated only in the board's reasons or the
 * background, not in an adviser's analysis: each as the builder's drop list records it (decision K10 round 3, point 3).
 */
export const BOARD_ONLY_PC_DEALS: readonly { target: string; name: string; priceToBook: number; about?: boolean }[] = [
  { target: "XL Group", name: "XL", priceToBook: 1.51 },
  { target: "Validus Holdings", name: "Validus", priceToBook: 1.57 },
  { target: "Endurance Specialty Holdings", name: "Endurance", priceToBook: 1.36 },
  { target: "Allied World Assurance Company Holdings", name: "Allied World", priceToBook: 1.35 },
  { target: "Alleghany", name: "Alleghany", priceToBook: 1.26 },
  { target: "Montpelier Re Holdings", name: "Montpelier", priceToBook: 1.21 },
  { target: "Argo Group International Holdings", name: "Argo", priceToBook: 0.9 },
  { target: "Enstar Group", name: "Enstar", priceToBook: 1.0, about: true },
];
/** The one board's-reasons-only property and casualty deal that sits higher, on book excluding AOCI. */
export const BOARD_ONLY_PC_HIGHER = { target: "State Auto Financial", name: "State Auto", priceToBookExAoci: 2.35 };
/** Life deals left out because their advisers state only reference ranges, or (mergers in stock) no multiple of the deal. */
export const LIFE_LEFT_OUT: readonly { target: string; name: string }[] = [
  { target: "American Equity Investment Life Holding", name: "American Equity" },
  { target: "Brighthouse Financial", name: "Brighthouse" },
  { target: "National Western Life Group", name: "National Western" },
  { target: "FGL Holdings", name: "FGL" },
  { target: "Midwest Holding", name: "Midwest" },
  { target: "Athene Holding", name: "Athene" },
  { target: "Corebridge Financial", name: "Corebridge" },
];

/** The line under the deal table: which deals of the line are left out, and which way that may lean the kept ones. */
export function leftOutLine(line: InsurerDealFamily): string {
  if (line === "pc") {
    const listed = BOARD_ONLY_PC_DEALS.map((d) => `${d.name} ${d.about ? "about " : ""}${multiple(d.priceToBook, d.about ? 1 : 2)}`);
    return `Deals whose proxies state a book multiple only in the board's reasons or the background, not in an adviser's analysis, are left out. Eight such property and casualty deals sit lower than the kept ones' median: ${andList(listed)} book. So the kept deals may lean high. One, ${BOARD_ONLY_PC_HIGHER.name}, states ${multiple(BOARD_ONLY_PC_HIGHER.priceToBookExAoci, 2)} book excluding AOCI.`;
  }
  return `Newer life deals are left out because their advisers state only reference ranges or, for mergers in stock, no multiple of the deal itself: ${andList(LIFE_LEFT_OUT.map((d) => d.name))}. Deals quoted only in another company's proxy are not admitted.`;
}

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
 * One row per insurer deal, newest first, each figure opening the merger filing it is read from. The page passes a
 * length to cut long acquirers' names at; the workbook keeps them whole.
 */
export function dealRows(deals: KindDeal[], acquirerLength?: number): SheetRow[] {
  return insurerDeals(deals).map((deal) => {
    const metric = (id: string): SheetCell => {
      const value = deal.multiples[id];
      const spec = DEAL_METRIC[id]!;
      const flag = insurerDeal(deal).flag?.metric === id ? dealFlagText(deal) : null;
      const source = dealSource(deal, id);
      return finite(value)
        ? { value, kind: spec.kind, decimals: spec.decimals, source: flag && source.kind === "reported" ? { ...source, note: `${source.note}. ${flag}` } : source }
        : { value: null, kind: spec.kind, source: { kind: "missing", reason: `The adviser's analysis in the ${deal.filing.form} does not state a ${lowerFirst(spec.label)} for this deal.` } };
    };
    const on = insurerDeal(deal).earningsOn;
    const onText = earningsOnText(deal);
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
        onText
          ? on
            ? { value: null, kind: "number", text: onText, source: dealSource(deal, "priceEarnings", { tag: "proxy:Earnings on", note: `is what the adviser's P/E is on (${onText}), as the filing states it: “${on.words}”` }) }
            : { value: null, kind: "number", text: onText, source: { kind: "entry", note: `The adviser's P/E is on ${onText === "LTM" ? "the last twelve months'" : "forward (estimated)"} earnings.` } }
          : { value: null, kind: "number", source: { kind: "missing", reason: "The adviser's analysis states no P/E, so it has no earnings basis." } },
        metric("priceEarnings"),
        metric("priceToBookExAoci"),
        metric("priceToBook"),
      ],
    };
  });
}

/**
 * The deals of the insurer's own line, their quartiles applied to its own book (the book it is valued on, as its peers'
 * are: excluding AOCI for life insurers) and earnings per share. The P/E is always indicative; the P/B is with fewer
 * than three deals of the line.
 */
export function precedentImpliedRows(results: InsurerResults): SheetRow[] {
  const p = results.precedents;
  const rows: SheetRow[] = [];
  const add = (id: "priceToBook" | "priceToBookExAoci" | "priceEarnings", label: string, base: string): void => {
    const r = p[id];
    if (!r) return;
    const counted = dealsCounted(r, p.family);
    const indicative = id === "priceEarnings" || r.few;
    const whose = `${counted.replace(/, .*$/, "")}' ${label}`;
    rows.push(
      { key: `section-${id}`, label: `Deal ${label}${indicative ? " (indicative)" : ""}: ${counted}` },
      {
        key: `${id}-multiple`,
        label: "Quartiles",
        cells: [
          modelCell(r.statistics.lowerQuartile, "multiple", `Lower quartile of ${whose}.`, 2),
          modelCell(r.statistics.median, "multiple", `Median of ${whose}.`, 2),
          modelCell(r.statistics.upperQuartile, "multiple", `Upper quartile of ${whose}.`, 2),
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
  if (results.settings.equityBasis === "bookExAoci") add("priceToBookExAoci", "P / B ex-AOCI", "book value per share excluding AOCI");
  else add("priceToBook", "P / B", "book value per share");
  add("priceEarnings", "P / E", "trailing GAAP earnings per share");
  return rows;
}

// ── Memo ─────────────────────────────────────────────────────────────────────

export const MEMO_COLUMN: SheetColumn[] = [{ key: "value", label: "Figure" }];

/**
 * The longest fact the figure column holds: "$115.28 ($93.47 to $146.47)" fits beside its label on a 390px phone. A
 * longer fact is a sentence (ROE by year, the stated combined ratio and its basis, the capital line), and a sentence is
 * not set in a table of figures.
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

export const CHECK_COLUMN: SheetColumn[] = [{ key: "result", label: "Result", text: true }];

/** The output checks on the value, failed first, each with what it found. */
export function checkRows(checks: KindCheck[]): SheetRow[] {
  return [...checks]
    .sort((a, b) => Number(a.ok) - Number(b.ok))
    .map((check) => ({
      key: check.id,
      label: CHECK_LABEL[check.id] ?? check.id,
      cells: [{ value: null, kind: "number" as const, text: check.ok ? "Passes" : "For review", source: { kind: "entry" as const, note: check.message } }],
    }));
}

const CHECK_LABEL: Record<string, string> = {
  valueToPrice: "Value against the price",
  excessReturn: "The excess return values",
  book: "Book is positive",
  returnOnEquity: "ROE ex-AOCI in the range the family earns",
  combinedRatio: "Combined ratio agrees with the filing",
  capital: "Capital ratio measured",
  dividendDiscount: "Dividend discount agrees",
};
