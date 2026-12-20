import { filingUrl } from "../model";
import { noteKind } from "./filingRules";
import register from "./pending-filings.json";

// SEC filings the Friday refresh's standing rules withhold (filingRules.ts), and issuers whose own model or periodic
// report failed a weekly check (`checks`, plan P4, owner decision D2). Each issuer named here keeps its last published
// valuation, marked as held. A filing holds it until a reviewer records a decision in scripts/refresh/reviewedEvents.ts
// or its saved statements include its own 10-Q or 10-K for a period that ended on or after the filing (filingReflected);
// a failed check until a later weekly run's checks pass for it (scripts/refresh/containment.ts). No new valuation is
// published for it in the meantime. Written only by the refresh stage (scripts/refresh/stageData.ts) and validated there
// and in manifest.ts.

export type FilingCitation = {
  cik: string;
  accession: string;
  form: string;
  filed: string;
  items: readonly string[];
  classification: string;
  /** A current report whose item list was not read in full: `items` are the codes it does name. */
  unreadItems?: boolean;
};
/** The headline the site last published before the hold, from that release's Terminal row. */
export type HeldValuation = {
  asOf: string;
  price: number | null;
  value: number | null;
  method: string | null;
  gap: number | null;
};
/** The periodic report a contained issuer's statements could not read: its form, accession, dates and period. */
export type ReportCitation = { cik: string; accession: string; form: string; filed: string; accepted: string; period: string };
/**
 * What a weekly run found wrong with one issuer's own model or periodic report (plan P4, owner decision D2): the issuer
 * is withheld at its last published value instead of the whole release. Never carries a value the run computed.
 * - method: the headline's valuation method changed (`from` and `to`, the prior run's model and this one's);
 * - check: a model check it passed at the prior run fails (`subject`, the check's id);
 * - availability: the model gained or lost its value per share (`subject` "value", `from`/`to` "available" or
 *   "unavailable") or what it can value changed (`subject`, the field);
 * - sign: the value per share changed sign or left zero;
 * - beta: a beta input moved the value or a peer beta beyond the review limit (`subject`, the input: "valuation" for
 *   the beta step over its limit, "headline" for a move over 10% the beta inputs drove);
 * - report: a newly filed 10-Q or 10-K did not tie, could not be read, or came with a second report (`subject` "tie",
 *   "mapping" or "multiple"), or an amended or transition report was filed (`subject` "form"; `report`). Each unread
 *   report is its own check.
 */
export type ContainmentKind = "method" | "check" | "availability" | "sign" | "beta" | "report";
export type Containment = {
  kind: ContainmentKind;
  /** The Friday session whose weekly run first withheld the issuer for this reason. */
  since: string;
  subject: string;
  from?: string | null;
  to?: string | null;
  report?: ReportCitation;
  reconciliation?: { gate: string; period: string };
  /** A share split the run could not confirm (`subject` SHARE_SPLIT_CHECK), and why: see HeldSplit. */
  split?: HeldSplit;
};
/**
 * A share split the price source lists that a weekly run does not apply on its own (scripts/refresh/splitReview.ts): its
 * effective date and ratio (`numerator` new shares for `denominator` old ones), `reportedAfter`, the release it predates
 * that did not reflect it (the source reported it late), and `irregular`, a ratio that is not a regular share split, as a
 * spin-off or distribution price adjustment is often listed. The statements are not restated for it until it is reviewed.
 */
export type HeldSplit = { date: string; numerator: number; denominator: number; reportedAfter: string | null; irregular: boolean; reason?: "specialist restatement" | "conflicting ratio" | "unreconciled close" };
/**
 * Why one issuer is not updated this week (owner policy, Dec 20 2026: one company's problem never holds the whole
 * release; scripts/refresh/carried.ts):
 * - identity: the SEC ticker directory no longer lists `symbol` under its pinned CIK. `listed` is what it lists now
 *   (none: missing; one other registrant: changed; more than one: ambiguous) and `filing` the successor's 8-K12B or
 *   8-K12G3 where the SEC lists one. The issuer is never moved to another CIK automatically.
 * - override: a reviewed mapping rule (`basis`) applies through the period ended `through`, and the saved statements now
 *   run to `period`.
 * - contained: a containment of its own filing data (`check`). `rule` names the reviewed mapping rule and `reviewed` the
 *   hand-reviewed figure sets an unread report runs past (scripts/refresh/reviewedFigures.ts): the report waits for them
 *   to be reviewed again.
 */
export type CarryReason =
  | { kind: "identity"; symbol: string; cik: string; listed: { cik: string; title: string | null }[];
      filing: { form: string; accession: string; filed: string } | null }
  | { kind: "override"; basis: string; through: string; period: string | null }
  /** Contained for its own filing data (scripts/refresh/pendingFilings.ts filingContainment): the check it mirrors. */
  | { kind: "contained"; check: Containment; rule?: { basis: string; through: string }; reviewed?: ReviewedFigures[] };
/**
 * Hand-reviewed, evidence-hashed figure sets tied to a filing period (scripts/refresh/disclosures.ts), in the words every
 * surface names them by. A new 10-Q or 10-K past one is not read into the statements until the set is reviewed again
 * (scripts/refresh/reviewedFigures.ts).
 */
export const REVIEWED_FIGURES = {
  "affiliate": "equity-method affiliate",
  "captive-finance": "captive finance",
  "combined-ratio": "insurer combined ratio",
  "ford-credit": "Ford Credit",
  "parts-text": "sum-of-the-parts filing text",
  "reit-affo": "REIT AFFO",
  "reit-ffo": "REIT FFO",
  "reit-lines": "REIT filing text",
  "utility": "utility",
} as const;
/** One reviewed figure set an unread report runs past: the set and the period it was reviewed through. */
export type ReviewedFigures = { figures: keyof typeof REVIEWED_FIGURES; through: string };
/** The containment check for a figure no filing can date (scripts/refresh/pendingFilings.ts SOURCE_DATES). */
const SOURCE_DATES_CHECK = "filing:sourceDates";
/** The containment check for a share split the run cannot confirm (scripts/refresh/pendingFilings.ts SHARE_SPLIT). */
export const SHARE_SPLIT_CHECK = "filing:shareSplit";
/** Whether a check holds a share split (splitText says which and why). */
export const heldSplit = (check: Pick<Containment, "kind" | "subject" | "split">): check is Containment & { split: HeldSplit } =>
  check.kind === "check" && check.subject === SHARE_SPLIT_CHECK && !!check.split;
/** A carry reason's identity within its issuer (scripts/refresh/pendingFilings.ts carryKey), for lists and keys. */
/** The checks a hold lists as the model review's: all but those a carry already names (its filing data's containment). */
export const modelChecks = (hold: Pick<FilingHold, "checks" | "carry">): readonly Containment[] => (hold.checks ?? []).filter(check =>
  !hold.carry?.reasons.some(r => r.kind === "contained" && containmentKey(r.check) === containmentKey(check)));
export const carryReasonKey = (reason: CarryReason): string => reason.kind === "identity" ? "identity/" + reason.symbol
  : reason.kind === "override" ? "override/" + reason.through : "contained/" + containmentKey(reason.check);
/**
 * An issuer carried forward: since which run, why, and the release whose published values it keeps (`from`: that
 * release's date and the digests of the company file and Terminal row it published, which the release stores byte for
 * byte). `from` is null when it had no good published values to keep: it is then withheld instead, with the reason.
 */
export type Carry = { since: string; reasons: CarryReason[]; from: { asOf: string; snapshot: string; row: string } | null;
  /** While an identity reason leaves its SEC submissions unread: the release through which they were last read. */
  observed?: string };
export type FilingHold = {
  ticker: string;
  /** Null only for an outside peer, which has no published valuation of its own. */
  held: HeldValuation | null;
  /** Filings awaiting review; empty when only a failed check holds the issuer. */
  events: { symbol: string; event: FilingCitation }[];
  /** Checks the issuer's own model or report failed (plan P4); absent when only filings hold it. */
  checks?: Containment[];
  /** Not updated this run, and carried forward from its last good release (`carry.from`) or withheld without one. */
  carry?: Carry;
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
/** An issuer held only because its own model or report failed a weekly check (plan P4). */
export const CHECK_REASON = "Pending model review.";
/** Held for both. */
export const BOTH_REASON = "Pending SEC and model review.";
/** Not updated this week (carried.ts): withheld only where it has no good published values to carry forward. */
export const CARRY_REASON = "Not updated this week.";
/** The start of a held issuer's Terminal note, as every withheld valuation's: "Valuation withheld. " and its reason. */
export const HOLD_PREFIX = "Valuation withheld. " + HOLD_REASON;
/** Every held issuer's Terminal note starts with one of these, whichever held it. */
export const HOLD_PREFIXES: readonly string[] = [HOLD_REASON, CHECK_REASON, BOTH_REASON, CARRY_REASON].map(reason => "Valuation withheld. " + reason);
export const isHoldNote = (note: string | null | undefined): boolean => !!note && HOLD_PREFIXES.some(prefix => note.startsWith(prefix));
/**
 * Every carried issuer's Terminal note starts with its flag and a colon: "Not updated this week: " or, once escalated,
 * "Not updated for 5 weeks: ". Its values are shown, from the release the note dates.
 */
export const CARRIED_PREFIX = "Not updated this week: ";
export const isCarriedNote = (note: string | null | undefined): boolean => !!note && /^Not updated (?:this week|for \d+ weeks): /.test(note);
/**
 * Weeks after which a carried issuer's flag escalates: "Not updated for 4 weeks" in the Terminal and the market dates,
 * instead of "Not updated this week". It never changes what is published; a reviewer should resolve or remove it.
 */
export const CARRY_ESCALATION_WEEKS = 4;
/** The release a carried issuer's published values come from, or null where it is not carried (or has none to carry). */
export const carriedFrom = (hold: Pick<FilingHold, "carry"> | null | undefined): Carry["from"] => hold?.carry?.from ?? null;
/**
 * Every member the release carries (scripts/refresh/carried.ts), in ticker order: the date its values are from (null where
 * it had none to carry and is withheld) and the run that first carried it. The status API and the market dates list them.
 */
/** The saved release's date: its register's. */
export const savedRegisterDate = (): string => saved.asOf;
export function carriedIssuers(from: FilingRegister = saved): { ticker: string; asOf: string | null; since: string; flag: string; reasons: string[] }[] {
  return from.issuers.filter(i => i.carry).map(i => ({
    ticker: i.ticker, asOf: i.carry!.from?.asOf ?? null, since: i.carry!.since,
    flag: i.carry!.from ? carriedFlag(i.carry!, from.asOf) : "Withheld", reasons: i.carry!.reasons.map(carryReasonText),
  }));
}
/** A check's identity within its issuer: its kind and subject, and for an unread report its accession, so every unread
 * report of an issuer is kept (scripts/refresh/pendingFilings.ts checkKey). */
export const containmentKey = (c: Pick<Containment, "kind" | "subject" | "report" | "split">): string =>
  c.kind + "/" + c.subject + (c.kind === "report" && c.report ? "/" + c.report.accession : "") + (c.split ? "/" + c.split.date : "");
/** Whether a hold names a failed check (plan P4) and whether it names a filing. */
export const contained = (hold: Pick<FilingHold, "checks">): boolean => !!hold.checks?.length;
const filed = (hold: Pick<FilingHold, "events">): boolean => hold.events.length > 0;
/** What the hold waits on, for headings and sentences: "SEC review", "model review" or "SEC and model review". */
export function heldFor(hold: Pick<FilingHold, "events" | "checks"> & Pick<FilingHold, "carry">): string {
  if (hold.carry) return carryFor(hold.carry);
  return contained(hold) ? (filed(hold) ? "SEC and model review" : "model review") : "SEC review";
}
/** A carry's review in words: "SEC identity review", "mapping review", "figure review", "filing data review" or several. */
function carryFor(carry: Carry): string {
  const kinds = [...new Set(carry.reasons.flatMap(r => r.kind === "identity" ? ["SEC identity"] : r.kind === "override" ? ["mapping"]
    : r.rule || r.reviewed ? [...(r.rule ? ["mapping"] : []), ...(r.reviewed ? ["figure"] : [])]
    : heldSplit(r.check) ? ["share split"] : ["filing data"]))];
  return series(kinds) + " review";
}
/** The hold's reason, as the Terminal note and every surface open it: "Pending SEC review." and the rest. */
export function pendingReason(hold: Pick<FilingHold, "events" | "checks"> & Pick<FilingHold, "carry">): string {
  if (hold.carry) return CARRY_REASON;
  return contained(hold) ? (filed(hold) ? BOTH_REASON : CHECK_REASON) : HOLD_REASON;
}

export function filingHold(ticker: string, from: FilingRegister = saved): FilingHold | undefined {
  return from.issuers.find(row => row.ticker === ticker);
}
/** A contained outside peer keeps its entire last good entry. Both peer surfaces show the same dated flag. */
export function outsidePeerFlag(asOf: string | null | undefined, session: string = saved.asOf) {
  return asOf && asOf < session
    ? { carriedAsOf: asOf, carried: "Share basis under review. Values are as of " + day(asOf) + "." }
    : {};
}
export const heldTickers = (from: FilingRegister = saved): string[] => from.issuers.map(row => row.ticker);

/** The statements a company's values rest on: its latest periodic report and the period of its last twelve months, and
 * the report that dates them (`covers`, the only evidence a hold or note expires on). */
export type StatementBasis = { form: string | null; accession: string | null; filed: string | null; period: string | null;
  covers: CoveringReport | null };
/**
 * The issuer's own 10-Q or 10-K whose own figures run latest, with the period they end: the end of the latest figure
 * over a period (an income or cash flow line, with a start) read from that report. A point-in-time figure never dates
 * one, since a cover page states shares outstanding weeks after the period ends.
 */
export type CoveringReport = { form: string; accession: string; period: string };
/** A filing the statements cite. `cik` is set only when another registrant filed it (Athene's reports in Apollo's). */
type Filed = { form: string; accession: string; filed: string; cik?: string; accepted?: string };
/** A 10-Q or 10-K, a transition report or an amendment of one: the only filings that can reflect an earnings release. */
export const PERIODIC_REPORT = /^10-[KQ]T?(\/A)?$/;
/** The issuer's own periodic report, never one another registrant filed (Athene's reports in Apollo's statements). */
const own = (f: Filed, cik: string) => PERIODIC_REPORT.test(f.form) && (f.cik === undefined || f.cik === cik);
/**
 * The issuer's (`cik`) most recently filed periodic report. An 8-K the statements cite is never the basis, and neither
 * is a report another registrant filed: a subsidiary's 10-Q says nothing about the issuer's own release.
 */
export function latestPeriodic<T extends Filed>(filings: readonly T[], cik: string): T | undefined {
  return filings.filter(f => own(f, cik)).toSorted((a, b) => b.filed.localeCompare(a.filed))[0];
}
type Statements = { incomeStatements: readonly object[]; cashFlowStatements: readonly object[] };
/** A company's saved statements, as much of them as dates its reports. */
export type SavedStatements = {
  identity: { cik: string };
  source?: { latestFiledPeriod?: string };
  filings: readonly Filed[];
  annual?: Statements;
  quarterly?: Statements;
  ltm: { incomeStatement?: ({ date: string } & object) | null; cashFlowStatement?: object | null };
};
type Source = { kind?: unknown; filing?: unknown; start?: unknown; end?: unknown };
/** The issuer's own periodic report whose figures run latest (CoveringReport), or null when no figure dates one. */
export function coveringReport(company: SavedStatements): CoveringReport | null {
  return coveringCitation(company)?.covers ?? null;
}

/** Keep the exact filing index for verification, even when several filings cover the same period. */
export function coveringCitation(company: SavedStatements): { index: number; covers: CoveringReport } | null {
  const ends = new Map<number, string>();
  const statements = [company.annual, company.quarterly].flatMap(set => [...set?.incomeStatements ?? [], ...set?.cashFlowStatements ?? []]);
  for (const statement of [...statements, company.ltm.incomeStatement, company.ltm.cashFlowStatement]) {
    for (const figure of Object.values(statement ?? {})) {
      const source = (figure as { source?: Source } | null)?.source;
      if (source?.kind !== "reported" || typeof source.filing !== "number" || typeof source.start !== "string" ||
        typeof source.end !== "string") continue;
      if (source.end > (ends.get(source.filing) ?? "")) ends.set(source.filing, source.end);
    }
  }
  let citation: { index: number; covers: CoveringReport } | null = null;
  for (const [index, filing] of company.filings.entries()) {
    const period = ends.get(index);
    if (period && own(filing, company.identity.cik) && (!citation || period > citation.covers.period))
      citation = { index, covers: { form: filing.form, accession: filing.accession, period } };
  }
  return citation;
}
/** The same basis the Terminal row carries (src/terminal/facts.ts): the issuer's latest periodic report, and the LTM end. */
export function statementBasis(company: SavedStatements): StatementBasis {
  const latest = latestPeriodic(company.filings, company.identity.cik);
  return { form: latest?.form ?? null, accession: latest?.accession ?? null, filed: latest?.filed ?? null,
    period: company.ltm.incomeStatement?.date ?? null, covers: coveringReport(company) };
}
/**
 * Whether the saved statements reflect a filing, so its hold or note expires by itself (plan P3, Dec 17 2026): they
 * include the issuer's own 10-Q or 10-K whose own figures run to a period that ended on or after the filing date
 * (`covers`). Nothing else is evidence: not the date the statements' last twelve months end, nor when a report was filed.
 * A report for an older period never reflects a filing, however late it was filed (audit I8: a 10-K/A for the prior
 * year retires nothing), and neither does the report for the period an earnings release announces, filed after it: a
 * release's own period is not in its metadata. Only the review supersedes a release by that report, in the same window
 * (transactionReview.ts supersedingReport, decision D5); a release noted instead waits for a later period's report.
 */
export function filingReflected(event: FilingCitation, basis: Pick<StatementBasis, "covers"> | null | undefined): boolean {
  return !!basis?.covers && basis.covers.period >= event.filed;
}
/** The listed filings the company's saved statements do not yet reflect. */
export function pendingReleases(ticker: string, basis: Pick<StatementBasis, "covers">, from: FilingRegister = saved): FiledRelease[] {
  return from.releases.filter(row => row.ticker === ticker && !filingReflected(row.event, basis));
}
export const registerDate = (from: FilingRegister = saved): string => from.asOf;

export const filingLink = (event: FilingCitation): string => filingUrl(event.cik, event.accession) + event.accession + "-index.html";

const usd = (value: number) =>
  "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A date as every note writes it: "Dec 11, 2026". */
export const day = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** "8-K items 2.01, 9.01 filed Dec 15, 2026 (SEC 0001234567-26-000123)": form, date and accession, as filed. */
/** The form as readers see it. The queue labels a form it has no rule for "OTHER" (or "OTHER/A" for an amendment). */
export function formName(form: string): string {
  return form === "OTHER" ? "SEC filing" : form === "OTHER/A" ? "SEC filing amendment" : form;
}

export function filingLabel(event: FilingCitation): string {
  const items = (event.items.length ? " items " + event.items.join(", ") : "") + (event.unreadItems ? " (item list unreadable)" : "");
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

/** A check's id in words: "specialist:combinedRatio" is "combined ratio (specialist:combinedRatio)". */
export function checkName(id: string): string {
  const name = id.replace(/^[a-z]+:/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase();
  return name + " (" + id + ")";
}
const BETA_INPUTS: Record<string, string> = {
  // The beta step alone (liveStage.ts betaLimit): 10% of the prior value, or of a tenth of the prior close where larger.
  valuation: "The beta inputs alone moved the model's value per share by more than 10% of the prior value",
  // A headline move over 10% (moves.ts) that the beta step drove: in the move's direction and at least half of it.
  headline: "The model's value per share moved more than 10%, driven mainly by its beta inputs",
  peerBetaMedian: "The peers' median beta changed beyond the weekly review limit",
  startingBeta: "The starting beta changed beyond the weekly review limit",
  peerRiskPool: "The peers that set the beta changed",
  "debt basis": "The debt basis used to unlever the beta changed",
};
/** A report's citation: "10-Q for the period ended Sep 30, 2026, filed Dec 15, 2026 (SEC 0001757898-26-000901)". */
export const reportLabel = (report: ReportCitation): string =>
  report.form + " for the period ended " + day(report.period) + ", filed " + day(report.filed) + " (SEC " + report.accession + ")";
/**
 * One failed check in words, dated by the run that found it, never with a value the run computed. The company page,
 * the Terminal note, the memo evidence and the workbook all read it.
 */
export function containmentText(check: Containment): string {
  const at = " at the " + day(check.since) + " run";
  if (heldSplit(check)) return splitText(check.split);
  switch (check.kind) {
    case "method":
      return "The model changed its valuation method from " + (check.from ?? "no method") + " to " + (check.to ?? "no method") + at + ".";
    case "check":
      return "The model has failed the " + checkName(check.subject) + " check since the " + day(check.since) + " run.";
    case "availability":
      if (check.subject !== "value") return "What the model can value (" + check.subject + ") changed" + at + ".";
      return check.to === "available"
        ? "The model gave a value per share" + at + ", where the last release published none."
        : "The model gave no value per share" + at + ".";
    case "sign":
      return "The model's value per share changed sign or moved from zero" + at + ".";
    case "beta":
      return (BETA_INPUTS[check.subject] ?? "A beta input (" + check.subject + ") changed beyond the weekly review limit") + at + ".";
    case "report": {
      const report = check.report ? "The " + reportLabel(check.report) : "A periodic report";
      if (check.subject === "tie") return report + " does not tie: its total assets and total liabilities and equity differ or " +
        "are not both reported. It is not read into the statements.";
      if (check.subject === "multiple") return report + " came in the same week as another periodic report. Neither is read " +
        "into the statements.";
      if (check.subject === "form") return report + " is an amended or transition report, which the model does not read " +
        "automatically. It is not read into the statements.";
      if (check.reconciliation) return report + " was left unread because a new reconciliation finding (" +
        check.reconciliation.gate + ", period ended " + day(check.reconciliation.period) + ") awaits review.";
      return report + " could not be read into the statements.";
    }
  }
}
/**
 * A held split in words, never with a value this run computed: "The price source reported a 1118-for-1000 share split
 * effective Dec 7, 2026 only after the Dec 11, 2026 release, and its ratio is not a regular share split (it may be a
 * spin-off or distribution adjustment). Share counts and per-share figures are not restated for it until it is reviewed."
 */
export function splitText(split: HeldSplit): string {
  const ratio = split.numerator + "-for-" + split.denominator;
  const late = split.reportedAfter ? " only after the " + day(split.reportedAfter) + " release" : "";
  const irregular = split.irregular ? ", and its ratio is not a regular share split (it may be a spin-off or distribution " +
    "adjustment)" : "";
  return "The price source " + (late ? "reported" : "reports") + " a " + ratio + " share split effective " + day(split.date) + late +
    irregular + (split.reason ? ". Review required for " + split.reason : "") + ". Share counts and per-share figures are not restated for it until it is reviewed.";
}
/** A CIK as people read it: without its leading zeros. */
const cikName = (cik: string) => "CIK " + Number(cik);
/**
 * One reason an issuer is not updated this week, in words, never with a value this run computed:
 * "SEC now lists SYY under a different registrant (Sysco Holdings Corp, CIK 2134688) after an 8-K12B on Dec 16, 2026; the
 * model waits for the successor's filings."
 */
export function carryReasonText(reason: CarryReason): string {
  if (reason.kind === "contained" && (reason.check.reconciliation || heldSplit(reason.check))) return containmentText(reason.check);
  if (reason.kind === "contained" && reason.rule && reason.check.report)
    return "The " + reportLabel(reason.check.report) + " runs past a reviewed mapping rule (" + reason.rule.basis + "), which applies " +
      "through the period ended " + day(reason.rule.through) + "; the statements wait for the rule to be reviewed." +
      (reason.reviewed ? " " + reviewedText(reason.reviewed, "The") : "");
  if (reason.kind === "contained" && reason.reviewed && reason.check.report)
    return "The " + reportLabel(reason.check.report) + " is not read into the statements: " + reviewedText(reason.reviewed, "the");
  if (reason.kind === "contained") return reason.check.kind === "check" && reason.check.subject === SOURCE_DATES_CHECK
    ? "A figure in the saved statements has dates no filing can give: it cites a filing the statements do not list, or ends " +
      "after its filing was filed or after the week's close; the model waits for statements it can date."
    : containmentText(reason.check).replace(/\.$/, "") + "; the model waits for a report it can read.";
  if (reason.kind === "override")
    return "A reviewed mapping rule (" + reason.basis + ") applies through the period ended " + day(reason.through) +
      ", and the saved statements now run to " + (reason.period ? "the period ended " + day(reason.period) : "an unstated period") +
      "; the new statements wait for the rule to be reviewed.";
  const { symbol, listed, filing } = reason;
  const named = (row: { cik: string; title: string | null }) => (row.title ? row.title + ", " : "") + cikName(row.cik);
  if (!listed.length)
    return "SEC no longer lists " + symbol + " in its ticker directory (it was " + cikName(reason.cik) + "); the model waits until the " +
      "listing is reviewed.";
  if (listed.length > 1)
    return "SEC lists " + symbol + " under more than one registrant (" + listed.map(named).join("; ") + "); the model waits until " +
      "the listing is reviewed.";
  const after = filing ? " after an " + filing.form + " on " + day(filing.filed) : "";
  return "SEC now lists " + symbol + " under a different registrant (" + named(listed[0]) + ")" + after +
    "; the model waits for the successor's filings.";
}
/**
 * The reviewed figure sets a report runs past, in a clause: "the reviewed captive finance figures apply through the period
 * ended Aug 2, 2026 and await re-review." or, for several, "the reviewed REIT AFFO figures (period ended Dec 31, 2025) and
 * REIT FFO figures (period ended Dec 31, 2025) await re-review."
 */
function reviewedText(sets: readonly ReviewedFigures[], article: "the" | "The"): string {
  const named = (r: ReviewedFigures) => REVIEWED_FIGURES[r.figures] + " figures";
  if (sets.length === 1) return article + " reviewed " + named(sets[0]) + " apply through the period ended " + day(sets[0].through) +
    " and await re-review.";
  return article + " reviewed " + series(sets.map(r => named(r) + " (period ended " + day(r.through) + ")")) + " await re-review.";
}
/** Names in a sentence: "A", "A and B", "A, B and C". */
const series = (names: readonly string[]) => names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0] ?? "";
/** The values a carried issuer shows, dated: "Values are as of Dec 11, 2026." */
export const carriedAsOf = (from: NonNullable<Carry["from"]>): string => "Values are as of " + day(from.asOf) + ".";
/**
 * A carried issuer's note, on its Terminal row and every surface that names it: why it is not updated and the date its
 * values are from. "Not updated this week: SEC now lists SYY under … Values are as of Dec 11, 2026."
 */
export function carriedNote(hold: Pick<FilingHold, "carry"> & Partial<Pick<FilingHold, "events">>, asOf: string = saved.asOf): string {
  const carry = hold.carry!;
  const events = hold.events ?? [];
  const pending = events.slice(0, CITED_FILINGS).map(({ event }) => formName(event.form) + " filed " + day(event.filed));
  if (events.length > pending.length) pending.push((events.length - pending.length) + " more");
  return carriedFlag(carry, asOf) + ": " + carry.reasons.map(carryReasonText).join(" ") +
    (pending.length ? " Also awaiting SEC filing review: " + series(pending) + "." : "") +
    (carry.from ? " " + carriedAsOf(carry.from) : "");
}
/** Whole weeks a carry has run by `asOf` (a release date), counting the run that started it: 1 in its first week. */
export function carriedWeeks(carry: Pick<Carry, "since">, asOf: string): number {
  return Math.max(1, Math.floor((Date.parse(asOf + "T00:00:00Z") - Date.parse(carry.since + "T00:00:00Z")) / (7 * 86_400_000)) + 1);
}
/** The carried flag in a few words, at the release `asOf`: "Not updated this week" or, once escalated, "Not updated for 5 weeks". */
export function carriedFlag(carry: Pick<Carry, "since">, asOf: string): string {
  const weeks = carriedWeeks(carry, asOf);
  return weeks >= CARRY_ESCALATION_WEEKS ? "Not updated for " + weeks + " weeks" : "Not updated this week";
}

/** A carried issuer's date stamp (MarketDate): the date its values are from and its flag; undefined for any other hold. */
export function carriedStamp(hold: FilingHold | null | undefined, asOf: string = saved.asOf): { asOf: string; flag: string } | undefined {
  const from = carriedFrom(hold);
  return from ? { asOf: from.asOf, flag: carriedFlag(hold!.carry!, asOf) } : undefined;
}

/**
 * A hold's title on every surface: "Valuation withheld pending SEC review", or for an issuer carried with its last good
 * release's values "Not updated this week: values as of Dec 11, 2026" ("Not updated for 5 weeks: …" once escalated).
 */
export function holdTitle(hold: FilingHold, asOf: string = saved.asOf): string {
  const from = carriedFrom(hold);
  return from ? carriedFlag(hold.carry!, asOf) + ": values as of " + day(from.asOf) : "Valuation withheld pending " + heldFor(hold);
}
/** A hold's first sentence beside its details: "Valuation withheld. Pending SEC review." or the carried flag, dated. */
export function holdLead(hold: FilingHold, asOf: string = saved.asOf): string {
  const from = carriedFrom(hold);
  return from ? carriedFlag(hold.carry!, asOf) + ". " + carriedAsOf(from) : "Valuation withheld. " + pendingReason(hold);
}

/** What ends a hold, in words: each filing's review or report, and each failed check's rule (containment.ts). */
export function holdExpiry(hold: Pick<FilingHold, "events" | "checks"> & Pick<FilingHold, "carry">): string {
  return (carriedFrom(hold) ? "This week's values are published once " : "No new valuation is published until ") + holdEnds(hold) + ".";
}
/** The clause holdExpiry ends with: "a reviewer records a decision …, and a later weekly run's checks pass for it". */
export function holdEnds(hold: Pick<FilingHold, "events" | "checks"> & Pick<FilingHold, "carry">): string {
  const ends: string[] = [];
  // A carry for a containment ends with it (the checks below say when), one past a mapping rule once the rule is reviewed,
  // and one past reviewed figures once they are reviewed again.
  for (const end of new Set(hold.carry?.reasons.flatMap(r => r.kind === "identity"
    ? ["the SEC lists the symbol under its reviewed registrant again, or a reviewed change moves the company to its successor's filings"]
    : [...(r.kind === "override" || r.rule ? ["the mapping rule is reviewed for the new statements"] : []),
      ...(r.kind === "contained" && r.reviewed ? ["the " + series(r.reviewed.map(s => REVIEWED_FIGURES[s.figures])) +
        " figures are reviewed for the new statements"] : [])]) ?? [])) ends.push(end);
  if (hold.checks?.some(c => c.reconciliation)) ends.push("the new reconciliation finding is reviewed");
  if (filed(hold)) ends.push("a reviewer records a decision or a saved 10-Q or 10-K covers a period ending on or after " +
    (hold.events.length > 1 ? "each filing" : "the filing"));
  const checks = hold.checks ?? [];
  // A held split ends with its review, or with statements filed on its new basis: a report for a period ending on or after it.
  const splits = checks.filter(heldSplit).map(c => c.split.date).sort();
  if (splits.length) ends.push("a reviewer records a decision on the share split" + (splits.length > 1 ? "s" : "") + ", or a 10-Q or " +
    "10-K for a period ending on or after " + day(splits.at(-1)!) + " is read into the statements");
  if (checks.some(c => c.kind !== "report" && !heldSplit(c))) ends.push("a later weekly run's checks pass for it");
  // Every unread report expires once a report for a period ending on or after the latest of them is read: one clause.
  const periods = checks.flatMap(c => c.kind === "report" && c.report ? [c.report.period] : []).sort();
  if (periods.length) ends.push("a 10-Q or 10-K for a period ending on or after " + day(periods.at(-1)!) + " is read into the statements");
  return ends.join(", and ");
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
  return holdParts(hold).map(part => part.text).join(" ");
}
/**
 * The cited reason in parts, each bounded on its own: what is held and at which values, the filings awaiting review, each
 * failed check, and what ends the hold. A memo states each as a separate fact, so a hold with many filings and checks
 * never makes one fact longer than the memo request allows (src/ai/memo.ts), and no reason is dropped.
 */
export type HoldPart = { label: "Valuation withheld" | "Not updated this week" | "Filings awaiting review" | "Model review" | "When it ends"; text: string };
export function holdParts(hold: FilingHold): HoldPart[] {
  const filings = hold.events.slice(0, CITED_FILINGS).map(({ event }) => filingLabel(event) + " " + filingLink(event));
  const more = hold.events.length - filings.length;
  const from = carriedFrom(hold);
  return [
    // A carried issuer shows its last good release's values, dated; one withheld without them names the value it keeps.
    from ? { label: "Not updated this week", text: carriedAsOf(from) + " " + heldValuation(hold.held) }
      : { label: "Valuation withheld", text: pendingReason(hold) + " " + heldValuation(hold.held) },
    ...(hold.carry?.reasons ?? []).map(reason => ({ label: "Not updated this week" as const, text: carryReasonText(reason) })),
    ...(filed(hold) ? [{ label: "Filings awaiting review" as const, text: "Awaiting review: " + filings.join("; ") +
      (more ? "; and " + more + " more SEC " + (more > 1 ? "filings" : "filing") + ", each listed on the company page" : "") + "." }] : []),
    ...modelChecks(hold).map(check => ({ label: "Model review" as const, text: containmentText(check) })),
    { label: "When it ends", text: holdExpiry(hold) },
  ];
}

/**
 * A row's note: a carried issuer's names why and the date its values are from; a withheld one's opens "Valuation withheld."
 * `asOf`, the release the register belongs to, dates a carry's flag (carriedFlag).
 */
export const holdNote = (hold: FilingHold, asOf: string = saved.asOf): string =>
  carriedFrom(hold) ? carriedNote(hold, asOf) : "Valuation withheld. " + holdReason(hold);

/**
 * The hold a published row is masked under, in `from`: the saved register unless the caller passes the register its
 * rows were published with. Only a row whose note is exactly that hold's note has one, so an unmasked model row, or a
 * row masked under another register, never borrows a hold's citation.
 */
export function rowHold(row: { ticker: string; note: string | null }, from: FilingRegister = saved): FilingHold | undefined {
  const hold = filingHold(row.ticker, from);
  return hold && row.note === holdNote(hold, from.asOf) ? hold : undefined;
}

/** What a noted filing is, for headings and summaries: "Earnings release", "Pending transaction", "SEC filing". */
export function noteTitle(event: FilingCitation): string {
  const kind = noteKind(event);
  return kind === "deal" ? "Pending transaction" : kind === "filing" ? "SEC filing" : "Earnings release";
}

/**
 * The cited note for a filing on the filed statements. Not a hold: prices and the model are this week's; only the
 * filing's own figures wait for a periodic report.
 * - An earnings release: "Earnings release 8-K items 2.02, 9.01 filed Dec 15, 2026 (SEC …) is not read into the model. Values
 *   use the filed statements for the period ended Sep 30, 2026, last filed Nov 5, 2026 (10-Q, SEC …)."
 * - A pending deal: "Pending transaction: 425 filed Dec 14, 2026 (SEC …). Values are standalone and use the filed
 *   statements for the period ended …, last filed … (10-Q, SEC …). They include no effect of the transaction."
 * - A filing no rule covers (D6): "8-K items 8.01, 9.01 filed Dec 15, 2026 (SEC …) has not been reviewed. Values use
 *   the filed statements for the period ended …, last filed … (10-Q, SEC …), and do not reflect it."
 */
export function releaseNote(release: FiledRelease, basis: Omit<StatementBasis, "covers">): string {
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
  // The LTM end may be missing or later than the last period supported by the issuer's own report.
  const timing = basis.period && basis.period < release.event.filed ? ", which end before the release date" : "";
  return "Earnings release " + filingLabel(release.event) + " is not read into the model. Values use the filed statements" +
    period + filing + timing + ".";
}

/** One line for tables and summaries. */
export function holdSummary(hold: FilingHold, asOf: string = saved.asOf): string {
  const from = carriedFrom(hold);
  // A carried issuer: its flag, the date its values are from and why, in a line.
  if (from) return carriedFlag(hold.carry!, asOf) + ". Values as of " + day(from.asOf) + ", pending " + heldFor(hold) + ".";
  const held = hold.held;
  const value = held && finite(held.value)
    ? "Held at the " + day(held.asOf) + " published " + usd(held.value) + (held.method ? " (" + held.method + ")" : "")
    : "Valuation withheld";
  const count = hold.events.length;
  const form = hold.events[0] ? formName(hold.events[0].event.form) : "SEC filing";
  // "an SEC filing", "an SEC filing amendment" (an unfamiliar form's), "an SEC 8-K/A filing".
  const one = form.startsWith("SEC filing") ? "an " + form : "an SEC " + form + " filing";
  const filings = count ? "review of " + (count > 1 ? count + " SEC filings" : one) : "";
  // A failed check names what failed, never what the model now says: "a method change", "a failed check".
  const kinds = [...new Set((hold.checks ?? []).map(c => CHECK_WORDS[c.kind]))];
  const checks = kinds.length ? "model review (" + kinds.join(", ") + ")" : "";
  // Carried without good values to keep: withheld, pending the carry's own review too.
  const carry = hold.carry ? carryFor(hold.carry) : "";
  return value + " pending " + [carry, filings, checks].filter(Boolean).join(" and ") + ".";
}
const CHECK_WORDS: Record<ContainmentKind, string> = {
  method: "a method change", check: "a failed check", availability: "an availability change", sign: "a sign change",
  beta: "a beta change", report: "a report not read into the statements",
};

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
    // Carried without good values to keep (`from: null`): withheld with no close at all, never this week's beside it.
    ...(withheldCarry(hold) ? Object.fromEntries(PRICED.filter(k => k in row).map(k => [k, null])) : {}),
  };
}
/** A row's figures that rest on its close: what a carry with no good values to keep shows none of (withheldCarry). */
export const PRICED = ["price", "marketCap", "evEbitda", "priceEarnings", "priceToBook", "dividendYield", "priceToFfo", "enterprise",
  "evSales", "fcfYield", "dispersion"] as const;
/**
 * Whether a hold is a carry with no good values to keep (its last release withheld it): the issuer is withheld, and no
 * surface shows a close for it, neither the one last published (its hold's held values say that, dated) nor this week's.
 */
export const withheldCarry = (hold: Pick<FilingHold, "carry"> | null | undefined): boolean => !!hold?.carry && !hold.carry.from;
