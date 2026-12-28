// =============================================================================
// MEMO LANE: THE STEPS OF .github/workflows/memos.yml
//   run.ts collect find   no keys: a review batch an earlier run on main left running and no run settled
//   run.ts collect read   OPENAI_API_KEY only, no paid call: that batch's status and results
//   run.ts exclude        no keys, no paid call: the last run's memos, to propose again without some of them
//   run.ts clear          no keys, no paid call: the same, with some it held for a person to read
//   run.ts plan           no keys: decide, try code's own test faults, name the reserve
//   run.ts ledger confirm no keys: the reserve is listed under this run, and the month with it fits its cap, before any call
//   run.ts guard          no keys: main has not moved and no data refresh is running
//   run.ts draft          ANTHROPIC_API_KEY only
//   run.ts review         OPENAI_API_KEY only
//   run.ts assemble       no keys: edits, checks, section 5 of the plan; writes the new memos
//   run.ts patch          no keys: the proposal patch, checked (scripts/memos/allowed.mjs)
//   run.ts hold           no keys: the finished set failed memos:check, the site build or its patch: publish nothing
//   run.ts ledger actual  no keys: the name of this run's actual (or pending) spend artifact
//   run.ts status         no keys: the weekly status report
//   run.ts replay <dir>   no keys, offline: what a run's saved answers come to under the checks as they are now
// A collected batch whose memos publish nothing is settled by this job once the run's record is uploaded (discard=true);
// one whose memos are proposed is settled by the propose job once the pull request exists.
// Dispatched by hand as a probe (MEMO_MODE=probe), plan reads the saved requests instead of the withdrawn memos, and
// assemble follows the plan's own `probe` flag (scripts/memos/probe.ts): it proposes nothing, and neither does a later
// run that collects its reviews.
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
import { readMemoSet } from "../../src/workspace/memoSet";
import { paidAI } from "../refresh/policy";
import { againWords, BRIEFS, clearedIn, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten, LOGIN, plain } from "./allowed.mjs";
import { upCents } from "./budget";
import { laneConfig, type LaneConfig } from "./config";
import { carried, faultFileProblem, FAULTS_FILE, TICKER, type FaultFile } from "./faults";
import { assemble, type AssembleInput, holdResult, NO_HISTORY, plan, writeRewritten, type History, type LaneResult, type Plan, type StaleList } from "./lane";
import { LANE_JOB, ledgerName, LedgerError, monthOf, readLedger, recordsOf, settleName, settlements, windowStart, type LaneJob, type Ledger, type LedgerRun } from "./ledger";
import { draftsProblem, draftWork, lostReviews, recounted, requestsProblem, reviewRequests, type DraftState, type PaidPlan } from "./paid";
import { costLines, isProbe, planProbe, PROBE_FILE, probeResult, type ProbePlan, type ProbeRelease } from "./probe";
import { readingText } from "./reading";
import { batchDrafter, batchFailure, sdkBatches } from "./providers/anthropic";
import { fetchBatches } from "./providers/openai";
import { PendingBatchRecord, lapses, pendingBatches, type PendingRef, PlanKeys, resultArtifact, ResultRecord, resultsOf, SettleRecord, type ListedRun, type ResultRef } from "./records";
import { BATCH_WINDOW_MS, batchRecordProblem, collectReviewBatch, sendReviewBatch, type ReviewBatch, type ReviewState, RESULTS_KEPT_MS } from "./reviewBatch";
import { planRoot, sealProblem, withSeal, type Seal } from "./seal";
import { replaySummary, resultSummary, statusReport, type StatusInput } from "./status";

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
/** One of this run's files, or null when there is none. One that holds nothing a step writes cannot be read. */
function stateOf<T>(name: string): T | null {
  if (!existsSync(file(name))) return null;
  const value = read<unknown>(name);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`The saved ${name} cannot be read`);
  return value as T;
}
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

const UNLISTED = "GitHub's run, job or artifact listings could not be read";
/** The month's verified ledger, listed afresh unless the step has just listed the runs itself, or why it cannot be read: then nothing is spent. */
function ledger(month: string, reader?: { run: number; attempt: number }, runs?: () => LedgerRun[]): Ledger | { error: string } {
  try {
    return readLedger((runs ?? (() => ledgerRuns(month)))(), month, clock(), reader);
  } catch (error) {
    return { error: error instanceof LedgerError ? error.message : UNLISTED };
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

/** What every saved plan carries besides its own fields: the settings it ran under and the keys it found. */
interface Settings { config: LaneConfig; keys?: { anthropic: boolean; openai: boolean }; seal?: Seal }
type SavedPlan = (Plan | ProbePlan) & Settings;
type SavedDrafts = DraftState & { seal?: Seal };

// --- A run's saved records: each sealed, each checked by the step that reads it (seal.ts) ------------------------

/** What each record is made from. The plan is made from the run and attempt that planned. */
const MADE_FROM = { "plan.json": null, "drafts.json": "plan.json", "review-batch.json": "drafts.json", "reviews.json": "drafts.json" } as const;
type SealedName = keyof typeof MADE_FROM;
/** The run and attempt a set of records belongs to, as the run that fetched them saved it. */
interface Fetched { run: string; attempt: string; by?: { run: number; attempt: number } }
/** The batch this run collected, and the pending ledger record it was found by. */
interface Collected extends Fetched { batch: string; entry?: string }
/** The earlier memos this run proposes again: the run that planned them, what the result says of it (lane.ts, `Reproposed`), and what the last run made of them. */
interface Again extends Fetched, NonNullable<AssembleInput["again"]> {}
/**
 * What this run fetched of another's, or null. Throws when another run fetched it, or when this run made a reserve of
 * its own: a run either pays for its own work or finishes another's.
 */
function fetchedHere<T extends Fetched>(name: "collected.json" | "again.json"): T | null {
  const found = stateOf<T>(name), me = self();
  if (!found) return null;
  if (found.by?.run !== me.run || found.by.attempt !== me.attempt) throw new Error(`The ${name === "collected.json" ? "collected" : "fetched"} records are not ones this run ${name === "collected.json" ? "collected" : "fetched"}`);
  ownReserve();
  return found;
}
const collectedHere = () => fetchedHere<Collected>("collected.json");
const againHere = () => fetchedHere<Again>("again.json");
function ownReserve() {
  if (existsSync(file("reserve.json"))) throw new Error("This run made its own reserve, so it finishes no other run's work");
}
/** The seal a record must be made from: its parent's, or the run and attempt that planned (an earlier one when this run finishes its work). */
function madeFrom(name: SealedName): string | undefined {
  const parent = MADE_FROM[name];
  if (parent) return stateOf<{ seal?: Seal }>(parent)?.seal?.digest;
  return planRoot(collectedHere() ?? againHere() ?? self());
}
/** Saves one of a run's records with its seal. */
const record = (name: SealedName, value: object) => write(name, withSeal(value, madeFrom(name) ?? "nothing"));
/** A saved record, or null when there is none. Throws on one that is not the one its step saved. */
function recorded<T extends object>(name: SealedName): T | null {
  const value = stateOf<T>(name);
  if (!value) return null;
  const drafted = () => { const p = stateOf<PaidPlan & Settings>("plan.json"); return p?.config ? draftsProblem(p, value as unknown as DraftState, p.config.drafter) : "has no plan"; };
  const problem = sealProblem(value, madeFrom(name)) ?? (name === "drafts.json" ? drafted() : null);
  if (problem) throw new Error(`The saved ${name} ${problem}`);
  return value;
}
/** Why what a run left with its batch is not what it saved there, or null: each part must carry its seal, made from the one before. */
function leftProblem(ref: { run: number; attempt: number }, plan: object, drafts: object, batch: object): string | null {
  const made = [planRoot(ref), (plan as { seal?: Seal }).seal?.digest, (drafts as { seal?: Seal }).seal?.digest];
  return [plan, drafts, batch].map((x, n) => { const problem = sealProblem(x, made[n]); return problem && `its ${["plan", "drafts", "review batch"][n]} ${problem}`; }).find(Boolean) ?? null;
}
/** What drafts cost, added up from each request's own cost: a saved total is never read. */
const spentOn = (drafts: DraftState) => recounted(drafts).spent;
/** What a plan reserves, by the name the ledger lists it under. */
const reserveOf = (p: PaidPlan) => ledgerName(p.month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", "reserve", upCents(p.allowance!.dollars));

/** What one saved copy of a run's batch comes to: what to collect it with; `again`, not as things stand now; `never`, it is not what that run saved, whenever it is read. */
type Left = { state: { plan: SavedPlan; drafts: SavedDrafts; batch: ReviewBatch } } | { again: string } | { never: string };
/**
 * The plan and drafts a run left with its batch, where they agree with each other and with the ledger: the batch record
 * must be in the form the lane writes, for that run and attempt, with each request's custom_id its own; each record must
 * carry its own seal, made from the one before it and from that run and attempt (seal.ts); the plan's reviewer, effort and
 * month must be the batch's; every request must be exactly one the plan and drafts make, its digest and its own ceiling
 * worked out again from the text it reviewed (`requestsProblem`); and the drafts' spend and the requests' ceilings must
 * add up to what the run counted in the ledger for that batch. A run stopped before it counted the batch has only its
 * reserve there: they must fit in it, and it is what stays counted. A probe's plan, drafts and batch must all say so, so
 * one that lost its flag is never read as the lane's own.
 * Requests that cannot be made again may only mean that the prompts or checks changed since: that alone is never final.
 * Not a full schema of the plan and drafts: assemble checks each memo again, down to the digest each verdict was given for.
 */
function pendingState(folder: string, ref: { run: number; attempt: number }, counted: ReturnType<typeof recordsOf>): Left {
  const checked = readChecked(folder, "review-batch.json", PendingBatchRecord) as ReviewBatch | null;
  if (!checked) return { never: "its record holds no review batch in the form the lane writes" };
  if (checked.run !== String(ref.run) || checked.attempt !== String(ref.attempt) || batchRecordProblem(checked)) return { never: "its record is of another run, or its requests are not its own" };
  try {
    const saved = <T>(name: string) => JSON.parse(readFileSync(join(folder, name), "utf8")) as T;
    // The batch as it was saved, whole: the seal is over every field.
    const plan = saved<SavedPlan>("plan.json"), drafts = saved<SavedDrafts>("drafts.json"), batch = saved<ReviewBatch>("review-batch.json");
    const broken = leftProblem(ref, plan, drafts, batch);
    if (broken) return { never: broken };
    const reviewer = plan.config?.reviewer, total = upCents(spentOn(drafts) + batch.requests.reduce((sum, r) => sum + r.ceiling, 0));
    const adds = counted.pending !== undefined ? total === counted.pending && counted.batch === batch.batch
      : counted.actual === undefined && counted.unknown === undefined && counted.reserve !== undefined && total <= counted.reserve;
    const ok = plan.decision === "go" && plan.month === batch.month && reviewer?.price && reviewer.model === batch.model && reviewer.effort === batch.effort &&
      Array.isArray(drafts.records) && spentOn(drafts) >= 0 && adds;
    if (!ok) return { never: "its records do not agree with each other, or with what the ledger counts for it" };
    const changed = requestsProblem(plan, drafts, batch, plan.config);
    return changed ? { again: `it does not match the prompts and checks as they are now (${changed})` } : { state: { plan, drafts, batch } };
  } catch {
    return { never: "its record is not whole" };
  }
}

/** What a run left its batch with, from whichever of its copies can be used. One that cannot be downloaded says nothing of what it holds. */
function leftWith(target: PendingRef, counted: ReturnType<typeof recordsOf>): Left {
  const copies = target.artifacts.map((name): Left => {
    const folder = download(target.run, name);
    return folder ? pendingState(folder, target, counted) : { again: "its record could not be downloaded" };
  });
  return copies.find((x) => "state" in x) ?? copies.find((x) => "again" in x) ?? copies[0] ?? { again: "its record is no longer listed" };
}

/** What the find step hands the read step: the batch to read, the pending ledger record that named it and what its run left with it. */
interface Collecting { month: string; by: { run: number; attempt: number }; entry: string; target: { run: number; attempt: number; created: string }; plan: SavedPlan; drafts: SavedDrafts; batch: ReviewBatch }

/** The ledger record of a batch left running, from what its run saved with it: `pendingState` found the ledger to say the same, or to have only the run's reserve. */
const pendingEntry = (p: PaidPlan, drafts: DraftState, batch: ReviewBatch) =>
  ledgerName(p.month, batch.run, batch.attempt, "pending", upCents(spentOn(drafts) + batch.requests.reduce((sum, r) => sum + r.ceiling, 0)), batch.batch);

/** Why collection must not run now, or null: paid AI is off or the stop switch is on (scripts/refresh/policy.ts). */
function halted(): string | null {
  const policy = paidAI(env);
  return policy.memos ? null : `Paid AI is off (${policy.reason}): no review batch is read or settled, and a batch left running stays counted at its ceiling until the lane is back on`;
}

/** How long a batch has waited to be collected. `late`: longer than any batch takes, so a run that still cannot collect it ends red. `lapsed`: its results are gone. */
const waited = (created: string) => { const ms = clock().getTime() - Date.parse(created); return { late: ms >= BATCH_WINDOW_MS, lapsed: ms >= RESULTS_KEPT_MS }; };
/** This run calls nothing and a later one tries again. In red when that needs a person to look: it has gone on too long, or the history cannot be trusted. */
function wait(why: string, red: boolean) {
  summary(`**Memo lane: no calls.** ${why}.`);
  output("mode", "wait");
  if (red) process.exitCode = 1;
}

/**
 * First in every lane run, with the GitHub token and no key: a review batch an earlier run on main left running and
 * no run has settled. Found and readable: `collecting.json` for the read step (mode=read). Nothing pending:
 * mode=plan. One that cannot be read now waits for a later run (mode=wait), in red from a day after it was sent, and so
 * does any batch while the month's ledger cannot be verified. It is settled unread, at what the earlier run already
 * counted for it, only once its reviews cannot be had any more: OpenAI has deleted them, or what the run saved with
 * it is not what it wrote (mode=plan). With paid AI off or stopped, nothing is listed, read or settled (mode=plan: the
 * plan then says why it calls nothing). No paid call is made here.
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
  let runs: ListedRun[], pending: PendingRef[];
  try {
    runs = ledgerRuns(month);
    pending = pendingBatches(runs);
  } catch (error) {
    return wait(`${error instanceof LedgerError ? error.message : "This workflow's runs could not be read"}, so a review batch left running may be unsettled`, true);
  }
  const target = pending[0];
  if (!target) {
    output("mode", "plan");
    return;
  }
  const { run, attempt, created } = target, { late, lapsed } = waited(created), day = lapses(created);
  // The whole ledger, as the plan and the status verify it: while it cannot be, nothing is proposed or settled, and the batch stays where it is.
  const verified = ledger(month, self(), () => runs);
  if ("error" in verified) return wait(`Run ${run} left a review batch running, and the month's ledger cannot be verified (${verified.error}). Nothing is read, proposed or settled until it can be. The batch can still be collected then, up to ${day}`, true);
  const earlier = runs.find((x) => x.id === run), own = earlier ? recordsOf(earlier, attempt) : {};
  const left: Left = lapsed ? { never: "OpenAI no longer keeps its results" } : leftWith(target, own);
  if ("state" in left) {
    const { state } = left;
    // Collecting it would propose its memos, which a probe's run never does.
    if (probeAsked() && !isProbe(state.plan)) {
      summary(`**Memo probe: not started.** Run ${run} left a review batch of the lane's own running. A lane run has to collect it first (the daily one does); then start the probe again.`);
      output("mode", "wait");
      return;
    }
    write("collecting.json", { month, by: self(), entry: pendingEntry(state.plan, state.drafts, state.batch), target: { run, attempt, created }, ...state } satisfies Collecting);
    output("mode", "read");
    return;
  }
  if ("again" in left || !late) {
    return wait(`The review batch run ${run} left running could not be read or verified yet: ${"again" in left ? left.again : left.never}. The next run tries again${late ? `. This needs a person: OpenAI keeps the reviews only so long, and on ${day} the batch is settled unread` : ""}`, late);
  }
  // What the ledger counts for it now, and goes on counting. Its memos stay withdrawn.
  const cents = own.actual ?? own.unknown ?? own.pending ?? own.reserve;
  if (cents === undefined) return wait(`Run ${run} left a review batch with no ledger record; the ledger cannot settle it`, true);
  summary(`**Memo lane: a paid review batch is settled unread.** Run ${run} left it running, and its reviews cannot be recovered: ${left.never}. It stays counted at ${money(cents / 100)}, the most it could have cost, and its memos stay withdrawn for the next run.`);
  // Another batch still waits: the next run collects it before anything new is paid for.
  const more = pending.slice(1).map((x) => `run ${x.run}'s`);
  if (more.length) summary(`Nothing new starts here: ${more.join(" and ")} review batch still has to be collected.`);
  settle(month, { run, attempt, batch: own.batch ?? null }, cents, `settled unread at what the run counted: ${left.never}`, more.length ? "wait" : "plan", true);
}

/**
 * The settle record that replaces an earlier run's count for its review batch (`settle.json`, named in the `settle`
 * output), and what this run does next. The find step's settle is uploaded at once: it settles, unread, at what the run
 * already counted. A collected batch's settle is uploaded only once its outcome is safe: by the propose job once the
 * pull request with its memos exists, or, when those memos publish nothing, once this run's record of why is uploaded.
 * A run that fails between the two leaves the batch unsettled, and the next run collects it again.
 */
function settle(month: string, target: { run: number; attempt: number; batch: string | null }, cents: number, note: string, mode: "plan" | "wait" | "assemble", unread = false) {
  const name = settleName(month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", target, cents);
  write("settle.json", { name, settled: { run: target.run, attempt: target.attempt, batch: target.batch }, cents, note, ...(unread ? { unread } : {}) });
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
  const found = read<Collecting>("collecting.json"), { late } = waited(found.target.created), until = late ? `. This needs a person: on ${lapses(found.target.created)} the batch is settled unread` : "";
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return wait(`Run ${found.target.run} left review batch ${found.batch.batch} running, and this run has no OPENAI_API_KEY to read it${until}`, late);
  const probe = isProbe(found.plan);
  ownReserve();
  const changed = leftProblem(found.target, found.plan, found.drafts, found.batch);
  if (changed) throw new Error(`The batch run ${found.target.run} left cannot be collected: ${changed}`);
  const { batch, reviews } = await collectReviewBatch(found.batch, found.plan.config, fetchBatches(key), { now: clock });
  if (!reviews) return wait(`Review batch ${batch.batch} from run ${found.target.run}, sent ${batch.submitted}, has not been read: its last known status is ${batch.status ?? "none"}. A later run collects it, and nothing new is planned until then${until}`, late);
  // This run assembles the earlier run's memos against today's data (stale.json from this run).
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  // First: the plan is sealed for the run that made it, and only the run that collected it may report or propose it.
  write("collected.json", { ...(probe ? { probe: true } : {}), by: found.by, entry: found.entry, run: String(found.target.run), attempt: String(found.target.attempt), batch: batch.batch });
  record("plan.json", found.plan);
  record("drafts.json", found.drafts);
  record("review-batch.json", batch);
  record("reviews.json", reviews);
  write("stale.json", stale);
  const drafted = spentOn(found.drafts), total = drafted + reviews.spent;
  summary(`**Memo lane: collected review batch ${batch.batch}** from run ${found.target.run} (sent ${batch.submitted}, ${batch.status}). That run cost ${money(total)}: drafts ${money(drafted)}, reviews ${money(reviews.spent)}${unknownNote(reviews.unknown)}.${batch.mismatch ? " " + batch.mismatch + "." : ""} ${probe ? `It was a probe: this run reports it, settles its cost and proposes nothing.${probeAsked() ? " The probe asked for now was not started: start it again once this run has ended." : ""}` : "Its ledger count is settled at that once its memos are proposed, or found to publish nothing and this run's record is saved."}`);
  settle(found.month, { ...found.target, batch: found.batch.batch }, upCents(total), "collected", "assemble", Boolean(batch.mismatch));
}

/** A run's result as its record on main holds it, checked. `sealed`: it carries this run's own seal. The first probe's has none. */
interface Found { ref: ResultRef; folder: string; result: ResultRecord; sealed: boolean }
/** Records looked through at most, newest first: more than a month of runs. */
const RECORDS_READ = 12;
/**
 * The newest record on main with a result, past the runs that made no calls, whose record is their plan alone; with
 * `lane`, past probes too. One that cannot be read or verified is never used: the status then shows none, and with
 * `lane` the search goes on to the one before. `note` says so.
 */
function newestResult(runs: ListedRun[], lane: boolean): { found: Found | null; note: string | null } {
  let note: string | null = null;
  for (const ref of resultsOf(runs).slice(0, RECORDS_READ)) {
    const folder = download(ref.run, ref.artifact);
    if (folder && !existsSync(join(folder, "result.json"))) continue;
    const result = folder ? readChecked(folder, "result.json", ResultRecord) : null, whole = folder && result ? (JSON.parse(readFileSync(join(folder, "result.json"), "utf8")) as { seal?: Seal }) : null;
    if (!folder || !result || !whole || result.run !== String(ref.run) || (whole.seal && sealProblem(whole, planRoot(ref)))) {
      note ??= `The record of run ${ref.run} could not be read or verified, so it is not used.`;
      if (!lane) return { found: null, note };
    } else if (!lane || !result.probe) return { found: { ref, folder, result, sealed: Boolean(whole.seal) }, note };
  }
  return { found: null, note };
}

/** What the last run of the lane left this one: who waits and why, and the reviewer's score. A record that cannot be verified leaves nothing. */
function lastHistory(runs: ListedRun[]): { history: History; note: string | null } {
  const { found, note } = newestResult(runs, true);
  return { history: (found?.sealed && found.result.history) || NO_HISTORY, note: note && `${note} Who waited longest and the reviewer's score come from ${found ? `run ${found.ref.run}` : "nothing"} instead.` };
}

/** A saved JSON file, or why there is none to use. */
function savedFile(path: string, what: string): { value: unknown } | { missing: string } {
  try { return { value: JSON.parse(readFileSync(path, "utf8")) }; } catch { return { missing: existsSync(path) ? `${path} is not JSON` : `There are no saved ${what} at ${path}` }; }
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
  const month = monthOf(clock());
  // The ledger, the last run, the open proposals, main and the refresh are read only when the lane could otherwise spend.
  const { attempt } = self(), ready = attempt === 1 && config.enabled && keys.anthropic && keys.openai && Object.values(stale.rewrite).some((c) => c.slots) && config.reviewer.price !== null;
  const notes: string[] = [];
  let spent: number | null | undefined, open: string | null = null, moved: string | null = null, history = NO_HISTORY;
  if (ready) {
    let runs: ListedRun[] | null = null;
    try { runs = ledgerRuns(month); } catch { runs = null; }
    const read = runs ? ledger(month, self(), () => runs!) : { error: UNLISTED };
    if ("error" in read) { spent = null; notes.push(`Ledger: ${read.error}.`); } else spent = read.dollars;
    if (runs) { const last = lastHistory(runs); history = last.history; if (last.note) notes.push(last.note); }
    try { open = openProposal(); } catch { open = "the list of open pull requests could not be read"; }
    moved = unsettled();
  }
  const result = plan({ config, stale, faults: savedFile(env.MEMO_FAULTS_FILE || FAULTS_FILE, "test faults"), history, keys, attempt, byHand: env.GITHUB_EVENT_NAME === "workflow_dispatch", monthToDate: spent, openProposal: open, unsettled: moved, month });
  result.reasons.push(...notes);
  record("plan.json", { ...result, config, keys });
  write("stale.json", stale);
  const lines = [
    `**Memo lane plan: ${result.decision === "go" ? "calling the models" : "no calls"}.**`,
    ...result.reasons,
    `Withdrawn memos: ${Object.keys(stale.stale).length}. Dated and still shown: ${stale.dated.length}.`,
  ];
  // A price below its verified rate is used only by override, and every plan says so.
  for (const note of config.overrides) lines.push(`**Price override:** ${note}.`);
  if (result.decision === "go") {
    lines.push(`Attempting ${result.jobs.length} memo(s) and ${result.file!.faults.length} test faults. This run reserves ${money(result.allowance!.dollars)}, the most its requests could cost (run cap ${money(config.runCap)}, month cap ${money(config.monthCap)}, spent this month ${money(result.allowance!.monthToDate)}).`);
    const again = result.jobs.filter((j) => j.last);
    if (again.length) lines.push(`Tried again, with what became of each last time:\n\n${again.map((j) => `- ${j.ticker}, ${j.last!.runs} run(s) waited, ${j.last!.outcome}: ${plain(j.last!.reasons.join("; ")).slice(0, 400)}`).join("\n")}`);
  }
  if (result.deferred.length) lines.push(`Not attempted: ${result.deferred.map((d) => `${d.ticker} (${d.reason})`).join(", ")}.`);
  summary(lines.join("\n\n"));
  output("go", result.decision === "go" ? "true" : "false");
  if (result.decision !== "go") { process.exitCode = result.held ? 1 : 0; return; }
  reserve(result);
}

/** The reserve's record, which the workflow puts in the ledger before any call. It names the very plan it was made for. */
function reserve(p: PaidPlan) {
  const name = reserveOf(p);
  write("reserve.json", { ...(p.probe ? { probe: true } : {}), name, plan: stateOf<{ seal: Seal }>("plan.json")!.seal.digest, month: p.month, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, allowance: p.allowance, ceiling: p.ceiling, reserves: p.reserves });
  output("reserve", name);
}

/**
 * The memos of the last run of the lane, to propose again without some of them (`exclude`), or with some it held for a
 * person to read (`clear`): `AGAIN_RUN`, `AGAIN_TICKERS` and, to leave one out, `AGAIN_REASON`, given by the person who
 * dispatched it. That run's own plan, drafts and reviews are read from its record, each with its seal, and assemble settles
 * them again on today's data. What earlier runs left out or cleared carries over, so the set proposed is always the one
 * people have named. Nothing is called, reserved or added to the ledger. Refused, in red, when they cannot be: another run
 * has answered since, its reviews are still running, its proposal is still open, or main has moved.
 */
async function againStep(clear: boolean) {
  const refuse = (why: string) => { summary(`**Memo lane: nothing is proposed again.** ${why}. No calls were made.`); output("ready", "false"); process.exitCode = 1; };
  const run = (env.AGAIN_RUN ?? "").trim(), tickers = [...new Set((env.AGAIN_TICKERS ?? "").toUpperCase().split(/[\s,]+/).filter(Boolean))], reason = plain(env.AGAIN_REASON ?? "").slice(0, 300), by = env.GITHUB_ACTOR ?? "";
  if (!/^\d{1,20}$/.test(run) || !tickers.length || tickers.some((t) => !TICKER.safeParse(t).success) || (!clear && !reason)) return refuse(clear ? "Give the run's number and the companies whose held memos you have read" : "Give the run's number, the companies to leave out and why");
  // A person's login: a bot's holds brackets.
  if (clear && (env.GITHUB_EVENT_NAME !== "workflow_dispatch" || !LOGIN.test(by))) return refuse("Only a person clears a held memo, by starting this run");
  const off = halted();
  if (off) return refuse(off);
  const month = monthOf(clock());
  let runs: ListedRun[], left: PendingRef | undefined, open: string | null;
  try { runs = ledgerRuns(month); left = pendingBatches(runs)[0]; open = openProposal(); } catch { return refuse("This workflow's runs or the open pull requests could not be read"); }
  // As for a plan: while the month's history cannot be verified, nothing is proposed.
  const verified = ledger(month, self(), () => runs);
  if ("error" in verified) return refuse(`The month's ledger cannot be verified (${verified.error})`);
  const { found, note } = newestResult(runs, true);
  if (note) return refuse(note.replace(/\.$/, ""));
  if (!found || String(found.ref.run) !== run) return refuse(`Run ${run} is not the last run that wrote memos${found ? `: that is run ${found.ref.run}` : ""}`);
  if (open) return refuse(`Its proposal is still open (${open}). ${clear ? "Merge or close" : "Close"} it first`);
  const moved = unsettled();
  if (moved) return refuse(moved);
  const { result, folder, ref } = found, from = { run: String(ref.run), attempt: String(ref.attempt) }, planned = result.reproposed?.planned ?? result.review.collected ?? from;
  if (!found.sealed || result.counts.pending) return refuse(result.counts.pending ? `Run ${run}'s reviews are still running: a later run collects them` : `Run ${run}'s record has no seal`);
  // It would be collected again, and with it the memos left out here.
  if (left) return refuse(`Run ${left.run}'s review batch is not settled yet: the next run collects it and proposes its memos. ${clear ? "Clear the memo from that run" : "Leave the company out of that proposal"} instead`);
  const saved = (name: SealedName) => { try { return JSON.parse(readFileSync(join(folder, name), "utf8")) as object & { seal?: Seal }; } catch { return {}; } };
  const [p, drafts, reviews] = [saved("plan.json") as unknown as SavedPlan & Plan, saved("drafts.json"), saved("reviews.json")];
  const broken = sealProblem(p, planRoot(planned)) ?? sealProblem(drafts, p.seal?.digest) ?? sealProblem(reviews, drafts.seal?.digest);
  if (broken) return refuse(`What run ${run} saved ${broken}`);
  // Only what that run accepted, or held: one it failed, rejected or left out was never put before the person who is asking.
  const ofPlan = (t: string) => p.jobs.some((j) => j.ticker === t), accepted = result.accepted.filter(ofPlan), held = new Map(result.reading.filter((r) => ofPlan(r.ticker)).map((r) => [r.ticker, r.memo]));
  const may = clear ? [...held.keys()] : accepted, foreign = tickers.filter((t) => !may.includes(t));
  if (foreign.length) return refuse(`${foreign.join(", ")} ${foreign.length > 1 ? "are" : "is"} not among the memos run ${run} ${clear ? "held for reading" : "accepted"} (${may.join(", ") || "none"})`);
  if (!clear && accepted.every((t) => tickers.includes(t))) return refuse(`That leaves none of the memos run ${run} accepted (${accepted.join(", ")})`);
  const excluded = { ...result.reproposed?.excluded, ...(clear ? {} : Object.fromEntries(tickers.map((t) => [t, reason]))) };
  // Each is cleared as the very text its reader was given: assemble refuses it if today's code makes another of it.
  const cleared = { ...result.reproposed?.cleared, ...(clear ? Object.fromEntries(tickers.map((t) => [t, { by, at: clock().toISOString(), run: env.GITHUB_RUN_ID ?? "0", memo: held.get(t)! }])) : {}) };
  // First: the plan is sealed for the run that made it, and only the run that fetched it may propose it.
  write("again.json", { ...planned, by: self(), reproposed: { ...from, planned, excluded, cleared }, memos: result.memos, accepted } satisfies Again);
  record("plan.json", p);
  record("drafts.json", drafts);
  record("reviews.json", reviews);
  write("stale.json", JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")));
  summary(`**Memo lane: proposing run ${run}'s memos again ${againWords(Object.keys(excluded), clearedIn({ excluded, cleared }).map(([t]) => t))}.** No calls are made: what was paid for is checked again on today's data.`);
  output("ready", "true");
}

/** The data release this run was built on, or null when it names none. */
function liveRelease(): ProbeRelease | null {
  try {
    const market = JSON.parse(readFileSync(".generated/market.json", "utf8")) as { id?: unknown; date?: unknown };
    return typeof market.id === "string" && typeof market.date === "string" ? { snapshot: market.id, close: market.date } : null;
  } catch { return null; }
}

/** The plan of a probe: the saved requests, checked against today's prompts and settings, and its whole reserve or nothing. */
function planProbeStep(config: LaneConfig, keys: { anthropic: boolean; openai: boolean }, stale: StaleList) {
  const month = monthOf(clock()), saved = savedFile(env.MEMO_PROBE_FILE || PROBE_FILE, "requests"), { attempt } = self();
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
  reserve(result);
}

function loadPlan(): SavedPlan {
  const p = recorded<SavedPlan>("plan.json");
  if (!p) throw new Error("There is no plan");
  return p;
}

/** The plan a paid step may act on: one that says go, for the kind of run this is, and the very one its reserve was made for. */
function paidPlan(doing: string): SavedPlan {
  const p = loadPlan();
  if (p.decision !== "go") throw new Error(`The plan made no calls; ${doing} is not allowed`);
  if (self().attempt > 1) throw new Error(`Only a run's first attempt may pay; ${doing} is not allowed`);
  if (probeAsked() !== isProbe(p)) throw new Error(`The plan is ${isProbe(p) ? "a probe's and this run is not one" : "not a probe's and this run is one"}; ${doing} is not allowed`);
  const made = stateOf<{ name?: string; plan?: string }>("reserve.json");
  if (!made || made.name !== reserveOf(p) || made.plan !== p.seal?.digest) throw new Error(`The plan is not the one this run reserved; ${doing} is not allowed`);
  return p;
}

/** What each paid step leaves. The reviews are of drafts, so what the review step left says that drafting started too. */
const REVIEW_LEFT = ["review.started", "review-batch.json", "reviews.json"];
const LEFT = { draft: ["draft.started", "drafts.json", ...REVIEW_LEFT], review: REVIEW_LEFT };
/** Whether a paid step has started in this run: its marker says so, and so does any record of it when the marker is lost. */
const started = (step: "draft" | "review") => LEFT[step].some((name) => existsSync(file(name)));
/**
 * Whether a paid step may have run. Only GitHub's own word that it was skipped, which the workflow passes on, says that it
 * did not, and only while nothing it leaves is here. So a step that ran and left no record was billed, as far as anyone knows.
 */
const ran = (step: "draft" | "review") => (step === "draft" ? env.DRAFT_STEP : env.REVIEW_STEP) !== "skipped" || started(step);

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
  const deadline = new Date(clock().getTime() + p.config.batchDeadlineMinutes * 60_000);
  const state = await draftWork(p, p.config, batchDrafter(sdkBatches(), p.config.drafter, { now: clock }), { deadline, classify: batchFailure, now: clock });
  record("drafts.json", state);
  const twice = state.records.filter((r) => r.attempts.length > 1).length;
  summary(`**${isProbe(p) ? "Probe drafts" : "Drafts"}:** ${state.records.filter((r) => r.status === "passed").length} of ${state.records.length} passed the checks within two attempts (${twice} asked for twice); ${state.records.filter((r) => r.reviewed !== null).length} can be reviewed. Cost ${money(state.spent)} from the API's usage${unknownNote(state.unknown)}.`);
}

async function reviewStep() {
  const p = paidPlan("reviewing");
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error("OPENAI_API_KEY is missing in the review step");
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
  const deadline = new Date(clock().getTime() + p.config.reviewDeadlineMinutes * 60_000), ref = { run: env.GITHUB_RUN_ID ?? "0", attempt: env.GITHUB_RUN_ATTEMPT ?? "1" };
  const { batch, reviews } = await sendReviewBatch(reviewRequests(p, drafts, p.config, clock(), ref), p.month, p.config, fetchBatches(key),
    { ...ref, deadline, now: clock, save: (b) => record("review-batch.json", b) }, isProbe(p));
  record("review-batch.json", batch);
  if (reviews) record("reviews.json", reviews);
  const name = isProbe(p) ? "Probe reviews" : "Reviews";
  summary(reviews ? `**${name} (batch ${batch.batch ?? "not created"}, ${p.config.reviewer.effort} effort):** ${reviews.records.filter((r) => r.status === "reviewed").length} of ${reviews.records.length} answered. Cost ${money(reviews.spent)} from the API's usage${unknownNote(reviews.unknown)}.${batch.failure ? " " + batch.failure.message + "." : ""}`
    : `**${name}:** batch ${batch.batch} (${batch.requests.length} reviews) had not ended by the deadline. It is left running, and a later run collects it and ${isProbe(p) ? "reports the probe, proposing nothing" : "proposes its memos"}. Until then each review counts at its ceiling.`);
}

/** A review batch this run sent that is still running: its reviews are not here, and a later run collects them. */
const leftRunning = (): ReviewBatch | null => {
  const batch = recorded<ReviewBatch>("review-batch.json");
  return batch?.created === "yes" && !existsSync(file("reviews.json")) ? batch : null;
};

/** What the paid steps left, as far as the records bear it out (lane.ts, `AssembleInput`). */
interface Answers { stopped?: string; drafts: DraftState | null; reviews: ReviewState | null; running: ReviewBatch | null; unsent?: string; broken: string[] }
/**
 * The answers this run holds: its own, or those of the run it finishes. A paid step that ran and left no record that can
 * be read, or one that was changed since, may have been billed for all of it. Lost drafts are not made up; lost reviews
 * each count at their ceiling, with no verdict.
 */
function answers(p: SavedPlan): Answers {
  const broken: string[] = [], none = { drafts: null, reviews: null, running: null, broken };
  const sound = <T extends object>(name: SealedName) => { try { return recorded<T>(name); } catch (error) { broken.push(`${(error as Error).message}.`); return null; } };
  const fetched = collectedHere() ?? againHere(), why = () => stateOf<{ reason: string }>("guard-stop.json")?.reason ?? "The run stopped before this step";
  if (!fetched && !ran("draft")) return { ...none, stopped: why() };
  const drafts = sound<DraftState>("drafts.json");
  if (!drafts) return none;
  if (!fetched && !ran("review")) return { ...none, drafts, unsent: why() };
  const reviews = sound<ReviewState>("reviews.json"), batch = sound<ReviewBatch>("review-batch.json");
  if (fetched && !reviews && !broken.length) broken.push("The reviews of the run this one finishes are missing.");
  if (!broken.length) {
    if (reviews) return { ...none, drafts, reviews };
    if (batch?.created === "yes") return { ...none, drafts, running: batch };
  }
  return { ...none, drafts, reviews: lostReviews(p, drafts, batch, p.config, broken.length ? "The saved reviews are not the ones that were recorded" : "The review step stopped before it recorded its batch") };
}

/** Why a collected batch's settle is not for the ledger record it was found by, at what its own records cost, or null. */
function settleProblem(p: SavedPlan, { drafts, reviews }: Answers, collected: Collected): string | null {
  try {
    const batch = recorded<ReviewBatch>("review-batch.json");
    const settled = read<{ settled?: { run?: number; attempt?: number; batch?: string }; cents?: number }>("settle.json"), of = settled.settled;
    return !batch || !drafts || !reviews || collected.entry !== pendingEntry(p, drafts, batch) ? "The collected records are not those of the ledger record they were found by"
      : String(of?.run) !== collected.run || String(of?.attempt) !== collected.attempt || of?.batch !== batch.batch || settled.cents !== upCents(spentOn(drafts) + recounted(reviews).spent) ? "The settle record is not for what the collected records cost" : null;
  } catch (error) { return (error as Error).message; }
}

/** What a person reads to judge the held memos, in the run's record (reading.ts). */
const HELD_MEMOS = "held-memos.md";
/** Saves what a run decided, sealed for this run, and says it. A collected batch whose memos publish nothing is to be settled here, once this record is uploaded, and only from the very records it was found and read by. */
function conclude(result: LaneResult, collected: Collected | null, sound: boolean) {
  const publish = result.decision === "publish";
  write("result.json", withSeal({ ...result, base: env.GITHUB_SHA ?? null, run: env.GITHUB_RUN_ID ?? null }, planRoot(self())));
  summary(resultSummary(result));
  output("publish", publish ? "true" : "false");
  if (!collected) return;
  const discard = !publish && sound;
  if (discard) write("settle.json", { ...read<object>("settle.json"), ...(result.probe ? { probe: true } : {}), note: result.probe ? "collected; a probe: nothing is proposed" : `collected; nothing proposed: ${result.reasons.join(" ") || "no memo passed"}` });
  output("discard", discard ? "true" : "false");
}

/**
 * What the run's answers come to, whether this run asked for them, collected them or proposes them again. A probe's are
 * reported and never written, and never say publish. A run that is held, or that called the models and publishes nothing,
 * ends red so the owner hears of it.
 */
async function assembleStep() {
  const p = loadPlan(), stale = read<StaleList>("stale.json"), collected = collectedHere(), again = againHere(), found = answers(p);
  if (collected && !found.broken.length) { const problem = settleProblem(p, found, collected); if (problem) found.broken.push(`${problem}.`); }
  if (collected && found.broken.length) found.broken.push("Nothing is settled: the next run collects the batch again.");
  const by = collected ? { run: collected.run, attempt: collected.attempt } : null, { broken } = found;
  if (isProbe(p)) {
    if (!p.file || !found.drafts) throw new Error("The probe's drafts were not recorded, so there is nothing to report");
    const result = probeResult(p, found.drafts, found.reviews, found.running, { dated: stale.dated.length, withdrawn: Object.keys(stale.stale).length }, by, p.config.drafter, broken);
    conclude(result, collected, !broken.length);
    if (result.probe.held.length) process.exitCode = 1;
    return;
  }
  const set = readMemoSet();
  const result = await assemble({ ...found, plan: p, stale, saved: set.memos, config: p.config, savedOn: clock().toISOString().slice(0, 10), collected: by, again });
  // Only the rewritten set is written; the historical set never changes.
  if (result.decision === "publish") writeFileSync(REWRITTEN_MEMOS, writeRewritten(set.historical, set.rewritten, result.records));
  conclude(result, collected, !broken.length);
  if (result.reading) {
    const text = readingText(result, env.GITHUB_RUN_ID ?? "0");
    writeFileSync(file(HELD_MEMOS), text);
    // GitHub shows at most 1 MiB of a step's summary, and none of a longer one.
    summary(Buffer.byteLength(text) < 900_000 ? text : `**${result.reading.length} memos are held for reading.** They are too long for this page: read ${HELD_MEMOS} in this run's artifact ${resultArtifact(env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1")}.`);
  }
  if (result.held.length || (result.decision !== "publish" && result.counts.attempted > 0 && !found.running)) process.exitCode = 1;
}

/** After assemble said publish and the finished set failed memos:check, the site build or its own patch: the run is held whole, and its record says so. */
async function holdStep() {
  const saved = read<LaneResult & { seal?: Seal; base?: unknown; run?: unknown }>("result.json"), problem = sealProblem(saved, planRoot(self()));
  if (problem) throw new Error(`The saved result.json ${problem}`);
  const { seal, base, run, ...result } = saved;
  void [seal, base, run];
  conclude(holdResult(result, loadPlan() as Plan, env.CHECK_STEP === "success" ? "The proposal's patch was refused, so nothing is proposed." : "The finished set failed memos:check or the site build, so nothing is proposed. The step's log names the memo; the rest can be proposed without it (docs/memos.md, \"Leaving a memo out\")."), collectedHere(), true);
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
 * ran has recorded its spend; one that ran and recorded nothing leaves the reserve standing.
 */
async function ledgerStep(kind: string) {
  const run = env.GITHUB_RUN_ID ?? "0", attempt = env.GITHUB_RUN_ATTEMPT ?? "1";
  const listed = (name: string | undefined) => Boolean(name) && listAll<ApiArtifact>(`repos/${repo()}/actions/runs/${run}/artifacts`, "artifacts")
    .some((artifact) => artifact.name === name && artifact.workflow_run?.id === Number(run));
  if (existsSync(file("collected.json")) || existsSync(file("again.json"))) {
    // What this run holds is another run's: its own record says what it cost, and it is never this run's reserve or bill.
    if (kind !== "actual") throw new Error("This run finishes another run's work, so it spends nothing of its own");
    summary("Actual spend not recorded: this run holds another run's records. Any reserve of its own stays counted for the month.");
    return;
  }
  const p = loadPlan();
  if (p.decision !== "go") return;
  if (kind === "confirm") {
    paidPlan("spending");
    if (!listed(read<{ name?: string }>("reserve.json").name)) throw new Error("This run's reserve is not listed in the ledger; nothing is called");
    // The plan may have been given an old listing, whole in itself. Read again, it must hold this run's own reserve, and with it the month must still fit its cap.
    const again = ledger(p.month), me = self(), { dollars, monthCap } = p.allowance!;
    if ("error" in again) throw new Error(`The month's ledger cannot be read again (${again.error}); nothing is called`);
    if (!again.entries.some((e) => e.run === me.run && e.attempt === me.attempt && e.cents >= upCents(dollars))) throw new Error("The month's ledger does not count this run's reserve yet; nothing is called");
    if (again.dollars > monthCap + 1e-6) throw new Error(`With this run's reserve the month comes to ${money(again.dollars)}, above the month cap of ${money(monthCap)}; nothing is called`);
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
  // Totals are added up from each request's own cost, never read.
  drafts = drafts && recounted(drafts);
  reviews = reviews && recounted(reviews);
  const base = { ...(isProbe(p) ? { probe: true } : {}), month: p.month, run, attempt, reviewer: { model: p.config.reviewer.model, effort: p.config.reviewer.effort } };
  if (running && drafts) {
    // The batch is still running: its reviews count at their ceilings until a later run collects it and settles.
    const held = running.requests.reduce((sum, r) => sum + r.ceiling, 0), total = drafts.spent + held;
    write("actual.json", { ...base, kind: "pending", drafts: drafts.spent, reviews: held, total, batch: running.batch,
      usage: { drafts: drafts.usage, reviews: null }, unknown: { drafts: drafts.unknown, reviews: { requests: running.requests.length, dollars: held } } });
    output("actual", ledgerName(p.month, run, attempt, "pending", upCents(total), running.batch));
    output("pending", "true");
    return;
  }
  if ((ran("draft") && !drafts) || (ran("review") && !reviews)) {
    summary("Actual spend not recorded: a paid step ran and left no record of what it spent. This run's full allowance stays counted for the month.");
    return;
  }
  const total = (drafts?.spent ?? 0) + (reviews?.spent ?? 0);
  // Requests of unknown billing (counted at their ceilings) may still bill after the run: the ledger keeps them in the
  // next month too for a day, as it does a pending batch.
  const outcome = (drafts?.unknown.requests ?? 0) + (reviews?.unknown.requests ?? 0) > 0 ? "unknown" : "actual";
  write("actual.json", { ...base, kind: outcome, drafts: drafts?.spent ?? 0, reviews: reviews?.spent ?? 0, total,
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
    write("guard-stop.json", { reason });
    summary(`**Memo lane: no further calls.** ${reason}.`);
  }
}

async function statusStep() {
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  const month = monthOf(clock());
  let runs: ListedRun[] | null = null;
  try { runs = ledgerRuns(month); } catch { runs = null; }
  const spend = runs ? ledger(month, undefined, () => runs!) : { error: UNLISTED };
  const { found, note } = runs ? newestResult(runs, false) : { found: null, note: "This workflow's runs could not be read, so the last run's record is not shown." };
  // A probe leaves no history: then it is the last run of the lane's own that says who waits and what the reviewer scored.
  const last = found?.result ?? null, lane = found && !last?.probe ? found : runs ? newestResult(runs, true).found : null;
  // The keys are the newest run's, whether or not it went on to call anything.
  const newest = runs ? resultsOf(runs)[0] : undefined, folder = newest && (newest.artifact === (found && resultArtifact(found.ref.run, found.ref.attempt)) ? found!.folder : download(newest.run, newest.artifact));
  const keys = folder ? readChecked(folder, "plan.json", PlanKeys)?.keys ?? null : null;
  let pending: StatusInput["pending"] = [], unread: StatusInput["unread"] = [];
  try {
    pending = pendingBatches(runs ?? []).map(({ run, created }) => ({ run, created, late: waited(created).late }));
    // Each settle's own record says whether its reviews were read. Where it cannot be downloaded, one at the very amount its run counted is named too.
    unread = settlements(runs ?? []).flatMap((s) => {
      const into = download(s.by, s.name), saved = into ? readChecked(into, "settle.json", SettleRecord) : null, own = recordsOf(runs!.find((x) => x.id === s.run) ?? { id: 0, attempts: 0, created: "", lane: [], artifacts: [] }, s.attempt);
      const lost = saved ? saved.unread : s.cents === (own.pending ?? own.reserve);
      return lost ? [{ run: s.run, by: s.by, cents: s.cents, note: saved?.note ?? "its settle record cannot be read, and it is at the most the batch could have cost" }] : [];
    });
  } catch { /* The ledger's own error above says why. */ }
  let config: LaneConfig | null = null;
  try { config = laneConfig(env); } catch { config = null; }
  const register = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8")) as FilingRegister;
  const briefs = JSON.parse(readFileSync(BRIEFS, "utf8")) as Record<string, { reviewDigest?: string; dated?: unknown }>;
  const current = Object.values(briefs).filter((b) => b.reviewDigest && !b.dated).length;
  // The round as the next plan will count it: without answers to test faults that were since replaced.
  const saved = savedFile(env.MEMO_FAULTS_FILE || FAULTS_FILE, "test faults"), told = (lane?.sealed && lane.result.history) || null;
  const history = told && config && "value" in saved && !faultFileProblem(saved.value, config) ? { ...told, score: carried(saved.value as FaultFile, told.score) } : told;
  const text = statusReport({ stale, register, ledger: spend, last: last as LaneResult | null, history, config, current, month, keys,
    lastNote: note ?? (found && !found.sealed ? `Run ${found.ref.run}'s record was saved before records carried a seal.` : null), pending, unread });
  writeFileSync(file("status.md"), text);
  summary(text);
}

/**
 * What a run's saved answers come to under the checks as they are now, offline: `replay <folder>`, the folder holding a
 * memo-result artifact's plan.json, drafts.json and reviews.json (this run's folder when none is given). Calls nothing.
 */
async function replayStep(folder?: string) {
  const saved = <T>(name: string) => JSON.parse(readFileSync(join(folder || dir, name), "utf8")) as T;
  const p = saved<SavedPlan>("plan.json");
  if (!p.file) throw new Error("this run made no calls, so there is nothing to replay");
  console.log(replaySummary(p, saved<DraftState>("drafts.json"), existsSync(join(folder || dir, "reviews.json")) ? saved<ReviewState>("reviews.json") : null, p.config.drafter, p.config.pilot));
}

const steps: Record<string, (arg?: string) => Promise<void>> = {
  collect: (part) => (part === "find" ? collectFindStep() : part === "read" ? collectReadStep() : Promise.reject(new Error("Unknown collect part"))), exclude: () => againStep(false), clear: () => againStep(true), plan: planStep, guard: guardStep, draft: draftStep, review: reviewStep, assemble: assembleStep, patch: patchStep, hold: holdStep, ledger: (kind) => ledgerStep(kind ?? ""), status: statusStep,
  replay: replayStep,
};
const [step, arg] = process.argv.slice(2);
if (!step || !steps[step]) {
  console.error("Usage: run.ts collect find|collect read|exclude|clear|plan|ledger confirm|guard|draft|review|assemble|patch|hold|ledger actual|status|replay [folder]");
  process.exit(2);
}
if (step !== "replay") mkdirSync(dir, { recursive: true });
// The package is CommonJS to tsx, so no top-level await. Only the error's message is printed: never a request or header.
steps[step]!(arg).catch((error: unknown) => {
  console.error(`Memo lane ${step} failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
});
