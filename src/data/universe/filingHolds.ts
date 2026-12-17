import { filingUrl } from "../model";
import { noteKind } from "./filingRules";
import register from "./pending-filings.json";

// SEC filings the Friday refresh's standing rules withhold (filingRules.ts). Each issuer named here keeps its last
// published valuation, marked as held, until a reviewer records a decision in scripts/refresh/reviewedEvents.ts or its
// saved statements include a 10-Q or 10-K for a period that ended on or after the filing (filingReflected). No new
// valuation is published for it in the meantime. Written only by the refresh stage (scripts/refresh/stageData.ts) and
// validated there and in manifest.ts.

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
 * A filing the refresh's standing rules routed to the filed statements (disposition "filed-basis", filingRules.ts): an
 * earnings release, a pending-deal filing or a filing no rule covers (D6). The issuer publishes on its last filed 10-Q
 * or 10-K and none of the filing's figures is used. It stays listed until a periodic report that reflects it reaches
 * the saved statements (filingReflected).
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

/** The statements a company's values rest on: its latest periodic report and the period of its last twelve months. */
export type StatementBasis = { form: string | null; accession: string | null; filed: string | null; period: string | null };
/** A filing the statements cite. `cik` is set only when another registrant filed it (Athene's reports in Apollo's). */
type Filed = { form: string; accession: string; filed: string; cik?: string };
/** A 10-Q or 10-K, a transition report or an amendment of one: the only filings that can reflect an earnings release. */
export const PERIODIC_REPORT = /^10-[KQ]T?(\/A)?$/;
/**
 * The issuer's (`cik`) most recently filed periodic report. An 8-K the statements cite is never the basis, and neither
 * is a report another registrant filed: a subsidiary's 10-Q says nothing about the issuer's own release.
 */
export function latestPeriodic<T extends Filed>(filings: readonly T[], cik: string): T | undefined {
  return filings.filter(f => PERIODIC_REPORT.test(f.form) && (f.cik === undefined || f.cik === cik))
    .toSorted((a, b) => b.filed.localeCompare(a.filed))[0];
}
/** The same basis the Terminal row carries (src/terminal/facts.ts): the issuer's latest periodic report, and the LTM end. */
export function statementBasis(company: { identity: { cik: string }; filings: readonly Filed[];
  ltm: { incomeStatement?: { date: string } | null } }): StatementBasis {
  const latest = latestPeriodic(company.filings, company.identity.cik);
  return { form: latest?.form ?? null, accession: latest?.accession ?? null, filed: latest?.filed ?? null,
    period: company.ltm.incomeStatement?.date ?? null };
}
const DAY = 86_400_000;
/**
 * Whether the saved statements reflect a filing, so its hold or note retires by itself (plan P3, Dec 17 2026): they
 * include a periodic report for a period that ended on or after the filing date. A report for an older period never
 * reflects one, however late it was filed (audit I8: a 10-K/A for the prior year retires nothing). An earnings release
 * announces a period that has already ended, so the report for that period reflects it too: one filed on or after the
 * release (`filed`, the issuer's own latest 10-Q or 10-K) whose period (`period`, the statements' last twelve months)
 * ended at most 100 days before it.
 */
export function filingReflected(event: FilingCitation, basis: Pick<StatementBasis, "filed" | "period"> | null | undefined): boolean {
  const period = basis?.period ?? null;
  if (period === null) return false;
  if (period >= event.filed) return true;
  return noteKind(event) === "release" && basis!.filed !== null && basis!.filed >= event.filed &&
    Date.parse(event.filed) - Date.parse(period) <= 100 * DAY;
}
/** The listed filings the company's saved statements do not yet reflect. */
export function pendingReleases(ticker: string, basis: StatementBasis, from: FilingRegister = saved): FiledRelease[] {
  return from.releases.filter(row => row.ticker === ticker && !filingReflected(row.event, basis));
}
export const registerDate = (from: FilingRegister = saved): string => from.asOf;

export const filingLink = (event: FilingCitation): string => filingUrl(event.cik, event.accession) + event.accession + "-index.html";

const usd = (value: number) =>
  "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** "8-K items 2.01, 9.01 filed Dec 15, 2026 (SEC 0001234567-26-000123)": form, date and accession, as filed. */
/** The form as readers see it. The queue labels a form it has no rule for "OTHER" (or "OTHER/A" for an amendment). */
export function formName(form: string): string {
  return form === "OTHER" ? "SEC filing" : form === "OTHER/A" ? "SEC filing amendment" : form;
}

export function filingLabel(event: FilingCitation): string {
  const items = event.items.length ? " items " + event.items.join(", ") : "";
  return formName(event.form) + items + " filed " + day(event.filed) + " (SEC " + event.accession + ")";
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

/** Filings a hold's reason cites by name. The company page and the register list every one. */
export const CITED_FILINGS = 3;
/**
 * The cited reason: what is held, at which values, and the filings awaiting review with their links. The company
 * lens carries it as the withholding reason, which every surface prefixes with "Valuation withheld.", and the memo
 * evidence and the Terminal note quote it, so its length is bounded however many filings are pending: the first
 * CITED_FILINGS by name, then a count.
 */
export function holdReason(hold: FilingHold): string {
  const filings = hold.events.slice(0, CITED_FILINGS).map(({ event }) => filingLabel(event) + " " + filingLink(event));
  const more = hold.events.length - filings.length;
  return [
    HOLD_REASON,
    heldValuation(hold.held),
    "Awaiting review: " + filings.join("; ") + (more ? "; and " + more + " more SEC " + (more > 1 ? "filings" : "filing") +
      ", each listed on the company page" : "") + ".",
    "No new valuation is published until a reviewer records a decision or a saved 10-Q or 10-K covers a period ending " +
      "on or after " + (hold.events.length > 1 ? "each filing" : "the filing") + ".",
  ].join(" ");
}

export const holdNote = (hold: FilingHold): string => "Valuation withheld. " + holdReason(hold);

/**
 * The hold a published row is masked under, in `from`: the saved register unless the caller passes the register its
 * rows were published with. Only a row whose note is exactly that hold's note has one, so an unmasked model row, or a
 * row masked under another register, never borrows a hold's citation.
 */
export function rowHold(row: { ticker: string; note: string | null }, from: FilingRegister = saved): FilingHold | undefined {
  const hold = filingHold(row.ticker, from);
  return hold && row.note === holdNote(hold) ? hold : undefined;
}

/** What a noted filing is, for headings and summaries: "Earnings release", "Pending transaction", "SEC filing". */
export function noteTitle(event: FilingCitation): string {
  const kind = noteKind(event);
  return kind === "deal" ? "Pending transaction" : kind === "filing" ? "SEC filing" : "Earnings release";
}

/**
 * The cited note for a filing on the filed statements. Not a hold: prices and the model are this week's; only the
 * filing's own figures wait for a periodic report.
 * - An earnings release: "Earnings release 8-K items 2.02, 9.01 filed Dec 15, 2026 (SEC …) is not yet reflected. Values
 *   use the filed statements for the period ended Sep 30, 2026, last filed Nov 5, 2026 (10-Q, SEC …)."
 * - A pending deal: "Pending transaction: 425 filed Dec 14, 2026 (SEC …). Values are standalone and use the filed
 *   statements for the period ended …, last filed … (10-Q, SEC …). They include no effect of the transaction."
 * - A filing no rule covers (D6): "8-K items 8.01, 9.01 filed Dec 15, 2026 (SEC …) has not been reviewed. Values use
 *   the filed statements for the period ended …, last filed … (10-Q, SEC …), and do not reflect it."
 */
export function releaseNote(release: FiledRelease, basis: StatementBasis): string {
  const period = basis.period ? " for the period ended " + day(basis.period) : "";
  const filing = basis.filed
    ? ", last filed " + day(basis.filed) + (basis.form || basis.accession ? " (" + [basis.form, basis.accession && "SEC " + basis.accession].filter(Boolean).join(", ") + ")" : "")
    : "";
  if (noteKind(release.event) === "deal")
    return "Pending transaction: " + filingLabel(release.event) + ". Values are standalone and use the filed statements" + period +
      filing + ". They include no effect of the transaction.";
  if (noteKind(release.event) === "filing")
    return filingLabel(release.event) + " has not been reviewed. Values use the filed statements" + period + filing +
      ", and do not reflect it.";
  return "Earnings release " + filingLabel(release.event) + " is not yet reflected. Values use the filed statements" + period + filing + ".";
}

/** One line for tables and summaries. */
export function holdSummary(hold: FilingHold): string {
  const held = hold.held;
  const value = held && finite(held.value)
    ? "Held at the " + day(held.asOf) + " published " + usd(held.value) + (held.method ? " (" + held.method + ")" : "")
    : "Valuation withheld";
  const count = hold.events.length;
  const form = hold.events[0] ? formName(hold.events[0].event.form) : "SEC filing";
  // "an SEC filing", "an SEC filing amendment" (an unfamiliar form's), "an SEC 8-K/A filing".
  const one = form.startsWith("SEC filing") ? "an " + form : "an SEC " + form + " filing";
  return value + " pending review of " + (count > 1 ? count + " SEC filings" : one) + ".";
}

/**
 * The published Terminal row for a held issuer: the model's valuation fields blanked and the cited note in their
 * place. Quotes, filed figures and observed market ratios are unchanged. The same note reaches the company page,
 * the memo evidence and the workbook through the company lens (src/workspace/load.ts). `hold` is required: a caller
 * with its own register passes that register's hold, and undefined means not held, never the saved register's.
 */
export function publishedRow<T extends {
  ticker: string; state: string; note: string | null; value: number | null; method: string | null; gap: number | null;
  valuation?: { dcf: number | null; evEbitda: number | null; priceEarnings: number | null; review: string | null };
}>(row: T, hold: FilingHold | null | undefined): T {
  if (!hold || row.state === "closed") return row;
  return {
    ...row, state: "review", note: holdNote(hold), value: null, method: null, gap: null,
    ...(row.valuation ? { valuation: { dcf: null, evEbitda: null, priceEarnings: null, review: holdReason(hold) } } : {}),
  };
}
