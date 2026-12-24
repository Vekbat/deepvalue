// =============================================================================
// MEMO LANE: THE WEEKLY STATUS AND A RUN'S SUMMARY
// What the owner reads: the switches, the month's spend from the ledger, the
// memos (current, dated, withdrawn, what the last run rewrote or rejected, who
// waits for a new one), the reviewer's score on its test faults,
// the issuers withheld pending SEC review and the releases published with a
// note. Posted as one GitHub issue, updated weekly, or as the job summary when
// issues are unavailable. Nothing is sent anywhere else. Pure.
// =============================================================================

import type { FilingCitation, FilingRegister } from "../../src/data/universe/filingHolds";
import { againWords, clearedBy, clearedIn, plain } from "./allowed.mjs";
import type { LaneConfig } from "./config";
import { scoreLine } from "./faults";
import { MOST_RUNS_WAITED, type History, type LaneResult, type StaleList } from "./lane";
import type { Ledger } from "./ledger";
import { describe, readAnswers, type DraftState, type PaidPlan, type ReadFault } from "./paid";
import { probeMarkdown } from "./probe";
import type { draftParams } from "./providers/anthropic";
import { lapses } from "./records";
import type { ReviewState } from "./reviewBatch";

const money = (dollars: number) => "$" + dollars.toFixed(2);
const cell = (text: string) => plain(text).replaceAll("|", "/");
/** Rows of the companies waiting for another try. */
const MOST_SHOWN = 40;
const share = (rate: number | null) => (rate === null ? "n/a" : `${Math.round(rate * 100)}%`);

/** What the pilot measures, for every run: the reviewer's reasoning, how often it rejects, how often drafts are redone, and spend against the reservation. */
export function measuresLine(result: LaneResult): string {
  const r = result.review, reasoning = result.reasoning;
  return [
    `Reviews: OpenAI Batch${r.batch ? ` (${r.batch})` : ""}, ${r.model} at ${r.effort} effort${r.collected ? `, collected by this run for run ${r.collected.run}` : ""}.`,
    `Reasoning tokens: ${reasoning ? `${reasoning.total.toLocaleString("en-US")} over ${reasoning.reviews} review(s), ${Math.round(reasoning.total / reasoning.reviews).toLocaleString("en-US")} on average, at most ${reasoning.max.toLocaleString("en-US")}` : "none reported"}.`,
    `Reject rate ${share(result.rates.reject)} of ${result.rates.reviewed} reviewed draft(s); redraft rate ${share(result.rates.redraft)}.`,
    `Actual ${money(result.spend.total)} against ${money(result.reserved)} reserved.`,
  ].join(" ");
}

/** What the reviewer made of its test faults. Those only a person can read are quoted in full: they count as neither caught nor missed. */
function faultLines(faults: readonly ReadFault[], codeFaults: LaneResult["codeFaults"]): string[] {
  const of = (kind: ReadFault["kind"]) => { const all = faults.filter((f) => f.kind === kind), n = (is: boolean | null) => all.filter((f) => f.caught === is).length; return `${n(true)} of ${all.length} ${kind} caught, ${n(false)} missed or not reviewed, ${n(null)} to be read by hand`; };
  const missed = faults.filter((f) => f.caught === false), unread = faults.filter((f) => f.caught === null && f.reviewed);
  return [
    ...(faults.length ? [`Test faults: ${of("obvious")}; ${of("subtle")}.`] : []),
    ...missed.map((f) => `**Missed:** ${f.id} on ${f.ticker} (${plain(f.about)}). The reviewer's answer: ${plain(f.how)}.`),
    ...unread.map((f) => `**Read by hand:** ${f.id} on ${f.ticker} (${plain(f.about)}). The reviewer ${plain(f.how)}`),
    ...(codeFaults.length ? [`Code's own test faults: ${codeFaults.map((f) => `${f.fault} ${f.caught ? "caught" : "missed"}`).join(", ")}.`] : []),
  ];
}

export function resultSummary(result: LaneResult): string {
  if (result.probe) return [probeMarkdown(result.probe), measuresLine(result)].join("\n\n");
  const again = result.reproposed;
  const lines = [`**Memo lane: ${result.decision === "publish" ? `proposing ${result.counts.rewritten} rewritten memo(s)` : result.held.length ? "held, nothing published" : "nothing published"}.**`,
    ...(again ? [`These are run ${again.run}'s memos, proposed again ${againWords(Object.entries(again.excluded).map(([t, why]) => `${t} (${plain(why)})`), clearedIn(again).map(([t, c]) => `${t} (${clearedBy(c)})`))}. This run called nothing: the spend below is run ${again.planned.run}'s.`] : []), ...result.reasons.map(plain)];
  const c = result.counts;
  lines.push(`Attempted ${c.attempted}: rewritten ${c.rewritten}, rejected ${c.rejected}, failed ${c.failed}${c.held ? `, held for reading ${c.held}` : ""}${c.pending ? `, awaiting review ${c.pending}` : ""}${c.excluded ? `, left out by hand ${c.excluded}` : ""}. Deferred ${c.deferred}. Dated and still shown ${c.dated}; withdrawn ${c.withdrawn}.`);
  lines.push(...result.notes.map(plain), ...faultLines(result.faults, result.codeFaults));
  if (result.history) lines.push(scoreLine(result.history.score));
  const unknown = result.spend.unknown;
  lines.push(`Spend from the APIs' usage: drafts ${money(result.spend.drafts)}, reviews ${money(result.spend.reviews)}, total ${money(result.spend.total)}${result.spend.allowance !== null ? ` of an allowance of ${money(result.spend.allowance)}` : ""}.` +
    (unknown?.requests ? ` That includes ${unknown.requests} request(s) whose billing is unknown (a timeout, a lost connection, missing usage or a batch still running), counted at their ceiling of ${money(unknown.dollars)}.` : ""));
  lines.push(measuresLine(result));
  const notable = result.memos.filter((m) => m.outcome !== "rewritten" && m.outcome !== "deferred");
  if (notable.length) lines.push("| Company | Outcome | Why |\n|---|---|---|\n" + notable.map((m) => `| ${m.ticker} | ${m.outcome} | ${cell(m.detail.join("; ")).slice(0, 600)} |`).join("\n"));
  const changed = result.memos.flatMap((m) => (m.changes ?? []).map((x) => `| ${m.ticker} | ${cell(x)} |`));
  if (changed.length) lines.push("What code itself changed in the memos it proposes, which no reviewer asked for:", "| Company | Change |\n|---|---|\n" + changed.join("\n"));
  return lines.join("\n\n");
}

/** What a run's saved answers come to, memo by memo (run.ts, `replay`). */
export function replaySummary(p: PaidPlan, drafts: DraftState, reviews: ReviewState | null, writer: Parameters<typeof draftParams>[0], hold = false): string {
  const { held, memos, faults } = readAnswers(p, drafts, reviews, writer, hold);
  const outcome = (m: (typeof memos)[number]) => (!m.result ? "no draft to review" : !m.settled ? (reviews ? "not reviewed" : "waiting for its review") : m.settled.outcome === "failed" ? `failed: ${m.settled.reasons.join("; ")}` : m.settled.outcome);
  return [`${memos.length} memo(s): ${memos.filter((m) => m.result?.ok && m.settled?.outcome === "approved").length} pass${hold ? `, ${memos.filter((m) => m.settled?.outcome === "held").length} are held for reading` : ""}.`,
    ...memos.map((m) => `${m.ticker}: ${outcome(m)}${m.draft?.status === "failed" ? ` (draft: ${describe(m.draft.attempts)})` : ""}`),
    ...faults.map((f) => `Test fault ${f.id} on ${f.ticker} (${f.kind}): ${f.caught === null ? "to be read by hand" : f.caught ? "caught" : "missed"}: ${f.how}`), ...held.map((h) => `HELD: ${h}`)].join("\n");
}

export interface StatusInput {
  stale: StaleList;
  /** src/data/universe/pending-filings.json. */
  register: FilingRegister;
  /** The month's ledger (scripts/memos/ledger.ts), or why it could not be read or verified. */
  ledger: Ledger | { error: string };
  /** The latest run's result, the lane's own or a probe's, if any. */
  last: LaneResult | null;
  /** What the lane's own last run left the next: who waits, and the reviewer's score. */
  history?: History | null;
  /** Null when a repository variable is malformed. */
  config: LaneConfig | null;
  /** Which keys the latest lane run found in the memo-ai environment; null when no lane run is on record. */
  keys: { anthropic: boolean; openai: boolean } | null;
  /** Issuers whose memo is pinned as current. */
  current?: number;
  month: string;
  /** Why the latest lane record is not shown, when it could not be read or verified. */
  lastNote?: string | null;
  /** Review batches runs on main left running and no run has settled. `late`: they have waited longer than any batch takes. */
  pending?: { run: number; created: string; late: boolean }[];
  /** Review batches settled with their reviews never read, and what each stays counted at. */
  unread?: { run: number; by: number; cents: number; note: string }[];
}

const filing = (e: FilingCitation) => `${e.form}${e.items.length ? " items " + e.items.join(", ") : ""} filed ${e.filed} (SEC ${e.accession})`;

export function statusReport(input: StatusInput): string {
  const { stale, register, config, keys } = input;
  const out: string[] = [`## Memo lane status, ${input.month}`];

  out.push("### Switches");
  if (!config) out.push("A memo lane repository variable is malformed: the lane makes no calls until it is fixed.");
  else {
    out.push([
      `- Paid AI: **${config.enabled ? "on" : "off"}** (${config.reason}).`,
      keys ? `- Keys in the memo-ai environment at the last lane run: Anthropic ${keys.anthropic ? "present" : "missing"}, OpenAI ${keys.openai ? "present" : "missing"}.`
        : "- Keys in the memo-ai environment: not yet checked (no lane run is on record).",
      `- Drafts: ${config.drafter.label}, ${config.drafter.effort} effort, through Batches. Reviews: ${config.reviewer.label} (${config.reviewer.model}), ${config.reviewer.effort} effort, through OpenAI's Batch API, up to ${config.reviewer.maxOutputTokens.toLocaleString("en-US")} output tokens; price ${config.reviewer.price ? `${money(config.reviewer.price.input)} in / ${money(config.reviewer.price.output)} out per million tokens` : "**not configured**, so the lane will not call it"}.`,
      `- Caps: ${money(config.runCap)} a run, ${money(config.monthCap)} a month${config.pilot ? `. **Pilot**: at most ${config.maxMemos} memos a run` : ""}.`,
    ].join("\n"));
  }

  out.push("### Spend");
  if ("error" in input.ledger) out.push(`The ledger could not be read or verified: ${input.ledger.error}. The lane spends nothing until it can be.`);
  else {
    const spent = input.ledger;
    out.push(`${money(spent.dollars)} this month across ${spent.attempts} run attempt(s), from the ledger (actual spend from the APIs' usage, with any request of unknown billing at its ceiling; an attempt that never recorded its spend counts its full allowance).`);
  }
  if (input.last) {
    // A run that finishes another's work spends nothing: the bill in its record is that run's.
    const { spend, reproposed, review } = input.last, of = reproposed?.planned.run ?? review.collected?.run, bill = `${money(spend.total)} (drafts ${money(spend.drafts)}, reviews ${money(spend.reviews)})`;
    out.push(of ? `Last run: nothing of its own. It ${reproposed ? `proposed run ${reproposed.run}'s memos again` : `collected run ${of}'s reviews`}; what they cost, ${bill}, is run ${of}'s bill.` : `Last run: ${bill}.`);
    out.push(measuresLine(input.last));
  }
  if (input.lastNote) out.push(input.lastNote);
  if (input.pending?.length) out.push(`${input.pending.some((p) => p.late) ? "**A paid review batch is waiting and needs a person.** " : ""}Review batches left running and not yet collected: ${input.pending.map((p) => `run ${p.run} (since ${p.created}${p.late ? ", longer than a batch takes" : ""}; settled unread on ${lapses(p.created)} if no run can read it before)`).join(", ")}. Each counts at its ceiling until a run collects it; no new memo is planned until then.${config?.enabled ? "" : " Paid AI is off, so no run collects them."}`);
  if (input.unread?.length) out.push(`**Paid reviews never read:** ${input.unread.map((u) => `run ${u.run}'s, settled by run ${u.by} at ${money(u.cents / 100)} (${plain(u.note)})`).join("; ")}.`);

  out.push("### Memos");
  const withdrawn = Object.entries(stale.stale).sort(([a], [b]) => a.localeCompare(b));
  out.push(`${input.current !== undefined ? `Current: ${input.current}. ` : ""}Dated and still shown: ${stale.dated.length}. Withdrawn: ${withdrawn.length}. Not attached because the ticker now names another issuer: ${stale.unbound.length}.`);
  if (input.last?.probe) out.push("The last run was a probe, so it changed no memo.", probeMarkdown(input.last.probe));
  else if (input.last) {
    const c = input.last.counts, last = input.last;
    out.push(`Last run: attempted ${c.attempted}, rewritten ${c.rewritten}, rejected ${c.rejected}, failed ${c.failed}, deferred ${c.deferred}${c.held ? `, held for reading ${c.held}` : ""}${c.excluded ? `, left out by hand ${c.excluded}` : ""}.${last.reasons.length ? " " + last.reasons.map(plain).join(" ") : ""}`);
    out.push(...last.notes.map(plain), ...faultLines(last.faults, last.codeFaults));
  } else out.push("No memo lane run is on record.");
  if (input.history) {
    const waits = Object.entries(input.history.waiting).filter(([ticker]) => Object.hasOwn(stale.stale, ticker)).sort(([a, x], [b, y]) => y.runs - x.runs || a.localeCompare(b)), long = waits.filter(([, w]) => w.runs > MOST_RUNS_WAITED);
    out.push(scoreLine(input.history.score));
    out.push(long.length ? `**Waiting more than ${MOST_RUNS_WAITED} runs:** ${long.map(([ticker, w]) => `${ticker} (${w.runs})`).join(", ")}.` : `No company has waited more than ${MOST_RUNS_WAITED} runs.`);
    const tried = waits.filter(([, w]) => w.outcome !== "deferred");
    // An issue holds 65,536 characters.
    if (tried.length) out.push(`Next in line, with why the last try did not publish${tried.length > MOST_SHOWN ? ` (the first ${MOST_SHOWN} of ${tried.length})` : ""}:\n\n| Company | Runs waited | Last time | Why |\n|---|---|---|---|\n` + tried.slice(0, MOST_SHOWN).map(([ticker, w]) => `| ${ticker} | ${w.runs} | ${cell(w.outcome)} | ${cell(w.reasons.join("; ")).slice(0, 300)} |`).join("\n"));
  }
  if (withdrawn.length) {
    out.push("| Issuer | Withdrawn since | Reasons |\n|---|---|---|\n" +
      withdrawn.map(([ticker, s]) => `| ${ticker} | ${s.since} | ${cell(s.reasons.map((r) => r.code).join(", "))} |`).join("\n"));
  }

  out.push("### Withheld issuers");
  out.push(register.issuers.length
    ? "| Issuer | Last published valuation | Filings pending review |\n|---|---|---|\n" + register.issuers.map((h) =>
      `| ${h.ticker} | ${h.held ? h.held.asOf : "none (outside peer)"} | ${cell(h.events.map((e) => (e.symbol !== h.ticker ? e.symbol + ": " : "") + filing(e.event)).join("; "))} |`).join("\n")
    : `None at the ${register.asOf} close.`);

  out.push("### Notes");
  out.push(register.releases.length
    ? "Earnings releases published on the filed statements, with a cited note:\n\n| Issuer | Release |\n|---|---|\n" + register.releases.map((r) => `| ${r.ticker} | ${cell(filing(r.event))} |`).join("\n")
    : "No release is published with a note.");
  return out.join("\n\n") + "\n";
}
