// The filing reader's paid steps (scripts/refresh/filingReaderRun.ts): the reads through a fake Message Batches client on
// a fake clock, and the plan, confirm, read and actual steps as refresh.yml runs them, against a fake `gh`. No key, no
// network and no spend: every answer is written here.
import Anthropic from "@anthropic-ai/sdk";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decide, decideAll, enterpriseValue, FIRST_READ, MONTH_CAP, prepare, readCeiling, readCost, ReaderEvidence, readerEvidence, readerRequest, ReaderRequests,
  RUN_CAP, SECOND_READ, secondReadFor, type ReaderPacket, type ReaderReads, type ValidRead,
} from "../../scripts/refresh/filingReader";
import { FILING_LEDGER, FIRST_SHARE, nothingRead, readFilings, READ_STEP } from "../../scripts/refresh/filingReaderRun";
import { ledgerName, readLedger } from "../../scripts/memos/ledger";
import { runBatch, type BatchClient } from "../../scripts/memos/providers/anthropic";
import { answer, COMPARABLES, event, packet, SESSION } from "../helpers/filingReader";
import { sha } from "@/data/contentDigest";
import { EdgarNotFoundError } from "@/data/providers/edgar/client";
import { collectReaderPackets } from "../../scripts/refresh/liveFilings";

type Row = Anthropic.Messages.MessageBatchIndividualResponse;
const START = Date.parse("2026-12-18T23:30:00Z");
const MIN = 60_000;
const EV = enterpriseValue("ADBE", COMPARABLES);

function clock(start = START) {
  let t = start;
  return { now: () => new Date(t), sleep: async (ms: number) => { t += Math.max(ms, 1); }, advance: (ms: number) => { t += ms; } };
}

const NOTES = "On December 15, 2026, the Company completed the issuance of $2 billion aggregate principal amount of 5.25% senior notes due 2036.";
const LOAN = "On December 15, 2026, the Company borrowed $3 billion under a new term loan agreement.";
const BOARD = "On December 15, 2026, the Board of Directors of the Company approved an amendment to the Company's bylaws.";
const filing = (n: number, text: string, filed = "2026-12-15") =>
  packet(text, null, { event: event({ accession: "0000796343-26-0002" + String(n).padStart(2, "0"), filed, period: filed }) });
const requestsOf = (packets: ReaderPacket[], retry: string[] = []) =>
  ReaderRequests.parse({ schema: 1, session: SESSION, enabled: true, reason: "on", retry, packets });
const SENDER = { run: "400", attempt: "1" };
const firstId = (p: ReaderPacket) => readerRequest(p, EV, prepare(p), FIRST_READ, [], SENDER).custom_id;
const ceilingOf = (p: ReaderPacket) => readCeiling(readerRequest(p, EV, prepare(p), FIRST_READ, [], SENDER), FIRST_READ);

const USAGE = { input_tokens: 6000, output_tokens: 1500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
/** An answer as the API returns it, from the model the request asked for (or `model`, when a test says otherwise). */
const message = (model: string, text: string, stop: string = "end_turn", usage: object | null = USAGE) => ({
  id: "msg", type: "message", role: "assistant", model, stop_reason: stop, stop_sequence: null,
  content: [{ type: "text", text, citations: null }], ...usage ? { usage } : {},
}) as unknown as Anthropic.Messages.Message;

type Fate = ValidRead | "refused" | "truncated" | "not-json" | "invalid-request" | "api-error" | "expired" | "canceled" | "missing" | "malformed" |
  { value: ValidRead; model?: string; stop?: string; usage?: object | null };
function row(id: string, fate: Fate, model: string): Row | null {
  const succeeded = (m: Anthropic.Messages.Message): Row => ({ custom_id: id, result: { type: "succeeded", message: m } });
  const errored = (type: string): Row => ({ custom_id: id, result: { type: "errored", error: { type: "error", error: { type, message: "x" } } } } as unknown as Row);
  if (typeof fate === "object" && "value" in fate)
    return succeeded(message(fate.model ?? model, JSON.stringify(fate.value), fate.stop, fate.usage === undefined ? USAGE : fate.usage));
  if (typeof fate === "object") return succeeded(message(model, JSON.stringify(fate)));
  switch (fate) {
    case "refused": return succeeded(message(model, "", "refusal"));
    case "truncated": return succeeded(message(model, "{\"event\":", "max_tokens"));
    case "not-json": return succeeded(message(model, "I read the filing."));
    case "invalid-request": return errored("invalid_request_error");
    case "api-error": return errored("api_error");
    case "expired": return { custom_id: id, result: { type: "expired" } } as Row;
    case "canceled": return { custom_id: id, result: { type: "canceled" } } as Row;
    case "malformed": return { custom_id: id, result: { type: "rewritten" } } as unknown as Row;
    case "missing": return null;
  }
}

/**
 * A Message Batches API that ends each batch `endsAfter` ms after it is created (never, with `never`), answering by fate.
 * `id` renames the batch it creates, `polled` the batch a poll returns, `extra` adds result rows and `twice` repeats them.
 */
function fakeBatches(c: ReturnType<typeof clock>, fate: (customId: string, request: Anthropic.Messages.BatchCreateParams.Request) => Fate,
  options: { endsAfter?: number; never?: boolean; create?: () => never; id?: string; polled?: string; extra?: Row[]; twice?: boolean } = {}) {
  const calls = { create: [] as Anthropic.Messages.BatchCreateParams[], cancel: 0 };
  const created: number[] = [];
  const view = (n: number, id = "msgbatch_" + n) => ({ id, processing_status: !options.never && c.now().getTime() - created[n] >= (options.endsAfter ?? 20 * MIN) ? "ended" : "in_progress" }) as Anthropic.Messages.MessageBatch;
  const client: BatchClient = {
    async create(body) { options.create?.(); calls.create.push(body); created.push(c.now().getTime()); return view(created.length - 1, options.id); },
    async retrieve(id) { return view(Number(id.split("_")[1]), options.polled ?? id); },
    async cancel(id) { calls.cancel++; return view(Number(id.split("_")[1]), id); },
    async results(id) {
      const body = calls.create[Number(id.split("_")[1])]!;
      return (async function* () {
        for (const request of [...body.requests].reverse()) {
          const r = row(request.custom_id, fate(request.custom_id, request), request.params.model);
          if (r) { yield r; if (options.twice) yield r; }
        }
        for (const r of options.extra ?? []) yield r;
      })();
    },
  };
  return { client, calls };
}

const options = (c: ReturnType<typeof clock>, first = 35, second = 65, start = START) => ({ now: c.now, first: new Date(start + first * MIN),
  second: new Date(start + second * MIN), minimumToSendMs: 10 * MIN, batch: { now: c.now, sleep: c.sleep, pollMs: MIN, cancelGraceMs: 5 * MIN },
  ...SENDER, month: c.now().toISOString().slice(0, 7) });
const decided = (requests: ReaderRequests, reads: ReaderReads) => {
  const candidates = requests.packets.map(p => ({ symbol: p.symbol, ticker: p.ticker, event: p.event }));
  return new Map(decideAll(ReaderEvidence.parse(readerEvidence(requests, reads, candidates)), t => enterpriseValue(t, COMPARABLES), SESSION)
    .map(d => [d.accession, d]));
};
const faithful = (text: string, usd: number): ValidRead => answer(text, { amounts: [{ usd, role: "effect", description: "financing", quote: text }] });
const nothing = (text: string): ValidRead => answer(text, { event: { kind: "other", quote: text }, effect: { status: "none", quote: text } });

describe("the reads, through a fake Message Batches API", () => {
  it("reads with Sonnet 5.5 at medium effort, then Opus 5.5 at high only for an amount the first read left out, and counts the API's usage", async () => {
    const c = clock();
    const notes = filing(1, NOTES), board = filing(2, BOARD), loan = filing(3, LOAN);
    const fates = new Map<string, Fate>([[firstId(notes), faithful(NOTES, 2e9)], [firstId(board), answer(BOARD, { event: { kind: "governance", quote: BOARD },
      effect: { status: "none", quote: BOARD } })], [firstId(loan), nothing(LOAN)]]);
    // The second read of the loan finds the $3 billion the first missed: the two reads disagree.
    const { client, calls } = fakeBatches(c, id => fates.get(id) ?? faithful(LOAN, 3e9));
    const requests = requestsOf([notes, board, loan]);
    const reads = await readFilings(requests, COMPARABLES, 8, client, options(c));
    expect(calls.create.map(b => b.requests.length)).toEqual([3, 1]);
    for (const r of calls.create[0]!.requests) expect(r.params).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: FIRST_READ.maxTokens, output_config: { effort: "medium", format: { type: "json_schema" } } });
    expect(calls.create[1]!.requests[0]!.params).toMatchObject({ model: "claude-opus-5-5", max_tokens: SECOND_READ.maxTokens, output_config: { effort: "high" } });
    expect(calls.create[1]!.requests[0]!.params.messages[0]!.content).toContain("$3 billion");
    for (const r of calls.create.flatMap(b => b.requests)) {
      expect(r.params).not.toHaveProperty("thinking");
      expect(r.params).not.toHaveProperty("fallbacks");
      expect(r.custom_id).toMatch(/^r[12]-400-1-[0-9a-f]{36}$/);
    }
    const usage = { inputTokens: 6000, outputTokens: 1500, cachedInputTokens: 0, cacheWriteTokens: 0 };
    expect(reads.spend.dollars).toBeCloseTo(3 * readCost(FIRST_READ, usage) + readCost(SECOND_READ, usage), 10);
    expect(reads.spend.unknown).toEqual({ requests: 0, dollars: 0 });
    const d = decided(requests, reads);
    expect([d.get(notes.event.accession)!.outcome, d.get(notes.event.accession)!.rule]).toEqual(["note", "2-10pct"]);
    expect([d.get(board.event.accession)!.outcome, d.get(board.event.accession)!.rule]).toEqual(["clear", "no-effect"]);
    expect([d.get(loan.event.accession)!.outcome, d.get(loan.event.accession)!.rule]).toEqual(["withhold", "reads-disagree"]);
  });

  it("sends first reads within 90% of the allowance by ceiling, carried filings first, and records the rest as not sent", async () => {
    const c = clock();
    const early = filing(1, BOARD, "2026-12-14"), late = filing(2, BOARD, "2026-12-16"), carried = filing(3, BOARD, "2026-12-17");
    const allowance = (ceilingOf(carried) + ceilingOf(early)) / FIRST_SHARE + 1e-6;
    const { client, calls } = fakeBatches(c, () => answer(BOARD, { effect: { status: "none", quote: BOARD } }));
    const requests = requestsOf([early, late, carried], ["ADBE/" + carried.event.accession]);
    const reads = await readFilings(requests, COMPARABLES, allowance, client, options(c));
    expect(calls.create[0]!.requests.map(r => r.custom_id)).toEqual([firstId(carried), firstId(early)]);
    expect(reads.skipped).toEqual([{ pass: "first", eventDigest: late.eventDigest, reason: expect.stringContaining("allowance") }]);
    const d = decided(requests, reads).get(late.event.accession)!;
    expect([d.outcome, d.rule, d.retry]).toEqual(["withhold", "not-read", true]);
  });

  it("never sends a filing whose documents could not be fetched", async () => {
    const c = clock();
    const missing = ReaderRequests.parse({ ...requestsOf([filing(1, BOARD)]), packets: [{ ...filing(2, BOARD), primary: undefined, missing: "a document it links to is not on sec.gov" }] });
    const { client, calls } = fakeBatches(c, () => "missing");
    const reads = await readFilings(missing, COMPARABLES, 8, client, options(c));
    expect(calls.create).toEqual([]);
    expect(reads.reads).toEqual([]);
  });

  it("cancels a batch that has not ended by its deadline and counts its reads at their ceilings, to be read again", async () => {
    const c = clock();
    const packets = [filing(1, NOTES), filing(2, BOARD)];
    const { client, calls } = fakeBatches(c, () => nothing(BOARD), { never: true });
    const requests = requestsOf(packets);
    const reads = await readFilings(requests, COMPARABLES, 8, client, options(c));
    expect(calls.cancel).toBeGreaterThan(0);
    expect(c.now().getTime()).toBeLessThanOrEqual(START + 41 * MIN);
    expect(reads.spend.dollars).toBe(0);
    expect(reads.spend.unknown.requests).toBe(2);
    expect(reads.spend.unknown.dollars).toBeCloseTo(packets.map(ceilingOf).reduce((a, b) => a + b), 10);
    for (const d of decided(requests, reads).values()) expect([d.outcome, d.rule, d.retry]).toEqual(["withhold", "read-failed", true]);
  });

  it("records a batch the API refused as unbilled, and one that may have been created as of unknown billing", async () => {
    const c = clock();
    const packets = [filing(1, BOARD)];
    const requests = requestsOf(packets);
    const refused = await readFilings(requests, COMPARABLES, 8, fakeBatches(c, () => "missing", { create: () => {
      throw new Anthropic.BadRequestError(400, undefined, "bad", new Headers({ "x-api-key": "sk-ant-not-shown" })); } }).client, options(c));
    expect(refused.spend).toEqual({ dollars: 0, unknown: { requests: 0, dollars: 0 } });
    expect(JSON.stringify(refused)).not.toContain("sk-ant");
    expect(decided(requests, refused).get(packets[0]!.event.accession)).toMatchObject({ outcome: "withhold", rule: "read-failed", retry: false });
    const lost = await readFilings(requests, COMPARABLES, 8, fakeBatches(c, () => "missing", { create: () => {
      throw new Anthropic.APIConnectionError({ message: "reset" }); } }).client, options(c));
    expect(lost.spend.unknown).toEqual({ requests: 1, dollars: ceilingOf(packets[0]!) });
    expect(decided(requests, lost).get(packets[0]!.event.accession)).toMatchObject({ outcome: "withhold", rule: "read-failed", retry: true });
  });

  it("withholds every filing whose row is refused, cut off, not JSON, invalid, errored, expired, of an unknown kind or missing", async () => {
    const c = clock();
    const kinds = ["refused", "truncated", "not-json", "invalid-request", "api-error", "expired", "malformed", "missing"] as const;
    const packets = kinds.map((_, n) => filing(n + 1, BOARD));
    const fateOf = new Map<string, Fate>(packets.map((p, n) => [firstId(p), kinds[n]!]));
    const { client } = fakeBatches(c, id => fateOf.get(id)!);
    const requests = requestsOf(packets);
    const reads = await readFilings(requests, COMPARABLES, 8, client, options(c));
    const recorded = new Map(reads.reads.map(r => [r.eventDigest, r]));
    const d = decided(requests, reads);
    const expected: [string, string | null, boolean][] = [["refused", "The model declined to read this filing", false], ["truncated", "The read was cut off at its output limit", false],
      ["invalid", "The answer was not JSON", false], ["invalid-request", null, false], ["errored", null, true], ["expired", null, true], ["errored", null, true], ["timeout", null, true]];
    packets.forEach((p, n) => {
      const r = recorded.get(p.eventDigest)!, [kind, text, retry] = expected[n]!;
      expect(r.outcome.ok, kinds[n]).toBe(false);
      if (!r.outcome.ok) expect(r.outcome.kind, kinds[n]).toBe(kind);
      if (text && !r.outcome.ok) expect(r.outcome.message).toBe(text);
      expect([d.get(p.event.accession)!.outcome, d.get(p.event.accession)!.retry], kinds[n]).toEqual(["withhold", retry]);
    });
    // A row of a kind the reader does not know, and a missing row, may have been billed: each counts at its ceiling.
    expect(reads.spend.unknown.requests).toBe(2);
  });

  it("sends no second read with too little of the job left, and withholds the filing it would have read", async () => {
    const c = clock();
    const loan = filing(1, LOAN);
    const { client, calls } = fakeBatches(c, () => nothing(LOAN), { endsAfter: 56 * MIN });
    const requests = requestsOf([loan]);
    const reads = await readFilings(requests, COMPARABLES, 8, client, options(c, 60));
    expect(calls.create).toHaveLength(1);
    expect(secondReadFor(loan, EV, prepare(loan), reads.reads[0]).map(a => a.usd)).toEqual([3e9]);
    expect(reads.skipped).toEqual([{ pass: "second", eventDigest: loan.eventDigest, reason: expect.stringContaining("too little time") }]);
    expect(decided(requests, reads).get(loan.event.accession)).toMatchObject({ outcome: "withhold", rule: "second-read-missing" });
  });
});

describe("what comes back is the answer to what was sent (I2)", () => {
  const read = async (fate: (id: string) => Fate, extra: Parameters<typeof fakeBatches>[2] = {}, packets = [filing(1, BOARD), filing(2, NOTES)]) => {
    const c = clock();
    const requests = requestsOf(packets);
    const reads = await readFilings(requests, COMPARABLES, 8, fakeBatches(c, id => fate(id), extra).client, options(c));
    return { reads, decisions: decided(requests, reads), packets };
  };
  const board = answer(BOARD, { event: { kind: "governance", quote: BOARD }, effect: { status: "none", quote: BOARD } });
  const kinds = (reads: ReaderReads) => reads.reads.map(r => r.outcome.ok ? "ok" : r.outcome.kind);

  it("trusts an answer only from the model asked, with its usage, stopped for a known reason", async () => {
    const other = await read(() => ({ value: board, model: "claude-sonnet-5" }), {}, [filing(1, BOARD)]);
    expect(kinds(other.reads)).toEqual(["mismatch"]);
    // Billed, but not provably ours: counted at its ceiling, withheld and never read again on its word.
    expect(other.reads.spend.unknown.requests).toBe(1);
    expect(other.decisions.get(filing(1, BOARD).event.accession)).toMatchObject({ outcome: "withhold", rule: "read-failed", retry: false });
    // A dated snapshot of the model asked is the model asked.
    expect(kinds((await read(() => ({ value: board, model: "claude-sonnet-5-5-20261201" }), {}, [filing(1, BOARD)])).reads)).toEqual(["ok"]);
    const noUsage = await read(() => ({ value: board, usage: null }), {}, [filing(1, BOARD)]);
    expect(kinds(noUsage.reads)).toEqual(["errored"]);
    expect(noUsage.reads.spend.unknown).toEqual({ requests: 1, dollars: ceilingOf(filing(1, BOARD)) });
    expect(noUsage.decisions.get(filing(1, BOARD).event.accession)).toMatchObject({ outcome: "withhold", rule: "read-failed", retry: true });
    const stopped = await read(() => ({ value: board, stop: "tool_use" }), {}, [filing(1, BOARD)]);
    expect(kinds(stopped.reads)).toEqual(["invalid"]);
    expect(stopped.reads.spend.unknown.requests).toBe(0);
    expect(stopped.decisions.get(filing(1, BOARD).event.accession)).toMatchObject({ outcome: "withhold", rule: "invalid-output" });
  });

  it("trusts no row of a batch with a result it did not send, another batch's id, or a poll of another batch", async () => {
    const stray = { custom_id: "r1-399-1-" + "a".repeat(36), result: { type: "succeeded", message: message("claude-sonnet-5-5", JSON.stringify(board)) } } as Row;
    for (const extra of [{ extra: [stray] }, { id: "batch_1" }, { polled: "msgbatch_7" }]) {
      const { reads, decisions } = await read(() => board, extra);
      expect(kinds(reads), JSON.stringify(extra)).toEqual(["mismatch", "mismatch"]);
      expect(reads.spend.unknown.requests).toBe(2);
      for (const d of decisions.values()) expect([d.outcome, d.rule, d.retry]).toEqual(["withhold", "read-failed", false]);
    }
  });

  it("trusts neither of two results for one request", async () => {
    const { reads } = await read(() => board, { twice: true });
    expect(kinds(reads)).toEqual(["mismatch", "mismatch"]);
    expect(reads.spend.unknown.requests).toBe(2);
  });

  it("sends each read under a custom_id of its own run, attempt and exact request, so an earlier attempt's result matches nothing", async () => {
    const p = filing(1, BOARD);
    const ids = ["400", "401"].flatMap(run => ["1", "2"].map(attempt => readerRequest(p, EV, prepare(p), FIRST_READ, [], { run, attempt }).custom_id));
    expect(new Set(ids).size).toBe(4);
    // Another enterprise value is another request, under another custom_id.
    const moved = enterpriseValue("ADBE", { ...COMPARABLES, companies: { ADBE: { ...COMPARABLES.companies.ADBE, price: 101 } } });
    expect(readerRequest(p, moved, prepare(p), FIRST_READ, [], SENDER).custom_id).not.toBe(firstId(p));
    const earlier = { custom_id: readerRequest(p, EV, prepare(p), FIRST_READ, [], { run: "400", attempt: "0" }).custom_id,
      result: { type: "succeeded", message: message("claude-sonnet-5-5", JSON.stringify(board)) } } as Row;
    expect(kinds((await read(() => board, { extra: [earlier] }, [p])).reads)).toEqual(["mismatch"]);
  });

  it("leaves the memo lane's drafts as they were: no identity checks unless asked", async () => {
    const c = clock();
    const { client } = fakeBatches(c, () => ({ value: board, model: "claude-sonnet-5" }));
    const outcomes = await runBatch(client, [{ custom_id: "memo-1", params: { model: "claude-sonnet-5-5", max_tokens: 10, messages: [] } }],
      new Date(START + 35 * MIN), { now: c.now, sleep: c.sleep, pollMs: MIN });
    expect(outcomes.map(o => o.ok)).toEqual([true]);
  });
});

describe("the month and the deadline, checked right before each batch (I3)", () => {
  const LAST = Date.parse("2026-12-31T23:50:00Z");
  it("sends nothing under December's allowance once January has begun", async () => {
    const c = clock(LAST);
    const loan = filing(1, LOAN);
    const requests = requestsOf([loan]);
    // The first batch goes at 23:50 on Dec 31 and ends at 00:10 on Jan 1: the second read it leads to is not sent.
    const { client, calls } = fakeBatches(c, () => nothing(LOAN));
    const reads = await readFilings(requests, COMPARABLES, 8, client, options(c, 35, 65, LAST));
    expect(calls.create).toHaveLength(1);
    expect(reads.skipped).toEqual([{ pass: "second", eventDigest: loan.eventDigest, reason: "the month changed after this run's allowance was reserved under 2026-12" }]);
    expect(decided(requests, reads).get(loan.event.accession)).toMatchObject({ outcome: "withhold", rule: "second-read-missing", retry: true });
    // Planned in December, read in January: nothing is sent at all.
    const late = clock(Date.parse("2027-01-01T00:05:00Z"));
    const none = fakeBatches(late, () => nothing(LOAN));
    const skipped = await readFilings(requests, COMPARABLES, 8, none.client, { ...options(late, 35, 65, Date.parse("2027-01-01T00:05:00Z")), month: "2026-12" });
    expect(none.calls.create).toEqual([]);
    expect(skipped.skipped.map(s => s.pass + " " + s.reason)).toEqual(["first the month changed after this run's allowance was reserved under 2026-12"]);
  });

  it("sends no first batch without the minimum time left", async () => {
    const c = clock();
    const { client, calls } = fakeBatches(c, () => nothing(BOARD));
    const reads = await readFilings(requestsOf([filing(1, BOARD)]), COMPARABLES, 8, client, options(c, 5));
    expect(calls.create).toEqual([]);
    expect(reads.skipped[0]!.reason).toContain("too little time");
  });
});

// --- The steps, as refresh.yml runs them -----------------------------------------------------------------------------

const REPO = "Vekbat/deepvalue";
const NOW = "2026-12-18T23:30:00.000Z";
const MONTH = "2026-12";
const CLOCK = join(process.cwd(), "tests/helpers/fixedClock.mjs");

/** A `gh` that answers `gh api <path>` from files written here, and nothing else. */
function fakeGitHub(root: string) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), `#!/bin/sh
D="${root}/gh"
if [ "$1" = api ]; then
  key=$(printf '%s' "$2" | tr '/?&=%' '_____')
  [ -f "$D/api/$key" ] || { echo "no fixture for $2" >&2; exit 1; }
  cat "$D/api/$key"; exit 0
fi
exit 1
`, { mode: 0o700 });
  const api = (path: string, body: unknown) => {
    mkdirSync(join(root, "gh", "api"), { recursive: true });
    writeFileSync(join(root, "gh", "api", path.replace(/[/?&=%]/g, "_")), JSON.stringify(body));
  };
  /** The refresh workflow's runs since the ledger window opens (Oct 27 for December), each with its collect job and artifacts. */
  const runs = (list: { id: number; created: string; artifacts: string[]; steps?: string[] }[]) => {
    api(`repos/${REPO}/actions/workflows/refresh.yml/runs?created=${encodeURIComponent(">=2026-10-27")}&per_page=100&page=1`, { total_count: list.length,
      workflow_runs: list.map(r => ({ id: r.id, run_attempt: 1, path: ".github/workflows/refresh.yml", created_at: r.created, repository: { full_name: REPO } })) });
    for (const r of list) {
      api(`repos/${REPO}/actions/runs/${r.id}/jobs?filter=all&per_page=100&page=1`, { total_count: 1, jobs: [{ id: r.id * 10, name: "collect", run_attempt: 1,
        status: "completed", conclusion: "success", started_at: r.created, completed_at: r.created, steps: (r.steps ?? []).map(name => ({ name, status: "completed", conclusion: "success" })) }] });
      artifacts(r.id, r.artifacts);
    }
  };
  const artifacts = (id: number, names: string[]) => api(`repos/${REPO}/actions/runs/${id}/artifacts?per_page=100&page=1`, { total_count: names.length,
    artifacts: names.map((name, n) => ({ id: id * 100 + n, name, workflow_run: { id } })) });
  return { bin, runs, artifacts };
}

function step(root: string, bin: string, name: string, env: Record<string, string> = {}) {
  for (const f of ["output", "summary"]) rmSync(join(root, f), { force: true });
  const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", CLOCK, "scripts/refresh/filingReaderRun.ts", name], {
    encoding: "utf8", timeout: 120_000,
    env: { NODE_ENV: "test", FAKE_NOW: NOW, PATH: `${bin}:${process.env.PATH}`, HOME: root, FILING_READER_DIR: join(root, "reader"),
      GITHUB_OUTPUT: join(root, "output"), GITHUB_STEP_SUMMARY: join(root, "summary"), GITHUB_REPOSITORY: REPO, GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", ...env },
  });
  const read = (f: string) => { try { return readFileSync(join(root, f), "utf8"); } catch { return ""; } };
  return { out, output: read("output"), summary: read("summary"), file: (f: string) => JSON.parse(read(join("reader", f)) || "null") as unknown };
}

function withRoot(test: (root: string, gh: ReturnType<typeof fakeGitHub>) => void) {
  const root = mkdtempSync(join(tmpdir(), "filing-reader-"));
  try {
    const gh = fakeGitHub(root);
    mkdirSync(join(root, "reader"), { recursive: true });
    writeFileSync(join(root, "reader", "requests.json"), JSON.stringify(requestsOf([filing(1, NOTES), filing(2, BOARD)])));
    test(root, gh);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const ON = { DEEPVALUE_FILING_AI: "true", HAS_ANTHROPIC_KEY: "true" };

describe("the paid steps, against a fake GitHub", () => {
  it("plans no calls with the reader off, a stop, or no key, and leaves every filing withheld with the reason", () => withRoot((root, gh) => {
    for (const [env, reason] of [[{}, "DEEPVALUE_FILING_AI is not set to true"], [{ ...ON, DEEPVALUE_STOP: "true" }, "DEEPVALUE_STOP is true"],
      [{ DEEPVALUE_FILING_AI: "true" }, "ANTHROPIC_API_KEY is not set"]] as const) {
      const planned = step(root, gh.bin, "plan", env);
      expect(planned.out.status, planned.out.stderr).toBe(0);
      expect(planned.output).toBe("go=false\n");
      expect(planned.summary).toContain(reason);
      const reads = planned.file("reads.json") as ReaderReads;
      expect(reads.reads).toEqual([]);
      expect(reads.skipped.map(s => s.reason)).toEqual([expect.stringContaining(reason), expect.stringContaining(reason)]);
      expect(existsSync(join(root, "reader", "reserve.json"))).toBe(false);
    }
  }), 120_000);

  it("reserves what is left of the month under the filing ledger's own name, counting only this workflow's filing records", () => withRoot((root, gh) => {
    gh.runs([
      { id: 300, created: "2026-12-11T23:30:00Z", steps: [READ_STEP], artifacts: [ledgerName(MONTH, "300", "1", "reserve", 1200, null, FILING_LEDGER),
        ledgerName(MONTH, "300", "1", "actual", 5250, null, FILING_LEDGER)] },
      // A memo ledger record under this workflow is not the filing reader's.
      { id: 301, created: "2026-12-12T23:30:00Z", steps: ["Collect SEC filings", READ_STEP + " (skipped)"], artifacts: [ledgerName(MONTH, "301", "1", "actual", 900)] },
      // A run whose collect job did not reach the read step spent nothing and needs no record.
      { id: 302, created: "2026-12-13T23:30:00Z", steps: ["Collect SEC filings"], artifacts: [] },
    ]);
    const planned = step(root, gh.bin, "plan", ON);
    expect(planned.out.status, planned.out.stderr).toBe(0);
    expect(planned.output, planned.summary).toBe("go=true\nreserve=filing-ledger-2026-12-r400-a1-reserve-750\n");
    expect(planned.summary).toContain("up to $7.50");
    // Until the reserve is confirmed and the read step records its reads, every filing reads as not read.
    expect((planned.file("reads.json") as ReaderReads).skipped).toHaveLength(2);

    expect(step(root, gh.bin, "confirm").output).toBe("");
    gh.artifacts(400, ["filing-ledger-2026-12-r400-a1-reserve-750"]);
    expect(step(root, gh.bin, "confirm").output).toBe("confirmed=true\n");

    // Read with the stop set after planning, or with no key in the step: nothing is called and nothing is started.
    const stopped = step(root, gh.bin, "read", { DEEPVALUE_FILING_AI: "true", DEEPVALUE_STOP: "true", ANTHROPIC_API_KEY: "sk-ant-test-not-used" });
    expect(stopped.out.status, stopped.out.stderr).toBe(0);
    expect((stopped.file("reads.json") as ReaderReads).skipped[0]!.reason).toContain("DEEPVALUE_STOP");
    const keyless = step(root, gh.bin, "read", { DEEPVALUE_FILING_AI: "true" });
    expect((keyless.file("reads.json") as ReaderReads).skipped[0]!.reason).toContain("ANTHROPIC_API_KEY is missing");
    expect(existsSync(join(root, "reader", "read.started"))).toBe(false);
    expect(stopped.out.stdout + stopped.out.stderr + stopped.summary).not.toContain("sk-ant");

    // Nothing started: the actual spend is zero.
    expect(step(root, gh.bin, "actual").output).toBe("actual=filing-ledger-2026-12-r400-a1-actual-0\n");
    // A read that started and never finished records nothing: the whole reserve stays counted.
    writeFileSync(join(root, "reader", "read.started"), NOW);
    expect(step(root, gh.bin, "actual").output).toBe("");
    // Finished: what the API's usage says, or the whole reserve when any read's billing is unknown.
    const requests = ReaderRequests.parse(JSON.parse(readFileSync(join(root, "reader", "requests.json"), "utf8")));
    const done = (spend: ReaderReads["spend"]) => {
      writeFileSync(join(root, "reader", "reads.json"), JSON.stringify({ ...nothingRead(requests, "x"), spend }));
      writeFileSync(join(root, "reader", "reads.done"), NOW);
    };
    done({ dollars: 0.4213, unknown: { requests: 0, dollars: 0 } });
    expect(step(root, gh.bin, "actual").output).toBe("actual=filing-ledger-2026-12-r400-a1-actual-43\n");
    done({ dollars: 0.1, unknown: { requests: 1, dollars: 0.07 } });
    expect(step(root, gh.bin, "actual").output).toBe("actual=filing-ledger-2026-12-r400-a1-unknown-750\n");
    writeFileSync(join(root, "reader", "reads.json"), "{");
    expect(step(root, gh.bin, "actual").output).toBe("");
  }), 240_000);

  it("reserves the whole run cap, $12, in a month with nothing spent, under the $60 month cap", () => withRoot((root, gh) => {
    expect([RUN_CAP, MONTH_CAP]).toEqual([12, 60]);
    gh.runs([]);
    const planned = step(root, gh.bin, "plan", ON);
    expect(planned.out.status, planned.out.stderr).toBe(0);
    expect(planned.output, planned.summary).toBe("go=true\nreserve=filing-ledger-2026-12-r400-a1-reserve-1200\n");
    expect(planned.summary).toContain("This run may spend up to $12.00 (run cap $12.00, month cap $60.00, spent this month $0.00).");
  }), 120_000);

  it("spends nothing when the month's spend cannot be read, or the month's cap is spent", () => withRoot((root, gh) => {
    const unread = step(root, gh.bin, "plan", ON);
    expect(unread.output).toBe("go=false\n");
    expect(unread.summary).toContain("The month's spend could not be read");
    gh.runs([{ id: 300, created: "2026-12-11T23:30:00Z", steps: [READ_STEP], artifacts: [ledgerName(MONTH, "300", "1", "unknown", 6000, null, FILING_LEDGER)] }]);
    const spent = step(root, gh.bin, "plan", ON);
    expect(spent.output).toBe("go=false\n");
    expect(spent.summary).toContain("is spent: $60.00");
  }), 120_000);

  it("counts a run whose read step ran with no ledger record as an error, never as nothing spent", () => {
    const runs = [{ id: 300, attempts: 1, created: "2026-12-11T23:30:00Z", main: true, artifacts: [],
      lane: [{ attempt: 1, status: "completed", conclusion: "success", started: "2026-12-11T23:30:00Z", completed: "2026-12-12T01:00:00Z",
        steps: [{ name: READ_STEP, status: "completed", conclusion: "success" }] }] }];
    expect(() => readLedger(runs, MONTH, new Date(NOW), undefined, FILING_LEDGER)).toThrow(/ran a paid step and has no ledger record/);
    // The memo lane's paid steps are not the reader's: the same run means nothing to the memo ledger.
    expect(readLedger(runs, MONTH, new Date(NOW)).dollars).toBe(0);
  });
});

// --- The documents, from a fake sec.gov --------------------------------------------------------------------------------

describe("the documents the SEC step collects for the reader", () => {
  const candidate = (n: number, cik = "0000796343") => {
    const e = event({ cik, accession: cik + "-26-0003" + String(n).padStart(2, "0") });
    return { symbol: "ADBE", ticker: "ADBE", event: e };
  };
  const folder = (e: { cik: string; accession: string }) => "https://www.sec.gov/Archives/edgar/data/" + Number(e.cik) + "/" + e.accession.replaceAll("-", "") + "/";
  /** sec.gov as a map of URLs; a URL not in it answers 404, and `down` answers nothing at all. */
  function edgar(pages: Record<string, unknown>, down = false) {
    const asked: string[] = [];
    const get = async (url: string) => {
      asked.push(url);
      if (down) throw new Error("ECONNRESET");
      if (!(url in pages)) throw new EdgarNotFoundError(url);
      return pages[url];
    };
    return { asked, client: { getJson: get, getText: async (url: string) => String(await get(url)) } as Parameters<typeof collectReaderPackets>[1] };
  }

  it("takes the primary document the listing names and the first exhibit it links to, hashed as served", async () => {
    const a = candidate(1), b = candidate(2), c = candidate(3), d = candidate(4);
    const listing = { filings: { recent: { accessionNumber: [a, b, c, d].map(x => x.event.accession),
      primaryDocument: ["adbe-8k.htm", "form8k.pdf", "adbe-8k.htm", "adbe-8k.htm"] } } };
    const primary = `<p>Item 8.01</p><a href="ex991.htm">Exhibit 99.1</a><a href="other.htm">Other</a>`;
    const { client, asked } = edgar({
      "https://data.sec.gov/submissions/CIK0000796343.json": listing,
      [folder(a.event) + "adbe-8k.htm"]: primary, [folder(a.event) + "ex991.htm"]: "<p>Press release</p>",
      // c's exhibit is not on sec.gov; d's 8-K is longer than the reader takes.
      [folder(c.event) + "adbe-8k.htm"]: primary, [folder(d.event) + "adbe-8k.htm"]: "x".repeat(1_000_001),
    });
    const packets = await collectReaderPackets([a, b, c, d], client);
    const byAccession = new Map(packets.map(p => [p.event.accession, p]));
    const got = byAccession.get(a.event.accession)!;
    expect(got.primary).toMatchObject({ name: "adbe-8k.htm", url: folder(a.event) + "adbe-8k.htm", body: primary, sha256: sha(primary) });
    expect(got.exhibit).toMatchObject({ name: "ex991.htm", sha256: sha("<p>Press release</p>") });
    expect(byAccession.get(b.event.accession)!.missing).toBe("the SEC listing names no HTML document for it");
    expect(byAccession.get(c.event.accession)!.missing).toBe("a document it links to is not on sec.gov");
    expect(byAccession.get(d.event.accession)!.missing).toContain("longer than the reader takes");
    // One listing for the issuer, and only sec.gov.
    expect(asked.filter(u => u.includes("submissions"))).toHaveLength(1);
    expect(asked.every(u => u.startsWith("https://www.sec.gov/") || u.startsWith("https://data.sec.gov/"))).toBe(true);
    expect(packets.map(p => p.eventDigest)).toEqual(packets.map(p => p.eventDigest).sort());
  });

  it.each(["Request Rate Threshold Exceeded", "Undeclared Automated Tool"])("retries HTTP 200 %s on either document", async title => {
    const c = candidate(1);
    for (const primary of [true, false]) {
      const html = `<html><title>SEC.gov | ${title}</title></html>`;
      const { client } = edgar({
        "https://data.sec.gov/submissions/CIK0000796343.json": { filings: { recent: { accessionNumber: [c.event.accession], primaryDocument: ["main.htm"] } } },
        [folder(c.event) + "main.htm"]: primary ? html : '<a href="ex991.htm">Exhibit</a>',
        [folder(c.event) + "ex991.htm"]: html,
      });
      const [p] = await collectReaderPackets([c], client);
      expect(p?.primary).toBeUndefined();
      expect(decide({ packet: p!, ev: EV, reads: {}, skipped: {}, asOf: SESSION }))
        .toMatchObject({ rule: "documents-unavailable", outcome: "withhold", retry: true });
    }
  });

  it("stops asking sec.gov after three failures, and withholds every filing it did not fetch", async () => {
    const rows = ["0000000001", "0000000002", "0000000003", "0000000004", "0000000005"].map((cik, n) => candidate(n + 1, cik));
    const { client, asked } = edgar({}, true);
    const packets = await collectReaderPackets(rows, client);
    expect(asked).toHaveLength(3);
    expect(packets).toHaveLength(5);
    expect(packets.every(p => p.missing && !p.primary)).toBe(true);
    expect(packets.filter(p => p.missing === "sec.gov did not answer; the reader did not fetch it").length).toBeGreaterThanOrEqual(2);
  });
});
