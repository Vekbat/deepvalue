// =============================================================================
// MEMO LANE: WHAT A SENTENCE SAYS OF THE FIGURES IT PRINTS
// Five mechanical questions about one sentence of a slot draft, beside the names and comparisons of slotFigures.ts:
//
// - signs: does "positive", "a loss of" or "pays for itself" agree with the sign the figure is printed with?
// - pairs: does a sponsor price stand with the yearly return it was worked out for?
// - exceptions: is the "exception" the sentence names the one its group relation names?
// - attributed: is a rate worked out from the share price said to be the base case's own?
// - offerValues: is the share price plus an offer premium said to be what the shares are worth?
//
// BLOCK where the printed figure settles it, FLAG where a reader must. Words outside these lists pass: they are not
// a list of every way to say "loss". Pure: no network, no AI, no files.
// =============================================================================

import type { NumberAtom } from "../../src/workspace/memoAtoms";
import { isFigure, named, traitsOf, type Book, type Finding, type Reading } from "./slotFigures";

export type FactRule = "sign" | "pair" | "exception" | "attribution" | "offer-value";
type Found = Finding<FactRule>;

const is = (atom: NumberAtom) => `${atom.phrase} (${atom.text})`;
const DENIED = /\b(?:not|never|no|nor|neither|without|cannot|rather than|instead of|far from)\b[^‹;,]*$|n['’]t\b[^‹;,]*$/i;

// ── Signs ───────────────────────────────────────────────────────────────────

const LINKED = String.raw`(?:of|at|is|was|are|were|reached|came to|to)\s+$`;
/** "A positive base-case IRR of ‹0›"; not "the positive case for the shares", which is a figure of speech. */
const ADJECTIVE = new RegExp(String.raw`\b(positive|negative)\s+(?!(?:case|view|reading|argument|side|surprise|note|sign|point)\b)(?:[\w'’/-]+\s+){1,8}?${LINKED}`, "i");
const NOUN = new RegExp(String.raw`\b(profits?|gains?|surplus|loss(?:es)?|deficit)\s+(?:[\w'’/-]+\s+){0,2}?${LINKED}`, "i");
const PREDICATE = /^(?:,?\s*(?:which|and))?\s*(?:is|are|was|were|remains?|stays?)\s+(not\s+)?(?:a\s+)?(positive|negative|profit|gain|loss|above zero|below zero)\b/i;
const UPWARD = /^(?:positive|profit|gain|surplus|above)/i;
const PAYS = /\b(?:pays? for itself|breaks? even|makes? (?:money|a (?:profit|gain))|earns? (?:a (?:profit|gain)|its keep)|is profitable)\b/i;
const LOSES = /\b(?:los(?:es?|t|ing) money|makes? a loss)\b/i;

export function signs({ text, slots }: Reading, book: Book): Found[] {
  const found: Found[] = [];
  const say = (word: string, atom: NumberAtom, denied: boolean) => {
    if (!atom.shown || (UPWARD.test(word) !== denied) === atom.shown > 0) return;
    found.push({ level: denied ? "flag" : "block", rule: "sign", reason: `"${word}" is not the sign this figure is printed with: it is ${is(atom)}.`, keys: [atom.key] });
  };
  for (const hit of text.matchAll(/‹(\d+)›/g)) {
    const atom = book.atoms.get(slots[Number(hit[1])]!);
    if (!isFigure(atom)) continue;
    const before = text.slice(0, hit.index).split(/[‹›;:,]|\b(?:while|whereas|but)\b/).at(-1)!;
    const word = ADJECTIVE.exec(before) ?? NOUN.exec(before);
    if (word) say(word[1]!, atom, DENIED.test(before.slice(0, word.index)));
    const after = PREDICATE.exec(text.slice(hit.index + hit[0].length));
    if (after) say(after[2]!, atom, !!after[1]);
  }
  // "The buyout pays for itself in the base case": the return says whether it does.
  const outcome = PAYS.exec(text) ?? LOSES.exec(text);
  if (outcome && /\b(?:buyout|sponsors?|buyers?)\b/i.test(text) && !DENIED.test(text.slice(0, outcome.index))) {
    const wants = PAYS.test(outcome[0]);
    const given = slots.map((k) => book.atoms.get(k)).filter(isFigure).filter((a) => traitsOf(a.key).measure?.[0] === "return");
    const atoms = given.length ? given : (named(text).case ?? ["base"]).map((c) => book.atoms.get(`lbo.irr.${c}`)).filter(isFigure);
    const off = atoms.filter((a) => a.shown > 0 !== wants);
    if (off.length) found.push({ level: "flag", rule: "sign", reason: `"${outcome[0]}": check it against ${off.map(is).join(" and ")}.`, keys: off.map((a) => a.key) });
  }
  return found;
}

// ── A sponsor price and its return ──────────────────────────────────────────

const RETURN_PAIR = /^lbo\.(sponsorPrice|targetReturn)\.(\w+)$/;

/** "Could pay ‹0› for a yearly return of ‹1›": each price was worked out for one of the two returns. */
export function pairs({ text, slots }: Reading, book: Book): Found[] {
  const all = [...text.matchAll(/‹(\d+)›/g)].flatMap((m) => {
    const key = slots[Number(m[1])]!;
    const hit = RETURN_PAIR.exec(key);
    return hit ? [{ key, price: hit[1] === "sponsorPrice", which: hit[2]!, at: m.index }] : [];
  });
  const prices = all.filter((x) => x.price);
  const returns = all.filter((x) => !x.price);
  if (!prices.length || !returns.length) return [];
  const keys = [...new Set(all.map((x) => x.key))];
  const flagged = (reason: string): Found[] => [{ level: "flag", rule: "pair", reason, keys }];
  if (prices.length !== returns.length) return prices.every((p) => returns.some((r) => r.which === p.which)) || returns.every((r) => prices.some((p) => p.which === r.which)) ? [] : flagged("A sponsor price stands beside a return it was not worked out for.");
  // Alternating figures pair off in turn; "‹prices› for ‹returns›" pairs the first with the first.
  const wrong = prices.filter((p, i) => p.which !== returns[i]!.which);
  if (!wrong.length) return [];
  const say = wrong.map((p) => { const a = book.atoms.get(p.key)!; return `${a.phrase} (${a.text})`; }).join("; ");
  // "More than ‹0›, the price at ‹1›": set against each other, not given for each other.
  if (/\b(?:than|above|below|rather|not|instead|versus|against)\b/i.test(text.slice(all[0]!.at, all.at(-1)!.at))) return flagged(`Check which return each sponsor price goes with: ${say}.`);
  return [{ level: "block", rule: "pair", reason: `This price and this return do not belong together: ${say}.`, keys }];
}

// ── Exceptions ──────────────────────────────────────────────────────────────

export function exceptions({ text, cites }: Reading, book: Book): Found[] {
  if (!/\bexceptions?\b/i.test(text) || /\b(?:no|without) exceptions?\b/i.test(text)) return [];
  const group = cites.map((k) => book.relations.get(k)).find((r) => r?.group);
  if (!group) return [];
  const off = group.group!.exceptions.flatMap((key) => book.relations.get(key)?.reference ?? []);
  if (!off.length) return [{ level: "flag", rule: "exception", reason: "The relation cited here has no exception.", keys: [group.key] }];
  const says = named(text);
  const wrong = (["method", "case", "rate"] as const).filter((t) => says[t]?.length && !off.some((k) => traitsOf(k)[t]?.some((v) => says[t]!.includes(v))) && off.some((k) => traitsOf(k)[t]?.length));
  return wrong.length ? [{ level: "block", rule: "exception", reason: `The exception named is not the relation's: it is ${off.map((k) => book.atoms.get(k)).filter(isFigure).map(is).join(" and ")}.`, keys: [group.key, ...off] }] : [];
}

// ── Whose rate it is ────────────────────────────────────────────────────────

const BASE = String.raw`(?:(?:the|our|its) )?(?:DCF['’]s )?(?:base(?:[- ]case)?(?: DCF| forecast| model)?|DCF|forecast|model)(?:['’]s?)?`;
/** "The base case assumes growth of ‹0›": nothing between that sets the figure against the case. */
const CASE_FIRST = new RegExp(String.raw`\b${BASE} (?:(?!\b(?:above|below|over|under|than|from|against|versus|beyond|besides?|assumptions?|and|but|or|if|for|fixed|unchanged)\b)[^‹›;:,—]){0,60}$`, "i");
/** "Revenue grows ‹0› a year in the base case." */
const CASE_AFTER = new RegExp(String.raw`^(?: (?:growth|margins?))?(?: (?:a|per|each|every) year| annually| yearly)?,? (?:in|under|by|on) ${BASE}(?=\s*(?:[.,;:)!?—]|$|\b(?:and|but|while)\b))`, "i");
/** "In the base case, revenue grows ‹0›." */
const CASE_OPENS = new RegExp(String.raw`\b(?:in|under|on) ${BASE}, [^‹›;:,—]*$`, "i");
/** The price behind the figure, or what would have to happen to meet it: the sentence says whose rate it is. */
const FROM_PRICE = /\bimpl(?:y|ies|ied)\b|\bimpliedBy\b|\b(?:price|quote|market|shares?|stock|investors?|buyers?)\b|\b(?:needs?|needed|requires?|required|would|could|must|if|justif\w+|instead|unlike|other)\b/i;
/** "Working back from the price, the model gives ‹0›." */
const WORKED_BACK = /\b(?:solv(?:es?|ed|ing)|(?:work|back|run)\w* (?:back|out|backwards?)|revers\w+)\b/i;

/**
 * "Revenue is expected to grow ‹the rate the price implies› a year in the base case": the rate the share price implies
 * is worked out from the price, and the base case has its own.
 */
export function attributed({ text, slots }: Reading, book: Book): Found[] {
  return [...text.matchAll(/‹(\d+)›/g)].flatMap((hit): Found[] => {
    const atom = book.atoms.get(slots[Number(hit[1])]!);
    if (!isFigure(atom) || !atom.key.startsWith("dcf.implied.")) return [];
    const before = text.slice(0, hit.index).split(/[;:—]|,\s|\b(?:while|whereas|but|and)\b/i).at(-1)!;
    const after = text.slice(hit.index + hit[0].length);
    if (!CASE_FIRST.test(before) && !CASE_AFTER.test(after) && !CASE_OPENS.test(text.slice(0, hit.index))) return [];
    const measure = traitsOf(atom.key).measure![0]!;
    const own = [...book.atoms.values()].filter(isFigure).filter((a) => a.key.startsWith(`dcf.${measure}.`));
    if (FROM_PRICE.test(before) || WORKED_BACK.test(text) || own.some((a) => a.text === atom.text)) return [];
    // Denied, or said after what the price needs in another clause: a reader settles it.
    const open = DENIED.test(before) || /\b(?:not|never|no|than)\b|n['’]t\b/i.test(before) || /\b(?:impl(?:y|ies|ied)|impliedBy|needs?|requires?|asks?|would|must)\b/i.test(text.slice(0, hit.index));
    return [{ level: open ? "flag" : "block", rule: "attribution", reason: `This is not the base case's figure: it is ${is(atom)}.${own.length ? ` The base case's own: ${own.map(is).join("; ")}.` : ""}`, keys: [atom.key, ...own.map((a) => a.key)] }];
  });
}

// ── The share price plus an offer premium ───────────────────────────────────

const WORTH = /\b(?:worth|(?:intrinsic|fair|true|underlying) value (?:is|of|at))\s+(?:about |around |only |just |at least |closer to )?$/i;
const VALUED = /\b(?:values?|puts?|prices?) (?:the )?(?:shares?|stock|company|business|it) at\s+(?:about |around |only |just )?$/i;

/** "The premium shows the shares are worth ‹0›": the figure is the share price with a premium on top, so it values nothing. */
export function offerValues({ text, slots }: Reading, book: Book): Found[] {
  return [...text.matchAll(/‹(\d+)›/g)].flatMap((hit): Found[] => {
    const atom = book.atoms.get(slots[Number(hit[1])]!);
    if (!isFigure(atom) || !/^(?:deals|announcements)\.premium\.value\./.test(atom.key)) return [];
    const before = text.slice(0, hit.index).split(/[;:—]/).at(-1)!;
    const worth = WORTH.exec(before) ?? VALUED.exec(before);
    if (!worth || DENIED.test(before.slice(0, worth.index)) || /\b(?:nothing|none|nobody)\b/i.test(before)) return [];
    const settled = WORTH.test(before) && !/\b(?:would|could|might|may|if)\b|\bto an? (?:buyer|acquirer|bidder)\b/i.test(before);
    return [{ level: settled ? "block" : "flag", rule: "offer-value", reason: `This is the share price plus an offer premium, so it is no evidence of what the shares are worth: it is ${is(atom)}.`, keys: [atom.key] }];
  });
}
