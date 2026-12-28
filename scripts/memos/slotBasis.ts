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
// BLOCK where the evidence settles it and no true sentence is worded so, FLAG where a reader must settle it. Pure: no network, no AI, no files.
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
/** Over and under are comparisons only beside the figure: "‹18.1%› over the forecast" is a period. */
const COMPARED = String.raw`(?:above|below|(?:over|under)(?= (?:the |its )?(?:trailing|latest|recent|reported|last)|\s*$)|beyond|higher than|lower than|faster than|slower than|more than|less than|ahead of|short of|exceeds?|outpaces?|outruns?|trails?|lags?)`;
/** "‹18.1%›, well above the trailing rate of ‹6.5%›": one figure, the comparison, the other. */
const BESIDE = new RegExp(String.raw`^[^‹;:]{0,40}?\b${COMPARED}\b(?:(?!\b(?:and|while|whereas|but|with|twice|times|double|half)\b)[^‹;:,]){0,45}$`, "i");
/** "That is well above trailing growth of ‹13.5%›": the figure is the sentence before's. */
const THAT_IS = new RegExp(String.raw`^(?:that|this|it|which)\s+(?:\w+\s+){0,3}?${COMPARED}\b(?:(?!\b(?:and|while|whereas|but|with|twice|times|double|half)\b)[^‹;:,]){0,45}$`, "i");

/** Any other way of setting one beside the other: "compared with", "versus", "a faster pace than", "which dwarfs". A reader decides. */
const CONTRAST = /\b(?:compared|comparison|contrast\w*|against|versus|vs|relative to|beside|next to|than|times|twice|double|triple|half|multiple of|higher|lower|faster|slower|quicker|greater|smaller|larger|bigger|more|less|exceed\w*|excess|dwarf\w*|eclips\w+|surpass\w*|outstrip\w*|outpac\w+|outrun\w*|top(?:s|ped)|beats?|tower\w*|leav(?:es|ing)|gap|jump|leap|step[- ]up|acceleration|above|below|beyond|ahead of|short of|trails?|lags?|up from|down from|on top of)\b/i;
/** The same said after both: "‹6.5%›, and the price implies ‹18.1%›, almost three times as much". */
const AFTERWARDS = /^,?\s+(?:(?:or|which is|that is|a|an|far|much|well|nearly|almost|about|roughly|some|over|more than|two|three|several)\s+)*(?:more|less|higher|lower|faster|slower|quicker|greater|twice|double|triple|times|half|above (?:it|that)|below (?:it|that))\b/i;
/** Two figures joined under one comparison: "above the base case's ‹11.0%› and trailing growth of ‹6.5%›". */
const JOINED = /^[^‹.;:]{0,20}?,?\s?(?:and|or|as well as)\b(?:(?!\b(?:is|was|are|were|stands?|stood|runs?|ran)\b)[^‹;:,]){0,45}$/i;
/** The rate given first, and trailing growth pointed back to: "The price implies growth of ‹18.1%›, which is higher than that." */
const THAN_THAT = new RegExp(String.raw`^[^;:]{0,40}?(?:\b${COMPARED}|\b(?:twice|double|triple|half|times))\s+(?:that|it|this)\b(?!\s+\w+\s+\w+\s+(?:is|was))`, "i");
const lastPart = (text: string) => text.split(",").at(-1)!;

/**
 * Relations set the growth the price implies against the forecast's rates and the history's, never against one trailing
 * year: a comparison with it is the writer's own. One made in so many words blocks. Any other wording that sets the two
 * against each other is flagged, and two figures given side by side say nothing of the kind.
 */
export function trailing(s: Reading, earlier: Reading | null, book: Book): Found[] {
  if (book.e.relations.some((r) => r.kind === "compare" && r.atoms.includes(TRAILING))) return [];
  const all = slotsOf(s, book);
  const growth = (atom: Atom | undefined): atom is NumberAtom => isFigure(atom) && atom.key !== TRAILING && atom.measure === "revenue-growth";
  const found = (other: Atom, level: Found["level"] = "block"): Found[] => [{ level, rule: "trailing", keys: [other.key, TRAILING],
    reason: `No relation compares trailing revenue growth with ${is(other)}. Give trailing growth in a sentence of its own with no comparison, or compare the implied rate with one a relation sets beside it, and cite that relation.` }];
  let loose: Found[] = [];
  for (const [i, x] of all.entries()) {
    if (x.atom?.key !== TRAILING) continue;
    for (const [one, two] of [[all[i - 1], x], [x, all[i + 1]]] as const) {
      const other = one === x ? two?.atom : one?.atom;
      if (!one || !two || !growth(other)) continue;
      const between = s.text.slice(one.end, two.at);
      if (BESIDE.test(between)) return found(other);
      const third = all[i - 2];
      if (CONTRAST.test(lastPart(between)) || /\b(?:compared|comparison|contrast\w*|relative)\b[^‹]*\b(?:with|to)\b/i.test(between) || AFTERWARDS.test(s.text.slice(two.end))) loose = found(other, "flag");
      else if (two === x && third && growth(third.atom) && JOINED.test(between) && CONTRAST.test(lastPart(s.text.slice(third.end, one.at)))) loose = found(third.atom, "flag");
    }
    const before = earlier ? slotsOf(earlier, book).map((y) => y.atom) : [];
    const opening = s.text.slice(0, x.at);
    if (i === 0 && before.length === 1 && growth(before[0])) {
      if (THAT_IS.test(opening)) return found(before[0]);
      if (/^(?:that|this|it|which|the (?:first|former|implied))\b/i.test(opening) && CONTRAST.test(opening)) loose = found(before[0], "flag");
    }
  }
  // The other way round: trailing growth in the sentence before, and a rate here that is set against "that".
  const only = earlier ? slotsOf(earlier, book) : [];
  const here = all.filter((x) => growth(x.atom));
  if (only.length === 1 && only[0]!.atom?.key === TRAILING && here.length && !all.some((x) => x.atom?.key === TRAILING)) {
    const [first] = here;
    if (all[0] === first && THAT_IS.test(s.text.slice(0, first!.at))) return found(first!.atom!);
    if (/^(?:that|this|it|which)\b/i.test(s.text) && CONTRAST.test(s.text.slice(0, first!.at))) return found(first!.atom!, "flag");
    const compared = here.find((x) => THAN_THAT.test(s.text.slice(x.end)));
    if (compared) return found(compared.atom!, "flag");
  }
  return loose;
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

/** Between the verb and the price, words that leave no doubt the price is what is paid. */
const PAID = /^\s*(?:(?:at|for|exactly|only|just|the|its|this|company|business|shares?|stock|it|them|whole|of|in|equal|to|price|set|[A-Z][\w&.'’-]*)\s+)*$/;
/** What follows makes it another price: "the share price plus a premium of ‹30.0%›", "including the modelled premium". */
const ON_TOP = /^\s*,?\s*(?:(?:and|plus|with|at|together with|along with|including|inclusive of|marked up|raised|increased|adjusted|lifted)\b[^,.;:‹]{0,25}(?:‹\d+›[^,.;:‹]{0,12})?\b(?:premium|more)\b|plus ‹\d+›|(?:marked up|raised|increased|adjusted|lifted)\b)/i;
/** What follows takes the premium away again: "plus no premium". That is the share price, and nothing else. */
const NO_PREMIUM = /^\s*,?\s*(?:(?:and|plus|with|at|but|for)\s+)?(?:without|no|zero|not|excluding|before|less|minus)\b[^,.;:‹]{0,25}\bpremium\b/i;
/** A price below the share price. The modelled entry is above it. */
const DISCOUNTED = /\bdiscount/i;
/** "At the current share price, a sponsor earns ...": what is paid is left to the reader. */
const AT_PRICE = /\b(?:at|from|on)\s+(?:(?:(?:today['’]s|the|this|its|current|quoted|closing|present|market)\s+)(?:(?:current|share|stock|market|quoted|closing|present)\s+)*(?:price|quote)\b|market\b(?! (?:share |stock )?(?:price|value|quote))|‹(\d+)›)/gi;
/** "Would earn more than ‹(30.1%)›": less than the modelled price does earn more. */
const MORE = /\b(?:more|better|higher|above|over|exceed\w*|improv\w*|beat\w*|at least|less|lower|worse|below|not|instead)\b/i;

/** "A sponsor paying today's price would earn ‹(30.1%)›": the return is from the modelled entry price, a premium above it. */
export function entryPrice(s: Reading, book: Book): Found[] {
  const premium = book.atoms.get("lbo.entryPremium");
  const returns = slotsOf(s, book).map((x) => x.atom).filter(isFigure).filter((a) => /^lbo\.(?:irr\.|moic$)/.test(a.key));
  if (!premium || !returns.length) return [];
  const entry = book.atoms.get("lbo.entryMultiple");
  const found = (level: Found["level"]): Found[] => [{ level, rule: "entry-price", keys: [returns[0]!.key, premium.key, ...(entry ? [entry.key] : []), "statement.entryPrice"],
    reason: `${is(returns[0]!)} is not earned by paying the share price: ${is(premium)}${entry ? `, at ${is(entry)}` : ""}. Say "at the modelled entry price".` }];
  let loose: Found[] = [];
  for (const hit of [...s.text.matchAll(PAYS_PRICE), ...s.text.matchAll(AT_PRICE)]) {
    if (hit[1] && s.slots[Number(hit[1])] !== "market.price") continue;
    const after = s.text.slice(hit.index + hit[0].length);
    if (DENIED.test(s.text.slice(0, hit.index))) continue;
    const bare = NO_PREMIUM.test(after);
    if (DISCOUNTED.test(hit[0]) || (!bare && DISCOUNTED.test(after.split(/[‹,;:]/)[0]!))) { loose = found("flag"); continue; }
    if (/\b(?:above|below|premium|over|under|more than|less than|not|plus|and)\b/i.test(hit[0]) || (!bare && ON_TOP.test(after))) continue;
    const verb = /^(?:pay|buy|bought|enter|acquir|purchas|entry)\w*/i.exec(hit[0]);
    const gap = verb && hit[0].slice(verb[0].length).replace(/(?:today['’]s|the|this|its|current|quoted|closing|present|market)\s+(?:(?:current|share|stock|market|quoted|closing|present)\s+)*(?:price|quote)$|‹\d+›$/i, "");
    if (gap !== null && PAID.test(gap) && (bare || !MORE.test(after.split("‹")[0]!))) return found("block");
    loose = found("flag");
  }
  return loose;
}

// ── The exit multiple ───────────────────────────────────────────────────────

const BUYOUT = /\b(?:sponsors?|sponsorPrice|buyouts?|buyers?|LBO|entry|IRR|MOIC|purchase)\b/i;

const DCF_SIDE = String.raw`(?:DCF|terminalValue|cash flows?|valuation|enterpriseValue|base case)`;
/** The words that give the DCF an exit multiple, in one clause and with no word between that takes it away again. */
const DCF_USES = new RegExp(String.raw`\b${DCF_SIDE}\b[^,;:]{0,50}?\b(?:uses?|using|rel(?:y|ies) on|runs? on|rests? on|assumes?|appl(?:y|ies)|takes|corresponds? to|based on|built on|depends? on|implies|equals?|comes? from|set by|embeds?)\b[^,;:]{0,30}\bexit(?:[- ]\w+)? multiples?\b`
  + String.raw`|\bexit(?:[- ]\w+)? multiples?\b(?! (?:belongs?|is) )[^,;:]{0,25}\b(?:embedded|used|built|assumed|applied|behind|in|sets?|drives?|supports?|gives?)\b[^,;:]{0,20}\b${DCF_SIDE}\b`
  + String.raw`|\bexit(?:[- ]\w+)? multiples?\s+(?:is|are|was|were)\s+(?:also |still )?(?:used|applied|built|assumed|embedded)\s+(?:in|into|by|for|to|behind)\b[^,;:]{0,20}\b${DCF_SIDE}\b`, "i");
const CLAUSE = /[,;:]|\b(?:but|while|whereas|although|though)\b/gi;
const CLAUSE_END = new RegExp(CLAUSE.source, "i");
/** Said of the multiple itself: "not an exit multiple", "in place of an exit multiple". "But the buyout does not" is said of something else. */
const WITHOUT = /(?:\b(?:not|no|never|nor|neither|without|rather than|instead of|in place of|unlike|as opposed to|excludes?|excluding|omits?|ignores?|avoids?|drops?|replaces?)\b|n['’]t\b)[^,;:‹]{0,40}$/i;

/** An exit multiple belongs to the buyout alone where the DCF's terminal value runs on perpetuity growth. */
export function exitMultiple(s: Reading, book: Book): Found[] {
  const method = book.e.statements.find((x) => x.kind === "terminal-method");
  if (!method || /exit multiple/i.test(method.text)) return [];
  // Each mention in its own clause: "the buyout does not use an exit multiple, but the DCF uses an exit multiple".
  const hits = [...s.text.matchAll(/\bexit(?:[- ]\w+)? multiples?\b/gi)].filter((hit) => !WITHOUT.test(s.text.slice(0, hit.index)));
  if (!hits.length) return [];
  const clause = (at: number) => { const from = Math.max(...[...s.text.slice(0, at).matchAll(CLAUSE)].map((m) => m.index + m[0].length), 0); const to = s.text.slice(at).search(CLAUSE_END); return s.text.slice(from, to < 0 ? undefined : at + to); };
  const uses = hits.some((hit) => DCF_USES.test(clause(hit.index)));
  const buyout = BUYOUT.test(s.text);
  if (buyout && !uses) return [];
  const own = slotsOf(s, book).map((x) => x.atom).find((a) => a?.key === "lbo.exitMultiple");
  const said = new RegExp(String.raw`\b${DCF_SIDE}\b`, "i").test(s.text);
  if (!own && !said) return [];
  // A sentence that also names perpetuity growth, the buyout or a contrast may be telling the two apart. And evidence from
  // before Dec 22 offered the unused multiple as a fact: there the reader settles it.
  const instead = /\bexit(?:[- ]\w+)? multiples?\b[^,;:]{0,20}\b(?:instead of|rather than|in place of|not)\b[^,;:]{0,15}\bperpetuityGrowth\b/i.test(s.text);
  const plainly = uses && !buyout && (instead || !/\bperpetuityGrowth\b|\b(?:not|no|never|unlike|whereas|while|but)\b|n['’]t\b/i.test(s.text)) && !book.atoms.has("dcf.exitMultiple");
  return [{ level: plainly ? "block" : "flag", rule: "exit-multiple", keys: [method.key, ...(own ? [own.key] : [])],
    reason: `The DCF uses no exit multiple: its terminal value uses perpetuity growth.${own ? ` This one is the buyout's: ${is(own)}.` : ""}` }];
}

// ── Peers on both sides of the price ────────────────────────────────────────

const METHODS = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];
/** "Fall short of bracketing the price", "fail to bracket it". */
const MISSES = /\b(?:(?:falls?|stops?|comes?) short of|fail(?:s|ed)? to|unable to|(?:insufficient|inadequate|not enough) to|too [\w-]+(?: (?:and|or) [\w-]+)? to|hardly|barely|scarcely|rarely|almost|nearly|nowhere near)\s+(?:\w+\s+)?$/i;
/** "The share price is bracketed by the peers' range." */
const AROUND_BY = /\b(?:bracketed|straddled|surrounded) (?:by|between)\b/i;
const AROUND = /\b(?:brackets?|straddles?|surrounds?|bracketing|straddling|surrounding)\s+/i;

/** "The peers bracket the price on earnings after depreciation": their range has the price inside it, or it does not. */
export function brackets(s: Reading, earlier: Reading | null, book: Book): Found[] {
  const passive = AROUND_BY.exec(s.text);
  const hit = passive ?? AROUND.exec(s.text);
  const price = book.atoms.get("market.price");
  if (!hit || !isFigure(price) || DENIED.test(s.text.slice(0, hit.index)) || MISSES.test(s.text.slice(0, hit.index))) return [];
  const object = passive ? s.text.slice(0, hit.index).split(/[,;:]/).at(-1)!.trim() : s.text.slice(hit.index + hit[0].length);
  const mine = `${book.issuer?.company ?? ""} ${book.issuer?.ticker ?? ""}`.toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 2);
  if (!/^(?:[\w'’-]+ ){0,3}?(?:price|quote|stock|shares|market)\b(?! (?:implied|needed|required|target|a sponsor))/i.test(object) && !mine.includes(object.toLowerCase().split(/[^\p{L}\d]+/u)[0]!)) return [];
  const source = named(s.text).source?.find((x) => x === "peers" || x === "deals") ?? (/\bmultiples?\b/i.test(s.text) ? "peers" : null);
  if (!source) return [];
  const methods = (r: Reading | null) => [...new Set(r ? [...(named(r.text).method ?? []), ...r.slots.filter((k) => k.startsWith(`${source}.`)).map((k) => k.split(".")[1]!)] : [])].filter((m) => METHODS.includes(m));
  const own = methods(s);
  const which = own.length ? own : methods(earlier);
  const ranges = (which.length ? which : /\bearnings\b/i.test(s.text) ? METHODS.slice(1) : METHODS)
    .map((m) => ["low", "high"].map((end) => book.atoms.get(`${source}.${m}.value.${end}`))).filter((r): r is [NumberAtom, NumberAtom] => r.every(isFigure));
  const off = ranges.filter(([low, high]) => price.shown < low.shown || price.shown > high.shown);
  // With no method named, "the multiples surround the price" is also true of values on both sides of it.
  // "The peers' range" is a range all the same, and the price is outside most of them.
  const both = which.length !== 1 && !/\b(?:ranges?|bands?|quartileRange)\b/i.test(s.text) && ranges.some(([low]) => low.shown <= price.shown) && ranges.some(([, high]) => high.shown >= price.shown) && off.length < ranges.length;
  if (!off.length || both) return [];
  // One method's own values, and nothing else beside them, are what its range settles. "Its median and the DCF" are two values.
  const alone = !passive && own.length === 1 && !named(s.text).stat && !/\b(?:DCF|cash flows?|and|with|together|only|both|sponsorPrice)\b/i.test(s.text.slice(0, hit.index)) && (named(s.text).source ?? []).every((x) => x === source);
  return [{ level: alone ? "block" : "flag", rule: "bracket", keys: [price.key, ...off.slice(0, 2).map(([low]) => `range:market.price:${low.key.replace(/\.low$/, "")}`).filter((k) => book.relations.has(k)), ...off.slice(0, 1).flat().map((a) => a.key)],
    reason: `The price is not inside ${off.length > 1 ? "these ranges" : "this range"}: ${is(price)} against ${off.slice(0, 2).map(([low, high]) => `${low.text} to ${high.text}`).join(" and ")}.` }];
}

// ── The summary's side ──────────────────────────────────────────────────────

const SHARE_PRICE = String.raw`(?:the\s+|today['’]s\s+)?(?:(?:share|stock|market|current)\s+)*(?:price|market|quote)\b`;
/** One word before the verb ("we tentatively side with"), but not one that denies it. */
const ADVERB = String.raw`(?:(?!(?:cannot|never|hardly|barely|scarcely|rarely|not)\b)\w+\s+)?`;
/** "We believe the share price sits above it" says nothing of a side: that verb takes one only where the price ends the thought. */
const WITH_PRICE = new RegExp(String.raw`\bwe\s+${ADVERB}(?:side|agree|stand)\s+(?:tentatively\s+)?with\s+${SHARE_PRICE}`
  + String.raw`|\bwe\s+${ADVERB}(?:prefer|trust|favou?r)\s+${SHARE_PRICE}(?! (?:is|was|to be)\b)`
  + String.raw`|\bwe\s+${ADVERB}believe\s+(?:in\s+)?${SHARE_PRICE}(?=\s*(?:[.,;:]|$|(?:over|rather than|instead of|and not|more than)\b))`, "i");

/** Whether a sentence takes the share price's side, in any of the usual words. */
export const sidesWithPrice = (text: string) => WITH_PRICE.test(text);

/** "We side with the price", above a body that defends the DCF against it. */
export function takesSide(s: Reading): Found[] {
  return sidesWithPrice(s.text) ? [{ level: "flag", rule: "side", keys: ["market.price"], reason: "The summary sides with the share price: check that the body argues for the price and not for the model's value against it." }] : [];
}
