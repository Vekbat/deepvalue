// =============================================================================
// MEMO LANE: THE WEEKLY STATUS AND A RUN'S SUMMARY
// What the owner reads: the switches, the month's spend from the ledger, the
// memos (current, dated, withdrawn, and what the last run rewrote or rejected),
// the issuers withheld pending SEC review and the releases published with a
// note. Posted as one GitHub issue, updated weekly, or as the job summary when
// issues are unavailable. Nothing is sent anywhere else. Pure.
// =============================================================================

import type { FilingCitation, FilingRegister } from "../../src/data/universe/filingHolds";
import { publicDetail } from "./checks";
import type { Ledger } from "./ledger";
import type { LaneConfig } from "./config";
import type { LaneResult, StaleList } from "./lane";
import { canaryWarning, pilotMarkdown } from "./pilot";

const plantedLine = (planted: LaneResult["planted"]) =>
  planted.map((x) => `${x.fault} on ${x.ticker}: code checks ${x.code}, reviewer ${x.reviewer}${x.reviewerCaught ? " (caught)" : " (not caught)"}`).join("; ");

const money = (dollars: number) => "$" + dollars.toFixed(2);
const cell = (text: string) => text.replaceAll("|", "/").replaceAll("\n", " ");
const share = (rate: number | null) => (rate === null ? "n/a" : `${Math.round(rate * 100)}%`);

/** What the pilot measures, for every run: the reviewer's reasoning, how often it rejects, how often drafts are redone, and spend against the reservation. */
export function measuresLine(result: LaneResult): string {
  const r = result.review, reasoning = result.reasoning;
  return [
    `Reviews: ${r.mode === "batch" ? `OpenAI Batch${r.batch ? ` (${r.batch})` : ""}` : "synchronous Responses"}, ${r.model} at ${r.effort} effort${r.collected ? `, collected by this run for run ${r.collected.run}` : ""}.`,
    `Reasoning tokens: ${reasoning ? `${reasoning.total.toLocaleString("en-US")} over ${reasoning.reviews} review(s), ${Math.round(reasoning.total / reasoning.reviews).toLocaleString("en-US")} on average, at most ${reasoning.max.toLocaleString("en-US")}` : "none reported"}.`,
    `Reject rate ${share(result.rates.reject)} of ${result.rates.reviewed} reviewed draft(s); redraft rate ${share(result.rates.redraft)}.`,
    `Actual ${money(result.spend.total)} against ${money(result.reserved)} reserved for the first attempts${result.spend.allowance !== null ? ` (allowance ${money(result.spend.allowance)})` : ""}.`,
  ].join(" ");
}

export function resultSummary(result: LaneResult): string {
  const lines = [`**Memo lane: ${result.decision === "publish" ? `proposing ${result.counts.rewritten} rewritten memo(s)` : "nothing published"}.**`, ...result.reasons];
  // A comparison pilot's second effort missing a planted fault never blocks the run, so it is said first.
  const warning = result.pilot ? canaryWarning(result.pilot) : null;
  if (warning) lines.push(warning);
  const c = result.counts;
  lines.push(`Attempted ${c.attempted}: rewritten ${c.rewritten}, rejected ${c.rejected}, failed ${c.failed}${c.pending ? `, awaiting review ${c.pending}` : ""}. Deferred ${c.deferred}. Dated and still shown ${c.dated}; withdrawn ${c.withdrawn}.`);
  if (result.planted.length) lines.push(`Planted faults: ${plantedLine(result.planted)}.`);
  const unknown = result.spend.unknown;
  lines.push(`Spend from the APIs' usage: drafts ${money(result.spend.drafts)}, reviews ${money(result.spend.reviews)}, total ${money(result.spend.total)}${result.spend.allowance !== null ? ` of an allowance of ${money(result.spend.allowance)}` : ""}.` +
    (unknown?.requests ? ` That includes ${unknown.requests} request(s) whose billing is unknown (a timeout, a lost connection, missing usage or a batch still running), counted at their ceiling of ${money(unknown.dollars)}.` : ""));
  lines.push(measuresLine(result));
  const notable = result.memos.filter((m) => m.outcome !== "rewritten" && m.outcome !== "deferred");
  if (notable.length) lines.push("| Issuer | Outcome | Why |\n|---|---|---|\n" + notable.map((m) => `| ${m.ticker} | ${m.outcome} | ${cell(m.detail.map(publicDetail).join("; ")).slice(0, 400)} |`).join("\n"));
  if (result.pilot) lines.push(pilotMarkdown(result.pilot).trimEnd());
  return lines.join("\n\n");
}

export interface StatusInput {
  stale: StaleList;
  /** src/data/universe/pending-filings.json. */
  register: FilingRegister;
  /** The month's ledger (scripts/memos/ledger.ts), or why it could not be read or verified. */
  ledger: Ledger | { error: string };
  /** The latest lane run's result, if any. */
  last: LaneResult | null;
  /** Null when a repository variable is malformed. */
  config: LaneConfig | null;
  /** Which keys the latest lane run found in the memo-ai environment; null when no lane run is on record. */
  keys: { anthropic: boolean; openai: boolean } | null;
  /** Issuers whose memo is pinned as current. */
  current?: number;
  month: string;
  /** Why the latest lane record is not shown, when it could not be read or verified. */
  lastNote?: string | null;
  /** Review batches runs on main left running and no run has settled. */
  pending?: { run: number; created: string }[];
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
      `- Drafts: ${config.drafter.label}, ${config.drafter.effort} effort, through Batches. Reviews: ${config.reviewer.label} (${config.reviewer.model}), ${config.reviewer.effort} effort, ${config.reviewer.mode === "batch" ? "through OpenAI's Batch API" : "synchronous Responses requests"}, up to ${config.reviewer.maxOutputTokens.toLocaleString("en-US")} output tokens; price ${config.reviewer.price ? `${money(config.reviewer.price.input)} in / ${money(config.reviewer.price.output)} out per million tokens` : "**not configured**, so the lane will not call it"}.`,
      `- Caps: ${money(config.runCap)} a run, ${money(config.monthCap)} a month${config.pilot ? `. **Pilot**: at most ${config.maxMemos} memos a run` : ""}${config.compare ? `, each also reviewed at ${config.compare} effort for comparison (recorded only)` : ""}.`,
    ].join("\n"));
  }

  out.push("### Spend");
  if ("error" in input.ledger) out.push(`The ledger could not be read or verified: ${input.ledger.error}. The lane spends nothing until it can be.`);
  else {
    const spent = input.ledger;
    out.push(`${money(spent.dollars)} this month across ${spent.attempts} run attempt(s), from the ledger (actual spend from the APIs' usage, with any request of unknown billing at its ceiling; an attempt that never recorded its spend counts its full allowance).`);
  }
  if (input.last) {
    out.push(`Last run: ${money(input.last.spend.total)} (drafts ${money(input.last.spend.drafts)}, reviews ${money(input.last.spend.reviews)}).`);
    out.push(measuresLine(input.last));
  }
  if (input.lastNote) out.push(input.lastNote);
  if (input.pending?.length) out.push(`Review batches left running and not yet collected: ${input.pending.map((p) => `run ${p.run} (${p.created})`).join(", ")}. Each counts at its ceiling until a run collects it; no new memo is planned until then.`);

  out.push("### Memos");
  const withdrawn = Object.entries(stale.stale).sort(([a], [b]) => a.localeCompare(b));
  out.push(`${input.current !== undefined ? `Current: ${input.current}. ` : ""}Dated and still shown: ${stale.dated.length}. Withdrawn: ${withdrawn.length}. Not attached because the ticker now names another issuer: ${stale.unbound.length}.`);
  if (input.last) {
    const c = input.last.counts;
    out.push(`Last run: attempted ${c.attempted}, rewritten ${c.rewritten}, rejected ${c.rejected}, failed ${c.failed}, deferred ${c.deferred}.${input.last.reasons.length ? " " + input.last.reasons.join(" ") : ""}`);
    if (input.last.planted.length) out.push(`Planted faults: ${plantedLine(input.last.planted)}.`);
  } else out.push("No memo lane run is on record.");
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
