// =============================================================================
// THE INSURER VIEWS' CELLS AND WORDS
// The cell kinds every insurer table is built from (a figure as filed, one
// derived from filed figures, one the model computed, a setting, a market
// price) and the small words the titles share. Each cell carries its source,
// or the reason it has none. Pure.
// =============================================================================

import type { SheetCell } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { sectorOf, type SectorBlockOf, type SectorStatement } from "@/data/sector";
import type { FigureKind } from "@/workspace/format";
import { millions, money, percent, perShare } from "@/workspace/format";
import type { InsurerCapitalBasis } from "@/engines/equity/insurer";
import type { InsurerEquityBasis, InsurerResults, InsurerSettings } from "@/workspace/kinds/insurer";
import type { FigureSource } from "@/workspace/store";
import { figureSource } from "@/workspace/tables/statements";
import type { Term } from "@/workspace/terms";

export const MILLION = 1_000_000;

export type InsurerEdit = (change: (settings: InsurerSettings) => InsurerSettings) => void;
export type InsurerStatement = SectorStatement<"insurer">;

export const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
export const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** Dollars to millions, or null. */
export const m = (value: number | null | undefined): number | null => (finite(value) ? value / MILLION : null);
export const ratioOf = (top: number | null | undefined, bottom: number | null | undefined): number | null => (finite(top) && finite(bottom) && bottom > 0 ? top / bottom : null);
export const amountOf = (value: SourcedValue | null | undefined): number | null => value?.value ?? null;

/** A figure the model computed, or a dash that says why it is not there. */
export function modelCell(value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: Term[], missing?: string): SheetCell {
  return finite(value)
    ? { value, kind, decimals, source: { kind: "model", formula, ...(terms ? { terms } : {}) } }
    : { value: null, kind, decimals, source: { kind: "missing", reason: missing ?? `Not available: ${lower(formula)}` } };
}

/** A figure derived from filed figures (italic), or a dash that says why it is not there. */
export function derivedCell(value: number | null | undefined, kind: FigureKind, formula: string, decimals?: number, terms?: Term[], missing?: string): SheetCell {
  return finite(value)
    ? { value, kind, decimals, source: { kind: "derived", formula, ...(terms ? { terms } : {}) } }
    : { value: null, kind, decimals, source: { kind: "missing", reason: missing ?? `Not available: ${lower(formula)}` } };
}

export type Scale = "millions" | "perShare" | "shares" | "percent";
const SCALE: Record<Scale, { kind: FigureKind; divisor: number; decimals?: number }> = {
  millions: { kind: "millions", divisor: MILLION, decimals: 0 },
  perShare: { kind: "perShare", divisor: 1 },
  shares: { kind: "shares", divisor: MILLION },
  percent: { kind: "percent", divisor: 1, decimals: 1 },
};

/** An insurer line as filed (green), or derived by the mapping with its formula (italic), with its filing. */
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

/** Words in place of a figure, with the note that says where they come from. */
export const wordsCell = (text: string, note: string): SheetCell => ({ value: null, kind: "number", display: text, source: { kind: "entry", note } });

export const priceSource = (quote: MarketQuote): FigureSource =>
  quote.manual ? { kind: "input", basis: "The share price you entered in the bar at the top." } : { kind: "market", source: quote.source, asOf: quote.asOf };

export const marketCell = (value: number | null | undefined, quote: MarketQuote): SheetCell =>
  finite(value) ? { value, kind: "perShare", source: priceSource(quote) } : { value: null, kind: "perShare", source: { kind: "missing", reason: "No share price is available." } };

// ── The insurer block ────────────────────────────────────────────────────────

export const insurerBlock = (company: CompanyFinancials): SectorBlockOf<"insurer"> | null => sectorOf(company.sector, "insurer");

/** The period the value starts from, as the spec reads it: the last twelve months where filed, else the last fiscal year. */
export const latestStatement = (company: CompanyFinancials): InsurerStatement | null => {
  const block = insurerBlock(company);
  return block ? (block.ltm ?? block.annual.at(-1) ?? null) : null;
};

// ── Words ────────────────────────────────────────────────────────────────────

/** An amount in a title, in the tables' unit, as KO's titles give it: "$85,503 million". */
export const amount = (value: number | null | undefined): string =>
  typeof value === "number" && Number.isFinite(value) ? `${value < 0 ? "−" : ""}${money()}${millions(Math.abs(value) / MILLION)} million` : "an unknown sum";

/** A figure with its article, as it is read aloud: "an 84%", "an 11.5%", "a 22.2%". */
export const withArticle = (figure: string): string => `${/^(8|1[18](?!\d))/.test(figure) ? "an" : "a"} ${figure}`;

/** A name's possessive: "Loews'", "Progressive's". */
export const possessive = (name: string): string => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** The equity a basis values, in words. */
export const BASIS_WORDS: Record<InsurerEquityBasis, { book: string; short: string; roe: string; plainRoe: string; perShare: string }> = {
  book: { book: "book value", short: "book", roe: "ROE", plainRoe: "return on equity (ROE)", perShare: "book value per share" },
  bookExAoci: { book: "book value excluding AOCI", short: "book ex-AOCI", roe: "ROE ex-AOCI", plainRoe: "return on book excluding AOCI (ROE ex-AOCI)", perShare: "book value per share excluding AOCI" },
};

/**
 * The shorthand the insurer tabs use, in plain words, for the lead exhibit where each is first met (the overview), and
 * the description of the tab that leans on it.
 */
export const INSURER_TERMS =
  "ROE is the return on equity: net income to common shareholders over their book value. P/B is the share price over book value per share, and P/E over earnings per share. AOCI (accumulated other comprehensive income) is the unrealised gain or loss on the bonds an insurer holds, carried in its equity. The combined ratio is claims (the loss ratio) and underwriting expenses (the expense ratio) over premiums earned: below 100% the insurer makes a profit on its policies before investment income.";

export const CAPITAL_WORDS: Record<InsurerCapitalBasis, { label: string; base: string; equityNeeds: string }> = {
  premiumsToEquity: { label: "Premiums to equity", base: "Premiums earned", equityNeeds: "Premiums earned ÷ target premiums to equity" },
  equityToAssets: { label: "Equity to assets", base: "Total assets less separate account assets", equityNeeds: "Target equity to assets × (total assets − separate account assets)" },
};

/** A capital ratio as its basis states it: 2.80x premiums to equity, or 8.50% equity to assets. */
export const capitalKind = (basis: InsurerCapitalBasis): { kind: FigureKind; decimals: number } => (basis === "premiumsToEquity" ? { kind: "multiple", decimals: 2 } : { kind: "percent", decimals: 2 });
export const statedText = (basis: InsurerCapitalBasis, value: number | null | undefined): string =>
  finite(value) ? (basis === "premiumsToEquity" ? `${value.toFixed(2)}x` : percent(value, 2)) : "n/a";

/** The return on the equity basis, latest. */
export const latestReturn = (results: InsurerResults): number | null =>
  results.figures ? (results.settings.equityBasis === "book" ? results.figures.roe.returnOnBook : results.figures.roeExAoci.returnOnBook) : null;

/** A method's name with its multiple spelled out, for its first use on a page: "price to earnings (P/E) against peers". */
export const plainMethod = (method: string): string => method.replace(/^P\/E\b/, "price to earnings (P/E)").replace(/^P\/B\b/, "price to book (P/B)");

/**
 * What each bar of the overview's chart is, in plain words: the spec labels its ranges in a banker's shorthand (P/B
 * against ROE, Deal P / E), which a reader outside insurance cannot read.
 */
const PLAIN_RANGE_LABEL: Record<string, string> = {
  pbOnRoe: "Peers' price to book, for its return",
  priceToBook: "Peers' price to book",
  priceToBookExAoci: "Peers' price to book excluding AOCI",
  priceEarnings: "Peers' price to earnings",
  dealPriceToBook: "Deals' price to book",
  dealPriceToBookExAoci: "Deals' price to book excluding AOCI",
  dealPriceEarnings: "Deals' price to earnings",
};
export const plainRangeLabel = (range: { id: string; label: string }): string =>
  range.id === "excessReturn" ? range.label.replace(/ book ex-AOCI$/, " book value excluding AOCI").replace(/ book$/, " book value") : (PLAIN_RANGE_LABEL[range.id] ?? range.label);

/** The headline sentence of the overview, from the results. */
export function valueTitle(results: InsurerResults, name: string, quote: MarketQuote | null): string {
  const value = results.headline.perShare;
  const method = plainMethod(results.headline.method);
  if (!finite(value)) return `${name} cannot be valued on ${method} from its filings`;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const lead = `${name} is valued at ${perShare(value)} a share on ${method}`;
  if (price === null) return `${lead}, in a range of ${perShare(results.headline.low)} to ${perShare(results.headline.high)}`;
  const gap = value / price - 1;
  const priceWords = quote!.manual ? "share price entered" : "market price";
  if (Math.abs(gap) < 0.005) return `${lead}, in line with the ${perShare(price)} ${priceWords}`;
  return `${lead}, ${percent(Math.abs(gap), 0)} ${gap >= 0 ? "above" : "below"} the ${perShare(price)} ${priceWords}`;
}
