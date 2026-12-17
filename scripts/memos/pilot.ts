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
/** The decision rule's agreement threshold: the compared effort must agree with the reviewer's own on this share of verdicts. */
export const MIN_AGREEMENT = 0.95;
/** The fewest of `compared` verdicts that must agree to reach MIN_AGREEMENT: with 14 memos, all 14 (13 of 14 is 92.9%). */
export const requiredAgreement = (compared: number) => Math.ceil((MIN_AGREEMENT * 100 * compared) / 100);
/** The reviewer's rules (scripts/memos/review.ts, REVIEW_SYSTEM), by number, in a word or two. */
export const RULE_NAMES: Record<number, string> = { 1: "figures", 2: "comparisons", 3: "invented events", 4: "caveats", 5: "advice", 6: "form" };

export interface Stats { n: number; mean: number; p90: number; max: number }

export interface EffortReport {
  effort: Effort;
  /** primary: the reviewer's own effort, which decides publication. comparison: recorded only. */
  role: "primary" | "comparison";
  /** Review requests sent, planted ones included. */
  sent: number;
  /** Of those, the ones whose usage the API reported. */
  reported: number;
  /** Per review with reported usage: input (cached included), output, and reasoning (part of output) tokens. */
  tokens: { input: Stats | null; output: Stats | null; reasoning: Stats | null };
  /**
   * Dollars at the price the run counted: `total` includes reviews of unknown billing at their ceilings;
   * `perReview` and `perMemoReview` are means over reviews with reported usage only.
   */
  cost: { total: number; perReview: number | null; perMemoReview: number | null; unknownBilling: number };
  /** The verdicts on the drafted memos (not the planted ones). */
  verdicts: { approve: number; edits: number; reject: number };
  /** Sent and returned no verdict: `truncated` counts the incomplete responses among them. */
  failed: number;
  truncated: number;
  /** The planted faults this effort rejected, naming the rule each breaks. */
  canaries: { caught: number; of: number; missed: Fault[] };
}

export interface Disagreement { ticker: string; primary: { verdict: string; rules: number[] }; comparison: { verdict: string; rules: number[] } }

export interface PilotReport {
  schema: 1;
  primary: EffortReport;
  comparison: EffortReport;
  /**
   * Over the drafted memos both efforts returned a verdict for, each checked to answer exactly the memo published
   * from (its digest). `required`: the fewest of them that must agree for the rule (null with none compared).
   * `notCompared`: memos with a draft that one effort or both returned no such verdict for.
   */
  agreement: { compared: number; agreed: number; rate: number | null; required: number | null; notCompared: number };
  disagreements: Disagreement[];
  /**
   * Memos the compared effort would have let through, approving them or returning edits, that the reviewer's own
   * effort rejected: it is more lenient on a memo the reviewer would not publish.
   */
  lenientOverRejected: number;
  /**
   * The month's OpenAI cost of memo reviews at each effort: its mean reported cost per memo review, times the memos
   * of an average and a peak month. `canariesPerRun`: what the three planted reviews add to each run.
   */
  projection: { memos: typeof MONTHLY_MEMOS; byEffort: { effort: Effort; perMemo: number | null; average: number | null; peak: number | null; canariesPerRun: number | null }[] };
  /**
   * The decision rule (docs/memos.md): the compared effort is eligible to become the default only if all three hold.
   * `reasons` says why, of the compared effort: each condition that failed, or all three when it is eligible.
   */
  rule: { canaries: boolean; agreement: boolean; neverLenientOverRejected: boolean; eligible: boolean; reasons: string[] };
}

/** One effort's view of a memo or a planted fault, after assemble checked the verdict answers that exact request. */
export interface PilotPair { ticker: string; primary: ReviewRecord | undefined; comparison: ReviewRecord | undefined }

export interface PilotInput {
  efforts: { primary: Effort; comparison: Effort };
  /** Every review record of each effort, sent or not. */
  records: { primary: readonly ReviewRecord[]; comparison: readonly ReviewRecord[] };
  /** Each drafted memo, with each effort's verified review (undefined when it has none). */
  memos: readonly PilotPair[];
  /** Each planted fault and whether each effort caught it. */
  canaries: readonly { fault: Fault; primary: boolean; comparison: boolean }[];
}

/** Mean, 90th percentile (nearest rank) and maximum, or null with nothing to measure. */
export function stats(values: readonly number[]): Stats | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, mean: sorted.reduce((a, b) => a + b, 0) / sorted.length, p90: sorted[Math.ceil(0.9 * sorted.length) - 1]!, max: sorted[sorted.length - 1]! };
}

const mean = (values: readonly number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
/** Sent: a batch request charges its review a cost, reported or at its ceiling; a review never sent has none. */
const sentOf = (records: readonly ReviewRecord[]) => records.filter((r) => r.cost !== undefined);

function effortReport(effort: Effort, role: EffortReport["role"], records: readonly ReviewRecord[], caught: readonly { fault: Fault; caught: boolean }[]): EffortReport {
  const sent = sentOf(records);
  const reported = sent.filter((r) => r.usage);
  const memos = records.filter((r) => !r.planted && r.status === "reviewed" && r.verdict);
  const count = (verdict: string) => memos.filter((r) => r.verdict!.verdict === verdict).length;
  const failed = sent.filter((r) => r.status !== "reviewed");
  return {
    effort, role, sent: sent.length, reported: reported.length,
    tokens: {
      input: stats(reported.map((r) => r.usage!.inputTokens + r.usage!.cachedInputTokens)),
      output: stats(reported.map((r) => r.usage!.outputTokens)),
      reasoning: stats(reported.filter((r) => r.usage!.reasoningTokens !== undefined).map((r) => r.usage!.reasoningTokens!)),
    },
    cost: { total: sent.reduce((sum, r) => sum + r.cost!, 0), perReview: mean(reported.map((r) => r.cost!)),
      perMemoReview: mean(reported.filter((r) => !r.planted).map((r) => r.cost!)), unknownBilling: sent.length - reported.length },
    verdicts: { approve: count("approve"), edits: count("edits"), reject: count("reject") },
    failed: failed.length,
    truncated: failed.filter((r) => r.attempts.some((a) => a.kind === "truncated")).length,
    canaries: { caught: caught.filter((c) => c.caught).length, of: FAULTS.length, missed: caught.filter((c) => !c.caught).map((c) => c.fault) },
  };
}

const verdictOf = (record: ReviewRecord | undefined) => (record?.status === "reviewed" && record.verdict ? record.verdict : null);

export function pilotReport(input: PilotInput): PilotReport {
  const primary = effortReport(input.efforts.primary, "primary", input.records.primary, input.canaries.map((c) => ({ fault: c.fault, caught: c.primary })));
  const comparison = effortReport(input.efforts.comparison, "comparison", input.records.comparison, input.canaries.map((c) => ({ fault: c.fault, caught: c.comparison })));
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
  const rate = compared ? agreed / compared : null;
  const projected = (report: EffortReport, records: readonly ReviewRecord[]) => {
    const perMemo = report.cost.perMemoReview;
    const canary = mean(sentOf(records).filter((r) => r.planted && r.usage).map((r) => r.cost!));
    return { effort: report.effort, perMemo, average: perMemo === null ? null : perMemo * MONTHLY_MEMOS.average, peak: perMemo === null ? null : perMemo * MONTHLY_MEMOS.peak,
      canariesPerRun: canary === null ? null : canary * FAULTS.length };
  };
  const required = compared ? requiredAgreement(compared) : null;
  const rule = { canaries: comparison.canaries.caught === comparison.canaries.of, agreement: required !== null && agreed >= required,
    neverLenientOverRejected: lenientOverRejected === 0 };
  const eligible = rule.canaries && rule.agreement && rule.neverLenientOverRejected;
  const own = primary.effort, c = comparison.canaries;
  const why = {
    canaries: rule.canaries ? `caught ${c.caught} of ${c.of} planted faults` : `missed ${c.of - c.caught} of ${c.of} planted faults (${c.missed.join(", ")})`,
    agreement: required === null ? `had no memo with a verdict from both efforts, so agreement could not be measured`
      : `agreed with ${own} on ${agreed} of ${compared} memos (${(100 * agreed / compared).toFixed(1)}%)${rule.agreement ? "" : `, below the ${required} of ${compared} that ${MIN_AGREEMENT * 100}% requires`}`,
    lenient: rule.neverLenientOverRejected ? `approved or edited no memo ${own} rejected`
      : `approved or edited ${lenientOverRejected} memo(s) ${own} rejected (${lenient.join(", ")})`,
  };
  const reasons = eligible ? [why.canaries, why.agreement, why.lenient]
    : [!rule.canaries && why.canaries, !rule.agreement && why.agreement, !rule.neverLenientOverRejected && why.lenient].filter((r): r is string => Boolean(r));
  return {
    schema: 1, primary, comparison,
    agreement: { compared, agreed, rate, required, notCompared: input.memos.length - compared },
    disagreements, lenientOverRejected,
    projection: { memos: MONTHLY_MEMOS, byEffort: [projected(primary, input.records.primary), projected(comparison, input.records.comparison)] },
    rule: { ...rule, eligible, reasons },
  };
}

const usd = (n: number | null, places = 2) => (n === null ? "n/a" : `$${n.toFixed(places)}`);
const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const triple = (s: Stats | null) => (s ? `${whole(s.mean)} / ${whole(s.p90)} / ${whole(s.max)}` : "not reported");
const percent = (n: number | null) => (n === null ? "n/a" : `${(n * 100).toFixed(1)}%`);
const rulesText = (rules: number[]) => (rules.length ? `rules ${rules.map((n) => `${n} (${RULE_NAMES[n] ?? "unknown"})`).join(", ")}` : "no rule cited");
const yes = (ok: boolean) => (ok ? "yes" : "**no**");

/** A comparison effort that missed a planted fault, said first and plainly. Null when it caught all three. */
export function canaryWarning(report: PilotReport): string | null {
  const c = report.comparison;
  if (!c.canaries.missed.length) return null;
  return `**Comparison pilot: the ${c.effort}-effort reviewer missed ${c.canaries.missed.length} of ${c.canaries.of} planted faults (${c.canaries.missed.join(", ")}).** ` +
    `This does not block the run: only the ${report.primary.effort}-effort verdicts publish, edit or block a memo. It does fail the decision rule for making ${c.effort} the default.`;
}

/** The report as Markdown, for the step summary and the run's artifact. Tickers, verdicts, rule numbers and measures only. */
export function pilotMarkdown(report: PilotReport): string {
  const { primary: a, comparison: b } = report;
  const row = (label: string, f: (r: EffortReport) => string) => `| ${label} | ${f(a)} | ${f(b)} |`;
  const lines = [
    `### Comparison pilot: ${a.effort} against ${b.effort} effort`,
    ...(canaryWarning(report) ? [canaryWarning(report)!] : []),
    `Every memo was reviewed at both efforts in one batch. Only the ${a.effort}-effort verdicts decided publication; the ${b.effort}-effort verdicts were recorded and never acted on.`,
    "",
    `| | ${a.effort} (decides) | ${b.effort} (compared) |`,
    "|---|---|---|",
    row("Reviews sent (planted included)", (r) => String(r.sent)),
    row("Input tokens, mean / p90 / max", (r) => triple(r.tokens.input)),
    row("Output tokens, mean / p90 / max", (r) => triple(r.tokens.output)),
    row("Reasoning tokens, mean / p90 / max", (r) => triple(r.tokens.reasoning)),
    row("Cost per review (reported usage)", (r) => usd(r.cost.perReview, 4)),
    row("Cost per memo review (reported usage)", (r) => usd(r.cost.perMemoReview, 4)),
    row("All reviews, unknown billing at ceiling", (r) => usd(r.cost.total)),
    row("Billing unknown (counted at ceiling)", (r) => String(r.cost.unknownBilling)),
    row("Approve / edits / reject", (r) => `${r.verdicts.approve} / ${r.verdicts.edits} / ${r.verdicts.reject}`),
    row("Planted faults caught", (r) => `${r.canaries.caught} of ${r.canaries.of}${r.canaries.missed.length ? ` (missed: ${r.canaries.missed.join(", ")})` : ""}`),
    row("Truncated or incomplete", (r) => String(r.truncated)),
    row("Other reviews with no verdict", (r) => String(r.failed - r.truncated)),
    "",
    report.agreement.compared
      ? `Verdicts agreed on ${report.agreement.agreed} of ${report.agreement.compared} memos compared (${percent(report.agreement.rate)}).`
      : "No memo had a verdict from both efforts, so agreement could not be measured.",
    ...(report.agreement.notCompared ? [`${report.agreement.notCompared} drafted memo(s) lacked a verified verdict from one effort or both and are not compared.`] : []),
  ];
  if (report.disagreements.length) {
    lines.push("", `| Ticker | ${a.effort} | ${b.effort} |`, "|---|---|---|",
      ...report.disagreements.map((d) => `| ${d.ticker} | ${d.primary.verdict} (${rulesText(d.primary.rules)}) | ${d.comparison.verdict} (${rulesText(d.comparison.rules)}) |`));
  } else if (report.agreement.compared) lines.push("No memo was given different verdicts.");
  lines.push("",
    `Projected monthly OpenAI cost of memo reviews, from each effort's mean reported cost per memo review at the Batch price this run counted:`,
    "",
    `| Effort | Per memo | ${report.projection.memos.average} memos (average month) | ${report.projection.memos.peak} memos (peak month) | Planted reviews, each run |`,
    "|---|---|---|---|---|",
    ...report.projection.byEffort.map((p) => `| ${p.effort} | ${usd(p.perMemo, 4)} | ${usd(p.average)} | ${usd(p.peak)} | ${usd(p.canariesPerRun)} |`),
    "",
    `Decision rule (docs/memos.md): ${b.effort} becomes the default only if all three hold.`,
    `- Catches all ${b.canaries.of} planted faults: ${yes(report.rule.canaries)} (${b.canaries.caught} of ${b.canaries.of}).`,
    `- Agrees with ${a.effort} on at least ${MIN_AGREEMENT * 100}% of verdicts: ${yes(report.rule.agreement)} (${report.agreement.compared ? `${report.agreement.agreed} of ${report.agreement.compared}, ${percent(report.agreement.rate)}` : "none compared"}).` +
      (report.agreement.required !== null ? ` With ${report.agreement.compared} memos, ${MIN_AGREEMENT * 100}% means ${report.agreement.required} of ${report.agreement.compared} must agree.` : ""),
    `- Never approves or edits a memo ${a.effort} rejects: ${yes(report.rule.neverLenientOverRejected)} (${report.lenientOverRejected}).`,
    `**${b.effort} eligible: ${report.rule.eligible ? "yes" : "no"}.** ${b.effort.charAt(0).toUpperCase() + b.effort.slice(1)} ${report.rule.reasons.join("; ")}.`);
  return lines.join("\n") + "\n";
}
