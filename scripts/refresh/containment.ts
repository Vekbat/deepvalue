import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { containmentText, type StatementBasis } from "../../src/data/universe/filingHolds";
import { Check, checkKey, PendingFilings, RECEIPT_ISSUERS, SHARE_SPLIT, SOURCE_DATES } from "./pendingFilings";
import { reviewedSplit } from "./splitDecisions";
import type { Issue } from "./liveStage";

/**
 * Containment (plan P4, owner decision D2, Dec 17 2026). A failure in one issuer's own model or periodic report (a method
 * change, a newly failed check, an availability or sign change, a beta input beyond its limit, a 10-Q or 10-K that does
 * not tie or cannot be read) withholds that issuer at its last published value, with the reason on every surface, in the
 * same register as an unresolved filing (pending-filings.json, `checks`). The whole release holds only when a shared
 * input or an integrity check fails (liveStage.ts reviewChanges: an Issue without a containment), or when more than
 * CONTAINMENT_LIMIT.issuers issuers, or more than CONTAINMENT_LIMIT.share of members, are newly contained in one run: so
 * many at once points to a shared cause, not to the issuers. Issuers newly carried forward (carried.ts, owner policy Dec 20
 * 2026) count toward the same limit, together with the newly contained, each issuer once.
 */
export const CONTAINMENT_LIMIT = { issuers: 10, share: 0.03 } as const;

/** The stage steps that read the register, run once more when containment changes it after the comparison (stageData). */
export const CONTAINMENT_STEPS = ["briefs", "briefs", "buildTerminal", "refresh/reconcile"] as const;

/** Whether newly containing `count` issuers of `members` holds the whole release: more than 10, or more than 3%. */
export function overLimit(count: number, members: number): boolean {
  assert(Number.isInteger(count) && count >= 0 && Number.isInteger(members) && members > 0, "Invalid containment count");
  return count > CONTAINMENT_LIMIT.issuers || count > CONTAINMENT_LIMIT.share * members;
}

/** A periodic report this run could not read into an issuer's statements (liveFilings.ts unmappedReports, liveStage.ts). */
export type Unmapped = { ticker: string; subject: "tie" | "mapping" | "multiple" | "form"; report: NonNullable<Check["report"]>;
  reconciliation?: Check["reconciliation"] };
/** The public receipt requires an unmasked HCA valuation. Other issuers keep their prior filings, peers included. */
export const savedSourceIssue = (ticker: string, text: string): Issue => ({ ticker, text,
  containment: RECEIPT_ISSUERS.includes(ticker) ? null : { kind: "check", subject: SOURCE_DATES } });

export const unmappedIssue = (row: Unmapped): Issue => ({ ticker: row.ticker,
  text: row.ticker + " " + row.report.form + " " + row.report.accession + " not read into the statements (" + row.subject + ")",
  containment: !RECEIPT_ISSUERS.includes(row.ticker)
    ? { kind: "report", subject: row.subject, report: row.report, ...(row.reconciliation && {reconciliation:row.reconciliation}) } : null });

/**
 * An issue in words: its text without the values this run computed (" (100 -> 112) betas 7"), for every output an operator
 * reads about an issuer withheld or contained (audit N3). The values stay in the evidence's comparison, for the verifier.
 */
export const issueWords = (text: string): string => text.replace(/ \([^()]* -> [^()]*\)(?: betas \S+)?$/, "");

/** What a carried check is measured against this run, besides the comparison itself. */
export type Levels = {
  /** Each member's failing model checks in this run's model (reconcile.ts companies' warnings). */
  gates: Readonly<Record<string, readonly string[]>>;
  /** Each issuer's saved statements this run: its own 10-Q or 10-K whose figures run latest (statementBasis covers). */
  statements: (ticker: string) => Pick<StatementBasis, "covers"> | null;
};

type Placed = { ticker: string; check: Check; reason: string };
export type Decision = {
  /** The register's checks this run, by issuer, each sorted by kind and subject. */
  checks: Record<string, Check[]>;
  /** Issuers contained this run that the published register did not contain: the count the limit applies to. */
  newly: string[];
  /** Checks first raised this run, each with the reason the comparison gave. */
  entered: Placed[];
  /** Checks carried from the published register, each with why it still applies. */
  kept: Placed[];
  /** Checks the published register carried that expired this run, each with the rule that retired it. */
  released: Placed[];
  /** Why the whole release holds: shared or integrity failures, and the limit. Empty when it publishes. */
  release: string[];
};

/**
 * A carried check this run did not raise again: why it still applies, or null when it has expired by rule.
 * - A failed check stays while this run's model still fails it.
 * - A report that was not read stays until the saved statements cover a period ending on or after its own.
 * - A method, availability, sign or beta change is a change from one run to the next: it expires at the first later run
 *   whose comparison raises nothing for it, so the issuer publishes again once its model has held for a week.
 */
function stillFails(ticker: string, check: Check, levels: Levels): string | null {
  if (check.split) {
    const covers = levels.statements(ticker)?.covers;
    return reviewedSplit(ticker, check.split) || (covers && covers.period >= check.split.date)
      ? null : "no reviewed decision or covering periodic report for the split";
  }
  if (check.kind === "check" && (check.subject === SOURCE_DATES || check.subject === "filing:peerBasis")) return null;
  if (check.kind === "check") return levels.gates[ticker]?.includes(check.subject) ? "the check still fails" : null;
  if (check.kind === "report") {
    const covers = levels.statements(ticker)?.covers;
    // An amended or transition report is never read: it stays until a report for a later period is.
    const later = covers && check.report && (check.subject === "form" ? covers.period > check.report.period : covers.period >= check.report.period);
    return later ? null : "no later 10-Q or 10-K is read into the statements yet";
  }
  return null;
}
function expiry(check: Check): string {
  if (check.kind === "check" && check.subject === SHARE_SPLIT)
    return "a reviewed decision settles the share split, or the saved statements are no longer due to be restated for it";
  if (check.kind === "check") return "this run's model passes the check";
  if (check.kind === "report") return check.subject === "form" ? "the saved statements cover a period ending after the report's"
    : "the saved statements cover a period ending on or after the report's";
  return "this run's comparison raises no " + check.kind + " change";
}

/**
 * This run's containment: every issuer-level failure the comparison raised (`issues`, with report failures as
 * unmappedIssue), the published register's checks carried while they still apply, and the reasons the whole release
 * holds. A carried failure keeps the run that first found it (`since`), so it never counts as new again.
 */
export function contain(session: string, issues: readonly Issue[], prior: PendingFilings, levels: Levels,
  members: number, carried: readonly string[] = []): Decision {
  const raised = new Map<string, Map<string, { containment: NonNullable<Issue["containment"]>; text: string }>>();
  for (const { ticker, text, containment } of issues) {
    if (!containment) continue;
    const found = raised.get(ticker) ?? new Map();
    // The same failure raised twice (a beta step and a beta-driven move) is one check; the first reason names it.
    if (!found.has(checkKey(containment))) found.set(checkKey(containment), { containment, text });
    raised.set(ticker, found);
  }
  const published = new Map(prior.issuers.filter(i => i.checks).map(i => [i.ticker, i.checks!]));
  const checks: Record<string, Check[]> = {};
  const entered: Placed[] = [], kept: Placed[] = [], released: Placed[] = [];
  for (const [ticker, found] of raised) for (const [key, { containment, text }] of found) {
    const before = published.get(ticker)?.find(c => checkKey(c) === key);
    const check = Check.parse({ ...containment, since: before?.since ?? session });
    (checks[ticker] ??= []).push(check);
    // In words: an operator reads these, and the release reasons below repeat them (audit N3).
    if (before) kept.push({ ticker, check, reason: "raised again: " + issueWords(text) });
    else entered.push({ ticker, check, reason: issueWords(text) });
  }
  for (const [ticker, list] of published) for (const before of list) {
    if (raised.get(ticker)?.has(checkKey(before))) continue;
    const persists = stillFails(ticker, before, levels);
    if (persists) {
      (checks[ticker] ??= []).push(before);
      kept.push({ ticker, check: before, reason: persists });
    } else released.push({ ticker, check: before, reason: expiry(before) });
  }
  for (const list of Object.values(checks)) list.sort((a, b) => checkKey(a).localeCompare(checkKey(b)));
  const newly = Object.keys(checks).filter(t => !published.has(t)).sort();
  // A shared or integrity failure holds the release, in words for an issuer the register holds or this run contains: the
  // hold's text reaches the step summary, the rehearsal receipt and the stage's own error (review of 7290d3c3).
  const held = new Set([...prior.issuers.map(i => i.ticker), ...Object.keys(checks)]);
  const release = [...new Set(issues.filter(i => !i.containment).map(i => held.has(i.ticker) ? issueWords(i.text) : i.text))];
  // So many at once is a shared cause: the release holds on the limit and on each newly contained issuer's own reasons.
  // Issuers newly carried (carried.ts) count with them, once each.
  const counted = [...new Set([...newly, ...carried])].sort();
  if (overLimit(counted.length, members)) release.push(counted.length + " issuers newly " +
    (carried.length ? "contained or carried" : "contained") + " in one run, more than " +
    CONTAINMENT_LIMIT.issuers + " or " + CONTAINMENT_LIMIT.share * 100 + "% of " + members + " members: " + counted.join(", "),
  ...new Set(entered.filter(e => newly.includes(e.ticker)).map(e => e.reason)));
  return { checks: Object.fromEntries(Object.entries(checks).sort(([a], [b]) => a.localeCompare(b))), newly, entered, kept, released,
    release };
}

/**
 * The proposal verifier's check (verifyProposal.ts), and the stage's own before it writes evidence: rebuild this run's
 * containment from the comparison and levels the evidence records and require the register to carry exactly it. Every
 * issuer entering containment needs a failure this run raised, every check carried needs a reason it still applies, and
 * every check leaving needs the rule that retired it. Throws on the first difference, and when the release should hold.
 */
export function verifyContainment(register: PendingFilings, prior: PendingFilings, issues: readonly Issue[], levels: Levels,
  members: number, newlyCarried: readonly string[] = []): Decision {
  PendingFilings.parse(register);
  const decision = contain(register.asOf, issues, PendingFilings.parse(prior), levels, members, newlyCarried);
  assert.deepEqual(decision.release, [], "The release holds: " + decision.release.join("; "));
  const carried = Object.fromEntries(register.issuers.filter(i => i.checks).map(i => [i.ticker, i.checks!]));
  for (const ticker of new Set([...Object.keys(carried), ...Object.keys(decision.checks)])) {
    const want = decision.checks[ticker], have = carried[ticker];
    assert(want, ticker + " is contained without a failure this run or a carried check that still applies");
    assert(have, ticker + " failed " + want.map(c => checkKey(c)).join(", ") + " this run but is not contained");
    assert(isDeepStrictEqual(have, want), ticker + " containment differs from this run's checks: " +
      JSON.stringify(have) + " against " + JSON.stringify(want));
  }
  return decision;
}

/**
 * The proposal verifier's check on the failing checks the evidence records (`gates`), which it cannot recompute without
 * the models: each issuer with a failed check in either register is listed, and each carried check fails this run
 * exactly when the comparison records no "resolved check" for it, so a carried check cannot be released, or kept, by
 * leaving it out of the evidence.
 */
export function verifyGates(prior: PendingFilings, register: PendingFilings, gates: Levels["gates"],
  coverageChanges: readonly { ticker: string; field: string; before: unknown; after: unknown; reason: string }[]) {
  for (const { ticker, checks } of [...prior.issuers, ...register.issuers]) for (const c of checks ?? []) {
    if (c.kind !== "check" || c.subject === SOURCE_DATES || c.subject === SHARE_SPLIT || c.subject === "filing:peerBasis") continue;
    assert(Object.hasOwn(gates, ticker), ticker + " failed checks are missing from the evidence");
    const resolved = coverageChanges.some(x => x.ticker === ticker && x.field === "gate" && x.before === c.subject && x.reason === "resolved check");
    const raised = coverageChanges.some(x => x.ticker === ticker && x.field === "gate" && x.after === c.subject && x.reason === "new failed check");
    assert.equal(gates[ticker].includes(c.subject), raised || !resolved, ticker + " " + c.subject + " differs from the comparison");
  }
}

/**
 * The step summary's lines: who entered, stayed and left containment, and why. Never a value this run computed for a
 * contained issuer (audit N3): the reason in words, and for a carried or retired check the rule that applied.
 */
export function containmentSummary(decision: Decision): string {
  const lines = ["### Contained issuers · " + Object.keys(decision.checks).length, ""];
  if (!Object.keys(decision.checks).length && !decision.released.length) lines.push("None. No issuer's own model or report failed a check.", "");
  const row = (label: string, { ticker, check }: Placed, reason?: string) =>
    "- **" + ticker + "** · " + label + " · " + containmentText(check) + (reason ? " (" + reason + ")" : "");
  for (const placed of decision.entered) lines.push(row("contained this run", placed));
  for (const placed of decision.kept) lines.push(row("still contained", placed, placed.reason.startsWith("raised again") ? "raised again this run" : placed.reason));
  for (const placed of decision.released) lines.push(row("released", placed, placed.reason));
  lines.push("", "A contained issuer keeps its last published valuation until a later weekly run's checks pass for it. The " +
    "release holds instead when more than " + CONTAINMENT_LIMIT.issuers + " issuers or " + CONTAINMENT_LIMIT.share * 100 +
    "% of members are newly contained in one run. See docs/market-refresh.md, Contained issuers.", "");
  return lines.join("\n");
}
