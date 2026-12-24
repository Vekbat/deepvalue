// =============================================================================
// MEMO LANE: SHAPE AND ADVICE
// Two checks code makes on a memo's words, whatever its figures: that it has the shape every memo is held to, and that
// no sentence is a recommendation, rating, price target or forecast of the share price, or an order that names the
// issuer ("Hold AAPL", "Our rating is Strong Buy"). The rest of a slot memo's checks are in slots.ts.
// Pure: no network, no files.
// =============================================================================

import type { Memo } from "../../src/ai/memo";
import { memoText } from "../../src/ai/memoText";

type Issuer = { ticker: string; company: string };

/**
 * What a new memo is held to, and its writer told: four sections of exactly two paragraphs, at least 300 words in them.
 * A memo whose reviewer deleted sentences may keep less (slots.ts, EDITED_SHAPE). Caveats are one sentence each. The
 * longest memo the reviewed set holds is about 3,600 characters: the limit bounds what a review can cost.
 */
export const SHAPE = { sections: 4, paragraphs: 2, minWords: 300, maxWords: 900, maxCaveats: 6, maxChars: 6000 } as const;

/** Every part of the memo that is prose, each on its own, so a sentence never runs from one part into the next. */
const parts = (memo: Memo): string[] => [memo.headline, memo.summary, ...memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...memo.caveats];

/** What is wrong with a memo's shape. `least`: the fewest paragraphs a section and words the sections may have. */
export function shapeProblems(memo: Memo, least: { paragraphs: number; words: number } = { paragraphs: SHAPE.paragraphs, words: SHAPE.minWords }): string[] {
  const problems: string[] = [];
  const all = parts(memo);
  if (all.some((text) => !text.trim())) problems.push("An empty headline, heading, paragraph or caveat");
  if (memo.sections.length !== SHAPE.sections) problems.push(`${memo.sections.length} sections, not ${SHAPE.sections}`);
  if (memo.sections.some((s) => s.paragraphs.length < least.paragraphs || s.paragraphs.length > SHAPE.paragraphs)) problems.push(least.paragraphs === SHAPE.paragraphs ? `A section without exactly ${SHAPE.paragraphs} paragraphs` : `A section without ${least.paragraphs} to ${SHAPE.paragraphs} paragraphs`);
  if (!memo.caveats.length) problems.push("No caveats");
  if (memo.caveats.length > SHAPE.maxCaveats) problems.push(`${memo.caveats.length} caveats, over ${SHAPE.maxCaveats}`);
  const body = memo.sections.flatMap((s) => s.paragraphs).join(" ").trim().split(/\s+/).length;
  if (body < least.words) problems.push(`${body} words in the sections, under ${least.words}`);
  const words = memoText(memo).trim().split(/\s+/).length;
  if (words > SHAPE.maxWords) problems.push(`${words} words, over ${SHAPE.maxWords}`);
  const length = all.join("\n").length;
  if (length > SHAPE.maxChars) problems.push(`${length} characters, over ${SHAPE.maxChars}`);
  if (/\*\*|^#+\s|^\s*[-•]\s/m.test(all.join("\n"))) problems.push("Markdown, bullets or extra headings in the prose");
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
function issuerNames(issuer: Issuer): string {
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
export function adviceIn(sentence: string, issuer?: Issuer): string[] {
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
