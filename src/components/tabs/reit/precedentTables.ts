// The REIT deals: each deal's stated cap rate and P/FFO with its filing, and what their quartiles make this REIT worth. Pure.

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { KindDeal } from "@/data/precedents/kinds/types";
import type { PeerRange } from "@/engines/reit";
import type { ReitResults } from "@/workspace/kinds/reit";
import { longDate, percent, perShare } from "@/workspace/format";
import { finite, missingCell, modelCell } from "./cells";

const MULTIPLES = [
  { id: "capRate", label: "Cap rate", shown: "Cap rate, as stated", kind: "percent" as const, decimals: 2, how: "This REIT's NAV per share at the deals' cap rates (a higher cap rate is a lower value)" },
  { id: "priceToFfo", label: "P / FFO", shown: "P / FFO", kind: "multiple" as const, decimals: 1, how: "The deals' price to FFO × this REIT's FFO per share and unit" },
];

export const PRECEDENT_COLUMNS: SheetColumn[] = [
  { key: "count", label: "Deals" },
  { key: "lowerQuartile", label: "Lower quartile" },
  { key: "median", label: "Median" },
  { key: "upperQuartile", label: "Upper quartile" },
  { key: "low", label: "Value, low" },
  { key: "mid", label: "Value, median" },
  { key: "high", label: "Value, high" },
];

export function precedentRangeRows(results: ReitResults): SheetRow[] {
  const ranges: Record<string, PeerRange | null> = { capRate: results.valuation.precedents.capRate, priceToFfo: results.valuation.precedents.priceToFfo };
  return MULTIPLES.map((multiple): SheetRow => {
    const range = ranges[multiple.id];
    const why = `Fewer than three deals state a ${multiple.label.toLowerCase()}, or this REIT has no figure to apply it to.`;
    if (!range) return { key: multiple.id, label: multiple.shown, cells: PRECEDENT_COLUMNS.map((_, i) => (i === 0 ? null : missingCell(i >= 4 ? "perShare" : multiple.kind, why))) };
    const stats = range.statistics;
    const quartile = (value: number, which: string): SheetCell => ({ value, kind: multiple.kind, decimals: multiple.decimals, source: { kind: "derived", formula: `The ${which} of ${stats.count} deals' ${multiple.label.toLowerCase()}, as the advisers stated them` } });
    const swapped = multiple.id === "capRate";
    return {
      key: multiple.id,
      label: multiple.shown,
      cells: [
        { value: stats.count, kind: "number", source: { kind: "derived", formula: `Deals stating a ${multiple.label.toLowerCase()}` } },
        quartile(stats.lowerQuartile, "lower quartile"),
        quartile(stats.median, "median"),
        quartile(stats.upperQuartile, "upper quartile"),
        modelCell(range.low, "perShare", `${multiple.how}, at the deals' ${swapped ? "upper" : "lower"} quartile`),
        modelCell(range.mid, "perShare", `${multiple.how}, at the deals' median`),
        modelCell(range.high, "perShare", `${multiple.how}, at the deals' ${swapped ? "lower" : "upper"} quartile`),
      ],
    };
  });
}

/** A name longer than this is cut at its last whole word within it, with an ellipsis; the full name stays in the source. */
export const NAME_LENGTH = 22;

/** An acquirer's name as the deal table shows it: whole, or cut at a word with an ellipsis. */
export function shortName(name: string): string {
  if (name.length <= NAME_LENGTH) return name;
  const cut = name.slice(0, NAME_LENGTH + 1).lastIndexOf(" ");
  return `${name.slice(0, cut > 0 ? cut : NAME_LENGTH).replace(/[\s,.;:&-]+$/, "")}…`;
}

/** What the deals' short forms mean, said once in the precedents' lead description. */
export const PRECEDENT_TERMS =
  "A deal's cap rate is the NOI yield its price paid for the properties (NOI is rent less property costs), as the advisers stated it in the merger filing; P/FFO is the price ÷ FFO (funds from operations), net income with real estate depreciation and gains on sale taken out.";

export function dealColumns(): SheetColumn[] {
  return [
    { key: "acquirer", label: "Acquirer", text: true },
    { key: "announced", label: "Announced", text: true },
    { key: "equityValue", label: "Equity value, $m" },
    ...MULTIPLES.map((multiple) => ({ key: multiple.id, label: multiple.shown })),
  ];
}

export function dealRows(deals: KindDeal[]): SheetRow[] {
  return [...deals]
    .sort((a, b) => b.announced.localeCompare(a.announced))
    .map((deal): SheetRow => {
      const filing = { kind: "reported" as const, tag: "Adviser's analysis in the merger filing", form: deal.filing.form, filed: deal.filing.filed, accession: deal.filing.accession, url: deal.filing.url, end: deal.announced };
      const quote = (id: string) => deal.quotes.find((entry) => entry.metric === id)?.words;
      return {
        key: deal.id,
        label: deal.target,
        cells: [
          { value: null, kind: "number", text: shortName(deal.acquirer), source: { kind: "entry", note: `The acquirer, as the ${deal.filing.form} names it: ${deal.acquirer}.` } },
          { value: null, kind: "number", text: longDate(deal.announced), source: { kind: "entry", note: `Announced, as the ${deal.filing.form} states it.` } },
          finite(deal.equityValue)
            ? { value: deal.equityValue / 1e6, kind: "millions", source: deal.equityValueDerived ? { kind: "derived", formula: "The per-share price × the target's shares, from the merger filing" } : { ...filing, ...(quote("equityValue") ? { note: quote("equityValue") } : {}) } }
            : missingCell("millions", "The filing does not state an equity value."),
          ...MULTIPLES.map((multiple) =>
            finite(deal.multiples[multiple.id])
              ? { value: deal.multiples[multiple.id]!, kind: multiple.kind, decimals: multiple.decimals, source: { ...filing, ...(quote(multiple.id) ? { note: quote(multiple.id) } : {}) } }
              : missingCell(multiple.kind, `The filing does not state a ${multiple.label.toLowerCase()} for this deal.`),
          ),
        ],
      };
    });
}

export function dealTitle(results: ReitResults, name: string, count: number): string {
  const cap = results.valuation.precedents.capRate;
  const ffo = results.valuation.precedents.priceToFfo;
  if (cap) return `REIT deals were struck at a median ${percent(cap.statistics.median, 2)} cap rate, which puts ${name} at ${perShare(cap.low)} to ${perShare(cap.high)} a share`;
  if (ffo) return `REIT deals were struck at a median ${ffo.statistics.median.toFixed(1)}x FFO, which puts ${name} at ${perShare(ffo.low)} to ${perShare(ffo.high)} a share`;
  return `${count} REIT ${count === 1 ? "deal is" : "deals are"} saved; three with the same multiple are needed to value ${name} on them`;
}
