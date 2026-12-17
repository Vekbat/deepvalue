// =============================================================================
// THE AI FILING READER: THE TEXT, AND WHAT CODE FINDS IN IT (plan Q1)
// What the reader sends a model and checks its quotes against, and the evidence code derives from the same text without
// any model: every US dollar amount (a table's stated scale applied, split markup joined, full-width digits read), every
// amount in another currency, which amounts are material against the saved enterprise value (alone or summed with the
// amounts next to them), the cover page and signature block no quote may rest on, and fixed vocabularies for completion,
// pending language and the kind of figure an amount is. The model may never reach a better outcome than this evidence
// supports (filingReader.ts decide). Pure: no network, key or model here.
// =============================================================================

/** Typographic quotes, dashes and spacing are read alike; nothing else is forgiven. */
export function normalized(text: string) {
  return text.normalize("NFKC").replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u2033]/g, "\"")
    .replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
}

/** Inline formatting is removed outright, so a figure or word split by markup reads whole ("$1<span>2</span> billion"). */
const INLINE = /<\/?(?:span|font|b|i|u|em|strong|sup|sub|small|a|ix:(?!header\b)[a-z]+)\b[^>]*>/gi;
const NAMED: Readonly<Record<string, string>> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", rsquo: "'", lsquo: "'", rdquo: "\"", ldquo: "\"", ndash: "-", mdash: "-",
  dollar: "$", euro: "\u20ac", pound: "\u00a3", yen: "\u00a5", cent: "\u00a2", hellip: "...", sect: "\u00a7", middot: "\u00b7", bull: "\u2022",
  reg: "\u00ae", trade: "\u2122", copy: "\u00a9", shy: "", zwj: "", zwnj: "",
};
/**
 * A document's text as the reader sends and checks it: comments, styles, scripts and the hidden XBRL header removed,
 * inline formatting removed without a space, other markup read as a space, entities decoded (currency signs included),
 * zero-width characters dropped, Unicode compatibility forms folded (NFKC: "＄１２" is "$12"), quotes and dashes
 * normalized and spacing collapsed. Angle brackets become single guillemets, so no document can close the prompt's
 * <document> wrapper or spell a tokenizer's special token.
 */
export function readerText(body: string): string {
  return normalized(body.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(style|script|ix:header)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(INLINE, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);?/gi, (_, n: string) => {
      const value = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
      return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : " ";
    })
    .replace(/&([a-z]+);/gi, (entity, name: string) => NAMED[name.toLowerCase()] ?? entity)
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, ""))
    .replace(/</g, "\u2039").replace(/>/g, "\u203a");
}

// --- Amounts ----------------------------------------------------------------------------------------------------------

const SCALES: Readonly<Record<string, number>> = { thousand: 1e3, thousands: 1e3, k: 1e3, million: 1e6, millions: 1e6, mil: 1e6, mm: 1e6,
  mn: 1e6, m: 1e6, billion: 1e9, billions: 1e9, bn: 1e9, b: 1e9, trillion: 1e12, tn: 1e12, t: 1e12, "000": 1e3, "000s": 1e3, "000's": 1e3 };
const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const SCALE_WORD = String.raw`(?:[\s-]?(thousand|million|billion|trillion|mil|mm|mn|bn|tn|[kmbt])(?![a-z]))?`;
/** A US dollar figure: "$", "US$", "U.S. $" or "USD" before it; never a "$" another currency's letters prefix ("C$", "HK$"). */
const DOLLARS = new RegExp(String.raw`(?:\bUS\s?\$|\bU\.S\.\s?\$|(?<![A-Za-z$])\$|\bUSD\s?)\s?` + NUMBER + SCALE_WORD, "gi");
const WORDS = new RegExp(String.raw`\b` + NUMBER + String.raw`[\s-](thousand|million|billion|trillion)\s(?:U\.S\.\s|US\s)?dollars\b`, "gi");
const PER_SHARE = /^\s*(?:per|a|each)\s+(?:(?:diluted|basic|common|ordinary|class [a-z]|depositary|preferred)\s+)?(?:share|unit|ADS|note)\b/i;
/** A table's or a column's stated scale: "(in millions)", "($ in thousands)", "(dollars in millions, except per share)", "($000)". */
const SCALE_MARKER = /\bin\s+(thousands|millions|billions)\b|\b(thousands|millions|billions)\s+of\s+(?:U\.?S\.?\s+)?dollars\b|\(\s*(?:\$|USD)?\s*(?:in\s+)?(000s?|000's|mm)\s*\)|\b(000s|000's)\s+omitted\b/gi;

export interface Amount {
  /** Dollars as code reads the figure: a scale stated in a heading earlier in the same document is applied (the larger reading). */
  usd: number;
  /** The figure as written, without a heading's scale. */
  face: number;
  /** The heading's scale applied to it, or 1. */
  scale: number;
  /** A price per share or unit, never an amount of the event. */
  perShare: boolean;
  text: string;
  /** Where it is in the text scanned: [index, end). */
  index: number;
  end: number;
}

/** Each document's [start, end) in the text: the 8-K, then its exhibit. */
export type Span = readonly [number, number];

/**
 * Every US dollar amount written in the text, in order: "$1.2 billion", "US$500 million", "USD 75,000,000", "$1.5bn" and
 * "1.2 billion dollars" ("two million dollars", in words, is not read). A figure with no scale of its own after a heading
 * that states one in the same document ("(in millions)") is read at that scale; a price per share or unit never is.
 */
export function scanAmounts(text: string, documents: readonly Span[] = [[0, text.length]]): Amount[] {
  const markers = [...text.matchAll(SCALE_MARKER)].map(m => ({ index: m.index!, scale: SCALES[(m[1] ?? m[2] ?? m[3] ?? m[4]).toLowerCase()]! }));
  const scaleAt = (index: number) => {
    const doc = documents.find(([s, e]) => index >= s && index < e) ?? [0, text.length];
    return markers.filter(m => m.index >= doc[0] && m.index < index).at(-1)?.scale ?? 1;
  };
  const found: Amount[] = [];
  for (const pattern of [DOLLARS, WORDS]) {
    for (const m of text.matchAll(pattern)) {
      const whole = Number(m[1].replaceAll(",", "") + (m[2] ? "." + m[2] : ""));
      const own = m[3] ? SCALES[m[3].toLowerCase()] ?? 1 : 1;
      const index = m.index!, end = index + m[0].trimEnd().length;
      const perShare = PER_SHARE.test(text.slice(end, end + 40));
      const scale = !m[3] && !perShare && pattern === DOLLARS ? scaleAt(index) : 1;
      const face = whole * own;
      if (Number.isFinite(face) && face > 0) found.push({ usd: face * scale, face, scale, perShare, text: m[0].trim().slice(0, 80), index, end });
    }
  }
  return found.sort((a, b) => a.index - b.index || b.end - a.end)
    .filter((a, i, all) => i === 0 || a.index >= all[i - 1]!.end);
}

const ISO = "EUR|GBP|JPY|CAD|AUD|CHF|CNY|CNH|RMB|HKD|INR|KRW|SEK|NOK|DKK|BRL|MXN|ZAR|SGD|NZD|TWD|ILS|PLN|TRY|RUB|SAR|AED|CZK|HUF|IDR|THB|MYR|PHP|CLP|COP|ARS|PEN|KWD|QAR|EGP|NGN";
const CURRENCY_WORDS = String.raw`euros?|pounds sterling|sterling|yen|yuan|renminbi|swiss francs?|francs|kronor|krona|kroner|rupees?|reais|pesos|rand|zloty|shekels?|riyals?|dirhams?|(?:canadian|australian|new zealand|hong kong|singapore|taiwan|new taiwan) dollars`;
const FOREIGN = new RegExp([
  String.raw`[\u20ac\u00a3\u00a5\u20b9\u20a9\u20bd\u20ba\u20aa\u20ab\u20b1\u20a6\u20b4\u20a3]\s?\d`,
  String.raw`(?<![A-Za-z])(?:C|CA|CAD|A|AU|AUD|NZ|NZD|HK|HKD|S|SG|SGD|MX|MXN|Mex|R|NT|TW)\$\s?\d`,
  String.raw`\b(?:${ISO})\s?\d`,
  String.raw`\d(?:[\d,.]*)(?:\s?(?:thousand|million|billion|trillion|mn|bn|m|k))?\s?(?:${ISO})\b`,
  String.raw`\d(?:[\d,.]*)(?:\s(?:thousand|million|billion|trillion))?\s(?:${CURRENCY_WORDS})\b`,
].join("|"), "gi");
export interface Foreign { text: string; index: number }
/** Every amount in another currency: a currency sign, a prefixed dollar ("C$", "HK$"), an ISO code or a currency's name with a figure. */
export function scanForeign(text: string): Foreign[] {
  return [...text.matchAll(FOREIGN)].map(m => ({ text: text.slice(Math.max(0, m.index! - 10), m.index! + m[0].length + 20).trim().slice(0, 80), index: m.index! }));
}

/** Two amounts are the same figure within half a percent (rounding: "$1.25 billion" against "$1,250,000,000"). */
export const sameAmount = (a: number, b: number) => Math.abs(a - b) <= 0.005 * Math.max(a, b);

/**
 * What several amounts of one event come to: the figures summed (two tranches of notes are one financing), unless the
 * largest is the sum of two or more others (an aggregate stated with its parts), when it is the largest alone. Two equal
 * figures sum: a restated amount and two equal tranches cannot be told apart, and the larger reading is the safe one.
 */
export function total(values: readonly number[]): number {
  if (!values.length) return 0;
  const largest = Math.max(...values), rest = values.reduce((a, v) => a + v, 0) - largest;
  return values.length > 2 && sameAmount(largest, rest) ? largest : largest + rest;
}

/** Amounts closer than this many characters, in one document, are read as one passage's figures. */
export const GROUP_GAP = 150;
/**
 * The passages of related amounts: consecutive figures (not per share) in one document, each within GROUP_GAP characters
 * of the one before. Each amount maps to what its passage comes to (`total`).
 */
export function passageTotals(amounts: readonly Amount[], documents: readonly Span[]): Map<Amount, number> {
  const out = new Map<Amount, number>();
  const doc = (a: Amount) => documents.findIndex(([s, e]) => a.index >= s && a.index < e);
  let group: Amount[] = [];
  const close = () => { const sum = total(group.map(a => a.usd)); for (const a of group) out.set(a, sum); group = []; };
  for (const a of amounts.filter(x => !x.perShare)) {
    const last = group.at(-1);
    if (last && (a.index - last.end > GROUP_GAP || doc(a) !== doc(last))) close();
    group.push(a);
  }
  close();
  return out;
}

// --- Where a quote may rest ---------------------------------------------------------------------------------------------

/**
 * The parts of the 8-K no quote may rest on: its cover page (everything before the first "Item N.NN" heading) and its
 * signature block (from the last "SIGNATURE" heading). Positions in the 8-K's own text.
 */
export function boilerplateRegions(primary: string): Span[] {
  const regions: Span[] = [];
  const item = /\bitem\s+\d{1,2}\.\d{2}\b/i.exec(primary);
  if (item) regions.push([0, item.index]);
  const signature = [...primary.matchAll(/\bSIGNATURES?\b/g)].at(-1);
  if (signature && signature.index > (item?.index ?? 0)) regions.push([signature.index, primary.length]);
  return regions;
}

const BOILERPLATE = [
  /united states/g, /securities and exchange commission/g, /washington,? d\.? ?c\.?(?: 20549)?/g, /form 8-k(?:\/a)?/g, /current report/g,
  /pursuant to section 13 or 15\(d\)/g, /(?:of )?the securities exchange act of 1934/g, /date of report/g, /date of earliest event reported/g,
  /exact name of registrant as specified in its charter/g, /commission file (?:number|no\.?)/g, /i\.? ?r\.? ?s\.? employer identification (?:no\.?|number)/g,
  /state or other jurisdiction of (?:incorporation|organization)/g, /address of principal executive offices/g, /zip code/g,
  /registrant'?s telephone number,? including area code/g, /check the appropriate box below/g, /written communications pursuant to rule 425/g,
  /soliciting material pursuant to rule 14a-12/g, /pre-commencement communications pursuant to rule 1[34][de]-[24]\(?[bc]?\)?/g, /emerging growth company/g,
  /securities registered pursuant to section 12\(b\)(?: of the act)?/g, /title of each class/g, /trading symbol\(?s?\)?/g, /name of each exchange on which registered/g,
  /item \d{1,2}\.\d{2}/g, /financial statements and exhibits/g, /other events/g, /regulation fd disclosure/g, /signatures?/g,
  /pursuant to the requirements of/g, /the registrant has duly caused this report to be signed on its behalf by the undersigned hereunto duly authorized/g,
  /exhibit (?:no\.?|number)?\s*\d+(?:\.\d+)?/g, /cover page interactive data file/g, /embedded within the inline xbrl document/g,
  /forward-looking statements/g, /for immediate release/g, /press release/g, /\b(?:inc|incorporated|corp|corporation|company|co|ltd|limited|plc|llc|lp|holdings?|group|n\.?v|s\.?a|ag|se)\b\.?/g,
];
/** Letters a quote must keep once its boilerplate, the issuer's ticker and company words are taken out. */
export const SUBSTANCE = 15;
/** Whether a quote says something of its own: not a heading, the cover page's or signature block's fixed words, or the issuer's name. */
export function substantive(quote: string, tickers: readonly string[] = []): boolean {
  let rest = normalized(quote).toLowerCase();
  for (const pattern of BOILERPLATE) rest = rest.replace(pattern, " ");
  for (const t of tickers) rest = rest.replaceAll(new RegExp(String.raw`\b` + t.toLowerCase().replace(/[^a-z0-9]/g, "") + String.raw`\b`, "g"), " ");
  const words = rest.match(/[a-z]{3,}/g) ?? [];
  return words.length >= 3 && words.join("").length >= SUBSTANCE;
}

/** Every place `quote` occurs in `text`, as [start, end). */
export function occurrences(text: string, quote: string): Span[] {
  const out: Span[] = [];
  if (!quote) return out;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) out.push([at, at + quote.length]);
  return out;
}

/** Characters between two spans (0 when they overlap). */
export const distance = (a: Span, b: Span) => Math.max(0, Math.max(a[0], b[0]) - Math.min(a[1], b[1]));
/** How near a quote must be to the amount it supports, in characters of the text as sent: the same passage. */
export const NEAR = 600;
/** The words around an amount that code reads for its kind and status: this many characters either side, in its document. */
export const PASSAGE = 300;
/** The cover page and signature block blanked out (same length, so positions agree): their fixed words never count. */
export function masked(text: string, regions: readonly Span[]): string {
  let out = text;
  for (const [s, e] of regions) out = out.slice(0, s) + " ".repeat(e - s) + out.slice(e);
  return out;
}
export function passage(text: string, a: Pick<Amount, "index" | "end">, documents: readonly Span[]): string {
  const [s, e] = documents.find(([s, e]) => a.index >= s && a.index < e) ?? [0, text.length];
  return text.slice(Math.max(s, a.index - PASSAGE), Math.min(e, a.end + PASSAGE));
}

// --- Fixed vocabularies ------------------------------------------------------------------------------------------------

/** Completion in so many words, not "to be completed" or "not closed". A pending event's quote or passage must not use one. */
export const DONE_STRONG = /(?<!\b(?:be|not|yet|not been|never been) )\b(?:completed|consummated|closed)\b/i;
/** Words that say something has not happened yet. A pending event's quote, and the passage of each amount it covers, must use one. */
export const PENDING = /\b(?:expects?|expected|anticipates?|anticipated|subject to|will|would|shall|intends?|plans?|propos(?:ed|es|al)|pending|may|agreed to|agrees to|agreement to|to be (?:completed|consummated|closed|issued|paid|acquired|sold)|upon (?:completion|closing|consummation)|has not|have not|not yet|authori[sz](?:ed|es|ation)|commenced?|launch(?:ed|es)?|definitive agreement|letter of intent|non-binding)\b/i;
/** Pending in so many words. A completed event's quote must not use one. */
export const PENDING_STRONG = /\b(?:expect(?:s|ed)? to|anticipat(?:es|ed) to|is expected|are expected|subject to|intends? to|plans? to|proposed|pending|not yet|has not been|have not been|upon (?:completion|closing|consummation) of|to be (?:completed|consummated|closed)|will (?:be )?(?:close|complete|consummate)d?)\b/i;
/**
 * What the words around an amount a read calls pending must say: pending in so many words, or an agreement,
 * authorization or proposal not yet carried out. "Will" or "may" alone (a maturity, a risk) is not enough.
 */
export const PENDING_PASSAGE = new RegExp(PENDING_STRONG.source + "|" +
  String.raw`\b(?:authori[sz](?:ed|es|ation)|agreed to|agrees to|agreement to|definitive agreement|letter of intent|non-binding|has not|have not)\b`, "i");
/** Words of a transaction's own amount: a price, principal, borrowing, buyback, dividend, settlement or charge. */
export const EFFECT_WORDS = /\b(?:acqui(?:re|red|res|ring|sitions?)|merg(?:e|er|ers|ed)|purchase price|consideration|principal|notes?|debentures?|bonds?|term loans?|loans?|credit (?:agreement|facility)|revolving|borrow(?:ed|ing|ings)?|indebtedness|debt|offerings?|issu(?:e|ed|ance)|repurchases?|repurchased|buybacks?|tender offer|redeem(?:ed)?|redemption|dividends?|distributions?|settle(?:d|ment)|judgment|impairments?|write-?(?:downs?|offs?)|charges?|divest(?:ed|iture|itures)?|dispos(?:ed|ition|al)|sale of|sold|proceeds|investment in|stake|equity interest|commitments?|guarantee[sd]?|leases?|contributions?|payments?|paid|fines?|penalt(?:y|ies)|financing)\b/i;
/** Words of a figure that is not a balance-sheet effect: results, guidance, history and market sizes. */
export const OTHER_WORDS = /\b(?:revenues?|net sales|sales|net income|earnings|EBITDA|operating (?:income|profit)|gross (?:margin|profit)|margins?|guidance|outlook|forecast|projected|fiscal (?:year|quarter|20\d\d)|quarters?|year ended|backlog|bookings|market (?:size|opportunity)|addressable|cash flow|annual recurring|run-rate|compared (?:to|with)|prior year)\b/i;
