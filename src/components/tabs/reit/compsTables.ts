// =============================================================================
// THE REIT COMPARABLES TABLES
// What each peer multiple makes the company worth (lower quartile, median and
// upper quartile, as the operating comparables use them), the peers' own
// multiples at their saved prices beside the company's, and the drivers the
// multiples sit on. The ranges are the REIT engine's. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import { median, type PeerRange, type ReitMultiples } from "@/engines/reit";
import { peerBasisNav, peerPeriodEnd, SUBTYPES, REIT_MULTIPLES, type ReitResults } from "@/workspace/kinds/reit";
import type { KindMultiple, KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, percent, perShare } from "@/workspace/format";
import { tape, term } from "@/workspace/terms";
import { derivedCell, finite, meaningful, missingCell, modelCell } from "./cells";

/** The ids of the ranges the engine gives, in the order the comparables show them. */
export type CompsRangeId = "priceToFfo" | "priceToAffo" | "evToEbitda" | "priceToNav" | "dividendYield" | "impliedCapRate";

/** Display order: the lead method first (EV/EBITDA for towers, data centres, IRM and WY), then the REIT multiples. */
export function compsOrder(lead: ReitResults["settings"]["lead"]): KindMultiple[] {
  const order: CompsRangeId[] = lead === "evToEbitda" ? ["evToEbitda", "priceToAffo", "priceToFfo", "impliedCapRate", "priceToNav", "dividendYield"] : ["priceToFfo", "priceToAffo", "impliedCapRate", "priceToNav", "dividendYield", "evToEbitda"];
  return order.map((id) => REIT_MULTIPLES.find((multiple) => multiple.id === id)!);
}

const figureKind = (multiple: KindMultiple) => (multiple.unit === "%" ? ("percent" as const) : ("multiple" as const));
const decimalsOf = (multiple: KindMultiple) => (multiple.id === "impliedCapRate" ? 2 : 1);

/** How a range's value per share is reached, in words. */
const HOW: Record<CompsRangeId, string> = {
  priceToFfo: "The peers' P/FFO × this REIT's FFO per share and unit",
  priceToAffo: "The peers' P/AFFO × this REIT's AFFO per share and unit (approximate)",
  evToEbitda: "The peers' EV/EBITDA × this REIT's EBITDA, less debt, preferred and other claims net of cash, ÷ shares and units",
  priceToNav: "The peers' price ÷ NAV × this REIT's NAV per share and unit, each at its property type's conventional cap rate",
  dividendYield: "This REIT's dividend per share ÷ the peers' dividend yield (a higher yield is a lower value)",
  impliedCapRate: "This REIT's NAV per share at the peers' implied cap rates (a higher cap rate is a lower value)",
};

export const IMPLIED_COLUMNS: SheetColumn[] = [
  { key: "count", label: "Peers" },
  { key: "lowerQuartile", label: "Lower quartile" },
  { key: "median", label: "Median" },
  { key: "upperQuartile", label: "Upper quartile" },
  { key: "low", label: "Value, low" },
  { key: "mid", label: "Value, median" },
  { key: "high", label: "Value, high" },
];

/** A yield in the implied table names its basis. */
const IMPLIED_BASIS: Record<string, string> = { impliedCapRate: ", on in-place NOI", dividendYield: ", on dividends declared" };

/** What the comparables' short forms mean, said once in the comps' lead description. */
export const COMPS_TERMS =
  "P/FFO is the share price ÷ FFO (funds from operations) per share, P/AFFO the same on adjusted FFO, P/NAV the price ÷ net asset value per share at each property type's conventional cap rate, and EV/EBITDA the enterprise value ÷ EBITDA for real estate; a cap rate is the NOI yield the price pays for the properties.";

/** Each multiple the peers give a range on: the quartiles, and the value per share at each. */
export function impliedRows(results: ReitResults): SheetRow[] {
  const ranges = results.valuation.comps as unknown as Record<CompsRangeId, PeerRange | null>;
  return compsOrder(results.settings.lead).map((multiple): SheetRow => {
    const id = multiple.id as CompsRangeId;
    const range = ranges[id];
    const kind = figureKind(multiple);
    const decimals = decimalsOf(multiple);
    const why = `Fewer than three peers have a ${multiple.label}, or this REIT has no figure to apply it to.`;
    if (!range) {
      return { key: id, label: `${multiple.label}${IMPLIED_BASIS[id] ?? ""}`, cells: IMPLIED_COLUMNS.map((_, i) => (i === 0 ? null : missingCell(i >= 4 ? "perShare" : kind, why))) };
    }
    const stats = range.statistics;
    const basis = id === "evToEbitda" ? ` ${results.evToEbitdaPeers.note}` : "";
    const quartile = (value: number, which: string): SheetCell => ({ value, kind, decimals, source: { kind: "derived", formula: `The ${which} of ${stats.count} peers' ${multiple.label}, each at its saved price.${basis}` } });
    // A yield or a cap rate gives the lower value at its upper quartile.
    const swapped = id === "dividendYield" || id === "impliedCapRate";
    const value = (amount: number, at: string): SheetCell => modelCell(amount, "perShare", `${HOW[id]}, at the ${at}`);
    return {
      key: id,
      label: id === "evToEbitda" && results.evToEbitdaPeers.basis === "sameType" ? `${multiple.label}, same-type peers` : `${multiple.label}${IMPLIED_BASIS[id] ?? ""}`,
      cells: [
        { value: stats.count, kind: "number", source: { kind: "derived", formula: `Peers with a ${multiple.label}${basis}` } },
        quartile(stats.lowerQuartile, "lower quartile"),
        quartile(stats.median, "median"),
        quartile(stats.upperQuartile, "upper quartile"),
        value(range.low, swapped ? "peers' upper quartile" : "peers' lower quartile"),
        value(range.mid, "peers' median"),
        value(range.high, swapped ? "peers' lower quartile" : "peers' upper quartile"),
      ],
    };
  });
}

/** The figure a peer table shows for a multiple: the peer's saved one, or the company's own. */
const ownFigure = (multiples: ReitMultiples, id: string): number | null => (multiples as unknown as Record<string, number | null>)[id] ?? null;

export function peerColumns(results: ReitResults): SheetColumn[] {
  return [{ key: "price", label: "Price" }, ...compsOrder(results.settings.lead).map((multiple) => ({ key: multiple.id, label: multiple.label }))];
}

/**
 * Whose figures end before the latest period in the table: each such row's words. A REIT whose latest 10-Q is not yet in
 * the SEC's company facts is compared on the quarter before.
 */
export function periodLag(results: ReitResults, peers: KindPeerFigures[]): (ticker: string) => string {
  const ends = new Map<string, string | null>([[results.ticker.toUpperCase(), results.period?.date ?? null], ...peers.map((peer) => [peer.ticker.toUpperCase(), peerPeriodEnd(peer.figures)] as [string, string | null])]);
  const latest = [...ends.values()].filter((end): end is string => end !== null).sort().at(-1) ?? null;
  return (ticker) => {
    const end = ends.get(ticker.toUpperCase()) ?? null;
    if (!latest || !end || end >= latest) return "";
    const months = (Number(latest.slice(0, 4)) - Number(end.slice(0, 4))) * 12 + Number(latest.slice(5, 7)) - Number(end.slice(5, 7));
    const behind = months <= 3 ? "a quarter behind" : `${Math.round(months / 3)} quarters behind`;
    return ` (figures to ${longDate(end)}, ${behind})`;
  };
}

/** The company's own multiples first, then each peer at its saved price, then the peers' median. */
export function peerRows(results: ReitResults, peers: KindPeerFigures[], subject: { ticker: string; name: string }, quote: { source: string; asOf: string } | null): SheetRow[] {
  const order = compsOrder(results.settings.lead);
  const basis = peerBasisNav(results);
  const own = { ...results.valuation.multiples, priceToNav: basis !== null && basis > 0 && results.price !== null ? results.price / basis : null };
  const perShareOf = results.valuation.perShare;
  const price = results.price;
  const ownFormula: Record<string, { formula: string; terms?: ReturnType<typeof tape> }> = {
    priceToFfo: { formula: "Share price ÷ FFO per share and unit", terms: tape(term("Share price", price, "perShare", "market"), term("FFO per share and unit", perShareOf.ffo, "perShare", "derived", "÷")) },
    priceToAffo: { formula: "Share price ÷ AFFO per share and unit (approximate)", terms: tape(term("Share price", price, "perShare", "market"), term("AFFO per share and unit", perShareOf.affo, "perShare", "derived", "÷")) },
    impliedCapRate: { formula: "(In-place NOI − G&A) ÷ what the price pays for the operating properties. See the Cap rate tab." },
    dividendYield: { formula: "Dividend per share ÷ share price", terms: tape(term("Dividend per share", perShareOf.dividends, "perShare", "reported"), term("Share price", price, "perShare", "market", "÷")) },
    priceToNav: { formula: `Share price ÷ NAV per share and unit at the conventional ${percent(SUBTYPES[results.subtype].capRate, 2)} cap rate. The selected cap rate affects the NAV tab only.`, terms: tape(term("Share price", price, "perShare", "market"), term("NAV per share", basis, "perShare", "model", "÷")) },
    evToEbitda: { formula: "(Market value of shares and units + debt, preferred and other claims − cash) ÷ EBITDA for real estate" },
  };
  const lag = periodLag(results, peers);
  const subjectRow: SheetRow = {
    key: subject.ticker,
    label: `${subject.name} (this REIT)${lag(subject.ticker)}`,
    style: "total",
    logo: { ticker: subject.ticker, name: subject.name },
    cells: [
      quote && price !== null ? { value: price, kind: "usdPerShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } } : missingCell("usdPerShare", "No share price is available."),
      ...order.map((multiple) => {
        const formula = ownFormula[multiple.id]!;
        return meaningful(modelCell(ownFigure(own, multiple.id), figureKind(multiple), formula.formula, formula.terms, decimalsOf(multiple), `${subject.name} has no ${multiple.label}: a figure it rests on is not filed or not positive.`), multiple.id);
      }),
    ],
  };
  const peerRow = (peer: KindPeerFigures): SheetRow => {
    const at = peer.price !== null ? `at its saved price of ${perShare(peer.price)}${peer.priceAsOf ? ` on ${longDate(peer.priceAsOf)}` : ""}` : "with no saved price";
    return {
      key: peer.ticker,
      label: `${peer.name}${lag(peer.ticker)}`,
      logo: { ticker: peer.ticker, name: peer.name },
      cells: [
        peer.price !== null ? { value: peer.price, kind: "usdPerShare", source: { kind: "market", source: "Saved share price", asOf: peer.priceAsOf ?? "" } } : missingCell("usdPerShare", `No saved price for ${peer.ticker}.`),
        ...order.map((multiple) =>
          meaningful(
            derivedCell(peer.figures[multiple.id] ?? null, figureKind(multiple), `${peer.name}'s ${multiple.label} ${at}, from its own filings on the same definitions as this REIT's`, undefined, decimalsOf(multiple), `${peer.name} has no ${multiple.label}: a figure it rests on is not filed or not positive.`),
            multiple.id,
          ),
        ),
      ],
    };
  };
  const medianRow: SheetRow = {
    key: "median",
    label: "Median of the peers",
    style: "total",
    cells: [
      null,
      ...order.map((multiple) => {
        const values = peers.map((peer) => peer.figures[multiple.id]).filter((value): value is number => finite(value) && value > 0);
        return derivedCell(values.length > 0 ? median(values) : null, figureKind(multiple), `The median ${multiple.label} of the ${values.length} peers with one`, undefined, decimalsOf(multiple), `No peer has a ${multiple.label}.`);
      }),
    ],
  };
  return [subjectRow, ...peers.map(peerRow), ...(peers.length > 0 ? [medianRow] : [])];
}

const DRIVERS: { id: string; label: string; kind: "percent" | "multiple"; formula: string }[] = [
  { id: "noiGrowth", label: "NOI growth, last year", kind: "percent", formula: "NOI in the last fiscal year ÷ NOI the year before − 1, acquisitions and sales included" },
  { id: "ffoGrowth", label: "FFO growth, last year", kind: "percent", formula: "FFO in the last fiscal year ÷ FFO the year before − 1" },
  { id: "debtToGrossAssets", label: "Debt ÷ gross assets", kind: "percent", formula: "Debt ÷ (total assets + accumulated depreciation)" },
  { id: "netDebtToEbitda", label: "Net debt ÷ EBITDA", kind: "multiple", formula: "(Debt − cash) ÷ EBITDA for real estate" },
  { id: "payoutRatio", label: "Payout of FFO", kind: "percent", formula: "Dividends per share ÷ FFO per share and unit" },
  { id: "affoPayoutRatio", label: "Payout of AFFO", kind: "percent", formula: "Dividends per share ÷ AFFO per share and unit" },
];

export const DRIVER_COLUMNS: SheetColumn[] = DRIVERS.map((driver) => ({ key: driver.id, label: driver.label }));

/** What the multiples sit on: growth, leverage and payout, the company's and each peer's. */
export function driverRows(results: ReitResults, peers: KindPeerFigures[], subject: { ticker: string; name: string }): SheetRow[] {
  const own = results.valuation.multiples as unknown as Record<string, number | null>;
  const cell = (value: number | null | undefined, driver: (typeof DRIVERS)[number], whose: string): SheetCell =>
    derivedCell(value ?? null, driver.kind, `${whose}: ${driver.formula}`, undefined, 1, `${whose} has no figure: a line it rests on is not filed.`);
  const lag = periodLag(results, peers);
  return [
    { key: subject.ticker, label: `${subject.name} (this REIT)${lag(subject.ticker)}`, style: "total", logo: { ticker: subject.ticker, name: subject.name }, cells: DRIVERS.map((driver) => cell(own[driver.id], driver, subject.name)) },
    ...peers.map((peer): SheetRow => ({ key: peer.ticker, label: `${peer.name}${lag(peer.ticker)}`, logo: { ticker: peer.ticker, name: peer.name }, cells: DRIVERS.map((driver) => cell(peer.figures[driver.id], driver, peer.name)) })),
  ];
}

const IN_A_TITLE: Record<CompsRangeId, string> = {
  priceToFfo: "P/FFO",
  priceToAffo: "P/AFFO",
  evToEbitda: "EV/EBITDA",
  priceToNav: "P/NAV",
  dividendYield: "dividend yield",
  impliedCapRate: "implied cap rate",
};

/** The comparables' title: the lead multiple's median and the range it puts the company in. */
export function compsTitle(results: ReitResults, name: string, peerCount: number): string {
  if (peerCount === 0) return `No peers are chosen for ${name} yet`;
  const ranges = results.valuation.comps as unknown as Record<CompsRangeId, PeerRange | null>;
  const lead = compsOrder(results.settings.lead).find((multiple) => ranges[multiple.id as CompsRangeId]);
  if (!lead) return `Fewer than three of the ${peerCount} peers have a multiple that can be applied to ${name}'s figures`;
  const range = ranges[lead.id as CompsRangeId]!;
  const mid = range.statistics.median;
  const shown = lead.unit === "%" ? percent(mid, lead.id === "impliedCapRate" ? 2 : 1) : `${mid.toFixed(1)}x`;
  return `Peers trade at a median ${shown} ${IN_A_TITLE[lead.id as CompsRangeId]}, which puts ${name} at ${perShare(range.low)} to ${perShare(range.high)} a share`;
}
