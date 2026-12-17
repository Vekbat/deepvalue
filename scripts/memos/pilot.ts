// =============================================================================
// MEMO LANE: THE COMPARISON PILOT'S REPORT
// A comparison pilot (DEEPVALUE_MEMO_PILOT_COMPARE) reviews every memo twice in
// one batch: at the reviewer's own effort, whose verdict alone publishes, edits
// or blocks a memo, and at a second effort, recorded and measured only. This
// report sets the two side by side for the owner: what each effort cost and
// used, what it said, whether it caught the planted faults, and where the two
// disagreed. It names memos by ticker and rules by number, and carries nothing
// of a memo's text: no reasons, no edits, no figures. Pure: assemble feeds it.
// =============================================================================

import type { Effort } from "./config";
import type { ReviewRecord } from "./lane";
import { FAULTS, type Fault } from "./planted";

/** Memos the lane rewrites in an average month and in a peak month (Dec 2026 estimate, docs/memos.md). */
export const MONTHLY_MEMOS = { average: 376, peak: 625 } as const;
/** The decision rule's agreement threshold, in percent: the compared effort must agree with the reviewer's own on this share. */
const AGREEMENT_PERCENT = 95;
/** The decision rule's sample threshold, in percent: of the memos sent, this share must have a verdict from both efforts. */
const COVERAGE_PERCENT = 90;
export const MIN_AGREEMENT = AGREEMENT_PERCENT / 100;
export const MIN_COVERAGE = COVERAGE_PERCENT / 100;
/** The fewest of `compared` verdicts that must agree to reach MIN_AGREEMENT: with 14 memos, all 14 (13 of 14 is 92.9%). */
export const requiredAgreement = (compared: number) => Math.ceil((AGREEMENT_PERCENT * compared) / 100);
/** The fewest of `sent` memos that must have a verdict from both efforts for the rule to be measured: 13 of 14. */
export const requiredCompared = (sent: number) => Math.ceil((COVERAGE_PERCENT * sent) / 100);
/** The reviewer's rules (scripts/memos/review.ts, REVIEW_SYSTEM), by number, in a word or two. */
export const RULE_NAMES: Record<number, string> = { 1: "figures", 2: "comparisons", 3: "invented events", 4: "caveats", 5: "advice", 6: "form" };

export interface Stats { n: number; mean: number; p90: number; max: number }

/**
 * What is known of a batch request's billing (scripts/memos/lane.ts, batchReviews). reported: the API reported its
 * usage. expired: the batch expired or was cancelled before it ran. failed: the API refused it, or the batch failed
 * validation; not billed. unknown: it may have run and been billed, so it counts at its ceiling. unsent: it never
 * reached OpenAI: over the cap, past the deadline or into a new billing month, or its batch could not be uploaded or
 * was refused.
 */
export type ReviewBilling = "reported" | "expired" | "failed" | "unknown" | "unsent";

/** A planted fault, as one effort saw it: rejected naming the rule it breaks, reviewed and not so rejected, or no verdict. */
export type CanaryResult = "caught" | "missed" | "not reviewed";

export interface EffortReport {
  effort: Effort;
  /** primary: the reviewer's own effort, which decides publication. comparison: recorded only. */
  role: "primary" | "comparison";
  /** Every review request of this effort, planted ones included, by what is known of its billing (they add up to `total`). */
  requests: { total: number } & Record<ReviewBilling, number>;
  /** Per review with reported usage: input (cached included), output, and reasoning (part of output) tokens. */
  tokens: { input: Stats | null; output: Stats | null; reasoning: Stats | null };
  /**
   * Dollars at the price the run counted: `total` includes reviews of unknown billing at their ceilings;
   * `perReview` and `perMemoReview` are means over reviews with reported usage only (null with none).
   */
  cost: { total: number; perReview: number | null; perMemoReview: number | null };
  /** The verdicts on the drafted memos (not the planted ones). */
  verdicts: { approve: number; edits: number; reject: number };
  /** Reviews that reached OpenAI and returned no verdict: `truncated` counts the incomplete responses among them. */
  noVerdict: number;
  truncated: number;
  /** The planted faults this effort rejected naming the rule each breaks, those it did not, and those it returned no verdict on. */
  canaries: { caught: number; of: number; missed: Fault[]; notReviewed: Fault[] };
}

export interface Disagreement { ticker: string; primary: { verdict: string; rules: number[] }; comparison: { verdict: string; rules: number[] } }

export type RuleVerdict = "yes" | "no" | "insufficient data";

export interface PilotReport {
  schema: 1;
  primary: EffortReport;
  comparison: EffortReport;
  /**
   * The population is every drafted memo whose reviews were sent (`sent`), whatever happened to it for publication
   * since. `compared`: those both efforts returned a verdict for, each checked to answer exactly the request sent.
   * `minCompared`: the fewest of `sent` that must be compared (90%) for the rule to be measured. `required`: the fewest
   * compared that must agree (95%), null with none compared. `notCompared`: sent with no such verdict from one effort or both.
   */
  agreement: { sent: number; compared: number; agreed: number; rate: number | null; minCompared: number; required: number | null; notCompared: number };
  disagreements: Disagreement[];
  /**
   * Memos the compared effort would have let through, approving them or returning edits, that the reviewer's own
   * effort rejected: it is more lenient on a memo the reviewer would not publish.
   */
  lenientOverRejected: number;
  /**
   * The month's OpenAI cost of memo reviews at each effort: its mean reported cost per memo review, times the memos
   * of an average and a peak month. `canariesPerRun`: what the three planted reviews add to each run. Only when both
   * efforts have a memo review with reported usage (`sufficient`); otherwise every figure is null.
   */
  projection: { memos: typeof MONTHLY_MEMOS; sufficient: boolean;
    byEffort: { effort: Effort; perMemo: number | null; average: number | null; peak: number | null; canariesPerRun: number | null }[] };
  /**
   * The decision rule (docs/memos.md): the compared effort is eligible to become the default only if it caught every
   * planted fault, agreed on 95% of the memos compared, never let through a memo the reviewer's own effort rejected,
   * and the sample measures all three: 90% of the memos sent compared, a verdict on each planted fault, and reported
   * usage at both efforts. `verdict`: no when a condition failed on what was measured, insufficient data when none did
   * but the sample is short, else yes. `reasons`: the failures and shortfalls, or every condition when it is yes.
   */
  rule: { canaries: boolean; agreement: boolean; neverLenientOverRejected: boolean;
    sample: { compared: boolean; canaries: boolean; usage: boolean }; verdict: RuleVerdict; eligible: boolean; reasons: string[] };
}

/** One drafted memo whose reviews were sent: each effort's review, verified by assemble (undefined when it has none). */
export interface PilotPair { ticker: string; primary: ReviewRecord | undefined; comparison: ReviewRecord | undefined }

export interface PilotInput {
  efforts: { primary: Effort; comparison: Effort };
  /** Every review record of each effort, sent or not. */
  records: { primary: readonly ReviewRecord[]; comparison: readonly ReviewRecord[] };
  /** Each drafted memo whose reviews were sent, with each effort's verified review. */
  memos: readonly PilotPair[];
  /** Each planted fault, as each effort saw it. */
  canaries: readonly { fault: Fault; primary: CanaryResult; comparison: CanaryResult }[];
}

/** Mean, 90th percentile (nearest rank) and maximum, or null with nothing to measure. */
export function stats(values: readonly number[]): Stats | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, mean: sorted.reduce((a, b) => a + b, 0) / sorted.length, p90: sorted[Math.ceil(0.9 * sorted.length) - 1]!, max: sorted[sorted.length - 1]! };
}

const mean = (values: readonly number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
/** A record's billing: a review never put in a batch has none recorded, and was not sent. */
const billingOf = (r: ReviewRecord): ReviewBilling => r.billing ?? "unsent";
/** Reviews whose usage the API reported: the only ones the usage and cost figures measure. */
const reportedOf = (records: readonly ReviewRecord[]) => records.filter((r) => billingOf(r) === "reported" && r.usage);
const BILLINGS: readonly ReviewBilling[] = ["reported", "expired", "failed", "unknown", "unsent"];

function effortReport(effort: Effort, role: EffortReport["role"], records: readonly ReviewRecord[], seen: readonly { fault: Fault; result: CanaryResult }[]): EffortReport {
  const reported = reportedOf(records);
  const reached = records.filter((r) => billingOf(r) !== "unsent");
  const memos = records.filter((r) => !r.planted && r.status === "reviewed" && r.verdict);
  const count = (verdict: string) => memos.filter((r) => r.verdict!.verdict === verdict).length;
  const noVerdict = reached.filter((r) => r.status !== "reviewed");
  const requests = { total: records.length, ...Object.fromEntries(BILLINGS.map((b) => [b, records.filter((r) => billingOf(r) === b).length])) } as EffortReport["requests"];
  return {
    effort, role, requests,
    tokens: {
      input: stats(reported.map((r) => r.usage!.inputTokens + r.usage!.cachedInputTokens)),
      output: stats(reported.map((r) => r.usage!.outputTokens)),
      reasoning: stats(reported.filter((r) => r.usage!.reasoningTokens !== undefined).map((r) => r.usage!.reasoningTokens!)),
    },
    cost: { total: records.reduce((sum, r) => sum + (r.cost ?? 0), 0), perReview: mean(reported.map((r) => r.cost ?? 0)),
      perMemoReview: mean(reported.filter((r) => !r.planted).map((r) => r.cost ?? 0)) },
    verdicts: { approve: count("approve"), edits: count("edits"), reject: count("reject") },
    noVerdict: noVerdict.length,
    truncated: noVerdict.filter((r) => r.attempts.some((a) => a.kind === "truncated")).length,
    canaries: { caught: seen.filter((c) => c.result === "caught").length, of: FAULTS.length,
      missed: seen.filter((c) => c.result === "missed").map((c) => c.fault), notReviewed: seen.filter((c) => c.result === "not reviewed").map((c) => c.fault) },
  };
}

const verdictOf = (record: ReviewRecord | undefined) => (record?.status === "reviewed" && record.verdict ? record.verdict : null);
const percent = (n: number | null) => (n === null ? "n/a" : `${(n * 100).toFixed(1)}%`);

export function pilotReport(input: PilotInput): PilotReport {
  // Count each canonical fault once. Conflicting or repeated rows give neither effort a reliable result.
  const canaryErrors: string[] = [];
  if (input.canaries.some((c) => !FAULTS.includes(c.fault))) canaryErrors.push("the report contains an unknown planted fault");
  const canaries = FAULTS.map((fault) => {
    const rows = input.canaries.filter((c) => c.fault === fault);
    if (rows.length > 1) canaryErrors.push(`duplicate results for planted fault ${fault}`);
    return { fault, row: rows.length === 1 ? rows[0] : undefined };
  });
  const seen = (side: "primary" | "comparison") => canaries.map(({ fault, row }) => ({ fault, result: row?.[side] ?? "not reviewed" }));
  const primary = effortReport(input.efforts.primary, "primary", input.records.primary, seen("primary"));
  const comparison = effortReport(input.efforts.comparison, "comparison", input.records.comparison, seen("comparison"));
  const disagreements: Disagreement[] = [];
  let compared = 0, agreed = 0, lenientOverRejected = 0;
  const lenient: string[] = [];
  for (const memo of input.memos) {
    const a = verdictOf(memo.primary), b = verdictOf(memo.comparison);
    if (!a || !b) continue;
    compared++;
    if (a.verdict === b.verdict) { agreed++; continue; }
    // Approve and edits both let a memo through: either, where the reviewer's own effort rejects, fails the rule.
    if (b.verdict !== "reject" && a.verdict === "reject") { lenientOverRejected++; lenient.push(memo.ticker); }
    disagreements.push({ ticker: memo.ticker, primary: { verdict: a.verdict, rules: [...a.rules].sort((x, y) => x - y) },
      comparison: { verdict: b.verdict, rules: [...b.rules].sort((x, y) => x - y) } });
  }
  const sent = input.memos.length;
  const rate = compared ? agreed / compared : null;
  const required = compared ? requiredAgreement(compared) : null;
  const minCompared = requiredCompared(sent);
  const sufficient = primary.cost.perMemoReview !== null && comparison.cost.perMemoReview !== null;
  const projected = (report: EffortReport, records: readonly ReviewRecord[]) => {
    const perMemo = sufficient ? report.cost.perMemoReview : null;
    const canary = sufficient ? mean(reportedOf(records).filter((r) => r.planted).map((r) => r.cost ?? 0)) : null;
    return { effort: report.effort, perMemo, average: perMemo === null ? null : perMemo * MONTHLY_MEMOS.average, peak: perMemo === null ? null : perMemo * MONTHLY_MEMOS.peak,
      canariesPerRun: canary === null ? null : canary * FAULTS.length };
  };

  const own = primary.effort, other = comparison.effort, c = comparison.canaries;
  const sample = { compared: sent > 0 && compared >= minCompared, canaries: !canaryErrors.length && c.notReviewed.length === 0, usage: sufficient };
  const rule = { canaries: sample.canaries && c.caught === c.of, agreement: sample.compared && required !== null && agreed >= required, neverLenientOverRejected: lenientOverRejected === 0 };
  // A condition fails only on what was measured: a missed planted fault, a lenient verdict, or agreement short over a full sample.
  const failed = { canaries: c.missed.length > 0, agreement: sample.compared && !rule.agreement, lenient: !rule.neverLenientOverRejected };
  const verdict: RuleVerdict = failed.canaries || failed.agreement || failed.lenient ? "no"
    : sample.compared && sample.canaries && sample.usage && rule.canaries && rule.agreement ? "yes" : "insufficient data";
  const without = (efforts: string[]) => `${efforts.join(" and ")} had no memo review with reported usage, so neither cost nor a projection can be measured`;
  const why = {
    canaries: rule.canaries ? `${other} caught ${c.caught} of ${c.of} planted faults`
      : failed.canaries ? `${other} missed ${c.missed.length} of ${c.of} planted faults (${c.missed.join(", ")})` : null,
    canarySample: !c.notReviewed.length ? null : `${other} returned no verdict on ${c.notReviewed.length} of ${c.of} planted faults (${c.notReviewed.join(", ")})`,
    agreement: !compared ? null : `${other} agreed with ${own} on ${agreed} of ${compared} memos compared (${percent(rate)})${rule.agreement || !sample.compared ? "" : `, below the ${required} of ${compared} that ${AGREEMENT_PERCENT}% requires`}`,
    sample: sample.compared ? null : sent === 0 ? "no memo's reviews were sent, so agreement cannot be measured"
      : `only ${compared} of the ${sent} memos sent had a verdict from both efforts, under the ${minCompared} (${COVERAGE_PERCENT}%) the rule needs`,
    lenient: rule.neverLenientOverRejected ? `${other} approved or edited no memo ${own} rejected`
      : `${other} approved or edited ${lenientOverRejected} memo(s) ${own} rejected (${lenient.join(", ")})`,
    usage: sufficient ? null : without([primary, comparison].filter((r) => r.cost.perMemoReview === null).map((r) => r.effort)),
  };
  const reasons = (verdict === "yes" ? [why.canaries, why.agreement, why.lenient]
    : [failed.canaries && why.canaries, failed.agreement && why.agreement, failed.lenient && why.lenient, ...canaryErrors, why.canarySample, why.sample, why.usage])
    .filter((r): r is string => Boolean(r));
  return {
    schema: 1, primary, comparison,
    agreement: { sent, compared, agreed, rate, minCompared, required, notCompared: sent - compared },
    disagreements, lenientOverRejected,
    projection: { memos: MONTHLY_MEMOS, sufficient, byEffort: [projected(primary, input.records.primary), projected(comparison, input.records.comparison)] },
    rule: { ...rule, sample, verdict, eligible: verdict === "yes", reasons },
  };
}

const usd = (n: number | null, places = 2) => (n === null ? "n/a" : `$${n.toFixed(places)}`);
const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const triple = (s: Stats | null) => (s ? `${whole(s.mean)} / ${whole(s.p90)} / ${whole(s.max)}` : "none reported");
const rulesText = (rules: number[]) => (rules.length ? `rules ${rules.map((n) => `${n} (${RULE_NAMES[n] ?? "unknown"})`).join(", ")}` : "no rule cited");
const check = (ok: boolean, measured = true) => (!measured ? "not measured" : ok ? "yes" : "**no**");
const sentence = (parts: string[]) => (parts.length ? parts.join("; ").replace(/^./, (x) => x.toUpperCase()) + "." : "");

/** A comparison effort that missed a planted fault, said first and plainly. Null when it missed none. */
export function canaryWarning(report: PilotReport): string | null {
  const c = report.comparison;
  if (!c.canaries.missed.length) return null;
  return `**Comparison pilot: the ${c.effort}-effort reviewer missed ${c.canaries.missed.length} of ${c.canaries.of} planted faults (${c.canaries.missed.join(", ")}).** ` +
    `This does not block the run: only the ${report.primary.effort}-effort verdicts publish, edit or block a memo. It does fail the decision rule for making ${c.effort} the default.`;
}

/** The report as Markdown, for the step summary and the run's artifact. Tickers, verdicts, rule numbers and measures only. */
export function pilotMarkdown(report: PilotReport): string {
  const { primary: a, comparison: b, agreement: g, rule } = report;
  const row = (label: string, f: (r: EffortReport) => string) => `| ${label} | ${f(a)} | ${f(b)} |`;
  const lines = [
    `### Comparison pilot: ${a.effort} against ${b.effort} effort`,
    ...(canaryWarning(report) ? [canaryWarning(report)!] : []),
    `Every memo was reviewed at both efforts in one batch. Only the ${a.effort}-effort verdicts decided publication; the ${b.effort}-effort verdicts were recorded and never acted on.`,
    "",
    `| | ${a.effort} (decides) | ${b.effort} (compared) |`,
    "|---|---|---|",
    row("Review requests (planted included)", (r) => String(r.requests.total)),
    row("Usage reported", (r) => String(r.requests.reported)),
    row("Expired or cancelled, not billed", (r) => String(r.requests.expired)),
    row("Refused or failed, not billed", (r) => String(r.requests.failed)),
    row("Billing unknown, counted at ceiling", (r) => String(r.requests.unknown)),
    row("Not sent (cap, deadline, month, or upload failed)", (r) => String(r.requests.unsent)),
    row("Input tokens, mean / p90 / max", (r) => triple(r.tokens.input)),
    row("Output tokens, mean / p90 / max", (r) => triple(r.tokens.output)),
    row("Reasoning tokens, mean / p90 / max", (r) => triple(r.tokens.reasoning)),
    row("Cost per review (reported usage)", (r) => usd(r.cost.perReview, 4)),
    row("Cost per memo review (reported usage)", (r) => usd(r.cost.perMemoReview, 4)),
    row("All reviews, unknown billing at ceiling", (r) => usd(r.cost.total)),
    row("Approve / edits / reject", (r) => `${r.verdicts.approve} / ${r.verdicts.edits} / ${r.verdicts.reject}`),
    row("Planted faults caught", (r) => `${r.canaries.caught} of ${r.canaries.of}${r.canaries.missed.length ? ` (missed: ${r.canaries.missed.join(", ")})` : ""}${r.canaries.notReviewed.length ? ` (no verdict: ${r.canaries.notReviewed.join(", ")})` : ""}`),
    row("Truncated or incomplete", (r) => String(r.truncated)),
    row("Other reviews sent with no verdict", (r) => String(r.noVerdict - r.truncated)),
    "",
    g.compared
      ? `Of the ${g.sent} memos whose reviews were sent, ${g.compared} had a verdict from both efforts; they agreed on ${g.agreed} (${percent(g.rate)}).`
      : g.sent ? `Of the ${g.sent} memos whose reviews were sent, none had a verdict from both efforts, so agreement could not be measured.`
        : "No memo's reviews were sent, so agreement could not be measured.",
    ...(g.notCompared ? [`${g.notCompared} memo(s) sent lacked a verified verdict from one effort or both and are not compared.`] : []),
  ];
  if (report.disagreements.length) {
    lines.push("", `| Ticker | ${a.effort} | ${b.effort} |`, "|---|---|---|",
      ...report.disagreements.map((d) => `| ${d.ticker} | ${d.primary.verdict} (${rulesText(d.primary.rules)}) | ${d.comparison.verdict} (${rulesText(d.comparison.rules)}) |`));
  } else if (g.compared) lines.push("No memo was given different verdicts.");
  lines.push("");
  if (report.projection.sufficient) {
    lines.push(`Projected monthly OpenAI cost of memo reviews, from each effort's mean reported cost per memo review at the Batch price this run counted:`,
      "",
      `| Effort | Per memo | ${report.projection.memos.average} memos (average month) | ${report.projection.memos.peak} memos (peak month) | Planted reviews, each run |`,
      "|---|---|---|---|---|",
      ...report.projection.byEffort.map((p) => `| ${p.effort} | ${usd(p.perMemo, 4)} | ${usd(p.average)} | ${usd(p.peak)} | ${usd(p.canariesPerRun)} |`));
  } else {
    lines.push(`Projected monthly OpenAI cost of memo reviews: **insufficient data**. ${sentence([[a, b].filter((r) => r.cost.perMemoReview === null).map((r) => r.effort).join(" and ") + " had no memo review with reported usage"])}`);
  }
  const sample = !g.sent ? "no memo reviews were sent"
    : !g.compared ? `none of the ${g.sent} memos sent could be compared (need ${g.minCompared} for ${COVERAGE_PERCENT}%)`
    : `${g.compared} of ${g.sent} memos sent compared, of the ${g.minCompared} (${COVERAGE_PERCENT}%) needed`;
  lines.push("",
    `Decision rule (docs/memos.md): ${b.effort} becomes the default only if all three hold, on a sample that measures them.`,
    `- Catches all ${b.canaries.of} planted faults: ${check(rule.canaries, rule.canaries || b.canaries.missed.length > 0)} (${b.canaries.caught} of ${b.canaries.of}${b.canaries.notReviewed.length ? `, no verdict on ${b.canaries.notReviewed.length}` : ""}).`,
    `- Agrees with ${a.effort} on at least ${AGREEMENT_PERCENT}% of verdicts: ${check(rule.agreement, rule.sample.compared)} (${g.compared ? `${g.agreed} of ${g.compared}, ${percent(g.rate)}` : "none compared"}).` +
      (g.required !== null ? ` With ${g.compared} memos, ${AGREEMENT_PERCENT}% means ${g.required} of ${g.compared} must agree.` : ""),
    `- Never approves or edits a memo ${a.effort} rejects: ${check(rule.neverLenientOverRejected, g.compared > 0)}${g.compared ? ` (${report.lenientOverRejected})` : ""}.`,
    `- Sample: ${sample}; usage reported at both efforts: ${rule.sample.usage ? "yes" : "no"}.`,
    `**${b.effort} eligible: ${rule.verdict}.** ${sentence(rule.reasons)}`);
  return lines.join("\n") + "\n";
}
