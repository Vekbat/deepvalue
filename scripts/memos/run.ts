// =============================================================================
// MEMO LANE: THE STEPS OF .github/workflows/memos.yml
//   run.ts plan        no keys: decide, plant, reserve the allowance
//   run.ts draft       ANTHROPIC_API_KEY only
//   run.ts review      OPENAI_API_KEY only
//   run.ts assemble    no keys: edits, checks, gates; writes the new memos
//   run.ts patch       no keys: the proposal patch, checked (scripts/memos/allowed.mjs)
//   run.ts ledger      no keys: the name of this run's reserve or actual spend artifact
//   run.ts status      no keys: the weekly status report
// Every step writes its state under MEMO_LANE_DIR (default $RUNNER_TEMP/memo-lane, or the system temp folder)
// and a plain summary to the job summary. No key is ever printed.
// Run with: node --conditions=react-server --import tsx scripts/memos/run.ts <step>
// =============================================================================

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FilingRegister } from "../../src/data/universe/filingHolds";
import { readMemoBasis } from "../../src/workspace/memoBasis";
import { monthOf, monthToDate, ledgerName, upCents, type ArtifactEntry } from "./budget";
import { laneConfig, type LaneConfig } from "./config";
import { assemble, draft, plan, review, writeMemoSet, type DraftState, type LaneResult, type Plan, type ReviewState, type SavedRecord, type StaleList } from "./lane";
import { batchDrafter, batchFailure, sdkBatches } from "./providers/anthropic";
import { responsesReviewer } from "./providers/openai";
import { BRIEFS, MEMO_SET, checkBriefs, checkMemoSet, checkPaths } from "./allowed.mjs";
import { resultSummary, statusReport } from "./status";

const env = process.env;
const dir = env.MEMO_LANE_DIR || join(env.RUNNER_TEMP || tmpdir(), "memo-lane");
mkdirSync(dir, { recursive: true });
const file = (name: string) => join(dir, name);
const read = <T>(name: string): T => JSON.parse(readFileSync(file(name), "utf8")) as T;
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
/** GitHub's API through the gh CLI, authenticated by GH_TOKEN from the job (read access only, except in the status job). */
const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, maxBuffer: 64e6 });

function savedSet(): { saved: Record<string, SavedRecord>; names: Record<string, string> } {
  const saved = JSON.parse(readFileSync(MEMO_SET, "utf8")) as Record<string, SavedRecord>;
  const basis = readMemoBasis().issuers;
  const names: Record<string, string> = {};
  for (const [ticker, record] of Object.entries(saved)) {
    const company = record.basis?.company ?? basis[ticker]?.company;
    if (company) names[ticker] = company;
  }
  return { saved, names };
}

/** Every artifact name in the repository, for the ledger. Throws if the list cannot be read: then nothing is spent. */
function artifactNames(): ArtifactEntry[] {
  const lines = gh("api", "--paginate", `repos/${repo()}/actions/artifacts?per_page=100`, "--jq", ".artifacts[] | {name, expired}");
  return lines.split("\n").filter(Boolean).map((line) => JSON.parse(line) as ArtifactEntry);
}

function openProposal(): string | null {
  const lines = gh("api", "--paginate", `repos/${repo()}/pulls?state=open&per_page=100`, "--jq",
    '.[] | select(.head.ref | startswith("memos/")) | select(.user.login == "github-actions[bot]") | .html_url');
  return lines.split("\n").find(Boolean) ?? null;
}

const stateOf = <T>(name: string): T | null => (existsSync(file(name)) ? read<T>(name) : null);

async function planStep() {
  let config: LaneConfig;
  try {
    config = laneConfig(env);
  } catch (error) {
    summary(`**Memo lane: no calls.** ${(error as Error).message}.`);
    output("go", "false");
    process.exitCode = 1;
    return;
  }
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  const { saved, names } = savedSet();
  const keys = { anthropic: env.HAS_ANTHROPIC_KEY === "true", openai: env.HAS_OPENAI_KEY === "true" };
  const month = monthOf(new Date());
  // The ledger and the open proposals are read only when the lane could otherwise spend.
  const ready = config.enabled && keys.anthropic && keys.openai && Object.keys(stale.rewrite).length > 0 && config.reviewer.price !== null;
  let spent: number | null | undefined;
  let open: string | null = null;
  if (ready) {
    try { spent = monthToDate(artifactNames(), month).dollars; } catch { spent = null; }
    try { open = openProposal(); } catch { open = "the list of open pull requests could not be read"; }
  }
  const seed = `${env.GITHUB_RUN_ID ?? "local"}-${env.GITHUB_RUN_ATTEMPT ?? "1"}`;
  const result = plan({ config, stale, saved, names, keys, monthToDate: spent, openProposal: open, seed, month });
  write("plan.json", { ...result, config, keys });
  write("stale.json", stale);
  const lines = [
    `**Memo lane plan: ${result.decision === "go" ? "calling the models" : "no calls"}.**`,
    ...result.reasons,
    `Withdrawn memos: ${Object.keys(stale.stale).length}. Dated and still shown: ${stale.dated.length}.`,
  ];
  if (result.decision === "go") {
    lines.push(`Attempting ${result.jobs.length} memo(s) and 3 planted faults. The most the first attempts could cost: ${money(result.ceiling)}. This run may spend up to ${money(result.allowance!.dollars)} (run cap ${money(config.runCap)}, month cap ${money(config.monthCap)}, spent this month ${money(result.allowance!.monthToDate)}).`);
  }
  if (result.deferred.length) lines.push(`Not attempted: ${result.deferred.map((d) => `${d.ticker} (${d.reason})`).join(", ")}.`);
  summary(lines.join("\n\n"));
  output("go", result.decision === "go" ? "true" : "false");
  if (result.decision === "go") {
    const cents = upCents(result.allowance!.dollars);
    write("reserve.json", { month, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, allowance: result.allowance, ceiling: result.ceiling });
    output("reserve", ledgerName(month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", "reserve", cents));
  }
}

const loadPlan = () => read<Plan & { config: LaneConfig }>("plan.json");

async function draftStep() {
  const p = loadPlan();
  if (p.decision !== "go") throw new Error("The plan made no calls; drafting is not allowed");
  if (!env.ANTHROPIC_API_KEY?.trim()) throw new Error("ANTHROPIC_API_KEY is missing in the draft step");
  const stale = read<StaleList>("stale.json");
  const deadline = new Date(Date.now() + p.config.batchDeadlineMinutes * 60_000);
  const state = await draft(p, stale.rewrite, p.config, batchDrafter(sdkBatches(), p.config.drafter), { deadline, classify: batchFailure });
  write("drafts.json", state);
  const drafted = state.records.filter((r) => r.status === "drafted").length;
  const redrafted = state.records.filter((r) => r.attempts.length > 1).length;
  summary(`**Drafts:** ${drafted} of ${state.records.length} passed the code checks (${redrafted} redrafted once). Cost ${money(state.spent)} from the API's usage${unknownNote(state.unknown)}.`);
}

async function reviewStep() {
  const p = loadPlan();
  if (p.decision !== "go") throw new Error("The plan made no calls; reviewing is not allowed");
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error("OPENAI_API_KEY is missing in the review step");
  const stale = read<StaleList>("stale.json");
  const drafts = read<DraftState>("drafts.json");
  const deadline = new Date(Date.now() + p.config.reviewDeadlineMinutes * 60_000);
  const state = await review(p, drafts, stale.rewrite, p.config, responsesReviewer(p.config.reviewer, key), { deadline });
  write("reviews.json", state);
  const verdicts = state.records.filter((r) => !r.planted && r.verdict).map((r) => r.verdict!.verdict);
  summary(`**Review:** ${verdicts.filter((v) => v === "approve").length} approved, ${verdicts.filter((v) => v === "edits").length} with edits, ${verdicts.filter((v) => v === "reject").length} rejected. Cost ${money(state.spent)} from the API's usage${unknownNote(state.unknown)}.${state.note ? " " + state.note : ""}`);
}

async function assembleStep() {
  const p = loadPlan();
  const stale = read<StaleList>("stale.json");
  const empty = { schema: 1 as const, records: [], spent: 0, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 }, unknown: { requests: 0, dollars: 0 } };
  const drafts = stateOf<DraftState>("drafts.json") ?? empty;
  const reviews = stateOf<ReviewState>("reviews.json") ?? empty;
  const { saved } = savedSet();
  const result = await assemble({ plan: p, drafts, reviews, stale, saved, config: p.config, savedOn: new Date().toISOString().slice(0, 10) });
  write("result.json", { ...result, base: env.GITHUB_SHA ?? null, run: env.GITHUB_RUN_ID ?? null });
  if (result.decision === "publish") writeFileSync(MEMO_SET, writeMemoSet(saved, result.records));
  summary(resultSummary(result));
  output("publish", result.decision === "publish" ? "true" : "false");
  // A planted fault getting through, or too many failures, stops the run red so the owner hears of it.
  if (p.decision === "go" && result.decision !== "publish" && result.counts.attempted > 0) process.exitCode = 1;
}

/** After memos:refresh and memos:check: the patch, checked as the proposal job will check it, and what binds it. */
async function patchStep() {
  const result = read<LaneResult>("result.json");
  if (result.decision !== "publish") throw new Error("Nothing to propose");
  const rewritten = result.memos.filter((m) => m.outcome === "rewritten").map((m) => m.ticker);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64e6 });
  checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"));
  const memoSet = readFileSync(MEMO_SET, "utf8");
  checkMemoSet(git("show", `HEAD:${MEMO_SET}`), memoSet, rewritten);
  checkBriefs(git("show", `HEAD:${BRIEFS}`), readFileSync(BRIEFS, "utf8"), memoSet, rewritten);
  const patch = git("diff", "--binary", "--full-index", "HEAD", "--", MEMO_SET, BRIEFS);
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
  summary(`Proposal patch checked: ${rewritten.length} memo(s) in ${MEMO_SET} and ${BRIEFS} only. Tree ${tree}.`);
}

/** The ledger artifact's name: the reserve before the first call, or the actual spend once every step that ran has recorded it. */
async function ledgerStep(kind: string) {
  const p = loadPlan();
  if (p.decision !== "go") return;
  const run = env.GITHUB_RUN_ID ?? "0", attempt = env.GITHUB_RUN_ATTEMPT ?? "1";
  if (kind !== "actual") throw new Error("Unknown ledger kind");
  const drafts = stateOf<DraftState>("drafts.json");
  const reviews = stateOf<ReviewState>("reviews.json");
  // A step that stopped without recording its spend leaves the reserve standing for the month.
  if (!drafts || !reviews) {
    summary("Actual spend not recorded: a paid step did not finish. This run's full allowance stays counted for the month.");
    return;
  }
  const total = drafts.spent + reviews.spent;
  write("actual.json", { month: p.month, run, attempt, drafts: drafts.spent, reviews: reviews.spent, total, usage: { drafts: drafts.usage, reviews: reviews.usage } });
  output("actual", ledgerName(p.month, run, attempt, "actual", upCents(total)));
}

async function statusStep() {
  const stale = JSON.parse(readFileSync(env.STALE_FILE || file("stale.json"), "utf8")) as StaleList;
  let artifacts: ArtifactEntry[] | null = null;
  try { artifacts = artifactNames(); } catch { artifacts = null; }
  // The latest lane run's files (memo-result-* artifact): its result, and its plan for which keys it found.
  const lastFile = (name: string) => (env.LAST_DIR && existsSync(join(env.LAST_DIR, name)) ? JSON.parse(readFileSync(join(env.LAST_DIR, name), "utf8")) : null);
  const last = lastFile("result.json") as LaneResult | null;
  const lastPlan = lastFile("plan.json") as { keys?: { anthropic: boolean; openai: boolean } } | null;
  let config: LaneConfig | null = null;
  try { config = laneConfig(env); } catch { config = null; }
  const register = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8")) as FilingRegister;
  const briefs = JSON.parse(readFileSync(BRIEFS, "utf8")) as Record<string, { reviewDigest?: string; dated?: unknown }>;
  const current = Object.values(briefs).filter((b) => b.reviewDigest && !b.dated).length;
  const text = statusReport({ stale, register, artifacts, last, config, current, month: monthOf(new Date()),
    keys: lastPlan?.keys ?? null });
  writeFileSync(file("status.md"), text);
  summary(text);
}

const steps: Record<string, (arg?: string) => Promise<void>> = {
  plan: planStep, draft: draftStep, review: reviewStep, assemble: assembleStep, patch: patchStep, ledger: (kind) => ledgerStep(kind ?? ""), status: statusStep,
};
const [step, arg] = process.argv.slice(2);
if (!step || !steps[step]) {
  console.error("Usage: run.ts plan|draft|review|assemble|patch|ledger actual|status");
  process.exit(2);
}
// The package is CommonJS to tsx, so no top-level await. Only the error's message is printed: never a request or header.
steps[step]!(arg).catch((error: unknown) => {
  console.error(`Memo lane ${step} failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
});
