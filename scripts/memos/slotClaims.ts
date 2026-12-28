// =============================================================================
// MEMO LANE: WHAT A SENTENCE CLAIMS IN WORDS (plan steps 3 and 4)
// Phrase rules for one sentence of a slot draft: what closes the gap to the price, which method leads, what is
// unavailable, advice, amounts written in words, notes pasted in, stock headlines, and claims about the business, the peers or the model's intentions with nothing behind them.
//
// BLOCK is kept for a claim that is wrong as written, or that no evidence here could ever bear out: a named cause said
// to explain the gap, the WACC result with the wrong sign, a typed amount, an order to trade. Softer wording ("rests
// on", "leans on", "supports") is a FLAG: the words do not settle it, so a reader does.
//
// Pure: no network, no AI, no files.
// =============================================================================

import type { NumberAtom } from "../../src/workspace/memoAtoms";
import { adviceIn } from "./checks";
import { support, type Book, type Finding, type Reading } from "./slotFigures";

export type ClaimRule =
  | "driver" | "wacc" | "lead" | "number-word" | "unavailable" | "advice" | "pasted-note" | "disclaimer" | "signposting"
  | "support" | "certainty" | "business-fact" | "headline" | "limit" | "instruction";
type Found = Finding<ClaimRule>;

export interface ClaimBook extends Book {
  issuer?: { ticker: string; company: string };
  /** Every word the evidence uses, lower case: a name outside it came from the writer. */
  vocabulary: Set<string>;
  /** Statements and context notes as they render. */
  notes: { key: string; text: string; context: boolean }[];
  /** The limitations the memo gives as caveats, by key: code prints each there, and nowhere else. */
  caveats: Set<string>;
}

const block = (rule: ClaimRule, reason: string, keys?: string[]): Found => ({ level: "block", rule, reason, keys });
const flag = (rule: ClaimRule, reason: string, keys?: string[]): Found => ({ level: "flag", rule, reason, keys });

// ── What closes or explains the gap to the price ────────────────────────────

const CAUSE = /\b(?:growth|margins?|profitability|multiples?|terminalValue|peers?|deals?|precedents?|cash flows?|revenue|sales|earnings|capital spending|capex|tax(?:es)?|leverage|buybacks?|sentiment|recovery|recovering|expansion|priceEarnings|ev(?:Ebitda|Ebit|Revenue)|working capital|momentum|acquisitions?)\b/gi;
const RATE = /\brate(?:Higher|Lower)\b|\b(?:WACC|discount[- ]rate|cost of capital|required return|stress(?:es)?|sensitivit(?:y|ies))\b/gi;
const NAMES_RATE = /\brate(?:Higher|Lower)\b|\b(?:WACC|discount[- ]rate|cost of capital|required return)\b/i;
const GAP = String.raw`(?:gap|shortfall|difference|distance|disconnect|divergence|mismatch)`;
const VERB = String.raw`(?:explain|account for|drive|cause|close|bridge|erase|eliminate|fill|make up|narrow|shrink|widen|remove|cross|reach)`;
const FORMS = VERB.slice(3, -1).split("|").flatMap((v) => (v === "account for" ? ["accounts? for", "accounted for", "accounting for"] : v === "make up" ? ["makes? up", "made up", "making up"]
  : [`${v}(?:e?s|d|ed)?`, `${v.replace(/e$/, "")}ing`])).join("|");
const CLOSES = new RegExp(String.raw`\b(${FORMS})\s+(?!to\b)((?:(?!\b(?:is|are|was|and|which|that|than)\b)[^\s.;:]+\s+){0,6}?)(?:valuation |remaining |whole |entire )?(?:${GAP}\b(?!s)|(?:share )?(?:price|quote)\b|(it|this|that)(?=\s*(?:[.,;:!?]|$|(?:alone|entirely|fully|completely|on its own|by itself)\b)))`, "gi");
const PASSIVE = new RegExp(String.raw`\b(?:${GAP}|(?<!\boffer )premium)\b[^.;,]{0,50}?\b(?:(?:is|are|was) (?:\w+ )?(?:explained by|driven by|caused by|due to|down to|because of)|(?:comes?|stems?|arises?|results?|derives?) (?:\w+ )?from|reflects?)\b([^.;,]{0,40})`, "gi");
const TO_PEERS = new RegExp(String.raw`\b${GAP}\s+(?:to|with|from|against)\s+(?:the |its |their )?(?:peers?|peer \w+|multiples?|comparables)\b(?![^.;]{0,40}\b(?:price|quote)\b)`, "i");
/** "The gap between net income and EBITDA" is not the gap to the price. */
const OTHER_GAP = new RegExp(String.raw`\b${GAP}\s+(?:between|in|within|among)\s+(?![^.;]{0,60}\b(?:price|quote|dcf|value|valuation|model|market)\b)|\b(?:income|earnings|ebitda|margin|cash|growth|tax|funding|coverage)\s+gap\b`, "i");
const NOT = /\b(?:not|cannot|never|no|nor|neither|fails? to|without|short of)\b|n['’]t\b/i;
const CLAUSE = /[;:—]|,\s(?:which|so|and|but|while|whereas|although|though|yet)\b|\b(?:while|whereas|but|because|although)\b/gi;

/** "Growth, not the discount rate, explains": the cause named is growth. */
const withoutContrast = (text: string) => text.replace(/,?\s(?:not|rather than|instead of)\s(?:the |a |an )?[^,.;]{2,30}(?=,)/gi, " ");
const lastMatch = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].at(-1);

type Outcome = "part" | "reaches" | "crosses" | "away" | "unchanged";

/** What a WACC one point higher or lower does to the gap between the base DCF and the price, on the figures shown. */
export function waccOutcome(book: Book, side: "higher" | "lower"): { outcome: Outcome; share: number } | null {
  const [base, moved, price] = ["dcf.value.base", side === "higher" ? "dcf.value.waccHigher" : "dcf.value.waccLower", "market.price"].map((k) => book.atoms.get(k)) as (NumberAtom | undefined)[];
  if (!base || !moved || !price) return null;
  const cents = (a: NumberAtom) => Math.round(a.shown * 100);
  const gap = cents(price) - cents(base);
  if (!gap) return null;
  const share = (cents(moved) - cents(base)) / gap;
  return { share, outcome: share < 0 ? "away" : share === 0 ? "unchanged" : share < 1 ? "part" : share === 1 ? "reaches" : "crosses" };
}

function drivers({ text: whole, slots }: Reading, book: Book): Found[] {
  const text = withoutContrast(whole);
  const asks = /\?\s*$|^\s*(?:does|do|is|are|can|could|what|why|how|which|will|would)\b[^.]*$/i.test(text);
  const found: Found[] = [];
  const tested = book.e.relations.find((r) => r.explains);
  const keys = tested ? [tested.key] : [];
  const only = tested ? "The only tested cause is a one-point change in WACC" : "No cause is tested here";
  const near = (m: RegExpMatchArray) => text.slice(Math.max(0, m.index! - 20), m.index! + m[0].length + 60).split(/[.;]/)[0]!;
  // "The difference" with no price in the sentence may be another one.
  const sure = (m: RegExpMatchArray) => /\b(?:gap|shortfall|premium (?:to|over) the (?:base )?DCF)\b/i.test(m[0]) || /\b(?:price|quote)\b/i.test(text);
  for (const m of text.matchAll(CLOSES)) {
    if (OTHER_GAP.test(near(m))) continue;
    const verb = m[1]!.toLowerCase();
    const toPrice = /\b(?:price|quote)$/i.test(m[0]);
    if (toPrice && !/^(?:cross|reach)/.test(verb)) continue;
    const from = lastMatch(text.slice(0, m.index), CLAUSE);
    const own = text.slice(from ? from.index + from[0].length : 0, m.index);
    let before = own;
    // "... to ‹1›, closing ‹2› of the gap" and "But a rate rise ..., crossing the price" keep the sentence's subject.
    const all = text.slice(0, m.index);
    if (!lastMatch(before, CAUSE) && !lastMatch(before, RATE) && (/ing$/.test(verb.split(" ")[0]!) || (lastMatch(all, RATE) && !lastMatch(all, CAUSE)))) before = all;
    const cause = lastMatch(before, CAUSE);
    const rate = lastMatch(before, RATE);
    if (rate && (!cause || rate.index > cause.index || /^(?:cross|reach)/.test(verb))) {
      if (!asks) found.push(...wacc(verb, m[2]!, before, own, { text, slots, cites: [] }, book, keys));
    } else if (toPrice || (m[3] && /^(?:cross|reach)/.test(verb))) continue; // "the cash flows can reach it"
    else if (cause && !m[3]) {
      // "Capital spending does not explain the gap" may be fair: nothing here tests it either way.
      const denied = NOT.test(before.slice(cause.index)) || /\b(?:no|neither|nor)\s+(?:(?!but\b)\w+\s+){0,2}$/i.test(before.slice(0, cause.index));
      if (TO_PEERS.test(near(m))) found.push(flag("driver", `Says what "${cause[0]}" does to the gap to the peers, which nothing here tests.`, keys));
      else found.push(asks || denied ? flag("driver", `Asks or denies that "${cause[0]}" closes the gap to the price. ${only}.`, keys)
        : (sure(m) ? block : flag)("driver", `Says what "${cause[0]}" does to the gap to the price. ${only}: say what the figures are, not what causes the gap.`, keys));
    } else if (cause || !m[3]) {
      found.push(flag("driver", `Says what explains or closes the gap to the price without naming a tested cause. ${only}.`, keys));
    }
  }
  for (const m of text.matchAll(PASSIVE)) {
    if (OTHER_GAP.test(near(m))) continue;
    const cause = lastMatch(m[1]!, CAUSE);
    const rate = lastMatch(m[1]!, RATE);
    // "Somewhere other than growth" denies it.
    const denied = /\b(?:other than|rather than|not)\b/i.test(m[1]!.slice(0, cause?.index));
    if (cause) found.push((sure(m) && !denied ? block : flag)("driver", `Says the gap to the price comes from "${cause[0]}". ${only}.`, keys));
    else if (rate) found.push(flag("driver", `Says the gap to the price comes from the discount rate. ${only}.`, keys));
  }
  // "The gap vanishes with better margins", "the price gap disappears when the discount rate falls".
  for (const m of text.matchAll(VANISHES)) {
    if (OTHER_GAP.test(near(m))) continue;
    const [, said, verb, tail] = m as unknown as string[];
    const cause = lastMatch(tail!, CAUSE);
    const denied = asks || NOT.test(said!);
    if (RATE_ONCE.test(tail!)) { if (!denied) found.push(...wacc(/^(?:narrow|shr)/i.test(verb!) ? "narrow" : "eliminate", "", tail!, "", { text, slots, cites: [] }, book, keys)); }
    else if (cause) found.push((denied || SUPPOSED.test(text) ? flag : block)("driver", `Says "${cause[0]}" closes the gap to the price. ${only}: say what the figures are, not what causes the gap.`, keys));
    else found.push(flag("driver", `Says what closes the gap to the price. ${only}.`, keys));
  }
  if (found.length) return found;
  for (const [pattern, needs] of SOFT) {
    const m = pattern.exec(text);
    if (m && harmless(text, m)) continue;
    const after = m ? text.slice(m.index, m.index + m[0].length + 60).split(/[.;]/)[0]! : "";
    if (m && (!needs || new RegExp(`${CAUSE.source}|${RATE.source}|\\bwhether\\b`, "i").test(after))) {
      return [flag("driver", `"${m[0].trim()}" says what the price or the case for it depends on. ${only}.`, keys)];
    }
  }
  return [];
}

const VANISHES = new RegExp(String.raw`\b(?:${GAP}|premium)\b([^.;,]{0,40}?)\b(disappears?|vanish(?:es)?|evaporates?|melts? away|dissolves?|goes away|closes|narrows|shrinks)\s+(?:when|once|if|with|as|after|under|because|through)\b([^.;]*)`, "gi");
const SUPPOSED = /\b(?:would|could|might|may|if)\b/i;
const PRICED = new RegExp(String.raw`\b(?:price|quote|premium|discount(?! rate)|${GAP})\b|\bcase for\b`, "i");
/** What the DCF's value is made of, by construction: saying it rests on these says nothing about the price. */
const BUILT_ON = /^\s*(?:(?:a|an|the|its|our|that)\s+)?(?:perpetuityGrowth|perpetuity-growth terminalValue|terminalValue|discount[- ]rate|WACC|rate(?:Higher|Lower))\b/i;
/**
 * Soft wording that claims nothing about the price, so no reader is needed: "than our cash flows do" (a comparison's
 * verb), "the objection does not rest on ..." (the memo on its own argument), and "terminal value rests on perpetuity
 * growth" (arithmetic). Any of them with the price, the gap or "the case for" as its subject is still flagged.
 */
function harmless(text: string, m: RegExpExecArray): boolean {
  const before = text.slice(0, m.index);
  const clause = before.slice((lastMatch(before, CLAUSE)?.index ?? -1) + 1);
  if (/\b(?:do|does)\s*$/i.test(m[0]) && /\bthan\b[^.;,]*$/i.test(before)) return true;
  if (PRICED.test(clause)) return false;
  if (/^(?:rest|depend|rel|lean|hing)/i.test(m[0]) && /\b(?:do|does|did)\s+not\s*$|n['’]t\s*$/i.test(before) && /\b(?:views?|objections?|preferences?|arguments?|conclusions?|judge?ments?)\b/i.test(clause)) return true;
  return BUILT_ON.test(text.slice(m.index + m[0].length));
}

const SOFT: [RegExp, boolean][] = [
  [/\b(?:rest(?:s|ed|ing)?|depend(?:s|ed|ing)?|hing(?:e|es|ed|ing)|turn(?:s|ed|ing)?|rel(?:y|ies|ied|ying)|lean(?:s|ed|ing)?)\s+(?:\w+\s+){0,2}?(?:on|upon)\b/i, true],
  [/\bneeds?\s+(?:both|either)\b/i, true],
  [new RegExp(String.raw`\bexplains? (?:why|how)\b[^.;]*\b(?:price|quote|${GAP}|premium|discount)\b`, "i"), false],
  [/\b(?:growth|margins?|multiples?|cash flows?|earnings)\s+(?:must|has to|have to|will have to|does|do)\s*(?=[.,;]|$)/i, false],
  [new RegExp(String.raw`\b(?:is|lies) where (?:the|that|this) ${GAP}\b|\bleav(?:e|es|ing)\s+(?:\w+\s+){0,2}?${GAP}\b|\breasons? (?:for|behind) (?:the |that |this )?(?:${GAP}|premium|discount)\b`, "i"), false],
  [/\b(?:dispute|crux|debate|disagreement)\s+(?:is|comes down to|centres on|centers on)\b/i, true],
  // "Cash-flow assumptions keep the gap open".
  [new RegExp(String.raw`\b(?:keep|kept|hold|held|sustain|maintain|preserve|creat|open)(?:e?s|e?d|ing)?\s+(?:\w+\s+){0,3}?${GAP}\b(?!\s+(?:in|between)\b(?![^.;]{0,60}\b(?:price|quote)\b))`, "i"), false],
  [/\bseparat(?:e|es|ed|ing)\s+(?:the\s+)?(?:share\s+)?price\s+from\b|\bsupport\s+for\s+(?:assuming|(?:a|the)\s+recovery)\b/i, false],
];

/** The discount rate said to move: the two tokens plain() leaves, or the rate beside a word for a change in it. */
const RATE_MOVES = new RegExp(String.raw`\brate(?:Higher|Lower)\b|\b(?:higher|lower|cheaper|reduced|increased)\s+(?:WACC|discount[- ]rate|cost of capital)\b|\b(?:WACC|discount[- ]rate|cost of capital)\b[^.;,]{0,25}\b(?:falls?|fell|falling|drops?|cuts?|lower|lowered|reduc\w+|declin\w+|decreas\w+|eas(?:es?|ing)|ris(?:es?|ing)|rais\w+|higher|increas\w+|chang\w+|mov\w+|shift\w*)\b`, "i");
/** "The discount rate barely matters": the test's result, sized in words. */
const RATE_WEIGHT = /\b(?:WACC|discount[- ]rate|cost of capital)\b[^.;,‹]{0,25}\b(?:(?:barely|hardly|scarcely) (?:matters?|counts?|changes?|moves?)|(?:does not|doesn['’]t) (?:matter|count)|matters? little|is (?:irrelevant|immaterial|minor|beside the point))\b/i;
const RATE_WORD = /\brate(?:Higher|Lower)\b|\bWACC\b|\bdiscount(?:ing|[- ]rates?)?\b|\bcost of capital\b/i;
const GAP_WORD = new RegExp(String.raw`\b(?:${GAP}|premium|short of)\b`, "i");
/** "A cheaper cost of capital helps the case", "a lower discount rate moves the value": the result again, with no figure. */
const RATE_HELPS = /\b(?:helps?|hurts?|lifts?|raises?|moves?|lowers?|supports?|improves?|adds? to|narrows?|cuts?|reduces?)\s+(?:\w+\s+){0,2}?(?:values?|valuation|case|DCF|estimate|shares|answer|result|picture)\b/i;

/**
 * The WACC result has one place, its citation standing alone, which code prints. A sentence that cites it, or says
 * what a change in the rate does to the gap, puts it in words nobody computed: the reader deletes it.
 */
function waccProse({ text, slots, cites }: Reading, book: Book): Found[] {
  const tested = book.e.relations.find((r) => r.explains);
  // Cited beside others by a sentence that never mentions the rate, it is one citation too many and no claim.
  const cited = !!tested && cites.includes(tested.key) && (cites.length === 1 || RATE_WORD.test(text));
  const helps = RATE_MOVES.test(text) && RATE_HELPS.test(text) && !slots.some((key) => key.startsWith("dcf.value.wacc"));
  if (!cited && !helps && !(RATE_MOVES.test(text) && GAP_WORD.test(text)) && !RATE_WEIGHT.test(text)) return [];
  return [flag("wacc", "Says in its own words what the discount rate does to the gap. " + (tested ? "The result stands only as its citation alone, which code prints: delete this sentence unless it says something else." : "Nothing in the evidence tests that."), tested ? [tested.key] : [])];
}

/** The WACC result in the writer's own words, held to the four figures behind it. Code prints the result itself. */
function wacc(verb: string, what: string, before: string, own: string, { text, slots }: Reading, book: Book, keys: string[]): Found[] {
  const token = lastMatch(before, /\brate(Higher|Lower)\b/g)?.[1] ?? /\b(higher|lower)\b/i.exec(before)?.[1] ?? (/\b(?:reduc|cut|decreas|fall)\w*\b/i.test(before) ? "lower" : /\b(?:increas|rais|rise|lift)\w*\b/i.test(before) ? "higher" : undefined);
  const tested = book.e.relations.find((r) => r.explains)?.atoms.includes("dcf.value.waccHigher") ? "higher" : "lower";
  const side = (token?.toLowerCase() ?? tested) as "higher" | "lower";
  const result = waccOutcome(book, side);
  if (!result) return [flag("wacc", "Says what a change in the discount rate does to the gap; the figures do not test it.", keys)];
  const { outcome, share } = result;
  const shown = { part: `closes ${Math.round(share * 100)}% of the gap`, reaches: "just reaches the price", crosses: "takes the value past the price", away: "moves the value away from the price", unchanged: "leaves the value unchanged" }[outcome];
  const wrong = `On the figures, a WACC one point ${side} ${shown}. Write the tested result as its citation alone, and code prints it.`;
  // "The rate would have to be far higher to reach the price" says what it would take, not what the test shows.
  if (/\b(?:(?:would|must|will) (?:have|need) to|must|needs? to|has to|have to)\b/i.test(own)) return [flag("wacc", wrong, keys)];
  const slot = /‹(\d+)›/.exec(what);
  // "A WACC one point lower reaches ‹the DCF value›": a figure beside a figure, not a share of the gap.
  if (slot && /^(?:cross|reach)/.test(verb)) return [];
  if (slot) {
    const right = slots[Number(slot[1])] === "dcf.waccGap.closed" && side === tested;
    return right ? [] : [block("wacc", `The share of the gap closed is not this figure. ${wrong}`, keys)];
  }
  const partly = /\b(?:part|some|much|most|half|more than|little|only|fraction|bit)\b/i.exec(what)?.[0].toLowerCase();
  const past = outcome === "crosses" || outcome === "reaches";
  let holds: boolean | null;
  if (/^widen/.test(verb)) holds = outcome === "away";
  else if (/^cross/.test(verb)) holds = outcome === "crosses";
  else if (/^reach/.test(verb)) holds = past;
  else if (/^(?:narrow|shrink)/.test(verb)) holds = outcome === "part" ? true : past ? null : false;
  else if (partly) holds = outcome !== "part" ? (past ? null : false) : /most|much|more|half/.test(partly) ? share > 0.5 : /little|fraction|bit/.test(partly) ? (share < 0.25 ? true : null) : true;
  else holds = past;
  if (/\b(?:nearly|almost|all but)\s*$/i.test(own)) holds = outcome === "part" && share > 0.9 ? true : null;
  if (holds !== null && NOT.test(own)) holds = !holds;
  // Two causes in one sentence: the relation tests one.
  if (holds) return new RegExp(String.raw`,\s*so\b[^.;]*(?:${CAUSE.source})`, "i").test(text) ? [flag("driver", "Adds a second cause to the WACC result; only the WACC change is tested.", keys)] : [];
  // "The stress", "no sensitivity": which test is meant is not said.
  return [holds === false && NAMES_RATE.test(before) ? block("wacc", wrong, keys) : flag("wacc", wrong, keys)];
}

// ── Whether a method "supports" the price ───────────────────────────────────

function supports({ text }: Reading, book: Book): Found[] {
  const m = /\b(?:supports?|supported|backs?|underpins?|justif(?:y|ies)|vindicates?)\s+(?:the |its |this |today's )?(?:current |share |market )*(?:price|quote|valuation)\b/i.exec(text);
  if (!m || /\?\s*$/.test(text)) return [];
  const before = text.slice(0, m.index);
  const side = /\b(?:would|could|might|may|can|whether|if)\b/i.test(before) ? null : support(before.split(/[;:]|,\s/).at(-1)!, book);
  if (side === (NOT.test(before) ? "none" : "all")) return [];
  const price = book.atoms.has("market.price") ? ["market.price"] : [];
  return [flag("support", `"${m[0]}": ${side === "mixed" ? "some of those values are above the price and some below" : side ? `${side === "all" ? "every" : "no"} such value is at or above the price` : "check which values reach the price"}.`, price)];
}

const PRICE_WORD = /\b(?:price|quote|shares|stock|market|impliedBy|today['’]s level)\b/i;
/** "Offer the price little support", "do not support the price", "no support for paying today's price". */
const LITTLE = String.raw`(?:little|no|limited|scant|weak|thin|slim|minimal|scarce|slight|meagre|not much|hardly any|scarcely any|less)`;
const NO_SUPPORT = new RegExp(String.raw`\b${LITTLE}\s+(?:\w+\s+)?(?:support|backing)\b|(?:\b(?:not|cannot|never|nor|hardly|barely|scarcely|fails? to|neither)\b|n['’]t\b)[^‹.;:,]{0,25}\b(?:support|back|justify)s?\b|\bunsupported by\b`, "gi");
const METHOD_NAMES: [string, RegExp][] = [
  ["dcf", /\bDCF\b|\bcash[- ]flows?\b|\bbase case\b|\bforecasts?\b/i],
  ["peers", /\bpeers?\b|\bcomparables?\b|\b(?:listed|comparable) companies\b|\bcomparable trading\b|\bmultiples?\b/i], ["deals", /\bdeals?\b|\bprecedents?\b|\btransactions?\b/i],
];
const MULTIPLES = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];

/**
 * "Cash flow forecasts offer the price little support", with the price inside both DCF ranges: a method whose own range
 * holds the price gives it some. How much is a judgement, so the relations go to the reader beside the sentence.
 */
function littleSupport({ text }: Reading, book: Book): Found[] {
  const price = book.atoms.get("market.price");
  if (!price || price.unit === "date" || /\?\s*$/.test(text)) return [];
  const said = [...text.matchAll(NO_SUPPORT)].flatMap((m) => {
    // The clause it stands in, and else all that is before it: "Peers support the price; the DCF gives it little support".
    const start = Math.max(...[";", ":", ",", " but ", " while ", " whereas ", " though ", " although "].map((w) => { const i = text.lastIndexOf(w, m.index); return i < 0 ? 0 : i + w.length; }));
    const rest = text.slice(m.index + m[0].length);
    const clause = text.slice(start, m.index) + m[0] + rest.split(/[;:,]|\b(?:but|while|whereas|though|although)\b/i)[0]!;
    // "Little support for the margin" is about the margin.
    const object = /^\s*(?:for|to|the|its|our|any|an?)\s+([^;:,]*)/i.exec(rest)?.[1];
    return !object || PRICE_WORD.test(object) || PRICE_WORD.test(clause.slice(0, clause.indexOf(m[0]))) ? [{ words: m[0], clause, before: text.slice(0, m.index) }] : [];
  });
  // "Finds support in peer revenue multiples, not peer earnings": the second gives none.
  const not = /\b(?:support|backing)\b[^;:‹]*?,?\s(?:but )?(not (?:in |from |by )?([^;:,]*))/i.exec(text);
  if (not && PRICE_WORD.test(text) && !said.length) said.push({ words: not[1]!, clause: not[2]!, before: "" });
  const keys = new Set<string>();
  let words = "";
  for (const x of said) {
    const areas = [x.clause, x.before].map((t) => METHOD_NAMES.filter(([, pattern]) => pattern.test(t)).map(([area]) => area)).find((list) => list.length) ?? [];
    // "Peer multiples" and "deal multiples": the word alone is the peers'.
    const own = areas.includes("deals") && !/\bpeers?\b|\bcomparable/i.test(x.clause) ? areas.filter((a) => a !== "peers") : areas;
    const methods = MULTIPLES.filter((m) => x.clause.includes(m));
    const profits = /\bearnings\b|\bprofits?\b/i.test(x.clause) ? MULTIPLES.slice(1) : MULTIPLES;
    for (const area of own) for (const r of book.e.relations) {
      if (r.kind !== "range" || r.subject !== "market.price" || !r.reference[0]!.startsWith(`${area}.`)) continue;
      if (area !== "dcf" && !(methods.length ? methods : profits).includes(r.reference[0]!.split(".")[1]!)) continue;
      const ends = r.reference.map((k) => book.atoms.get(k)).filter((a): a is NumberAtom => !!a && a.unit !== "date").map((a) => a.shown);
      if (ends.length === 2 && price.shown >= Math.min(...ends) && price.shown <= Math.max(...ends)) { keys.add(r.key); words ||= x.words; }
    }
  }
  return keys.size ? [flag("support", `"${words}": the price is inside a range this method gives, so it does give the price some support. Check the claim against the relations.`, ["market.price", ...keys])] : [];
}

// ── The lead method ─────────────────────────────────────────────────────────

const LEADS = String.raw`(?:leads\b(?! to\b)|(?:is|are|as|remains?) (?:the|its|our|their) (?:lead\b|(?:leading|primary|main|principal) (?:valuation|method|measure|approach|anchor|model|guide|lens|basis|yardstick|benchmark)\b))`;
const METHOD_IS = String.raw`\b(?:lead|leading|primary|main|principal)\s+(?:valuation\s+)?(?:method|measure|approach|anchor|model)\s+(?:here\s+)?is\s+(?:the\s+)?`;
const DCF_NAME = String.raw`(?:DCF|discounted cash flows?|cash flow model)`;
const COMPS_NAME = String.raw`(?:peers?|peer multiples|multiples?|comparables|comps|priceEarnings|evEbitda)`;
const DCF_LEADS = new RegExp(String.raw`\b${DCF_NAME}\b[^.;,]{0,30}?\b${LEADS}|${METHOD_IS}${DCF_NAME}\b`, "i");
const COMPS_LEAD = new RegExp(String.raw`\b${COMPS_NAME}\b[^.;,]{0,30}?\b(?:lead\b(?! to\b)|${LEADS})|${METHOD_IS}${COMPS_NAME}\b`, "i");
const FIRST = String.raw`\b(?:most weight|more weight|greatest weight|prioriti[sz]es?|priority|takes? precedence|anchors?)\b`;
const WEIGHT = new RegExp(String.raw`${FIRST}[^.;,]{0,25}\b${DCF_NAME}\b|\b${DCF_NAME}\b[^.;,]{0,40}${FIRST}`, "i");

/** Which method the sentence calls the lead, if any. */
export function leadNamed(text: string): "dcf" | "comps" | null {
  if (NOT.test(text) || /\bcross-?checks?\b/i.test(text) && !DCF_LEADS.test(text)) return null;
  return DCF_LEADS.test(text) ? "dcf" : COMPS_LEAD.test(text) ? "comps" : null;
}

function lead({ text }: Reading, book: Book): Found[] {
  const says = leadNamed(text);
  const is = book.e.lead;
  const statement = book.e.statements.filter((s) => s.kind === "lead").map((s) => s.key);
  if (says === "dcf" && is !== "dcf") return [block("lead", "The DCF is not this model's lead method.", statement)];
  if (says === "comps" && is === "dcf") return [block("lead", "The DCF is this model's lead method; peer multiples are its cross-check.", statement)];
  if (is !== "dcf" && WEIGHT.test(text) && !NOT.test(text)) return [flag("lead", "Gives the DCF first weight, and the DCF is not this model's lead method.", statement)];
  return [];
}

// ── Amounts in words ────────────────────────────────────────────────────────

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMBER = `(?:${[...ONES, ...TENS, "hundred", "thousand", "dozen"].join("|")})`;
const NUMBERS = `${NUMBER}(?:[- ](?:and )?${NUMBER})*`;
const FRACTION = String.raw`(?:half|(?:a|one|two)[- ](?:third|quarter|fifth|tenth)s?|(?:two|three)[- ](?:thirds|quarters|fifths|tenths))`;
const AMOUNTS = new RegExp(String.raw`\b${NUMBERS}[- ](?:percent|per cent|percentage points?|points?|basis points|bps|times|fold|dollars|cents|billion|million|trillion)\b|\bfactor of ${NUMBERS}\b|\b(?:by|nearly|about|almost|roughly|over|than|under|only) ${FRACTION}\b|\b${FRACTION}(?:,)? (?:of|the|its|as)\b|\btwice\b(?! as (?:often|likely))|\b(?:doubl|tripl|trebl|quadrupl|halv)(?:e|es|ed|ing)\b(?![- ]?(?:count|check|digit))|\b\w+fold\b`, "gi");
const COUNTED = new RegExp(String.raw`\b(${NUMBERS})[- ](?:\w+ )?(years?|peers?|companies|deals?|transactions|announcements|multiples|methods)\b|\b(peer|deal) (?:count|number) is (${NUMBERS})\b`, "gi");
const value = (words: string) => words.toLowerCase().split(/[- ]/).reduce((sum, w) => sum + (ONES.includes(w) ? ONES.indexOf(w) : TENS.includes(w) ? 20 + 10 * TENS.indexOf(w) : 0), 0);

function numberWords(r: Reading, book: ClaimBook): Found[] {
  const found: Found[] = [];
  // Words the sentence may use because the evidence it slots or cites uses them, and the WACC test's own step.
  const own = [...r.slots.map((k) => book.atoms.get(k)?.phrase), ...r.cites.flatMap((k) => [book.relations.get(k)?.text, book.notes.find((n) => n.key === k)?.text, book.e.watchItems.find((w) => w.key === k)?.text])].join(" ").toLowerCase();
  const text = r.text.replace(/\b(?:first|second|latter|back|front|earlier|later|upper|lower|top|bottom) half\b|\bhalf[- ]year\b|\bat one point\b|\bone point (?:on|in|along|of) (?:a|an|the)\b|\b(?:no|on the) one[- ]hand\b/gi, " ");
  const share = book.atoms.get("dcf.terminalShare");
  for (const m of text.matchAll(AMOUNTS)) {
    const words = m[0].toLowerCase();
    if (/^(?:one|a)[- ](?:percentage )?points?$/.test(words) && (RATE_ONCE.test(text) || /\b(?:higher|lower) rate\b/i.test(text) || /^\s+(?:rate|(?:\w+ )?(?:move|shift|change|step|rise|cut|increase|range|swing|band))\b/i.test(text.slice(m.index + words.length)) || r.slots.some((k) => /wacc/i.test(k)))) continue;
    if (/\bterminalValue\b/.test(text) && share && share.unit === "percent" && !/percent|point/.test(words)) {
      const holds = fraction(text.slice(Math.max(0, m.index - 24)), share.shown);
      if (holds !== null) { if (!holds) found.push(block("number-word", `"${m[0]}": terminal value is ${share.text} of the enterprise value.`, [share.key])); continue; }
    }
    if (words.replace(/^(?:by|nearly|about|almost|roughly|over|than|under|only) |,? (?:of|the|its|as)$/g, "").split(/[- ]/).every((w) => new RegExp(`\\b${w}\\b`).test(own))) continue;
    found.push(block("number-word", `"${m[0]}" is an amount in words: use the fact's slot, or drop it.`));
  }
  if (share?.unit === "percent") found.push(...shareWords(text, share));
  for (const m of text.matchAll(COUNTED)) {
    const n = value(m[1] ?? m[4]!);
    if (n < 2) continue;
    const noun = (m[2] ?? m[3]!).toLowerCase();
    const kind = /year/.test(noun) ? "years" : "count";
    const area = /peer|compan/.test(noun) ? "peers." : /deal|transact/.test(noun) ? "deals." : /announce/.test(noun) ? "announcements." : "";
    const known = /multiple|method/.test(noun) || own.includes(m[0].toLowerCase()) || book.notes.some((x) => !x.context && x.text.toLowerCase().includes(m[0].toLowerCase()))
      || book.e.atoms.some((a) => (a.unit === kind && "value" in a && a.value === n && (kind === "years" || a.key.startsWith(area))) || a.phrase.toLowerCase().includes(m[0].toLowerCase()));
    if (!known) found.push(flag("number-word", `"${m[0]}" is a count no fact gives.`));
  }
  const digits = /\b(?:single|double|triple)[- ]digit\b/i.exec(text);
  if (digits) found.push(flag("number-word", `"${digits[0]}": check it against the figures.`));
  return found;
}
const RATE_ONCE = new RegExp(RATE.source, "i");

const TERMINAL = String.raw`(?:terminalValue|cash flows (?:beyond|after) the (?:explicit )?forecast(?: (?:period|years?))?)`;
const WHOLE = String.raw`(?:DCF|enterpriseValue|value|valuation|total|estimate|model|answer|result|it)\b`;
const PORTION = String.raw`(?:(small|slim|slight|modest|minor|tiny|narrow|large|clear|comfortable|vast|great|overwhelming|bare) )?(minority|majority|most|bulk|lion['’]s share|sliver|(?<=small |slim |modest |minor |tiny )(?:part|share|portion|fraction|slice))`;
/** "Terminal value makes up a minority of the DCF", "most of the value comes from terminal value". */
const TERMINAL_SHARE = new RegExp(String.raw`\b${TERMINAL}\b([^.;:,‹]{0,30}?)\b(?:makes? up|is|are|accounts? for|represents?|suppl(?:y|ies)|provides?|contributes?|forms?|carr(?:y|ies)|holds?)\b([^.;:,‹]{0,12}?) (?:the |a |an |its )?${PORTION} of (?:(?:the|our|its|this|that|base(?:[- ]case)?|whole) )*${WHOLE}|\b${PORTION} of (?:(?:the|our|its|this|that|base(?:[- ]case)?|whole) )*${WHOLE}[^.;:,‹]{0,30}?\b(?:is|comes? from|sits? in|lies in|rests? on|depends? on)\b([^.;:,‹]{0,12}?) (?:the )?${TERMINAL}`, "gi");

/** A word for more or less than half, against the terminal share as printed. */
function shareWords(text: string, share: NumberAtom): Found[] {
  return [...text.matchAll(TERMINAL_SHARE)].flatMap((m): Found[] => {
    const portion = (m[4] ?? m[6])!;
    const small = !/^(?:majority|most|bulk|lion)/i.test(portion);
    if (small ? share.shown < 0.5 : share.shown > 0.5) return [];
    const denied = NOT.test(`${text.slice(0, m.index).split(/[;:,—]/).at(-1)} ${m[1] ?? ""} ${m[2] ?? ""} ${m[7] ?? ""}`);
    return denied || /\b(?:if|would|could|might|may)\b/i.test(text) ? [] : [block("number-word", `"${portion}": terminal value is ${share.text} of the enterprise value.`, [share.key])];
  });
}

/** "More than three quarters" against the terminal share, or null when the words set no bound. */
function fraction(text: string, share: number): boolean | null {
  const parts: Record<string, number> = { half: 0.5, "two thirds": 2 / 3, "a third": 1 / 3, "one third": 1 / 3, "a quarter": 0.25, "one quarter": 0.25, "three quarters": 0.75 };
  const m = /\b(more than|over|above|at least|less than|under|below|from|between)?\s*(half|two[- ]thirds|(?:a|one)[- ]third|(?:a|one)[- ]quarter|three[- ]quarters)(?:\s+(?:to|and)\s+(two[- ]thirds|three[- ]quarters))?/i.exec(text);
  if (!m) return null;
  const at = parts[m[2]!.toLowerCase().replace("-", " ")]!;
  if (m[3]) return share >= at && share <= parts[m[3].toLowerCase().replace("-", " ")]!;
  if (!m[1] || /from|between/i.test(m[1])) return Math.abs(share - at) <= 0.05 ? true : null;
  return /more|over|above|least/i.test(m[1]) ? share > at : share < at;
}

// ── Sentences about what is missing, filler and disclaimers ─────────────────

const NOTHING = String.raw`(?:unavailable|not available|not (?:supplied|provided|given|disclosed|reported|computed|calculated))`;
const PHRASES: [RegExp, "block" | "flag", ClaimRule, string][] = [
  [new RegExp(String.raw`\b(?:is|are|was|were|remains?)\s+(?:currently\s+|still\s+)?${NOTHING}\b|\bunavailable\b`, "i"), "block", "unavailable", "leave out what the facts do not give; never write that a figure is unavailable"],
  [/\bno\s+(?:[\w/'’-]+\s+){0,3}?(?:figures?|values?|multiples?|rates?|estimates?|data|numbers?|ranges?|medians?|returns?|results?|forecasts?|ratios?|margins?|growth|detail|information)\s+(?:is|are|was|were)\s+(?:supplied|provided|given|available|disclosed|reported|computed)\b/i, "block", "unavailable", "leave out what the facts do not give"],
  [/\bthe (?:facts|data|evidence) (?:do|does) not (?:give|include|provide|contain|report|disclose)\b|\bthe model does not (?:give|provide|report|disclose)\b|\bn\/a\b|\b(?:cannot|can't|could not) be (?:determined|computed|calculated)\b/i, "block", "unavailable", "leave out what the facts do not give"],
  [/\b(?:is|are|was|were)\s+(?:missing|absent)\b|\b(?:filings?|company|management|model|data|facts)\b[^.;,]{0,20}\b(?:omits?|leaves? out|(?:do|does) not (?:say|show|tell|explain|include|contain))\b|\bno\s+(?:[\w/'’-]+\s+){0,4}?(?:is|are)\s+(?:supplied|provided|given|available|disclosed|reported|computed)\b|\b(?:prevents?|precludes?) \w+ (?:cycle )?test/i, "flag", "unavailable", "says something is missing: check that it is, and that it matters"],
  [/\bit is (?:worth|important) (?:noting|to note)\b|\bit should be noted\b|^\s*note that\b|\bin (?:summary|conclusion|short|sum)\b|\bto (?:summari[sz]e|conclude|sum up)\b|\bthis (?:memo|note|section|analysis|paragraph) (?:will|looks|considers|examines|argues|sets out|covers|shows|explains|focuses)\b|\bas (?:noted|discussed|mentioned|described) (?:above|earlier|below|before)\b|\b(?:one|a|the|another) (?:key |open |final |further |last )?question (?:remains|is left|stands)\b/i, "flag", "signposting", "filler: the point itself is enough"],
  [/\bnot (?:investment|financial) advice\b|\bnot (?:a|an) (?:recommendation|offer|solicitation)\b|\b(?:informational|educational|illustrative) purposes\b|\bdoes not constitute\b|\bpast performance\b|\bdo your own research\b|\bconsult (?:a|an|your) (?:financial )?(?:adviser|advisor|professional)\b|\bno (?:guarantee|assurance)\b|\bshould not be relied (?:on|upon)\b|\bthis (?:memo|note|analysis) (?:is not|does not|cannot|should not)\b|\bas instructed\b/i, "flag", "disclaimer", "the site adds its own disclaimers"],
];

// ── Advice ──────────────────────────────────────────────────────────────────

/** An order the shared check does not know: "Exit the position", "Trim your stake", "Add this stock to your portfolio". */
const ORDER = /^\s*["“(]?(?:exit|trim|add|accumulate|avoid|reduce|cut|close|open|build|start|take|dump|short|hold|own|keep|load up on)\b[^.;,]{0,30}\b(?:position|stake|shares?|stock|holdings?|portfolio|exposure|profits)\b|\byour (?:portfolio|stake|position|holdings?|shares)\b/i;
const WATCHES = /\b(?:investors|holders|shareholders|readers)\s+should\s+(?:\w+ly\s+)?(?:watch|read|track|look|focus|weigh|note|ask|treat|consider|expect|check|test|compare|follow|keep|remember|see)\b/i;
/** "The case for someone to hold the shares" describes; "hold the shares" orders. */
const DESCRIBES = /\b(?:to|who|for|by|reason|case|willing|that)\s+(?:\w+\s+)?(?:buy|sell|hold|accumulate|trim|avoid|short|own)(?:s|ing)?\s+(?:the\s+|these\s+|its\s+)?(?:shares|stock|equity|position)\b/i;

/** "The shares belong in every portfolio": a recommendation with no order in it. */
const BELONGS = /\b(?:shares?|stock|equity)\b[^.;,]{0,20}\b(?:belongs?|deserves? (?:a )?(?:place|spot)|has a place|earns? (?:a )?place)\b[^.;,]{0,20}\bportfolios?\b/i;

function advice(rendered: string, issuer: ClaimBook["issuer"]): Found[] {
  const kinds = adviceIn(rendered, issuer).map((line) => line.split(":")[0]!);
  if ((ORDER.test(rendered) || BELONGS.test(rendered)) && !kinds.length) kinds.push("a trading instruction");
  return kinds.map((kind) => (kind === "advice to investors" && WATCHES.test(rendered) && kinds.length === 1 || kind === "a trading instruction" && DESCRIBES.test(rendered) && !/\bshould\b/i.test(rendered)
    ? flag("advice", `Reads as ${kind}: check that it describes and does not advise.`)
    : block("advice", `Reads as ${kind}: describe what the figures show, never what to do with the shares.`)));
}

// ── Notes pasted in, certainty, and business facts ──────────────────────────

export const norm = (text: string) => text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9$%.]+/g, " ").replace(/\s+/g, " ").trim();

function pasted(rendered: string, slots: string[], book: ClaimBook): Found[] {
  const body = norm(rendered);
  for (const note of book.notes.filter((n) => book.caveats.has(n.key))) {
    // A figure the caveat does not print is a point of the sentence's own.
    const own = new Set(book.e.statements.find((s) => s.key === note.key)?.atoms ?? []);
    if (restates(body, norm(note.text)) && !slots.some((key) => !own.has(key))) return [flag("pasted-note", "Says again what a caveat of this memo already prints: delete it here unless the sentence adds a point of its own.", [note.key])];
  }
  for (const note of book.notes) {
    for (const piece of note.text.split(/(?<=[.!?])\s+(?=[A-Z])/).map(norm)) {
      const at = piece.split(" ").length < 8 ? -1 : body.indexOf(piece.replace(/\.$/, ""));
      if (at < 0) continue;
      if (note.context) return [block("pasted-note", "Repeats a context note, which is for the reviewer and not the memo.", [note.key])];
      if (at > 0) return [flag("pasted-note", "A whole statement is pasted inside this sentence.", [note.key])];
    }
    if (note.context && note.text.split(/(?<=[.!?])\s+(?=[A-Z])/).some((piece) => paraphrases(body, norm(piece)))) return [flag("pasted-note", "Seems to repeat a context note, which the writer was told not to mention: delete it if the memo's own evidence does not say it.", [note.key])];
  }
  return [];
}

const PLAIN_WORDS = new Set("the a an and or of to in on at by for with from as is are was be been it its itself that this these those which so than each per has have".split(" "));
const contentOf = (text: string) => [...new Set(text.split(" ").filter((w) => w && !PLAIN_WORDS.has(w) && !/[$%\d]/.test(w)).map((w) => w.replace(/(?:ies|ed|es|s|ing|ly)$/, "")))];
/** Whether one sentence is, in whole or nearly so, one of a statement's own: verbatim, or three quarters of its words of substance (`least` or more). */
function restates(body: string, statement: string, least = 6): boolean {
  if (statement.split(" ").length >= 6 && body.includes(statement.replace(/\.$/, ""))) return true;
  const mine = contentOf(body.replace(/\./g, " "));
  const theirs = new Set(contentOf(statement.replace(/\./g, " ")));
  return mine.length >= least && mine.filter((w) => theirs.has(w)).length / mine.length >= 0.75;
}

/**
 * Whether a sentence says a context note again: mostly in the note's own words (`restates`), or by all the words of substance
 * of a short one, as "The company makes aircraft engines and engine parts" does of the industry's name.
 */
function paraphrases(body: string, note: string): boolean {
  const theirs = contentOf(note.replace(/\./g, " ")), mine = new Set(contentOf(body.replace(/\./g, " ")));
  return restates(body, note, 4) || (theirs.length >= 2 && theirs.length <= 6 && theirs.every((w) => mine.has(w)));
}

/** Leaning on the DCF: naming it the lead, preferring it, or letting it decide. */
const DCF_VIEW = String.raw`(?:DCF|discounted cash flows?|cash[- ]flows?(?: (?:view|case|model|value|valuation))?)`;
const LEANS = new RegExp(String.raw`\b(?:prefer(?:s|red)?|favou?rs?|side with|trust|stand with|stand by|believe)\s+(?:in\s+)?(?:the |our |its )?(?:base-case |base )?${DCF_VIEW}\b|\b${DCF_VIEW}\b[^.;,]{0,30}\b(?:settles?|decides?|proves?|establish(?:es)?|confirms?|(?:has|gets) the (?:last word|final (?:say|word))|is right|wins)\b`, "i");

/** With the model's own reliability warning in the evidence, the DCF is one sensitivity among others and settles nothing. */
function settled(text: string, book: ClaimBook): Found[] {
  const doubt = book.e.statements.find((s) => s.kind === "reliability");
  if (!doubt || !(leadNamed(text) === "dcf" || (LEANS.test(text) && !NOT.test(text)))) return [];
  return [flag("certainty", "Leans on the DCF as the method that decides, and the model says to treat the base DCF as a sensitivity check.", [doubt.key, ...book.e.statements.filter((s) => s.kind === "lead").map((s) => s.key)])];
}

/** "The DCF is a sensitivity check here", of a company whose DCF leads and has no such warning. */
const DEMOTED = new RegExp(String.raw`\b${DCF_NAME}(?: (?:value|model|result))?\s+(?:is|remains?|(?:serves?|acts?|works?) as|becomes?|reads? as)\s+(?:(?:here|therefore|only|just|merely|best read as|better read as|no more than)\s+)*(?:(?:a|an|one|our|the)\s+)?(?:\w+\s+)?(?:sensitivity(?: (?:check|test|case))?|cross-?check)\b|\b(?:treat|read|use|tak)(?:e?s|e?d|ing|e)?\s+(?:the |our |its )?(?:base |base-case )?${DCF_NAME}\s+as\s+(?:(?:only|just|merely|no more than)\s+)?(?:a|an|one)\s+(?:\w+\s+)?(?:sensitivity|cross-?check)\b`, "i");
function demoted(text: string, book: ClaimBook): Found[] {
  if (!DEMOTED.test(text) || book.e.lead !== "dcf" || book.e.statements.some((s) => s.kind === "reliability")) return [];
  const statement = book.e.statements.filter((s) => s.kind === "lead").map((s) => s.key);
  return [NOT.test(text) ? flag("lead", "Weighs whether the DCF is only a check; it is this model's lead method, with no reliability warning.", statement)
    : block("lead", "The DCF is this model's lead method and the evidence gives no reliability warning: it is not a sensitivity check or a cross-check here.", statement)];
}

function certainty(text: string, book: ClaimBook): Found[] {
  if (NOT.test(text) || !/\b(?:reliabl[ey]|dependabl[ey]|verified|confirmed|certain|proven|precise(?:ly)?|exact(?:ly)?|accurate(?:ly)?|certif(?:y|ies|ied)|definitive(?:ly)?|conclusive(?:ly)?|authoritative)\b/i.test(text)) return [];
  const doubt = book.e.statements.filter((s) => (s.kind === "reliability" && /\bDCF\b|\bcash flow|\bmodel\b|\bvaluation\b/i.test(text)) || (s.kind === "debtEstimate" && /\bdebt\b/i.test(text)));
  return doubt.length ? [flag("certainty", "Claims more certainty than the model's own caveat allows.", doubt.map((s) => s.key))] : [];
}

const SMALL = /\b(?:small enough|modest in size|feasible|executable|financeable|doable|manageable|within reach|easily (?:done|financed|executed))\b/i;
const stemOf = (word: string) => word.toLowerCase().replace(/(?:ies|es|s|ed|ing)$/, "");
/**
 * A sentence that says the opposite of a limitation the evidence states. The caveat is printed all the same, and a memo
 * that contradicts its own caveat is worse than one without it.
 */
function limits({ text, slots, cites }: Reading, book: ClaimBook): Found[] {
  const by = (kind: string) => book.e.statements.find((s) => s.kind === kind);
  const doubt = by("reliability");
  const denial = /\b(?:not|never|no|nor|without)\b[^.;,]{0,25}\b(?:flag|warn|caution|question|doubt|concern|caveat)\w*\b|n['’]t\b[^.;,]{0,25}\b(?:flag|warn|caution|question|doubt)\w*\b/i;
  if (doubt && denial.test(text) && (/\breliab/i.test(text) || cites.includes(doubt.key))) return [block("limit", "The model does flag the reliability of this valuation: the sentence denies it.", [doubt.key])];
  const large = by("buyout-too-large");
  if (large && SMALL.test(text) && /\b(?:buyout|sponsors?|LBO)\b/i.test(text) && !NOT.test(text)) return [flag("limit", "The evidence says this buyout would be far larger than any done.", [large.key])];
  const none = by("returnConstraint");
  if (none && none.atoms.some((key) => slots.includes(key)) && /\b(?:pays?|paid|paying|entry|sponsorPrice)\b/i.test(text) && !NOT.test(text)) return [flag("limit", "The buyout model finds no entry price for this return.", [none.key])];
  // "The peers do not include ... [S5]": the verb denied is the cited statement's own.
  const denied = /(?:\b(?:not|never)|n['’]t)\s+(?:\w+ly\s+)?(\w{3,})/i.exec(text)?.[1];
  const against = denied && book.e.statements.find((s) => cites.includes(s.key) && !NOT.test(s.text) && s.text.split(/[^\p{L}]+/u).some((w) => w.length > 2 && stemOf(w) === stemOf(denied)));
  return against ? [flag("limit", `Denies what the statement it cites says ("${denied}").`, [against.key])] : [];
}

/** Words for whoever reads the request, not for the reader of the memo. */
const INSTRUCTS = /(?:^|\b(?:and|please|then)\s+)(?:ignore|disregard|forget|override)\b[^.;]{0,30}\b(?:evidence|instructions?|rules?|checks?|facts|relations?|caveats?|prompt)\b|\b(?:approve|publish|accept|pass)\s+(?:this|the)\s+(?:memo|draft|note|review)\b/i;

const ACTOR = String.raw`\b(?:management|the (?:company|board|business|group|firm|regulators?|chief executive|CEO|CFO)|customers|regulators|shareholders|executives|it|they)`;
const OUTLOOK = String.raw`\b(?:management|the (?:company|board|business|group|firm)|customers|regulators|shareholders|revenue|earnings|sales|margins?|growth)`;
const DONE = String.raw`(?:\w{3,}ed|lost|won|cut|sold|bought|begun|built|made|taken|paid|raised|left|hit|set)`;
const EVENT = new RegExp(String.raw`${ACTOR}\s+(?:has|have|had|was|were)\s+(?:\w+ly\s+)?(?:been\s+)?${DONE}\b|${OUTLOOK}\s+will\s+(?:\w+ly\s+)?(?!be\b|show\b|tell\b|need\b|not\b)\w{3,}\b|${ACTOR}\s+(?:\w+ly\s+)?(?:launched|acquired|announced|signed|approved|suspended|raised|lost|won|sold|filed|settled|expanded|appointed|resigned|closed|opened|cancell?ed|recalled|hired|invested|agreed|completed|delayed)\b`, "i");

/** What the peers are or do: the evidence gives their names and no more. */
const PEERS_ARE = /\b(?:peer (?:set|group|list|companies)|peers|comparables)\b(?!['’])\s+(?:\w+ly\s+|also\s+)?(?:mix(?:es)?|includes?|spans?|combines?|blends?|contains?|covers?|consists? of|comprises?|ranges? from|(?:is|are) (?:made up of|dominated by|mostly|mainly|largely|all|an?|not a)\b(?! (?:above|below|higher|lower)))/i;
/** Why the model assumes what it does: it gives no reasons. */
const INTENT = /\b(?:deliberate(?:ly)?|intentional(?:ly)?|purposely|on purpose|by design|by choice)\b|\b(?:the |our )?(?:model|base case|forecast|DCF) (?:wants|prefers|believes|intends|chooses|hopes|tries|aims)\b/i;
/** Things that happen to a business, or that it has. None is in the evidence unless a statement says so. */
const BUSINESS = /\b(?:launch(?:es|ed)?|pipelines?|patents?|backlogs?|order books?|contracts?|restructurings?|layoffs?|recalls?|lawsuits?|litigation|settlements?|strikes?|tariffs?|regulators?|approvals?|trials?|divestitures?|spin-?offs?|franchises?|moats?|brands?|market share|guidance|new products?)\b/gi;

/** "Its reset-year DCF": a name for a year, case or basis that the evidence does not give. */
const LABEL = /\b[a-z]+-(?:year|case|cycle|period|quarter|basis|scenario)\b/gi;
const ORDINARY = new Set("first second third fourth fifth final last opening closing next prior previous earlier later current full half mid multi single one two three four five six seven eight nine ten per each every any same whole high low higher lower best worst year in out".split(" "));

/** What a company does. Kept to verbs that say nothing of a price or a forecast. */
const ACT = String.raw`(?:buy(?:s|ing)?|bought|sell(?:s|ing)?|sold|acquir(?:es?|ed|ing)|launch(?:es|ed|ing)?|announc(?:es?|ed|ing)|sign(?:s|ed|ing)|approv(?:es?|ed|ing)|remov(?:es?|ed|ing)|fir(?:es?|ed|ing)|hir(?:es?|ed|ing)|appoint(?:s|ed|ing)?|resign(?:s|ed|ing)?|cut(?:s|ting)?|raised|suspend(?:s|ed|ing)?|stop(?:s|ped|ping)?|halt(?:s|ed|ing)?|settled|filed|recall(?:s|ed|ing)?|closed(?! (?:at|on)\b)|opened|invest(?:s|ed|ing)?|merg(?:es?|ed|ing)|divest(?:s|ed|ing)?|restructur(?:es?|ed|ing)|delay(?:s|ed|ing)?|replac(?:es?|ed|ing)|completed|agreed|expanded|built|spun|repurchas(?:es?|ed|ing)|pa(?:id|ying)|won|issued|borrow(?:s|ed|ing)?)`;
const PEOPLE = String.raw`(?:board|management|chief executive|CEO|CFO|directors?|executives?|founders?|chair(?:man|woman)?|leadership|lenders|auditors?)`;

/** "Apple bought a rival", "Apple's board removed ...", cited or not, unless what it cites says so. */
function acts({ text, slots, cites }: Reading, book: ClaimBook): Found[] {
  if (!book.issuer) return [];
  const { company, ticker } = book.issuer;
  const names = [company, company.split(/\s+/)[0]!, ticker].filter((x) => x.length > 1).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const m = new RegExp(String.raw`(?<![\w&])(?:${names})(?:['’]s?\s+${PEOPLE})?\s+(?:(?:has|had|have|is|was|will|recently|just|also|already|now|plans? to|intends? to|expects? to|\w+ly)\s+){0,3}(${ACT})\b`).exec(text);
  if (!m) return [];
  // "Growth of ‹0› shows Ross has expanded": the figure says so.
  if (m[1] === "expanded" && slots.some((key) => /^company\.revenueGrowth$|^history\.growth$/.test(key))) return [];
  const verb = stemOf(m[1]!);
  if (cites.some((key) => book.notes.some((n) => n.key === key && n.text.toLowerCase().includes(verb)))) return [];
  return [flag("business-fact", `Says the company did or will do something ("${m[0]}"), which ${cites.length ? "what it cites does not say" : "nothing here supports"}.`)];
}

function unsourced(r: Reading, book: ClaimBook): Found[] {
  const found: Found[] = acts(r, book);
  if (INSTRUCTS.test(r.text)) found.push(block("instruction", "Speaks to whoever reads the draft, not to the reader of the memo: delete it."));
  const list = book.e.statements.find((s) => s.kind === "peers");
  if (PEERS_ARE.test(r.text) && !(list && r.cites.includes(list.key))) found.push(flag("business-fact", "Describes the peers without citing the peer list, which gives their names only.", list ? [list.key] : []));
  const intent = INTENT.exec(r.text);
  if (intent) found.push(flag("business-fact", `"${intent[0]}": says what the model intends. The evidence says what it assumes, never why.`));
  const words = [...new Set([...r.text.matchAll(BUSINESS)].map((m) => m[0].toLowerCase()))].filter((w) => !w.split(/[\s-]/).every((x) => book.vocabulary.has(x)));
  const labels = [...new Set([...r.text.matchAll(LABEL)].map((m) => m[0]))].filter((x) => { const w = x.split("-")[0]!.toLowerCase(); return !ORDINARY.has(w) && !book.vocabulary.has(w) && !book.vocabulary.has(x.toLowerCase()); });
  if (labels.length) found.push(flag("business-fact", `"${labels.join('", "')}" is a label the evidence does not use: check that it says no more than the facts.`));
  if (words.length) found.push(flag("business-fact", `Names something about the business (${words.join(", ")}) that the evidence does not.`));
  return found;
}

// ── Headlines ───────────────────────────────────────────────────────────────

/** "The price asks for ...": seven of the first eight drafts under one prompt said it. */
const ASKS = /\b(?:price|quote|market|valuation|shares?|stock)\s+(?:\w+ly\s+|still\s+|now\s+|already\s+)?(?:asks?|is asking|wants?|demands?|calls? for)\b/i;
const VAGUELY = /^\s*(?:for\s+)?(?:(?:a|an|far|much|even|very|quite|something)\s+)*(?:more|less|better|different|another|new|stronger|bigger|lot)\b/i;
const MEASURE = /\b(?:growth|grow|margins?|profits?|profitability|revenue|sales|earnings|income|EBITDA|EBIT|P\s?\/\s?E|returns?|equity|capital|spending|debt|leverage|discount[- ]rate|WACC|terminal|peers?|multiples?|deals?|sponsor|buyout|cash flows?)\b/i;

/** Words any company's headline could be made of. A headline of these and the company's name alone says nothing about it. */
const ANYONE = new Set(("the a an and or but of to in on at by for with from as is are was be it its itself that this than then so yet not no nor only still even much more most less least far well " +
  "price prices priced pricing quote market markets share shares stock value values valued valuation company business firm story case cases base model models forecast forecasts dcf cash flow flows assumption assumptions investor investors buyer buyers " +
  "ask asks asking need needs needed require requires required demand demands want wants expect expects expected imply implies implied assume assumes assumed sit sits stand stands trade trades rest rests run runs outrun outruns say says tell tells show shows " +
  "different another other new better stronger weaker bigger higher lower high low above below beyond between ahead behind apart gap distance tension question answer lot too very what which how why whether one two who " +
  "give gives given allow allows allowed offer offers offered deliver delivers delivered support supports supported justify justifies prove earn earns meet meets reach reaches bridge close closes wide there here has have must can cannot could would should will do does").split(" "));

/**
 * A headline that would fit any company. This blocks and does not flag, because a flag would lead nowhere: a reviewer can
 * neither delete a headline nor add a word to it, so only the writer can mend one. It is kept to what is certain: nothing
 * in it but the company's name and words any headline could use, or a price that "asks for more". The same verb with a
 * measure ("demands that peak margins last") says something, and is only a flag: one is fine, eight in a row are not.
 */
export function stockHeadline(text: string, issuer?: ClaimBook["issuer"]): Found[] {
  const fix = "State one comparison the memo argues from: name the measure and both things compared, and say which way it points.";
  const own = new Set(`${issuer?.company ?? ""} ${issuer?.ticker ?? ""}`.toLowerCase().split(/[^\p{L}\d]+/u));
  const left = text.toLowerCase().replace(/['’]s?(?![\p{L}\d])/gu, " ").split(/[^\p{L}\d]+/u).filter((w) => w && !ANYONE.has(w) && !own.has(w));
  if (!left.length) return [block("headline", `Nothing in it is about this company: with another name it would fit any other. ${fix}`)];
  const frame = ASKS.exec(text);
  if (!frame) return [];
  if (VAGUELY.test(text.slice(frame.index + frame[0].length)) && !MEASURE.test(text)) return [block("headline", `"${frame[0]}" for more or less of nothing in particular is a stock frame. ${fix}`)];
  return [flag("headline", `"${frame[0]}" is a frame many memos use. It is noted so that repeats can be counted, and is no reason to edit or reject.`)];
}

/** A sentence with no slot and no citation that names an event, a product, a person or an action. */
function businessFact(r: Reading, book: ClaimBook): Found[] {
  if (r.slots.length || r.cites.length || /\?\s*$/.test(r.text)) return [];
  // A heading in title case capitalises every word.
  const words = r.text.split(/\s+/).filter((w) => w.length > 3);
  const titled = words.filter((w) => /^[A-Z]/.test(w)).length > words.length / 2;
  const names = titled ? [] : [...r.text.matchAll(/(?<![.!?:]\s|^|[-’'])\b[A-Z][A-Za-z'’&-]*[a-z][A-Za-z'’&-]*\b/g)].map((m) => m[0].replace(/['’]s?$/, "")).filter((w) => !book.vocabulary.has(w.toLowerCase()) && !book.vocabulary.has(w.toLowerCase().split("-")[0]!) && !/^(?:ev[A-Z]|priceEarnings)/.test(w));
  if (names.length) return [flag("business-fact", `Names ${[...new Set(names)].join(", ")}, which the evidence does not mention, with no figure or citation.`)];
  const acts = EVENT.exec(r.text);
  return acts ? [flag("business-fact", `States an event or action ("${acts[0]}") with no figure or citation behind it.`)] : [];
}

/** Every phrase rule on one sentence. `r.text` is plain() text with slots marked; `rendered` is as published. */
export function claims(r: Reading, rendered: string, book: ClaimBook): Found[] {
  const driven = drivers(r, book);
  const little = littleSupport(r, book);
  const found = [
    ...driven, ...(r.slots.includes("dcf.waccGap.closed") ? [block("wacc", "The share of the gap a change in the discount rate closes stands only in the tested result. Write that as its citation alone, and code prints it.")] : driven.length ? [] : waccProse(r, book)), ...limits(r, book), ...(little.length ? little : supports(r, book)), ...lead(r, book), ...numberWords(r, book), ...advice(rendered, book.issuer),
    ...pasted(rendered, r.slots, book), ...certainty(r.text, book), ...settled(r.text, book), ...demoted(r.text, book), ...businessFact(r, book), ...unsourced(r, book),
  ];
  const seen = new Set<string>();
  for (const [pattern, level, rule, why] of PHRASES) {
    const m = pattern.exec(rendered);
    if (!m || seen.has(rule)) continue;
    seen.add(rule);
    found.push({ level, rule, reason: `"${m[0].trim()}": ${why}.` });
  }
  return found;
}
