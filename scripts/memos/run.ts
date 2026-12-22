// =============================================================================
// MEMO LANE: THE STEPS OF .github/workflows/memos.yml
//   run.ts collect find   no keys: a review batch an earlier run on main left running and no run settled
//   run.ts collect read   OPENAI_API_KEY only, no paid call: that batch's status and results
//   run.ts plan           no keys: decide, plant, name the reserve
//   run.ts ledger confirm no keys: the reserve is listed under this run before any call
//   run.ts guard          no keys: main has not moved and no data refresh is running
//   run.ts draft          ANTHROPIC_API_KEY only
//   run.ts review         OPENAI_API_KEY only
//   run.ts assemble       no keys: edits, checks, gates; writes the new memos; a collected batch whose memos
//                         publish nothing is settled here (discard=true), one whose memos are proposed is
//                         settled by the propose job once the pull request exists
//   run.ts patch          no keys: the proposal patch, checked (scripts/memos/allowed.mjs)
//   run.ts ledger actual  no keys: the name of this run's actual (or pending) spend artifact
//   run.ts status         no keys: the weekly status report
// Dispatched by hand as a probe (MEMO_MODE=probe), plan reads the saved requests instead of the withdrawn memos, and
// draft, review and assemble follow the plan's own `probe` flag (scripts/memos/probe.ts): it proposes nothing, and
// neither does a later run that collects its reviews.
// Every step writes its state under MEMO_LANE_DIR (default $RUNNER_TEMP/memo-lane, or the system temp folder)
// and a plain summary to the job summary. No key is ever printed.
// Run with: node --conditions=react-server --import tsx scripts/memos/run.ts <step>
// =============================================================================

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FilingRegister } from "../../src/data/universe/filingHolds";
import { readMemoBasis } from "../../src/workspace/memoBasis";
import { upCents } from "./budget";
import { LANE_JOB, ledgerName, LedgerError, monthOf, readLedger, recordsOf, settleName, windowStart, type LaneJob, type Ledger, type LedgerRun } from "./ledger";
import { laneConfig, type LaneConfig } from "./config";
import { paidAI } from "../refresh/policy";
import { assemble, BATCH_WINDOW_MS, batchRecordProblem, batchRequestsProblem, collectReviewBatch, draft, pendingResult, plan, review, sendReviewBatch, submitReviewBatch, writeRewritten, type DraftState, type LaneResult,
  type Plan, type ReviewBatch, type ReviewState, type StaleList } from "./lane";
import { readMemoSet, type MemoSet } from "../../src/workspace/memoSet";
import { costLines, draftProbe, isProbe, lostReviews, planProbe, PROBE_FILE, probeConfig, probeDraftsProblem, probeRequestsProblem, probeResult, probeReviewRequests, recounted, type ProbeDrafts, type ProbePlan, type ProbeRelease } from "./probe";
import { batchDrafter, batchFailure, sdkBatches } from "./providers/anthropic";
import { fetchBatches, responsesReviewer } from "./providers/openai";
import { planRoot, sealProblem, withSeal, type Seal } from "./seal";
import { latestResult, PendingBatchRecord, pendingBatches, PlanKeys, ResultRecord, type ListedRun } from "./records";
import { BRIEFS, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten } from "./allowed.mjs";
import { resultSummary, statusReport } from "./status";
import { replayDrafts, replayMarkdown } from "./replay";

const env = process.env;
/** The one clock every step reads: months, deadlines, windows and dates all come from it. */
const clock = () => new Date();
const dir = env.MEMO_LANE_DIR || join(env.RUNNER_TEMP || tmpdir(), "memo-lane");
const file = (name: string) => join(dir, name);
/** One of this run's files. What it says when it cannot is its name alone: a parser repeats the text it stopped at. */
function read<T>(name: string): T {
  try { return JSON.parse(readFileSync(file(name), "utf8")) as T; } catch { throw new Error(`The saved ${name} cannot be read`); }
}
const write = (name: string, value: unknown) => writeFileSync(file(name), JSON.stringify(value, null, 2) + "\n");
const summary = (text: string) => (env.GITHUB_STEP_SUMMARY ? appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n\n") : console.log(text));
const output = (key: string, value: string) => (env.GITHUB_OUTPUT ? appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`) : console.log(`${key}=${value}`));
const money = (dollars: number) => "$" + dollars.toFixed(2);
const unknownNote = (unknown: { requests: number; dollars: number }) =>
  unknown.requests ? `, including ${unknown.requests} request(s) of unknown billing counted at their ceiling (${money(unknown.dollars)})` : "";
const repo = () => {
  const name = env.GITHUB_REPOSITORY ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error("GITHUB_REPOSITORY is not set");
  return name;
};
/** This run was dispatched as a probe. */
const probeAsked = () => env.MEMO_MODE === "probe";
/** GitHub's API through the gh CLI, authenticated by GH_TOKEN from the job (read access only, except in the status job). */
const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, maxBuffer: 64e6 });

/** The memos served now (the historical set with the rewritten records in place), both files, and each historical issuer's name at Dec 11. */
function savedSet(): MemoSet & { saved: MemoSet["memos"]; names: Record<string, string> } {
  const set = readMemoSet();
  const basis = readMemoBasis().issuers;
  const names: Record<string, string> = {};
  for (const ticker of Object.keys(set.historical)) if (basis[ticker]?.company) names[ticker] = basis[ticker]!.company;
  return { ...set, saved: set.memos, names };
}

/**
 * Every item of a GitHub listing, page by page. Throws unless the pages hold exactly the `total_count` the API
 * reports, so a listing cut short is never read as a complete history.
 */
function listAll<T extends { id?: number }>(path: string, key: string): T[] {
  const items = new Map<string, T>();
  let total = -1;
  for (let page = 1; page <= 100; page++) {
    const body = JSON.parse(gh("api", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`)) as Record<string, unknown>;
    const list = body[key];
    if (typeof body.total_count !== "number" || !Array.isArray(list)) throw new LedgerError(`GitHub's listing of ${path} is not in the expected form`);
    total = body.total_count;
    for (const item of list as T[]) items.set(String(item.id ?? JSON.stringify(item)), item);
    if (list.length < 100) break;
  }
  if (items.size !== total) throw new LedgerError(`GitHub listed ${items.size} of ${total} items for ${path}`);
  return [...items.values()];
}

const WORKFLOW = ".github/workflows/memos.yml";

interface ApiRun { id: number; run_attempt: number; path: string; created_at: string; head_branch?: string | null; repository?: { full_name?: string };
  head_repository?: { full_name?: string } | null }
interface ApiJob { id: number; name: string; run_attempt: number; status: string; conclusion: string | null; started_at: string | null; completed_at: string | null;
  steps?: { name: string; status: string; conclusion: string | null }[] }
interface ApiArtifact { id: number; name: string; expired?: boolean; workflow_run?: { id?: number } | null }

/**
 * This workflow's runs that can count in `month`, each with its lane jobs, the artifacts listed under it (`live`:
 * those not expired) and whether it is this repository's run on main. Every listing is read to its last page.
 */
function ledgerRuns(month: string): ListedRun[] {
  const since = encodeURIComponent(">=" + windowStart(month));
  const runs = listAll<ApiRun>(`repos/${repo()}/actions/workflows/memos.yml/runs?created=${since}`, "workflow_runs");
  return runs.map((run) => {
    if (!run.path?.startsWith(WORKFLOW) || run.repository?.full_name !== repo()) throw new LedgerError(`Run ${run.id} is not this repository's memo lane`);
    const jobs = listAll<ApiJob>(`repos/${repo()}/actions/runs/${run.id}/jobs?filter=all`, "jobs");
    const lane: LaneJob[] = jobs.filter((job) => job.name === LANE_JOB).map((job) => ({ attempt: job.run_attempt, status: job.status, conclusion: job.conclusion,
      started: job.started_at, completed: job.completed_at, steps: (job.steps ?? []).map((step) => ({ name: step.name, status: step.status, conclusion: step.conclusion })) }));
    const listed = listAll<ApiArtifact>(`repos/${repo()}/actions/runs/${run.id}/artifacts`, "artifacts").filter((artifact) => artifact.workflow_run?.id === run.id);
    return { id: run.id, attempts: run.run_attempt, created: run.created_at, lane, artifacts: listed.map((a) => a.name),
      live: listed.filter((a) => !a.expired).map((a) => a.name), main: run.head_branch === "main" && run.head_repository?.full_name === repo() };
  });
}

/** Downloads one artifact of one run into a fresh folder; null when it cannot be read. */
function download(run: number, name: string): string | null {
  const into = mkdtempSync(join(dir, "download-"));
  try {
    gh("run", "download", String(run), "--repo", repo(), "-n", name, "-D", into);
    return into;
  } catch {
    return null;
  }
}

/** A JSON file of a downloaded record, checked against its schema; null when missing or not in that form. */
function readChecked<T>(folder: string, name: string, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(join(folder, name), "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const self = () => ({ run: Number(env.GITHUB_RUN_ID ?? 0), attempt: Number(env.GITHUB_RUN_ATTEMPT ?? 1) });

/** The month's verified ledger, listed afresh unless the step has just listed the runs itself, or why it cannot be read: then nothing is spent. */
function ledger(month: string, reader?: { run: number; attempt: number }, runs?: () => LedgerRun[]): Ledger | { error: string } {
  try {
    return readLedger((runs ?? (() => ledgerRuns(month)))(), month, clock(), reader);
  } catch (error) {
    return { error: error instanceof LedgerError ? error.message : "GitHub's run, job or artifact listings could not be read" };
  }
}

/**
 * Why the data a paid call would be written from may change under it, or null: main has moved past the commit this
 * run checked out, or a data refresh is running (it merges its release into main when it publishes).
 */
function unsettled(): string | null {
  try {
    const head = gh("api", `repos/${repo()}/commits/main`, "--jq", ".sha").trim();
    if (head !== env.GITHUB_SHA) return "Main has moved since this run started; the next data release runs the lane again";
    const active = gh("api", `repos/${repo()}/actions/workflows/refresh.yml/runs?per_page=30`, "--jq", '[.workflow_runs[] | select(.status != "completed")] | length').trim();
    if (active !== "0") return "A data refresh is running and may change the data under this run";
    return null;
  } catch {
    return "Main and the data refresh could not be checked";
  }
}

function openProposal(): string | null {
  const lines = gh("api", "--paginate", `repos/${repo()}/pulls?state=open&per_page=100`, "--jq",
    '.[] | select(.head.ref | startswith("memos/")) | select(.user.login == "github-actions[bot]") | .html_url');
  return lines.split("\n").find(Boolean) ?? null;
}

const stateOf = <T>(name: string): T | null => (existsSync(file(name)) ? read<T>(name) : null);

/** A run's plan as it saved it, with the settings it ran under and the keys it found. */
type SavedPlan = Plan & { config: LaneConfig; keys?: { anthropic: boolean; openai: boolean } };

// --- A probe's saved records: each sealed, each checked by the step that reads it (seal.ts) ---------------------

/** What each record is made from. The plan is made from its run and attempt. */
const MADE_FROM = { "plan.json": null, "drafts.json": "plan.json", "review-batch.json": "drafts.json", "reviews.json": "drafts.json" } as const;
type SealedName = keyof typeof MADE_FROM;
/** The probe this run collected: its run and attempt, the run that collected it and the pending ledger record it was found by. */
interface CollectedProbe { run: string; attempt: string; by?: { run: number; attempt: number }; entry?: string }
/**
 * The probe this run collected, or null. Throws when another run collected it, or when this run made a reserve of its
 * own: a run either pays for a probe or collects one, so what it holds is then another run's.
 */
function collectedHere(): CollectedProbe | null {
  const found = stateOf<CollectedProbe>("collected.json"), me = self();
  if (!found) return null;
  if (found.by?.run !== me.run || found.by.attempt !== me.attempt) throw new Error("The collected records are not ones this run collected");
  ownReserve();
  return found;
}
function ownReserve() {
  if (existsSync(file("reserve.json"))) throw new Error("This run made its own reserve, so it collects and reports no other run's probe");
}
/** The seal a record must be made from: its parent's, or the run and attempt that planned (an earlier one when this run collects). */
function madeFrom(name: SealedName): string | undefined {
  const parent = MADE_FROM[name];
  if (parent) return stateOf<{ seal?: Seal }>(parent)?.seal?.digest;
  return planRoot(collectedHere() ?? self());
}
/** Saves one of a run's records: a probe's with its seal, the lane's own as it is. */
const record = (name: SealedName, value: object) => write(name, isProbe(value) ? withSeal(value, madeFrom(name) ?? "nothing") : value);
/** A saved record, or null when there is none. Throws on a probe's that is not the one its step saved. */
function recorded<T extends object>(name: SealedName): T | null {
  const value = stateOf<T>(name);
  if (!value || ![value, stateOf("plan.json")].some(isProbe)) return value;
  const problem = sealProblem(value, madeFrom(name)) ?? (name === "drafts.json" ? probeDraftsProblem(stateOf<ProbePlan>("plan.json")!, value as unknown as ProbeDrafts) : null);
  if (problem) throw new Error(`The saved ${name} ${problem}`);
  return value;
}
/** Why what a probe left with its batch is not what its run saved there, or null: each part must carry its seal, made from the one before. */
function leftProblem(ref: { run: number; attempt: number }, plan: object, drafts: object, batch: object): string | null {
  const made = [planRoot(ref), (plan as { seal?: Seal }).seal?.digest, (drafts as { seal?: Seal }).seal?.digest];
  return [plan, drafts, batch].map((x, n) => { const problem = sealProblem(x, made[n]); return problem && `its ${["plan", "drafts", "review batch"][n]} ${problem}`; }).find(Boolean) ?? null;
}
/** What drafts cost: a probe's added up from each request's own cost, never read from the saved total. */
const spentOn = (drafts: DraftState) => (isProbe(drafts) ? recounted(drafts as unknown as ProbeDrafts).spent : drafts.spent);
/** What a probe's plan reserves, by the name the ledger lists it under. */
const reserveOf = (p: Plan) => ledgerName(p.month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", "reserve", upCents(p.allowance!.dollars));

/**
 * The plan and drafts a run left with its batch, or null when they cannot be read or do not agree with each other and
 * with the ledger: the batch record must be in the form the lane writes, for that run and attempt, with each request's
 * custom_id its own; the plan's reviewer, effort and month the batch's; every request exactly one
 * the plan and drafts make, its digest and its own ceiling recomputed from the text it reviewed (`batchRequestsProblem`);
 * and the drafts' spend and the requests' ceilings must add up to what the run counted in the ledger for that batch.
 * A probe's plan, drafts and batch must all say so, and its requests are rebuilt as a probe's (`probeRequestsProblem`):
 * a record that lost its flag matches neither form, so it is never read as the lane's own. Each of a probe's records
 * must also carry its own seal, made from the one before it and from that run and attempt (seal.ts).
 * Not a full schema of the plan and drafts: assemble checks each memo again, down to the digest each verdict was given for.
 */
function pendingState(folder: string, ref: { run: number; attempt: number }, counted: { pending?: number; batch?: string }): { plan: SavedPlan; drafts: DraftState; batch: ReviewBatch } | null {
  let batch = readChecked(folder, "review-batch.json", PendingBatchRecord) as ReviewBatch | null;
  if (!batch || batch.run !== String(ref.run) || batch.attempt !== String(ref.attempt) || batchRecordProblem(batch)) return null;
  try {
    const plan = JSON.parse(readFileSync(join(folder, "plan.json"), "utf8")) as SavedPlan;
    const drafts = JSON.parse(readFileSync(join(folder, "drafts.json"), "utf8")) as DraftState;
    if ([plan, drafts, batch].some(isProbe)) {
      // As it was saved, whole: the seal is over every field.
      batch = JSON.parse(readFileSync(join(folder, "review-batch.json"), "utf8")) as ReviewBatch;
      if (leftProblem(ref, plan, drafts, batch)) return null;
    }
    const held = batch.requests.reduce((sum, r) => sum + r.ceiling, 0);
    const ok = plan.decision === "go" && plan.month === batch.month && Array.isArray(plan.jobs) && Array.isArray(plan.planted) && plan.config?.reviewer?.price &&
      plan.config.reviewer.mode === "batch" && plan.config.reviewer.model === batch.model && plan.config.reviewer.effort === batch.effort &&
      Array.isArray(drafts.records) && Number.isFinite(drafts.spent) && drafts.spent >= 0 &&
      counted.pending !== undefined && upCents(spentOn(drafts) + held) === counted.pending && counted.batch === batch.batch &&
      ([plan, drafts, batch].some(isProbe) ? probeRequestsProblem(plan as unknown as ProbePlan, drafts as unknown as ProbeDrafts, batch, plan.config)
        : batchRequestsProblem(plan, drafts, batch, plan.config.reviewer)) === null;
    return ok ? { plan, drafts, batch } : null;
  } catch {
    return null;
  }
}

/** What the find step hands the read step: the batch to read, the pending ledger record that named it and what its run left with it. */
interface Collecting { month: string; by: { run: number; attempt: number }; entry: string; target: { run: number; attempt: number }; plan: SavedPlan; drafts: DraftState; batch: ReviewBatch }

/** The ledger record a run left for a batch it left running, from what it saved with it: `pendingState` found the ledger to say the same. */
const pendingEntry = (p: Plan, drafts: DraftState, batch: ReviewBatch) =>
  ledgerName(p.month, batch.run, batch.attempt, "pending", upCents(spentOn(drafts) + batch.requests.reduce((sum, r) => sum + r.ceiling, 0)), batch.batch);

/** Why collection must not run now, or null: paid AI is off or the stop switch is on (scripts/refresh/policy.ts). */
function halted(): string | null {
  const policy = paidAI(env);
  return policy.memos ? null : `Paid AI is off (${policy.reason}): no review batch is read or settled, and a batch left running stays counted at its ceiling until the lane is back on`;
}

/**
 * First in every lane run, with the GitHub token and no key: a review batch an earlier run on main left running and
 * no run has settled. Found and readable: `collecting.json` for the read step (mode=read). Nothing pending:
 * mode=plan. A batch whose record cannot be read a day after it was sent is settled at what the earlier run already
 * counted for it (mode=plan); before that, this run waits (mode=wait). With paid AI off or stopped, nothing is
 * listed, read or settled (mode=plan: the plan then says why it calls nothing). No paid call is made here.
 */
async function collectFindStep() {
  const month = monthOf(clock());
  rmSync(file("collecting.json"), { force: true });
  rmSync(file("settle.json"), { force: true });
  const off = halted();
  if (off) {
    summary(`**Memo lane: no calls.** ${off}.`);
    output("mode", "plan");
    return;
  }
  let runs: ListedRun[];
  try {
    runs = ledgerRuns(month);
  } catch {
    summary("**Memo lane: no calls.** This workflow's runs could not be read, so a review batch left running may be unsettled.");
    output("mode", "wait");
    return;
  }
  let pending;
  try { pending = pendingBatches(runs); } catch (error) {
    summary(`**Memo lane: no calls.** ${error instanceof LedgerError ? error.message : "The ledger could not be read"}.`);
    output("mode", "wait");
    return;
  }
  const target = pending[0];
  if (!target) {
    output("mode", "plan");
    return;
  }
  const earlier = runs.find((run) => run.id === target.run);
  const own = earlier ? recordsOf(earlier, target.attempt) : {};
  const folder = download(target.run, target.artifact);
  const state = folder ? pendingState(folder, target, own) : null;
  if (state && probeAsked() && !isProbe(state.plan)) {
    // Collecting it would propose its memos, which a probe's run never does.
    summary(`**Memo probe: not started.** Run ${target.run} left a review batch of the lane's own running. A lane run has to collect it first (the daily one does); then start the probe again.`);
    output("mode", "wait");
    return;
  }
  if (state) {
    write("collecting.json", { month, by: self(), entry: pendingEntry(state.plan, state.drafts, state.batch), target: { run: target.run, attempt: target.attempt }, ...state } satisfies Collecting);
    output("mode", "read");
    return;
  }
  if (clock().getTime() - Date.parse(target.created) < BATCH_WINDOW_MS) {
    summary(`**Memo lane: no calls.** The review batch run ${target.run} left running could not be read or verified yet; the next run tries again.`);
    output("mode", "wait");
    return;
  }
  // Its reviews are lost; what the earlier run counted for it stands, and its memos stay withdrawn.
  const cents = own.actual ?? own.pending ?? own.reserve;
  if (cents === undefined) {
    summary(`**Memo lane: no calls.** Run ${target.run} left a review batch with no ledger record; the ledger cannot settle it.`);
    output("mode", "wait");
    return;
  }
  summary(`**Memo lane:** the review batch run ${target.run} left running could not be read or verified a day after it was sent. It is settled at the ${money(cents / 100)} that run counted for it; its memos stay withdrawn for the next run.`);
  settle(month, { ...target, batch: own.batch ?? null }, cents, "unreadable or unverifiable a day after it was sent: settled at what the run counted", "plan");
}

/**
 * The settle record that replaces an earlier run's count for its review batch (`settle.json`, named in the `settle`
 * output), and what this run does next. The find step's settle is uploaded at once: it settles at what the run
 * already counted. A collected batch's settle is uploaded only once its outcome is safe: by the propose job once the
 * pull request with its memos exists, or after assemble when those memos publish nothing, with the reasons. A run
 * that fails between the two leaves the batch unsettled, and the next run collects it again.
 */
function settle(month: string, target: { run: number; attempt: number; batch: string | null }, cents: number, note: string, mode: "plan" | "assemble") {
  const name = settleName(month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", target, cents);
  write("settle.json", { name, settled: { run: target.run, attempt: target.attempt, batch: target.batch }, cents, note });
  output("settle", name);
  output("mode", mode);
}

/**
 * With the OpenAI key and no GitHub token: the batch the find step found. Ended: its reviews are read, the settle
 * record that will replace the earlier run's count with what it cost is written, and this run publishes those memos
 * instead of planning new ones (mode=assemble). Still running: this run calls nothing more (mode=wait). With paid AI
 * off or stopped, nothing is read (mode=wait). No paid call is made here.
 */
async function collectReadStep() {
  const off = halted();
  if (off) {
    summary(`**Memo lane: no calls.** ${off}.`);
    output("mode", "wait");
    return;
  }
  const found = read<Collecting>("collecting.json");
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) {
    summary(`**Memo lane: no calls.** Run ${found.target.run} left review batch ${found.batch.batch} running, and this run has no OPENAI_API_KEY to read it.`);
    output("mode", "wait");
    return;
  }
  const probe = isProbe(found.plan);
  if (probe) ownReserve();
  const changed = probe ? leftProblem(found.target, found.plan, found.drafts, found.batch) : null;
  if (changed) throw new Error(`The probe run ${found.target.run} left cannot be collected: ${changed}`);
  const { batch, reviews } = await collectReviewBatch(found.batch, found.plan.config, fetchBatches(key), { now: clock });
  if (!reviews) {
    summary(`**Memo lane: no calls.** Review batch ${batch.batch} from run ${found.target.run}, sent ${batch.submitted}, is ${batch.status ?? "not readable now"}; a later run collects it. Nothing new is planned until then.`);
    output("mode", "wait");
    return;
  }
  // This run assembles the earlier run's memos against today's data (stale.json from this run).
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  // First: a probe's plan is sealed for the run that made it, and only the run that collected it may report it.
  write("collected.json", { ...(probe ? { probe: true, by: found.by, entry: found.entry } : {}), run: String(found.target.run), attempt: String(found.target.attempt), batch: batch.batch });
  record("plan.json", found.plan);
  record("drafts.json", found.drafts);
  record("review-batch.json", batch);
  record("reviews.json", reviews);
  write("stale.json", stale);
  const drafted = spentOn(found.drafts), total = drafted + reviews.spent;
  summary(`**Memo lane: collected review batch ${batch.batch}** from run ${found.target.run} (sent ${batch.submitted}, ${batch.status}). That run cost ${money(total)}: drafts ${money(drafted)}, reviews ${money(reviews.spent)}${unknownNote(reviews.unknown)}.${batch.mismatch ? " " + batch.mismatch + "." : ""} ${probe ? `It was a probe: this run reports it, settles its cost and proposes nothing.${probeAsked() ? " The probe asked for now was not started: start it again once this run has ended." : ""}` : "Its ledger count is settled at that once its memos are proposed, or found to publish nothing."}`);
  settle(found.month, { ...found.target, batch: found.batch.batch }, upCents(total), "collected", "assemble");
}

async function planStep() {
  const keys = { anthropic: env.HAS_ANTHROPIC_KEY === "true", openai: env.HAS_OPENAI_KEY === "true" };
  let config: LaneConfig;
  try {
    config = laneConfig(env);
  } catch (error) {
    // A malformed setting fails the run only when it could otherwise spend: off, or without both keys, the lane is
    // idle, so it says so, names the setting to fix and ends green.
    const policy = paidAI(env);
    const idle = !policy.memos ? `Paid AI is off (${policy.reason})` : !keys.anthropic || !keys.openai ? "A key is missing in the memo-ai environment" : null;
    summary(`**Memo lane: no calls.** ${idle ? idle + ". No calls were made. Fix this setting before turning the lane on: " : ""}${(error as Error).message}.`);
    output("go", "false");
    if (!idle) process.exitCode = 1;
    return;
  }
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  if (probeAsked()) return planProbeStep(config, keys, stale);
  const { historical, names } = savedSet();
  const month = monthOf(clock());
  // The ledger, the open proposals, main and the refresh are read only when the lane could otherwise spend.
  const ready = config.enabled && keys.anthropic && keys.openai && Object.keys(stale.rewrite).length > 0 && config.reviewer.price !== null;
  let spent: number | null | undefined;
  let open: string | null = null;
  let moved: string | null = null;
  let ledgerNote: string | null = null;
  if (ready) {
    const read = ledger(month, self());
    if ("error" in read) { spent = null; ledgerNote = read.error; } else spent = read.dollars;
    try { open = openProposal(); } catch { open = "the list of open pull requests could not be read"; }
    moved = unsettled();
  }
  const seed = `${env.GITHUB_RUN_ID ?? "local"}-${env.GITHUB_RUN_ATTEMPT ?? "1"}`;
  const result = plan({ config, stale, historical, names, keys, monthToDate: spent, openProposal: open, unsettled: moved, seed, month });
  if (ledgerNote) result.reasons.push(`Ledger: ${ledgerNote}.`);
  write("plan.json", { ...result, config, keys });
  write("stale.json", stale);
  const lines = [
    `**Memo lane plan: ${result.decision === "go" ? "calling the models" : "no calls"}.**`,
    ...result.reasons,
    `Withdrawn memos: ${Object.keys(stale.stale).length}. Dated and still shown: ${stale.dated.length}.`,
  ];
  // A price below its verified rate is used only by override, and every plan says so.
  for (const note of config.overrides) lines.push(`**Price override:** ${note}.`);
  if (result.decision === "go") {
    lines.push(`Attempting ${result.jobs.length} memo(s) and 3 planted faults. The most the first attempts could cost: ${money(result.ceiling)}. This run may spend up to ${money(result.allowance!.dollars)} (run cap ${money(config.runCap)}, month cap ${money(config.monthCap)}, spent this month ${money(result.allowance!.monthToDate)}).`);
  }
  if (result.deferred.length) lines.push(`Not attempted: ${result.deferred.map((d) => `${d.ticker} (${d.reason})`).join(", ")}.`);
  summary(lines.join("\n\n"));
  output("go", result.decision === "go" ? "true" : "false");
  if (result.decision === "go") {
    const name = ledgerName(month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", "reserve", upCents(result.allowance!.dollars));
    write("reserve.json", { name, month, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, allowance: result.allowance, ceiling: result.ceiling });
    output("reserve", name);
  }
}

/** The data release this run was built on, or null when it names none. */
function liveRelease(): ProbeRelease | null {
  try {
    const market = JSON.parse(readFileSync(".generated/market.json", "utf8")) as { id?: unknown; date?: unknown };
    return typeof market.id === "string" && typeof market.date === "string" ? { snapshot: market.id, close: market.date } : null;
  } catch { return null; }
}

/** The plan of a probe: the saved requests, checked against today's prompts and settings, and its whole reserve or nothing. */
function planProbeStep(settings: LaneConfig, keys: { anthropic: boolean; openai: boolean }, stale: StaleList) {
  const config = probeConfig(settings);
  const month = monthOf(clock());
  const path = env.MEMO_PROBE_FILE || PROBE_FILE;
  let saved: { value: unknown } | { missing: string };
  try { saved = { value: JSON.parse(readFileSync(path, "utf8")) }; } catch { saved = { missing: existsSync(path) ? `${path} is not JSON` : `There are no saved requests at ${path}` }; }
  const { attempt } = self();
  let spent: number | null = null, note: string | null = null;
  // The ledger is read only when the probe could otherwise spend.
  if (config.enabled && keys.anthropic && keys.openai && "value" in saved) {
    const read = ledger(month, self());
    if ("error" in read) note = read.error; else spent = read.dollars;
  }
  const result = planProbe({ config, file: saved, keys, byHand: env.GITHUB_EVENT_NAME === "workflow_dispatch", monthToDate: spent, attempt, live: liveRelease(), month });
  if (note) result.reasons.push(`Ledger: ${note}.`);
  record("plan.json", { ...result, config, keys });
  write("stale.json", stale);
  const lines = [`**Memo probe plan: ${result.decision === "go" ? "calling the models" : "no calls"}.** Nothing it writes is proposed or published.`, ...result.reasons];
  for (const override of config.overrides) lines.push(`**Price override:** ${override}.`);
  if (result.file) {
    lines.push(...costLines(result.file, config));
    if (result.file.skipped.length) lines.push(`Skipped when the requests were saved: ${result.file.skipped.map((d) => `${d.ticker} (${d.reason})`).join("; ")}.`);
    const { release } = result.file;
    lines.push(result.live?.snapshot === release.snapshot ? `The requests are from the ${release.close} data release, which the site serves now.`
      : `The requests are from the ${release.close} data release, and the site now serves ${result.live ? `the ${result.live.close} one` : "another"}. The probe uses only the saved evidence and reads no current figure.`);
  }
  summary(lines.join("\n\n"));
  output("go", result.decision === "go" ? "true" : "false");
  if (result.decision !== "go") { process.exitCode = result.held ? 1 : 0; return; }
  const name = reserveOf(result);
  write("reserve.json", { probe: true, name, plan: stateOf<{ seal: Seal }>("plan.json")!.seal.digest, month, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, allowance: result.allowance, ceiling: result.ceiling, reserves: result.reserves });
  output("reserve", name);
}

type RunPlan = Plan & { config: LaneConfig };
function loadPlan(): RunPlan {
  const p = recorded<RunPlan>("plan.json");
  if (!p) throw new Error("There is no plan");
  return p;
}

/** The plan a paid step may act on: one that says go, for the kind of run this is, and for a probe the very one its reserve was made for. */
function paidPlan(doing: string): RunPlan {
  const p = loadPlan();
  if (p.decision !== "go") throw new Error(`The plan made no calls; ${doing} is not allowed`);
  if (probeAsked() !== isProbe(p)) throw new Error(`The plan is ${isProbe(p) ? "a probe's and this run is not one" : "not a probe's and this run is one"}; ${doing} is not allowed`);
  if (isProbe(p)) {
    const reserve = stateOf<{ name?: string; plan?: string }>("reserve.json");
    if (!reserve || reserve.name !== reserveOf(p) || reserve.plan !== (p as { seal?: Seal }).seal?.digest) throw new Error(`The plan is not the one this run reserved; ${doing} is not allowed`);
  }
  return p;
}

/** What each paid step leaves. The reviews are of drafts, so what the review step left says that drafting started too. */
const REVIEW_LEFT = ["review.started", "review-batch.json", "reviews.json"];
const LEFT = { draft: ["draft.started", "drafts.json", ...REVIEW_LEFT], review: REVIEW_LEFT };
/** Whether a paid step has started in this run: its marker says so, and so does any record of it when the marker is lost. */
const started = (step: "draft" | "review") => LEFT[step].some((name) => existsSync(file(name)));

/**
 * Marks a paid step as started, before any call: if it then stops without recording its spend, the ledger keeps the
 * reserve. A step starts once. Entered again, whatever it sent the first time may be billed, so it sends nothing more.
 */
function begin(step: "draft" | "review") {
  if (started(step)) throw new Error(`The ${step} step already started in this run and may have been billed, so nothing is sent again. The run's reserve stays counted; start a new run`);
  writeFileSync(file(`${step}.started`), clock().toISOString() + "\n");
}

async function draftStep() {
  const p = paidPlan("drafting");
  if (!env.ANTHROPIC_API_KEY?.trim()) throw new Error("ANTHROPIC_API_KEY is missing in the draft step");
  begin("draft");
  const stale = read<StaleList>("stale.json");
  const deadline = new Date(clock().getTime() + p.config.batchDeadlineMinutes * 60_000);
  if (isProbe(p)) {
    const state = await draftProbe(p, p.config, batchDrafter(sdkBatches(), p.config.drafter, { now: clock }), { deadline, classify: batchFailure, now: clock });
    record("drafts.json", state);
    summary(`**Probe drafts:** ${state.records.filter((r) => r.status === "passed").length} of ${state.records.length} passed the checks within two attempts; ${state.records.filter((r) => r.reviewed !== null).length} can be reviewed. Cost ${money(state.spent)} from the API's usage${unknownNote(state.unknown)}.`);
    return;
  }
  const state = await draft(p, stale.rewrite, p.config, batchDrafter(sdkBatches(), p.config.drafter, { now: clock }), { deadline, classify: batchFailure, now: clock });
  write("drafts.json", state);
  const drafted = state.records.filter((r) => r.status === "drafted").length;
  const redrafted = state.records.filter((r) => r.attempts.length > 1).length;
  summary(`**Drafts:** ${drafted} of ${state.records.length} passed the code checks (${redrafted} redrafted once). Cost ${money(state.spent)} from the API's usage${unknownNote(state.unknown)}.`);
}

async function reviewStep() {
  const p = paidPlan("reviewing");
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error("OPENAI_API_KEY is missing in the review step");
  const stale = read<StaleList>("stale.json");
  const drafts = recorded<DraftState>("drafts.json");
  if (!drafts) throw new Error("There are no drafts to review");
  // Entered again after its batch was created: that batch is read, and no other is ever sent.
  const sent = !existsSync(file("reviews.json")) ? recorded<ReviewBatch>("review-batch.json") : null;
  if (sent?.created === "yes") {
    const { batch, reviews } = await collectReviewBatch(sent, p.config, fetchBatches(key), { now: clock });
    record("review-batch.json", batch);
    if (reviews) record("reviews.json", reviews);
    summary(`**Reviews:** the review step had already sent batch ${batch.batch}, so nothing was sent again. ${reviews ? `Its reviews were read. Cost ${money(reviews.spent)} from the API's usage${unknownNote(reviews.unknown)}.` : "It has not ended: a later run collects it. Until then each review counts at its ceiling."}`);
    return;
  }
  begin("review");
  const deadline = new Date(clock().getTime() + p.config.reviewDeadlineMinutes * 60_000);
  if (isProbe(p)) {
    const ref = { run: env.GITHUB_RUN_ID ?? "0", attempt: env.GITHUB_RUN_ATTEMPT ?? "1" };
    const { batch, reviews } = await sendReviewBatch(probeReviewRequests(p, drafts as unknown as ProbeDrafts, p.config, clock(), ref), p.month, p.config, fetchBatches(key),
      { ...ref, deadline, now: clock, save: (b) => record("review-batch.json", b) }, true);
    record("review-batch.json", batch);
    if (reviews) record("reviews.json", reviews);
    summary(reviews ? `**Probe reviews (batch ${batch.batch ?? "not created"}):** ${reviews.records.filter((r) => r.status === "reviewed").length} of ${reviews.records.length} answered. Cost ${money(reviews.spent)} from the API's usage${unknownNote(reviews.unknown)}.${batch.failure ? " " + batch.failure.message + "." : ""}`
      : `**Probe reviews:** batch ${batch.batch} (${batch.requests.length} reviews) had not ended by the deadline. It is left running, and a later run collects it, reports the probe and proposes nothing. Until then each review counts at its ceiling.`);
    return;
  }
  if (p.config.reviewer.mode === "batch") {
    const run = env.GITHUB_RUN_ID ?? "0", attempt = env.GITHUB_RUN_ATTEMPT ?? "1";
    const { batch, reviews } = await submitReviewBatch(p, drafts, stale.rewrite, p.config, fetchBatches(key),
      { deadline, run, attempt, now: clock, save: (b) => write("review-batch.json", b) });
    write("review-batch.json", batch);
    if (!reviews) {
      summary(`**Review:** batch ${batch.batch} (${batch.requests.length} reviews, ${p.config.reviewer.effort} effort) had not ended by the deadline; it is left running and a later run collects it. Until then each review counts at its ceiling.`);
      return;
    }
    write("reviews.json", reviews);
    const verdicts = reviews.records.filter((r) => !r.planted && r.verdict).map((r) => r.verdict!.verdict);
    summary(`**Review (batch ${batch.batch ?? "not created"}, ${p.config.reviewer.effort} effort):** ${verdicts.filter((v) => v === "approve").length} approved, ${verdicts.filter((v) => v === "edits").length} with edits, ${verdicts.filter((v) => v === "reject").length} rejected. Cost ${money(reviews.spent)} from the API's usage${unknownNote(reviews.unknown)}.${batch.failure ? " " + batch.failure.message + "." : ""}`);
    return;
  }
  const state = await review(p, drafts, stale.rewrite, p.config, responsesReviewer(p.config.reviewer, key), { deadline, now: clock });
  write("reviews.json", state);
  const verdicts = state.records.filter((r) => !r.planted && r.verdict).map((r) => r.verdict!.verdict);
  summary(`**Review:** ${verdicts.filter((v) => v === "approve").length} approved, ${verdicts.filter((v) => v === "edits").length} with edits, ${verdicts.filter((v) => v === "reject").length} rejected. Cost ${money(state.spent)} from the API's usage${unknownNote(state.unknown)}.${state.note ? " " + state.note : ""}`);
}

/** A review batch this run sent that is still running: its reviews are not here, and a later run collects them. */
const leftRunning = (): ReviewBatch | null => {
  const batch = recorded<ReviewBatch>("review-batch.json");
  return batch?.created === "yes" && !existsSync(file("reviews.json")) ? batch : null;
};

/**
 * A probe's reviews, as far as its records bear them out. A review step that started and left none that can be read, or
 * one that was changed since, may have been billed for all of them: each then counts at its ceiling, with no verdict.
 */
function probeReviews(p: ProbePlan & RunPlan, drafts: ProbeDrafts): { reviews: ReviewState | null; running: ReviewBatch | null; held: string[] } {
  const held: string[] = [];
  const sound = <T extends object>(name: SealedName) => { try { return recorded<T>(name); } catch (error) { held.push(`${(error as Error).message}.`); return null; } };
  const reviews = sound<ReviewState>("reviews.json"), batch = sound<ReviewBatch>("review-batch.json");
  if (!held.length) {
    if (reviews) return { reviews, running: null, held };
    if (batch?.created === "yes") return { reviews: null, running: batch, held };
  }
  return { reviews: lostReviews(p, drafts, batch, p.config, held.length ? "The saved reviews are not the ones that were recorded" : "The review step stopped before it recorded its batch"), running: null, held };
}

/** Why a collected probe's settle is not for the ledger record it was found by, at what its own records cost, or null. */
function unsettledProbe(p: RunPlan, drafts: ProbeDrafts, reviews: ReviewState, collected: CollectedProbe): string | null {
  try {
    const batch = recorded<ReviewBatch>("review-batch.json");
    const settled = read<{ settled?: { run?: number; attempt?: number; batch?: string }; cents?: number }>("settle.json"), of = settled.settled;
    return !batch || collected.entry !== pendingEntry(p, drafts as unknown as DraftState, batch) ? "The collected records are not those of the ledger record they were found by"
      : String(of?.run) !== collected.run || String(of?.attempt) !== collected.attempt || of?.batch !== batch.batch || settled.cents !== upCents(recounted(drafts).spent + recounted(reviews).spent) ? "The settle record is not for what the collected records cost" : null;
  } catch (error) { return (error as Error).message; }
}

/**
 * A probe's report, whether this run sent its reviews or a later one collected them. Never writes a memo and never says
 * publish. A collected probe is settled here, as a batch whose memos publish nothing is. A held run ends red.
 */
function assembleProbeStep(p: RunPlan, stale: StaleList) {
  output("publish", "false");
  if (!isProbe(p) || !p.file) throw new Error("A saved record is a probe's and its plan is not: nothing is published");
  const collected = collectedHere();
  const drafts = recorded<ProbeDrafts>("drafts.json");
  if (!drafts) throw new Error("The probe's drafts were not recorded, so there is nothing to report");
  const { reviews, running, held } = probeReviews(p, drafts);
  if (collected) {
    // Settled only from the very records it was found and read by. Otherwise its ledger count stands and the next run collects it again.
    const problem = held.length ? null : running || !reviews ? "The reviews this run collected are missing" : unsettledProbe(p, drafts, reviews, collected);
    if (problem) held.push(`${problem}, so nothing is settled: the next run collects them again.`);
    if (!held.length) {
      write("settle.json", { ...read<object>("settle.json"), probe: true, note: "collected; a probe: nothing is proposed" });
      output("discard", "true");
    }
  }
  const result = probeResult(p, drafts, reviews, running, { dated: stale.dated.length, withdrawn: Object.keys(stale.stale).length },
    collected ? { run: collected.run, attempt: collected.attempt } : null, held);
  write("result.json", { ...result, base: env.GITHUB_SHA ?? null, run: env.GITHUB_RUN_ID ?? null });
  summary(resultSummary(result));
  if (result.probe.held.length) process.exitCode = 1;
}

async function assembleStep() {
  const p = loadPlan();
  const stale = read<StaleList>("stale.json");
  // A probe's plan is enough: its other records may be cut short, and its report then says so.
  if (isProbe(p) || ["drafts.json", "reviews.json", "review-batch.json"].some((name) => isProbe(stateOf(name)))) return assembleProbeStep(p, stale);
  const empty = { schema: 1 as const, records: [], spent: 0, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 }, unknown: { requests: 0, dollars: 0 } };
  // Only an explicit guard stop before the first paid step can defer the plan.
  // Missing output from a step that started is still a failure.
  const stop = stateOf<{ reason: string }>("guard-stop.json");
  if (stop && !started("draft") && !existsSync(file("collected.json"))) {
    p.decision = "stop";
    p.reasons.push(stop.reason);
    p.deferred.push(...p.jobs.map(({ ticker }) => ({ ticker, reason: stop.reason })));
    p.jobs = [];
    p.planted = [];
  }
  const drafts = stateOf<DraftState>("drafts.json") ?? empty;
  const running = leftRunning();
  if (running) {
    const result = pendingResult(p, drafts, running, stale);
    write("result.json", { ...result, base: env.GITHUB_SHA ?? null, run: env.GITHUB_RUN_ID ?? null });
    summary(resultSummary(result));
    output("publish", "false");
    return;
  }
  const reviews = stateOf<ReviewState>("reviews.json") ?? empty;
  const collected = stateOf<{ run: string; attempt: string }>("collected.json");
  const set = savedSet();
  const result = await assemble({ plan: p, drafts, reviews, stale, saved: set.saved, config: p.config, savedOn: clock().toISOString().slice(0, 10),
    collected: collected ? { run: collected.run, attempt: collected.attempt } : null });
  write("result.json", { ...result, base: env.GITHUB_SHA ?? null, run: env.GITHUB_RUN_ID ?? null });
  // Only the rewritten set is written; the historical set never changes.
  if (result.decision === "publish") writeFileSync(REWRITTEN_MEMOS, writeRewritten(set.historical, set.rewritten, result.records));
  summary(resultSummary(result));
  output("publish", result.decision === "publish" ? "true" : "false");
  if (collected) {
    // A collected batch whose memos publish nothing is discarded here, with the reasons, and settled now. One whose
    // memos publish is settled by the propose job once its pull request exists.
    const record = read<{ name: string; note: string }>("settle.json");
    const discard = result.decision !== "publish";
    if (discard) write("settle.json", { ...record, note: `collected; nothing proposed: ${result.reasons.join(" ") || "no memo passed"}` });
    output("discard", discard ? "true" : "false");
  }
  // A planted fault getting through, or too many failures, stops the run red so the owner hears of it.
  if (p.decision === "go" && result.decision !== "publish" && result.counts.attempted > 0) process.exitCode = 1;
}

/** After memos:refresh and memos:check: the patch, checked as the proposal job will check it, and what binds it. */
async function patchStep() {
  const result = read<LaneResult>("result.json");
  if (result.decision !== "publish") throw new Error("Nothing to propose");
  const rewritten = result.memos.filter((m) => m.outcome === "rewritten").map((m) => m.ticker);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64e6 });
  const tracked = (() => { try { git("cat-file", "-e", `HEAD:${REWRITTEN_MEMOS}`); return true; } catch { return false; } })();
  // The first rewrite adds the rewritten set: marked as intended, so the diff and the patch include it.
  if (!tracked) git("add", "--intent-to-add", "--", REWRITTEN_MEMOS);
  checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"));
  const rewrittenSet = readFileSync(REWRITTEN_MEMOS, "utf8");
  checkRewritten(git("show", `HEAD:${HISTORICAL_MEMOS}`), tracked ? git("show", `HEAD:${REWRITTEN_MEMOS}`) : null, rewrittenSet, rewritten);
  checkBriefs(git("show", `HEAD:${BRIEFS}`), readFileSync(BRIEFS, "utf8"), rewrittenSet, rewritten);
  const patch = git("diff", "--binary", "--full-index", "HEAD", "--", REWRITTEN_MEMOS, BRIEFS);
  writeFileSync(file("memo.patch"), patch);
  // The tree the proposal commit will have: the base tree with the patch applied, in a throwaway index.
  const index = join(mkdtempSync(join(tmpdir(), "memo-index-")), "index");
  const indexed = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: index } }).trim();
  indexed("read-tree", "HEAD");
  indexed("apply", "--cached", "--whitespace=nowarn", file("memo.patch"));
  const tree = indexed("write-tree");
  const snapshot = (JSON.parse(readFileSync(".generated/market.json", "utf8")) as { id: string }).id;
  const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
  output("patch", sha(readFileSync(file("memo.patch"))));
  output("result", sha(readFileSync(file("result.json"))));
  output("tree", tree);
  output("snapshot", snapshot);
  output("base", git("rev-parse", "HEAD").trim());
  summary(`Proposal patch checked: ${rewritten.length} memo(s) in ${REWRITTEN_MEMOS} and ${BRIEFS} only. Tree ${tree}.`);
}

/**
 * `ledger confirm`: the reserve is listed under this run before the first call, so a record that did not land never
 * lets a run spend unrecorded. `ledger actual`: the name of the actual-spend artifact once every paid step that
 * started has recorded its spend; a paid step that started and recorded nothing leaves the reserve standing.
 */
async function ledgerStep(kind: string) {
  const run = env.GITHUB_RUN_ID ?? "0", attempt = env.GITHUB_RUN_ATTEMPT ?? "1";
  const listed = (name: string | undefined) => Boolean(name) && listAll<ApiArtifact>(`repos/${repo()}/actions/runs/${run}/artifacts`, "artifacts")
    .some((artifact) => artifact.name === name && artifact.workflow_run?.id === Number(run));
  if (existsSync(file("collected.json"))) {
    // What was collected is another run's: its settle says what it cost, and it is never this run's reserve or bill.
    if (kind !== "actual") throw new Error("This run collected another run's batch, so it spends nothing of its own");
    summary("Actual spend not recorded: this run holds records it collected from another run. Any reserve of its own stays counted for the month.");
    return;
  }
  const p = loadPlan();
  if (p.decision !== "go") return;
  if (kind === "confirm") {
    paidPlan("spending");
    if (!listed(read<{ name?: string }>("reserve.json").name)) throw new Error("This run's reserve is not listed in the ledger; nothing is called");
    if (isProbe(p)) {
      // The plan may have been given an old listing, whole in itself. Read again, it must hold this run's own reserve, and with it the month must still fit its cap.
      const read = ledger(p.month), me = self(), { dollars, monthCap } = p.allowance!;
      if ("error" in read) throw new Error(`The month's ledger cannot be read again (${read.error}); nothing is called`);
      if (!read.entries.some((e) => e.run === me.run && e.attempt === me.attempt && e.cents >= upCents(dollars))) throw new Error("The month's ledger does not count this run's reserve yet; nothing is called");
      if (read.dollars > monthCap + 1e-6) throw new Error(`With this run's reserve the month comes to ${money(read.dollars)}, above the month cap of ${money(monthCap)}; nothing is called`);
    }
    output("confirmed", "true");
    return;
  }
  if (kind !== "actual") throw new Error("Unknown ledger kind");
  let drafts: DraftState | null, reviews: ReviewState | null, running: ReviewBatch | null;
  try {
    drafts = recorded<DraftState>("drafts.json");
    reviews = recorded<ReviewState>("reviews.json");
    running = leftRunning();
  } catch (error) {
    summary(`Actual spend not recorded: ${(error as Error).message}. This run's full allowance stays counted for the month.`);
    return;
  }
  // A probe's totals are added up from each request's own cost, never read.
  if (drafts && isProbe(drafts)) drafts = recounted(drafts as unknown as ProbeDrafts) as unknown as DraftState;
  if (reviews && isProbe(reviews)) reviews = recounted(reviews);
  const reviewer = { model: p.config.reviewer.model, effort: p.config.reviewer.effort, mode: p.config.reviewer.mode };
  if (running && drafts) {
    // The batch is still running: its reviews count at their ceilings until a later run collects it and settles.
    const held = running.requests.reduce((sum, r) => sum + r.ceiling, 0);
    const total = drafts.spent + held;
    write("actual.json", { ...(isProbe(p) ? { probe: true } : {}), kind: "pending", month: p.month, run, attempt, drafts: drafts.spent, reviews: held, total, reviewer, batch: running.batch,
      usage: { drafts: drafts.usage, reviews: null }, unknown: { drafts: drafts.unknown, reviews: { requests: running.requests.length, dollars: held } } });
    output("actual", ledgerName(p.month, run, attempt, "pending", upCents(total), running.batch));
    output("pending", "true");
    return;
  }
  // A probe that was to go always records its drafts, and then its reviews or a batch of them: none means that they were lost, whether or not a marker is left.
  if (((started("draft") || isProbe(p)) && !drafts) || ((started("review") || isProbe(p)) && !reviews)) {
    summary("Actual spend not recorded: a paid step started and did not finish. This run's full allowance stays counted for the month.");
    return;
  }
  const total = (drafts?.spent ?? 0) + (reviews?.spent ?? 0);
  // Requests of unknown billing (counted at their ceilings) may still bill after the run: the ledger keeps them in the
  // next month too for a day, as it does a pending batch.
  const outcome = (drafts?.unknown?.requests ?? 0) + (reviews?.unknown?.requests ?? 0) > 0 ? "unknown" : "actual";
  write("actual.json", { ...(isProbe(p) ? { probe: true } : {}), kind: outcome, month: p.month, run, attempt, drafts: drafts?.spent ?? 0, reviews: reviews?.spent ?? 0, total, reviewer,
    batch: reviews?.batch ?? null, usage: { drafts: drafts?.usage ?? null, reviews: reviews?.usage ?? null },
    unknown: { drafts: drafts?.unknown ?? null, reviews: reviews?.unknown ?? null } });
  output("actual", ledgerName(p.month, run, attempt, outcome, upCents(total)));
}

/** Before each paid step: main has not moved and no data refresh is running. Ends green with ok=false otherwise. */
async function guardStep() {
  // A probe reads only the evidence in its plan, so a moved main or a running refresh cannot change what it writes from.
  if (isProbe(stateOf("plan.json"))) { output("ok", "true"); return; }
  const reason = unsettled();
  output("ok", reason ? "false" : "true");
  if (reason) {
    if (!started("draft")) write("guard-stop.json", { reason });
    summary(`**Memo lane: no further calls.** ${reason}.`);
  }
}

/**
 * The latest lane run's record (its memo-result artifact): the newest run of this repository's workflow on main that
 * has one listed under it, checked against the result's schema and the run it names. Never an artifact from another
 * workflow, branch or fork, and never the newest of a truncated listing.
 */
function lastRecord(runs: ListedRun[]): { last: LaneResult | null; keys: { anthropic: boolean; openai: boolean } | null; note: string | null } {
  const ref = latestResult(runs);
  if (!ref) return { last: null, keys: null, note: null };
  const folder = download(ref.run, ref.artifact);
  const result = folder ? readChecked(folder, "result.json", ResultRecord) : null;
  if (!folder || !result || result.run !== String(ref.run)) return { last: null, keys: null, note: `The latest lane record (run ${ref.run}) could not be read or verified, so it is not shown.` };
  const plan = readChecked(folder, "plan.json", PlanKeys);
  return { last: result as unknown as LaneResult, keys: plan?.keys ?? null, note: null };
}

async function statusStep() {
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  const month = monthOf(clock());
  let runs: ListedRun[] | null = null;
  try { runs = ledgerRuns(month); } catch { runs = null; }
  const spend = runs ? ledger(month, undefined, () => runs!) : { error: "GitHub's run, job or artifact listings could not be read" };
  const record = runs ? lastRecord(runs) : { last: null, keys: null, note: "This workflow's runs could not be read, so the latest lane record is not shown." };
  let pending: { run: number; created: string }[] = [];
  try { pending = runs ? pendingBatches(runs).map((p) => ({ run: p.run, created: p.created })) : []; } catch { pending = []; }
  const last = record.last;
  const lastPlan = { keys: record.keys };
  let config: LaneConfig | null = null;
  try { config = laneConfig(env); } catch { config = null; }
  const register = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8")) as FilingRegister;
  const briefs = JSON.parse(readFileSync(BRIEFS, "utf8")) as Record<string, { reviewDigest?: string; dated?: unknown }>;
  const current = Object.values(briefs).filter((b) => b.reviewDigest && !b.dated).length;
  const text = statusReport({ stale, register, ledger: spend, last, config, current, month,
    keys: lastPlan?.keys ?? null, lastNote: record.note, pending });
  writeFileSync(file("status.md"), text);
  summary(text);
}

/**
 * Checks a run's drafts again with the checks as they are now, offline: `replay <folder>`, the folder holding a
 * memo-result artifact's plan.json and drafts.json (this run's folder when none is given). Calls nothing.
 */
async function replayStep(folder?: string) {
  const from = folder || dir;
  const runPlan = JSON.parse(readFileSync(join(from, "plan.json"), "utf8")) as Plan;
  if (isProbe(runPlan)) throw new Error("this run was a probe: its report is in result.json, and its drafts are in slot form (npm run memos:slots)");
  const drafts = JSON.parse(readFileSync(join(from, "drafts.json"), "utf8")) as DraftState;
  console.log(replayMarkdown(replayDrafts(runPlan, drafts)));
}

const steps: Record<string, (arg?: string) => Promise<void>> = {
  collect: (part) => (part === "find" ? collectFindStep() : part === "read" ? collectReadStep() : Promise.reject(new Error("Unknown collect part"))), plan: planStep, guard: guardStep, draft: draftStep, review: reviewStep, assemble: assembleStep, patch: patchStep, ledger: (kind) => ledgerStep(kind ?? ""), status: statusStep,
  replay: replayStep,
};
const [step, arg] = process.argv.slice(2);
if (!step || !steps[step]) {
  console.error("Usage: run.ts collect find|collect read|plan|ledger confirm|guard|draft|review|assemble|patch|ledger actual|status|replay [folder]");
  process.exit(2);
}
if (step !== "replay") mkdirSync(dir, { recursive: true });
// The package is CommonJS to tsx, so no top-level await. Only the error's message is printed: never a request or header.
steps[step]!(arg).catch((error: unknown) => {
  console.error(`Memo lane ${step} failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
});
