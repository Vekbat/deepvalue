// A synthetic weekly run on the committed release (plan P4 acceptance). The prior release is the saved data as
// reconcile audits it: its model headlines and each company's failing checks. "This week" is the same data with the
// changes a test makes, compared and reviewed exactly as liveStage.ts compares and reviews a candidate. Nothing here
// names a December value: every expectation is read from whichever release is committed, so the tests run on the
// committed data and on the `npm run market:rehearse` tree alike.
import savedRegister from "@/data/universe/pending-filings.json";
import manifest from "@/data/universe/manifest.json";
import { lastSession } from "@/data/reference/exchangeCalendar";
import { buildSnapshot, type Snapshot } from "@/terminal/data";
import { reconcile } from "../../scripts/refresh/reconcile";
import { compare, compareCoverage } from "../../scripts/refresh/moves";
import { reviewChanges, type Issue } from "../../scripts/refresh/liveStage";
import { contain, type Decision, type Levels } from "../../scripts/refresh/containment";
import { carriedReview, nextRegister, PendingFilings, RECEIPT_ISSUERS } from "../../scripts/refresh/pendingFilings";

export type Audit = Awaited<ReturnType<typeof reconcile>>;
type Company = { ticker: string; kind?: string; warnings: string[]; unavailable: { field: string; reason: string }[]; calculations: Record<string, number | null>; peerRiskPool?: string[] };
type Headline = Audit["headlines"][number];
export type Next = { companies: Company[]; headlines: Headline[] };

export const published = PendingFilings.parse(savedRegister);
export const members = manifest.entries.length;
const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
/** The week's last session after `date`'s: its Friday, or the session before a Friday holiday. */
export const weekAfter = (date: string) => lastSession(addDays(date, 7));
/** This week's session: a week after the published release. */
export const session = weekAfter(published.asOf);
/** The attribution groups stageData measures, in its order (stageData.ts). */
const GROUPS = ["quotes, actions and filings", "rates", "betas", "minority claims"];

let world: Promise<{ screen: Snapshot; audit: Audit }> | undefined;
/** The published release (holds applied) and reconcile's audit of it: the prior release of the synthetic week. */
export const release = () => (world ??= (async () => {
  const screen = await buildSnapshot();
  const audit = await reconcile(screen);
  if (!audit.ok) throw new Error("The committed release does not reconcile: " + JSON.stringify(audit.issues.slice(0, 3)));
  if (screen.date !== published.asOf) throw new Error("The register and the release differ");
  return { screen, audit };
})());

export type Week = { moves: ReturnType<typeof compare>; coverageChanges: ReturnType<typeof compareCoverage>; gates: Record<string, string[]>; next: Next };
/**
 * This week: the prior release with `edit` applied, compared as stageData compares it (every input group measured on
 * this week's rows, so a change is the first group's and the attribution is complete), with no beta regressions.
 */
export function week(audit: Audit, edit: (next: Next) => void = () => {}, groups: (next: Next) => { group: string; rows: Headline[] }[] =
  (next) => GROUPS.map((group) => ({ group, rows: next.headlines }))): Week {
  const prior = { companies: audit.companies as unknown as Company[], headlines: audit.headlines };
  const next = structuredClone(prior);
  edit(next);
  const moves = compare(prior.headlines as never, next.headlines as never, groups(next) as never);
  const coverageChanges = compareCoverage(prior.companies, next.companies, {}, {});
  const gates = Object.fromEntries(next.companies.map((c) => [c.ticker, c.warnings]));
  return { moves, coverageChanges, gates, next };
}

/** The levels a carried check is measured against: this week's failing checks, and each issuer's statements. */
export const levels = (gates: Record<string, readonly string[]>, statements: Levels["statements"] = () => null): Levels => ({ gates, statements });

/**
 * The published register's checks as a week that raises nothing carries them: what contain() keeps and releases on its
 * own rule. The register may contain other issuers (another issuer's unread report, a check it still fails), so a test
 * asserts its own issuers and that every other one is carried exactly as this, never that the register holds nothing else.
 */
export const quiet = (gates: Record<string, readonly string[]>, prior: PendingFilings = published, at = session,
  statements: Levels["statements"] = () => null) => contain(at, [], prior, levels(gates, statements), members);
/** A decision's checks for `tickers` (or, with `keep` false, for every other issuer). */
export const only = <T>(checks: Record<string, T>, tickers: readonly string[], keep = true) =>
  Object.fromEntries(Object.entries(checks).filter(([t]) => tickers.includes(t) === keep));
/** Placed rows (entered, kept, released) for `tickers`, or for every other issuer. */
export const placed = <T extends { ticker: string }>(rows: readonly T[], tickers: readonly string[], keep = true) =>
  rows.filter((r) => tickers.includes(r.ticker) === keep);

/** An issuer's companies row in a week. */
export const company = (next: Next, ticker: string) => next.companies.find((c) => c.ticker === ticker)!;
export const headline = (next: Next, ticker: string) => next.headlines.find((h) => h.ticker === ticker)!;

/**
 * Progressive's check for the acceptance week. Its value-to-price check is exempt from holds (owner decision D4), so the
 * week fails another of its insurer checks that it passes in the committed release: the combined ratio, else the book.
 */
export function progressiveCheck(audit: Audit): string {
  const failing = (audit.companies as unknown as Company[]).find((c) => c.ticker === "PGR")!.warnings;
  const gate = ["specialist:combinedRatio", "specialist:book", "specialist:returnOnEquity"].find((g) => !failing.includes(g));
  if (!gate) throw new Error("Progressive fails every substitute check in the committed release");
  return gate;
}

/**
 * The issuer whose method changes in the acceptance week: Alphabet (whose method changed in the Dec 18 fixture) unless the
 * committed release already withholds it or values it on no method; then the first published operating member that can.
 */
export function methodChanger(audit: Audit): string {
  const held = new Set(published.issuers.map((i) => i.ticker));
  const kinds = new Map((audit.companies as unknown as Company[]).map((c) => [c.ticker, c.kind]));
  const can = (h: Headline) => kinds.get(h.ticker) === "operating" && !held.has(h.ticker) && !RECEIPT_ISSUERS.includes(h.ticker) &&
    h.value !== null && Number.isFinite(h.value) && h.value > 0 && h.method !== null && h.state !== "closed" && h.ticker !== "PGR";
  const pick = [...audit.headlines].sort((a, b) => (a.ticker === "GOOGL" ? -1 : b.ticker === "GOOGL" ? 1 : a.ticker.localeCompare(b.ticker))).find(can);
  if (!pick) throw new Error("No published operating member can change method");
  return pick.ticker;
}
/** A method the issuer's headline does not use this week. */
export const otherMethod = (method: string | null) => (method === "DCF" ? "Peer EV / EBITDA" : "DCF");

/**
 * The acceptance week: Progressive fails a check it passed, and one issuer's headline changes method (and moves 5%,
 * under the 10% move limit, so the method change is its only reason). Returns the week, the issues it raises, the
 * containment decision and the register the stage writes.
 */
export async function acceptanceWeek() {
  const { screen, audit } = await release();
  const gate = progressiveCheck(audit);
  const changer = methodChanger(audit);
  const from = audit.headlines.find((h) => h.ticker === changer)!.method;
  const to = otherMethod(from);
  const w = week(audit, (next) => {
    company(next, "PGR").warnings.push(gate);
    const h = headline(next, changer);
    h.method = to;
    h.value = h.value! * 1.05;
  });
  const issues: Issue[] = reviewChanges(w, []);
  const decision: Decision = contain(session, issues, published, levels(w.gates), members);
  const register = nextRegister(session, carriedReview(published), published, { date: screen.date!, rows: screen.rows }, decision.checks);
  return { screen, audit, gate, changer, from, to, week: w, issues, decision, register };
}
