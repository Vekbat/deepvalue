// =============================================================================
// DATED RESEARCH
// A reviewed memo is bound to the evidence and the close it was written on.
// Once a refresh moves that evidence, the memo is no longer the current memo:
// it stays on the page as dated research beneath the live brief, every figure
// in it read from the evidence it was written from, until one of the rules
// below marks it stale. A stale memo is hidden until a new memo is reviewed:
// withdrawal is one-way, so a later week that happens to pass every rule
// never brings it back (withdrawal() below).
// No AI: each rule compares the memo's stored evidence and its basis with the
// model at the latest close. Pure, and safe for the browser.
// =============================================================================

import type { Fact, Memo } from "@/ai/memo";
import type { CompanyKind } from "@/data/kinds";
import { MULTIPLE_LABEL, type MultipleKind } from "@/engines/comps/engine";
import type { SlotText } from "./slotMemo";

/** Thirteen weeks after its close, a memo is stale whatever else has changed. */
export const STALE_AFTER_DAYS = 91;

/**
 * What a memo was written on beyond its stored evidence: which figure was the headline, the issuer's latest 10-Q or
 * 10-K and the transaction note in force. Recorded once, while the memo was pinned on exactly this evidence, and
 * checked against the model then (scripts/briefs.ts). The amounts themselves are always read from the stored evidence.
 */
export interface MemoBasis {
  /** The digest of the memo's evidence key: the basis belongs to exactly that evidence. */
  digest: string;
  /** The issuer the memo was written about, by SEC CIK: a ticker later given to another issuer never carries it over. */
  cik: string;
  /** The issuer's name at that close, as the memo's figures were checked against it. */
  company: string;
  kind: CompanyKind;
  /** The headline's method: "dcf", "evEbitda", "priceEarnings" or "none" for an operating company; the method's name for a specialist. */
  method: string;
  /** Operating: the peer multiple whose interquartile range the price is placed in. Null for a specialist. */
  multiple: MultipleKind | null;
  /** The issuer's latest 10-Q or 10-K in the statements the memo was written from. */
  report: { form: string; accession: string; filed: string } | null;
  /** The cited transaction note in force, verbatim. */
  transaction: string | null;
}

/** The amounts the rules compare, read from the stored evidence in cents, exactly as the memo was written with them. */
export interface MemoAnchor {
  asOf: string;
  price: number;
  /** Null when no value per share was published at that close. */
  headline: number | null;
  /** The peers' interquartile range (operating) or the modeled range (specialist), low then high. */
  range: readonly [number, number] | null;
}

/** The model at the latest close, unrounded. */
export interface MemoNow {
  asOf: string;
  price: number | null;
  headline: number | null;
  range: readonly [number, number] | null;
  method: string;
  multiple: MemoBasis["multiple"];
  report: MemoBasis["report"];
  transaction: string | null;
  /** Withheld for an unresolved SEC filing or a failed weekly model check (src/data/universe/pending-filings.json). */
  held: boolean;
}

/** Each reason a dated memo is withdrawn, in the order they are checked: a correction (CORRECTIONS) first, then the rules. */
export const STALE_CODES = [
  "correction", "filing-hold", "new-report", "method", "price-move", "headline-move", "headline-availability",
  "price-crossed-headline", "price-crossed-range", "transaction-note", "age",
] as const;
export type StaleCode = (typeof STALE_CODES)[number];
export interface StaleReason { code: StaleCode; detail: string }

/** For the page: words only. The figures behind a reason are in the refresh report (npm run memos:stale), never on the page. */
export const STALE_TEXT: Record<StaleCode, string> = {
  // Past tense throughout: a withdrawal outlasts the change that caused it, such as a hold that has since cleared.
  correction: "a later check found that it described part of the valuation incorrectly",
  // The code predates model holds (plan P4); it covers an issuer withheld for either.
  "filing-hold": "the valuation was withheld pending review",
  "new-report": "a new 10-Q or 10-K reached the statements",
  method: "the headline method changed",
  "price-move": "the share price moved more than 10%",
  "headline-move": "the headline value moved more than 10%",
  "headline-availability": "the headline value was withheld or restored",
  "price-crossed-headline": "the share price crossed the headline value",
  "price-crossed-range": "the share price moved across the value range",
  "transaction-note": "a transaction note changed",
  age: "13 weeks have passed since that close",
};

/** A reviewed memo as the page receives it once the evidence has moved on: the memo, its close and its stored evidence. */
export interface DatedMemo {
  /** The issuer the memo is about, by SEC CIK, and its name at the memo's close. */
  cik: string;
  company: string;
  /** The close the memo's evidence was taken at, ISO. */
  asOf: string;
  savedOn: string;
  model: string;
  reviewedBy?: string;
  memo: Memo;
  /** A slot memo's template and figures (slotMemo.ts): each figure's source is kept with it, and `facts` lists what else the memo was given. */
  slots?: SlotText;
  /** The stored evidence, labels and values as of that close, in the order the memo's figures are found in. */
  facts: Fact[];
}

/** A dated memo withdrawn by a rule: its close, the close it was withdrawn at and why, never its text. */
export interface MemoRefresh {
  asOf: string;
  since: string;
  reasons: StaleCode[];
}

/**
 * The pin a local brief keeps to the reviewed memo it replaces (src/data/briefs.json). `stale` holds StaleCode
 * values; it is typed as strings because a JSON import widens it, and readers narrow it with staleCodes().
 * `withdrawn` is the close at which a rule first withdrew the memo: present exactly when `stale` is. `cik` and `company`
 * name the issuer the memo is about, from its basis: a page for any other issuer never shows it.
 */
export interface DatedPin {
  digest: string;
  reviewDigest: string;
  asOf: string;
  cik: string;
  company: string;
  stale?: string[];
  withdrawn?: string;
}

/**
 * Reviewed memos a later check found to describe the valuation wrongly, by review checksum: the reviewDigest of
 * reviewKey(ticker, memo), which a dated pin carries. Only that exact memo is withdrawn: a memo reviewed later in its
 * place has its own checksum and is not. The detail is for the memo-rewrite lane (npm run memos:stale), never the page.
 */
export const CORRECTIONS: Readonly<Record<string, { ticker: string; detail: string }>> = {
  // GM's memo of the Dec 11, 2026 close (decision 4 of the memo plan, Dec 21, 2026).
  "110fb85e43fd07411bc16566549aced5bd4eea544a7bad1a9ee87e9ceb105e23": {
    ticker: "GM",
    detail: "The memo gives net debt of $10,335 million, worked from consolidated debt less GM Financial's receivables: " +
      "a calculation the DCF does not use. The DCF takes the industrial business's own debt less its own cash, and adds " +
      "GM Financial at its price to book below enterprise value",
  },
};

/** Why a reviewed memo is withdrawn as a correction (CORRECTIONS), or undefined when it is not one. */
export function correction(ticker: string, reviewDigest: string | undefined): StaleReason | undefined {
  const found = reviewDigest !== undefined && Object.hasOwn(CORRECTIONS, reviewDigest) ? CORRECTIONS[reviewDigest]! : undefined;
  return found?.ticker === ticker ? { code: "correction", detail: found.detail } : undefined;
}

/** The pin's reasons when every one is a known rule, otherwise undefined: an unknown or empty list explains nothing. */
export function staleCodes(stale: readonly string[]): StaleCode[] | undefined {
  return stale.length && stale.every(code => (STALE_CODES as readonly string[]).includes(code)) ? [...stale] as StaleCode[] : undefined;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function isMemoDate(iso: unknown): iso is string {
  if (typeof iso !== "string" || !ISO.test(iso)) return false;
  const time = Date.parse(iso + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(iso);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "Dec 11, 2026" as the evidence labels write it, back to 2026-12-11. Null for anything else. */
export function isoDate(text: string): string | null {
  const match = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}), (\d{4})$/.exec(text);
  if (!match) return null;
  const iso = `${match[3]}-${pad(MONTHS.indexOf(match[1]!) + 1)}-${pad(Number(match[2]))}`;
  return isMemoDate(iso) ? iso : null;
}

/** A dollar amount as the evidence writes it, "$1,048.88" or "($55.19)", in cents. */
const AMOUNT = String.raw`(?:\(\$[\d,]+\.\d{2}\)|\$[\d,]+\.\d{2})`;
export function cents(text: string): number | null {
  const match = new RegExp(`^(\\()?\\$([\\d,]+)\\.(\\d{2})\\)?$`).exec(text);
  if (!match || /^\(/.test(text) !== /\)$/.test(text)) return null;
  const value = Number(match[2]!.replaceAll(",", "") + match[3]);
  return Number.isSafeInteger(value) ? (match[1] ? -value : value) : null;
}
const dollars = (amount: number) => "$" + amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A memo's evidence key read back: what it was written from, as of which close. */
export interface StoredEvidence {
  ticker: string;
  kind: "operating" | "specialist";
  asOf: string;
  /** The close, in cents. */
  price: number;
  /** As the memo's figures are found in: a specialist's dated close is appended, as when it was checked (scripts/briefs.ts). */
  facts: Fact[];
}

/**
 * The evidence key a memo was written from (evidenceKey in brief.ts): `[ticker, facts]` for an operating company, whose
 * facts carry the dated close; `["[ticker,price,asOf]", facts]` for a specialist, whose key carries it. Null if the key
 * is anything else, so a memo that cannot be dated is never shown as dated research.
 */
export function storedEvidence(evidence: string): StoredEvidence | null {
  let parsed: unknown;
  try { parsed = JSON.parse(evidence); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== "string" || !Array.isArray(parsed[1])) return null;
  const pairs = parsed[1] as unknown[];
  if (!pairs.every((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string")) return null;
  const facts: Fact[] = (pairs as [string, string][]).map(([label, value]) => ({ label, value }));
  const key = parsed[0];
  if (key.startsWith("[")) {
    let subject: unknown;
    try { subject = JSON.parse(key); } catch { return null; }
    if (!Array.isArray(subject) || subject.length !== 3) return null;
    const [ticker, price, asOf] = subject as [unknown, unknown, unknown];
    if (typeof ticker !== "string" || typeof price !== "number" || !(price > 0) || typeof asOf !== "string" || !ISO.test(asOf)) return null;
    const close = cents(dollars(price));
    if (close === null || !isoDate(longDay(asOf))) return null;
    return { ticker, kind: "specialist", asOf, price: close, facts: [...facts, { label: "Share price", value: dollars(price) }] };
  }
  const quotes = facts.filter((f) => f.label.startsWith("Share price, "));
  const asOf = quotes.length === 1 ? isoDate(quotes[0]!.label.slice("Share price, ".length)) : null;
  const price = quotes.length === 1 ? cents(quotes[0]!.value) : null;
  if (!asOf || price === null || !(price > 0)) return null;
  return { ticker: key, kind: "operating", asOf, price, facts };
}

const longDay = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;

/** The evidence labels a basis reads its headline and range from (memoFacts and each kind's memoFacts). */
export function anchorLabels(basis: Pick<MemoBasis, "kind" | "method" | "multiple">): { headline: string | null; range: string | null } {
  if (basis.kind !== "operating") return { headline: "Value per share", range: "Value per share" };
  const name = basis.multiple ? MULTIPLE_LABEL[basis.multiple] : null;
  const headline = basis.method === "dcf" ? "DCF value per share, base case"
    : Object.hasOwn(MULTIPLE_LABEL, basis.method) ? "Value per share on peers' median " + MULTIPLE_LABEL[basis.method as MultipleKind]
    : null;
  return { headline, range: name ? "Value per share on peers' " + name + ", lower to upper quartile" : null };
}

/**
 * The amounts a dated memo is compared on, from its stored evidence. Null when the evidence does not hold what its
 * basis says it does, so a memo that cannot be anchored is withdrawn rather than shown undated.
 */
export function memoAnchor(stored: StoredEvidence, basis: MemoBasis): MemoAnchor | null {
  const labels = anchorLabels(basis);
  const value = (label: string | null) => {
    if (!label) return undefined;
    const found = stored.facts.filter((f) => f.label === label);
    return found.length === 1 ? found[0]!.value : undefined;
  };
  if (basis.kind !== "operating") {
    // "$244.79 ($206.03 to $298.01)": the central estimate, then the modeled range. "Withheld": no value was published.
    const text = value(labels.headline);
    if (text === undefined) return null;
    if (text === "Withheld") return { asOf: stored.asOf, price: stored.price, headline: null, range: null };
    const match = new RegExp(`^(${AMOUNT})(?: \\((${AMOUNT}) to (${AMOUNT})\\))?$`).exec(text);
    if (!match) return null;
    const range = match[2] ? [cents(match[2])!, cents(match[3]!)!] as const : null;
    return { asOf: stored.asOf, price: stored.price, headline: cents(match[1]!), range };
  }
  // A withheld valuation states no value per share by any method, so the evidence has no headline figure.
  let headline: number | null = null;
  const stated = value(labels.headline);
  if (stated !== undefined) {
    headline = cents(stated);
    if (headline === null) return null;
  }
  let range: readonly [number, number] | null = null;
  const between = value(labels.range);
  if (between !== undefined) {
    const match = new RegExp(`^(${AMOUNT}) to (${AMOUNT})$`).exec(between);
    if (!match) return null;
    range = [cents(match[1]!)!, cents(match[2]!)!];
  }
  return { asOf: stored.asOf, price: stored.price, headline, range };
}

/**
 * More than 10% either way from an amount stated to the cent: exactly 10% is not a move. The bounds are exact in
 * tenths of a cent, so a boundary written as a decimal compares as written. An amount of zero moves on any change.
 */
export function movedOver10(thenCents: number, now: number): boolean {
  if (!Number.isFinite(now)) return true;
  const a = (thenCents * 9) / 1000, b = (thenCents * 11) / 1000;
  return now < Math.min(a, b) || now > Math.max(a, b);
}

/** Where a price stands against a value: below, at or above it. */
const side = (price: number, value: number) => Math.sign(price - value);
/** Where a price stands against a range: below, inside (inclusive) or above it. */
const place = (price: number, [low, high]: readonly [number, number]) => (price < Math.min(low, high) ? -1 : price > Math.max(low, high) ? 1 : 0);

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

const usd = (amountCents: number) => (amountCents < 0 ? "-" : "") + dollars(Math.abs(amountCents) / 100);
const unrounded = (amount: number) => (amount < 0 ? "-" : "") + dollars(Math.abs(amount));

/**
 * Why a dated memo no longer describes the company, by rule. Empty: it stays on the page, dated. The detail is for
 * the memo-rewrite lane (npm run memos:stale) and states the figures on both sides; the page shows STALE_TEXT only.
 */
export function staleReasons(basis: MemoBasis, anchor: MemoAnchor, now: MemoNow): StaleReason[] {
  const reasons: StaleReason[] = [];
  const add = (code: StaleCode, detail: string) => reasons.push({ code, detail });
  if (now.held) add("filing-hold", "Withheld pending review");
  if ((basis.report?.accession ?? null) !== (now.report?.accession ?? null)) {
    const was = basis.report ? `${basis.report.form} filed ${basis.report.filed} (SEC ${basis.report.accession})` : "none";
    const is = now.report ? `${now.report.form} filed ${now.report.filed} (SEC ${now.report.accession})` : "none";
    add("new-report", `Latest periodic report was ${was}, now ${is}`);
  }
  if (!now.held && basis.method !== now.method) add("method", `Headline method was ${basis.method}, now ${now.method}`);
  if (now.price !== null && movedOver10(anchor.price, now.price)) add("price-move", `Share price ${usd(anchor.price)} at ${anchor.asOf}, now ${unrounded(now.price)} at ${now.asOf}`);
  // A filing hold masks the valuation, including the lens used to select a peer range.
  if (!now.held) {
    if ((anchor.headline === null) !== (now.headline === null)) {
      add("headline-availability", `Headline value was ${anchor.headline === null ? "withheld" : usd(anchor.headline)}, now ${now.headline === null ? "withheld" : unrounded(now.headline)}`);
    } else if (anchor.headline !== null && now.headline !== null && movedOver10(anchor.headline, now.headline)) {
      add("headline-move", `Headline value ${usd(anchor.headline)}, now ${unrounded(now.headline)}`);
    }
    // Reaching the value from either side counts: a memo about a premium no longer describes a price at the value.
    if (now.price !== null && anchor.headline !== null && now.headline !== null && side(anchor.price, anchor.headline) !== side(now.price, now.headline)) {
      add("price-crossed-headline", `Price ${usd(anchor.price)} against ${usd(anchor.headline)}, now ${unrounded(now.price)} against ${unrounded(now.headline)}`);
    }
    if (now.price !== null && basis.multiple === now.multiple && anchor.range && now.range) {
      // Both sides in their own units: the stored amounts in cents, the model now in dollars.
      if (place(anchor.price, anchor.range) !== place(now.price, now.range)) {
        add("price-crossed-range", `Price ${usd(anchor.price)} against ${usd(anchor.range[0])} to ${usd(anchor.range[1])}, now ${unrounded(now.price)} against ${unrounded(now.range[0])} to ${unrounded(now.range[1])}`);
      }
    }
  }
  if ((basis.transaction ?? null) !== (now.transaction ?? null)) {
    add("transaction-note", basis.transaction === null ? "A transaction note was added" : now.transaction === null ? "The transaction note was removed" : "The transaction note was revised");
  }
  const age = daysBetween(anchor.asOf, now.asOf);
  if (age >= STALE_AFTER_DAYS) add("age", `${age} days since the ${anchor.asOf} close`);
  return reasons;
}

/** Matching evidence cannot restore a withdrawn review. Even a malformed withdrawal must go through withdrawal(). */
export function hasWithdrawal(prior: DatedPin | undefined, memo: { digest: string; reviewDigest?: string }): boolean {
  return prior !== undefined && prior.digest === memo.digest && prior.reviewDigest === memo.reviewDigest &&
    (prior.stale !== undefined || prior.withdrawn !== undefined);
}

/**
 * Whether a dated memo is withdrawn at this close, and since when. Withdrawal is one-way: the prior index's pin carries
 * its reasons and its first close forward for as long as it belongs to exactly the same reviewed memo (both digests),
 * so a hold that clears or a price that comes back never restores it; only a new reviewed memo starts afresh. Reasons
 * are merged and kept in rule order. Undefined: not withdrawn. Null: the prior pin cannot be read, which must stop the
 * run rather than drop a withdrawal.
 */
export function withdrawal(prior: DatedPin | undefined, memo: { digest: string; reviewDigest: string }, reasons: readonly StaleCode[],
  asOf: string): { stale: StaleCode[]; withdrawn: string } | undefined | null {
  let carried: StaleCode[] = [];
  let since: string | undefined;
  if (prior && hasWithdrawal(prior, memo)) {
    const codes = prior.stale === undefined ? undefined : staleCodes(prior.stale);
    if (!codes || !isMemoDate(prior.withdrawn) || prior.withdrawn < prior.asOf || prior.withdrawn > asOf) return null;
    carried = codes;
    since = prior.withdrawn;
  }
  const stale = STALE_CODES.filter((code) => carried.includes(code) || reasons.includes(code));
  return stale.length ? { stale, withdrawn: since ?? asOf } : undefined;
}

/** The close as the page names it: "Dec 11, 2026 close". */
export const closeLabel = (asOf: string) => longDay(asOf) + " close";

/** The period shown beside a stored figure: its close, unless the figure's label already names that day. */
export const closePeriod = (label: string, asOf: string): string | undefined => label.includes(longDay(asOf)) ? undefined : closeLabel(asOf);

/** The reasons as one clause for the page, in words only: "the share price moved more than 10% and a transaction note changed". */
export function staleSentence(reasons: readonly StaleCode[]): string {
  const words = [...new Set(reasons)].map((code) => STALE_TEXT[code]);
  if (words.length <= 1) return words[0] ?? "";
  return words.slice(0, -1).join(", ") + " and " + words.at(-1);
}
