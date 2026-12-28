// =============================================================================
// MEMO LANE
// Writes new memos for the companies whose reviewed memo a rule has withdrawn (npm run memos:stale), and only those, in
// four phases, each a step of .github/workflows/memos.yml:
//   plan     no keys. Decides whether to call anything at all, which companies to write for and in what order, and which
//            test faults to ask, all within the spending caps.
//   draft    the Anthropic key only. The writer drafts each memo in slots through Batches; code checks each draft, and
//            one that fails is asked for once more, told what failed (paid.ts, `draftWork`).
//   review   the OpenAI key only. The reviewer reads the test faults and each draft that passed, in one batch that a
//            later run collects when it is still running (reviewBatch.ts).
//   assemble no keys. Applies the edits, checks again, and decides.
//
// One company's problem never holds up the others: a memo that fails any check is left out, with its reasons, and comes
// first in the next run's plan. The whole run is held only when it cannot be trusted (plan section 5): its test faults
// were missed, its records are not its own, or the finished set does not check or build.
// Nothing here touches the network or the disk: run.ts does, and tests drive these functions with mock providers.
// =============================================================================

import type { Fact } from "../../src/ai/memo";
import { digestOf, reviewKey, type SavedBrief } from "../../src/workspace/brief";
import type { MemoBasis } from "../../src/workspace/datedMemo";
import type { MemoEvidence } from "../../src/workspace/memoRelations";
import type { SavedRecord } from "../../src/workspace/memoSet";
import type { Cleared } from "../../src/workspace/slotMemo";
import { clearedBy } from "./allowed.mjs";
import { affordable, NO_USAGE, reviewCeiling, upCents, type TokenUsage } from "./budget";
import { DECIDING_EFFORT, REVIEWER_MODEL, type Effort, type LaneConfig } from "./config";
import { ALARMS_THAT_PAUSE, carried, faultFileProblem, faultsFor, NO_SCORE, scored, type FaultFile, type Score } from "./faults";
import { describe, draftNotes, faultReview, faultsThatHold, jobId, memoReserve, readAnswers, recounted, reservesOf, sha256, subjectDigest, type DraftState, type PaidPlan, type ReadFault, type ReadMemo, type Work } from "./paid";
import { plantSlotFaults, type CodeFault } from "./planted";
import type { ProbeReport } from "./probe";
import { readingOf, type Reading } from "./reading";
import { NO_SPEND, type ReviewBatch, type ReviewState } from "./reviewBatch";
import type { SlotSubject } from "./slotPrompt";
import { slotRecord, slotTemplate, type SlotResult } from "./slots";

// --- Inputs -------------------------------------------------------------------------------------------------------

/** What a new memo for one withdrawn issuer is written from and pinned on (scripts/briefs.ts --stale, `rewrite`). */
export interface RewriteInput {
  kind: string; company: string; ticker: string; asOf: string; facts: Fact[];
  /** The evidence key; its SHA-256 is `digest`. */
  evidence: string; digest: string; basis: MemoBasis;
  /** What a slot memo is written from, its figures with their sources. Null where none can be written, and `deferred` says why. */
  slots: MemoEvidence | null; deferred?: string;
}

/** The output of `npm run --silent memos:stale`. */
export interface StaleList {
  /** The historical memo set and the rewritten set served in its place (src/workspace/memoSet.ts). */
  memos: string;
  rewritten?: string;
  reviewedClose: string | null;
  dated: string[];
  stale: Record<string, { since: string; reasons: { code: string; detail: string }[] }>;
  unbound: string[];
  rewrite: Record<string, RewriteInput>;
}

export type { SavedRecord };

// --- What one run leaves the next -----------------------------------------------------------------------------------

/** A company that still has no new memo: how many runs it has waited, what became of it in the last one, and why. */
export interface Waiting { runs: number; outcome: string; reasons: string[] }
/** Carried from run to run in each result (`LaneResult.history`): nothing else keeps it. */
export interface History { waiting: Record<string, Waiting>; score: Score }
export const NO_HISTORY: History = { waiting: {}, score: NO_SCORE };
/** The plan's promise: no company waits longer than this many runs. The weekly status names any that does. */
export const MOST_RUNS_WAITED = 2;

// --- Plan ---------------------------------------------------------------------------------------------------------

/**
 * A memo the plan attempts, the nth one request `m00n` of the plan's work. `digest` and `basis` pin the evidence it is
 * drafted from: it is published, by this run or a later one, only on exactly the data that still gives them. `last` is
 * what became of it in the run before: for the owner to read, never sent to the writer.
 */
export interface PlanJob { ticker: string; since: string; reasons: string[]; digest: string; basis: string; last?: Waiting }

export interface Plan extends PaidPlan {
  jobs: PlanJob[];
  /** What the run before left this one. */
  history: History;
  /** Companies that could have been written for and were left for a later run. */
  later: string[];
}

export interface PlanInput {
  config: LaneConfig;
  stale: StaleList;
  /** The saved test faults, parsed, or why there are none (faults.ts). */
  faults: { value: unknown } | { missing: string };
  /** What the last run that got as far as a result left (records.ts). */
  history?: History;
  keys: { anthropic: boolean; openai: boolean };
  /** Which attempt of its workflow run this is. Only the first may pay. */
  attempt?: number;
  /** Whether a person dispatched this run. Two reviewer alarms in a row stop every other one. */
  byHand?: boolean;
  /** Month-to-date spend from the ledger; null when it could not be read, undefined when not read. */
  monthToDate?: number | null;
  /** An earlier memo proposal still open, if any. */
  openProposal?: string | null;
  /** Why the data this run would write from may change under it (main moved, a data refresh running), if it may. */
  unsettled?: string | null;
  month: string;
}

/** What a rewrite is pinned on besides its evidence: its basis, as a hash. */
export const basisKey = (input: RewriteInput) => sha256(input.basis);
const subjectOf = (input: RewriteInput): SlotSubject | null => (input.slots ? { company: input.company, ticker: input.ticker, evidence: input.slots } : null);

/** The decision whether to call anything, and which memos to attempt. Calls nothing. */
export function plan(input: PlanInput): Plan {
  const { config, stale } = input, history = input.history ?? NO_HISTORY;
  const base: Plan = { schema: 1, decision: "stop", reasons: [], month: input.month, allowance: null, ceiling: 0, reserves: { drafts: 0, reviews: 0 }, file: null, codeFaults: [], jobs: [], deferred: [], later: [], history };
  // No memo can be written for these now, whatever the run may spend.
  const cannot = Object.keys(stale.stale).sort().flatMap((ticker): { ticker: string; reason: string }[] => {
    const given = stale.rewrite[ticker];
    if (!given) return [{ ticker, reason: "withheld pending SEC review: no memo until the hold clears" }];
    return given.slots ? [] : [{ ticker, reason: given.deferred ?? "no evidence a memo can be written from" }];
  });
  const stop = (reason: string, extra: Partial<Plan> = {}): Plan => ({ ...base, deferred: cannot, ...extra, reasons: [`${reason}. No calls were made.`] });

  if (!config.enabled) return stop(`Paid AI is off (${config.reason})`);
  const missing = [!input.keys.anthropic && "ANTHROPIC_API_KEY", !input.keys.openai && "OPENAI_API_KEY"].filter(Boolean);
  if (missing.length) return stop(`No ${missing.join(" or ")} in the memo-ai environment`);
  // An earlier attempt may have spent, and what it sent is not on this runner to see. Collecting a batch it left comes before any plan.
  const attempt = input.attempt ?? 1;
  if (attempt > 1) return stop(`This is attempt ${attempt} of its workflow run, and only a run's first attempt may pay: an earlier one may have, and its reserve or bill stays counted. To write memos, start a new run (Actions, Memo lane, Run workflow, mode "rewrite"). If the earlier attempt wrote its memos and only the pull request failed, mode "exclude" proposes them again at no cost, without the companies you name`);
  // First those that have waited most: one held for reading, then one that failed, then one that was never tried. Then the longest withdrawn.
  const waited = (t: string) => history.waiting[t]?.runs ?? 0, untried = (t: string) => { const last = history.waiting[t]?.outcome ?? "deferred"; return last === "held" ? 0 : last === "deferred" ? 2 : 1; };
  const candidates = Object.values(stale.rewrite).filter((c) => c.slots).sort((a, b) => waited(b.ticker) - waited(a.ticker) || untried(a.ticker) - untried(b.ticker) ||
    stale.stale[a.ticker]!.since.localeCompare(stale.stale[b.ticker]!.since) || a.ticker.localeCompare(b.ticker));
  if (!candidates.length) return stop("No withdrawn memo to rewrite");
  if (!config.drafter.price) return stop(`No price is known for ${config.drafter.model}`);
  if (!config.reviewer.price) return stop(`No price is configured for the reviewer ${config.reviewer.model}. Set DEEPVALUE_MEMO_REVIEWER_PRICE to ${config.reviewer.model}:<input>/<output> dollars per million tokens`);
  if (history.score.alarms >= ALARMS_THAT_PAUSE && !input.byHand) return stop(`The reviewer's last ${history.score.alarms} full scores each raised an alarm, so only a run started by hand goes ahead`);
  if (input.openProposal) return stop(`An earlier memo proposal is still open (${input.openProposal}). Merge or close it first`);
  if (input.unsettled) return stop(input.unsettled);
  if (input.monthToDate === null || input.monthToDate === undefined) return stop("This month's spend could not be read from the ledger", { held: true });

  if ("missing" in input.faults) return stop(input.faults.missing, { held: true });
  const problem = faultFileProblem(input.faults.value, config);
  if (problem) return stop(problem, { held: true });
  const saved = input.faults.value as FaultFile, score = carried(saved, history.score);
  const asked = faultsFor(saved, score), subjects = candidates.map((c) => subjectOf(c)!);
  const codeFaults = plantSlotFaults([...subjects, ...Object.values(asked.subjects)]);
  if (!codeFaults) return stop("Code's own three test faults could not be made from today's evidence", { held: true });
  const slipped = codeFaults.filter((f) => !f.caught);
  if (slipped.length) return stop(`The code checks let through their own test fault (${slipped.map((f) => f.fault).join(", ")})`, { codeFaults, held: true });

  // Each memo is reserved whole, two drafts and a review, so one that is started is never cut short by the cap.
  const { monthToDate } = input, left = Math.floor(Math.max(0, Math.min(config.runCap, config.monthCap - monthToDate)) * 100 + 1e-7) / 100;
  const fixed = asked.faults.reduce((sum, f) => { const { job } = faultReview(asked.subjects[f.subject]!, f, config); return sum + reviewCeiling(config.reviewer, job.system, job.user); }, 0);
  const costs = subjects.slice(0, config.maxMemos).map((s) => memoReserve(s, config));
  const n = affordable(costs.map((c) => c.first + c.retry + c.review), fixed, left);
  const allowance = (dollars: number) => ({ dollars, runCap: config.runCap, monthCap: config.monthCap, monthToDate });
  const over = candidates.slice(n), deferred = [...over.map((c, k) => ({ ticker: c.ticker, reason: n + k >= config.maxMemos ? `over the run's limit of ${config.maxMemos} memos` : "spending cap: left for a later run" })), ...cannot];
  const later = over.map((c) => c.ticker);
  if (n === 0) {
    const [c] = costs;
    return stop(`Spending cap reached: the first memo and the test faults could cost up to $${(fixed + c!.first + c!.retry + c!.review).toFixed(2)}, and this run may spend $${left.toFixed(2)} (run cap $${config.runCap}, month cap $${config.monthCap}, spent this month $${monthToDate.toFixed(2)})`,
      { codeFaults, allowance: allowance(left), deferred, later });
  }
  const chosen = candidates.slice(0, n), kept = new Map(subjects.slice(0, n).map((s) => [subjectDigest(s), s]));
  const file: Work = { subjects: { ...Object.fromEntries(kept), ...asked.subjects }, requests: [...kept].map(([subject, s]) => ({ ticker: s.ticker, subject })), faults: asked.faults };
  const reserves = reservesOf(file, config, costs.slice(0, n));
  const jobs = chosen.map((c): PlanJob => ({ ticker: c.ticker, since: stale.stale[c.ticker]!.since, reasons: stale.stale[c.ticker]!.reasons.map((r) => r.code), digest: c.digest, basis: basisKey(c),
    ...(history.waiting[c.ticker] ? { last: history.waiting[c.ticker] } : {}) }));
  // To the cent, as the ledger records it: what is reserved is what may be spent.
  return { ...base, history: { ...history, score }, decision: "go", codeFaults, file, jobs, deferred, later, allowance: allowance(upCents(reserves.total) / 100), ceiling: reserves.total, reserves: { drafts: reserves.drafts, reviews: reserves.reviews } };
}

// --- Assemble -----------------------------------------------------------------------------------------------------

/**
 * pending: drafted, with its review in a batch still running. deferred: not attempted, or its data changed since.
 * excluded: it passed, and the owner left it out by hand (docs/memos.md, "Leaving a memo out").
 * held: a pilot's memo that passed every check but one: code cannot prove what its edits left unchanged. It is published
 * only once a person has read it and named it (docs/memos.md, "Reading a held memo").
 */
export type MemoOutcome = "rewritten" | "rejected" | "failed" | "deferred" | "pending" | "excluded" | "held";
export interface MemoReport {
  ticker: string; outcome: MemoOutcome; detail: string[];
  /** What code itself changed in a memo it publishes, which no reviewer asked for. */
  changes?: string[];
}
export interface LaneResult {
  schema: 1;
  /** publish: open a proposal with `records`. none: publish nothing; `reasons` says why. */
  decision: "publish" | "none";
  reasons: string[];
  /** Why the whole run is held (plan section 5). One of them is enough to publish nothing. */
  held: string[];
  /** What the owner is told and no run is held for. */
  notes: string[];
  memos: MemoReport[];
  /** The reviewer's test faults, and code's own three. */
  faults: ReadFault[]; codeFaults: CodeFault[];
  counts: { attempted: number; rewritten: number; rejected: number; failed: number; deferred: number; pending: number; excluded?: number; held?: number; dated: number; withdrawn: number };
  /** Spend includes, at its ceiling, every request whose billing is unknown (`unknown`). */
  spend: { drafts: number; reviews: number; total: number; allowance: number | null; usage: { drafts: TokenUsage; reviews: TokenUsage };
    unknown: { requests: number; dollars: number } };
  /** The most the planned requests could cost, reserved before any call: compare with `spend.total`. */
  reserved: number;
  /** Who made the reviews, and the run that collected them when it was not the one that drafted them. */
  review: { mode: "batch"; model: string; effort: Effort; batch: string | null; collected: { run: string; attempt: string } | null };
  /** Drafts the reviewer rejected, of those it reviewed; memos drafted twice, of those attempted. */
  rates: { reviewed: number; reject: number | null; redraft: number | null };
  /** Reasoning tokens the reviews used, as the API reported them (null: none reported). */
  reasoning: { reviews: number; total: number; max: number } | null;
  records: Record<string, SavedRecord>;
  /** The companies whose memos passed everything of their own, whether or not the run could publish: the only ones a later run may propose again. */
  accepted: string[];
  /** The memos held for reading, each with all a person needs to judge it: the only ones a later run may clear. */
  reading?: Reading[];
  /** What the next run starts from. A probe leaves none. */
  history?: History;
  /** The memos of an earlier run, proposed again without some of them, or with some a person has read. */
  reproposed?: Reproposed;
  /** The run was a probe (scripts/memos/probe.ts): what it measured. Such a result never publishes. */
  probe?: ProbeReport;
}
/**
 * The run whose memos are proposed again, the one that planned them (the same, unless it collected or proposed them again
 * itself), why each was left out and who cleared each held one. Both lists carry over from run to run, and leaving a memo
 * out wins: one that is in both is left out.
 */
export interface Reproposed { run: string; attempt: string; planned: { run: string; attempt: string }; excluded: Record<string, string>; cleared?: Record<string, Cleared> }

export interface AssembleInput {
  plan: Plan;
  /** Why nothing was called at all, when the run stopped between its plan and its first paid step. */
  stopped?: string | null;
  /** Null when the draft step ran and its record cannot be read. */
  drafts: DraftState | null;
  /** Null while `running` is, or when no review was sent (`unsent` says why). */
  reviews: ReviewState | null; running?: ReviewBatch | null; unsent?: string | null;
  stale: StaleList; saved: Record<string, SavedRecord>; config: LaneConfig; savedOn: string;
  /** The earlier run that drafted these memos and sent their review batch, when a later run collects it. */
  collected?: { run: string; attempt: string } | null;
  /** An earlier run's memos proposed again, with what that run made of them: no memo it did not accept can be proposed now, but one it held and a person has cleared. */
  again?: { reproposed: Reproposed; memos: readonly MemoReport[]; accepted: readonly string[] } | null;
  /** Why saved records are not the ones that were recorded. Any of them holds the run. */
  broken?: readonly string[];
}

const count = (memos: readonly MemoReport[], o: MemoOutcome) => memos.filter((m) => m.outcome === o).length;
/** What a run leaves the next: every company it could have written for that has no new memo, one run longer, and the reviewer's score. */
function historyOf(p: Plan, memos: readonly MemoReport[], faults: readonly ReadFault[]): History {
  const waiting: Record<string, Waiting> = {}, tried = new Set([...p.jobs.map((j) => j.ticker), ...p.later]);
  for (const m of memos) if (tried.has(m.ticker) && m.outcome !== "rewritten") waiting[m.ticker] = { runs: (p.history.waiting[m.ticker]?.runs ?? 0) + 1, outcome: m.outcome, reasons: m.detail };
  return { waiting, score: scored(p.history.score, faults) };
}

export async function assemble(input: AssembleInput): Promise<LaneResult> {
  const { plan: p, stale, config, savedOn } = input, running = input.running ?? null;
  if ([p, input.drafts, input.reviews, running].some((x) => x && "probe" in x)) throw new Error("A probe's memos are never published");
  const held = [...(input.broken ?? [])], reasons = [...p.reasons], memos: MemoReport[] = [], records: Record<string, SavedRecord> = {};
  const { stopped } = input, lost = !input.drafts && !stopped && p.decision === "go", drafts: DraftState = input.drafts ? recounted(input.drafts) : { schema: 1, records: [], ...NO_SPEND() }, reviews = input.reviews && recounted(input.reviews);
  if (lost) held.push("The draft step ran and its record cannot be read, so its memos are lost and its whole reserve stays counted.");
  const read = p.file && !lost && !stopped ? readAnswers(p, drafts, reviews, config.drafter, config.pilot) : { held: [], memos: [], faults: [] as ReadFault[] };
  held.push(...read.held);
  if (p.decision === "go" && p.jobs.length !== p.file?.requests.length) held.push("The plan's companies are not the ones its requests are for.");

  // Headlines and summaries already in the set, other than the memos being replaced (memos:check refuses duplicates).
  const replaced = new Set(p.jobs.map((j) => j.ticker)), others = Object.entries(input.saved).filter(([t, r]) => !replaced.has(t) && r.model).map(([, r]) => r.memo);
  const headlines = new Set(others.map((m) => m.headline)), summaries = new Set(others.map((m) => m.summary)), reading: Reading[] = [];
  /** One memo's outcome, whatever became of the others. */
  const settle = async (job: PlanJob, n: number, m: ReadMemo | undefined): Promise<Omit<MemoReport, "ticker">> => {
    // Left as that run left it: a person has read what it proposed or held, and nothing else.
    const { again } = input, accepted = again?.accepted.includes(job.ticker), cleared = again?.reproposed.cleared?.[job.ticker], left = again?.memos.find((x) => x.ticker === job.ticker && x.outcome !== "rewritten");
    if (again && !accepted && left?.outcome !== "held") return left ?? { outcome: "failed", detail: ["the run proposed again did not accept it"] };
    if (stopped) return { outcome: "deferred", detail: [stopped] };
    const history = (m?.draft?.attempts ?? []).filter((a) => a.kind !== "ok").map((a) => `draft: ${describe([a])}`);
    // Published only on exactly the evidence and basis it was drafted from (a later run may collect its review).
    const source = stale.rewrite[job.ticker], subject = source && subjectOf(source);
    if (again && !stale.stale[job.ticker]) return { outcome: "deferred", detail: [...history, "it is no longer withdrawn: its new memo is already on main"] };
    if (!subject || source.digest !== job.digest || basisKey(source) !== job.basis || subjectDigest(subject) !== p.file?.requests[n]?.subject) return { outcome: "deferred", detail: [...history, "the data changed after it was drafted"] };
    if (!m) return { outcome: "failed", detail: ["the draft step's record cannot be read"] };
    if (!m.result?.ok) return { outcome: "failed", detail: history.length ? history : ["no draft passed the code checks"] };
    if (running) {
      const unsent = running.unsent.find((r) => r.id === m.id);
      return running.requests.some((r) => r.id === m.id) ? { outcome: "pending", detail: [...history, `review: in batch ${running.batch}`] } : { outcome: "failed", detail: [...history, `review: not sent (${unsent ? describe(unsent.attempts) : "no record of it"})`] };
    }
    if (!m.settled) return { outcome: "failed", detail: [...history, input.unsent ? `not reviewed: ${input.unsent}` : `review: ${m.review ? describe(m.review.attempts) : "no record of it"}`] };
    const verdict = m.review!.slot!, said = verdict.reasons.join("; ");
    if (m.settled.outcome === "rejected") return { outcome: "rejected", detail: [...history, `the reviewer rejected it: ${said}`] };
    if (m.settled.outcome === "failed") return { outcome: "failed", detail: [...history, `the reviewer's ${verdict.verdict === "edits" ? "edits" : "answer"} could not be used (${said}): ${m.settled.reasons.join("; ")}`] };
    const { result } = m.settled, memo = result.memo!, made = m.settled.outcome === "held" ? m.settled.changes : [];
    const out = again?.reproposed.excluded[job.ticker];
    if (out !== undefined) return { outcome: "excluded", detail: [...history, `left out by hand: ${out}`] };
    if (headlines.has(memo.headline) || summaries.has(memo.summary)) return { outcome: "failed", detail: [...history, "it repeats another memo's headline or summary"] };
    // Only a person clears a held memo. One that run held is not published because today's code would have accepted it.
    const hold = !cleared && (m.settled.outcome === "held" || (!!again && !accepted));
    let record: SavedRecord | null = null, shown: Reading | null = null;
    try {
      if (hold) {
        slotTemplate(result, subject.evidence);
        shown = readingOf(subject, { verdict, changes: made, result }, m.result.narrowed);
      } else record = await sealed(job.ticker, source, subject, result, m.result, cleared, config, savedOn);
    } catch (error) { return { outcome: "failed", detail: [...history, error instanceof Error ? error.message : "it could not be saved"] }; }
    const before = input.saved[job.ticker];
    if (before && before.digest === source.digest && before.slots?.keyed.evidence === result.keyed!.evidence) return { outcome: "failed", detail: [...history, "its evidence is that of the memo it would replace"] };
    headlines.add(memo.headline);
    summaries.add(memo.summary);
    if (!record) {
      reading.push(shown!);
      return { outcome: "held", detail: [...history, `held for a person to read: ${made.length} edit(s) (${made.map((x) => x.id).join(", ")}), and code cannot prove what they leave unchanged`] };
    }
    records[job.ticker] = record;
    const changes = [...(m.result.narrowed ?? []).map((x) => `${x.where}: took "${x.words}" out of "${x.sentence}"`),
      ...made.filter((x) => x.code).map((x) => `${x.where}: ${x.after === null ? "deleted" : `wrote "${x.after}" for`} "${x.before}" (${x.code})`)];
    return { outcome: "rewritten", detail: [...history, m.settled.outcome === "approved" ? "reviewer approved" : `reviewer edits applied (${verdict.edits.length})`, ...(cleared ? [clearedBy(cleared)] : [])], ...(changes.length ? { changes } : {}) };
  };
  // Those held for reading last: one never takes a headline from a memo that needs no reading, now or once it is cleared.
  const answered = p.jobs.map((job, n) => { const m = read.memos.find((x) => x.id === jobId(n)); return { job, n, m, last: Number(m?.settled?.outcome === "held" || (!!input.again && !input.again.accepted.includes(job.ticker))) }; });
  for (const { job, n, m } of answered.toSorted((a, b) => a.last - b.last)) memos[n] = { ticker: job.ticker, ...(await settle(job, n, m)) };

  // With no draft that passed, no review is asked for: the reviewer missed nothing, and each test fault is asked again.
  const unsent = input.unsent ?? (p.decision === "go" && !stopped && !lost && !drafts.records.some((r) => r.reviewed !== null) ? "no draft passed the code checks" : null);
  const notes: string[] = [], faults = unsent ? read.faults.map((f) => ({ ...f, caught: null, how: `not reviewed: ${unsent}`, reviewed: false })) : read.faults;
  if (p.decision === "go" && !stopped) {
    held.push(...faultsThatHold(reviews && !unsent ? faults : [], p.codeFaults));
    notes.push(...draftNotes(drafts, read.memos).notes);
    const missed = faults.filter((f) => f.kind === "obvious" && f.caught === false);
    if (reviews && !unsent && missed.length === 1) notes.push(`The reviewer missed, or did not review, one obvious test fault: ${missed[0]!.id} (${missed[0]!.about}).`);
  }
  // Nothing that was accepted or cleared goes missing without a word: most often its data has changed, or it is on main already.
  const named = [...(input.again?.accepted ?? []), ...Object.keys(input.again?.reproposed.cleared ?? {})], gone = memos.filter((m) => named.includes(m.ticker) && !["rewritten", "excluded"].includes(m.outcome));
  for (const why of new Set(gone.map((m) => m.detail.at(-1)!))) notes.push(`Accepted or cleared before, and not proposed here: ${gone.filter((m) => m.detail.at(-1) === why).map((m) => m.ticker).join(", ")}. Why: ${why}.`);
  const passed = Object.keys(records).length;
  reasons.push(...new Set(held));
  if (running) reasons.push(`The reviews are in OpenAI batch ${running.batch}, sent ${running.submitted}, which had not ended when this run stopped waiting. A later run collects them; nothing publishes until then, and each review counts at its ceiling until it is read.`);
  else if (stopped) reasons.push(`${stopped}. No calls were made.`);
  else if (p.decision === "go" && !passed && !reasons.length) reasons.push(input.unsent ? `Drafted, and not reviewed. ${input.unsent}.` : memos.every((m) => m.outcome === "deferred") ? "The data changed for every memo after it was drafted." : reading.length ? `No memo passed without being read. Held for a person to read: ${reading.length}. Each is proposed only once it is named (docs/memos.md, "Reading a held memo").` : "No memo passed review and the checks.");
  const publish = p.decision === "go" && passed > 0 && !held.length && !running;
  for (const deferred of p.deferred) memos.push({ ticker: deferred.ticker, outcome: "deferred", detail: [deferred.reason] });

  // Every review sent counts at its ceiling while its batch runs.
  const waiting = running?.requests ?? [], ceiling = waiting.reduce((sum, r) => sum + r.ceiling, 0), spentOnReviews = (reviews?.spent ?? 0) + ceiling;
  const reviewed = read.memos.filter((m) => m.settled), reported = (reviews?.records ?? []).filter((r) => r.reasoningTokens !== undefined).map((r) => r.reasoningTokens!);
  const spentOnDrafts = lost ? p.reserves.drafts : drafts.spent;
  const result: LaneResult = {
    schema: 1, decision: "publish", reasons, held: [...new Set(held)], notes, memos, faults, codeFaults: p.codeFaults,
    counts: { attempted: p.jobs.length, rewritten: 0, rejected: 0, failed: 0, deferred: 0, pending: 0, dated: stale.dated.length, withdrawn: Object.keys(stale.stale).length },
    spend: { drafts: spentOnDrafts, reviews: spentOnReviews, total: spentOnDrafts + spentOnReviews, allowance: p.allowance?.dollars ?? null, usage: { drafts: drafts.usage, reviews: reviews?.usage ?? NO_USAGE },
      unknown: { requests: drafts.unknown.requests + (reviews?.unknown.requests ?? 0) + waiting.length + (lost ? 2 * p.jobs.length : 0), dollars: drafts.unknown.dollars + (reviews?.unknown.dollars ?? 0) + ceiling + (lost ? p.reserves.drafts : 0) } },
    reserved: p.ceiling,
    review: { mode: "batch", model: reviews?.model ?? running?.model ?? REVIEWER_MODEL, effort: reviews?.effort ?? running?.effort ?? DECIDING_EFFORT, batch: reviews?.batch ?? running?.batch ?? null, collected: input.collected ?? null },
    rates: { reviewed: reviewed.length, reject: reviewed.length ? reviewed.filter((m) => m.settled!.outcome === "rejected").length / reviewed.length : null, redraft: drafts.records.length ? drafts.records.filter((r) => r.attempts.length > 1).length / drafts.records.length : null },
    reasoning: reported.length ? { reviews: reported.length, total: reported.reduce((a, b) => a + b, 0), max: Math.max(...reported) } : null,
    records, accepted: Object.keys(records).sort(), ...(reading.length ? { reading } : {}), ...(input.again ? { reproposed: input.again.reproposed } : {}),
  };
  return publish ? counted(result, p) : unpublished(result, p);
}

/** The result with its counts and what it leaves the next run, once its memos' outcomes are final. */
const counted = (r: LaneResult, p: Plan): LaneResult => ({ ...r, history: historyOf(p, r.memos, r.faults),
  counts: { ...r.counts, attempted: p.jobs.length - p.jobs.filter((j) => r.memos.find((m) => m.ticker === j.ticker)?.outcome === "deferred").length,
    rewritten: count(r.memos, "rewritten"), rejected: count(r.memos, "rejected"), failed: count(r.memos, "failed"), deferred: count(r.memos, "deferred"), pending: count(r.memos, "pending"), ...(r.reproposed ? { excluded: count(r.memos, "excluded") } : {}), ...(count(r.memos, "held") ? { held: count(r.memos, "held") } : {}) } });

/** The same result when the run as a whole publishes nothing: a memo that passed was not rewritten, and its company waits. */
const unpublished = (r: LaneResult, p: Plan): LaneResult => counted({ ...r, decision: "none", records: {},
  memos: r.memos.map((m) => (m.outcome === "rewritten" ? { ticker: m.ticker, outcome: "failed", detail: [...m.detail, "passed, but this run published nothing"] } : m)) }, p);

/** A result whose finished set failed memos:check, the site build or the proposal's own checks: the whole run is held. */
export const holdResult = (r: LaneResult, p: Plan, reason: string): LaneResult => unpublished({ ...r, held: [...r.held, reason], reasons: [...r.reasons, reason] }, p);

/**
 * A new reviewed memo as the memo set stores it: drafting and review attribution, its basis, each figure's source, and
 * the review digest over all of them. Throws unless it is `written`, the draft the reviewer read, or was `cleared`.
 */
async function sealed(ticker: string, input: RewriteInput, subject: SlotSubject, result: SlotResult, written: SlotResult, cleared: Cleared | undefined, config: LaneConfig, savedOn: string): Promise<SavedRecord> {
  const slots = slotRecord(result, subject.evidence, written, cleared), memo = result.memo!;
  const brief: SavedBrief & { basis: MemoBasis } = { digest: input.digest, savedOn, model: config.drafter.label, reviewedBy: config.reviewer.label, memo, basis: input.basis, slots };
  return { digest: brief.digest, savedOn, model: brief.model, reviewedBy: brief.reviewedBy, reviewDigest: await digestOf(reviewKey(ticker, brief)), evidence: input.evidence, memo, basis: input.basis, slots };
}

/**
 * The rewritten set (src/workspace/memoSet.ts) with the new records added or in place of earlier rewrites, in the
 * historical set's issuer order and the file's own format. The historical set itself is never written.
 */
export function writeRewritten(historical: Record<string, SavedRecord>, rewritten: Record<string, SavedRecord>, records: Record<string, SavedRecord>): string {
  const next: Record<string, SavedRecord> = {};
  for (const ticker of Object.keys(historical)) {
    const record = records[ticker] ?? rewritten[ticker];
    if (record) next[ticker] = record;
  }
  for (const ticker of [...Object.keys(rewritten), ...Object.keys(records)]) {
    if (!Object.hasOwn(historical, ticker)) throw new Error(`${ticker} has no historical memo to rewrite`);
  }
  return JSON.stringify(next, null, 1) + "\n";
}
