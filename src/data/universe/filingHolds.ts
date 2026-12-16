import { filingUrl } from "../model";
import register from "./pending-filings.json";

// SEC filings the Friday refresh could not route on its own. Each issuer named
// here keeps its last published valuation, marked as held, until a reviewer
// records a decision in scripts/refresh/reviewedEvents.ts. No new valuation is
// published for it in the meantime. Written only by the refresh stage
// (scripts/refresh/stageData.ts) and validated there and in manifest.ts.

export type FilingCitation = {
  cik: string;
  accession: string;
  form: string;
  filed: string;
  items: readonly string[];
  classification: string;
};
/** The headline the site last published before the hold, from that release's Terminal row. */
export type HeldValuation = {
  asOf: string;
  price: number | null;
  value: number | null;
  method: string | null;
  gap: number | null;
};
export type FilingHold = {
  ticker: string;
  /** Null only for an outside peer, which has no published valuation of its own. */
  held: HeldValuation | null;
  events: { symbol: string; event: FilingCitation }[];
};
/**
 * An earnings release the refresh routed automatically to the filed statements (disposition "filed-basis"): the
 * issuer publishes on its last filed 10-Q or 10-K and none of the release's figures is used. It stays listed until a
 * periodic report filed on or after the release reaches the saved statements.
 */
export type FiledRelease = { ticker: string; symbol: string; event: FilingCitation };
export type FilingRegister = { schema: 1; asOf: string; issuers: FilingHold[]; releases: FiledRelease[] };

const saved = register as FilingRegister;

/** Every Terminal, company page, memo and workbook surface reads its note from here. */
export const HOLD_REASON = "Pending SEC review.";
/** The start of a held issuer's Terminal note, as every withheld valuation's: "Valuation withheld. " and its reason. */
export const HOLD_PREFIX = "Valuation withheld. " + HOLD_REASON;

export function filingHold(ticker: string, from: FilingRegister = saved): FilingHold | undefined {
  return from.issuers.find(row => row.ticker === ticker);
}
export const heldTickers = (from: FilingRegister = saved): string[] => from.issuers.map(row => row.ticker);

/** The statements a company's values rest on: its latest SEC filing and the period of its last twelve months. */
export type StatementBasis = { form: string | null; accession: string | null; filed: string | null; period: string | null };
type Filed = { form: string; accession: string; filed: string };
/** The same basis the Terminal row carries (src/terminal/facts.ts): the most recently filed report, and the LTM end. */
export function statementBasis(company: { filings: readonly Filed[]; ltm: { incomeStatement?: { date: string } | null } }): StatementBasis {
  const latest = company.filings.toSorted((a, b) => b.filed.localeCompare(a.filed))[0];
  return { form: latest?.form ?? null, accession: latest?.accession ?? null, filed: latest?.filed ?? null,
    period: company.ltm.incomeStatement?.date ?? null };
}
/** A release is reflected once a report filed on or after it is in the saved statements. */
export const releaseReflected = (release: FiledRelease, filed: string | null): boolean => filed !== null && filed >= release.event.filed;
/** The listed earnings releases the company's saved statements do not yet reflect. */
export function pendingReleases(ticker: string, basis: StatementBasis, from: FilingRegister = saved): FiledRelease[] {
  return from.releases.filter(row => row.ticker === ticker && !releaseReflected(row, basis.filed));
}
export const registerDate = (from: FilingRegister = saved): string => from.asOf;

export const filingLink = (event: FilingCitation): string => filingUrl(event.cik, event.accession) + event.accession + "-index.html";

const usd = (value: number) =>
  "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** "8-K items 2.01, 9.01 filed Dec 15, 2026 (SEC 0001234567-26-000123)": form, date and accession, as filed. */
export function filingLabel(event: FilingCitation): string {
  const items = event.items.length ? " items " + event.items.join(", ") : "";
  // The queue labels a form it has no rule for "OTHER"; readers see a plain name and the accession link.
  const form = event.form === "OTHER" ? "SEC filing" : event.form;
  return form + items + " filed " + day(event.filed) + " (SEC " + event.accession + ")";
}

/** What was last published, in words, with its date and the close it was measured against. Never a current value. */
export function heldValuation(held: HeldValuation | null): string {
  if (!held) return "This outside peer has no published valuation.";
  const at = day(held.asOf);
  if (!finite(held.value)) return "No valuation per share was published at the " + at + " close, so none is shown.";
  const method = held.method ? " (" + held.method + ")" : "";
  const close = finite(held.price) ? " against a " + usd(held.price) + " close" : "";
  return "Last published " + at + ": " + usd(held.value) + " per share" + method + close + ".";
}

/**
 * The full cited reason: what is held, at which values, and every filing awaiting review with its link. The company
 * lens carries it as the withholding reason, which every surface prefixes with "Valuation withheld."
 */
export function holdReason(hold: FilingHold): string {
  const filings = hold.events.map(({ event }) => filingLabel(event) + " " + filingLink(event));
  return [
    HOLD_REASON,
    heldValuation(hold.held),
    "Awaiting review: " + filings.join("; ") + ".",
    "The refresh could not route " + (filings.length > 1 ? "these filings" : "this filing") +
      " automatically, so no new valuation is published until a reviewer records a decision.",
  ].join(" ");
}

export const holdNote = (hold: FilingHold): string => "Valuation withheld. " + holdReason(hold);

/** The lead title of a held specialist's overview: what the page says in place of a current value. */
export function heldTitle(name: string): string {
  return name + "'s valuation is withheld pending SEC review. The figures below are diagnostics on current inputs";
}

/**
 * "Earnings release 8-K items 2.02, 9.01 filed Dec 15, 2026 (SEC …) is not yet reflected. Values use the statements
 * for the period ended Sep 30, 2026, last filed Nov 5, 2026 (10-Q, SEC …)." Not a hold: prices and the model are this
 * week's; only the release's own figures wait for the periodic report.
 */
export function releaseNote(release: FiledRelease, basis: StatementBasis): string {
  const period = basis.period ? " for the period ended " + day(basis.period) : "";
  const filing = basis.filed
    ? ", last filed " + day(basis.filed) + (basis.form || basis.accession ? " (" + [basis.form, basis.accession && "SEC " + basis.accession].filter(Boolean).join(", ") + ")" : "")
    : "";
  return "Earnings release " + filingLabel(release.event) + " is not yet reflected. Values use the filed statements" + period + filing + ".";
}

/** One line for tables and summaries. */
export function holdSummary(hold: FilingHold): string {
  const held = hold.held;
  const value = held && finite(held.value)
    ? "Held at the " + day(held.asOf) + " published " + usd(held.value) + (held.method ? " (" + held.method + ")" : "")
    : "Valuation withheld";
  const count = hold.events.length;
  return value + " pending review of " + (count > 1 ? count + " SEC filings" : "an SEC " + hold.events[0]?.event.form + " filing") + ".";
}

/**
 * The published Terminal row for a held issuer: the model's valuation fields blanked and the cited note in their
 * place. Quotes, filed figures and observed market ratios are unchanged. The same note reaches the company page,
 * the memo evidence and the workbook through the company lens (src/workspace/load.ts).
 */
export function publishedRow<T extends {
  ticker: string; state: string; note: string | null; value: number | null; method: string | null; gap: number | null;
  valuation?: { dcf: number | null; evEbitda: number | null; priceEarnings: number | null; review: string | null };
}>(row: T, hold: FilingHold | undefined = filingHold(row.ticker)): T {
  if (!hold || row.state === "closed") return row;
  return {
    ...row, state: "review", note: holdNote(hold), value: null, method: null, gap: null,
    ...(row.valuation ? { valuation: { dcf: null, evEbitda: null, priceEarnings: null, review: holdReason(hold) } } : {}),
  };
}
