// =============================================================================
// MEMO LANE: WHAT THE WORDS AROUND A FIGURE CLAIM (plan step 3)
// Two questions about one sentence of a slot draft, answered from the evidence and never from another model:
//
// - labels: does the name beside a slot ("the downside DCF value is {F25}") agree with the fact in the slot?
// - comparisons: do the figures bear out "above", "inside", "close to", "every", "all but one"?
//
// Both read names through one table (NAMES): a phrase names a measure, a source, a case, a time, a statistic or a
// multiple, and a fact has a value for each. BLOCK is kept for what the figures settle: both sides are slots, the share
// price or a name that fits exactly one fact, with nothing between them but verbs of position, and the claim is false.
// A claim the figures bear out is silent. Everything else (a pronoun, a name that fits several facts, a size word one
// band out, a comparison the evidence does not make) is a FLAG for the reader.
//
// Pure: no network, no AI, no files.
// =============================================================================

import type { Atom, NumberAtom } from "../../src/workspace/memoAtoms";
import { relate, type MemoEvidence, type Relation } from "../../src/workspace/memoRelations";

export type Level = "block" | "flag";
export type FigureRule = "reversed" | "across-bases" | "nonpositive-value" | "unlike-figures" | "comparison" | "label" | "median-range" | "citation";

export interface Finding<R extends string = string> {
  level: Level;
  rule: R;
  reason: string;
  /** Facts, relations and statements a reader needs beside the sentence. */
  keys?: string[];
  /** A size word stronger than the relation's between two slots, where dropping it leaves the claim true: "well below". */
  narrow?: { words: string; at: number };
}

/** One sentence as the checks read it: citations removed, slot i written ‹i›. */
export interface Reading {
  text: string;
  slots: string[];
  cites: string[];
}

export interface Book {
  e: MemoEvidence;
  atoms: Map<string, Atom>;
  relations: Map<string, Relation>;
  issuer?: { ticker: string; company: string };
}

// ── What a phrase names, and what a fact is ─────────────────────────────────

type Trait = "measure" | "source" | "case" | "rate" | "time" | "stat" | "method";
type Traits = Partial<Record<Trait, string[]>>;

const POINT = String.raw`(?:one|a|1)[- ](?:full )?(?:percentage[- ])?point`;
const RATE = String.raw`(?:WACC|discount[- ]rate|cost of capital|required return)`;

/** Rewrites the phrases that would mislead a word table: "EV / EBITDA" is not EBITDA, "terminal value" is not a value. */
export function plain(text: string): string {
  return text
    .replace(/\bEV\s?\/\s?EBITDA\b/gi, "evEbitda").replace(/\bEV\s?\/\s?EBIT\b/gi, "evEbit")
    .replace(/\bEV\s?\/\s?(?:Revenue|Sales)\b/gi, "evRevenue").replace(/\bP\s?\/\s?E\b|\bprice[- ]to[- ]earnings\b/gi, "priceEarnings")
    .replace(/\brevenue multiples?\b/gi, "evRevenue").replace(/\bmultiples? of money\b|\bmoney multiples?\b/gi, "MOIC").replace(/\bmultiples? of (?:EBITDA|earnings)\b/gi, "multiple")
    .replace(/\b(?:perpetuity|perpetual|terminal|long[- ](?:run|term)) growth\b|\bgrowth in perpetuity\b/gi, "perpetuityGrowth").replace(/\bterminal value\b/gi, "terminalValue")
    .replace(/\benterprise value\b/gi, "enterpriseValue").replace(/\bmarket value\b/gi, "price").replace(/\bcontrol[- ]prices?\b/gi, "control")
    .replace(/\bprices?(?: per share)?(?: that)? a sponsor (?:could|can|would|might) pay\b|\bsponsor(?:'s|’s|s'|s’)? (?:\w+ )?prices?\b/gi, "sponsorPrice")
    .replace(/\b(lower|upper) and (?:the )?(lower|upper)[- ]quartiles?\b/gi, "$1 quartile and $2 quartile")
    .replace(/\blower(?:[- ]quartile)?[- ]to[- ](?:the )?upper[- ]quartile\b|\bquartile (?:range|band)s?\b|\binterquartile\b/gi, "quartileRange")
    .replace(/\brevenue (?:growth|grew|grows|growing|compounded|compounds|rose|rises|fell|falls|expanded|increased|declined|shrank|shrinks)\b/gi, "growth")
    .replace(/\b(compound|grow|grew)(?:s|ed|ing)? revenues?\b/gi, (_, verb: string) => (/^c/i.test(verb) ? "compound growth" : "growth")).replace(/\breverse DCF\b/gi, "impliedBy")
    .replace(/(›\s+)?\b(?:that |which )?(the |its |this |today's )?(?:(?:share|stock|market|current) )*(?:price|quote|market) (?:implies|implied|discounts|builds in|bakes in)\b/gi, (whole, slot?: string, the?: string) => (!slot ? "impliedBy" : the ? `${slot}impliedBy` : whole))
    .replace(/\b(?:share |market |stock )?price[- ]implied\b|\bmarket[- ]implied\b|\bimplied by the (?:share |market |current )*(?:price|quote)\b/gi, "impliedBy")
    .replace(new RegExp(String.raw`\b(?:${POINT} )?(higher|lower)[- ]${RATE}\b|\b${RATE},? (?:(?:is|at|set|were|runs|moved|just) )*(?:${POINT} )(higher|lower)\b|\b${POINT} (higher|lower)\b`, "gi"),
      (_, a?: string, b?: string, c?: string) => ((a ?? b ?? c)!.toLowerCase() === "higher" ? "rateHigher" : "rateLower"))
    .replace(new RegExp(String.raw`\b(raising|lifting|increasing|raise|lowering|cutting|reducing|lower|cut) (?:the )?${RATE}(?: by ${POINT})?\b`, "gi"),
      (_, verb: string) => (/^(?:rais|lift|incr)/i.test(verb) ? "rateHigher" : "rateLower"))
    .replace(/\brate(Lower|Higher) (?:and|or) (lower|higher)\b/g, (_, a: string, b: string) => `rate${a}-rate${b === "lower" ? "Lower" : "Higher"}`);
}

/** Names on plain() text. A phrase can name several values of one trait ("downside and upside cases"). */
const NAMES: [Trait, string, RegExp][] = [
  ["measure", "price", /\b(?:price|quote)\b(?!['’]s premium| multiple)/i], ["measure", "value", /\bvalues?\b/i], ["measure", "sponsor", /\bsponsorPrice\b/],
  ["measure", "margin", /\bmargins?\b/i], ["measure", "growth", /\bgrowth\b|\byear[- ]over[- ]year\b/i], ["measure", "revenue", /\b(?:revenue|sales)\b/i],
  ["measure", "ebitda", /\bEBITDA\b(?! margin)/i], ["measure", "income", /\bnet (?:income|loss|profit)\b/i], ["measure", "cash-flow", /\bfree cash flows?\b/i],
  ["measure", "return", /\bIRR\b|\breturns?\b(?! to\b)/i], ["measure", "wacc", new RegExp(String.raw`\b${RATE}\b|\bdiscount(?:ed|ing)\b(?! cash)`, "i")], ["measure", "enterprise", /\benterpriseValue\b/],
  ["measure", "terminal", /\bterminalValue\b/], ["measure", "tax", /\btax rate\b/i], ["measure", "capex", /\bcapital (?:spending|expenditures?)\b|\bcapex\b/i],
  ["measure", "debt", /\b(?:net|industrial) debt\b/i], ["measure", "cash", /\bindustrial cash\b/i], ["measure", "perpetuity", /\bperpetuityGrowth\b/],
  ["measure", "moic", /\bMOIC\b/], ["measure", "dividend", /\bdividends?\b/i], ["measure", "eps", /\b(?:earnings|income|profits?) per (?:diluted )?share\b|\bEPS\b/i], ["measure", "entry", /\bent(?:ry|ers|ering)\b/i], ["measure", "exit", /\bexit(?:s|ing)?\b/i],
  ["source", "dcf", /\bDCF\b|\bcash flow (?:model|value|valuation)\b/i], ["source", "implied", /\bimpliedBy\b|\bimplied (?:\w+ )?(?:growth|margin)\b/i], ["source", "peers", /\bpeers?\b|\bpeers['’]|\btrading comparables\b/i],
  ["source", "deals", /\bdeals?\b|\bdeals['’]|\bprecedents?\b|\btransactions?\b/i], ["source", "lbo", /\bsponsor(?:Price)?\b|\bbuyout\b/i],
  ["case", "base", /\bbase(?:[- ]case)?\b/i], ["case", "downside", /\bdownside\b/i], ["case", "upside", /\bupside\b/i], ["case", "target", /\b(?:target|minimum|demanding) (?:(?:annual|yearly) )?(?:returns?|IRR)\b|\breturn targets?\b/i],
  ["rate", "higher", /\brateHigher\b/], ["rate", "lower", /\brateLower\b/],
  ["time", "first", /\bfirst[- ](?:forecast |projected |projection )?year\b|\byear[- ]one\b|\bopening[- ](?:year|level|figure)\b/i],
  ["time", "final", /\bfinal[- ](?:forecast |projected |projection )?year\b|\byear[- ]five\b|\blast (?:forecast|projected) year\b/i],
  ["time", "compound", /\bcompound(?:ed|ing)?\b/i], ["time", "average", /(?<!weighted[- ])\baverage\b/i], ["time", "trailing", /\btrailing\b|\blast twelve months\b|\bLTM\b|\breported\b/i],
  ["time", "quarter", /\b(?:(?:most )?recent|last|latest|first|second|third|fourth|final|this|next|prior|previous)[- ]quarter\b|\bquarterly\b/i],
  ["stat", "median", /\bmedians?\b|\bmidpoint\b/i], ["stat", "low", /\blower quartile\b|\bquartileRange\b/i], ["stat", "high", /\bupper quartile\b|\bquartileRange\b/i],
  ["method", "evEbitda", /\bevEbitda\b/], ["method", "evEbit", /\bevEbit\b/], ["method", "evRevenue", /\bevRevenue\b/], ["method", "priceEarnings", /\bpriceEarnings\b/],
  ["method", "premium", /\boffer[- ]premium\b/i],
];

export function named(text: string): Traits {
  const found: Traits = {};
  for (const [trait, value, pattern] of NAMES) if (pattern.test(text)) (found[trait] ??= []).push(value);
  return found;
}

const FIXED: Record<string, Traits> = {
  "market.price": { measure: ["price"], source: ["market"], stat: [], method: [] },
  "company.claims": { measure: ["debt"] }, "company.ebitda": { measure: ["ebitda"] }, "company.ebitdaMargin": { measure: ["margin", "ebitda"] },
  "company.netIncome": { measure: ["income"] }, "company.revenue": { measure: ["revenue"] }, "company.revenueGrowth": { measure: ["growth"] },
  "dcf.enterpriseValue": { measure: ["enterprise"], source: ["dcf"], case: ["base"] },
  "dcf.terminalGrowth": { measure: ["perpetuity", "growth"], source: ["dcf"], time: ["every"] }, "dcf.terminalShare": { measure: ["terminal", "enterprise", "value"], source: ["dcf"], case: ["base"] },
  "dcf.wacc": { measure: ["wacc"], source: ["dcf"], time: ["every"] }, "dcf.taxRate": { measure: ["tax"], time: ["every"] }, "dcf.exitMultiple": { measure: ["exit"], source: ["dcf"], stat: [] },
  "lbo.entryPremium": { measure: ["entry", "price"], source: ["lbo"], method: ["premium"], stat: [] },
  "dcf.industrialDebt": { measure: ["debt"] }, "dcf.industrialCash": { measure: ["cash"] }, "dcf.financeArm.ebitdaShare": { measure: ["ebitda", "revenue"], time: ["every"] },
  "lbo.entryMultiple": { measure: ["entry"], source: ["lbo"], stat: [] }, "lbo.exitMultiple": { measure: ["exit"], source: ["lbo"], stat: [] }, "lbo.moic": { measure: ["moic", "return"], source: ["lbo"], stat: [] },
  "lbo.enterpriseValue": { measure: ["enterprise"], source: ["lbo", "deals"] }, "lbo.largestDone": { measure: ["enterprise"], source: ["lbo", "deals"] },
  "dcf.waccGap.closed": { measure: ["gap"], source: ["dcf"], time: ["every"] }, "dcf.capexShare.first": { measure: ["capex", "revenue"], time: ["first"], case: ["base"] },
  "history.growth": { measure: ["growth"], time: ["average", "compound"] }, "history.margin.average": { measure: ["margin", "ebitda"], time: ["average"] },
};

/** What a fact is, in the same words. A trait left out is one the fact has no answer for, so no name contradicts it. */
export function traitsOf(key: string): Traits {
  const [area, kind, which, end] = key.split(".") as [string, string, string?, string?];
  if (key in FIXED) return { ...(area === "company" ? { source: ["reported"], time: ["trailing"] } : {}), ...FIXED[key] };
  if (area === "dcf" && kind === "value") {
    const moved = which === "waccHigher" ? "higher" : which === "waccLower" ? "lower" : null;
    return { measure: ["value"], source: ["dcf"], case: [moved ? "base" : which!], rate: [moved ?? "none"], stat: [], method: [] };
  }
  if (area === "dcf" && kind === "implied") return { measure: [which!], source: ["implied"], time: ["every"] };
  if (area === "dcf" && ["margin", "growth", "ufcf"].includes(kind)) {
    return { measure: kind === "ufcf" ? ["cash-flow"] : kind === "margin" ? ["margin", "ebitda"] : [kind], source: ["dcf"], case: ["base"], time: which === "compound" ? ["compound", "average"] : [which!] };
  }
  if (area === "lbo" && kind === "irr") return { measure: ["return"], source: ["lbo"], case: [which!] };
  if (area === "lbo" && kind === "sponsorPrice") return { measure: ["sponsor", "price", "value", "return"], source: ["lbo"], case: ["base", "target"], stat: [], method: [] };
  if (area === "lbo" && kind === "targetReturn") return { measure: ["return", "sponsor", "price"], source: ["lbo"], case: ["target"] };
  if (area === "peers" || area === "deals" || area === "announcements") {
    // "Offers announced" are deals too; a count says whose it is.
    if (which === "count" || kind === "eligible" || kind === "count" || kind === "excluded") return { measure: ["count"], source: [area === "peers" ? "peers" : "deals"], ...(which === "count" ? { method: [kind] } : {}) };
    if (which === "value") return { measure: ["value"], source: [area], method: [kind], stat: [end!] };
    if (which === "median") return { measure: ["multiple"], source: [area === "peers" ? "peers" : "deals"], method: [kind], stat: ["median"] };
  }
  return {};
}

/** Traits the words name and the fact answers differently. */
function clashes(names: Traits, fact: Traits, traits: readonly Trait[]): Trait[] {
  return traits.filter((t) => names[t]?.length && fact[t] && !names[t]!.some((v) => fact[t]!.includes(v)));
}

// ── Labels: the name beside a slot ──────────────────────────────────────────

const SLOT_MARK = /‹(\d+)›/g;
const STOP = String.raw`[;:—()‹›]|,|\.\s|\b(?:above|below|over|under|than|from|to|with|without|while|although|though|even|despite|before|after|until|unless|then|yet|and|or|but|versus|against|inside|outside|within|between|by|whereas|that|which|where|because|since|so|if|when|as|beside|near|exceeds?|trails?|sits?|stands?|trades?|lies|says?|shows?|suggests?|requires?|needs?|means|implies|assumes?|gives?)\b`;
const LINK = /(?:\b(?:of|is|was|are|were|at|reach(?:es|ed)?|equals?|remains?)|([,:]))\s*(?:\b(?:about|around|roughly|only|just|still|now|even|already|currently)\s+)*$/i;
const GIVES = /\b(?:gives?|gave|yields?|assumes?|shows?|starts at|lands at|produces?)\s+(?:about |around |only |just )?$/i;
/** "The deals' lower quartile gives a value of ‹0›", "puts the shares at ‹0›": the subject names the value. */
const GIVES_VALUE = /\b(?:(?:gives?|gave|yields?|implies|produces?|shows?|means|sets?) (?:an? |the )?(?:(?:implied|per[- ]share|share|fair) )*(?:value|price)(?: per share)? (?:of|at)|(?:puts?|values?|places?|prices?) (?:the )?(?:shares?|stock|value|company|it)(?: price)?(?: per share)? at) (?:about |around |only |just )?$/i;
const ALL_TRAITS: readonly Trait[] = ["measure", "source", "case", "rate", "time", "stat", "method"];
/** What the subject of "gives" says of the value it gives. */
const SUBJECT_TRAITS: readonly Trait[] = ["source", "case", "rate", "time", "stat", "method"];
const WORDS_FOR: Record<Trait, string> = { measure: "measure", source: "source", case: "case", rate: "discount rate", time: "period", stat: "statistic", method: "multiple" };

/** "‹0› EBITDA margin", "‹0› of revenue", "‹0› at a point lower": only words that name facts, so a verb ends the name. */
const AFTER = /^\s+(?:of |at (?=rate))?(?:(?:the|its|an?) )?((?:(?:base|upside|downside|cases?|first|final|last|opening|closing|year(?:ly)?|annual|median|midpoint|lower|upper|quartile(?:Range)?|EBITDA|revenue|sales|growth|margins?|unlevered|free|cash|flows?|DCF|peers?['’]?s?|deals?['’]?s?|precedents?|sponsor(?:Price)?|buyout|share|price|quote|values?|per|discount|rate(?:Lower|Higher)?|WACC|entry|exit|multiples?|ev(?:Ebitda|Ebit|Revenue)|priceEarnings|enterpriseValue|terminalValue|perpetuityGrowth|impliedBy|MOIC|IRR|returns?|net|income|debt|tax|capital|spending|capex|compound(?:ed)?|trailing|LTM|average|projected|forecast|implied|offer|premium|adjusted|reported|filing|basis|historical|industrial|consolidated|assumed|modell?ed)\b[- ]?)+)/i;

/** Money measures: "the base case's revenue at ‹3.0%›" is loose wording for its growth, not a contradiction. */
const MONEY = ["revenue", "ebitda", "income", "cash-flow", "enterprise", "debt", "cash"];

/** "The downside, base and upside values are ‹0›, ‹1› and ‹2›": as many names as figures, so each has its own. */
function listed(text: string, at: number): Traits | null {
  for (const run of text.matchAll(/‹\d+›(?:(?:, and |, | and )‹\d+›)+/g)) {
    if (at < run.index || at >= run.index + run[0].length) continue;
    const words = text.slice(0, run.index).split(/[;:.—‹›]/).at(-1)!;
    const count = run[0].split("›").length - 1;
    for (const trait of ["case", "time", "method", "stat"] as const) {
      const said = NAMES.filter(([t]) => t === trait).flatMap(([, value, pattern]) => [...words.matchAll(new RegExp(pattern, "gi"))].map((m) => ({ value, at: m.index }))).sort((a, b) => a.at - b.at);
      if (said.length >= count) return { [trait]: [said.slice(-count)[text.slice(run.index, at).split("›").length - 1]!.value] };
    }
    // "The price and the base DCF are ‹0› and ‹1›": as many named things as figures.
    const things = words.split(/,? and |, /).filter((w) => w.trim()).map(named);
    if (things.length === count && things.every((names) => Object.keys(names).length)) return things[text.slice(run.index, at).split("›").length - 1]!;
  }
  return null;
}

/** "The peers' median value rests on the last twelve months' EBITDA of ‹0›": what is named, and the reported figure it is worked out from. */
const RESTS_ON = /^(.*?)\b(?:(?:rests?|rel(?:y|ies)|depends?|draws?|runs?|works?) (?:up)?on|(?:is|are|was|were) (?:based|built|struck|calculated|worked out|measured) (?:up)?on|(?:is |are )?appl(?:y|ies|ied) to|uses?|takes?|reflects?)\b(.*)$/i;

/** The words that name a slot: "the downside DCF value is ‹i›" before it, and "a ‹i› margin" after it. */
function namesOf(text: string, start: number, end: number, atom: Atom): { names: Traits; traits: readonly Trait[] }[] {
  // "Growth, which was ‹0›" is "growth was ‹0›"; "the downside and upside cases give ‹0› and ‹1›" names both.
  const before = text.slice(0, start).replace(/,?\s(?:which|that) (?=(?:is|was|are|were|stood at|reached) (?:\w+ )?$)/i, " ")
    .replace(/\b(lower|upper) quartile and (?=(?:lower|upper) quartile\b)/gi, "$1 quartile ")
    .replace(/ and (?=(?:[\w'’-]+ ){0,3}(?:cases|quartiles|years|medians|ranges)\b[^,;]*$)/i, " ");
  const after = text.slice(end);
  const link = LINK.exec(before);
  // "Three times the base DCF of ‹1›": the name starts at its own "the", unless a preposition ties it to what came before.
  const last = (chunk: string) => chunk.split(new RegExp(STOP, "i")).at(-1)!.split(/(?<!\b(?:on|in|of|at|for|across|is|are|was|were))\s(?:the|its|an?)\s/i).at(-1)!;
  const own = listed(text, start);
  if (own) return [{ names: own, traits: ALL_TRAITS }];
  const found: { names: Traits; traits: readonly Trait[] }[] = [];
  // "The downside case reaches ‹the price›" sets one value against another; it names neither.
  const isLabel = !(atom.unit === "per-share" && /\b(?:reach(?:es|ed)?|equals?)\b[^‹]*$/i.test(link?.[0] ?? ""));
  const gives = GIVES.exec(before);
  const value = atom.unit === "per-share" ? GIVES_VALUE.exec(before) : null;
  // "The DCF and the peers' median give ‹0› and ‹1›": a plural verb has every name before it for its subject, and which
  // of them this value comes from is not said.
  const subject = (cut: RegExpExecArray) => {
    const words = before.slice(0, cut.index);
    const several = /^(?:give|yield|produce|show|mean|set|put|value|place|price)\b/i.test(cut[0]) && / and /i.test(words);
    return { names: named(last(several ? words.replace(/ and (?:the |its |their )?/gi, " ") : words)), traits: several || atom.unit !== "per-share" ? (["case", "rate", "time"] as const) : SUBJECT_TRAITS };
  };
  // A comma names the slot only when it closes again: "the price, ‹0›, is". "Above the base case, ‹0› ..." does not.
  if (link && isLabel && (!link[1] || /^\s*(?:[,.;)]|$)/.test(after))) {
    const words = last(before.slice(0, link.index));
    // A peer or deal multiple is applied to the company's own reported figure, so whose multiple it is does not name the figure.
    const basis = atom.key.startsWith("company.") ? RESTS_ON.exec(words) : null;
    const whose = basis && (named(basis[1]!).source ?? []);
    if (basis && whose!.length && whose!.every((x) => x === "peers" || x === "deals")) found.push({ names: named(basis[2]!), traits: ALL_TRAITS }, { names: named(basis[1]!), traits: ["case", "rate"] });
    else found.push({ names: named(words), traits: ALL_TRAITS });
  }
  else if (gives) found.push(subject(gives));
  if (value) found.push(subject(value));
  const next = AFTER.exec(after);
  // "‹2› of EBITDA" names an amount of money; "‹2› of revenue" beside a percentage is what it is a share of.
  // "Enters at ‹7.7x› EBITDA" says what the multiple is of.
  if (next && !(atom.unit === "multiple" && /^(?:EBITDA|earnings)\b/i.test(next[1]!))) found.push({ names: named(next[1]!), traits: /^\s+of /.test(after) && !/llions$/.test(atom.unit) ? ALL_TRAITS.filter((t) => t !== "measure") : ALL_TRAITS });
  // "‹0› in year one", "‹0› at the lower quartile": said after the figure.
  const later = /^\s*(?:growth |margin |assumed )?(?:in|for|by|at) ((?:its |the )?(?:first|final|last|latest|most recent|recent|opening|year|lower|upper|downside|upside|base)[\w -]{0,24})/i.exec(after);
  if (later) found.push({ names: named(later[1]!), traits: ["case", "time", "stat"] });
  return found;
}

export function labels(s: Reading, earlier: Reading | null, book: Book): Finding<FigureRule>[] {
  const { text, slots } = s;
  const found: Finding<FigureRule>[] = [];
  const add = (level: Level, key: string, say: (atom: Atom) => string) => { if (!found.some((f) => f.keys![0] === key)) found.push({ level, rule: "label", keys: [key], reason: say(book.atoms.get(key)!) }); };
  const is = (atom: Atom) => `${atom.phrase} (${atom.text})`;
  // "from ‹0› to ‹1›": the two ends of what the words before them name.
  for (const m of text.matchAll(/‹(\d+)› to ‹(\d+)›/g)) {
    const [from, to] = [slots[Number(m[1])]!, slots[Number(m[2])]!];
    const names = named(text.slice(0, m.index).split(/[;:—]|\b(?:while|whereas|but)\b/i).at(-1)!);
    const want = names.rate?.length === 1 && /\bfrom $/.test(text.slice(0, m.index)) ? ["dcf.value.base", names.rate[0] === "higher" ? "dcf.value.waccHigher" : "dcf.value.waccLower"]
      : /\.value\.low$/.test(from) ? [from, from.replace(/low$/, "high")] : /\.value\.high$/.test(to) ? [to.replace(/high$/, "low"), to]
        : names.stat?.includes("low") && names.stat.includes("high") ? [null, null] : [from, to];
    for (const [i, key] of [from, to].entries()) {
      const atom = book.atoms.get(key);
      if (atom?.unit === "per-share" && key !== want[i]) add("block", key, () => `These two figures are not the ends of what the words before them name: this one is ${is(atom)}.`);
    }
  }
  for (const hit of text.matchAll(SLOT_MARK)) {
    const key = slots[Number(hit[1])]!;
    const atom = book.atoms.get(key);
    if (!atom) continue;
    const fact = traitsOf(key);
    const said = namesOf(text, hit.index, hit.index + hit[0].length, atom);
    // "The value on the peers' median P / E of ‹12.0x›": "of" belongs to the multiple, not to the value.
    const own = (names: Traits) => fact.measure?.[0] === "multiple" && names.method?.some((v) => fact.method!.includes(v));
    const wrong = said.map(({ names, traits }) => clashes(names, fact, own(names) ? traits.filter((t) => t !== "measure") : traits));
    // Two names that disagree with each other ("the median … is ‹0› at the lower quartile") settle nothing if one of them fits.
    const clear = wrong.flatMap((list, i) => list.filter((t) => !said.some(({ names, traits }, j) => j !== i && traits.includes(t) && names[t] && !wrong[j]!.includes(t))));
    // The words fit another fact that prints the same figure: the sentence reads true, whichever slot it used.
    const twin = book.e.atoms.filter((a) => a.key !== key && a.text === atom.text && a.unit === atom.unit).map((a) => traitsOf(a.key));
    if (clear.length && twin.some((other) => said.every(({ names }) => (Object.keys(names) as Trait[]).every((t) => names[t]!.some((v) => other[t]?.includes(v)))))) continue;
    const loose = clear.every((t) => t === "measure") && said.every(({ names }) => (names.measure ?? []).every((v) => MONEY.includes(v))) && !/llions$/.test(atom.unit);
    if (clear.length) add(loose ? "flag" : "block", key, () => `The words beside this figure name another ${[...new Set(clear)].map((t) => WORDS_FOR[t]).join(" and ")}: the slot is ${is(atom)}.`);
    else if (/\bindustrial\b[^‹]{0,40}$/i.test(text.slice(0, hit.index)) && key.startsWith("dcf.margin.") && book.atoms.has("dcf.financeArm.ebitdaShare")) {
      add("flag", key, () => `This margin is measured against consolidated revenue, not the industrial business's: it is ${is(atom)}.`);
    } else if (atom.unit !== "date" && unsaid(s, earlier, atom, hit.index, book)) add("flag", key, () => `The sentence does not say which figure this is: it is ${is(atom)}.`);
  }
  // "Growth was ‹0› for ‹1›", "For ‹1›, revenue": a company figure is for its own period. "‹2› on ‹3›": a price is at a close.
  for (const m of text.matchAll(/(?<=(?:‹(\d+)› )?)\b(for|over|in|on|at) ‹(\d+)›/gi)) {
    const date = slots[Number(m[3])]!;
    const covers = /^(?:for|over|in)$/i.test(m[2]!) && (m[1] ? slots[Number(m[1])]!.startsWith("company.") : slots.some((k) => k.startsWith("company.") && k !== "company.period"));
    if (date.startsWith("market.") && book.atoms.get(date)?.unit === "date" && covers) add("block", date, (atom) => `This date is ${is(atom)}, not the period the company's figures cover.`);
    if (date !== "market.close" && book.atoms.get(date)?.unit === "date" && m[1] && slots[Number(m[1])] === "market.price") add("block", date, (atom) => `This date is ${is(atom)}, not the close the price is from.`);
  }
  // "The share price as of ‹the reported period›", "the closing date is ‹...›": a price is from a close.
  for (const m of text.matchAll(/\b(?:price|quote|clos(?:e|ing)(?: date| price)?)\b([^‹;,]*?)\b(?:as of|on|at|of|is|was|in) ‹(\d+)›/gi)) {
    const date = slots[Number(m[2])]!;
    if (date !== "market.close" && book.atoms.get(date)?.unit === "date" && !/\b(?:revenue|sales|EBITDA|growth|margins?|income|period|months|earnings)\b/i.test(m[1]!) && !(date !== "company.period" && /\bpeers?\b|\bearlier\b/i.test(text.slice(Math.max(0, m.index - 25), m.index) + m[1]))) add("block", date, (atom) => `This date is ${is(atom)}, not the close the price is from.`);
  }
  return found;
}

/** Whether the sentence, or the one before it, leaves out what tells this fact from the others like it. */
function unsaid({ text, slots }: Reading, earlier: Reading | null, atom: Atom, at: number, book: Book): boolean {
  const said = named(text);
  const fact = traitsOf(atom.key);
  const after = text.slice(at).replace(/^‹\d+›/, "");
  const measure = fact.measure?.[0];
  const rivals = book.e.atoms.filter((a) => a.key !== atom.key && a.unit === atom.unit && traitsOf(a.key).measure?.[0] === measure);
  // Nothing else in the evidence measures it, or it would be read as the reported figure and that one prints the same.
  if (measure && said.measure?.includes(measure) && (!rivals.length || (fact.time?.[0] === "first" && rivals.some((a) => a.key.startsWith("company.") && a.text === atom.text)))) return false;
  // "Free cash flow rises from ‹0› to ‹1›": the first year to the final one.
  if ([...text.matchAll(/\bfrom ‹(\d+)› to ‹(\d+)›/g)].some((m) => at > m.index && at < m.index + m[0].length && slots[Number(m[1])]!.endsWith(".first") && slots[Number(m[2])] === slots[Number(m[1])]!.replace(/first$/, "final")) && said.measure?.includes(measure!)) return false;
  // The multiple or source this figure would be read as: the last one named before it or the first one after it.
  const beside = (t: Trait) => {
    const mentions = NAMES.filter(([trait]) => trait === t).flatMap(([, value, pattern]) => [...text.matchAll(new RegExp(pattern, "gi"))].map((m) => ({ value, at: m.index })));
    const before = mentions.filter((m) => m.at < at).sort((a, b) => b.at - a.at);
    const next = mentions.filter((m) => m.at > at).sort((a, b) => a.at - b.at);
    const near = [...before.filter((m) => m.at === before[0]!.at), ...next.filter((m) => m.at === next[0]!.at)].map((m) => m.value);
    return near.length ? near : named(earlier?.text ?? "")[t] ?? [];
  };
  const other = (t: Trait) => !!fact[t]?.length && !fact[t]!.some((v) => beside(t).includes(v));
  const paired = /^ to ‹|^ and ‹/.test(after) || /‹\d+› (?:to|and) $/.test(text.slice(0, at));
  if (["first", "final", "average", "compound"].includes(fact.time?.[0] ?? "") && !fact.time!.some((v) => said.time?.includes(v)) && !/\bopening\b|\bfinal\b|\bfade|\bend(?:s|ed|ing)?\b/i.test(text)) return true;
  if (!paired && fact.case && ["downside", "upside"].includes(fact.case[0]!) && !said.case?.includes(fact.case[0]!)) return true;
  if (fact.rate && fact.rate[0] !== "none" && !said.rate?.length && !new RegExp(RATE, "i").test(text)) return true;
  // "Free cash flow rises from ‹0›": what rises is what the figure measures.
  const from = /([^;:—,()]*)\bfrom (?:(?!\bfrom\b)[^;:—()])*$/i.exec(text.slice(0, at));
  if (from && /\b(?:from|to)(?: (?:a|an|the|about|around))? $/i.test(text.slice(0, at)) && !/\b(?:rateHigher|rateLower)\b/.test(from[1]!) && !new RegExp(RATE, "i").test(from[1]!) && clashes(named(from[1]!), fact, ["measure"]).length) return true;
  // A multiple is read as the peers' unless the words are about deals, so a deal's or a buyout's figure must say so.
  const source = fact.source?.[0] ?? "";
  return other("method") || (source === "peers" ? other("source") && beside("source").includes("deals") : ["deals", "lbo"].includes(source) && other("source"));
}

/** "A median of ‹33› gives a range of ‹36› to ‹35›": the quartiles give the range. */
export function medianRange({ text, slots }: Reading): Finding<FigureRule>[] {
  const isMedian = (i: string) => /\.median$/.test(slots[Number(i)] ?? "") && !/\.value\./.test(slots[Number(i)]!);
  const isEnd = (i: string) => /\.value\.(?:low|high)$/.test(slots[Number(i)] ?? "");
  const gives = [...text.matchAll(/‹(\d+)›[^‹;]{0,40}\b(?:gives?|implies|yields?|puts?|produces?)\b[^‹;]{0,50}‹(\d+)›/gi)].some((m) => isMedian(m[1]!) && isEnd(m[2]!));
  const follows = [...text.matchAll(/‹(\d+)›[^‹;]{0,40}\b(?:follows?|comes?|derives?|results?|range)\b[^‹;]{0,20}\bfrom\b[^‹;]{0,50}‹(\d+)›/gi)].some((m) => isEnd(m[1]!) && isMedian(m[2]!));
  // "The peers' median EV / EBITDA gives a range from ‹low› to ‹high›": one statistic named, two others printed.
  const ends = [...text.matchAll(/\bmedians?\b([^‹;]{0,60}\b(?:gives?|implies|yields?|means|produces?|sets?)\b[^‹;]{0,30}\brange\b[^‹;]{0,20})‹(\d+)› (?:to|and) ‹(\d+)›/gi)].find((m) => !/quartile/i.test(m[1]!) && isEnd(m[2]!) && isEnd(m[3]!));
  if (ends) return [{ level: "block", rule: "median-range", reason: "These two figures are the values at the quartiles, not at the median: a median gives one value.", keys: [slots[Number(ends[2])]!, slots[Number(ends[3])]!] }];
  return gives || follows ? [{ level: "flag", rule: "median-range", reason: "A median gives one value; the lower and upper quartiles give the range.", keys: slots.filter((k) => /\.median$|\.value\.(?:low|high)$/.test(k)) }] : [];
}

const UP = String.raw`ris(?:es?|ing)|rose|climb(?:s|ed|ing)?|grow(?:s|ing)?|grew|increas(?:es?|ed|ing)|jump(?:s|ed|ing)?|recover(?:s|ed|ing)?|accelerat(?:es?|ed|ing)|rebound(?:s|ed|ing)?|expand(?:s|ed|ing)?|up`;
const DOWN = String.raw`eas(?:es?|ed|ing)|falls?|fell|falling|slip(?:s|ped|ping)?|slid(?:es?|ing)?|fad(?:es?|ed|ing)|drop(?:s|ped|ping)?|declin(?:es?|ed|ing)|decelerat(?:es?|ed|ing)|slow(?:s|ed|ing)?|compress(?:es|ed|ing)?|shrinks?|shrank|down`;
/** Words between the ends of one move: a second verb would start another. */
const ALONG = String.raw`(?:(?:(?!\b(?:and|then|before|while|but)\b)[^‹;:.]){0,40} )?`;
const MOVE = new RegExp(String.raw`\b(?:(${UP})|(${DOWN}))(?: \w+ly)? from ${ALONG}‹(\d+)› ${ALONG}to ${ALONG}‹(\d+)›`, "gi");

/** "Rises from ‹0› to ‹1›": both ends are slots, so the figures settle the direction. */
export function moves({ text, slots }: Reading, book: Book): Finding<FigureRule>[] {
  return [...text.matchAll(MOVE)].flatMap((m): Finding<FigureRule>[] => {
    const [from, to] = [m[3]!, m[4]!].map((i) => book.atoms.get(slots[Number(i)]!));
    if (!isFigure(from) || !isFigure(to) || from.unit !== to.unit || (m[1] ? to.shown > from.shown : to.shown < from.shown)) return [];
    if (/\b(?:not|never|no longer|cannot)\b[^‹]*$|n['’]t\b[^‹]*$/i.test(text.slice(0, m.index))) return [];
    return [{ level: to.shown === from.shown ? "flag" : "block", rule: "reversed", reason: `"${m[1] ?? m[2]}" is not what the figures show: ${from.phrase} is ${from.text} and ${to.phrase} is ${to.text}.`, keys: [from.key, to.key] }];
  });
}

// ── Comparisons ─────────────────────────────────────────────────────────────

type Dir = "above" | "below" | "inside" | "outside" | "level" | "near" | "far";
type Size = "close" | "wide" | null;
type Verdict = "yes" | "no" | "loose";

/** What a verb of rank must be followed by to be one: "beats the price", never "a clear view". */
const RANKED = String.raw`(?= (?:‹|the\b|its\b|every\b|all\b|both\b|each\b|any\b|most\b))`;
const DIRECTIONS: [Dir, RegExp][] = [
  ["above", new RegExp(String.raw`\b(?:beats?|overshoots?|clears|(?<!\b(?:is|are|was|be|it|makes?|made|quite|becomes?) )clear)\b${RANKED}|\b(?:implies|gives|offers|shows?|yields?|means|is) an? (?:\w+ )?gains? (?:over|on|from)\b`, "gi")],
  ["below", new RegExp(String.raw`\bundershoots?\b${RANKED}`, "gi")],
  ["inside", /\bbracketed by\b/gi],
  ["below", /\b(?:is|are|was|were) dwarfed by\b|\bpales? (?:beside|next to|against)\b/gi],
  ["near", /\bin line with\b|\bclose to\b(?!\s+\w+ing\b)|\bnear(?: to)?(?= (?:‹|the\b|its\b))/gi],
  ["level", /\blevel with\b|\bon par with\b|\bthe same as\b|\bequal to\b|\bequals\b|\bmatch(?:es)?\b(?= (?:‹|the\b|its\b|what\b|impliedBy\b))/gi],
  ["far", /\bfar from\b|\ba long way from\b/gi],
  ["above", /\b(?:higher|greater|larger|bigger|faster|richer|dearer|pricier|costlier) than\b|\b(?:more (?:expensive(?:ly)?|dearly|richly)|less cheap(?:ly)?) than\b|\bmore than(?= (?:‹|the (?:share )?price\b))|\bexceed(?:s|ed|ing)?\b|\bahead of\b|\b(?:at|carries|commands) a (?:[\w-]+ ){0,2}premium (?:to|over)\b|\bpremium (?:to|over)(?= the DCF)|\b(?:outpac|eclips|surpass|outstrip|dwarf|top)(?:es|s|ed|ped)(?= (?:‹|the\b|its\b|every\b|all\b))|\babove\b|\bover(?= ‹)/gi],
  ["below", /\b(?:lower|smaller|slower|cheaper|less) than\b|\b(?:more (?:cheaply|modestly)|less (?:expensive(?:ly)?|dear(?:ly)?|costly|richly)) than\b|\bshort of\b(?!\s+\w+ing\b)|\bat a (?:[\w-]+ ){0,2}discount to\b|\bbeneath\b|\bbelow\b|\bunder(?= (?:‹|the (?:share )?price\b))|(?<=\b(?:just|well|far|slightly|comfortably|still) )under\b|\b(?:trail|lag)s?(?= (?:‹|the\b|its\b|both\b|every\b|all\b))/gi],
  ["outside", /\boutside\b/gi],
  ["inside", /\binside\b|\bwithin\b|\b(?:is|sits|lies|falls|trades) between\b/gi],
];
const CLOSE_BEFORE = /\b(?:just|slightly|marginally|fractionally|barely|narrowly|a little|a touch|a hair)\s*$/i;
const WIDE_BEFORE = /\b(?:well|far|much|substantially|significantly|considerably|sharply|comfortably|way|vastly|greatly|massively|dramatically)\s*$/i;
const CLOSE_AFTER = /\bby (?:a (?:hair|whisker|sliver|touch|little|narrow margin|small margin))\b|\bis (?:tiny|slight|negligible|small)\b/i;
const WIDE_AFTER = /\bby (?:a (?:wide|large|huge|big|long) (?:margin|way)|far)\b|\bis (?:huge|vast|enormous)\b/i;

/** Words that may stand between a figure and "above" without changing whose figure it is. */
const BETWEEN = /(?:[\s,]|\b(?:is|are|was|were|be|sits?|stands?|trades?|lies|falls?|remains?|stays?|comes?|came|runs?|still|also|even|therefore|however|already|now|currently|only|just|well|far|slightly|much|clearly|comfortably|substantially|significantly|considerably|sharply|marginally|fractionally|barely|narrowly|materially|modestly|vastly|greatly|not|never|no longer|does|do|did|per share|a little|a touch|a hair|itself|again|both|all|each|at the close|too|nevertheless|and|but|yet|or)\b)+$/i;
const SPLIT = /[;:—]|,?\s\b(?:while|whereas|but(?! one\b)|although|though|because|since|so that|even as|which means|suggesting|leaving|putting|meaning)\b|,\s(?=(?:and |yet |so |which |with |as |the |it |a |an )(?!‹))/gi;
/** Words that turn the claim after them round, or doubt it: "it is not true that ‹0› is below ‹1›", "‹0› is hardly below ‹1›". */
const DENIES = /\b(?:not (?:true|right|correct|accurate|fair|the case|so|clear|convinced|enough|call|say|describe|think|believe|agree|accept|see|expect)|untrue|false(?:ly)?|wrong(?:ly)?|incorrect(?:ly)?|inaccurate|misleading|mistaken?|myth|doubt\w*|den(?:y|ies|ied|ying)|disputes?d?|reject\w*|rebuts?|refutes?|disagrees?|unlikely|hardly|scarcely|rarely|seldom)\b/i;
/** Words anywhere in a sentence under which a narrower claim is not a weaker one, so code changes nothing in it. */
const NOT_PLAIN = /\b(?:not|never|no|nor|neither|none|nothing|nobody|cannot|without|instead|rather|unlike|only|unless|until|if|whether|except|before|barely|hardly|scarcely|rarely|seldom|few|little|less|every|all|any|each|both|most|how|too|so|as|very|more|than|say|says|said|call|calls|called|claims?|claimed|argu\w+|suppos\w+|think|believe\w*|expect\w*|imagin\w+|pretend\w*|suggest\w*|would|could|should|might|may|must|question\w*|reject\w*|disagree\w*|untrue|false\w*|wrong\w*|incorrect\w*|inaccurate|misleading|mistak\w+|error|myth|doubt\w*|den(?:y|ies|ied|ying)|disput\w+|rebut\w*|refut\w+|unlikely|exaggerat\w+|overstat\w+)\b|n['’]t\b|\?/i;
/** What joins the names of figures in a plain statement, beside the words the evidence itself uses for them. */
const JOINS = new Set(("a an the its their our and at of on in for to by with per is are was were be sits sit stands stand trades trade lies comes gives give yields implies implied imply impliedBy still also now currently today " +
  "above below higher lower greater smaller faster slower ahead short beneath under over well far just slightly marginally fractionally narrowly comfortably substantially significantly considerably sharply vastly greatly massively dramatically way touch hair " +
  "share stock market price value range year yearly annual rate level figure company base upside downside case forecast first final last latest trailing LTM recent twelve months").toLowerCase().split(" "));
/**
 * Whether a sentence only sets figures beside each other. Listing the words that deny or doubt a claim never ends ("it is
 * a misconception that", "we are skeptical that", "the evidence contradicts the view that"), and a narrower claim under
 * one of them is a different claim. So a sentence is changed only where every word of it is a figure's name or joins two.
 */
function plainlySets(text: string, book: Book): boolean {
  const words = (x: string) => x.toLowerCase().replace(/['’]s?\b/g, "").split(/[^\p{L}]+/u).filter(Boolean);
  const names = new Set([...[...book.atoms.values()].flatMap((a) => words(plain(a.phrase))), ...words(`${book.issuer?.company ?? ""} ${book.issuer?.ticker ?? ""}`)]);
  return words(text.replace(SLOT_MARK, " ")).every((w) => w !== "that" && (JOINS.has(w) || names.has(w)));
}
/** The condition every implied rate carries (SLOT_WRITER_SYSTEM): it doubts nothing, so a size word after it can still be taken out. */
const HELD = /^With (?:the|all|every) other assumptions? held, |,? in every forecast year\b/g;
/** A clause that supposes or asks claims nothing. */
const SUPPOSES = /\b(?:whether|if|unless|until|would|could|should|must|might|may|needs?|has to|have to|for the price to|to (?:get|move|rise|fall|come|stay|remain|reach|hold|push|run|beat|clear|exceed|top))\b/i;
/** Words after a compared figure that begin a claim of their own. */
const ANOTHER_CLAIM = /\b(?:almost|nearly|about|roughly|exactly|just|well|far|under|over|close|near|level|equal|is|are|was|were|has|have|gives?|implies|assumes|leaves?|sits?|stands?|makes?|suggests?|means)\b/i;
const PRONOUN = /\b(?:it|this|that|these|those|they|them|both|which|either|neither)\s*$/i;

interface Side {
  atoms: NumberAtom[];
  /** Two slots or a named range: the ends of a range. */
  range?: boolean;
  /** Sure of what it names: a slot, the price, or a name that fits one fact. */
  sure: boolean;
  count?: Count;
  slotted?: boolean;
}
/** "Every", "both", "all but one", "three of": whether so many of the set on the claimed side bears it out. */
interface Count {
  label: string;
  holds: (on: number, of: number) => boolean;
  exception?: string;
  /** Where the words do not say whose set it is, the sets they could mean instead. */
  readings?: [string, string?][][];
}

/** Figures a sentence can compare: not a year count, a sample size or the cap above which a multiple is left out. */
export const isFigure = (a: Atom | null | undefined): a is NumberAtom => !!a && !["date", "years", "count"].includes(a.unit) && !a.key.endsWith("meaningfulCap");
/** Every figure a relation concerns; for a group claim, those of each comparison it counts. */
export const concerns = (r: Relation, book: Book) => new Set([...r.atoms, r.subject, ...r.reference, ...(r.group?.members ?? []).flatMap((key) => book.relations.get(key)?.atoms ?? [])]);
/** Whether a relation sets these two figures against each other. A group does only where one of the comparisons it counts does: "the price is above all five" says nothing of one of the five against another. */
const sets = (r: Relation, a: string, b: string, book: Book): boolean => r.group ? r.group.members.some((key) => { const m = book.relations.get(key); return !!m && sets(m, a, b, book); })
  : r.kind === "compare" || r.kind === "range" ? (r.subject === a && r.reference.includes(b)) || (r.subject === b && r.reference.includes(a)) : r.atoms.includes(a) && r.atoms.includes(b);
const numberAtoms = (book: Book) => book.e.atoms.filter(isFigure);
const alike = (a: NumberAtom, b: NumberAtom) => a.unit === b.unit && a.measure === b.measure;
const unsafe = (a: NumberAtom) => a.unit === "per-share" && a.shown <= 0;

/** Facts a phrase names. "The DCF" alone is its base case; "the peers' EV / EBITDA value" is the median's. */
function resolve(words: string, book: Book, like?: NumberAtom): { atoms: NumberAtom[]; sure: boolean } | null {
  const names = named(words);
  if (/\b(?:stock|shares|share price|price|quote)\b|\bthe market\W*$/i.test(words) && !names.source && !names.case && !names.method) {
    const price = numberAtoms(book).find((a) => a.key === "market.price");
    return price && (!like || like.unit === "per-share") ? { atoms: [price], sure: true } : null;
  }
  const traits = Object.keys(names) as Trait[];
  if (!traits.some((t) => t !== "measure" && t !== "stat")) return null;
  const said = (t: Trait) => !!names[t]?.length;
  const fits = numberAtoms(book).filter((a) => {
    if (/^(?:lbo|deals)\./.test(a.key) && !names.source?.some((v) => a.key.startsWith(v))) return false;
    if (like ? !alike(a, like) && !(a.unit === like.unit && a.unit === "per-share") : a.unit !== "per-share") return false;
    const fact = traitsOf(a.key);
    if (traits.some((t) => (t !== "measure" || !like || like.unit !== "per-share") && !(fact[t] ?? []).some((v) => names[t]!.includes(v)))) return false;
    if (fact.rate && fact.rate[0] !== "none" && !said("rate")) return false;
    if (a.key.startsWith("dcf.value.") && !said("case") && fact.case![0] !== "base") return false;
    return !(fact.stat?.length && !said("stat") && fact.stat[0] !== "median");
  });
  return fits.length ? { atoms: fits, sure: fits.length === 1 && (!fits[0]!.key.startsWith("dcf.value.") || said("case")) } : null;
}

const VALUES = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];
const COUNTS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const QUANTIFIER = /^\s*(?:(all but one)(?: of)?|(all|every|each|both|any)(?: of)?|(none|no|neither)(?: of)?|(most)(?: of)?|(one|two|three|four|five|six) of)\b\s*(?:the |its |their )?(?:(two|three|four|five|six|seven|eight)\b)?/i;

/** "Every peer median value": the words that name a set these checks know. "Every earnings-based value" is some other set. */
const SET = /^\s*(?:(?:the|its|their|these|those|of|per|two|three|four|five|peers?['’]?|deals?['’]?|DCF|precedents?|transactions?|trading|comparables?|cases?|scenarios?|values?|valuations?|medians?|share|(?:quartile)?ranges?|bands?|multiples?|central|benchmarks?|sponsorPrices?|and|or)\b[\s,]*)*/i;
const SET_NOUN = /\b(?:peers|comparables|cases?|scenarios?|values?|valuations?|medians?|share|(?:quartile)?ranges?|bands?|multiples?|benchmarks?|sponsorPrices?)['’]?[\s,]*(?:(?:and|or)\b[\s,]*)?$/i;

/** The set a quantifier counts over: atoms, or pairs of range ends. */
function family(words: string, book: Book): { label: string; members: [string, string?][]; readings?: [string, string?][][] } | null {
  const has = (key: string) => book.atoms.has(key);
  const ranges = (area: string) => VALUES.map((m): [string, string] => [`${area}.${m}.value.low`, `${area}.${m}.value.high`]).filter(([a, b]) => has(a) && has(b));
  const medians = VALUES.map((m): [string] => [`peers.${m}.value.median`]).filter(([k]) => has(k));
  const cases: [string][] = ["downside", "base", "upside"].map((c): [string] => [`dcf.value.${c}`]).filter(([k]) => has(k));
  const names = named(words);
  if (names.method || names.measure?.some((m) => m === "margin" || m === "growth")) return null;
  if (/\b(?:ranges?|bands?|quartileRange)\b/i.test(words)) {
    const of = (source: string) => !names.source || names.source.includes(source);
    const dcf: [string, string][] = of("dcf") && cases.length ? [["dcf.value.downside", "dcf.value.upside"]] : [];
    return {
      label: names.source ? `${names.source.join(" and ")} ranges` : "ranges", members: [...dcf, ...(of("peers") ? ranges("peers") : []), ...(of("deals") ? ranges("deals") : [])],
      ...(names.source ? {} : { readings: [ranges("peers"), ranges("deals")].filter((set) => set.length > 1) }),
    };
  }
  if (/\bcentral\b|\bbenchmarks?\b/i.test(words)) return { label: "central values", members: [["dcf.value.base"], ...medians] };
  if (names.source && names.source.length > 1) return null;
  if (names.source?.includes("peers") || (names.stat?.includes("median") && !names.source)) return { label: "peer medians", members: medians };
  if (/\bDCF\b|\bcases?\b|\bscenarios?\b/i.test(words)) return { label: "DCF cases", members: cases };
  if (names.measure?.includes("sponsor")) return { label: "sponsor prices", members: [["lbo.sponsorPrice.demanding"], ["lbo.sponsorPrice.minimum"]] };
  return null;
}

/** Whether `a` stands where the words say it does against `b`, or against the range `b` to `c`. */
function place(a: NumberAtom, b: NumberAtom, c: NumberAtom | undefined, dir: Dir, size: Size): Verdict {
  if (c) {
    const [low, high] = b.shown <= c.shown ? [b, c] : [c, b];
    const inside = a.shown >= low.shown && a.shown <= high.shown;
    if (dir === "inside" || dir === "outside") return inside === (dir === "inside") ? "yes" : "no";
    if (dir === "above" || dir === "below") return inside ? "no" : place(a, dir === "above" ? high : low, undefined, dir, size);
    return "loose";
  }
  if (a.key === b.key) return dir === "level" || dir === "near" ? "yes" : "no";
  const relation = relate(a, b);
  if (!relation) return "loose";
  const gap = relation.direction === "level" ? "close" : relation.size;
  // A gap's size is its share of the reference, and the evidence may make the comparison from the other side: "the DCF
  // is well below the price" is as true as "the price is well above the DCF", whichever of the two is over a quarter.
  const back = relate(b, a)?.size;
  const sized = (want: "close" | "wide"): Verdict => (gap === want || (gap === "clear" && back === want) ? "yes" : gap === "clear" || gap === null ? "loose" : "no");
  if (dir === "level") return relation.direction === "level" ? "yes" : gap === "close" ? "loose" : "no";
  if (dir === "near") return sized("close");
  if (dir === "far") return sized("wide");
  if (dir === "inside" || dir === "outside") return "loose";
  return relation.direction !== dir ? "no" : size ? sized(size) : "yes";
}

const flip = (v: Verdict): Verdict => (v === "yes" ? "no" : v === "no" ? "yes" : "loose");
const worst = (all: Verdict[]): Verdict => (all.includes("no") ? "no" : all.includes("loose") ? "loose" : "yes");

/** Reads every comparison in a sentence. `earlier` is the sentence before it, which a pronoun may point to. */
export function comparisons(s: Reading, earlier: Reading | null, book: Book, used: Set<string>): Finding<FigureRule>[] {
  if (/\?\s*$/.test(s.text)) return [];
  const found: Finding<FigureRule>[] = [];
  const add = (level: Level, rule: FigureRule, reason: string, keys: string[] = [], narrow?: Finding["narrow"]) => {
    if (found.some((f) => f.level === level && f.rule === rule && f.reason === reason)) return;
    if (narrow && found.some((f) => f.narrow?.at === narrow!.at)) narrow = undefined;
    found.push({ level, rule, reason, keys: [...new Set(keys)].slice(0, 6), ...(narrow ? { narrow } : {}) });
  };
  const atomAt = (i: string): NumberAtom | null => { const a = book.atoms.get(s.slots[Number(i)]!); return isFigure(a) ? a : null; };
  const price = numberAtoms(book).find((a) => a.key === "market.price");
  // An aside, in brackets or ", with a range of ‹1› to ‹2›,", is read on its own, and the sentence as if it were not there.
  const ASIDE = /\([^()]*\)|, with [^,;:()]*‹\d+›[^,;:()]*(?=,)/g;
  const parts = (text: string) => [text.replace(ASIDE, (inside) => " ".repeat(inside.length)), ...[...text.matchAll(ASIDE)].map((m) => " ".repeat(m.index + 1) + m[0].slice(1).replace(/\)$/, ""))];
  for (const text of parts(s.text)) readClauses(text);
  // "The share price (‹0›) is above": a figure alone in brackets is the one just named, not an aside. So the sentence is
  // read once more with those brackets open, past a figure of another unit ("at the target (‹20%›) of ‹1›"). The second
  // reading only adds findings: what the sentence as written settles, it cannot unsettle.
  for (const text of parts(s.text.replace(/\(((?:at )?‹\d+›(?: (?:a|per) share)?)\)/g, " $1 "))) readClauses(text, true);
  return found;

  function readClauses(text: string, opened = false) {
    let subject: Side | null = null;
    let start = 0;
    for (const cut of [...text.matchAll(SPLIT), null]) {
      const clause = text.slice(start, cut ? cut.index : undefined);
      const base = start;
      if (cut) start = cut.index + cut[0].length;
      const phrases = DIRECTIONS.flatMap(([dir, pattern]) => [...clause.matchAll(pattern)].map((m) => ({ dir, at: m.index, end: m.index + m[0].length, words: m[0].trim() })))
        .sort((a, b) => a.at - b.at || b.end - a.end).filter((p, i, all) => !all.slice(0, i).some((q) => p.at < q.end && q.at < p.end));
      let from = 0;
      for (const [i, p] of phrases.entries()) {
        const lead = clause.slice(from, p.at);
        const next = phrases[i + 1];
        // Up to the next phrase, less that phrase's own subject ("... and the upside value of ‹2› is above").
        let tail = clause.slice(p.end, next?.at);
        from = next?.at ?? clause.length;
        const joint = next ? Math.max(...[",", " and", " or"].map((w) => tail.lastIndexOf(w))) : -1;
        if (joint >= 0) {
          if (tail.slice(joint).replace(BETWEEN, "").trim()) from = p.end + joint;
          tail = tail.slice(0, joint);
        }
        // "Over ‹5 years›" is a period, not a comparison.
        const operand = /^\s*‹(\d+)›/.exec(clause.slice(p.end));
        if (operand && !atomAt(operand[1]!)) continue;
        if (SUPPOSES.test(clause.slice(0, p.at)) || /^[^‹]*‹\d+›,?[^‹,]*\b(?:would|could|might|may)\b/i.test(clause.slice(p.end))) {
          // "We would not call ‹0› well below ‹1›" supposes nothing: it says the comparison is wrong.
          const sides = /\bnot\b/i.test(clause.slice(0, p.at)) || DENIES.test(clause.slice(0, p.at)) ? [lead, tail].map((words) => [...words.matchAll(SLOT_MARK)].map((m) => atomAt(m[1]!)).filter(isFigure)) : [];
          if (sides.length && sides.every((x) => x.length)) denied(p.words, sides.flat());
          continue;
        }
        const rest = text.slice(base + p.end);
        const last = opened ? [...lead.matchAll(SLOT_MARK)].map((m) => atomAt(m[1]!)).filter(isFigure).at(-1) : undefined;
        const first = (last && readRight(tail, rest, last, opened)) ?? readRight(tail, rest, null);
        const empty = !lead.replace(BETWEEN, "").trim();
        let left: Side | null = empty ? subject : readLeft(lead, first?.atoms[0] ?? null);
        let right = (left && readRight(tail, rest, left.atoms[0]!, opened)) ?? first;
        if (left?.sure || !empty) subject = left?.sure ? left : null;
        // "Caterpillar trades above ‹1›", "every peer median puts it below": the other side is the price.
        if (!left && !empty && right?.atoms[0]!.unit === "per-share" && price && !PRONOUN.test(lead.replace(BETWEEN, "")) && !Object.keys(named(lead)).length) left = { atoms: [price], sure: false };
        if (!right && left?.count && price) right = { atoms: [price], sure: false };
        weigh(p, lead, tail, left, right, base + p.at);
      }
    }
  }

  /** Whether the words before a comparison are the company itself: "Apple trades", "the shares are". */
  function isIssuer(words: string): boolean {
    const mine = new Set(`${book.issuer?.company ?? ""} ${book.issuer?.ticker ?? ""} the shares stock company`.toLowerCase().split(/[^\p{L}\d&]+/u).filter(Boolean));
    const said = words.replace(BETWEEN, "").toLowerCase().replace(/['’]s\b/g, "").split(/[^\p{L}\d&]+/u).filter(Boolean);
    return said.length > 0 && said.every((w) => mine.has(w));
  }

  /** The figure just before the phrase; with `like`, the nearest one it could be compared with. */
  function readLeft(lead: string, like: NumberAtom | null): Side | null {
    // "‹1› to ‹2› on EV / EBITDA is above": the words after a figure say what it is, and the figure stays the subject.
    const bare = lead.replace(BETWEEN, "").replace(/›\s(?:on|at|for|in|under)\s(?:[\w'’-]+ ?){1,5}$/i, "›");
    if (/‹[^,]*,\s(?:all|both)\b[^‹]*$/i.test(lead)) {
      const atoms = [...lead.matchAll(SLOT_MARK)].map((m) => atomAt(m[1]!)).filter(isFigure).filter((a) => a.unit === (like?.unit ?? "per-share") && a.key !== "market.price");
      if (atoms.length > 1) return { atoms, sure: atoms.length === 2, slotted: true };
    }
    const quantified = /(?:^|\b(?:and|that|as)\s)\s*((?:every|all|each|most|no|none|neither)\b.*)$/i.exec(bare);
    // "Every standalone method": a set these checks do not know settles nothing.
    if (quantified) return readCount(quantified[1]!, "", true);
    if (PRONOUN.test(bare)) return null;
    // "A range of ‹1› to ‹2› starts below the price": only that end is placed.
    const edge = /(?: that| which)? (?:(starts?|begins?|opens?)|(?:ends?|tops? out|stops?|finish(?:es)?))$/i.exec(bare);
    const pieces = bare.split(/‹(\d+)›/);
    const after = pieces.at(-1)!;
    if (pieces.length > 1 && !Object.keys(named(after)).length && !/\b(?:gives?|implies|means|asks|makes?|has|puts?)\b/i.test(after)) {
      const near = pieces.filter((_, i) => i % 2).reverse().map(atomAt).filter(isFigure);
      const atom = like ? near.find((a) => a.unit === like.unit) ?? near[0] : near[0];
      if (!atom) return null;
      // "The base DCF and the peer value of ‹1› are above": both figures are claimed.
      // "Sponsor prices of ‹1› to ‹2› are below": both ends are.
      const range = /‹(\d+)› to ‹(\d+)›$/.exec(edge ? bare.slice(0, edge.index) : bare);
      if (range && !/\b(?:moves?|rises?|falls?|goes|climbs?|slips?|widens?|slows?|fades?|grows?|steps?|takes?|\w+ing)\b[^‹]*\bfrom $/i.test(bare.slice(0, range.index))) { const ends = [range[1]!, range[2]!].map(atomAt).filter(isFigure); if (ends.length === 2 && ends[0]!.unit === ends[1]!.unit) return edge ? { atoms: [ends[edge[1] ? 0 : 1]!], sure: true, slotted: true } : { atoms: ends, range: true, sure: true, slotted: true }; }
      const pair = /^(.*)\band\b[^‹]*‹\d+›[^‹]*$/i.exec(bare);
      const other = pair && /\b(?:are|were|sit|stand|lie|both)\b/i.test(lead.slice(bare.length)) ? readLeft(pair[1]!, like) : null;
      return other ? { atoms: [atom, ...other.atoms], sure: other.sure } : { atoms: [atom], sure: true, slotted: true };
    }
    const words = bare.split(/[‹›,]|\b(?:and|that|from|to|with|than|versus|against|as|puts?|gives?|leaves?|makes?|shows?|means?)\b/i).filter((x) => x.trim());
    // "The base-case DCF puts value above": the value is the DCF's.
    return resolve(/^\s*(?:the )?value\s*$/i.test(words.at(-1) ?? "") ? words.at(-2) ?? "" : words.at(-1) ?? "", book, like ?? undefined);
  }

  /** `whole`: the words are a subject, so nothing may be left over ("every peer range except ..."). */
  function readCount(text: string, rest: string, whole = false): Side | null {
    const q = QUANTIFIER.exec(text);
    if (!q) return null;
    const [, butOne, , none, most, some, number] = q;
    const said = /^\s*both/i.test(q[0]) ? 2 : COUNTS[(number ?? "").toLowerCase()];
    const after = text.slice(q[0].length).split("‹")[0]!;
    const phrase = SET.exec(after)![0];
    const over = after.slice(phrase.length);
    let set: ReturnType<typeof family> = SET_NOUN.test(phrase) && !(whole ? /\w/ : /^(?:except|excluding|other than|apart from|save|bar)\b/i).test(over) ? family(phrase, book) : null;
    if (set && said && said !== set.members.length) {
      // "Both quartile ranges: ‹1› to ‹2› on ... and ‹3› to ‹4› on ...": the ranges it goes on to give.
      const given = [...rest.matchAll(/‹(\d+)› to ‹(\d+)›/g)].map((m): [string, string] => [s.slots[Number(m[1])]!, s.slots[Number(m[2])]!]);
      set = given.length === said ? { label: "ranges given", members: given } : null;
    }
    const atoms = set?.members.flat().map((k) => book.atoms.get(k!)).filter(isFigure) ?? [];
    if (!set || !atoms.length) return null;
    const holds: Count["holds"] = butOne ? (on, n) => on === n - 1 : none ? (on) => on === 0 : most ? (on, n) => on > n / 2 : some ? (on) => on === (COUNTS[some.toLowerCase()] ?? 1) : (on, n) => on === n;
    return { atoms, range: set.members[0]!.length === 2, sure: true, count: { label: set.label, holds, ...(set.readings ? { readings: set.readings } : {}), ...(butOne ? { exception: rest } : {}) } };
  }

  /** The figure or figures just after the phrase. `past`: a figure of another unit may stand before the one compared. */
  function readRight(tail: string, rest: string, like: NumberAtom | null, past = false): Side | null {
    const count = like && like.unit !== "per-share" ? null : readCount(tail, rest);
    if (count) return count;
    const taken: NumberAtom[] = [];
    let range = false;
    let label = "";
    for (const piece of tail.split(/(,|\band\b|\bor\b|\bto\b)/i)) {
      if (/^(?:,|and|or|to)$/i.test(piece.trim())) { if (/to/i.test(piece) && taken.length === 1) range = true; continue; }
      const marks = [...piece.matchAll(SLOT_MARK)];
      const slot = (past && marks.find((m) => atomAt(m[1]!)?.unit === like?.unit && !ANOTHER_CLAIM.test(piece.slice(marks[0]!.index, m.index)))) || marks[0];
      if (taken.length && ANOTHER_CLAIM.test(slot ? piece.slice(0, slot.index) : piece)) break;
      if (!slot) { label += piece; continue; }
      // "Below ‹1›, returning toward the average of ‹2›": what follows the comma is not compared.
      if (taken.length && /^\s*(?!(?:opening|trailing)\b)\w+ing\b/i.test(piece)) break;
      const atom = atomAt(slot[1]!);
      if (!atom || (like && atom.unit !== like.unit) || (taken.length && atom.unit !== taken[0]!.unit)) continue;
      // The price named before the first figure is the operand: "below the price, at ‹2›".
      if (!taken.length && atom.key !== "market.price" && resolve(label, book)?.atoms[0]?.key === "market.price") break;
      taken.push(atom);
    }
    if (taken.length) return { atoms: taken, range: range && taken.length === 2, sure: true, slotted: true };
    const cases = ["dcf.value.downside", "dcf.value.upside"].map((k) => book.atoms.get(k)).filter(isFigure);
    // "Bracketed by the downside and upside cases".
    if (cases.length === 2 && /^\s*(?:the |its )?(?:DCF )?(?:downside(?: case)? and (?:the )?upside|upside(?: case)? and (?:the )?downside)\b/i.test(tail) && !/\b(?:growth|margins?|IRR|returns?)\b/i.test(tail)) return { atoms: cases, range: true, sure: true };
    const words = tail.split(/[‹;]|,|\b(?:and|which|that|as|at|by|when|even)\b/i)[0]!;
    if (!words.trim() || QUANTIFIER.test(words) || /^\s*(?:it|this|that|them|these|those|both|either|neither)\b/i.test(words)) return null;
    if (/\b(?:ranges?|bands?|quartileRange)\b/i.test(words)) {
      const { source, method } = named(words);
      const ends = source?.includes("dcf") && !method ? ["dcf.value.downside", "dcf.value.upside"] : method?.length === 1 && source?.length === 1 ? ["low", "high"].map((x) => `${source[0]}.${method[0]}.value.${x}`) : [];
      const atoms = ends.map((k) => book.atoms.get(k)).filter(isFigure);
      return atoms.length === 2 ? { atoms, range: true, sure: true } : null;
    }
    return resolve(words, book, like ?? undefined);
  }

  function denied(words: string, all: NumberAtom[]) {
    add("flag", "comparison", `The sentence denies or doubts "${words}": check it against the figures, ${all.slice(0, 5).map((x) => `${x.phrase} is ${x.text}`).join("; ")}.`, all.map((x) => x.key));
  }

  function weigh(p: { dir: Dir; words: string; at: number }, lead: string, tail: string, left: Side | null, right: Side | null, at: number) {
    // "The tension is between ‹0› and ‹1›" places nothing.
    if (/between$/i.test(p.words) && !left?.sure) return;
    const near = lead.replace(/\b(?:not|never|no longer|also|still|even|now)\s*$/i, "");
    const size: Size = CLOSE_BEFORE.test(near) || CLOSE_AFTER.test(tail) ? "close" : WIDE_BEFORE.test(near) || WIDE_AFTER.test(tail) ? "wide" : null;
    if (p.dir === "level" && /\b(?:almost|nearly|roughly|about|virtually|practically|broadly)\s*$/i.test(lead)) p = { ...p, dir: "near" };
    const negated = /\b(?:not|never|no longer|cannot|neither|nor)\b[^‹]*$|n['’]t\b[^‹]*$/i.test(lead);
    const claim = `"${p.words}"`;
    const phrase = (x: NumberAtom) => `${x.phrase} (${x.text})`;
    if (!left || !right || (!(left.slotted && right.slotted) && right.atoms.length === 1 && right.atoms[0]!.key === left.atoms[0]!.key)) {
      const known = left?.sure ? left : right;
      if (!known || (p.dir === "inside" && !right) || (/^\s*‹/.test(tail) && !right)) return;
      // Nothing to compare with is an idiom, unless a slot is one side of it or the price is set against a pronoun.
      if (known.slotted || (known === left && known.sure && QUANTIFIER.test(tail)) || (known === left && /^\s*(?:it|that|this|them|both)\b/i.test(tail)) || (known === right && known.sure && PRONOUN.test(lead.replace(BETWEEN, "")))) pointsBack(p.dir, size, negated, known, known === right, claim, at);
      return;
    }
    const [a, b] = [left.atoms[0]!, right.atoms[0]!];
    const all = [...left.atoms, ...right.atoms];
    // "It is not true that ‹0› is below ‹1›": the words that turn it round stand before it in its clause.
    if (DENIES.test(s.text.slice(at - p.at, at))) return denied(p.words, all);
    const keys = all.map((x) => x.key);
    const sure = left.sure && right.sure;
    if (all.some((x) => x.unit !== a.unit)) {
      if (left.slotted && right.slotted) add("flag", "unlike-figures", `${claim} sets ${phrase(a)} against ${phrase(b)}: they are different measures.`, keys);
      return;
    }
    // The share price written out is as sure as its slot.
    const exact = (side: Side) => !!side.slotted || (side.sure && side.atoms[0]!.key === "market.price");
    const low = all.find(unsafe);
    if (low && p.dir !== "inside" && p.dir !== "outside") return add(exact(left) && exact(right) ? "block" : "flag", "nonpositive-value", `${low.text} is ${low.phrase}, a value per share at or below zero: no comparison with it means anything.`, [low.key]);
    if (a.key !== b.key && !relate(a, b)) {
      const across = alike(a, b) && a.basis !== b.basis;
      return add(across && left.slotted && right.slotted ? "block" : "flag", across ? "across-bases" : "unlike-figures", across ? `${phrase(a)} and ${phrase(b)} are on different bases and are never compared.` : `The evidence does not compare ${phrase(a)} with ${phrase(b)}.`, keys);
    }
    // "Between ‹1› and ‹2›".
    if ((p.dir === "inside" || p.dir === "outside") && right.slotted && right.atoms.length === 2) right = { ...right, range: true };
    if (/between$/i.test(p.words) && !right.slotted) return loose();
    if (p.dir === "inside" && right.atoms.length === 1) {
      // "Inside the peers' EV / EBIT band": the multiple's range, not its median.
      const ends = right.slotted ? [] : ["low", "high"].map((x) => book.atoms.get(b.key.replace(/\.median$/, `.${x}`))).filter(isFigure);
      if (ends.length !== 2 || !/\.value\.median$/.test(b.key)) return add("flag", "comparison", `${claim} needs a range with two ends; ${phrase(b)} is one figure.`, keys);
      right = { atoms: ends, range: true, sure: right.sure };
    }
    const members = (side: Side): [NumberAtom, NumberAtom?][] => (side.range ? side.atoms.flatMap((x, i, list): [NumberAtom, NumberAtom?][] => (i % 2 ? [] : [[x, list[i + 1]]])) : side.atoms.map((x): [NumberAtom] => [x]));
    const counted = right.count ?? left.count;
    if (counted) {
      const one = right.count ? a : b;
      const against = members(right.count ? right : left);
      // "Every median is below the price" is the price above every median.
      const dir = right.count ? p.dir : p.dir === "above" ? "below" : p.dir === "below" ? "above" : p.dir;
      const each = against.map(([x, y]) => place(one, x, y, dir, size));
      const off = against.filter((_, i) => each[i] === "no").map(([x]) => x);
      let holds = counted.holds(against.length - off.length, against.length);
      if (holds && counted.exception && off.length === 1) {
        const named_ = [...counted.exception.matchAll(SLOT_MARK)].map((m) => atomAt(m[1]!)?.key);
        holds = named_.length ? named_.includes(off[0]!.key) : !clashes(named(counted.exception.replace(/^[^,—:(]*/, "")), traitsOf(off[0]!.key), ["case", "method"]).length;
      }
      // "Every quartile range", after a sentence about the peers: true of the peers' ranges, so a reader settles whose.
      const reads = (counted.readings ?? []).some((set) => {
        const pairs = set.map((keys) => keys.map((k) => book.atoms.get(k!)).filter(isFigure));
        return !negated && counted.holds(pairs.filter(([x, y]) => place(one, x!, y, dir, size) === "yes").length, pairs.length);
      });
      if (holds === negated) return add(sure && !reads ? "block" : "flag", "comparison", `The figures do not bear out this count: of the ${against.length} ${counted.label}, ${phrase(one)} is ${dir} ${against.length - off.length}${off.length ? `, and not ${off.map(phrase).join(" or ")}` : ""}.`, [one.key, ...off.map((x) => x.key)]);
      if (each.includes("loose") || (size && negated)) return loose();
      beside(one, against.flat().filter(isFigure));
      return remember();
    }
    // "A range of ‹1› to ‹2›, just below the price": the end nearer the price is the one that is just below it.
    const opposite = p.dir === "above" ? "below" : p.dir === "below" ? "above" : p.dir;
    const each = left.range && right.atoms.length === 1 ? [place(b, left.atoms[0]!, left.atoms[1], opposite, size)] : left.atoms.flatMap((x) => members(right).map(([y, z]) => place(x, y, z, p.dir, size)));
    // A name that fits several facts settles nothing unless they agree.
    const open = [left, right].some((side) => !side.slotted && !side.range && !side.sure && side.atoms.length > 1) && new Set(each).size > 1;
    const verdict = open ? "loose" : !negated ? worst(each) : size && worst(each) === "yes" ? "loose" : flip(worst(each));
    if (verdict === "loose") {
      const bare = s.text.replace(HELD, "");
      // Only the size word goes too far: without it the figures bear the sentence out.
      const word = size && !negated && !open && left.slotted && right.slotted && !NOT_PLAIN.test(bare) && plainlySets(bare, book) && (CLOSE_BEFORE.exec(near) ?? WIDE_BEFORE.exec(near));
      const plainly = word && left.atoms.every((x) => members(right!).every(([y, z]) => place(x, y, z, p.dir, null) === "yes"));
      return loose(plainly ? { words: word[0].trim(), at: at - lead.length + word.index } : undefined);
    }
    if (verdict === "no") {
      const turned = ["above", "below"].includes(p.dir) && left.atoms.some((x) => members(right).some(([y, z]) => place(x, y, z, p.dir, null) === "no"));
      // "Comes near": how near is a matter of judgement.
      return add((sure && !/^near/i.test(p.words)) || contradicted(lead, left, right, each) ? "block" : "flag", turned ? "reversed" : "comparison", `"${`${size ? lead.replace(/^.*\s(?=\S+\s*$)/, "") : ""}${p.words}`.trim()}" is not what the figures show: ${all.map((x) => `${x.phrase} is ${x.text}`).join("; ")}.`, keys);
    }
    remember();
    beside(a, right.atoms);
    if (left.slotted && right.slotted && !right.range && !book.e.relations.some((r) => keys.every((k) => r.atoms.includes(k)) || (r.subject === a.key && r.reference.includes(b.key)) || (r.subject === b.key && r.reference.includes(a.key)))) {
      add("flag", "comparison", `True as figures, but not a comparison the evidence makes: ${phrase(a)} against ${phrase(b)}.`, keys);
    }

    /**
     * "Apple trades more cheaply than its peers on every multiple [R34]": the names alone fit several facts, but the one
     * relation cited is about the share price and all of them, and every one of them says the opposite.
     */
    function contradicted(words: string, one: Side, others: Side, all: Verdict[]): boolean {
      const cited = s.cites.map((k) => book.relations.get(k)).filter((r): r is Relation => !!r);
      if (cited.length !== 1 || !["above", "below"].includes(p.dir) || size || !all.every((v) => v === "no") || one.atoms.length !== 1) return false;
      const own = concerns(cited[0]!, book);
      return cited[0]!.subject === one.atoms[0]!.key && others.atoms.every((x) => own.has(x.key)) && (one.sure || isIssuer(words));
    }
    function loose(narrow?: Finding["narrow"]) { add("flag", "comparison", `${claim} is not settled by the figures, or not sized as the evidence sizes it: ${all.slice(0, 5).map((x) => `${x.phrase} is ${x.text}`).join("; ")}.`, keys, narrow); }
    /** Whether a relation cited with the comparison is about its two sides. */
    function beside(one: NumberAtom, others: NumberAtom[]) {
      const cited = sure ? s.cites.map((k) => book.relations.get(k)).filter((r): r is Relation => !!r) : [];
      const about = (r: Relation) => others.some((x) => sets(r, one.key, x.key, book));
      if (!cited.length || cited.some(about)) return;
      // Two figures written out, and the evidence has the relation that is about them: the citation names another one.
      const own = left!.slotted && right!.slotted && others.length === 1 ? book.e.relations.find((r) => r.kind === "compare" && about(r)) : undefined;
      add(own ? "block" : "flag", "citation", `The relation cited here is not about ${phrase(one)} against ${others.slice(0, 2).map(phrase).join(" or ")}.${own ? " Cite the relation whose two figures these are." : ""}`, [...cited.map((r) => r.key), one.key, ...others.map((x) => x.key)]);
    }
    /** The relations this comparison states, whose caveats the memo must then carry. */
    function remember() {
      if (!sure) return;
      for (const r of book.e.relations) {
        const mine = r.kind === "compare" ? r.atoms.every((k) => keys.includes(k)) : r.kind === "range" && right!.range && r.subject === a.key && r.reference.every((k) => keys.includes(k));
        if (mine) used.add(r.key);
      }
    }
  }

  /** One side is a pronoun or left out. A relation cited beside it decides; else every figure it could mean must agree. */
  function pointsBack(dir: Dir, size: Size, negated: boolean, known: Side, onLeft: boolean, claim: string, at: number) {
    const compare = (x: NumberAtom) => worst(known.atoms.map((k) => (onLeft ? place(x, k, undefined, dir, size) : place(k, x, undefined, dir, size))));
    const usable = (keys: string[]) => [...new Set(keys)].map((k) => book.atoms.get(k)).filter((a): a is NumberAtom => isFigure(a) && known.atoms.every((k) => k.key !== a.key && relate(a, k) !== null));
    const cited = s.cites.map((k) => book.relations.get(k)).filter((r) => r?.kind === "compare" && known.atoms.some((a) => r.atoms.includes(a.key)));
    // A pronoun points back: to the figure it follows (", which is below"), else to those already given in the sentence,
    // else to those of the sentence before.
    const follows = /‹(\d+)›,? ?$/.exec(s.text.slice(0, at).replace(BETWEEN, "").replace(/,? (?:which|that)$/, ""));
    const given = usable([...(follows && !/ to $/.test(s.text.slice(0, follows.index)) ? [follows] : s.text.slice(0, at).matchAll(SLOT_MARK))].map((m) => s.slots[Number(m[1])]!));
    // "The share price is above ... It is also below ...": the subject carries over.
    const carried = onLeft && /^(?:the |its )?(?:(?:share|stock|market|current|closing) )*(?:price|quote|shares|stock)\b/i.test(earlier?.text ?? "") ? usable(["market.price"]) : [];
    const quoted = (text = "") => (/\b(?:price|quote)\b/i.test(text) ? ["market.price"] : []);
    const nearby = cited.length ? usable(cited.flatMap((r) => r!.atoms)) : given.length ? given : carried.length ? carried : usable([...(earlier?.slots ?? []), ...quoted(s.text.slice(0, at)), ...quoted(earlier?.text)]);
    const verdicts = nearby.map(compare).map((v) => (negated ? flip(v) : v));
    if (verdicts.length && verdicts.every((v) => v === "yes")) return;
    add("flag", "comparison", `${claim} has one side the words do not name: check it against ${known.atoms.map((k) => `${k.phrase} (${k.text})`).join(" and ")}.`, [...known.atoms, ...nearby].map((a) => a.key));
  }
}

/** Whether every value a method gives is at or above the price ("supports" it), below it, or neither. */
export function support(words: string, book: Book): "all" | "none" | "mixed" | null {
  const price = book.atoms.get("market.price");
  const set = family(words, book) ?? (/\bDCF\b|\bcash flows?\b/i.test(words) ? { members: [["dcf.value.base"]] as [string][] } : null);
  if (!price || price.unit === "date" || !set?.members.length) return null;
  const on = set.members.map(([k]) => book.atoms.get(k)).filter((a): a is NumberAtom => isFigure(a) && !unsafe(a)).map((a) => a.shown >= price.shown);
  return on.every(Boolean) ? "all" : on.some(Boolean) ? "mixed" : "none";
}

// ── Headlines and headings ──────────────────────────────────────────────────

const PLACED = String.raw`(?:is|sits?|stands?|trades?|lies|runs?|towers?|remains?|stays?|priced|well|far|just)`;
const TITLE_WAYS: [Dir, RegExp][] = [
  ["above", new RegExp(String.raw`\b(?:clear|beat|outprice|outrun|outstrip|outpace|exceed|surpass|overshoot|eclipse)(?:e?s|e?d)?\b|\btop(?:s|ped)\b(?! out\b)|\b(?:above|ahead of|(?:higher|richer) than)\b|(?<!\bfor (?:(?:far|much|even) )?)\bmore than\b|(?<=\b${PLACED} )(?:over|past|beyond)\b|\b(?:dear|expensive|rich|costly|pricey) (?:beside|against|next to|versus|relative to|on)\b`, "gi")],
  ["below", new RegExp(String.raw`\b(?:trail|lag|undercut|undershoot)s?\b(?: behind\b)?|\b(?:below|beneath|short of|behind|(?:lower|cheaper) than)\b|(?<!\bfor (?:(?:far|much|even) )?)\bless than\b|\bunder\b(?= (?:the|its|every|all|most|even|each|both|peers?|DCF)\b)|\b(?:cheap|inexpensive) (?:beside|against|next to|versus|relative to|on)\b`, "gi")],
  ["near", /\bmatch(?:es)?\b|\bin line with\b|\bclose to\b|\bnear\b|\b(?:level|on par) with\b/gi],
  ["inside", /\binside\b|\bwithin\b/gi], ["outside", /\boutside\b/gi],
  ["far", /\bbetween\b|\breach(?:es)?\b/gi],
];
const TITLE_SPLIT = /[;:—,]|\b(?:but|while|whereas|yet|though|although|because|so)\b/i;
/** What a noun phrase in a title names. The last one before the verb is its subject, the first one after it the object. */
const TITLE_NAMES: [("price" | "dcf" | "peers" | "deals" | "lbo" | "other"), RegExp][] = [
  ["lbo", /\bsponsorPrices?\b/gi], ["deals", /\b(?:deals?|precedents?|transactions?)\b/gi],
  ["peers", /\b(?:peers?['’]? )?(?:earningsMultiples?|ev(?:Ebitda|Ebit|Revenue)|priceEarnings)(?: (?:multiples?|medians?|values?|ranges?))*\b|\b(?:peers?|comparables)\b(?:['’]? (?:multiples?|medians?|values?|ranges?|sets?|groups?))*|\bmultiples?\b/gi],
  ["dcf", /\b(?:(?:base|upside|downside)(?:[- ]case)? )?(?:DCF|cash[- ]flows?)\b(?: (?:values?|forecasts?|model|cases?|ranges?|view))*|\b(?:base|upside|downside)(?: cases?)?\b/gi],
  ["price", /\b(?:price|quote|shares|stock|impliedBy)\b/gi],
  ["other", /\b(?:margins?|growth|revenue|sales|earnings|income|profits?|EBITDA|EBIT|spending|capital|debt|leverage|rate|WACC|returns?|tax|terminalValue|perpetuityGrowth|average|record|pace|cash)\b/gi],
];
type TitleSide = { is: "price" | "other"; sure: boolean } | { is: "set"; sure: boolean; most: boolean; members: [NumberAtom, NumberAtom?][] };

/**
 * The relations that bear on what a headline names, the closest first: it cites none, so its reader is given them. On a
 * margin or growth it names, those between the sides it names; else those that place the share price.
 */
export function bearing(text: string, book: Book, most = 5): string[] {
  const names = named(text);
  const has = (pattern: RegExp) => pattern.test(text);
  const sides: [boolean, RegExp][] = [
    [has(/\b(?:price|quote|market|shares|stock)\b|\bimpliedBy\b/i), /^(?:market\.|dcf\.implied\.)/],
    [has(/\b(?:base|forecasts?|DCF|cash[- ]flows?|model\w*|assum\w+|upside|downside)\b/i), /^dcf\.(?:margin|growth|value)\./],
    [has(/\b(?:latest|current|today['’]s|trailing|recent|last twelve months|LTM|now)\b/i), /^company\./],
    [has(/\b(?:history|historical|record|average|past)\b/i), /^history\./],
    ...(["peers", "deals", "lbo"] as const).map((area): [boolean, RegExp] => [!!names.source?.includes(area) || (area === "peers" && !!names.method && !names.source), new RegExp(`^${area}\\.`)]),
  ];
  const about: string[] = names.measure?.filter((m) => m === "margin" || m === "growth") ?? [];
  const ranked = book.e.relations.filter((r) => r.kind === "compare" || r.kind === "range").flatMap((r) => {
    const ends = [r.subject, r.reference[0]!];
    const own = about.includes(traitsOf(r.subject).measure?.[0] ?? "");
    const placed = r.subject === "market.price" && (!about.length || ends[1] === "dcf.value.base");
    const hits = ends.filter((key) => sides.some(([said, area]) => said && area.test(key))).length;
    if (!(own ? hits : placed && hits === 2)) return [];
    const method = names.method && ends[1]!.startsWith("peers.") ? (names.method.some((m) => ends[1]!.includes(`.${m}.`)) ? 1 : -1) : 0;
    return [{ key: r.key, rank: hits * 2 + (own ? 2 : 0) + method + (ends.some((key) => /\.(?:base|final|median)$/.test(key)) ? 1 : 0) }];
  });
  return ranked.sort((x, y) => y.rank - x.rank).slice(0, most).map((x) => x.key);
}

/**
 * A headline or heading has no slot and no citation, so `comparisons` has little to hold on to: this reads which side of
 * the DCF, the peers or the buyout prices it puts the share price on. "The DCF" is the base case and "peers" their
 * medians. What the figures contradict blocks, for only the writer can turn a headline round. In a headline
 * (`strict`), a comparison this cannot confirm is flagged. Null: it compares nothing, has slots of its own, or is a
 * heading this cannot read, which is left to `comparisons`.
 */
export function titleComparisons({ text: whole }: Reading, book: Book, issuer: { ticker: string; company: string } | undefined, strict: boolean): Finding<FigureRule>[] | null {
  if (/‹|\?\s*$/.test(whole)) return null;
  const text = whole.replace(/\bsales multiples?\b/gi, "evRevenue multiples").replace(/\b(earnings|profit) (multiples?)\b/gi, (_, _e, m: string) => (/s$/i.test(m) ? "earningsMultiples" : "earningsMultiple"))
    .replace(/\bpeer earnings (?=(?:values?|ranges?|medians?)\b)/gi, "peer earningsMultiples ").replace(/\bEBITDA (?=(?:multiples?|values?)\b)/g, "evEbitda ")
    // "A falling-margin DCF": what the DCF is like, not another measure.
    .replace(/\b[a-z]+-(?:margin|growth|revenue|earnings)\b/g, "modest");
  const price = numberAtoms(book).find((a) => a.key === "market.price");
  const names = new Set(`${issuer?.company ?? ""} ${issuer?.ticker ?? ""}`.toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean));
  const found: Finding<FigureRule>[] = [];
  let subject: TitleSide | null = null;
  let last: { dir: Dir; words: string; subject: TitleSide | null } | null = null;
  let read = 0;
  let open = false;

  for (const clause of text.split(TITLE_SPLIT)) {
    const ways = TITLE_WAYS.flatMap(([dir, pattern]) => [...clause.matchAll(pattern)].map((m) => ({ dir, at: m.index, end: m.index + m[0].length, words: m[0] }))).sort((a, b) => a.at - b.at);
    // "Matches peer multiples but not its own cash-flow forecast": the verb carries over.
    const but = /^\s*not\s+(?!only\b)/i.exec(clause);
    if (!ways.length && but && last) judge(last, "not", clause.slice(but[0].length), last.subject);
    let from = 0;
    for (const [i, way] of ways.entries()) {
      const next = ways[i + 1]?.at ?? clause.length;
      const lead = clause.slice(from, way.at);
      const tail = clause.slice(way.end, next);
      const joint = i + 1 < ways.length ? tail.lastIndexOf(" and ") : -1;
      from = joint >= 0 ? way.end + joint + 5 : next;
      const own = lead.replace(/\b(?:looks?|seems?|even|and|priced|valued|trading)\b/gi, " ").replace(BETWEEN, "").trim();
      if (own) subject = side(own, true);
      last = { ...way, subject };
      judge(way, lead, joint >= 0 ? tail.slice(0, joint) : tail, subject);
    }
  }
  return read && !(open && !strict && !found.length) ? found : null;

  function judge(way: { dir: Dir; words: string }, lead: string, tail: string, left: TitleSide | null) {
    read++;
    const pronoun = /^\s*(?:it|them)\b/i.test(tail) && left?.is === "set" && /\b(?:price|quote|shares|stock|impliedBy)\b/i.test(text);
    // "Above every DCF case and rests on peer multiples": only what goes on naming things is compared.
    const listed = tail.split(/\b(?:that|which|whose)\b/i)[0]!.split(/\band\b/i).filter((words, i) => !i || !/^\s*(?!(?:its|peers|deals|multiples|medians|values|precedents|sponsorPrices|earningsMultiples|priceEarnings)\b)\w+s\b/.test(words));
    const parts = pronoun ? [{ is: "price", sure: true } as TitleSide] : listed.map((words) => side(words, false));
    const unsure = () => {
      open = true;
      const reason = `"${way.words}": a headline cites nothing, and code cannot confirm this comparison. Check it against the relations.`;
      // "Growth near its opening pace" gives no side to be wrong about.
      const vague = way.dir === "far" ? left?.is !== "price" && !/^reach/i.test(way.words) : !["above", "below"].includes(way.dir) && ![left, ...parts].some((x) => x?.is === "price");
      if (strict && !vague && !found.some((f) => f.reason === reason)) found.push({ level: "flag", rule: "comparison", reason, keys: [...(price ? [price.key] : []), ...bearing(text, book)] });
    };
    if (/^between$/i.test(way.words)) {
      const [one, two] = parts;
      const stands = (x: TitleSide | null | undefined, dir: Dir) => !!price && x?.is === "set" && x.sure && x.members.every(([a, b]) => !unsafe(a) && place(price, a, b, dir, null) === "yes");
      if (!(left?.is === "price" && left.sure && parts.length === 2 && ((stands(one, "above") && stands(two, "below")) || (stands(one, "below") && stands(two, "above"))))) unsure();
      return;
    }
    if (!price || way.dir === "far" || /\b(?:whether|or|only(?! (?:just|slightly))|nearly|almost|if|unless|until|once|would|could|might|may|must|some|one|two|three|partly)\b/i.test(`${lead} ${listed.join(" ")}`) || /\bwhether\b/i.test(whole)) return unsure();
    const negated = /\b(?:not|never|no longer|cannot|no)\b|n['’]t\b/i.test(lead);
    const before = lead.replace(/\b(?:not|never|also|still|even|now)\s*$/i, "");
    const size: Size = CLOSE_BEFORE.test(before) ? "close" : WIDE_BEFORE.test(before) ? "wide" : null;
    for (const right of parts) {
      const set = left?.is === "set" ? left : right?.is === "set" ? right : null;
      const other = set === left ? right : left;
      if (!set || other?.is !== "price" || !set.sure || !other.sure || (negated && set.members.length > 1) || set.members.flat().some((a) => a && unsafe(a))) return unsure();
      const dir = set === right ? way.dir : way.dir === "above" ? "below" : way.dir === "below" ? "above" : way.dir;
      const each = set.members.map(([a, b]) => place(price, a, b, dir, size)).map((v) => (negated ? flip(v) : v));
      if (each.every((v) => v === "yes") || (set.most && each.filter((v) => v === "yes").length > each.length / 2)) continue;
      const wrong = ["above", "below"].includes(dir) && set.members.every(([a, b]) => place(price, a, b, dir, null) === (negated ? "yes" : "no") && relate(price, a)?.direction !== "level");
      const shown = [price, ...set.members.flat().filter(isFigure)];
      const figures = shown.slice(0, 7).map((x) => `${x.phrase} is ${x.text}`).join("; ");
      // "The DCF sits above it": the price, or what was named before it.
      if (wrong && !pronoun) found.push({ level: "block", rule: "reversed", reason: `"${way.words}" is not what the figures show: ${figures}. Say which side the price is on, or name the figure it holds for.`, keys: shown.map((x) => x.key).slice(0, 6) });
      else found.push({ level: "flag", rule: "comparison", reason: `"${way.words}" does not hold for every figure it could mean, or is not sized as the evidence sizes it: ${figures}.`, keys: shown.map((x) => x.key).slice(0, 6) });
    }
  }

  function side(words: string, before: boolean): TitleSide | null {
    const hits = TITLE_NAMES.flatMap(([is, pattern]) => [...words.matchAll(pattern)].map((m) => ({ is, at: m.index, end: m.index + m[0].length }))).sort((a, b) => a.at - b.at || b.end - a.end);
    const hit = before ? hits.at(-1) : hits[0];
    // The company itself is its shares. With no issuer given, a capitalised name is taken for it.
    if (!hit) return before && (names.size ? words.toLowerCase().replace(/['’]s?\b/g, "").split(/[^\p{L}\d]+/u).filter(Boolean).every((w) => names.has(w) || /^(?:the|a|an|at|itself)$/.test(w)) : /^(?:[A-Z][\w&.'’-]*\s*){1,4}$/.test(words)) ? { is: "price", sure: true } : null;
    if (hit.is === "other") return { is: "other", sure: true };
    // "Its DCF growth" is not its DCF: only words that leave the name as it is may follow.
    const sure = before ? !/\w/.test(words.slice(hit.end)) : /^['’]?\s*(?:$|(?:on|at|by|alone|today|that|which|for|even|and|with|as|in)\b)/i.test(words.slice(hit.end));
    if (hit.is === "price") return { is: "price", sure };
    const traits = named(words);
    const get = (key: string) => { const a = book.atoms.get(key); return isFigure(a) ? a : null; };
    const pairs = (keys: [string, string?][]): [NumberAtom, NumberAtom?][] => keys.flatMap(([a, b]) => { const [x, y] = [get(a), b ? get(b) : null]; return x && (!b || y) ? [[x, y ?? undefined] as [NumberAtom, NumberAtom?]] : []; });
    const ranged = /\b(?:ranges?|bands?|quartileRange|quartiles?)\b/i.test(words);
    let keys: [string, string?][];
    if (hit.is === "dcf") {
      const rate = traits.rate?.[0];
      keys = rate ? [[rate === "higher" ? "dcf.value.waccHigher" : "dcf.value.waccLower"]] : ranged ? [["dcf.value.downside", "dcf.value.upside"]]
        : /\b(?:every|all|each|any|whole|cases)\b/i.test(words) && !traits.case ? [["dcf.value.downside"], ["dcf.value.base"], ["dcf.value.upside"]] : (traits.case ?? ["base"]).map((c) => [`dcf.value.${c}`]);
    } else if (hit.is === "lbo") keys = [["lbo.sponsorPrice.demanding"], ["lbo.sponsorPrice.minimum"]];
    else {
      const methods = /\bearningsMultiples\b/.test(words) ? ["evEbitda", "evEbit", "priceEarnings"] : /\bearningsMultiple\b/.test(words) ? ["priceEarnings"] : traits.method ?? VALUES;
      keys = methods.map((m) => (ranged || hit.is === "deals" ? [`${hit.is}.${m}.value.low`, `${hit.is}.${m}.value.high`] : [`peers.${m}.value.median`]));
    }
    const members = pairs(keys);
    return members.length ? { is: "set", sure, most: /\bmost\b/i.test(words), members } : null;
  }
}
