// =============================================================================
// SHARES OUTSTANDING BY CLASS
// A company with several classes of common stock may state its shares on the
// cover page (dei:EntityCommonStockSharesOutstanding) or the balance sheet
// (us-gaap:CommonStockSharesOutstanding) only by class, with
// us-gaap:StatementClassOfStockAxis, and no total: the SEC's company facts then
// have no share count at all. The count is read from the filing's own XBRL:
// the classes summed, each in shares of the class the ticker quotes where the
// filing states a conversion ratio between them (Berkshire's Class A is 1,500
// Class B shares), else one for one. Pure: the provider reads the filing.
// =============================================================================

import type { InstanceFact } from "../providers/edgar/instance";

export const CLASS_AXIS = "us-gaap:StatementClassOfStockAxis";
export const COVER_SHARES = "dei:EntityCommonStockSharesOutstanding";
export const BALANCE_SHARES = "us-gaap:CommonStockSharesOutstanding";
const CONVERTED = "us-gaap:ConversionOfStockSharesConverted1";
const ISSUED = "us-gaap:ConversionOfStockSharesIssued1";
const TRADING_SYMBOL = "dei:TradingSymbol";

/** The concepts the count reads from a filing's instance. */
export const SHARE_CLASS_CONCEPTS = [COVER_SHARES, BALANCE_SHARES, CONVERTED, ISSUED, TRADING_SYMBOL];

/** A cover page later than the balance sheet by more than this is another period's. */
const COVER_WINDOW_DAYS = 120;
/**
 * The classes' total must be this close to one of the company's own share counts (the latest quarter's diluted or
 * basic weighted average): further off, a class is outside the count its per-share figures use (shares it holds
 * itself, voting shares paired with an operating company's units, or classes that convert at other rates).
 */
const AGREEMENT = 0.05;
/** A conversion ratio is a whole number of shares, within this. */
const WHOLE = 0.001;

/** Members that are not a class of common stock in its own right: preferred stock, and combinations of classes. */
const NOT_A_CLASS = /Preferred|Equivalent|And[A-Z0-9]/;

const DAY_MS = 86_400_000;
const daysApart = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const local = (qname: string): string => qname.slice(qname.indexOf(":") + 1);
/** "us-gaap:CommonClassAMember" → "Common Class A". */
export const classLabel = (member: string): string =>
  local(member)
    .replace(/Member$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
const symbol = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
const whole = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 4 });

/** The member of a fact whose only dimension is the class axis; null for any other fact. */
const classOf = (fact: InstanceFact): string | null => {
  const axes = Object.keys(fact.dimensions);
  return axes.length === 1 && axes[0] === CLASS_AXIS ? fact.dimensions[CLASS_AXIS]! : null;
};

export interface ClassShareCount {
  value: number;
  /** The date the count is at: the cover page's, or the balance sheet's. */
  end: string;
  /** The concepts and dimensions read, as a source shows them. */
  tag: string;
  /** Which classes were summed, and how. */
  note: string;
}

export type ClassShareResult = { count: ClassShareCount } | { count: null; reason: string };

export interface ClassShareInput {
  ticker: string;
  /** The latest balance sheet's date: the count is at it, or on a cover page up to 120 days after it. */
  balanceDate: string;
  /** The company's own latest share counts (diluted, basic weighted average); the total must agree with one. */
  anchors: (number | null | undefined)[];
}

/** One share of `from` converts into `ratio` shares of `to`. */
interface Conversion {
  from: string;
  to: string;
  ratio: number;
}

/**
 * Conversion ratios between classes the filing states in the period's conversions: the shares converted out of one
 * class and issued in the other (Berkshire: 29,204 Class A shares converted, 43,806,000 Class B shares issued).
 */
export function conversionsOf(facts: InstanceFact[], classes: Set<string>): Conversion[] | "conflict" {
  const byPeriod = new Map<string, { concept: string; member: string; value: number }[]>();
  for (const fact of facts) {
    if ((fact.concept !== CONVERTED && fact.concept !== ISSUED) || fact.value === null || fact.value === 0) continue;
    const member = classOf(fact);
    if (!member || !classes.has(member)) continue;
    const key = `${fact.start ?? ""}|${fact.end}`;
    const list = byPeriod.get(key) ?? [];
    if (!list.some((row) => row.concept === fact.concept && row.member === member)) list.push({ concept: fact.concept, member, value: fact.value });
    byPeriod.set(key, list);
  }
  const found: Conversion[] = [];
  for (const rows of byPeriod.values()) {
    const candidates: Conversion[] = [];
    // One concept giving both sides: the class converted out negative, the class issued positive.
    for (const concept of [CONVERTED, ISSUED]) {
      const own = rows.filter((row) => row.concept === concept);
      const out = own.filter((row) => row.value < 0);
      const into = own.filter((row) => row.value > 0);
      if (own.length === 2 && out.length === 1 && into.length === 1) candidates.push({ from: out[0]!.member, to: into[0]!.member, ratio: into[0]!.value / -out[0]!.value });
    }
    // Or the shares converted under one class and those issued under another, both positive.
    const converted = rows.filter((row) => row.concept === CONVERTED);
    const issued = rows.filter((row) => row.concept === ISSUED);
    if (converted.length === 1 && issued.length === 1 && converted[0]!.member !== issued[0]!.member && converted[0]!.value > 0 && issued[0]!.value > 0) {
      candidates.push({ from: converted[0]!.member, to: issued[0]!.member, ratio: issued[0]!.value / converted[0]!.value });
    }
    for (const candidate of candidates) {
      // A ratio is a whole number of shares one way or the other; one for one needs no conversion.
      const n = candidate.ratio >= 1 ? candidate.ratio : 1 / candidate.ratio;
      const rounded = Math.round(n);
      if (rounded < 2 || Math.abs(n - rounded) > rounded * WHOLE) continue;
      found.push({ ...candidate, ratio: candidate.ratio >= 1 ? rounded : 1 / rounded });
    }
  }
  const unique = new Map<string, Conversion>();
  for (const conversion of found) {
    const key = `${conversion.from}|${conversion.to}`;
    const earlier = unique.get(key);
    if (earlier && earlier.ratio !== conversion.ratio) return "conflict";
    unique.set(key, conversion);
  }
  return [...unique.values()];
}

/**
 * The shares outstanding of a filing that states them only by class: the classes on the cover page (else on the
 * balance sheet at its date), summed in shares of the class the ticker quotes. Null when the filing states no class;
 * a reason instead of a count when the classes cannot be put on one basis or do not agree with the company's own
 * share counts.
 */
export function sharesByClass(facts: InstanceFact[], input: ClassShareInput): ClassShareResult | null {
  const { balanceDate } = input;
  const classFacts = (concept: string, keep: (end: string) => boolean): Map<string, Map<string, number>> => {
    const byEnd = new Map<string, Map<string, number>>();
    for (const fact of facts) {
      if (fact.concept !== concept || fact.value === null || !keep(fact.end)) continue;
      const member = classOf(fact);
      if (!member || NOT_A_CLASS.test(local(member))) continue;
      const atEnd = byEnd.get(fact.end) ?? new Map<string, number>();
      if (!atEnd.has(member)) atEnd.set(member, fact.value);
      byEnd.set(fact.end, atEnd);
    }
    return byEnd;
  };

  const cover = classFacts(COVER_SHARES, (end) => end >= balanceDate && daysApart(balanceDate, end) <= COVER_WINDOW_DAYS);
  const coverEnd = [...cover.keys()].sort().at(-1);
  const balance = classFacts(BALANCE_SHARES, (end) => end === balanceDate).get(balanceDate);
  const from: "cover" | "balance" | null = coverEnd ? "cover" : balance?.size ? "balance" : null;
  if (!from) return null;
  const end = from === "cover" ? coverEnd! : balanceDate;
  const concept = from === "cover" ? COVER_SHARES : BALANCE_SHARES;
  const stated = from === "cover" ? cover.get(coverEnd!)! : balance!;

  // A class the cover page counts but the balance sheet shows none of at its date is not outstanding in the accounts
  // (Airbnb's Class H, issued to a fund the company controls), so it is left out.
  const excluded: string[] = [];
  const classes = new Map<string, number>();
  for (const [member, value] of stated) {
    if (value <= 0) continue;
    if (from === "cover" && balance?.get(member) === 0) {
      excluded.push(`${classLabel(member)} (${whole(value)}; none outstanding on the balance sheet at ${balanceDate})`);
      continue;
    }
    classes.set(member, value);
  }
  if (classes.size === 0) return null;

  // Each class in shares of the class the ticker quotes, where the filing states a conversion ratio between them.
  const conversions = conversionsOf(facts, new Set(classes.keys()));
  if (conversions === "conflict") return { count: null, reason: "the filing's conversions between its classes give different ratios" };
  const weights = new Map<string, number>([...classes.keys()].map((member) => [member, 1]));
  let quoted: string | null = null;
  if (conversions.length) {
    const ticker = symbol(input.ticker);
    quoted = facts.find((fact) => fact.concept === TRADING_SYMBOL && fact.text && symbol(fact.text) === ticker && classOf(fact) && classes.has(classOf(fact)!))?.dimensions[CLASS_AXIS] ?? null;
    if (!quoted) return { count: null, reason: `the filing states a conversion ratio between its classes, but no class's trading symbol is ${input.ticker}` };
    for (const { from: out, to, ratio } of conversions) {
      if (to === quoted) weights.set(out, ratio);
      else if (out === quoted) weights.set(to, 1 / ratio);
      else return { count: null, reason: `the filing states a conversion ratio between ${classLabel(out)} and ${classLabel(to)}, neither of them the class quoted` };
    }
  }

  const parts = [...classes].map(([member, value]) => ({ member, value, weight: weights.get(member)! }));
  const value = Math.round(parts.reduce((sum, part) => sum + part.value * part.weight, 0));
  const term = (part: (typeof parts)[number]): string => `${classLabel(part.member)} ${whole(part.value)}${part.weight === 1 ? "" : ` × ${whole(part.weight)}`}`;
  const anchors = input.anchors.filter((anchor): anchor is number => typeof anchor === "number" && anchor > 0);
  if (anchors.length && !anchors.some((anchor) => Math.abs(value / anchor - 1) <= AGREEMENT)) {
    return {
      count: null,
      reason: `the classes add up to ${whole(value)} shares (${parts.map(term).join(" + ")}), more than ${AGREEMENT * 100}% from the company's own latest share counts (${anchors.map(whole).join(", ")})`,
    };
  }

  const where = from === "cover" ? "The cover page of the filing" : `The balance sheet at ${balanceDate}`;
  const basis =
    quoted && conversions.length
      ? `, in ${classLabel(quoted)} equivalents (${conversions.map((c) => (c.ratio >= 1 ? `a ${classLabel(c.from)} share converts into ${whole(c.ratio)} ${classLabel(c.to)} shares` : `${whole(1 / c.ratio)} ${classLabel(c.from)} shares convert into a ${classLabel(c.to)} share`)).join("; ")}, as the filing's conversions between the classes show)`
      : ", one for one";
  const left = excluded.length ? `; left out: ${excluded.join(", ")}` : "";
  return {
    count: {
      value,
      end,
      tag: parts.map((part) => `${concept} [${local(CLASS_AXIS)} = ${local(part.member)}]${part.weight === 1 ? "" : ` × ${whole(part.weight)}`}`).join(" + "),
      note: `${where} states shares only by class; the classes summed: ${parts.map(term).join(" + ")}${basis}${left}`,
    },
  };
}
