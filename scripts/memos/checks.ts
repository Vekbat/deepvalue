// =============================================================================
// MEMO LANE: WHAT CODE CHECKS IN A MEMO
// Every check a new memo must pass before a reviewer reads it, and again after
// the reviewer's edits are applied. Each is a rule code can prove:
// - the memo has the shape the in-app writer asks for (src/ai/memo.ts);
// - every figure is one of the facts, and every date is the close or in a fact
//   (the same readers the site and memos:check use, src/ai/memoText.ts);
// - a comparison written between two figures of the same unit points the way
//   the figures do ("$142.03 is below the $338.65 quote", "$338.65, above the
//   $142.03 DCF value");
// - a claim about every method against the price holds for each method the
//   facts give a value for, and no method in it was withheld, unless the claim
//   itself names an exception;
// - no recommendation, price target or forecast of the share price.
// Pure: no network, no files.
// =============================================================================

import { MemoSchema, type Memo, type MemoRequest } from "../../src/ai/memo";
import { checkMemo, memoText } from "../../src/ai/memoText";
import { unsupportedDates } from "../../src/workspace/brief";

export type CheckRule = "shape" | "figure" | "date" | "comparison" | "every-method" | "advice";
export interface Problem { rule: CheckRule; detail: string }
export interface CheckResult { ok: boolean; problems: Problem[] }

/** The facts and context a memo is checked against: the request the writer was given. */
export type Evidence = Pick<MemoRequest, "company" | "ticker" | "asOf" | "facts">;

// The published set's own shape, which the required tests hold every served memo to (tests/workspace/brief.test.ts):
// four sections of exactly two paragraphs, at least 300 words in them.
const MIN_WORDS = 300;
const MAX_WORDS = 900;
const PARAGRAPHS = 2;
/** Caveats are one sentence each; the reviewed set has two or three. Bounds the parts a review request numbers. */
const MAX_CAVEATS = 6;
/** The longest memo, in characters of prose, that passes: the reviewed set's longest is about 3,600. Bounds a review's cost. */
export const MAX_CHARS = 6000;
const SECTIONS = 4;

/** Every part of the memo that is prose, each on its own, so a sentence never runs from one part into the next. */
function parts(memo: Memo): string[] {
  return [memo.headline, memo.summary, ...memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...memo.caveats];
}

const sentences = (text: string): string[] => text.split(/(?<=[.!?])["”’)]?\s+(?=["“(]?[A-Z$])/).filter((s) => s.trim());

// --- Figures in prose, with their values -------------------------------------------------------------------------

type Unit = "money" | "percent" | "multiple";
interface Amount { start: number; end: number; text: string; unit: Unit; value: number }

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?";
const DATE = new RegExp(`\\d{4}-\\d{2}-\\d{2}|\\b${MONTH} \\d{1,2}, \\d{4}`, "g");
const AMOUNT = /(\()?([-−]?)([$£€¥₹₩])?([-−]?)(\d+(?:,\d{3})*(?:\.\d+)?)(%|[x×](?![a-z]))?(\))?(?:\s*(thousand|million|billion|trillion|bn|mm|mn|tn)\b)?/gi;
const SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, mm: 1e6, mn: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12, tn: 1e12 };

/** The amounts with a unit in a sentence: money, percentages and multiples. Bare numbers, years and dates are words. */
export function amounts(sentence: string): Amount[] {
  const masked = sentence.replace(DATE, (date) => "#".repeat(date.length));
  const found: Amount[] = [];
  for (const match of masked.matchAll(AMOUNT)) {
    const [text, open, sign1, currency, sign2, digits, suffix, close, scale] = match;
    const unit: Unit | null = suffix === "%" ? "percent" : suffix ? "multiple" : currency ? "money" : null;
    if (!unit) continue;
    const negative = Boolean(sign1 || sign2) || Boolean(open && close);
    let value = Number(digits!.replaceAll(",", "")) * (scale ? SCALE[scale.toLowerCase()]! : 1);
    if (negative) value = -value;
    found.push({ start: match.index, end: match.index + text.length, text: text.trim(), unit, value });
  }
  return found;
}

// --- Comparisons between two figures -----------------------------------------------------------------------------

/** Words that state one figure is above or below the next. Ambiguous ones ("over", "under", "behind") are left out. */
const ABOVE = /\b(?:above|exceeds?|exceeding|exceeded|higher than|greater than|more than|ahead of)\b/i;
const BELOW = /\b(?:below|beneath|lower than|less than|short of)\b/i;
/**
 * A gap that starts another clause or conjunct ("$343.67, above the quote, and … $559.18": the comparison is with the
 * quote), or states a movement or a condition: not a comparison of the two figures as written.
 */
const NOT_A_COMPARISON = /[,;:]|\b(?:and|or|then|with|as|not|no|never|neither|nor|while|whereas|but|although|though|to|from|would|could|if|unless|needs?|must|fall|falls|fell|rise|rises|rose|drop|drops|dropped|move|moves|moved|climb|climbs)\b/i;

/**
 * An appositive: the first figure, a comma, then the direction ("$338.65, below the $142.03 DCF value", "the quote,
 * $338.65, is above $142.03"). The comma does not start another clause here: what follows it describes the figure.
 */
const APPOSITIVE = /^\s*,\s*(?:(?:is|was|sits|sitting|stands|standing|trades|trading|remains|lies|now)\s+)?(?:(?:well|far|just|still|some|about|roughly|comfortably|slightly)\s+)?(?=(?:above|exceeds?|exceeding|higher than|greater than|more than|ahead of|below|beneath|lower than|less than|short of)\b)/i;

/**
 * Each comparison stated between two figures of the same unit, read left to right: "A is below B", or "A, below B".
 * The figures may have amounts of another unit between them ("$338.65 is 138% above $142.03"). Returns the
 * comparisons whose direction the figures contradict, or that compare two equal figures.
 */
export function wrongComparisons(sentence: string): string[] {
  const found = amounts(sentence);
  const wrong: string[] = [];
  for (let i = 0; i < found.length; i++) {
    const a = found[i]!;
    const j = found.findIndex((b, k) => k > i && b.unit === a.unit);
    if (j < 0) continue;
    const b = found[j]!;
    // The words between them, without the amounts of other units.
    let gap = sentence.slice(a.end, b.start);
    for (const other of found.slice(i + 1, j)) gap = gap.replace(sentence.slice(other.start, other.end), " ");
    gap = gap.replace(APPOSITIVE, "");
    if (gap.length > 90 || NOT_A_COMPARISON.test(gap)) continue;
    const above = ABOVE.test(gap), below = BELOW.test(gap);
    if (above === below) continue;
    if (above ? !(a.value > b.value) : !(a.value < b.value)) wrong.push(`"${a.text} … ${above ? "above" : "below"} … ${b.text}"`);
  }
  return wrong;
}

// --- Claims about every method ------------------------------------------------------------------------------------

const UNIVERSAL = /\b(?:every|all|each)\s+(?:of\s+the\s+)?(?:(?:[\w-]+)\s+){0,2}?(?:methods?|approach(?:es)?|valuations?|cross-checks?)\b/i;
/** An exception the claim itself names: "every method but the deals", "every method except", "all but one method". */
const EXCEPTION = /\b(?:except|excepting|but|other than|apart from|aside from|excluding|save for|bar|besides)\b/i;
const EXCEPTION_AFTER = /^\s*(?:[\w'’-]+\s+){0,4}?(?:(?:,\s*)?(?:except|excepting|other than|apart from|aside from|excluding|save for|besides|bar)|but(?!\s+(?:it|this|that|caution|investors|we|there|its?|they|the\s+(?:memo|model|quote|price|shares|stock))\b))\b/i;
/** A word before the claim that makes it less than universal: "almost every method", "nearly all methods". */
const HEDGED_BEFORE = /\b(?:almost|nearly|virtually|practically|not)\s+$/i;
const PRICE = /\b(?:quote|share price|market price|price|priced|trades?|trading)\b/i;
const DIRECTION = /\b(?:above|below|over|under|exceeds?|clears?|beneath|higher|lower|short of|beyond)\b/i;
const IS_ABOVE = /^(?:above|over|exceeds?|clears?|higher|beyond)$/i;

const valueOf = (text: string): number | null => {
  const match = /^\(?-?\$([\d,]+(?:\.\d+)?)\)?$/.exec(text.trim());
  return match ? Number(match[1]!.replaceAll(",", "")) * (text.trim().startsWith("(") || text.includes("-") ? -1 : 1) : null;
};
const WITHHELD = /^Withheld\b|\bnot available\b|^n\/a\b|^Not meaningful\b/i;

interface MethodValue { method: string; low: number; high: number }

/** The value per share of each method in the facts, in the scope the claim names, and the methods in it with no value. */
function methodValues(evidence: Evidence, scope: string): { values: MethodValue[]; missing: string[] } {
  const values: MethodValue[] = [];
  const missing: string[] = [];
  const peers = /\bpeer/i.test(scope), deals = /\b(?:deal|precedent|transaction)/i.test(scope);
  const standalone = /\b(?:standalone|stand-alone|fundamental|intrinsic)\b/i.test(scope);
  const want = (kind: "dcf" | "peers" | "deals" | "sponsor" | "value") =>
    peers ? kind === "peers" : deals ? kind === "deals" : standalone ? kind === "dcf" || kind === "peers" || kind === "value" : true;
  for (const { label, value } of evidence.facts) {
    const kind = label === "DCF value per share, base case" ? "dcf"
      : /^Value per share on peers' median /.test(label) ? "peers"
      : /^Value per share on deals' .+, lower to upper quartile$/.test(label) ? "deals"
      : /^Price per share a sponsor could pay for a 20% /.test(label) ? "sponsor"
      : label === "Value per share" ? "value"
      : /^(?:Trading comparables|Precedent transactions|What a sponsor could pay per share)$/.test(label) ? "section"
      : null;
    if (!kind) continue;
    if (kind === "section") {
      // A whole method withheld ("Trading comparables: Withheld with the valuation.").
      const sectionKind = label.startsWith("Trading") ? "peers" : label.startsWith("Precedent") ? "deals" : "sponsor";
      if (want(sectionKind) && WITHHELD.test(value)) missing.push(label);
      continue;
    }
    if (!want(kind)) continue;
    if (WITHHELD.test(value)) { missing.push(label); continue; }
    const range = /^(\(?-?\$[\d,.]+\)?) to (\(?-?\$[\d,.]+\)?)$/.exec(value);
    const single = kind === "value" ? /^(\(?-?\$[\d,.]+\)?)/.exec(value)?.[1] : value;
    const low = range ? valueOf(range[1]!) : single ? valueOf(single) : null;
    const high = range ? valueOf(range[2]!) : low;
    if (low === null || high === null) { missing.push(label); continue; }
    values.push({ method: label, low: Math.min(low, high), high: Math.max(low, high) });
  }
  return { values, missing };
}

/** The price the memo was written against: the dated close in the facts. */
function priceOf(evidence: Evidence): number | null {
  const fact = evidence.facts.find((f) => /^Share price(?:, |$)/.test(f.label));
  return fact ? valueOf(fact.value) : null;
}

/**
 * A sentence that places the price above or below every method ("the quote sits above every method", "every peer
 * method gives a value above the quote") must hold for each method in that scope with a value, and none in it may
 * be withheld. A qualified claim ("every method but the deals") and one that does not compare with the price are
 * left to the reviewer.
 */
export function wrongUniversalClaims(sentence: string, evidence: Evidence): string[] {
  const claim = UNIVERSAL.exec(sentence);
  if (!claim || !PRICE.test(sentence)) return [];
  // Only an exception attached to the claim exempts it ("every method but the deals"); a "but" that opens another
  // clause ("…, but caution is warranted") does not.
  const before = sentence.slice(0, claim.index), after = sentence.slice(claim.index + claim[0].length);
  if (EXCEPTION.test(claim[0]) || EXCEPTION_AFTER.test(after) || HEDGED_BEFORE.test(before)) return [];
  const direction = DIRECTION.exec(sentence);
  const price = PRICE.exec(sentence);
  if (!direction || !price) return [];
  // Price ... direction ... every method: the price is on that side. Every method ... direction ... price: the reverse.
  let priceAbove: boolean;
  if (price.index < direction.index && direction.index < claim.index) priceAbove = IS_ABOVE.test(direction[0]);
  else if (claim.index < direction.index && direction.index < price.index) priceAbove = !IS_ABOVE.test(direction[0]);
  else return [];
  // A negated claim ("the quote is not above every method") is left to the reviewer.
  const between = sentence.slice(Math.min(price.index, claim.index), Math.max(price.index, claim.index));
  if (/\b(?:not|never|no longer|isn['’]t|wasn['’]t)\b/i.test(between)) return [];
  const close = priceOf(evidence);
  const { values, missing } = methodValues(evidence, claim[0]);
  const problems: string[] = [];
  if (missing.length) problems.push(`"${claim[0]}" includes methods with no value: ${missing.join("; ")}`);
  if (close === null || !values.length) return problems.length ? problems : [`"${claim[0]}" cannot be checked: no price or method values in the facts`];
  const against = values.filter((v) => (priceAbove ? !(close > v.high) : !(close < v.low)));
  if (against.length) problems.push(`"${claim[0]}": the price is not ${priceAbove ? "above" : "below"} ${against.map((v) => v.method).join("; ")}`);
  return problems;
}

// --- Advice -------------------------------------------------------------------------------------------------------

const ADVICE: [RegExp, string][] = [
  [/\b(?:buy|sell|hold|accumulate|add to|trim|avoid|short)\s+(?:the\s+|these\s+|its\s+)?(?:shares|stock|equity|position)\b/i, "a trading instruction"],
  [/\b(?:strong\s+)?(?:buy|sell|hold|overweight|underweight|outperform|underperform)\s+(?:rating|recommendation|call)\b/i, "a rating"],
  [/\b(?:we|i)\s+(?:would\s+|now\s+)?(?:recommend|advise|suggest)\s+(?:buying|selling|holding|investors|that investors|clients)\b/i, "a recommendation"],
  [/\b(?:recommend|recommends|recommended|recommendation)\s+(?:buying|selling|holding|the shares|the stock)\b/i, "a recommendation"],
  [/\binvestors\s+should\b/i, "advice to investors"],
  [/\b(?:price|share price)\s+target\b|\btarget\s+price\b|\bfair value target\b/i, "a price target"],
  [/\b(?:the\s+)?(?:shares|stock|share price|price)\s+(?:will|is likely to|should|is set to|is poised to|is expected to)\s+(?:rise|fall|climb|drop|decline|increase|recover|rebound|rally|re-rate|rerate|double|halve)\b/i, "a forecast of the share price"],
  [/\b(?:attractive|compelling)\s+(?:entry|buying)\s+(?:point|opportunity)\b|\bbuying opportunity\b/i, "a call to buy"],
  [/\b(?:upside|downside)\s+(?:potential|target)\b/i, "a return forecast"],
];


export function adviceIn(sentence: string): string[] {
  return ADVICE.filter(([pattern]) => pattern.test(sentence)).map(([, kind]) => `${kind}: "${sentence.trim().slice(0, 160)}"`);
}

// --- All checks ---------------------------------------------------------------------------------------------------

/** Every check, on an object that should be a memo: anything that is not the memo schema fails on shape alone. */
export function checkDraft(candidate: unknown, evidence: Evidence): CheckResult {
  const parsed = MemoSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, problems: [{ rule: "shape", detail: "Not a memo in the form asked for" }] };
  const memo = parsed.data;
  const problems: Problem[] = [];
  const add = (rule: CheckRule, detail: string) => problems.push({ rule, detail });

  const all = parts(memo);
  if (all.some((text) => !text.trim())) add("shape", "An empty headline, heading, paragraph or caveat");
  if (memo.sections.length !== SECTIONS) add("shape", `${memo.sections.length} sections, not ${SECTIONS}`);
  if (memo.sections.some((s) => s.paragraphs.length !== PARAGRAPHS)) add("shape", `A section without exactly ${PARAGRAPHS} paragraphs`);
  if (!memo.caveats.length) add("shape", "No caveats");
  if (memo.caveats.length > MAX_CAVEATS) add("shape", `${memo.caveats.length} caveats, over ${MAX_CAVEATS}`);
  const body = memo.sections.flatMap((s) => s.paragraphs).join(" ").trim().split(/\s+/).length;
  if (body < MIN_WORDS) add("shape", `${body} words in the sections, under ${MIN_WORDS}`);
  const words = memoText(memo).trim().split(/\s+/).length;
  if (words > MAX_WORDS) add("shape", `${words} words, over ${MAX_WORDS}`);
  const length = all.join("\n").length;
  if (length > MAX_CHARS) add("shape", `${length} characters, over ${MAX_CHARS}`);
  if (/\*\*|^#+\s|^\s*[-•]\s/m.test(all.join("\n"))) add("shape", "Markdown, bullets or extra headings in the prose");

  const check = checkMemo(memo, evidence);
  for (const figure of check.unsupported) add("figure", `${figure} is not in the facts`);
  for (const date of unsupportedDates(memoText(memo), evidence)) add("date", `${date} is neither the close nor in a fact`);

  for (const text of all) {
    for (const sentence of sentences(text)) {
      for (const wrong of wrongComparisons(sentence)) add("comparison", `${wrong} contradicts the figures`);
      for (const wrong of wrongUniversalClaims(sentence, evidence)) add("every-method", wrong);
      for (const advice of adviceIn(sentence)) add("advice", advice);
    }
  }
  return { ok: problems.length === 0, problems };
}

/** The memo's problems as the lines a redraft is told about. */
export const problemLines = (problems: Problem[]): string[] => problems.map((p) => `${p.rule}: ${p.detail}`);
