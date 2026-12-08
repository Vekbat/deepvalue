// =============================================================================
// COMPARABLES AND PRECEDENTS TABLES
// The rows the Comps and Precedents tabs show. Pure.
// Peer figures are in dollars and deal amounts in $ millions; every amount is
// shown in $ millions.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import {
  enterpriseValue,
  MULTIPLE_KINDS,
  MULTIPLE_LABEL,
  tradingMultiples,
  type CompsResult,
  type MultipleKind,
} from "@/engines/comps/engine";
import { DEAL_MULTIPLE_KINDS, DEAL_MULTIPLE_LABEL, type Deal, type PrecedentsResult } from "@/engines/precedents/engine";
import type { Statistics } from "@/engines/shared/statistics";
import type { FigureKind } from "@/workspace/format";
import type { WorkspaceInputs } from "@/workspace/model";
import { marketValue, tradingMetrics, type PeerFigures } from "@/workspace/peers";
import { peerPrice, type CompsView, type PeerData } from "@/workspace/relative";
import { setPeerPrice, updateDeal } from "@/workspace/store";

type Edit = (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;
interface Table {
  columns: SheetColumn[];
  rows: SheetRow[];
}

const MILLION = 1_000_000;

const figure = (value: number | null | undefined, kind: FigureKind, formula: string, why: string, decimals?: number): SheetCell => {
  const available = typeof value === "number" && Number.isFinite(value);
  return {
    value: available ? value : null,
    kind,
    decimals,
    source: available ? { kind: "model", formula } : { kind: "missing", reason: why },
  };
};

const MULTIPLE_FORMULA: Record<MultipleKind, string> = {
  evRevenue: "Enterprise value ÷ last-twelve-months revenue.",
  evEbitda: "Enterprise value ÷ last-twelve-months EBITDA.",
  evEbit: "Enterprise value ÷ last-twelve-months operating income.",
  priceEarnings: "Equity market value ÷ last-twelve-months net income.",
};
const NO_MULTIPLE = "No multiple: it needs a share price, and a positive figure to divide by.";

const STATISTIC_ROWS: { key: keyof Statistics; label: string; meaning: string }[] = [
  { key: "upperQuartile", label: "Upper quartile", meaning: "Three quarters of the peers are at or below this." },
  { key: "median", label: "Median", meaning: "Half the peers are above this and half below." },
  { key: "lowerQuartile", label: "Lower quartile", meaning: "A quarter of the peers are at or below this." },
  { key: "mean", label: "Mean", meaning: "The simple average of the peers." },
];

/** Each peer's price, value and multiples, then the statistics, then the company itself for comparison. */
export function peerTable(
  view: CompsView,
  inputs: WorkspaceInputs,
  subject: PeerFigures,
  subjectPrice: number | null,
  edit: Edit,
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
      figure(value === null ? null : value / MILLION, "millions", "Equity market value + net debt + noncontrolling interests + preferred stock.", needsPrice),
      ...MULTIPLE_KINDS.map((kind) => figure(multiples[kind], "multiple", MULTIPLE_FORMULA[kind], NO_MULTIPLE)),
    ];
  };

  const peerRows: SheetRow[] = view.peers.map((peer: PeerData) => {
    const { price } = peerPrice(peer, inputs);
    const priceCell: SheetCell =
      peer.price !== null && peer.price > 0
        ? { value: peer.price, kind: "perShare", source: { kind: "market", source: peer.priceSource ?? "a market data source", asOf: peer.priceAsOf ?? "" } }
        : {
            value: price,
            kind: "perShare",
            min: 0.01,
            max: 1_000_000,
            onEdit: (next) => edit((current) => setPeerPrice(current, peer.ticker, next)),
            source: {
              kind: "input",
              basis: `No market data source has a price for ${peer.ticker}. ${price === null ? "Enter its share price to bring it into the multiples." : "This is the share price you entered."}`,
            },
          };
    return { key: peer.ticker, label: `${peer.name} (${peer.ticker})`, cells: [priceCell, ...valuation(peer, price)] };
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

/** What each peer's multiples are built from, with the company's own figures beside them. */
export function peerFiguresTable(view: CompsView, subject: PeerFigures): Table {
  const columns: SheetColumn[] = [
    { key: "revenue", label: "Revenue" },
    { key: "ebitda", label: "EBITDA" },
    { key: "ebit", label: "Operating income" },
    { key: "netIncome", label: "Net income" },
    { key: "claims", label: "Net debt and other claims" },
    { key: "shares", label: "Diluted shares (m)" },
  ];
  const row = (figures: PeerFigures): SheetRow => {
    const from = `From ${figures.ticker}'s SEC filings, ${figures.period}. Open ${figures.ticker} to see the filing behind each figure.`;
    const missing = `Not available from ${figures.ticker}'s filings.`;
    const amount = (value: number | null): SheetCell => figure(value === null ? null : value / MILLION, "millions", from, missing);
    return {
      key: `figures-${figures.ticker}`,
      label: `${figures.name} (${figures.ticker})`,
      cells: [
        amount(figures.revenue),
        amount(figures.ebitda),
        amount(figures.ebit),
        amount(figures.netIncome),
        figure(figures.netDebtAndOtherClaims === null ? null : figures.netDebtAndOtherClaims / MILLION, "millions", `Total debt − cash + noncontrolling interests + preferred stock. ${from}`, missing),
        figure(figures.dilutedShares === null ? null : figures.dilutedShares / MILLION, "shares", from, missing),
      ],
    };
  };
  return {
    columns,
    rows: [...view.peers.map(row), { key: "section-subject", label: "For comparison" }, { ...row(subject), key: "figures-subject" }],
  };
}

const QUARTILE_COLUMNS: SheetColumn[] = [
  { key: "low", label: "Lower quartile" },
  { key: "mid", label: "Median" },
  { key: "high", label: "Upper quartile" },
];

/** The value per share each multiple implies, at the peers' lower quartile, median and upper quartile. */
export function compsImpliedTable(result: CompsResult): Table {
  const rows: SheetRow[] = [];
  for (const range of result.implied) {
    const label = MULTIPLE_LABEL[range.kind];
    const ends = [range.low, range.mid, range.high];
    const onEquity = range.kind === "priceEarnings";
    rows.push(
      { key: `section-${range.kind}`, label },
      { key: `${range.kind}-multiple`, label: "Peer multiple applied", style: "ratio", cells: ends.map((end) => figure(end.multiple, "multiple", `The peers' ${label}, at this point in their range.`, "")) },
      ...(onEquity
        ? []
        : [{ key: `${range.kind}-ev`, label: "Enterprise value ($ millions)", cells: ends.map((end) => figure(end.enterpriseValue === null ? null : end.enterpriseValue / MILLION, "millions", "The company's own figure × the peer multiple.", "")) }]),
      {
        key: `${range.kind}-equity`,
        label: "Equity value ($ millions)",
        cells: ends.map((end) => figure(end.equityValue / MILLION, "millions", onEquity ? "The company's net income × the peer multiple." : "Enterprise value − net debt − noncontrolling interests − preferred stock.", "")),
      },
      {
        key: `${range.kind}-perShare`,
        label: "Value per share",
        style: "total",
        cells: ends.map((end) => figure(end.perShare, "perShare", "Equity value ÷ diluted shares.", "The diluted share count is not available.")),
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
  { field: "enterpriseValue", label: "Enterprise value", kind: "millions", basis: "What the acquirer paid for the whole business, debt assumed included, in $ millions.", min: 0, max: 5e6 },
  { field: "revenue", label: "Revenue", kind: "millions", basis: "The target's revenue over the twelve months before the deal, in $ millions.", min: 0, max: 5e6 },
  { field: "ebitda", label: "EBITDA", kind: "millions", basis: "The target's EBITDA over the twelve months before the deal, in $ millions.", min: -5e6, max: 5e6 },
  { field: "premium", label: "Premium paid", kind: "percent", basis: "The offer price over the target's share price before the deal.", min: -0.9, max: 5 },
];

/** One row per deal: what was paid and for what, the multiples that follow, then the statistics. */
export function dealTable(result: PrecedentsResult, edit: Edit): Table {
  const columns: SheetColumn[] = [
    ...DEAL_FIELDS.slice(0, 3).map((spec) => ({ key: spec.field, label: spec.label })),
    ...DEAL_MULTIPLE_KINDS.map((kind) => ({ key: kind, label: DEAL_MULTIPLE_LABEL[kind] })),
    { key: "premium", label: "Premium paid" },
  ];

  const input = (deal: Deal, spec: DealField): SheetCell => ({
    value: deal[spec.field],
    kind: spec.kind,
    min: spec.min,
    max: spec.max,
    onEdit: (next) => edit((current) => updateDeal(current, deal.id, spec.field, next)),
    source: {
      kind: "input",
      basis: `${spec.basis} ${deal.target}, acquired by ${deal.acquirer}${deal.announced ? `, announced ${deal.announced}` : ""}; paid in ${CONSIDERATION_WORDS[deal.consideration]}.${deal.sample ? " This is a sample deal: an illustration, not a real transaction." : deal.source ? ` Source: ${deal.source}.` : ""}`,
    },
  });

  const dealRows: SheetRow[] = result.deals.map((deal) => ({
    key: deal.id,
    label: deal.target,
    cells: [
      ...DEAL_FIELDS.slice(0, 3).map((spec) => input(deal, spec)),
      figure(deal.multiples.evRevenue, "multiple", "Enterprise value ÷ the target's revenue.", "Needs an enterprise value and positive revenue."),
      figure(deal.multiples.evEbitda, "multiple", "Enterprise value ÷ the target's EBITDA.", "Needs an enterprise value and positive EBITDA."),
      input(deal, DEAL_FIELDS[3]!),
    ],
  }));

  const statistics: SheetRow[] = STATISTIC_ROWS.map((row) => {
    const cell = (summary: Statistics | null, kind: FigureKind): SheetCell =>
      figure(summary ? summary[row.key] : null, kind, `${row.meaning.replace("peers", "deals")} From ${summary?.count ?? 0} deals that state it.`, "No deal states this yet.");
    return {
      key: `stat-${row.key}`,
      label: row.label,
      style: row.key === "median" ? ("total" as const) : undefined,
      cells: [null, null, null, cell(result.statistics.evRevenue, "multiple"), cell(result.statistics.evEbitda, "multiple"), cell(result.statistics.premium, "percent")],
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
      { key: `section-${range.method}`, label: range.label },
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
          figure(value, "perShare", isPremium ? "Share price × (1 + premium)." : "(The company's own figure × the deal multiple − net debt and other claims) ÷ diluted shares.", ""),
        ),
      },
    );
  }
  return { columns: QUARTILE_COLUMNS, rows };
}
