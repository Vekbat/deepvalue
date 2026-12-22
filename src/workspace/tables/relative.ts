// =============================================================================
// COMPARABLES AND PRECEDENTS TABLES
// The rows the Comps and Precedents tabs show. Pure.
// Peer figures are in dollars and deal amounts in $ millions; every amount is
// shown in $ millions.
// =============================================================================

import { tape, term, type Term } from "../terms";
import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import {
  enterpriseValue,
  MULTIPLE_KINDS,
  MULTIPLE_LABEL,
  tradingMultiples,
  type CompsResult,
  type MultipleKind,
} from "@/engines/comps/engine";
import { chartedPrecedentRanges, DEAL_MULTIPLE_KINDS, DEAL_MULTIPLE_LABEL, dealStatus, includedInPrecedents, NM_EBITDA_MULTIPLE, type Deal, type PrecedentsResult } from "@/engines/precedents/engine";
import type { Statistics } from "@/engines/shared/statistics";
import { longDate, millions, type FigureKind, moneyMillions } from "@/workspace/format";
import type { WorkspaceInputs } from "@/workspace/model";
import { marketValue, tradingMetrics, type PeerFigures } from "@/workspace/peers";
import { UNITS_INCOME_LABEL, unitsIncomeSource, unitsIncomeWords, unitsPeWords, unitsSharesSource, type PeerSourceField } from "@/workspace/peerSources";
import type { ExhibitNote } from "@/workspace/caveats";
import { CHART_MULTIPLES, peerPrice, type CompsFigures, type CompsView, type PeerData } from "@/workspace/relative";
import { setPeerPrice, updateDeal } from "@/workspace/store";

type SubjectClaims = { formula: string; terms?: Term[] } | null;
type Edit = (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;
interface Table {
  columns: SheetColumn[];
  rows: SheetRow[];
  /** The notes the rows' marks point to, printed at the foot of the exhibit. */
  notes?: ExhibitNote[];
}

const MILLION = 1_000_000;

const figure = (value: number | null | undefined, kind: FigureKind, formula: string, why: string, decimals?: number, terms?: Term[]): SheetCell => {
  const available = typeof value === "number" && Number.isFinite(value);
  return {
    value: available ? value : null,
    kind,
    decimals,
    source: available ? { kind: "model", formula, ...(terms ? { terms } : {}) } : { kind: "missing", reason: why },
  };
};

/** The company's own figure a multiple is applied to, in millions of its currency. Labels are getters so they show the currency in use. */
const METRIC: Record<MultipleKind, { label: string; pick: (subject: PeerFigures) => number | null }> = {
  evRevenue: { get label() { return `Revenue, ${moneyMillions()}`; }, pick: (subject) => subject.revenue },
  evEbitda: { get label() { return `EBITDA, ${moneyMillions()}`; }, pick: (subject) => subject.ebitda },
  evEbit: { get label() { return `Operating income, ${moneyMillions()}`; }, pick: (subject) => subject.ebit },
  priceEarnings: { get label() { return `Net income, ${moneyMillions()}`; }, pick: (subject) => subject.netIncome },
};
const inMillions = (value: number | null | undefined): number | null => (typeof value === "number" ? value / MILLION : null);

const MULTIPLE_FORMULA: Record<MultipleKind, string> = {
  evRevenue: "Enterprise value ÷ last-twelve-months revenue.",
  evEbitda: "Enterprise value ÷ last-twelve-months EBITDA.",
  evEbit: "Enterprise value ÷ last-twelve-months operating income.",
  priceEarnings: "Equity market value ÷ last-twelve-months net income.",
};
const NO_MULTIPLE = "No multiple: it needs a share price, and a positive figure to divide by.";

const STATISTIC_ROWS: { key: keyof Statistics; label: string; meaning: string }[] = [
  { key: "lowerQuartile", label: "Lower quartile", meaning: "A quarter of the peers are at or below this." },
  { key: "median", label: "Median", meaning: "Half the peers are above this and half below." },
  { key: "upperQuartile", label: "Upper quartile", meaning: "Three quarters of the peers are at or below this." },
  { key: "mean", label: "Mean", meaning: "The simple average of the peers." },
];

/** Each peer's price, value and multiples, then the statistics, then the company itself for comparison. */
export function peerTable(
  view: CompsView,
  inputs: WorkspaceInputs,
  subject: PeerFigures,
  subjectPrice: number | null,
  edit: Edit,
  claims?: SubjectClaims,
): Table {
  const columns: SheetColumn[] = [
    { key: "price", label: "Share price" },
    { key: "marketValue", label: "Market value" },
    { key: "enterpriseValue", label: "Enterprise value" },
    ...MULTIPLE_KINDS.map((kind) => ({ key: kind, label: MULTIPLE_LABEL[kind] })),
  ];

  const valuation = (figures: PeerFigures, price: number | null): SheetCell[] => {
    const metrics = tradingMetrics(figures, price);
    const value = enterpriseValue(metrics);
    const multiples = tradingMultiples(metrics);
    const needsPrice = "Needs a share price.";
    return [
      figure(marketValue(figures, price) === null ? null : marketValue(figures, price)! / MILLION, "millions", "Share price × diluted shares.", needsPrice),
      figure(value === null ? null : value / MILLION, "millions",
        figures === subject && claims
          ? `Equity market value plus net debt and other claims. ${claims.formula}`
          : "Equity market value + net debt + noncontrolling interests + preferred stock.", needsPrice),
      ...MULTIPLE_KINDS.map((kind) => figure(multiples[kind], "multiple",
        kind === "priceEarnings" && figures.unitsIncome ? unitsPeWords(figures.unitsIncome) : MULTIPLE_FORMULA[kind], NO_MULTIPLE)),
    ];
  };

  const peerRows: SheetRow[] = view.peers.map((peer: PeerData) => {
    const { price } = peerPrice(peer, inputs);
    const priceCell: SheetCell =
      peer.price !== null && peer.price > 0
        ? { value: peer.price, kind: "usdPerShare", source: { kind: "market", source: peer.priceSource ?? "a market data source", asOf: peer.priceAsOf ?? "" } }
        : {
            value: price,
            kind: "usdPerShare",
            min: 0.01,
            max: 1_000_000,
            onEdit: (next) => edit((current) => setPeerPrice(current, peer.ticker, next)),
            source: {
              kind: "input",
              basis: `No market data source has a price for ${peer.ticker}. ${price === null ? "Enter its share price to bring it into the multiples." : "This is the share price you entered."}`,
            },
          };
    return { key: peer.ticker, label: `${peer.name} (${peer.ticker})`, logo: { ticker: peer.ticker, name: peer.name }, cells: [priceCell, ...valuation(peer, price)] };
  });

  const statistics: SheetRow[] = STATISTIC_ROWS.map((row) => ({
    key: `stat-${row.key}`,
    label: row.label,
    style: row.key === "median" ? ("total" as const) : undefined,
    cells: [
      null,
      null,
      null,
      ...MULTIPLE_KINDS.map((kind) => {
        const summary = view.result.statistics[kind];
        return figure(summary ? summary[row.key] : null, "multiple", `${row.meaning} From ${summary?.count ?? 0} peers with this multiple.`, "No peer has this multiple yet.");
      }),
    ],
  }));

  const own: SheetRow = {
    key: "subject",
    label: `${subject.name} (${subject.ticker})`,
    cells: [
      figure(subjectPrice, "perShare", "The share price in use for this company, shown for comparison. It plays no part in the peers' statistics.", "No share price is available for this company."),
      ...valuation(subject, subjectPrice),
    ],
  };

  return {
    columns,
    rows: [
      ...peerRows,
      ...(peerRows.length > 0 ? [{ key: "section-statistics", label: "Peer statistics" }, ...statistics] : []),
      { key: "section-subject", label: "For comparison" },
      own,
    ],
  };
}

function ebitdaTerms(figures: CompsFigures) {
  if (figures.ebitdaAfterStockComp === undefined) return undefined;
  const base = term("EBITDA after stock-based compensation", inMillions(figures.ebitdaAfterStockComp), "millions",
    figures.sources?.ebitda.kind === "estimated" ? "estimated" : "derived");
  const addBack = figures.stockCompensation;
  if (addBack == null || addBack < 0) return tape(base);
  return tape(base, term("Stock-based compensation", inMillions(addBack), "millions", "reported", "+"));
}

const ebitdaBasis = (figures: CompsFigures) => figures.stockCompensation == null
  ? "Stock-based compensation is unavailable. EBITDA is unchanged."
  : figures.stockCompensation < 0 ? "No positive stock-based compensation to add back." : "EBITDA after stock-based compensation + stock-based compensation.";

/** What each peer's multiples are built from, with the company's own figures beside them. */
export function peerFiguresTable(view: CompsView, subject: CompsFigures, claims?: SubjectClaims): Table {
  const columns: SheetColumn[] = [
    { key: "revenue", label: "Revenue" },
    { key: "ebitda", label: "EBITDA" },
    { key: "ebit", label: "Operating income" },
    { key: "netIncome", label: "Net income" },
    { key: "claims", label: "Net debt and other claims" },
    { key: "shares", label: "Diluted shares (m)" },
  ];
  const notes: ExhibitNote[] = [];
  // Each figure carries the filing it was read from, or how it was derived, exactly as on the company's own pages.
  const row = (figures: CompsFigures): SheetRow => {
    const from = `From ${figures.ticker}'s SEC filings, ${figures.period}.`;
    const missing = `Not available from ${figures.ticker}'s filings.`;
    const cell = (field: PeerSourceField, value: number | null, kind: FigureKind): SheetCell => {
      const known = figures.sources?.[field];
      if (value === null) return { value: null, kind, source: known?.kind === "missing" ? known : { kind: "missing", reason: missing } };
      if (field === "ebitda" && figures.ebitdaAfterStockComp !== undefined) {
        const basis = known && "formula" in known ? known.formula
          : known?.kind === "reported" ? `${known.tag}, ${known.form} filed ${known.filed}.`
          : known?.kind === "document" ? `${known.fileName}, ${known.location}.` : from;
        const formula = ebitdaBasis(figures) + " " + basis;
        return { value: value / MILLION, kind, source: known?.kind === "estimated"
          ? { ...known, formula }
          : { kind: "derived", formula, terms: ebitdaTerms(figures) } };
      }
      if (field === "netDebtAndOtherClaims" && figures === subject && claims) {
        const source = known?.kind === "estimated" ? { ...known, formula: claims.formula }
          : { kind: "derived" as const, formula: claims.formula, terms: claims.terms };
        return { value: value / MILLION, kind, source };
      }
      if (field === "netDebtAndOtherClaims" && figures.claimsAdjustment !== undefined) {
        const delta = figures.claimsAdjustment;
        const basis = delta > 0 ? "Long-term investments excluded from cash" : "Reserve investments counted as cash";
        const formula = (known && "formula" in known ? known.formula : from) + " " + basis + ".";
        return { value: value / MILLION, kind, source: known?.kind === "estimated" ? { ...known, formula }
          : { kind: "derived", formula, terms: tape(
              term("Claims before the investment adjustment", inMillions(value - delta), "millions", "derived"),
              term(basis, inMillions(Math.abs(delta)), "millions", "derived", delta > 0 ? "+" : "−"),
            ) } };
      }
      // The first paint has the figures but no filing sources.
      const units = figures.unitsIncome;
      if (field === "dilutedShares" && units && !units.unitsAlreadyIncluded && known?.kind !== "estimated") {
        return { value: value / MILLION, kind, source: unitsSharesSource(units.shares, units.units) };
      }
      const fallback: SheetCell["source"] = field === "netIncome" && figures.unitsIncome ? unitsIncomeSource(figures.unitsIncome) : { kind: "derived", formula: from };
      return { value: value / MILLION, kind, source: known && known.kind !== "missing" ? known : fallback };
    };
    // Its row is marked, and the note at the foot says what the figure is and how it comes from the filing.
    const units = figures.unitsIncome && figures.netIncome !== null ? figures.unitsIncome : null;
    let mark: string | undefined;
    if (units) {
      mark = "abcdefghijklmnopqrstuvwxyz"[notes.length % 26]!;
      notes.push({ mark, text: `${figures.ticker}: ${unitsIncomeWords(units)}` });
    }
    return {
      key: `figures-${figures.ticker}`,
      label: `${figures.name} (${figures.ticker})`,
      ...(mark ? { marks: [mark] } : {}),
      // The company itself may be an uploaded report under a made-up ticker: only a peer, which is always a listed company, carries a logo.
      ...(figures.ticker !== subject.ticker ? { logo: { ticker: figures.ticker, name: figures.name } } : {}),
      cells: [
        cell("revenue", figures.revenue, "millions"),
        cell("ebitda", figures.ebitda, "millions"),
        cell("ebit", figures.ebit, "millions"),
        cell("netIncome", figures.netIncome, "millions"),
        cell("netDebtAndOtherClaims", figures.netDebtAndOtherClaims, "millions"),
        cell("dilutedShares", figures.dilutedShares, "shares"),
      ],
    };
  };
  const rows = [...view.peers.map(row), { key: "section-subject", label: "For comparison" }, { ...row(subject), key: "figures-subject" }];
  return { columns, rows, ...(notes.length ? { notes } : {}) };
}

const QUARTILE_COLUMNS: SheetColumn[] = [
  { key: "low", label: "Lower quartile" },
  { key: "mid", label: "Median" },
  { key: "high", label: "Upper quartile" },
];

/** The value per share each multiple implies, at the peers' lower quartile, median and upper quartile. */
export function compsImpliedTable(result: CompsResult, subject?: CompsFigures, claims?: SubjectClaims): Table {
  const rows: SheetRow[] = [];
  const estimatedShares = subject?.unitsIncome && !subject.unitsIncome.unitsAlreadyIncluded;
  const shareTerm = subject ? term(estimatedShares ? "Est. diluted shares, millions" : "Diluted shares, millions",
    inMillions(subject.dilutedShares), "shares", estimatedShares ? "estimated" : "reported", "÷") : null;
  const perShareFormula = estimatedShares ? "Equity value ÷ estimated diluted shares including exchangeable units." : "Equity value ÷ diluted shares.";
  for (const range of result.implied) {
    const label = MULTIPLE_LABEL[range.kind];
    const ends = [range.low, range.mid, range.high];
    const onEquity = range.kind === "priceEarnings";
    // An Up-C's P / E is applied to its net income including the exchangeable units' share, derived from the filed figure.
    const units = onEquity ? subject?.unitsIncome : undefined;
    // With the company's figures at hand each result carries its sum: the company's figure × the multiple, less the claims, ÷ the shares.
    const metric = !subject ? null : units
      ? term(`${UNITS_INCOME_LABEL}, ${moneyMillions()}`, inMillions(subject.netIncome), "millions", "estimated", undefined, 5)
      : term(METRIC[range.kind].label, inMillions(METRIC[range.kind].pick(subject)), "millions", "reported");
    const addBack = range.kind === "evEbitda" && subject ? ebitdaTerms(subject) : undefined;
    const formula = addBack && subject ? ebitdaBasis(subject) + ` Multiply the resulting EBITDA of ${millions(inMillions(subject.ebitda))} million by the peer multiple.` : "The company's own figure × the peer multiple.";
    const applied = (multipleValue: number | null) => term("Peer multiple", multipleValue, "multiple", "model", "×", 7);
    rows.push(
      { key: `section-${range.kind}`, label },
      { key: `${range.kind}-multiple`, label: "Peer multiple applied", style: "ratio", cells: ends.map((end) => figure(end.multiple, "multiple", `The peers' ${label}, at this point in their range.`, "")) },
      ...(onEquity
        ? []
        : [
            {
              key: `${range.kind}-ev`,
              label: `Enterprise value (${moneyMillions()})`,
              cells: ends.map((end) =>
                figure(end.enterpriseValue === null ? null : end.enterpriseValue / MILLION, "millions", formula, "", undefined, subject ? tape(...(addBack ?? [metric]), applied(end.multiple)) : undefined),
              ),
            },
          ]),
      {
        key: `${range.kind}-equity`,
        label: `Equity value (${moneyMillions()})`,
        cells: ends.map((end) =>
          figure(
            end.equityValue / MILLION,
            "millions",
            onEquity ? units ? `Estimated net income × the peer multiple. ${unitsIncomeWords(units)}` : "The company's net income × the peer multiple."
              : claims ? `Enterprise value less net debt and other claims. ${claims.formula}`
              : "Enterprise value − net debt − noncontrolling interests − preferred stock.",
            "",
            undefined,
            subject
              ? onEquity
                ? tape(metric, applied(end.multiple))
                : tape(term("Enterprise value", inMillions(end.enterpriseValue), "millions", "model"), term(claims ? "Net debt and other claims" : "Net debt, noncontrolling interests and preferred stock", inMillions(subject.netDebtAndOtherClaims), "millions", "derived", "−"))
              : undefined,
          ),
        ),
      },
      {
        key: `${range.kind}-perShare`,
        label: "Value per share",
        style: "total",
        cells: ends.map((end) =>
          figure(end.perShare, "perShare", units ? `${perShareFormula} P / E = ${unitsPeWords(units)}` : perShareFormula,
            "The diluted share count is not available.", undefined,
            subject ? tape(term(`Equity value, ${moneyMillions()}`, end.equityValue / MILLION, "millions", "model"), shareTerm) : undefined,
          ),
        ),
      },
    );
  }
  return { columns: QUARTILE_COLUMNS, rows };
}

// ── Precedents ──────────────────────────────────────────────────────────────

const CONSIDERATION_WORDS: Record<Deal["consideration"], string> = {
  cash: "cash",
  stock: "stock",
  mixed: "cash and stock",
  unknown: "a form not stated",
};

interface DealField {
  field: "enterpriseValue" | "revenue" | "ebitda" | "premium";
  label: string;
  kind: FigureKind;
  basis: string;
  min: number;
  max: number;
}

const DEAL_FIELDS: DealField[] = [
  { field: "enterpriseValue", label: "EV", kind: "millions", basis: "What the acquirer paid for the whole business, debt assumed included, in $ millions.", min: 0, max: 5e6 },
  { field: "revenue", label: "Revenue", kind: "millions", basis: "The target's revenue over the twelve months before the deal, in $ millions.", min: 0, max: 5e6 },
  { field: "ebitda", label: "EBITDA", kind: "millions", basis: "The target's EBITDA over the twelve months before the deal, in $ millions.", min: -5e6, max: 5e6 },
  { field: "premium", label: "Premium", kind: "percent", basis: "The offer price over the target's share price before the deal.", min: -0.9, max: 5 },
];

/** One row per deal: what was paid and for what, the multiples that follow, then the statistics. */
export function dealTable(result: PrecedentsResult, edit: Edit): Table {
  const showStatus = result.deals.some((deal) => !deal.sample);
  const columns: SheetColumn[] = [
    { key: "announced", label: "Announced", text: true },
    { key: "acquirer", label: "Acquirer", text: true },
    ...DEAL_FIELDS.slice(0, 3).map((spec) => ({ key: spec.field, label: spec.label })),
    ...DEAL_MULTIPLE_KINDS.map((kind) => ({ key: kind, label: DEAL_MULTIPLE_LABEL[kind] })),
    { key: "premium", label: "Premium" },
    ...(showStatus ? [{ key: "status", label: "Outcome", text: true }] : []),
  ];

  const words = (deal: Deal, text: string, what: string): SheetCell => ({
    value: null,
    kind: "number",
    text: text || "—",
    source: { kind: "entry", note: `${what}. Consideration offered in ${CONSIDERATION_WORDS[deal.consideration]}.${deal.sample ? " This is a sample deal: an illustration, not a real transaction." : deal.source ? ` Source: ${deal.source}.` : " No source was given for this deal."}` },
  });

  const input = (deal: Deal, spec: DealField): SheetCell => ({
    value: deal[spec.field],
    kind: spec.kind,
    min: spec.min,
    max: spec.max,
    onEdit: (next) => edit((current) => updateDeal(current, deal.id, spec.field, next)),
    source: {
      kind: "input",
      basis: `${spec.basis} ${deal.acquirer} offered ${CONSIDERATION_WORDS[deal.consideration]} for ${deal.target}${deal.announced ? ` on ${longDate(deal.announced)}` : ""}. ${dealStatus(deal)}.${includedInPrecedents(deal) ? "" : " Excluded from valuation."}${deal.sample ? " This is a sample deal: an illustration, not a real transaction." : deal.source ? ` Source: ${deal.source}.` : ""}`,
    },
  });

  const dealRows: SheetRow[] = result.deals.map((deal) => ({
    key: deal.id,
    label: includedInPrecedents(deal) ? deal.target : `${deal.target} · ${dealStatus(deal)} · excluded`,
    cells: [
      words(deal, deal.announced, "The date the deal was announced"),
      words(deal, deal.acquirer, "The acquirer"),
      ...DEAL_FIELDS.slice(0, 3).map((spec) => input(deal, spec)),
      figure(deal.multiples.evRevenue, "multiple", "Enterprise value ÷ the target's revenue.", "Needs an enterprise value and positive revenue."),
      deal.ebitdaNotMeaningful
        ? { value: null, kind: "multiple", display: "NM", source: { kind: "missing", reason: `Not meaningful: above ${NM_EBITDA_MULTIPLE}x, the target's EBITDA was too thin for the multiple to say what was paid for its earnings. Left out of the quartiles.` } }
        : figure(deal.multiples.evEbitda, "multiple", "Enterprise value ÷ the target's EBITDA, before stock-based compensation (the adjusted basis merger proxies use).", "Needs an enterprise value and positive EBITDA."),
      input(deal, DEAL_FIELDS[3]!),
      ...(showStatus ? [words(deal, dealStatus(deal), deal.outcome?.date
        ? `${dealStatus(deal)} ${deal.outcome.reported ? "by " : ""}${deal.outcome.date}. ${deal.outcome.source ?? ""}`
        : dealStatus(deal))] : []),
    ],
  }));

  const statistics: SheetRow[] = STATISTIC_ROWS.map((row) => {
    const cell = (summary: Statistics | null, kind: FigureKind): SheetCell =>
      figure(summary ? summary[row.key] : null, kind, `${row.meaning.replace("peers", "deals")} From ${summary?.count ?? 0} deals that state it.`, "No deal states this yet.");
    return {
      key: `stat-${row.key}`,
      label: row.label,
      style: row.key === "median" ? ("total" as const) : undefined,
      cells: [null, null, null, null, null, cell(result.statistics.evRevenue, "multiple"), cell(result.statistics.evEbitda, "multiple"), cell(result.statistics.premium, "percent"), ...(showStatus ? [null] : [])],
    };
  });

  return {
    columns,
    rows: [...dealRows, ...(dealRows.length > 0 ? [{ key: "section-statistics", label: "Deal statistics" }, ...statistics] : [])],
  };
}

/** The value per share each precedent method implies. */
export function precedentsImpliedTable(result: PrecedentsResult): Table {
  const rows: SheetRow[] = [];
  for (const range of result.implied) {
    const isPremium = range.method === "premium";
    rows.push(
      { key: `section-${range.method}`, label: `${range.label} · ${result.statistics[range.method]?.count ?? 0} observations` },
      {
        key: `${range.method}-applied`,
        label: isPremium ? "Premium applied" : "Deal multiple applied",
        style: "ratio",
        cells: [range.applied.low, range.applied.mid, range.applied.high].map((value) =>
          figure(value, isPremium ? "percent" : "multiple", `The deals' ${range.label.toLowerCase()}, at this point in their range.`, ""),
        ),
      },
      {
        key: `${range.method}-perShare`,
        label: "Value per share",
        style: "total",
        cells: [range.low, range.mid, range.high].map((value) =>
          figure(
            value,
            "perShare",
            isPremium
              ? "Share price × (1 + premium)."
              : `(The company's own ${range.method === "evEbitda" ? "EBITDA before stock-based compensation, the basis the deals are on," : "revenue"} × the deal multiple − net debt and other claims) ÷ diluted shares.`,
            "",
          ),
        ),
      },
    );
  }
  return { columns: QUARTILE_COLUMNS, rows };
}

/**
 * The comparables and precedents as they stand on the football field: the value
 * per share behind each bar, at the lower quartile, median and upper quartile.
 * Row keys are the bars' own ids, so a bar can select its figure.
 */
export function relativeSummaryTable(comps: CompsResult, precedents: PrecedentsResult, deals: Deal[]): Table {
  const rows: SheetRow[] = [];
  const value = (amount: number | null, formula: string): SheetCell => figure(amount, "perShare", formula, "The diluted share count is not available.");

  const onChart = comps.implied.filter((range) => CHART_MULTIPLES.includes(range.kind) && range.low.perShare !== null);
  if (onChart.length > 0) {
    rows.push({ key: "section-comps", label: "Trading comparables: value per share" });
    for (const range of onChart) {
      const label = MULTIPLE_LABEL[range.kind];
      const peers = comps.statistics[range.kind]?.count ?? 0;
      rows.push({
        key: `comps-${range.kind}`,
        label: `On the peers' ${label}`,
        style: range.kind === "evEbitda" ? "total" : undefined,
        cells: [range.low, range.mid, range.high].map((end) =>
          value(end.perShare, `This company's own figure at ${multipleText(end.multiple)} ${label}, the multiple at this point in the range of ${peers} peers, taken down to equity value per share. See the Comps tab.`),
        ),
      });
    }
  }

  const sample = deals.some((deal) => deal.sample);
  const dealRanges = chartedPrecedentRanges(precedents);
  if (dealRanges.length > 0) {
    rows.push({ key: "section-precedents", label: sample ? "Sample precedents (invented deals, not a valuation): value per share" : "Precedent transactions: value per share" });
    for (const range of dealRanges) {
      const count = precedents.statistics[range.method]?.count ?? 0;
      rows.push({
        key: `precedents-${range.method}`,
        label: range.method === "premium" ? "On the offer premiums" : `On the deals' ${range.label}`,
        style: range.method === "evEbitda" ? "total" : undefined,
        cells: [range.low, range.mid, range.high].map((amount) =>
          value(amount, `${sample ? "From sample deals, which are invented: this shows the method and is not a value for the company. " : ""}From ${count} deals. See the Precedents tab.`),
        ),
      });
    }
  }
  return { columns: QUARTILE_COLUMNS, rows };
}

const multipleText = (value: number): string => `${value.toFixed(1)}x`;
