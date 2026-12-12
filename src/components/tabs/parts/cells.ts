// =============================================================================
// THE PARTS VIEWS' CELLS AND WORDS
// The cell kinds every sum-of-the-parts table is built from (a figure as
// filed, one derived from filed figures, one the model computed, a setting, a
// market price) and the small words the titles share, as the other kinds'
// views write them. Each cell carries its source, or the reason it has none.
// Pure.
// =============================================================================

import type { SheetCell } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { sectorOf, type SectorBlockOf, type SectorStatement } from "@/data/sector";
import type { PartMethod, PartResult } from "@/engines/parts";
import type { PartsResults, PartsSettings } from "@/workspace/kinds/parts";
import type { FigureKind } from "@/workspace/format";
import { millions, money, percent, perShare } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { figureSource } from "@/workspace/tables/statements";
import type { Term } from "@/workspace/terms";

export const MILLION = 1_000_000;

export type PartsEdit = (change: (settings: PartsSettings) => PartsSettings) => void;
export type PartsStatement = SectorStatement<"parts">;
export type Part = PartResult<FigureSource>;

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

/** A figure that entered the sum, in millions, with the source the spec gave it (filed, derived, or missing with why). */
export function sourcedCell(value: number | null | undefined, source: FigureSource, kind: FigureKind = "millions", decimals = 0): SheetCell {
  if (!finite(value)) return { value: null, kind, source: source.kind === "missing" ? source : { kind: "missing", reason: "Not filed for the latest period." } };
  return { value: kind === "millions" ? value / MILLION : kind === "shares" ? value / MILLION : value, kind, decimals: kind === "millions" ? decimals : undefined, source };
}

export type Scale = "millions" | "perShare" | "shares" | "percent";
const SCALE: Record<Scale, { kind: FigureKind; divisor: number; decimals?: number }> = {
  millions: { kind: "millions", divisor: MILLION, decimals: 0 },
  perShare: { kind: "perShare", divisor: 1 },
  shares: { kind: "shares", divisor: MILLION },
  percent: { kind: "percent", divisor: 1, decimals: 1 },
};

/** A line as filed (green), or derived by the mapping with its formula (italic), with its filing. */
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

/** Words set left in a text column, with the note that says where they come from. */
export const textCell = (text: string, note: string): SheetCell => ({ value: null, kind: "number", text, source: { kind: "entry", note } });

export const priceSource = (quote: MarketQuote): FigureSource =>
  quote.manual ? { kind: "input", basis: "The share price you entered in the bar at the top." } : { kind: "market", source: quote.source, asOf: quote.asOf };

export const marketCell = (value: number | null | undefined, quote: MarketQuote): SheetCell =>
  finite(value) ? { value, kind: "perShare", source: priceSource(quote) } : { value: null, kind: "perShare", source: { kind: "missing", reason: "No share price is available." } };

// ── The parts block ──────────────────────────────────────────────────────────

export const partsBlock = (company: CompanyFinancials): SectorBlockOf<"parts"> | null => sectorOf(company.sector, "parts");

/** The period the value starts from, as the spec reads it: the last twelve months where filed, else the last fiscal year. */
export const latestStatement = (company: CompanyFinancials): PartsStatement | null => {
  const block = partsBlock(company);
  return block ? (block.ltm ?? block.annual.at(-1) ?? null) : null;
};

/** A line the parts statement may carry beyond the contract's, read by name. */
export const lineOf = (statement: PartsStatement | null | undefined, name: string): SourcedValue | null => {
  const value = statement ? (statement as unknown as Record<string, unknown>)[name] : null;
  return value && typeof value === "object" && typeof (value as SourcedValue).value === "number" ? (value as SourcedValue) : null;
};

// ── Words ────────────────────────────────────────────────────────────────────

/** A figure with its article, as it is read aloud: "an 84%", "an 11.5%", "a 22.2%". */
export const withArticle = (figure: string): string => `${/^(8|1[18](?!\d))/.test(figure) ? "an" : "a"} ${figure}`;

/** A name's possessive: "Ares'", "Blackstone's". */
export const possessive = (name: string): string => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** An amount in a title, in the tables' unit, as KO's titles give it: "$130,741 million"; a negative in parentheses, as the tables write it. */
export const amount = (value: number | null | undefined): string =>
  finite(value) ? `${value < 0 ? "(" : ""}${money()}${millions(Math.abs(value) / MILLION)} million${value < 0 ? ")" : ""}` : "an unknown sum";

/** Words joined as a list is read: "a", "a and b", "a, b and c". */
export const listed = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** How a part is valued, in the few words of the parts table's method column. */
export function methodWords(part: Part): string {
  const method: PartMethod = part.method;
  switch (method) {
    case "multiple":
      return part.multipleLabel ?? "Multiple of earnings";
    case "bookMultiple":
      return "Multiple of book";
    case "insurer":
      return part.multipleLabel ? `Insurer: ${part.multipleLabel}` : "Insurer: price to book";
    case "marketValue":
      return part.taxRate ? "Market less tax on the gain" : "Market value";
    case "faceValue":
      return part.haircut ? `Face less ${percent(part.haircut.value, 0)}` : "Face value";
  }
}

/** A part's method as short as a table column holds it ("Market less tax", "P/B ex-AOCI"); methodWords gives it in full. */
export function methodShort(part: Part): string {
  const method: PartMethod = part.method;
  switch (method) {
    case "multiple":
      return part.multipleLabel ?? "Earnings multiple";
    case "bookMultiple":
      return "Multiple of book";
    case "insurer":
      return part.multipleLabel ?? "Price to book";
    case "marketValue":
      return part.taxRate ? "Market less tax" : "Market value";
    case "faceValue":
      return part.haircut ? `Face less ${percent(part.haircut.value, 0)}` : "Face value";
  }
}

/**
 * The terms the parts pages use, one plain sentence each, for the Overview's and the Comps tab's leads: fee-related
 * earnings and P / FRE, carried interest and the performance-fee haircut, exchangeable units and AOCI where the company
 * has them, and Berkshire's float; EV/EBITDA for every company.
 */
export function termWords(results: PartsResults): string {
  const parts = results.valuation.parts;
  const shares = results.valuation.bridge.steps.find((step) => step.label === "Shares")?.formula ?? "";
  const words: string[] = [];
  if (results.family === "altManager") {
    words.push(
      "Fee-related earnings (FRE) are the profit a manager makes on the fees its funds pay it year after year; price to fee-related earnings (P / FRE) is the share price over that profit per share.",
      "Carried interest is the manager's share of its funds' gains, paid when the investments are sold; the performance-fee haircut is the part of the carried interest earned but not yet paid that the value takes off, for the tax due and the wait until it is paid.",
    );
    if (/exchangeable/i.test(shares)) words.push("Exchangeable units are units of the operating partnership that their holders can swap one for one for shares, so they are counted with the shares.");
    if (parts.some((part) => part.method === "insurer")) words.push("AOCI (accumulated other comprehensive income) is the unrealized gain or loss on the insurer's bonds carried in its equity; the insurer is valued on its book value without it.");
    if (results.measureWords) words.push(results.measureWords);
  } else if (parts.some((part) => part.claims.some((claim) => /float/i.test(claim.label)))) {
    words.push("The float is the premiums the insurers hold before they pay claims: it funds investments counted in other parts and is owed to policyholders, so it is taken off the insurance investments.");
  }
  words.push("EV/EBITDA is a business's value, debt included, over its earnings before interest, tax, depreciation and amortization.");
  return words.join(" ");
}

/**
 * Why a part is negative, in one line (Berkshire's insurance investments less the float): the claim it carries is larger
 * than what it values, because the claim also funds investments counted in other parts. Null where no part is negative.
 */
export function negativePartWords(results: PartsResults): string | null {
  const negative = results.valuation.parts.filter((part) => part.included && part.value !== null && part.value < 0 && part.claims.length > 0);
  if (!negative.length) return null;
  const others = results.valuation.parts.filter((part) => part.included && (part.method === "marketValue" || part.method === "faceValue")).map((part) => `${part.label.charAt(0).toLowerCase()}${part.label.slice(1)}`);
  return negative
    .map(
      (part) =>
        `${part.label} is negative, in parentheses, because the ${part.claims.map((claim) => claim.label.toLowerCase()).join(" and ")} it owes is larger than the investments valued in it: ${
          part.claims.length === 1 ? "it also funds" : "they also fund"
        } ${others.length ? listed(others) : "investments counted in other parts"}, which are counted in their own parts.`,
    )
    .join(" ");
}

/** The parts the sum leaves out because a figure is not filed (never counted as zero). */
export const unvaluedParts = (results: PartsResults): Part[] => results.valuation.parts.filter((part) => part.included && part.value === null);

/** Parts excluded pending reconciliation of a comparable book value. */
export const nothingParts = (results: PartsResults): Part[] => results.valuation.parts.filter((part) => !part.included && part.metric === null);

/** The parts the reader has taken out of the sum: out now, and in on the starting settings (an optional part, off from the start, is not one). */
export const excludedParts = (results: PartsResults, starting?: PartsSettings): Part[] =>
  results.valuation.parts.filter((part) => !part.included && part.metric !== null && (starting?.parts.find((p) => p.id === part.id)?.included ?? true));

/** ", excluding Global Atlantic" where a part is out of the sum for want of any figure; else "". */
export const excludingWords = (results: PartsResults): string => {
  const nothing = nothingParts(results);
  return nothing.length ? `, excluding ${listed(results.excluded.length ? results.excluded.map((x) => x.name) : nothing.map((part) => part.label))}` : "";
};

/** The headline sentence of the overview, from the results. */
export function valueTitle(results: PartsResults, name: string, quote: MarketQuote | null): string {
  const value = results.headline.perShare;
  if (!finite(value) && finite(results.valuation.bridge.perShare)) return `${name} · Partial sum of ${perShare(results.valuation.bridge.perShare)} a share${excludingWords(results)}`;
  if (!finite(value)) return `${name} cannot be valued as the sum of its parts from its filings`;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const unvalued = unvaluedParts(results);
  const lead = `${name}'s parts add to ${perShare(value)} a share${excludingWords(results)}${unvalued.length ? `, before ${listed(unvalued.map((part) => part.label))}` : ""}`;
  if (price === null) return `${lead}, in a range of ${perShare(results.headline.low)} to ${perShare(results.headline.high)}`;
  const gap = value / price - 1;
  const priceWords = quote!.manual ? "share price entered" : "market price";
  if (Math.abs(gap) < 0.005) return `${lead}, in line with the ${perShare(price)} ${priceWords}`;
  return `${lead}, ${percent(Math.abs(gap), 0)} ${gap >= 0 ? "above" : "below"} the ${perShare(price)} ${priceWords}`;
}
