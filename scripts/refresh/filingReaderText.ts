// =============================================================================
// THE AI FILING READER: THE TEXT, AND WHAT CODE FINDS IN IT (plan Q1)
// What the reader sends a model and checks its quotes against, and the evidence code derives from the same text without
// any model: every US dollar amount (a table's stated scale applied, split markup joined, full-width digits read), every
// amount in another currency, which amounts are material against the saved enterprise value (alone or summed with the
// other amounts in the filing), the cover page and signature block no quote may rest on, and fixed vocabularies for completion,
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
 * inline formatting joined, cell and block breaks preserved as newlines, entities decoded (currency signs included),
 * zero-width characters dropped, Unicode compatibility forms folded (NFKC: "＄１２" is "$12"), quotes and dashes
 * normalized and spacing collapsed. Angle brackets become single guillemets, so no document can close the prompt's
 * <document> wrapper or spell a tokenizer's special token.
 */
export function readerText(body: string, tables?: Span[]): string {
  // Remember actual table edges before all block breaks become indistinguishable in the reader's text.
  let start: number | undefined, removed = 0;
  const marked = normalized(body.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(style|script|ix:header)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(INLINE, "")
    .replace(/[\ue001\ue002]/g, " ")
    .replace(/<table\b[^>]*>/gi, "\ue001").replace(/<\/table\s*>/gi, "\ue002")
    // Keep one character for a cell/block boundary. Quote matching folds it to a space at the same offset.
    .replace(/<\/?(?:td|th|tr|p|br|div|li|h[1-6]|section|article|hr)\b[^>]*>/gi, "\ue000")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);?/gi, (_, n: string) => {
      const value = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
      return value !== 0xe001 && value !== 0xe002 && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : " ";
    })
    .replace(/&([a-z]+);/gi, (entity, name: string) => NAMED[name.toLowerCase()] ?? entity)
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, ""));
  return marked.replace(/[ \ue000-\ue002]*[\ue000-\ue002][ \ue000-\ue002]*/g, (breaks, offset: number) => {
    const boundary = offset - removed;
    const newline = offset === 0 || offset + breaks.length === marked.length ? "" : "\n";
    if (tables) {
      for (const edge of breaks) {
        if (edge === "\ue001") start = boundary + newline.length;
        if (edge === "\ue002") {
          if (start !== undefined && boundary > start) tables.push([start, boundary]);
          start = undefined;
        }
      }
    }
    removed += breaks.length - newline.length;
    return newline;
  })
    .replace(/</g, "\u2039").replace(/>/g, "\u203a");
}

// --- Amounts ----------------------------------------------------------------------------------------------------------

const SCALES: Readonly<Record<string, number>> = { thousand: 1e3, thousands: 1e3, k: 1e3, million: 1e6, millions: 1e6, mil: 1e6, mm: 1e6,
  mn: 1e6, m: 1e6, billion: 1e9, billions: 1e9, bn: 1e9, b: 1e9, trillion: 1e12, tn: 1e12, t: 1e12, "000": 1e3, "000s": 1e3, "000's": 1e3 };
const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const SCALE_WORD = String.raw`(?:[\s-]?(thousand|million|billion|trillion|mil|mm|mn|bn|tn|[kmbt])(?![a-z]))?`;
/** A US dollar figure: "$", "US$", "U.S. $" or "USD" before it; never a "$" another currency's letters prefix ("C$", "HK$"). */
const DOLLARS = new RegExp(String.raw`(?:\bUS\s?\$|\bU\.S\.\s?\$|(?<![A-Za-z$])\$|\bUSD\s?)\s?\(?\s?[+-]?` + NUMBER + SCALE_WORD, "gi");
const WORDS = new RegExp(String.raw`\b` + NUMBER + SCALE_WORD + String.raw`\s?(?:(?:U\.S\.\s|US\s)?dollars?\b|USD\b)`, "gi");
const PER_SHARE = /^ +(?:per|a|each) +(?:(?:diluted|basic|common|ordinary|class [a-z]|depositary|preferred) +)?(?:share|unit|ADS|note)\b/i;
/** A table's or a column's stated scale: "(in millions)", "($ in thousands)", "(dollars in millions, except per share)", "($000)". */
const SCALE_MARKER = /\bin\s+(thousands|millions|billions)\b(?:\s*(?:or|and|\/)\s*(?:in\s+)?(thousands|millions|billions)\b)?|\b(thousands|millions|billions)\s+of\s+(?:U\.?S\.?\s+)?dollars\b|\(\s*(?:\$|USD)?\s*(?:in\s+)?(000s?|000's|mm)\s*\)|\b(000s|000's)\s+omitted\b/gi;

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
  // Ignore units for excluded columns. When headings conflict, retain the larger dollar scale within that document.
  const markers = [...text.matchAll(SCALE_MARKER)].filter(m =>
    !/\bexcept\b[^().;\n]*$/i.test(text.slice(Math.max(0, m.index - 200), m.index)))
    .map(m => ({ index: m.index, scale: Math.max(...m.slice(1).filter(Boolean).map(unit => SCALES[unit.toLowerCase()]!)) }));
  const found: Amount[] = [];
  for (const pattern of [DOLLARS, WORDS]) {
    let marker = 0, heading = 1, documentStart = 0;
    for (const m of text.matchAll(pattern)) {
      const start = documents.find(([s, e]) => m.index >= s && m.index < e)?.[0] ?? 0;
      if (start !== documentStart) { documentStart = start; heading = 1; }
      while (marker < markers.length && markers[marker]!.index < m.index) {
        const next = markers[marker++]!;
        if (next.index >= start) heading = Math.max(heading, next.scale);
      }
      const whole = Number(m[1].replaceAll(",", "") + (m[2] ? "." + m[2] : ""));
      const own = m[3] ? SCALES[m[3].toLowerCase()] ?? 1 : 1;
      const index = m.index!, end = index + m[0].trimEnd().length;
      const face = whole * own;
      const multiplier = m[3] ? 1 : heading;
      const perShare = face * multiplier < 1e9 && PER_SHARE.test(text.slice(end, end + 40));
      const scale = perShare ? 1 : multiplier;
      if (Number.isFinite(face) && face > 0) found.push({ usd: face * scale, face, scale, perShare, text: m[0].trim().slice(0, 80), index, end });
    }
  }
  return found.sort((a, b) => a.index - b.index || b.end - a.end)
    .filter((a, i, all) => i === 0 || a.index >= all[i - 1]!.end);
}

const ISO = "EUR|GBP|JPY|CAD|AUD|CHF|CNY|CNH|RMB|HKD|INR|KRW|SEK|NOK|DKK|BRL|MXN|ZAR|SGD|NZD|TWD|ILS|PLN|TRY|RUB|SAR|AED|CZK|HUF|IDR|THB|MYR|PHP|CLP|COP|ARS|PEN|KWD|QAR|EGP|NGN";
const CURRENCY_WORDS = String.raw`euros?|(?:british )?pounds?(?: sterling)?|sterling|(?:japanese )?yen|(?:chinese )?yuan|renminbi|swiss francs?|francs|kronor|krona|kroner|rupees?|reais|pesos|rand|zloty|shekels?|riyals?|dirhams?|(?:canadian|australian|new zealand|hong kong|singapore|taiwan|new taiwan) dollars`;
const FOREIGN = new RegExp([
  String.raw`[\u20ac\u00a3\u00a5\u20b9\u20a9\u20bd\u20ba\u20aa\u20ab\u20b1\u20a6\u20b4\u20a3]\s?\d`,
  String.raw`(?<![A-Za-z])(?:C|CA|CAD|A|AU|AUD|NZ|NZD|HK|HKD|S|SG|SGD|MX|MXN|Mex|R|NT|TW)\$\s?\d`,
  String.raw`\b\d[\d,.]*(?:\s(?:thousand|million|billion|trillion))?\s(?:${CURRENCY_WORDS})\b`,
].join("|"), "gi");
// ISO codes must be uppercase. Common words such as "try" are not currencies.
const FOREIGN_CODE = new RegExp(String.raw`\b(?:${ISO})\s?\d|\b\d[\d,.]*(?:\s?(?:[Tt]housand|[Mm]illion|[Bb]illion|[Tt]rillion|[MmBbTt][Nn]|[KkMmBbTt]))?\s?(?:${ISO})\b`, "g");
export interface Foreign { text: string; index: number }
/**
 * Every amount in another currency: a currency sign, a prefixed dollar ("C$", "HK$"), an ISO code or a currency's name with a
 * figure. Given the 8-K's Section 12(b) table (securitiesTable), a share class titled there by its par value is not one.
 */
export function scanForeign(text: string, titles?: Span): Foreign[] {
  return [...text.matchAll(FOREIGN), ...text.matchAll(FOREIGN_CODE)].sort((a, b) => a.index - b.index)
    .filter(m => !(titles && m.index >= titles[0] && m.index < titles[1] && classTitle(text, m.index)))
    .map(m => ({ text: text.slice(Math.max(0, m.index - 10), m.index + m[0].length + 20).trim().slice(0, 80), index: m.index }));
}

/** Only a complete table immediately under the Section 12(b) heading, wholly on the cover page. */
export function securitiesTable(primary: string, tables: readonly Span[]): Span | undefined {
  const cover = coverPage(primary);
  if (!cover) return;
  const heading = /\bsecurities registered pursuant to section 12\(b\)(?: of the act)? *:?\n/i.exec(primary.slice(0, cover[1]));
  if (!heading) return;
  const start = heading.index + heading[0].length;
  return tables.find(([from, to]) => from === start && to <= cover[1] && /^title of each class\b/i.test(primary.slice(from, to)));
}
/** A par value as a class is titled by it: a currency and a figure under 10,000 with no thousands separator. */
const PAR_FIGURE = String.raw`(?:(?:${ISO}) ?|[\u20ac\u00a3\u00a5\u20a3] ?)\d{1,4}(?:\.\d{1,6})?`;
/** A class of shares: "Common shares", "Ordinary Shares", "Class A ordinary shares", "Common Stock". */
const SHARE_CLASS = String.raw`(?:class [a-z] )?(?:(?:common|ordinary|registered|preferred) )?(?:shares|share|stock)`;
/**
 * A foreign issuer's class titled by its par or nominal value in the Section 12(b) table, the whole of its cell and nothing
 * else: "Common shares, EUR 0.20 par value", "Ordinary Shares of €0.32 each", "Ordinary shares, nominal value £0.25 per
 * share". The title names the class, never an amount of the event. A cell or line with anything more ("..., sold in two
 * blocks for EUR 3,000,000,000 each", "Upon the sale of common stock for €3,000,000,000, ..."), a larger figure or one
 * outside the table withholds as before.
 */
const CLASS_TITLE = new RegExp(String.raw`^${SHARE_CLASS}(?:,? (?:(?:par|nominal) value(?: of)? ${PAR_FIGURE}|${PAR_FIGURE} (?:par|nominal) value)` +
  String.raw`(?: per share)?| of ${PAR_FIGURE} each)$`, "i");
function classTitle(text: string, index: number): boolean {
  const start = text.lastIndexOf("\n", index - 1) + 1, stop = text.indexOf("\n", index);
  return CLASS_TITLE.test(text.slice(start, stop < 0 ? text.length : stop).trim());
}

/** Two amounts are the same figure within half a percent (rounding: "$1.25 billion" against "$1,250,000,000"). */
export const sameAmount = (a: number, b: number) => Math.abs(a - b) <= 0.005 * Math.max(a, b);

/** Keep even ambiguous comma-separated figures. A date followed by M&T is the specific false match. */
const SCALED = /\b\d[\d,]*(?:\.\d+)?(?:[\s-]?(?:thousand|million|billion|trillion|mil|mm|mn|bn|tn)| ?[kmbt])\b/gi;
const MONTH_DAY = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, $/;
/**
 * Figures that are not money pass the scan only on positive evidence of what they are; anything less stays a figure of no
 * known currency, and the filing withholds.
 *
 * A cited SEC rule has a lowercase b and a complete rule number. Only an explicit conjunction can
 * introduce another rule in the same run of text. Require a citation ending even then: a payment
 * range can follow a real rule (“Rule 10b-18 and 3b-5 in cash”).
 */
const RULE_NUMBER = /^(?:\d{3}\.)?\d{1,2}b-\d{1,3}(?=$|[\n);:(]|[.,](?!\d)| (?:of|under|promulgated|and|or|as)\b)/;
const RULE_CITED = /(?:\bRules? |\bCFR |§ ?)(?:(?:\d{3}\.)?\d{1,2}[a-z]\d?-\d{1,3}(?:\([a-z0-9]\))?,? (?:and|or) )?$/;
/** Only the form's specific statutory wording can establish a citation across a block break. */
function splitCoverCitation(before: string, after: string): boolean {
  return (/\bRule\n$/.test(before) && /^12b-2\sof the Securities Exchange Act of 1934\b/.test(after)) ||
    (/§\n$/.test(before) && /^240\.12b-2\sof this chapter\b/.test(after));
}
/** A numbered part in the same run of text, with a complete B/b suffix ("Part 3B", "Phase 1b/2"). */
const LABELLED = /\b(?:Item|ITEM|Part|PART|Appendix|APPENDIX|Phase|PHASE) $/;
const LABEL_NUMBER = /^\d{1,2}[Bb](?=$|[\n;:)]|[.,](?!\d)| - |\/\d+\b| (?:clinical )?trial\b)/;
/** The utility service populations in the reviewed filings. Securities and commodities can be consideration. */
const SERVICE = /\b(?:energy|electricity|electricity service) to (?:approximately )?$/i;
const POPULATION = /^ (?:customers|people|homes and businesses) (?:in|across)\b/i;
function notMoney(text: string, index: number, end: number): boolean {
  const before = text.slice(Math.max(0, index - 60), index), figure = text.slice(index, end + 60);
  if (/^\d{4}, M&T\b/.test(figure) && MONTH_DAY.test(before)) return true;
  if (RULE_NUMBER.test(figure) && (RULE_CITED.test(before) || splitCoverCitation(before, figure))) return true;
  if (LABEL_NUMBER.test(figure) && LABELLED.test(before)) return true;
  return SERVICE.test(before) && POPULATION.test(text.slice(end, end + 40));
}

/**
 * With no currency to establish a conversion, a scaled figure cannot safely be compared with EV: the first one in the text
 * that is not a US dollar amount already found (`amounts`) and is not a date, citation, label or service population (notMoney).
 */
export function unknownScale(text: string, amounts: readonly Amount[]): string | undefined {
  let i = 0;
  for (const m of text.matchAll(SCALED)) {
    while (i < amounts.length && amounts[i]!.end <= m.index) i++;
    const dollars = amounts[i] && amounts[i]!.index <= m.index && amounts[i]!.end >= m.index + m[0].length;
    if (!dollars && !notMoney(text, m.index, m.index + m[0].length)) return m[0];
  }
}

/** All inputs are absolute amounts. Numerical equality alone never establishes a subtotal. */
export function total(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

// --- Where a quote may rest ---------------------------------------------------------------------------------------------

/**
 * The parts of the 8-K no quote may rest on: its cover page (everything before the first "Item N.NN" heading) and its
 * signature block (from the last "SIGNATURE" heading). Positions in the 8-K's own text.
 */
export function boilerplateRegions(primary: string): Span[] {
  const regions: Span[] = [];
  const cover = coverPage(primary);
  if (cover) regions.push(cover);
  const signature = [...primary.matchAll(/\bSIGNATURES?\b/gi)].at(-1);
  if (signature && signature.index > (cover?.[1] ?? 0)) regions.push([signature.index, primary.length]);
  return regions;
}
/** The 8-K's cover page: everything before its first "Item N.NN" heading, or none without one. */
export function coverPage(primary: string): Span | undefined {
  const item = /\bitem\s+\d{1,2}\.\d{2}\b/i.exec(primary);
  return item ? [0, item.index] : undefined;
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
  return normalized(text.slice(Math.max(s, a.index - PASSAGE), Math.min(e, a.end + PASSAGE)));
}

// --- Fixed vocabularies ------------------------------------------------------------------------------------------------

/** Completion in so many words, not "to be completed" or "not closed". A pending event's quote or passage must not use one. */
export const DONE_STRONG = /(?<!\b(?:be|not|yet|(?:not|never)(?: yet)? been|never)\s)\b(?:completed|consummated|closed|issued|borrowed|paid|repaid|acquired|settled|funded|drew|entered)\b/i;
/** Words that say something has not happened yet. A pending event's quote, and the passage of each amount it covers, must use one. */
export const PENDING = /\b(?:expects?|expected|anticipates?|anticipated|subject to(?! customary\b[^.;\n]{0,80}\bcovenants?\b)|will|would|shall|intends?|plans?|propos(?:ed|es|al)|pending|may|agreed to|agrees to|agreement to|to be (?:completed|consummated|closed|issued|paid|acquired|sold)|upon (?:completion|closing|consummation)|(?:has|have) not(?! been registered\b)|not yet|authori[sz](?:ed|es|ation)|commenced?|launch(?:ed|es)?|definitive agreement|letter of intent|non-binding)\b/i;
/** Pending in so many words. A completed event's quote must not use one. */
export const PENDING_STRONG = /\b(?:expect(?:s|ed)? to|anticipat(?:es|ed) to|is expected|are expected|subject to(?! customary\b[^.;\n]{0,80}\bcovenants?\b)|intends? to|plans? to|proposed|pending|not yet|(?:has|have) not been(?! registered\b)|upon (?:completion|closing|consummation) of|to be (?:completed|consummated|closed)|will (?:be )?(?:close|complete|consummate)d?)\b/i;
/**
 * What the words around an amount a read calls pending must say: pending in so many words, or an agreement,
 * authorization or proposal not yet carried out. "Will" or "may" alone (a maturity, a risk) is not enough.
 */
export const PENDING_PASSAGE = new RegExp(PENDING_STRONG.source + "|" +
  String.raw`\b(?:authori[sz](?:ed|es|ation)|agreed to|agrees to|agreement to|definitive agreement|letter of intent|non-binding|(?:has|have) not(?! been registered\b))\b`, "i");
/** Words of a transaction's own amount: a price, principal, borrowing, buyback, dividend, settlement or charge. */
export const EFFECT_WORDS = /\b(?:acqui(?:re|red|res|ring|sitions?)|merg(?:e|er|ers|ed)|purchase price|consideration|principal|notes?|debentures?|bonds?|term loans?|loans?|credit (?:agreement|facility)|revolving|borrow(?:ed|ing|ings)?|repaid|funded|drew|entered|indebtedness|debt|offerings?|issu(?:e|ed|ance)|repurchases?|repurchased|buybacks?|tender offer|redeem(?:ed)?|redemption|dividends?|distributions?|settle(?:d|ment)|judgment|impairments?|write-?(?:downs?|offs?)|charges?|divest(?:ed|iture|itures)?|dispos(?:ed|ition|al)|sale of|sold|proceeds|investment in|stake|equity interest|commitments?|guarantee[sd]?|leases?|contributions?|payments?|paid|fines?|penalt(?:y|ies)|financing)\b/i;
/** Words of a figure that is not a balance-sheet effect: results, guidance, history and market sizes. */
export const OTHER_WORDS = /\b(?:revenues?|net sales|sales|net income|earnings|EBITDA|operating (?:income|profit)|gross (?:margin|profit)|margins?|guidance|outlook|forecast|projected|fiscal (?:year|quarter|20\d\d)|quarters?|year ended|backlog|bookings|market (?:size|opportunity)|addressable|cash flow|annual recurring|run-rate|compared (?:to|with)|prior year)\b/i;
