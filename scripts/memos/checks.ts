// =============================================================================
// MEMO LANE: WHAT CODE CHECKS IN A MEMO
// Every check a new memo must pass before a reviewer reads it, and again after
// the reviewer's edits are applied. Each is a rule code can prove:
// - the memo has the shape the in-app writer asks for (src/ai/memo.ts);
// - every figure is one of the facts, and every date is the close or in a fact
//   (the same readers the site and memos:check use, src/ai/memoText.ts), and,
//   for a new memo, every other way of writing a date, a month or a year too;
//   a figure that fails says why, so a redraft can mend it (whyNotFound);
// - a percentage written in words ("9 percent", "nine per cent", "150 basis
//   points") is one of the facts, as the same figure written with % must be;
// - a fiscal period ("FY2099", "Q3'99", "2099E") names a year the facts give;
// - a comparison written between two figures of the same unit points the way
//   the figures do ("$142.03 is below the $338.65 quote", "$338.65, above the
//   $142.03 DCF value", "At $338.65, the quote is above the $142.03 DCF value",
//   "$338.65, a premium to the $142.03 DCF value");
// - a claim about every method against the price holds for each method the
//   facts give a value for, and no method in it was withheld, unless the claim
//   itself names an exception;
// - no recommendation, rating, price target or forecast of the share price, and
//   no order that names the issuer ("Hold AAPL", "Our rating is Strong Buy");
// - in a draft the memo lane asked for with fact ids ("$222.15 [F7]"), every
//   figure has exactly one, and the fact it names states the figure and suits
//   the words around it; every other check reads the draft without its ids,
//   which is the memo that is reviewed and published (checkMarkedDraft).
// Pure: no network, no files.
// =============================================================================

import { MemoSchema, type Fact, type Memo, type MemoRequest } from "../../src/ai/memo";
import { checkMemo, dollarCandidate, memoScale, memoSegments, memoText } from "../../src/ai/memoText";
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
/** The shape the checks hold a memo to, which the drafter is told (lane.ts, LANE_RULES). */
export const SHAPE = { sections: SECTIONS, paragraphs: PARAGRAPHS, minWords: MIN_WORDS, maxWords: MAX_WORDS, maxCaveats: MAX_CAVEATS, maxChars: MAX_CHARS } as const;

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
const AMOUNT = /(?:([$£€¥₹₩])?(\())?([-−]?)([$£€¥₹₩])?([-−]?)(\d+(?:,\d{3})*(?:\.\d+)?)(%|[x×](?![a-z]))?(\))?(?:\s*(thousand|million|billion|trillion|bn|mm|mn|tn|k|m|b)\b)?/gi;
const SCALE: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, thousand: 1e3, million: 1e6, mm: 1e6, mn: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12, tn: 1e12 };

/**
 * The amounts with a unit in a sentence: money, percentages and multiples. Bare numbers, years and dates are words.
 * Reuse the signed key selected for this exact occurrence by the citation
 * reader. Identical digits in another fact cannot change a comparison.
 */
export function amounts(sentence: string, facts: Fact[] = [], company = "", ticker = ""): Amount[] {
  const signed = new Map<number, string>();
  if (facts.length && sentence.includes("(")) {
    memoSegments(sentence, { company, ticker, asOf: "", facts }, (start, key) => signed.set(start, key));
  }
  const masked = sentence.replace(DATE, (date) => "#".repeat(date.length));
  const found: Amount[] = [];
  for (const match of masked.matchAll(AMOUNT)) {
    const [text, outerCurrency, open, sign1, currency, sign2, digits, suffix, close, scale] = match;
    const unit: Unit | null = suffix === "%" ? "percent" : suffix ? "multiple" : currency || outerCurrency ? "money" : null;
    if (!unit) continue;
    const cited = signed.get(match.index);
    const negative = cited !== undefined ? cited.startsWith("-")
      : Boolean(sign1 || sign2 || (open && close && (outerCurrency || scale || masked.trim() === text)));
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
 * An appositive: the first figure, up to four words that name it, a comma, then the direction ("$338.65, below the
 * $142.03 DCF value", "the quote, $338.65, is above $142.03", "The $142.03 DCF value, below the $338.65 quote"). The
 * comma does not start another clause here: what follows it describes the figure.
 */
const PER_SHARE = "(?:\\s*(?:a|per)\\s+share)?";
const MODIFIER = "(?:(?:well|far|just|still|some|about|roughly|comfortably|slightly|considerably|substantially|materially|sharply|clearly|already)\\s+)?";
const DIRECTIONS = "(?=(?:above|exceeds?|exceeding|higher than|greater than|more than|ahead of|below|beneath|lower than|less than|short of)\\b)";
const APPOSITIVE = new RegExp(`^((?:\\s+[\\w'’/.-]+){0,4}?)${PER_SHARE}\\s*,\\s*(?:(?:is|are|was|were|sits|sit|sitting|stands|stand|standing|trades|trade|trading|remains|remain|lies|lie|now)\\s+)?${MODIFIER}${DIRECTIONS}`, "i");
/**
 * An opening phrase that gives the price, then the price as the subject: "At $338.65, the quote is below the $142.03
 * DCF value", "With shares at $338.65, they trade above $142.03". The comparison is of the figure in the phrase.
 */
const INTRO_BEFORE = /(?:^\s*["“(]?|[,;:(—–]\s*|\b(?:with|and|so|now|today|trading|priced|quoted)\s+(?:(?:the|its)\s+)?(?:(?:share|market|stock|current|closing)\s+)?(?:(?:quote|price|close|shares|stock)\s+)?)at\s*$/i;
const INTRO = new RegExp(`^${PER_SHARE}\\s*,\\s*(?:(?:the|its|this|that|their)\\s+)?(?:(?:share|market|stock|current|closing)\\s+)?(?:quote|price|close|shares|stock|it|they)\\s+` +
  `(?:(?:is|are|was|were|sits|sit|stands|stand|trades|trade|remains|remain|lies|lie|now|still)\\s+)+${MODIFIER}${DIRECTIONS}`, "i");
/** A premium or a discount to the next figure states a direction too ("$338.65, a 138% premium to the $142.03 DCF value"). */
const PREMIUM = /\b(?:at\s+)?(?:a|an|its|the)\s+(?:(?:wide|wider|steep|large|larger|small|smaller|slight|modest|big|deep|sizable|sizeable|significant)\s+)?(premium|discount)\s+(?:to|over|from|against)\b/i;

/**
 * Each comparison stated between two figures of the same unit, read left to right: "A is below B", "A, below B",
 * "At A, the quote is below B", or "A, a premium to B". The figures may have amounts of another unit between them
 * ("$338.65 is 138% above $142.03"). Returns the comparisons whose direction the figures contradict, or that compare
 * two equal figures.
 */
export function wrongComparisons(sentence: string, issuer?: Pick<Evidence, "ticker" | "company"> & Partial<Pick<Evidence, "facts">>): string[] {
  const found = amounts(sentence, issuer?.facts, issuer?.company, issuer?.ticker);
  return contradicted(sentence, found, issuer);
}

function contradicted(sentence: string, found: Amount[], issuer?: Pick<Evidence, "ticker" | "company">): string[] {
  const wrong: string[] = [];
  for (let i = 0; i < found.length; i++) {
    const a = found[i]!;
    const j = found.findIndex((b, k) => k > i && b.unit === a.unit);
    if (j < 0) continue;
    const b = found[j]!;
    // The words between them, without the amounts of other units.
    let gap = sentence.slice(a.end, b.start);
    for (const other of found.slice(i + 1, j)) gap = gap.replace(sentence.slice(other.start, other.end), " ");
    gap = gap.replace(PREMIUM, (_, kind: string) => (kind.toLowerCase() === "premium" ? " above " : " below "));
    // Treat the named issuer like "the stock" only in an opening price phrase.
    const opening = INTRO_BEFORE.test(sentence.slice(0, a.start));
    if (opening && issuer) {
      const subject = issuerNames(issuer);
      gap = gap.replace(new RegExp(`^(${PER_SHARE}\\s*,\\s*)${subject}(?=\\s)`), "$1it");
    }
    const intro = opening ? INTRO.exec(gap) : null;
    const appositive = intro ? null : APPOSITIVE.exec(gap);
    if (intro) gap = gap.slice(intro[0].length);
    else if (appositive && !NOT_A_COMPARISON.test(appositive[1]!)) gap = gap.slice(appositive[0].length);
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

/** The words of a rating. "Hold" and "neutral" read as ratings only where a rating is named. */
const RATING_WORDS = ["buy", "sell", "hold", "accumulate", "reduce", "overweight", "underweight", "equal[- ]weight", "outperform", "underperform", "market[- ]perform", "neutral"];
const RATINGS = `(?:${RATING_WORDS.join("|")})\\b(?![-\\w])`;

const ADVICE: [RegExp, string][] = [
  [/\b(?:buy|sell|hold|accumulate|add to|trim|avoid|short)\s+(?:the\s+|these\s+|its\s+)?(?:shares|stock|equity|position)\b/i, "a trading instruction"],
  [/\b(?:strong\s+)?(?:buy|sell|hold|overweight|underweight|outperform|underperform)\s+(?:rating|recommendation|call)\b/i, "a rating"],
  [/\b(?:we|i)\s+(?:would\s+|now\s+)?(?:recommend|advise|suggest)\s+(?:buying|selling|holding|investors|that investors|clients)\b/i, "a recommendation"],
  [/\b(?:recommend|recommends|recommended|recommendation)\s+(?:buying|selling|holding|the shares|the stock)\b/i, "a recommendation"],
  [/\binvestors\s+should\b/i, "advice to investors"],
  [/\bshould\s+(?:now\s+)?(?:buy|sell|short|accumulate|trim|hold(?=\s*(?:$|[.,;:!?)]|(?:it|them|here|now|today|for now)\b))|exit)\b(?![-\w])/i, "a trading instruction"],
  [/\b(?:avoid\s+(?:buying|selling|holding|shorting)|short\s+(?:it|them))\b/i, "a trading instruction"],
  [/\b(?:price|share price)\s+target\b|\btarget\s+price\b|\bfair value target\b/i, "a price target"],
  [/\b(?:the\s+)?(?:shares|stock|share price|price)\s+(?:will|is likely to|should|is set to|is poised to|is expected to)\s+(?:rise|fall|climb|drop|decline|increase|recover|rebound|rally|re-rate|rerate|double|halve)\b/i, "a forecast of the share price"],
  [/\b(?:attractive|compelling)\s+(?:entry|buying)\s+(?:point|opportunity)\b|\bbuying opportunity\b/i, "a call to buy"],
  [/\b(?:upside|downside)\s+(?:potential|target)\b/i, "a return forecast"],
  // A rating stated as what the stock is ("the stock is a sell", "remains a strong buy"), and an order at the start of
  // a sentence ("Buy AAPL now", "Sell into strength"). "Sell-side", "buyback" and "a holding company" are other words.
  [new RegExp(`\\b(?:is|remains|looks\\s+like|stays|was|becomes|became|rates\\s+as)\\s+an?\\s+(?:(?:strong|clear|outright|compelling|definite)\\s+)?${RATINGS}`, "i"), "a rating"],
  [/^\s*["“(]?(?:buy|sell|accumulate)\b(?![-\w])/i, "a trading instruction"],
  // A rating named as one ("Our rating is Strong Buy", "the recommendation: Hold", "upgraded to Outperform", "rated a
  // buy", "a buy-rated stock", "a strong buy"). "Hold" and "neutral" are ratings only after a word that names one.
  [new RegExp(`\\b(?:rating|recommendation|stance|call|verdict)\\s*(?:(?:is|remains|stays|was|of|at|stands at)\\s+|[:=]\\s*|\\s[-–—]\\s*)(?:an?\\s+)?(?:(?:strong|clear|outright)\\s+)?${RATINGS}`, "i"), "a rating"],
  [new RegExp(`\\b(?:up|down)grad(?:e|es|ed|ing)\\s+(?:(?:the\\s+)?(?:shares|stock|it|them)\\s+)?to\\s+(?:an?\\s+)?(?:strong\\s+)?${RATINGS}(?=\\s*(?:$|[.,;:!?)]|(?:rating|from)\\b))`, "i"), "a rating"],
  [new RegExp(`\\brated\\s+(?:as\\s+)?(?:an?\\s+)?(?:strong\\s+)?${RATINGS}(?=\\s*(?:$|[.,;:!?)]|(?:rating|from|by)\\b))`, "i"), "a rating"],
  [new RegExp(`\\b(?:rate|rates|rating)\\s+(?:(?:the\\s+)?(?:shares|stock)|it|them)\\s+(?:as\\s+)?(?:an?\\s+)?(?:strong\\s+)?${RATINGS}`, "i"), "a rating"],
  [/\b(?:buy|sell|hold|outperform|underperform|overweight|underweight)-rated\b|\bstrong\s+(?:buy|sell)\b(?![-\w])/i, "a rating"],
];


const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function issuerNames(issuer: Pick<Evidence, "ticker" | "company">): string {
  const { ticker, company } = issuer;
  return `(?:${[ticker, company, ticker + "/" + company, company + "/" + ticker].filter(name => name.trim()).map(escape).join("|")})`;
}
/** A word in either case at its first letter, the rest as written: "[Hh]old". */
const either = (word: string) => `[${word[0]!.toUpperCase()}${word[0]!.toLowerCase()}]${word.slice(1)}`;
/** What may follow the issuer's name in an order: the end of the clause, or a word of trading. */
const AFTER_NAME = "(?=\\s*(?:$|[.,;:!?)]|(?:['’]s\\s+)?(?:shares?|stock|equity|now|here|today|at|on|into|before|after|ahead|for\\s+now|until)\\b))";
/** Verbs that are an order only as one: at the start of a sentence or clause, or after "we", "I" or "you". */
const IMPERATIVE_START = "(?:^\\s*[\"“(]?|[;:—–]\\s*|\\b(?:[Ww]e|I|[Yy]ou|[Ii]nvestors|[Hh]olders|[Ss]hareholders|[Cc]lients|[Rr]eaders)\\s+(?:(?:would|should|could|might|can|may|now|still|continue\\s+to|prefer\\s+to|choose\\s+to)\\s+)*)";
const IMPERATIVE = ["hold", "own", "keep", "trim", "avoid", "reduce", "exit", "add to", "overweight", "underweight", "go long", "stay long", "be long", "go short", "be short", "stay short", "stay away from"];

/**
 * Advice in a sentence. With the issuer, also an order that names it: "buy AAPL now", "sell Apple shares", and, at the
 * start of a sentence or after "we" or "investors", "Hold AAPL", "We would avoid Apple". The name must be written as
 * the facts write it (so Agilent's ticker A is not the article "a") and be followed by the end of the clause or a word
 * of trading, so "customers buy Apple devices" and "funds hold Apple for years" are not orders.
 */
export function adviceIn(sentence: string, issuer?: Pick<Evidence, "ticker" | "company">): string[] {
  const found = [...new Set(ADVICE.filter(([pattern]) => pattern.test(sentence)).map(([, kind]) => `${kind}: "${sentence.trim().slice(0, 160)}"`))];
  const names = issuer ? issuerNames(issuer) : "";
  const name = `(?:(?:more|some|shares|stock)\\s+(?:of|in)\\s+)?(?:the\\s+)?${names}${AFTER_NAME}`;
  const order = names.length > 0 && (new RegExp(`\\b[Rr]ecommend(?:s|ed|ing)?\\s+${name}`).test(sentence) ||
    new RegExp(`\\b(?:[Bb]uy|[Ss]ell|[Ss]hort|[Aa]ccumulate)(?:ing)?\\s+${name}`).test(sentence) ||
    new RegExp(`${IMPERATIVE_START}(?:${IMPERATIVE.map(either).join("|")})\\s+${name}`).test(sentence));
  if (order && !found.some((line) => line.startsWith("a trading instruction"))) found.push(`a trading instruction: "${sentence.trim().slice(0, 160)}"`);
  const rated = names.length > 0 && new RegExp(`\\b[Rr]at(?:e|es|ed|ing)\\s+(?:the\\s+)?${names}(?:['’]s\\s+(?:shares|stock))?\\s+(?:as\\s+)?(?:an?\\s+)?(?:[Ss]trong\\s+)?(?:${RATING_WORDS.map(either).join("|")})\\b(?![-\\w])`).test(sentence);
  if (rated && !found.some((line) => line.startsWith("a rating"))) found.push(`a rating: "${sentence.trim().slice(0, 160)}"`);
  return found;
}

// --- Percentages written in words --------------------------------------------------------------------------------

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const WORD_NUMBER = `(?:(?:${TENS.slice(2).join("|")})(?:[- ](?:${ONES.slice(1, 10).join("|")}))?|${ONES.join("|")}|a\\s+hundred|one\\s+hundred)`;
/** A number in digits or words, then a word for percent, percentage points or basis points: "9 percent", "nine per cent", "150 bps". */
const SPELLED = new RegExp(`(?<![\\w$£€¥.,-])((?:(?:minus|negative)\\s+|[-−])?(?:\\d+(?:,\\d{3})*(?:\\.\\d+)?|${WORD_NUMBER}))(?:\\s*-\\s*|\\s+|(?=pct|bps?\\b))` +
  `(percent(?:age[- ]points?)?|per\\s+cent|pct|percentage[- ]points?|basis[- ]points?|bps|bp)\\b`, "gi");

/** A number written in words, or in digits: "twenty-five" is 25. */
function numberOf(text: string): number {
  const word = text.toLowerCase().replace(/\s+/g, " ");
  if (/^(?:minus |negative |[-−])/.test(word)) return -numberOf(word.replace(/^(?:minus |negative |[-−])/, ""));
  if (/^\d/.test(word)) return Number(word.replaceAll(",", ""));
  if (/hundred$/.test(word)) return 100;
  const [tens, ones] = word.split(/[- ]/);
  const ten = TENS.indexOf(tens!);
  return ten >= 2 ? ten * 10 + (ones ? ONES.indexOf(ones) : 0) : ONES.indexOf(tens!);
}

/** Normalize percentage levels only. A change measured in points needs
 * separate evidence, even when its digits coincide with a percentage level. */
export function spelledPercents(text: string, evidence: Pick<Evidence, "facts">): { text: string; spelled: Map<string, string> } {
  // A percentage point is a hundred basis points: "one percentage point" in a fact supports "100 basis points".
  const key = (number: string, unit: string) => {
    const points = /point|^b/i.test(unit);
    return `${numberOf(number) / (/^b/i.test(unit) ? 100 : 1)}${points ? " points" : "%"}`;
  };
  const inFacts = new Set([...evidence.facts.flatMap((f) => [f.label, f.value]).join("\n").matchAll(SPELLED)].map((x) => key(x[1]!, x[2]!)));
  const spelled = new Map<string, string>();
  const rewritten = text.replace(SPELLED, (phrase: string, number: string, unit: string) => {
    const said = key(number, unit);
    if (inFacts.has(said)) return phrase;
    if (!spelled.has(said)) spelled.set(said, phrase);
    return said.endsWith(" points") ? phrase : said;
  });
  return { text: rewritten, spelled };
}

// --- Dates the shared reader does not see ----------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Capitalized, as a date is written: "may" and "march" in prose are not months. */
const MONTH_NAME = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\\.?";
const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/**
 * A fiscal or calendar period with its year: FY2099, FY99, FY'99, CY2099, Q3 2099, Q3'99, 3Q99, 1H99, H1 2099. A
 * two-digit year is read only when it is joined to the period, so "Q1 12 months" is not a year.
 */
const FISCAL = /\b(?:FY|CY|Q[1-4]|[1-4]Q|H[12]|[12]H)(?:\s?['’]?((?:19|20)\d{2})|['’]?(\d{2}))(?:[EA])?(?![\d%×.,]\d|[\d%×]|x\b|[A-Za-z])/gi;
const fiscalYear = (x: RegExpMatchArray): string => x[1] ?? `20${x[2]}`;
/** A year with an estimate or actual mark: 2099E, 2026A. */
const MARKED_YEAR = /(?<![$£€¥\d.,])\b((?:19|20)\d{2})[EA]\b/g;

/** Every date in the facts and the close, as year-month-day, year-month and month-day keys, and every year in them. */
function knownDates(evidence: Pick<Evidence, "asOf" | "facts">) {
  const text = [evidence.asOf, ...evidence.facts.flatMap((f) => [f.label, f.value])].join("\n");
  const keys = new Set<string>();
  const add = (y: number | null, m: number, d: number | null) => {
    if (y && d) keys.add(`${y}-${m}-${d}`);
    if (y) keys.add(`${y}-${m}`);
    if (d) keys.add(`${m}/${d}`);
  };
  for (const x of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(Number(x[1]), Number(x[2]), Number(x[3]));
  for (const x of text.matchAll(new RegExp(`\\b(${MONTH_NAME}) (\\d{1,2})(?:, (\\d{4}))?\\b`, "g"))) add(x[3] ? Number(x[3]) : null, monthNumber(x[1]!), Number(x[2]));
  for (const x of text.matchAll(new RegExp(`\\b(\\d{1,2}) (${MONTH_NAME}),? (\\d{4})\\b`, "g"))) add(Number(x[3]), monthNumber(x[2]!), Number(x[1]));
  for (const x of text.matchAll(new RegExp(`\\b(${MONTH_NAME}),? (\\d{4})\\b`, "g"))) add(Number(x[2]), monthNumber(x[1]!), null);
  // A year standing alone or in a fiscal period ("FY2025", "Q3'25", "2026E").
  const years = new Set([...text.matchAll(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)].map((x) => x[0]));
  for (const x of text.matchAll(FISCAL)) years.add(fiscalYear(x));
  return { text, keys, years };
}

/**
 * Dates written in a form the shared reader (`unsupportedDates`, which reads "Mar 3, 2027" and 2027-03-03) does not
 * see, each of which must be in the facts or be the close: "1 April 2099", "April 2099", "April 1", 4/1/2099, a fiscal
 * period ("FY2099", "Q3'99", "2099E") and a bare year ("in 2099"). A month or a year counts when a date in the facts
 * has it.
 */
export function laneDates(text: string, evidence: Pick<Evidence, "asOf" | "facts">, onDate?: (start: number, end: number) => void): string[] {
  const known = knownDates(evidence);
  const wrong: string[] = [];
  let rest = text;
  const take = (pattern: RegExp, supported: (x: RegExpMatchArray) => boolean) => {
    rest = rest.replace(pattern, (...args) => {
      const match = args.slice(0, -2) as unknown as RegExpMatchArray;
      const start = args.at(-2) as number;
      onDate?.(start, start + match[0].length);
      if (!supported(match)) wrong.push(match[0]);
      return "#".repeat(match[0].length);
    });
  };
  // What the shared reader checks, so it is not read twice.
  take(new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b${MONTH_NAME} \\d{1,2}, \\d{4}\\b`, "gi"), () => true);
  take(new RegExp(`\\b(\\d{1,2}) (${MONTH_NAME}),? (\\d{4})\\b`, "g"), (x) => known.keys.has(`${Number(x[3])}-${monthNumber(x[2]!)}-${Number(x[1])}`));
  take(/\b\d{1,4}[/.]\d{1,2}[/.]\d{2,4}\b/g, (x) => known.text.includes(x[0]));
  take(new RegExp(`\\b(${MONTH_NAME}),? (\\d{4})\\b`, "g"), (x) => known.keys.has(`${Number(x[2])}-${monthNumber(x[1]!)}`));
  take(new RegExp(`\\b(${MONTH_NAME}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?![\\d%]|[.,]\\d)`, "g"), (x) => known.keys.has(`${monthNumber(x[1]!)}/${Number(x[2])}`));
  // A year in a fiscal period, or marked as an estimate or an actual.
  take(FISCAL, (x) => known.years.has(fiscalYear(x)));
  take(MARKED_YEAR, (x) => known.years.has(x[1]!));
  // A year standing alone: not an amount ($2,026, 2026%, 20.26x) or part of a longer number.
  take(/(?<![$£€¥\d.,])\b(?:19|20)\d{2}\b(?![\d%×]|[.,]\d|x\b)/g, (x) => known.years.has(x[0]));
  return wrong;
}

// --- Why a figure was not found --------------------------------------------------------------------------------------

/**
 * A figure the reader found in no fact, looked for again with nothing around it, in the scale the memo gives it (or,
 * where that is not known, each of `scales` in turn): as written (the words around it in the memo were not the
 * fact's), or as a negative (its sign, or the parentheses of the fact's accounting form, were lost). A bare number is
 * looked for as a negative first, because as written it also matches counts and spans in prose facts ("5-year").
 * Null: no fact states the amount at all, which is how an invented, rounded, rescaled or computed figure reads.
 */
export function lookAlone(figure: string, scales: readonly string[], evidence: Evidence): { as: "written" | "negative"; fact: Fact } | null {
  /** The fact the reader gives `text` alone, if it reads all of it as one figure. */
  const lookup = (text: string) => {
    for (const scale of scales) {
      const dollars = dollarCandidate(text + scale, evidence.facts);
      if (dollars) return dollars;
      const segment = memoSegments(`${text}${scale}.`, evidence).find((s) => s.kind === "figure");
      if (segment?.kind === "figure" && segment.fact !== null && segment.text === text) return evidence.facts[segment.fact]!;
    }
    return null;
  };
  const written = () => {
    const fact = lookup(figure);
    return fact ? { as: "written" as const, fact } : null;
  };
  const negative = () => {
    if (/^[-−+(]/.test(figure)) return null;
    // "−3.8%" reads the same as a fact's "(3.8%)", and "−$723 million" as "$(723) million". "(3.8%)" itself is no
    // test: in a memo it may be an aside, and is read both ways.
    const forms = [`−${figure}`, ...(/^\d/.test(figure) ? [`−$${figure}`] : [])];
    const fact = forms.map(lookup).find(Boolean);
    return fact ? { as: "negative" as const, fact } : null;
  };
  return /^[\d,.]+$/.test(figure) ? negative() ?? written() : written() ?? negative();
}

/** Why a figure the reader found in no fact was not found, in words a redraft can act on. */
export function whyNotFound(figure: string, prose: string, evidence: Evidence): string {
  const at = prose.indexOf(figure);
  const tail = prose.slice(at + figure.length);
  const prefix = /[$£€¥₹₩]?\($/.exec(prose.slice(0, at))?.[0];
  const wrapped = prefix && tail.startsWith(")");
  const scale = at >= 0 ? memoScale(wrapped ? tail.slice(1) : tail) : "";
  const found = lookAlone(wrapped ? prefix + figure + ")" : figure, [scale], evidence);
  if (found?.as === "written") return `is in the facts as "${found.fact.label}", but the words around it in the memo name another measure, case or period: describe it as that fact does, or leave it out`;
  if (found?.as === "negative") return `is not in the facts: "${found.fact.label}" is ${found.fact.value.length <= 40 ? `${found.fact.value}, ` : ""}a negative amount; write it with its sign exactly as the fact does`;
  return "is not in the facts";
}

// --- All checks ---------------------------------------------------------------------------------------------------

/** Every check, on an object that should be a memo: anything that is not the memo schema fails on shape alone. */
export function checkDraft(candidate: unknown, evidence: Evidence): CheckResult {
  const parsed = MemoSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, problems: [{ rule: "shape", detail: "Not a memo in the form asked for" }] };
  const { problems } = everyCheck(parsed.data, evidence);
  return { ok: problems.length === 0, problems };
}

/** A figure the reader found in no fact, and the problem that says so. */
interface Unsupported { figure: string; spelled: boolean; problem: Problem }

/**
 * What is wrong with a memo's shape as it would publish. The slot checks (slots.ts) hold a rendered memo to this same
 * function. A slot memo its reviewer has edited may be shorter (`least`): it lost only what the review took out.
 */
export function shapeProblems(memo: Memo, least: { paragraphs: number; words: number } = { paragraphs: PARAGRAPHS, words: MIN_WORDS }): string[] {
  const problems: string[] = [];
  const all = parts(memo);
  if (all.some((text) => !text.trim())) problems.push("An empty headline, heading, paragraph or caveat");
  if (memo.sections.length !== SECTIONS) problems.push(`${memo.sections.length} sections, not ${SECTIONS}`);
  if (memo.sections.some((s) => s.paragraphs.length < least.paragraphs || s.paragraphs.length > PARAGRAPHS)) problems.push(least.paragraphs === PARAGRAPHS ? `A section without exactly ${PARAGRAPHS} paragraphs` : `A section without ${least.paragraphs} to ${PARAGRAPHS} paragraphs`);
  if (!memo.caveats.length) problems.push("No caveats");
  if (memo.caveats.length > MAX_CAVEATS) problems.push(`${memo.caveats.length} caveats, over ${MAX_CAVEATS}`);
  const body = memo.sections.flatMap((s) => s.paragraphs).join(" ").trim().split(/\s+/).length;
  if (body < least.words) problems.push(`${body} words in the sections, under ${least.words}`);
  const words = memoText(memo).trim().split(/\s+/).length;
  if (words > MAX_WORDS) problems.push(`${words} words, over ${MAX_WORDS}`);
  const length = all.join("\n").length;
  if (length > MAX_CHARS) problems.push(`${length} characters, over ${MAX_CHARS}`);
  if (/\*\*|^#+\s|^\s*[-•]\s/m.test(all.join("\n"))) problems.push("Markdown, bullets or extra headings in the prose");
  return problems;
}

/** Every check on a memo, and which of its problems are figures the reader found in no fact. */
function everyCheck(memo: Memo, evidence: Evidence): { problems: Problem[]; unsupported: Unsupported[] } {
  const problems: Problem[] = shapeProblems(memo).map((detail) => ({ rule: "shape", detail }));
  const unsupported: Unsupported[] = [];
  const add = (rule: CheckRule, detail: string) => problems.push({ rule, detail });
  const all = parts(memo);

  // Every figure, with each percentage written in words read as the figure it states.
  const spelled = new Map<string, string>();
  const asFigures = (text: string) => {
    const read = spelledPercents(text, evidence);
    for (const [figure, phrase] of read.spelled) if (!spelled.has(figure)) spelled.set(figure, phrase);
    return read.text;
  };
  const figures: Memo = { ...memo, headline: asFigures(memo.headline), summary: asFigures(memo.summary),
    sections: memo.sections.map((s) => ({ ...s, heading: asFigures(s.heading), paragraphs: s.paragraphs.map(asFigures) })),
    caveats: memo.caveats.map(asFigures) };
  for (const [unit, phrase] of spelled) {
    if (unit.endsWith(" points")) add("figure", `"${phrase}" is not supported by a change in percentage points in the facts`);
  }
  const check = checkMemo(figures, evidence);
  const prose = memoText(figures);
  for (const figure of check.unsupported) {
    const said = spelled.has(figure) ? `"${spelled.get(figure)}" (${figure})` : figure;
    add("figure", `${said} ${whyNotFound(figure, prose, evidence)}`);
    unsupported.push({ figure, spelled: spelled.has(figure), problem: problems.at(-1)! });
  }
  for (const date of unsupportedDates(memoText(memo), evidence)) add("date", `${date} is neither the close nor in a fact`);
  for (const date of laneDates(all.join("\n"), evidence)) add("date", `${date} is neither the close nor in a fact`);

  for (const text of parts(figures)) {
    for (const sentence of sentences(text)) {
      for (const wrong of wrongComparisons(sentence, evidence)) add("comparison", `${wrong} contradicts the figures`);
      for (const wrong of wrongUniversalClaims(sentence, evidence)) add("every-method", wrong);
      for (const advice of adviceIn(sentence, evidence)) add("advice", advice);
    }
  }
  return { problems, unsupported };
}

// --- Fact ids after figures ------------------------------------------------------------------------------------------
//
// The lane shows the drafter each fact with an id ("- [F7] Share price, Dec 18, 2026: $222.15", lane.ts), and the
// drafter writes the id of the fact each figure is copied from right after it: "$222.15 [F7]". The ids are removed
// before anything else reads the memo: the reviewer, memos:check and the site read the text without them, and the
// reader links each figure from the words around it, as it does for every published memo. So the id never decides a
// citation and never relaxes a check. It adds one: the fact it names must state the figure, with its sign, currency,
// scale and unit, and suit the words around it, read by the reader's own checks as if it were the only fact. The
// reader, reading every fact, must link this same occurrence to that same fact with the same signed key.

/** A fact's id as the lane's request shows it: [F1] is the first fact. */
export const factId = (index: number) => `[F${index + 1}]`;
/** An id as a draft writes it, with the spaces before it, which go with it. */
const ID = /[ \t]*\[F(\d{1,4})\]/g;
/**
 * No brackets or bare fact tokens may survive stripping or reviewer edits. A bare token the issuer's own evidence
 * writes as a word, such as the company F5 or a peer list naming F5, is a name, not an id; brackets never are.
 */
const ID_LIKE = /[[\]]|\bF\d+\b/gi;
function namesLikeIds(evidence?: Pick<Evidence, "company" | "ticker" | "facts">): Set<string> {
  if (!evidence) return new Set();
  const words = [evidence.company, evidence.ticker, ...evidence.facts.flatMap((f) => [f.label, f.value])].join("\n");
  return new Set(Array.from(words.matchAll(/\bF\d+\b/g), (m) => m[0]));
}
function leftoverMarker(text: string, evidence?: Pick<Evidence, "company" | "ticker" | "facts">): RegExpExecArray | null {
  const names = namesLikeIds(evidence);
  for (const found of text.matchAll(ID_LIKE)) if (!names.has(found[0])) return found;
  return null;
}
export const hasFactMarker = (memo: Memo, evidence?: Pick<Evidence, "company" | "ticker" | "facts">) => leftoverMarker(memoText(memo), evidence) !== null;

/** Keep ids in private replay records and redraft feedback only. */
export function publicDetail(detail: string): string {
  return detail.replace(/\[[^\[\]\n]*\]|\(F\d+\)|\bF\d+\b|[\[\]]/gi, "fact reference");
}

export interface Ids { text: string; ids: { at: number; id: number }[] }

/** A text without its ids, and where each one stood in what is left. */
export function withoutIds(text: string): Ids {
  const ids: Ids["ids"] = [];
  let removed = 0;
  const rest = text.replace(ID, (written: string, id: string, offset: number) => {
    ids.push({ at: offset - removed, id: Number(id) });
    removed += written.length;
    return "";
  });
  return { text: rest, ids };
}

/** The memo as it is reviewed and published: every part without its ids. */
export function unmarked(memo: Memo): Memo {
  const strip = (text: string) => withoutIds(text).text;
  return {
    headline: strip(memo.headline), summary: strip(memo.summary),
    sections: memo.sections.map((s) => ({ heading: strip(s.heading), paragraphs: s.paragraphs.map(strip) })),
    caveats: memo.caveats.map(strip),
  };
}

/** A few words of the text before a position, within its part of the memo, to say where in the draft a problem is. */
const before = (text: string, at: number) => {
  const from = Math.max(0, at - 40, text.lastIndexOf("\n", at - 1) + 1);
  const words = text.slice(from, at).split(/\s+/);
  return (from === at - 40 ? words.slice(1) : words).join(" ").trim();
};

/** What a figure's clause must and must not say, as a redraft is told. */
const DESCRIBE = "name its measure, and its case and period where the label gives them, as the label does, in the same clause and " +
  "before the figure; a clause runs to the next comma, semicolon, \"and\", \"while\", \"but\" or figure, and must name no other " +
  "measure, case or period, before the figure or after it";

/**
 * Each id against the figure it follows, in the memo's text without its ids, read as memos:check and the site read it.
 * Returns a line for every figure without exactly one id, or whose id names a fact that does not state it or does not
 * suit the words around it; for every id that follows no figure; and which figures the reader found in no fact.
 */
function idProblems(marked: Memo, evidence: Evidence, memo: Memo): { lines: string[]; unresolved: Set<string>; comparisons: string[] } {
  const { facts } = evidence;
  const { text, ids } = withoutIds(memoText(marked));
  const lines: string[] = [];
  const unresolved = new Set<string>();
  const named = (i: number) => `${factId(i)} "${facts[i]!.label}"`;
  const valued = (i: number) => (facts[i]!.value.length <= 40 ? ` (${facts[i]!.value})` : "");
  const span = facts.length ? `the facts run from [F1] to ${factId(facts.length - 1)}` : "there are no facts";
  // Both readings use the same text. The callback bounds include accounting parentheses and any outer
  // currency, even when the reader takes a parenthesis as an aside and only links the digits inside it.
  type Occurrences = Map<number, { end: number; key: string }>;
  const full: Occurrences = new Map();
  const segments = memoSegments(text, evidence, (start, key, end) => full.set(start, { end, key }));
  const method = facts.filter((f) => f.label === "Method" && f.value === "P/E against peers");
  const fits = new Map<number, Occurrences>();
  const fitsAt = (fact: number, start: number) => {
    const cached = fits.get(fact);
    if (cached) return cached.get(start);
    const occurrences: Occurrences = new Map();
    memoSegments(text, { ...evidence, facts: [facts[fact]!, ...method] }, (from, key, end, index) => {
      if (index === 0) occurrences.set(from, { end, key });
    });
    fits.set(fact, occurrences);
    return occurrences.get(start);
  };
  // Some dates (for example Dec 8 without the year) may also produce a count in the reader.
  const dates = new Set<number>();
  const markDate = (start: number, end: number) => {
    for (let at = start + 1; at <= end; at++) dates.add(at);
  };
  laneDates(text, evidence, markDate);
  for (const date of text.matchAll(new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)? +${MONTH_NAME}|${MONTH_NAME} +\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}/\\d{1,2})\\b`, "gi"))) {
    markDate(date.index, date.index + date[0].length);
  }
  const leftover = leftoverMarker(text, evidence);
  if (leftover) lines.push(`an id written another way after "${before(text, leftover.index)}": write each one as [F<number>], right after its figure`);
  const percents = spelledPercents(text, evidence).spelled;
  for (const [figure, phrase] of percents) {
    if (!figure.endsWith(" points") && lookAlone(figure, [""], evidence)?.as === "written") lines.push(`"${phrase}": write a figure in digits exactly as its fact does (${figure}), with its fact id after it`);
  }
  const claimed = new Map<number, string>();
  const taken = new Set<number>();
  let at = 0;
  for (const segment of segments) {
    const start = at;
    at += segment.text.length;
    if (segment.kind !== "figure") continue;
    const rest = text.slice(at);
    const prefix = rest.startsWith(")") ? /[$£€¥₹₩]?\($/.exec(text.slice(0, start))?.[0] ?? "" : "";
    const from = full.has(start) ? start : start - prefix.length;
    const end = full.get(from)?.end ?? (prefix ? at + 1 : at);
    const core = text.slice(from, end);
    const scale = memoScale(text.slice(end));
    const shown = core + scale;
    const context = before(text, from).replace(/\($/, "").trimEnd();
    const where = `"${[context, shown].filter(Boolean).join(" ")}`;
    const mine = ids.flatMap((id, i) => !taken.has(i) && (id.at === at || id.at === end || id.at === end + scale.length) ? [i] : []);
    for (const i of mine) taken.add(i);
    if (/^\d+$/.test(segment.text) && dates.has(at)) {
      if (mine.length) lines.push(`${where}": a date or a year takes no fact id`);
      continue;
    }
    if (segment.fact === null) unresolved.add(segment.text);
    if (mine.length !== 1) {
      if (mine.length > 1) lines.push(`${where}" has ${mine.length} fact ids: give each figure the id of the one fact it is copied from`);
      else if (segment.fact !== null) lines.push(`${where}" has no fact id: write the id of the fact it is copied from right after it (the words around it read as ${named(segment.fact)})`);
      else lines.push(`${where}" has no fact id, and ${shown} ${whyNotFound(segment.text, text.slice(from), evidence)}`);
      continue;
    }
    const cited = ids[mine[0]!]!.id - 1;
    if (cited < 0 || cited >= facts.length) {
      lines.push(`${where} [F${cited + 1}]": no fact has that id; ${span}`);
      continue;
    }
    const read = full.get(from);
    const alone = fitsAt(cited, from);
    if (alone && alone.end === end) claimed.set(from, alone.key);
    if (segment.fact === cited && read && alone && read.end === alone.end && read.key === alone.key) continue;
    // Diagnosis only. An isolated amount can never satisfy an id. Normalize accounting syntax to an explicit
    // minus for this lookup so a bare parenthetical cannot be misread as a positive aside.
    const signed = core.replace(/^([$£€¥₹₩]?)\(([$£€¥₹₩]?\d[\d,.]*(?:%|[x×])?)\)$/i, "−$1$2");
    const states = lookAlone(signed, [scale], { ...evidence, facts: [facts[cited]!] });
    const id = `${where} ${factId(cited)}"`;
    if (read && alone && read.key !== alone.key) {
      lines.push(`${id}: the words read as ${named(segment.fact!)} with a different sign than ${named(cited)}; describe the intended measure, case and period unambiguously or omit it`);
    } else if (states?.as === "written" || alone) {
      lines.push(`${id}: ${named(cited)} states it, but the words around it in the memo do not describe that fact` +
        `${segment.fact !== null ? ` (they read as ${named(segment.fact)})` : ""}: ${DESCRIBE}`);
    } else if (states?.as === "negative") {
      lines.push(`${id}: ${named(cited)}${valued(cited)} is a negative amount; write it with its sign exactly as the fact does`);
    } else {
      const elsewhere = segment.fact === null ? lookAlone(signed, [scale], evidence) : null;
      const other = segment.fact ?? (elsewhere?.as === "written" ? facts.indexOf(elsewhere.fact) : -1);
      lines.push(`${id}: ${named(cited)}${valued(cited)} does not state ${shown}. Copy each figure exactly as its fact writes it, ` +
        `with its sign, currency, scale and unit, and never compute one${other >= 0 ? `; ${named(other)} states ${shown}` : ""}`);
    }
  }
  // No isolated-number fallback: an id on a name, date or count read as prose has no citation.
  for (const [i, id] of ids.entries()) {
    if (taken.has(i)) continue;
    const where = `"${before(text, id.at)} [F${id.id}]"`;
    if (dates.has(id.at)) lines.push(`${where}: a date or a year takes no fact id`);
    else lines.push(`${where}: an id goes only right after a figure (and its scale word, if it has one)`);
  }
  // A sentence in isolation can resolve parentheses differently. Check its comparisons with the named
  // readings too, without removing any comparison failure from the ordinary stripped-text check.
  const comparisons: string[] = [];
  let offset = 0;
  for (const part of parts(memo)) {
    for (const sentence of sentences(part)) {
      const start = text.indexOf(sentence, offset);
      offset = start + sentence.length;
      if (!sentence.includes("(")) continue;
      const found = amounts(sentence, facts, evidence.company, evidence.ticker);
      for (const amount of found) {
        const key = claimed.get(start + amount.start);
        if (key) amount.value = (key.startsWith("-") ? -1 : 1) * Math.abs(amount.value);
      }
      comparisons.push(...contradicted(sentence, found, evidence));
    }
  }
  return { lines, unresolved, comparisons };
}

/** A draft checked with its fact ids, and the memo it becomes without them: what is reviewed and published. */
export interface MarkedCheck extends CheckResult { memo?: Memo }

/**
 * Every check on a draft written with fact ids: `checkDraft`'s checks on the memo without its ids, which is the text
 * that is reviewed and published, and every id against the figure it follows. It passes only when both pass, so it
 * rejects whatever `checkDraft` rejects. A figure the reader found in no fact is told about once, with what the fact
 * its id names says.
 */
export function checkMarkedDraft(candidate: unknown, evidence: Evidence): MarkedCheck {
  const parsed = MemoSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, problems: [{ rule: "shape", detail: "Not a memo in the form asked for" }] };
  const memo = unmarked(parsed.data);
  const checks = everyCheck(memo, evidence);
  const ids = idProblems(parsed.data, evidence, memo);
  const restated = new Set(checks.unsupported.filter((u) => !u.spelled && ids.unresolved.has(u.figure)).map((u) => u.problem));
  const problems: Problem[] = [
    ...checks.problems.filter((p) => p.rule === "shape"),
    ...ids.lines.map((detail) => ({ rule: "figure" as const, detail })),
    ...checks.problems.filter((p) => p.rule !== "shape" && !restated.has(p)),
  ];
  for (const wrong of ids.comparisons) {
    const detail = `${wrong} contradicts the figures`;
    if (!problems.some((p) => p.rule === "comparison" && p.detail === detail)) problems.push({ rule: "comparison", detail });
  }
  return { ok: checks.problems.length === 0 && problems.length === 0, problems, memo };
}

/** The memo's problems as the lines a redraft is told about. */
export const problemLines = (problems: Problem[]): string[] => problems.map((p) => `${p.rule}: ${p.detail}`);
