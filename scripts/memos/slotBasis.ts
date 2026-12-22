// =============================================================================
// MEMO LANE: WHAT A FIGURE STANDS FOR
// Six questions the first real reviews raised (step 5, Dec 21): each is a sentence whose figures print right and whose
// words say something else of them. Beside the names, signs and comparisons of slotFigures.ts and slotFacts.ts:
//
// - trailing: is a rate set against trailing revenue growth, which no relation compares?
// - asPresent: is a forecast figure described as the rate the company has now?
// - entryPrice: is a sponsor's return said to be earned from the share price?
// - exitMultiple: is an exit multiple given to a DCF that uses none?
// - brackets: do the peers or deals said to bracket the price lie on both sides of it?
// - takesSide: does the summary side with the price? The body has to argue the same side.
//
// BLOCK where the evidence settles it, FLAG where a reader must. Pure: no network, no AI, no files.
// =============================================================================

import type { Atom, NumberAtom } from "../../src/workspace/memoAtoms";
import { isFigure, named, type Book, type Finding, type Reading } from "./slotFigures";

export type BasisRule = "trailing" | "present" | "entry-price" | "exit-multiple" | "bracket" | "side";
type Found = Finding<BasisRule>;

const is = (atom: Atom) => `${atom.phrase} (${atom.text})`;
const DENIED = /\b(?:not|never|no|nor|neither|without|cannot|rather than|instead of|far from)\b[^‹;]*$|n['’]t\b[^‹;]*$/i;
const slotsOf = ({ text, slots }: Reading, book: Book) => [...text.matchAll(/‹(\d+)›/g)].map((m) => ({ atom: book.atoms.get(slots[Number(m[1])]!), at: m.index, end: m.index + m[0].length }));

// ── Trailing growth ─────────────────────────────────────────────────────────

const TRAILING = "company.revenueGrowth";
const COMPARED = String.raw`(?:above|below|over|under|beyond|higher than|lower than|faster than|slower than|more than|less than|ahead of|short of|exceeds?|outpaces?|outruns?|trails?|lags?)`;
/** "‹18.1%›, well above the trailing rate of ‹6.5%›": one figure, the comparison, the other. */
const BESIDE = new RegExp(String.raw`^[^‹;:]{0,40}?\b${COMPARED}\b(?:(?!\b(?:and|while|whereas|but|with)\b)[^‹;:]){0,45}$`, "i");
/** "That is well above trailing growth of ‹13.5%›": the figure is the sentence before's. */
const THAT_IS = new RegExp(String.raw`^(?:that|this|it|which)\s+(?:\w+\s+){0,3}?${COMPARED}\b(?:(?!\b(?:and|while|whereas|but|with)\b)[^‹;:]){0,45}$`, "i");

/**
 * Relations set the growth the price implies against the forecast's rates and the history's, never against one trailing
 * year: a comparison with it is the writer's own.
 */
export function trailing(s: Reading, earlier: Reading | null, book: Book): Found[] {
  if (book.e.relations.some((r) => r.kind === "compare" && r.atoms.includes(TRAILING))) return [];
  const all = slotsOf(s, book);
  const found = (other: Atom): Found[] => [{ level: "block", rule: "trailing", keys: [other.key, TRAILING],
    reason: `No relation compares trailing revenue growth with ${is(other)}. Give trailing growth in a sentence of its own with no comparison, or compare the implied rate with one a relation sets beside it, and cite that relation.` }];
  for (const [i, x] of all.entries()) {
    if (x.atom?.key !== TRAILING) continue;
    for (const [one, two] of [[all[i - 1], x], [x, all[i + 1]]] as const) {
      const other = one === x ? two?.atom : one?.atom;
      if (one && two && isFigure(other) && other.measure === "revenue-growth" && BESIDE.test(s.text.slice(one.end, two.at))) return found(other);
    }
    const before = earlier ? slotsOf(earlier, book).map((y) => y.atom) : [];
    if (i === 0 && before.length === 1 && isFigure(before[0]) && before[0].key !== TRAILING && before[0].measure === "revenue-growth" && THAT_IS.test(s.text.slice(0, x.at))) return found(before[0]);
  }
  return [];
}

// ── A forecast figure as the present rate ───────────────────────────────────

const HOLDS = /\b(?:holds?|holding|stays?|staying|remains?|remaining|continues?|continuing|persists?|persisting|keeps?|keeping|sustains?|sustained|maintains?|maintained)\s+(?:up\s+|steady\s+|on\s+)?(?:near|at|around|close to|above|about|level with|to run at)?\s*(?:about\s+|its\s+|the\s+)?$/i;
const NOW = /\b(?:current|today['’]s|present|latest|existing|recent)\s+(?:[\w-]+\s+){0,3}?(?:growth|margins?|rate|pace|level)\b[^‹.;:,]{0,20}$/i;
/** Words that say whose figure it is: the forecast's, or what the price needs. */
const WHOSE = /\b(?:base(?: case)?|forecasts?|projected|projection|assum\w+|model\w*|DCF|our|first[- ]year|final[- ]year|year one)\b|\bimpl(?:y|ies|ied)\b|\bimpliedBy\b/i;

/** "Watch whether growth holds near ‹14.7%›": 14.7% is the forecast's first year; the company grows 13.5% now. */
export function asPresent(s: Reading, book: Book): Found[] {
  if (WHOSE.test(s.text)) return [];
  return slotsOf(s, book).flatMap(({ atom, at }): Found[] => {
    const hit = isFigure(atom) ? /^dcf\.(growth|margin)\.\w+$/.exec(atom.key) : null;
    const before = s.text.slice(0, at);
    if (!atom || !hit || !(HOLDS.test(before) || NOW.test(before))) return [];
    const now = book.atoms.get(hit[1] === "growth" ? TRAILING : "company.ebitdaMargin");
    if (now && now.text === atom.text) return [];
    return [{ level: "flag", rule: "present", keys: [atom.key, ...(now ? [now.key] : [])],
      reason: `Reads as the rate the company has now, and it is a forecast: ${is(atom)}.${now ? ` The latest is ${is(now)}.` : ""}` }];
  });
}

// ── What the sponsor pays ───────────────────────────────────────────────────

const PAYS_PRICE = /\b(?:pay(?:s|ing)?|paid|buy(?:s|ing)?|bought|enter(?:s|ing)?|acquir(?:es?|ed|ing)|purchas(?:es?|ed|ing)|entry)\b[^;:.]{0,30}?(?:\b(?:today['’]s|the|this|its|current|quoted|closing|present|market)\s+(?:(?:current|share|stock|market|quoted|closing|present)\s+)*(?:price|quote)\b|‹(\d+)›)/gi;

/** "A sponsor paying today's price would earn ‹(30.1%)›": the return is from the modelled entry price, a premium above it. */
export function entryPrice(s: Reading, book: Book): Found[] {
  const premium = book.atoms.get("lbo.entryPremium");
  const returns = slotsOf(s, book).map((x) => x.atom).filter(isFigure).filter((a) => /^lbo\.(?:irr\.|moic$)/.test(a.key));
  if (!premium || !returns.length) return [];
  for (const hit of s.text.matchAll(PAYS_PRICE)) {
    if (hit[1] && s.slots[Number(hit[1])] !== "market.price") continue;
    if (DENIED.test(s.text.slice(0, hit.index)) || /\b(?:above|below|premium|over|more than|not|plus)\b/i.test(hit[0])) continue;
    const entry = book.atoms.get("lbo.entryMultiple");
    return [{ level: "block", rule: "entry-price", keys: [returns[0]!.key, premium.key, ...(entry ? [entry.key] : []), "statement.entryPrice"],
      reason: `${is(returns[0]!)} is not earned by paying the share price: ${is(premium)}${entry ? `, at ${is(entry)}` : ""}. Say "at the modelled entry price".` }];
  }
  return [];
}

// ── The exit multiple ───────────────────────────────────────────────────────

const BUYOUT = /\b(?:sponsors?|sponsorPrice|buyouts?|buyers?|LBO|entry|IRR|MOIC|purchase)\b/i;

/** An exit multiple belongs to the buyout alone where the DCF's terminal value runs on perpetuity growth. */
export function exitMultiple(s: Reading, book: Book): Found[] {
  const hit = /\bexit(?:[- ]\w+)? multiples?\b/i.exec(s.text);
  const method = book.e.statements.find((x) => x.kind === "terminal-method");
  if (!hit || !method || /exit multiple/i.test(method.text) || BUYOUT.test(s.text)) return [];
  if (/\b(?:not|no|never|without|rather than|instead of)\b/i.test(s.text)) return [];
  const own = slotsOf(s, book).map((x) => x.atom).find((a) => a?.key === "lbo.exitMultiple");
  const said = /\b(?:DCF|terminalValue|cash flows?|valuation|enterpriseValue|base case)\b/i.test(s.text);
  if (!own && !said) return [];
  // Evidence from before Dec 22 offered the unused multiple as a fact: there the reader settles it.
  return [{ level: said && !book.atoms.has("dcf.exitMultiple") ? "block" : "flag", rule: "exit-multiple", keys: [method.key, ...(own ? [own.key] : [])],
    reason: `The DCF uses no exit multiple: its terminal value uses perpetuity growth.${own ? ` This one is the buyout's: ${is(own)}.` : ""}` }];
}

// ── Peers on both sides of the price ────────────────────────────────────────

const METHODS = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];
const AROUND = /\b(?:brackets?|straddles?|surrounds?|bracketing|straddling|surrounding)\s+/i;

/** "The peers bracket the price on earnings after depreciation": their range has the price inside it, or it does not. */
export function brackets(s: Reading, earlier: Reading | null, book: Book): Found[] {
  const hit = AROUND.exec(s.text);
  const price = book.atoms.get("market.price");
  if (!hit || !isFigure(price) || DENIED.test(s.text.slice(0, hit.index))) return [];
  const object = s.text.slice(hit.index + hit[0].length);
  const mine = `${book.issuer?.company ?? ""} ${book.issuer?.ticker ?? ""}`.toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 2);
  if (!/^(?:[\w'’-]+ ){0,3}?(?:price|quote|stock|shares|market)\b/i.test(object) && !mine.includes(object.toLowerCase().split(/[^\p{L}\d]+/u)[0]!)) return [];
  const source = named(s.text).source?.find((x) => x === "peers" || x === "deals") ?? (/\bmultiples?\b/i.test(s.text) ? "peers" : null);
  if (!source) return [];
  const methods = (r: Reading | null) => [...new Set(r ? [...(named(r.text).method ?? []), ...r.slots.filter((k) => k.startsWith(`${source}.`)).map((k) => k.split(".")[1]!)] : [])].filter((m) => METHODS.includes(m));
  const own = methods(s);
  const which = own.length ? own : methods(earlier);
  const ranges = (which.length ? which : /\bearnings\b/i.test(s.text) ? METHODS.slice(1) : METHODS)
    .map((m) => ["low", "high"].map((end) => book.atoms.get(`${source}.${m}.value.${end}`))).filter((r): r is [NumberAtom, NumberAtom] => r.every(isFigure));
  const off = ranges.filter(([low, high]) => price.shown < low.shown || price.shown > high.shown);
  // With no method named, "the multiples surround the price" is also true of values on both sides of it.
  const both = which.length !== 1 && ranges.some(([low]) => low.shown <= price.shown) && ranges.some(([, high]) => high.shown >= price.shown) && off.length < ranges.length;
  if (!off.length || both) return [];
  return [{ level: own.length === 1 ? "block" : "flag", rule: "bracket", keys: [price.key, ...off.slice(0, 2).map(([low]) => `range:market.price:${low.key.replace(/\.low$/, "")}`).filter((k) => book.relations.has(k)), ...off.slice(0, 1).flat().map((a) => a.key)],
    reason: `The price is not inside ${off.length > 1 ? "these ranges" : "this range"}: ${is(price)} against ${off.slice(0, 2).map(([low, high]) => `${low.text} to ${high.text}`).join(" and ")}.` }];
}

// ── The summary's side ──────────────────────────────────────────────────────

const WITH_PRICE = /\bwe\s+(?:\w+\s+)?(?:side|agree|stand)\s+with\s+(?:the\s+|today['’]s\s+)?(?:(?:share|stock|market|current)\s+)*(?:price|market|quote)\b|\bwe\s+(?:\w+\s+)?(?:prefer|trust|favou?r|believe)\s+(?:the\s+|today['’]s\s+)?(?:(?:share|stock|market|current)\s+)*(?:price|market|quote)\b(?! (?:is|to|was)\b)/i;

/** "We side with the price", above a body that defends the DCF against it. */
export function takesSide(s: Reading): Found[] {
  return WITH_PRICE.test(s.text) ? [{ level: "flag", rule: "side", keys: ["market.price"], reason: "The summary sides with the share price: check that the body argues for the price and not for the model's value against it." }] : [];
}
