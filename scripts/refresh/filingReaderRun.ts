// =============================================================================
// THE AI FILING READER: THE PAID STEPS OF .github/workflows/refresh.yml (collect job)
//   filingReaderRun.ts plan     GH_TOKEN, no key: whether to read, this run's allowance, the reserve's name
//   filingReaderRun.ts confirm  GH_TOKEN, no key: the reserve is listed under this run before any call
//   filingReaderRun.ts read     ANTHROPIC_API_KEY only: the reads, through Message Batches
//   filingReaderRun.ts actual   no key: the name of this run's actual-spend record
// The reads are decided in the stage, offline (filingReader.ts decide), never here. The spend guard is the memo
// lane's: its ledger (scripts/memos/ledger.ts) under its own prefix, read from this workflow's runs, and its caps
// (scripts/memos/budget.ts): $12 a run, $60 a month, reserved whole before the first call. A read is sent only when
// its ceiling, the most it could cost, fits what is left. Every step ends green and writes reads.json, so a step that
// cannot read leaves each filing withheld (to be read again next week) and never stops the release. Nothing here
// prints a key or a request. State lives under FILING_READER_DIR (default $RUNNER_TEMP/filing-reader).
// Run with: node --conditions=react-server --import tsx scripts/refresh/filingReaderRun.ts <step>
// =============================================================================

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { digest } from "../../src/data/contentDigest";
import { affordable, allowance as allowanceOf, NO_USAGE, upCents, type Allowance } from "../memos/budget";
import { ledgerName, LedgerError, monthOf, readLedger, windowStart, type LaneJob, type LedgerRun, type LedgerSpec } from "../memos/ledger";
import { batchFailure, runBatch, sdkBatches, type BatchClient, type BatchOptions } from "../memos/providers/anthropic";
import type { Outcome } from "../memos/providers/types";
import { enterpriseValue, FIRST_READ, type FilingPacket, MONTH_CAP, prepare, RawRead, readCeiling, readCost, ReaderReads, ReaderRequests, readerRequest, RUN_CAP,
  screen, SECOND_READ, secondReadFor, type EvTrace, type Prepared, type ReadModel, type SavedComparables, type Skipped } from "./filingReader";
import { filingAI } from "./policy";

/** The step of the collect job that calls the API, as the ledger knows it. */
export const READ_STEP = "Read filings (Anthropic Batches)";
export const FILING_LEDGER: LedgerSpec = { prefix: "filing-ledger", job: "collect", paidSteps: [READ_STEP] };
const WORKFLOW = ".github/workflows/refresh.yml";
/**
 * First reads may take this share of the allowance by ceiling; the rest stays for the second reads they lead to. A
 * second read follows only a first read that answered, whose cost is then known and usually well under its ceiling, so
 * what is left after the first batch is normally far more than this tenth.
 */
export const FIRST_SHARE = 0.9;
/**
 * Minutes from the read step's start: the first batch is cancelled at 35 and the second at 65, each then given 5 to
 * end; a second batch is not sent with less than 10 left. The step's own limit is 80 (refresh.yml).
 */
export const DEADLINES = { first: 35, second: 65, minimumToSend: 10, graceMinutes: 5 } as const;

const env = process.env;
const clock = () => new Date();
const dir = env.FILING_READER_DIR || join(env.RUNNER_TEMP || tmpdir(), "filing-reader");
const file = (name: string) => join(dir, name);
const write = (name: string, value: unknown) => writeFileSync(file(name), JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
const summary = (text: string) => (env.GITHUB_STEP_SUMMARY ? appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n\n") : console.log(text));
const output = (key: string, value: string) => (env.GITHUB_OUTPUT ? appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`) : console.log(`${key}=${value}`));
const money = (dollars: number) => "$" + dollars.toFixed(2);

// --- The reads ----------------------------------------------------------------------------------------------------------

type Planned = { packet: FilingPacket; ev: EvTrace; prepared: Prepared; request: ReturnType<typeof readerRequest>; ceiling: number };
export interface ReadOptions {
  now: () => Date; first: Date; second: Date; minimumToSendMs: number; batch?: BatchOptions;
  /** The run and attempt sending the reads, in every custom_id, and the month whose allowance they are reserved under. */
  run: string; attempt: string; month: string;
}
/** What readFilings reads: this week's requests, or any 8-K's documents (the backtest's `--all`). */
export type ReadInput = { session: string; retry: readonly string[]; packets: readonly FilingPacket[] };
const MESSAGES: Partial<Record<string, string>> = {
  refused: "The model declined to read this filing", truncated: "The read was cut off at its output limit", invalid: "The answer was not JSON",
};

/**
 * Every read of one run: first reads for every filing with documents, oldest filing first, as many as fit in the first
 * share of the allowance by ceiling; then a second read for each filing whose first read passed its checks and left a
 * material amount the scan found unlisted, pending, another kind of figure or of no effect (filingReader.ts
 * secondReadFor), as many as fit in what is left. A filing the scan withholds on its own is not read. Right before each
 * batch the month must still be the one its allowance was reserved in, with time left to finish. A batch that
 * cannot be created, or does not end by its deadline, fails its reads; a read whose billing is unknown counts at its
 * ceiling. Never throws for a batch's failure. The reads are recorded as the API returned them; the stage decides.
 */
export async function readFilings(requests: ReadInput, comparables: SavedComparables, allowance: number, batches: BatchClient,
  options: ReadOptions): Promise<ReaderReads> {
  const reads: RawRead[] = [];
  const skipped: Skipped[] = [];
  const spend = { dollars: 0, unknown: { requests: 0, dollars: 0 } };
  const evs = new Map<string, EvTrace>();
  const evFor = (ticker: string) => evs.get(ticker) ?? evs.set(ticker, enterpriseValue(ticker, comparables)).get(ticker)!;
  const carried = new Set(requests.retry);
  const sender = { run: options.run, attempt: options.attempt };
  // A filing the code's own scan withholds (an amount in another currency, no enterprise value) is decided without a read.
  const planned: Planned[] = requests.packets.filter(p => !p.missing && !screen(prepare(p), evFor(p.ticker)).withhold)
    .sort((a, b) => Number(carried.has(b.symbol + "/" + b.event.accession)) - Number(carried.has(a.symbol + "/" + a.event.accession)) ||
      a.event.filed.localeCompare(b.event.filed) || a.eventDigest.localeCompare(b.eventDigest))
    .map(packet => {
      const ev = evFor(packet.ticker), prepared = prepare(packet), request = readerRequest(packet, ev, prepared, FIRST_READ, [], sender);
      return { packet, ev, prepared, request, ceiling: readCeiling(request, FIRST_READ) };
    });
  const skip = (items: readonly Planned[], read: ReadModel, reason: string) =>
    items.forEach(p => skipped.push({ pass: read.pass, eventDigest: p.packet.eventDigest, reason }));

  /** Checked right before each batch is sent: the month its allowance was reserved in, and time to finish. */
  const blocked = (deadline: Date) => monthOf(options.now()) !== options.month
    ? "the month changed after this run's allowance was reserved under " + options.month
    : deadline.getTime() - options.now().getTime() < options.minimumToSendMs ? "too little time was left in the job to send this read" : null;
  const send = async (items: readonly Planned[], read: ReadModel, deadline: Date) => {
    const answered = new Map<string, RawRead>();
    const reason = blocked(deadline);
    if (reason) { skip(items, read, reason); return answered; }
    let outcomes: Outcome[];
    try {
      outcomes = await runBatch(batches, items.map(i => i.request as Anthropic.Messages.BatchCreateParams.Request), deadline,
        { ...options.batch, strict: { model: read.model } }, "filing reader");
    } catch (error) {
      const failure = batchFailure(error);
      outcomes = items.map(i => ({ id: i.request.custom_id, ok: false, kind: failure.kind, message: failure.message, usage: failure.billing === "unknown" ? null : NO_USAGE }));
    }
    const byId = new Map(outcomes.map(o => [o.id, o]));
    for (const item of items) {
      const outcome = byId.get(item.request.custom_id) ?? { id: item.request.custom_id, ok: false as const, kind: "timeout" as const,
        message: "No result was read for this request", usage: null };
      if (outcome.usage === null) { spend.unknown.requests++; spend.unknown.dollars += item.ceiling; }
      else spend.dollars += readCost(read, outcome.usage);
      const raw = RawRead.parse({ pass: read.pass, eventDigest: item.packet.eventDigest, model: read.model, effort: read.effort,
        requestDigest: digest(item.request.params), customId: item.request.custom_id, ceiling: item.ceiling,
        outcome: outcome.ok ? { ok: true, value: outcome.value } : { ok: false, kind: outcome.kind, message: (MESSAGES[outcome.kind] ?? outcome.message).slice(0, 300) },
        usage: outcome.usage === null ? null : { inputTokens: outcome.usage.inputTokens, outputTokens: outcome.usage.outputTokens,
          cachedInputTokens: outcome.usage.cachedInputTokens, cacheWriteTokens: outcome.usage.cacheWriteTokens } });
      reads.push(raw);
      answered.set(item.packet.eventDigest, raw);
    }
    return answered;
  };
  const left = () => allowance - spend.dollars - spend.unknown.dollars;

  const n = affordable(planned.map(p => p.ceiling), 0, allowance * FIRST_SHARE);
  skip(planned.slice(n), FIRST_READ, "this run's allowance (" + money(allowance) + ") does not cover this read by its ceiling");
  const first = n ? await send(planned.slice(0, n), FIRST_READ, options.first) : new Map<string, RawRead>();

  const seconds: Planned[] = planned.slice(0, n).flatMap(p => {
    const followUp = secondReadFor(p.packet, p.ev, p.prepared, first.get(p.packet.eventDigest));
    if (!followUp.length) return [];
    const request = readerRequest(p.packet, p.ev, p.prepared, SECOND_READ, followUp, sender);
    return [{ ...p, request, ceiling: readCeiling(request, SECOND_READ) }];
  });
  if (seconds.length) {
    const m = affordable(seconds.map(p => p.ceiling), 0, left());
    skip(seconds.slice(m), SECOND_READ, "what is left of this run's allowance does not cover this read by its ceiling");
    if (m) await send(seconds.slice(0, m), SECOND_READ, options.second);
  }
  return ReaderReads.parse({ schema: 1, session: requests.session, reads, skipped, spend });
}

/** Every filing with documents skipped on the first pass for one reason: what the stage sees when nothing was called. */
export const nothingRead = (requests: ReadInput, reason: string): ReaderReads => ReaderReads.parse({ schema: 1, session: requests.session, reads: [],
  skipped: requests.packets.filter(p => !p.missing).map(p => ({ pass: "first", eventDigest: p.eventDigest, reason: reason.slice(0, 300) })),
  spend: { dollars: 0, unknown: { requests: 0, dollars: 0 } } });

// --- GitHub: this workflow's runs, for the ledger --------------------------------------------------------------------

const repo = () => {
  const name = env.GITHUB_REPOSITORY ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new LedgerError("GITHUB_REPOSITORY is not set");
  return name;
};
const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, maxBuffer: 64e6 });
/** Every item of a GitHub listing, page by page; throws unless the pages hold exactly the total the API reports. */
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
interface ApiRun { id: number; run_attempt: number; path: string; created_at: string; repository?: { full_name?: string } }
interface ApiJob { name: string; run_attempt: number; status: string; conclusion: string | null; started_at: string | null; completed_at: string | null;
  steps?: { name: string; status: string; conclusion: string | null }[] }
interface ApiArtifact { id: number; name: string; workflow_run?: { id?: number } | null }

/** The refresh workflow's runs that can count in `month`, each with its collect jobs and the artifacts listed under it. */
function ledgerRuns(month: string): LedgerRun[] {
  const since = encodeURIComponent(">=" + windowStart(month));
  return listAll<ApiRun>(`repos/${repo()}/actions/workflows/refresh.yml/runs?created=${since}`, "workflow_runs").map(run => {
    if (!run.path?.startsWith(WORKFLOW) || run.repository?.full_name !== repo()) throw new LedgerError(`Run ${run.id} is not this repository's refresh`);
    const jobs: LaneJob[] = listAll<ApiJob & { id: number }>(`repos/${repo()}/actions/runs/${run.id}/jobs?filter=all`, "jobs")
      .filter(job => job.name === FILING_LEDGER.job).map(job => ({ attempt: job.run_attempt, status: job.status, conclusion: job.conclusion,
        started: job.started_at, completed: job.completed_at, steps: (job.steps ?? []).map(s => ({ name: s.name, status: s.status, conclusion: s.conclusion })) }));
    const artifacts = listAll<ApiArtifact>(`repos/${repo()}/actions/runs/${run.id}/artifacts`, "artifacts").filter(a => a.workflow_run?.id === run.id);
    return { id: run.id, attempts: run.run_attempt, created: run.created_at, lane: jobs, artifacts: artifacts.map(a => a.name) };
  });
}
const self = () => ({ run: Number(env.GITHUB_RUN_ID ?? 0), attempt: Number(env.GITHUB_RUN_ATTEMPT ?? 1) });

// --- The steps -------------------------------------------------------------------------------------------------------------

interface Plan { go: boolean; reason: string; session: string | null; month: string; allowance: Allowance | null; reserve: string | null; filings: number }
function readRequests(): ReaderRequests | null {
  try {
    return ReaderRequests.parse(JSON.parse(readFileSync(file("requests.json"), "utf8")));
  } catch {
    return null;
  }
}
function readPlan(): Plan | null {
  try { return JSON.parse(readFileSync(file("plan.json"), "utf8")) as Plan; } catch { return null; }
}

async function planStep() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const requests = readRequests();
  const policy = filingAI(env);
  const month = monthOf(clock());
  const filings = requests?.packets.filter(p => !p.missing).length ?? 0;
  let reason: string | null = !requests ? "the SEC step recorded no filings to read"
    : !requests.enabled ? "the filing reader is off (" + requests.reason + ")"
    : !policy.on ? "the filing reader is off (" + policy.reason + ")"
    : !filings ? "no filing this week has documents to read"
    : env.HAS_ANTHROPIC_KEY !== "true" ? "ANTHROPIC_API_KEY is not set in the filing-ai environment"
    : null;
  let allowance: Allowance | null = null;
  if (!reason) {
    try {
      const ledger = readLedger(ledgerRuns(month), month, clock(), self(), FILING_LEDGER);
      allowance = allowanceOf(RUN_CAP, MONTH_CAP, ledger.dollars);
      if (allowance.dollars < 0.01) reason = "the month's cap (" + money(MONTH_CAP) + ") is spent: " + money(ledger.dollars) + " so far";
    } catch (error) {
      reason = "the month's spend could not be read (" + (error instanceof LedgerError ? error.message : "GitHub's listings could not be read") + ")";
    }
  }
  const go = reason === null;
  const reserve = go ? ledgerName(month, env.GITHUB_RUN_ID ?? "0", env.GITHUB_RUN_ATTEMPT ?? "1", "reserve", upCents(allowance!.dollars), null, FILING_LEDGER) : null;
  const plan: Plan = { go, reason: reason ?? "reading " + filings + " filing(s)", session: requests?.session ?? null, month, allowance, reserve, filings };
  write("plan.json", plan);
  // What the stage sees if nothing below runs: every filing withheld, with the reason.
  if (requests) write("reads.json", nothingRead(requests, go ? "the reserve was not confirmed in the ledger; nothing was called" : "not read: " + reason));
  if (go) {
    write("reserve.json", { name: reserve, month, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, allowance });
    output("go", "true");
    output("reserve", reserve!);
    summary(`**AI filing reader: reading ${filings} filing(s).** This run may spend up to ${money(allowance!.dollars)} (run cap ${money(RUN_CAP)}, month cap ${money(MONTH_CAP)}, spent this month ${money(allowance!.monthToDate)}).`);
  } else {
    output("go", "false");
    summary(`**AI filing reader: no calls.** ${reason!.charAt(0).toUpperCase() + reason!.slice(1)}.${requests?.enabled ? " Every filing it would read is withheld this week and read again next week." : ""}`);
  }
}

async function confirmStep() {
  const plan = readPlan();
  if (!plan?.go || !plan.reserve) return;
  let listed = false;
  try {
    const run = Number(env.GITHUB_RUN_ID);
    listed = listAll<ApiArtifact>(`repos/${repo()}/actions/runs/${run}/artifacts`, "artifacts").some(a => a.name === plan.reserve && a.workflow_run?.id === run);
  } catch {
    listed = false;
  }
  if (listed) output("confirmed", "true");
  else summary("**AI filing reader: no calls.** Its reserve is not listed in the ledger, so nothing is called. Every filing it would read is withheld this week.");
}

async function readStep() {
  const plan = readPlan();
  const requests = readRequests();
  if (!plan?.go || !requests || requests.session !== plan.session || !plan.allowance) return;
  // Written first: if this step stops before it records its reads, the stage withholds every filing.
  write("reads.json", nothingRead(requests, "the read step stopped before it recorded its reads"));
  const policy = filingAI(env);
  if (!policy.on) {
    write("reads.json", nothingRead(requests, "not read: " + policy.reason));
    summary(`**AI filing reader: no calls.** ${policy.reason}.`);
    return;
  }
  if (!env.ANTHROPIC_API_KEY?.trim()) {
    write("reads.json", nothingRead(requests, "not read: ANTHROPIC_API_KEY is missing in the read step"));
    return;
  }
  // From here a call may be made: without reads.done the actual step leaves the whole reserve counted.
  writeFileSync(file("read.started"), clock().toISOString() + "\n");
  const comparables = JSON.parse(readFileSync("src/data/reference/peer-multiples.json", "utf8")) as SavedComparables;
  const start = clock().getTime();
  const at = (minutes: number) => new Date(start + minutes * 60_000);
  const result = await readFilings(requests, comparables, plan.allowance.dollars, sdkBatches(), {
    now: clock, first: at(DEADLINES.first), second: at(DEADLINES.second), minimumToSendMs: DEADLINES.minimumToSend * 60_000,
    batch: { now: clock, cancelGraceMs: DEADLINES.graceMinutes * 60_000 },
    run: env.GITHUB_RUN_ID ?? "0", attempt: env.GITHUB_RUN_ATTEMPT ?? "1", month: plan.month,
  });
  write("reads.json", result);
  writeFileSync(file("reads.done"), clock().toISOString() + "\n");
  const ok = result.reads.filter(r => r.outcome.ok);
  const failed = result.reads.filter(r => !r.outcome.ok).map(r => r.outcome.ok ? "" : r.outcome.kind);
  summary(`**AI filing reader:** ${result.reads.filter(r => r.pass === "first").length} first and ${result.reads.filter(r => r.pass === "second").length} second read(s) sent, ${ok.length} answered${failed.length ? ", " + failed.length + " failed (" + [...new Set(failed)].join(", ") + ")" : ""}, ${result.skipped.length} not sent. Cost ${money(result.spend.dollars)} from the API's usage${result.spend.unknown.requests ? `; ${result.spend.unknown.requests} read(s) of unknown billing, so the run's whole reserve stays counted` : ""}. The stage decides each filing.`);
}

async function actualStep() {
  const plan = readPlan();
  if (!plan?.go || !plan.allowance) return;
  const run = env.GITHUB_RUN_ID ?? "0", attempt = env.GITHUB_RUN_ATTEMPT ?? "1";
  if (existsSync(file("read.started")) && !existsSync(file("reads.done"))) {
    summary("The filing reader's actual spend is not recorded: its read step started and did not finish. This run's full allowance stays counted for the month.");
    return;
  }
  let reads: ReaderReads | null = null;
  try { reads = ReaderReads.parse(JSON.parse(readFileSync(file("reads.json"), "utf8"))); } catch { reads = null; }
  if (existsSync(file("reads.done")) && !reads) {
    summary("The filing reader's reads cannot be read back, so its actual spend is not recorded. This run's full allowance stays counted for the month.");
    return;
  }
  const spend = existsSync(file("reads.done")) && reads ? reads.spend : { dollars: 0, unknown: { requests: 0, dollars: 0 } };
  // A read whose billing is unknown (a batch that did not end, a create that timed out) counts at the whole reserve.
  const kind = spend.unknown.requests > 0 ? "unknown" : "actual";
  const cents = kind === "unknown" ? upCents(plan.allowance.dollars) : upCents(spend.dollars);
  write("actual.json", { kind, month: plan.month, run, attempt, dollars: spend.dollars, unknown: spend.unknown, reserve: plan.allowance.dollars });
  output("actual", ledgerName(plan.month, run, attempt, kind, cents, null, FILING_LEDGER));
}

const steps: Record<string, () => Promise<void>> = { plan: planStep, confirm: confirmStep, read: readStep, actual: actualStep };
const [step] = process.argv.slice(2);
if (process.argv[1]?.endsWith("filingReaderRun.ts")) {
  if (!step || !steps[step]) {
    console.error("Usage: filingReaderRun.ts plan|confirm|read|actual");
    process.exit(2);
  }
  // CommonJS to tsx: no top-level await. Every step ends green: a failure leaves the filings withheld, and only the
  // error's message is printed, never a request, a header or a key.
  steps[step]!().catch((error: unknown) => {
    console.error(`Filing reader ${step} failed: ${error instanceof Error ? error.message.slice(0, 300) : "unknown error"}`);
    summary(`**AI filing reader:** the ${step} step failed. Every filing it would read is withheld this week.`);
  });
}
