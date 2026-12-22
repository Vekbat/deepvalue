// =============================================================================
// DEAL EXTRACTION: WHAT IS ASKED FOR, AND HOW THE ANSWER IS CHECKED
// The schema Claude fills when it reads a deal announcement, the instructions
// it is given, and the check that every figure it returns is backed by a
// passage that is really in the text. No network here: this file is pure, so
// the check can be tested without a key.
//
// The product's claim is that every number is traceable. A model's reading of
// a filing only meets that claim if each figure comes with the words it was
// read from, and those words are confirmed to be in the filing.
// =============================================================================

import { z } from "zod";
import { FIGURE_FIELDS, type CheckedExtraction, type CheckedFigure, type FigureField, type FigureStatus } from "./dealResult";

export * from "./dealResult";

/** One figure read from the text: the value, the passage it was read from, and what it measures. */
const Figure = z.object({
  value: z.number().nullable().describe("The figure, in the unit the field asks for. Null when the text does not state it."),
  quote: z
    .string()
    .nullable()
    .describe("The passage the figure was read from, copied from the text character for character, at most 300 characters. Null when the figure is null."),
  basis: z
    .string()
    .nullable()
    .describe('What the figure measures when that needs saying, for example "fiscal year 2023", "last twelve months to 30 September 2023", "includes assumed net debt". Null when there is nothing to add.'),
});

export const DealExtractionSchema = z.object({
  target: z.string().nullable().describe("The company being acquired, as named in the text."),
  acquirer: z.string().nullable().describe("The company or sponsor making the acquisition, as named in the text."),
  announced: z.string().nullable().describe("The date the deal was announced, as YYYY-MM-DD. Null when the text gives no date."),
  consideration: z.enum(["cash", "stock", "mixed", "unknown"]).describe("How the price is paid."),
  enterpriseValueMillions: Figure.describe("Total value of the transaction including debt assumed, in millions of US dollars."),
  equityValueMillions: Figure.describe("Value of the equity purchased, in millions of US dollars."),
  offerPricePerShare: Figure.describe("Price offered for each share of the target, in US dollars."),
  premiumPercent: Figure.describe("Premium of the offer over the target's share price before the deal, in percent: 30 for 30%."),
  revenueMillions: Figure.describe("The target's revenue for the latest full period the text gives, in millions of US dollars."),
  ebitdaMillions: Figure.describe("The target's EBITDA for the latest full period the text gives, in millions of US dollars."),
  notes: z.string().describe("Anything the analyst should know before using these figures: ambiguity, a figure that is the acquirer's rather than the target's, more than one candidate value. Empty when there is nothing."),
});

export type DealExtraction = z.infer<typeof DealExtractionSchema>;
export type ExtractedFigure = z.infer<typeof Figure>;


/** The standing instructions. Kept free of anything that changes between requests, so they can be cached. */
export const EXTRACTION_SYSTEM = `You read announcements of company acquisitions (press releases, 8-K exhibits, merger proxy excerpts) and record the terms of the deal for an analyst building a table of precedent transactions.

The analyst will use your figures to compute valuation multiples, so a wrong figure is worse than a missing one. Record a figure only when the text states it. Do not compute a figure the text does not give: no enterprise value built from a share price and a share count, no premium worked out from two prices, no EBITDA backed out of a multiple. If the text gives a multiple but not the EBITDA, leave EBITDA null and mention the multiple in the notes.

For every figure you record, copy the passage you read it from, character for character, so the analyst can find it in the text. The passage must contain the number itself with its unit, scale and field name. Keep it to the sentence or clause that states the figure.

Units: amounts in millions of US dollars (so $68.7 billion is 68700), the premium in percent (so 45% is 45), the offer price in dollars a share. If an amount is in another currency, leave it null and say so in the notes.

Revenue and EBITDA are the target's, not the acquirer's and not the combined company's. Say in the basis which period each covers. A projected or "expected" figure is not a reported one: leave the field null and mention it in the notes.

Where the text gives both an equity value and a total value including debt, record both in their own fields. Where it gives one "transaction value" without saying which, put it in the enterprise value only if the text says it includes debt; otherwise leave both null and explain the ambiguity in the notes.

If the text is not about an acquisition, return nulls and say so in the notes.`;

export const extractionUserMessage = (text: string): string =>
  `Record the terms of the deal announced in the text between the markers.\n\n<<<TEXT\n${text}\nTEXT>>>`;

/** The longest text accepted, in characters. A full merger proxy is longer; the announcement or its summary of terms is what is wanted. */

// ── Checking the answer against the text ────────────────────────────────────


/** Text reduced to what matters for finding a passage: lower case, one space between words, plain quotes and dashes. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SCALE_WORDS: [RegExp, number][] = [
  [/^\s*(trillion|tn)\b/, 1_000_000],
  [/^\s*(billion|bn)\b/, 1_000],
  [/^\s*b\b/, 1_000],
  [/^\s*(million|mn|mm)\b/, 1],
  [/^\s*m\b/, 1],
  [/^\s*(thousand|k)\b/, 0.001],
];

/**
 * Every number in a passage, as the amounts it could stand for: the bare
 * number, and, where a scale word follows it, the amount in millions.
 */
export function numbersIn(passage: string): { bare: number; inMillions: number | null }[] {
  const found: { bare: number; inMillions: number | null }[] = [];
  const text = normalise(passage);
  const pattern = /\d[\d,]*(?:\.\d+)?/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const bare = Number(match[0].replace(/,/g, ""));
    if (!Number.isFinite(bare)) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 12);
    const scale = SCALE_WORDS.find(([word]) => word.test(after))?.[1] ?? null;
    found.push({ bare, inMillions: scale === null ? null : bare * scale });
  }
  return found;
}

// Classify each token in its own context. One release may put the enterprise
// and equity amounts, or both target metrics, in the same sentence.
const LABELS: Record<FigureField, string> = {
  enterpriseValueMillions: "enterprise value|ev|value of the enterprise",
  equityValueMillions: "equity value|value of (?:the )?equity",
  offerPricePerShare: "offer price|price offered|consideration per share|per[- ]share consideration",
  premiumPercent: "premium",
  revenueMillions: "(?:net )?(?:sales|revenues?)",
  ebitdaMillions: "(?:adjusted )?ebitda",
};

/** What a wording needs besides the quote: the companies, and what the announcement says around the passage. */
interface DealContext { target: string; acquirer: string; before: string; after: string }

const DEBT_ASIDE = "(?:including|inclusive of) (?:the )?(?:assumption of |assumed )?(?:net )?debt";
/** "enterprise value, including net debt, of the transaction is": the aside must be followed by a verb, so the "$410 million" of "including net debt of $410 million" is never the enterprise value. */
const ENTERPRISE_VALUE_IS = new RegExp(`\\benterprise value(?:,? ${DEBT_ASIDE},?| of the (?:transaction|deal|merger|acquisition),?)+ (?:is|was|totals|totaled)(?: approximately| about| nearly| around| roughly)?$`);
const INCLUDES_DEBT = /\b(?:including|includes|inclusive of)\b(?:[^.;]|\.\d)*\bdebt\b|\benterprise value\b/;
/** The word a company is called by: "hess" for "Hess Corporation". Empty when the name does not give a usable one. */
const calledBy = (name: string) => normalise(name).replace(/^the /, "").match(/^[a-z][a-z0-9&'-]{2,}/)?.[0] ?? "";

/** The price of all the shares, in the wordings that say so without the words "equity value". */
function statesEquityValue(left: string, right: string, context: DealContext | null): boolean {
  if (INCLUDES_DEBT.test((context?.before ?? "") + " " + left + " $ " + right)) return false;
  // "a transaction valued at $53 billion, or $171 per share": an amount restated per share is the value of the shares.
  if (/\b(?:transaction|deal|merger|acquisition) valued at(?: approximately| about)?$/.test(left) && /^,? or (?:approximately |about )?\$\d[\d,.]* per share\b/.test(right))
    return !INCLUDES_DEBT.test(right + (context?.after ?? "").split(/[;!?]|\.(?!\d)/)[0]!);
  // "values VMware at $61 billion. In addition, Broadcom will assume $8 billion of net debt": the debt is on top.
  const target = calledBy(context?.target ?? "");
  const values = left.match(/\bvalues ([a-z][a-z0-9&'-]+) at(?: approximately| about)?$/)?.[1];
  const after = right + (context?.after ?? "");
  return Boolean(target) && values === target && !INCLUDES_DEBT.test(after.split(/[;!?]|\.(?!\d)/)[0]!)
    && /^[^.]*(?:\.\d[^.]*)*\. in addition,[^.;]*\bassume\b[^.;]*(?:\.\d[^.;]*)*\bdebt\b/.test(after);
}

/** "$229 per Seagen share": the target's share, never the buyer's. */
function perTargetShare(right: string, context: DealContext | null): boolean {
  const target = calledBy(context?.target ?? "");
  const named = right.match(/^(?: in cash)? (?:per|for each) ([a-z][a-z0-9&'-]+) (?:common )?share\b/)?.[1];
  return Boolean(target) && named === target && named !== calledBy(context?.acquirer ?? "");
}

function labelled(field: FigureField, left: string, right: string, context: DealContext | null) {
  const label = "(?:" + LABELS[field] + ")";
  const before = new RegExp("\\b" + label + "\\b(?: (?:of|is|was|at|totaled|totalled|equal to|amounted to|approximately|about|nearly|around|roughly|estimated at|paid|valued at))*[:= ]*$");
  const after = new RegExp("^\\s*(?:in |of |total |acquisition |purchase |offer |cash )*" + label + "\\b");
  if (before.test(left) || after.test(right)) return true;
  if (field === "equityValueMillions") return statesEquityValue(left, right, context);
  if (field === "enterpriseValueMillions" && ENTERPRISE_VALUE_IS.test(left)) return true;
  if (field === "offerPricePerShare")
    return (/^(?: in cash)? (?:a|per|for each) (?:common |outstanding )?share\b/.test(right) || perTargetShare(right, context))
      && !/\b(?:closing|unaffected|market|reference|prior|last) (?:stock |share )?price(?: of| was| is)?$/.test(left);
  // A deal value without an explicit debt bridge is ambiguous. Require the
  // inclusion to modify this amount, rather than another amount in the quote.
  return field === "enterpriseValueMillions"
    && /\b(?:transaction|deal|total) value(?: of| is| was)?(?: approximately)?$/.test(left)
    && /^,? (?:including|inclusive of) (?:the )?(?:assumption of |assumed )?(?:net )?debt\b/.test(right);
}

const TOKEN = /(?<![\w.,])([-(]?)(us\s*\$|usd\s*\$?|\$)?\s*(-?)(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(%|percent\b|trillion|tn|billion|bn|b|million|mn|mm|m|thousand|k)(?![a-z]))?(?!\w|[.,]\d)/g;
// Only binary floating-point conversion noise is tolerated. Never round a
// different number into agreement, even for large transactions.
const sameAmount = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b)
  && Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));

function supports(field: FigureField, value: number, quote: string, requireLabel: boolean, context: DealContext | null = null) {
  const text = normalise(quote);
  if (text.length > 300 || /[£¥€₹]|\b(?:cad|aud|nzd|eur|gbp|hkd|jpy|canadian|australian|singapore|hong kong|euros?|pounds?|yen|yuan|francs?|rupees?|pesos?|sterling)\b|\b(?:hk|a|c|s)\$/.test(text)) return false;
  if ((field === "revenueMillions" || field === "ebitdaMillions") &&
    /\b(?:pro forma|expected|expects?|forecast|projected|combined|synergies|outlook|guidance|anticipated|acquirer|buyer)\b/.test(text)) return false;

  for (const token of text.matchAll(TOKEN)) {
    const [raw, sign, currency, minus, digits, unit] = token;
    const left = text.slice(0, token.index).trimEnd();
    const right = text.slice(token.index + raw.length);
    if (/[-($]$/.test(left) || /^(?:\s*[×x%]|\s*percent\b)/.test(right)) continue;
    const amount = Number(digits!.replaceAll(",", "")) * (sign === "-" || sign === "(" || minus ? -1 : 1);
    const percent = unit === "%" || unit === "percent";
    let scaled: number;
    if (field === "premiumPercent") {
      if (!percent || currency) continue;
      scaled = amount;
    } else if (field === "offerPricePerShare") {
      if (!currency || unit) continue;
      scaled = amount;
    } else {
      if (percent || /^(?: per| a) share\b/.test(right)) continue;
      if (!currency && !/^\s*\(in millions\)/.test(right)) continue;
      const scale = unit ? SCALE_WORDS.find(([word]) => word.test(unit))?.[1] : undefined;
      if (scale !== undefined) scaled = amount * scale;
      else if (/^\s*\(in millions\)/.test(right)) scaled = amount;
      else if (currency) scaled = amount / 1_000_000;
      else continue;
    }
    if (!sameAmount(scaled, value)) continue;
    if (labelled(field, left, right, context)) return true;
    // The standalone unit parser historically accepts an isolated dollar
    // amount. The extraction gate below always requires the field name.
    if (!requireLabel && !left && !right && currency && field.endsWith("Millions")) return true;
  }
  return false;
}

/** Checks the value and unit, rejecting conflicting field labels. */
export function quoteStates(field: FigureField, value: number, quote: string): boolean {
  return supports(field, value, quote, false);
}

function passageSupports(field: FigureField, extraction: DealExtraction, source: string): boolean {
  const figure = extraction[field];
  const passage = normalise(figure.quote!);
  const start = source.indexOf(passage);
  const context = { target: extraction.target ?? "", acquirer: extraction.acquirer ?? "",
    before: source.slice(Math.max(0, start - 80), start).split(/[;!?]|\.(?!\d)/).at(-1)!, after: source.slice(start + passage.length, start + passage.length + 300) };
  if (!supports(field, figure.value!, passage, true, context)) return false;
  // Reject clipped tokens (e.g. the quote drops CAD, a sign or a scale)
  // and reported metrics copied from an explicitly projected passage.
  const lead = source.slice(Math.max(0, start - 80), start).split(/[.;!?]/).at(-1)!;
  const tail = source.slice(start + passage.length, start + passage.length + 60).split(/[;!?]|\.(?!\d)/)[0]!;
  if (/\b(?:cad|eur|gbp|aud|hkd|jpy|canadian|australian)\s*$/i.test(lead)) return false;
  if (/[-($\w]$/.test(lead) || /^(?:\w|[.,]\d)/.test(tail)) return false;
  if (/\d$/.test(passage) && /^\s*(?:%|million|billion|thousand|trillion|per share)/.test(tail)) return false;
  if (field === "offerPricePerShare" && /\b(?:closing|unaffected|market|reference|prior|last) (?:stock |share )?price(?: of| was| is)?\s*$/.test(lead)) return false;
  if (field === "revenueMillions" || field === "ebitdaMillions") {
    if (/\b(?:projected|forecast|expects?|expected|guidance|combined|pro forma)\b/.test(lead)) return false;
    // A $ amount in the buyer’s financials is never verified for the
    // target. Err on the side of exclusion for mixed-issuer passages.
    const buyer = normalise(extraction.acquirer ?? "").split(/[ ,.-]/)[0]!;
    if (buyer.length > 2 && buyer !== "the" && (lead + passage).split(/[^a-z0-9]+/).includes(buyer)) return false;
    const years = figure.basis?.match(/(?:19|20)\d\d/g) ?? [];
    if (years.some((year) => !(lead + passage + tail).includes(year))) return false;
  }
  return true;
}

export function checkExtraction(extraction: DealExtraction, sourceText: string): CheckedExtraction {
  const source = normalise(sourceText);
  const figures = FIGURE_FIELDS.map((field): CheckedFigure => {
    const figure = extraction[field];
    let status: FigureStatus;
    if (figure.value === null) status = "not-stated";
    else if (!figure.quote || !figure.quote.trim()) status = "no-quote";
    else if (!source.includes(normalise(figure.quote))) status = "quote-not-found";
    else status = passageSupports(field, extraction, source) ? "verified" : "number-not-in-quote";
    return { ...figure, field, status };
  });
  const stated = figures.filter((figure) => figure.status !== "not-stated");
  return { extraction, figures, stated: stated.length, verified: stated.filter((figure) => figure.status === "verified").length };
}
