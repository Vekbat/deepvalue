// The memo lane from plan to result, with a mock writer and a mock reviewer on frozen evidence: no key, no network, no
// spend. What each run holds, what it only reports, and what it leaves the next one (plan section 5).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { digestOf, reviewKey } from "../../src/workspace/brief";
import { checkRewritten } from "../../scripts/memos/allowed.mjs";
import { actualCost, upCents } from "../../scripts/memos/budget";
import { ALL_FAULTS, faultFileProblem, FAULTS_FILE, faultsFor, NO_SCORE, scored, type FaultFile, type Score } from "../../scripts/memos/faults";
import { assemble, holdResult, NO_HISTORY, writeRewritten, type AssembleInput, type LaneResult, type Plan, type PlanInput, type StaleList } from "../../scripts/memos/lane";
import { draftWork, jobId, memoReserve, type DraftState } from "../../scripts/memos/paid";
import type { ReviewState } from "../../scripts/memos/reviewBatch";
import type { SlotVerdict } from "../../scripts/memos/slotPrompt";
import { resultSummary } from "../../scripts/memos/status";
import {
  approved, BASIS, COMPANIES, config, draftOptions, editing, fail, faultFile, goodReviewer, laneplan, mockWriter, refused, reviewWork, SAVED, staleList, usage, withSentence, written,
} from "../helpers/memoLane";

vi.setConfig({ testTimeout: 60_000 });
const PILOT = { DEEPVALUE_MEMO_PILOT: "true" };
const ADVICE = "Investors should buy the shares now.";
const badDraft = withSentence(ADVICE);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const outcomes = (r: LaneResult) => Object.fromEntries(r.memos.map((m) => [m.ticker, m.outcome]));
const why = (r: LaneResult, ticker: string) => r.memos.find((m) => m.ticker === ticker)!.detail.join(" ");

interface Run { writer?: ReturnType<typeof mockWriter>; answer?: (id: string, good: (id: string) => SlotVerdict) => SlotVerdict; plan?: Partial<PlanInput>; assembled?: Partial<AssembleInput>; stale?: StaleList }
/** One whole run: planned, drafted, reviewed in one batch and assembled. */
async function lane(tickers: readonly string[] = COMPANIES, { writer = mockWriter(), answer, plan: over = {}, assembled = {}, stale = staleList(tickers) }: Run = {}) {
  const cfg = over.config ?? config(PILOT), p: Plan = laneplan(tickers, { config: cfg, stale, ...over });
  const drafts = await draftWork(p, cfg, writer.provider, draftOptions());
  const good = p.file ? goodReviewer(p.file) : approved;
  const { reviews, sent } = p.file ? await reviewWork(p, drafts, cfg, { answer: (id) => answer?.(id, good) ?? good(id) }) : { reviews: null, sent: [] };
  const settle = (more: Partial<AssembleInput> = {}) => assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-19", ...assembled, ...more });
  return { p, drafts, reviews: reviews as ReviewState, sent, cfg, stale, writer, settle, result: await settle() };
}
/** The id of a company's request in a plan. */
const idOf = (p: Plan, ticker: string) => jobId(p.jobs.findIndex((j) => j.ticker === ticker));

describe("memo lane: the plan calls nothing unless every switch allows it", () => {
  it.each([
    ["paid AI is off", { config: config({ DEEPVALUE_MEMO_AI: "false" }) }, /Paid AI is off/, false],
    ["the operator stop is on", { config: config({ DEEPVALUE_STOP: "true" }) }, /DEEPVALUE_STOP is true/, false],
    ["no Anthropic key", { keys: { anthropic: false, openai: true } }, /No ANTHROPIC_API_KEY in the memo-ai environment/, false],
    ["no keys at all", { keys: { anthropic: false, openai: false } }, /No ANTHROPIC_API_KEY or OPENAI_API_KEY/, false],
    ["a price for another model", { config: config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.2-astra:1/8" }) }, /No price is configured for the reviewer/, false],
    ["an open proposal", { openProposal: "https://github.com/Vekbat/deepvalue/pull/99" }, /still open/, false],
    ["main has moved", { unsettled: "Main has moved since this run started" }, /Main has moved/, false],
    ["an unreadable ledger", { monthToDate: null }, /could not be read from the ledger/, true],
    ["a run cap below one memo", { config: config({ DEEPVALUE_MEMO_RUN_CAP_USD: "0.05" }) }, /Spending cap reached/, false],
    ["a spent month", { monthToDate: 199.99 }, /Spending cap reached/, false],
    ["no saved test faults", { faults: { missing: "There are no saved test faults at x" } }, /There are no saved test faults/, true],
    ["test faults changed since they were saved", { faults: { value: { ...faultFile(), saved: "2026-12-01T00:00:00.000Z" } } }, /do not match their digest/, true],
  ] as [string, Partial<PlanInput>, RegExp, boolean][])("stops when %s, and no provider is called", async (_, over, reason, held) => {
    const run = await lane(["AAPL", "ABBV"], { plan: over });
    expect(run.p).toMatchObject({ decision: "stop", jobs: [], file: null });
    expect(run.p.reasons.join(" ")).toMatch(reason);
    expect(run.p.reasons.join(" ")).toMatch(/No calls were made/);
    expect(Boolean(run.p.held)).toBe(held);
    expect(run.writer.batches).toEqual([]);
    expect(run.sent).toEqual([]);
    expect(run.result).toMatchObject({ decision: "none", records: {}, spend: { total: 0 }, counts: { attempted: 0 } });
  });

  it("stops with nothing to rewrite, and checks the keys before anything that needs the network", () => {
    expect(laneplan([]).reasons).toEqual(["No withdrawn memo to rewrite. No calls were made."]);
    expect(laneplan(["AAPL"], { keys: { anthropic: false, openai: false }, monthToDate: null, openProposal: "x" }).reasons).toEqual(["No ANTHROPIC_API_KEY or OPENAI_API_KEY in the memo-ai environment. No calls were made."]);
    expect(() => config({ DEEPVALUE_MEMO_RUN_CAP_USD: "sixty" })).toThrow(/^DEEPVALUE_MEMO_RUN_CAP_USD must be a plain dollar amount/);
  });

  it("after two alarms in a row starts only by hand", () => {
    const history = { waiting: {}, score: { ...NO_SCORE, alarms: 2 } };
    expect(laneplan(["AAPL"], { history, byHand: false })).toMatchObject({ decision: "stop", reasons: [expect.stringMatching(/only a run started by hand goes ahead/)] });
    expect(laneplan(["AAPL"], { history, byHand: true }).decision).toBe("go");
    expect(laneplan(["AAPL"], { history: { waiting: {}, score: { ...NO_SCORE, alarms: 1 } }, byHand: false }).decision).toBe("go");
  });
});

describe("memo lane: what a plan attempts", () => {
  it("reserves each memo whole, with its retry and review, and leaves the rest for a later run with the reason", () => {
    const tickers = ["AAPL", "ABBV", "ABNB", "ABT", "ACN"], open = laneplan(tickers), cfg = config(PILOT);
    const costs = open.jobs.map((_, n) => { const c = memoReserve(open.file!.subjects[open.file!.requests[n]!.subject]!, cfg); return c.first + c.retry + c.review; });
    const fixed = open.ceiling - costs.reduce((a, b) => a + b, 0);
    expect(fixed).toBeGreaterThan(0);
    const cap = upCents(fixed + costs[0]! + costs[1]!) / 100;
    const capped = laneplan(tickers, { config: config({ DEEPVALUE_MEMO_RUN_CAP_USD: cap.toFixed(2) }), stale: staleList(tickers, ["ADP"], ["AIG"]) });
    expect(capped.jobs.map((j) => j.ticker)).toEqual(["AAPL", "ABBV"]);
    expect(capped.allowance!.dollars).toBe(upCents(capped.ceiling) / 100);
    expect(capped.ceiling).toBeLessThanOrEqual(cap);
    expect(capped.deferred).toEqual([...["ABNB", "ABT", "ACN"].map((ticker) => ({ ticker, reason: "spending cap: left for a later run" })),
      { ticker: "ADP", reason: "withheld pending SEC review: no memo until the hold clears" }, { ticker: "AIG", reason: "an insurer: no slot memo yet" }]);
    // The month cap binds the same way.
    expect(laneplan(tickers, { monthToDate: cfg.monthCap - cap }).jobs).toHaveLength(2);
  });

  it("asks three obvious and five subtle test faults, other ones each run until all are asked", () => {
    const file = faultFile(), seen = new Set<string>();
    let score: Score = NO_SCORE;
    for (let run = 0; run < 4; run++) {
      const asked = laneplan(["AAPL"], { history: { waiting: {}, score } }).file!.faults;
      expect(asked.map((f) => f.kind)).toEqual([..."ooo", ..."sssss"].map((k) => (k === "o" ? "obvious" : "subtle")));
      for (const f of asked) { expect(seen.has(f.id), f.id).toBe(false); seen.add(f.id); }
      score = scored(score, asked.map((f) => ({ ...f, caught: true, how: "", reviewed: true })));
    }
    expect(seen.size).toBe(ALL_FAULTS.obvious + ALL_FAULTS.subtle);
    expect(score).toEqual({ answers: {}, last: { caught: 20, missed: 0, unread: 0, of: 20, alarm: false }, alarms: 0 });
    expect(faultsFor(file, score).faults[0]!.id).toBe("obvious-1");
  });

  it("starts the round again when the test faults were remade: answers to the old ones neither fill it nor alarm", () => {
    let score: Score = { answers: { s01: false, s02: false, s03: false, s04: false, s05: null }, last: null, alarms: 0 };
    for (let run = 1; run <= 4; run++) {
      const planned = laneplan(["AAPL"], { history: { waiting: {}, score } }), asked = planned.file!.faults;
      expect(asked.filter((f) => f.kind === "subtle"), `run ${run}`).toHaveLength(5);
      score = scored(planned.history.score, asked.map((f) => ({ ...f, caught: true, how: "", reviewed: true })));
      if (run < 4) expect(score, `run ${run}`).toMatchObject({ last: null, alarms: 0 });
    }
    expect(score).toEqual({ answers: {}, last: { caught: 20, missed: 0, unread: 0, of: 20, alarm: false }, alarms: 0 });
  });
});

describe("memo lane: one company's problem never holds up the others", () => {
  let four: Awaited<ReturnType<typeof lane>>;
  const FAILED = ["ABBV", "ACN", "ADP", "ALGN"];
  beforeAll(async () => { four = await lane(COMPANIES, { writer: mockWriter((ticker) => (FAILED.includes(ticker) ? badDraft : null)) }); });

  it("publishes 10 memos when 4 drafts of 14 fail twice, each failure with its reason", async () => {
    const { result, writer, sent } = four;
    expect(writer.batches.map((b) => b.length)).toEqual([14, 4]);
    // Eight test faults and the ten drafts that passed: a draft that failed is never reviewed.
    expect(sent).toHaveLength(18);
    expect(result).toMatchObject({ decision: "publish", held: [], reasons: [], counts: { attempted: 14, rewritten: 10, failed: 4, rejected: 0 } });
    expect(Object.keys(result.records).sort()).toEqual(COMPANIES.filter((t) => !FAILED.includes(t)));
    for (const t of FAILED) expect(why(result, t)).toMatch(/^draft: checks: \[advice\] section 3 paragraph 2: .* draft: checks: \[advice\]/);
    // Told, and no reason to hold the run.
    expect(result.notes).toEqual(["One rule, advice, blocked 8 of the 8 drafts that failed."]);
  });

  it("puts a failed memo first in the next run's plan, with its reasons, and never sends them to the writer", async () => {
    const waiting = four.result.history!.waiting;
    expect(Object.keys(waiting)).toEqual(FAILED);
    expect(waiting.ACN).toMatchObject({ runs: 1, outcome: "failed", reasons: [expect.stringContaining("[advice]"), expect.stringContaining("[advice]")] });
    // Next week: the four, and two newly withdrawn.
    const tickers = [...FAILED, "AAPL", "ABT"], next = await lane(tickers, { plan: { history: four.result.history }, writer: mockWriter((ticker) => (ticker === "ACN" ? badDraft : null)) });
    expect(next.p.jobs.map((j) => j.ticker)).toEqual([...FAILED, "AAPL", "ABT"]);
    expect(next.p.jobs[1]).toMatchObject({ ticker: "ACN", last: waiting.ACN });
    expect(next.p.jobs[4]!.last).toBeUndefined();
    expect(next.writer.batches[0]!.every((job) => !job.user.includes("advice"))).toBe(true);
    // Those that passed wait no longer; the one that failed again has waited two runs.
    expect(next.result.history!.waiting).toEqual({ ACN: expect.objectContaining({ runs: 2, outcome: "failed" }) });
    // One left out by the cap has waited too, behind those that were tried.
    const capped = laneplan(tickers, { config: config({ DEEPVALUE_MEMO_RUN_CAP_USD: (upCents(next.p.ceiling) / 100 - 0.4).toFixed(2) }), history: next.result.history });
    expect(capped.jobs[0]!.ticker).toBe("ACN");
    expect(capped.later).toHaveLength(1);
  });

  it("saves each memo complete: its evidence, basis, every figure's source and a review digest over all of it", async () => {
    const { result } = four;
    for (const [ticker, record] of Object.entries(result.records)) {
      expect(Object.keys(record)).toEqual(["digest", "savedOn", "model", "reviewedBy", "reviewDigest", "evidence", "memo", "basis", "slots"]);
      expect(sha(record.evidence)).toBe(record.digest);
      expect(record).toMatchObject({ savedOn: "2026-12-19", model: "Claude Sonnet 5.6", reviewedBy: "Astra 6.3", basis: BASIS[ticker] });
      expect(record.memo.headline).toBe(written(ticker).headline);
      const { reviewDigest, evidence, ...brief } = record;
      void evidence;
      expect(reviewDigest).toBe(await digestOf(reviewKey(ticker, brief)));
      expect(reviewDigest).not.toBe(await digestOf(reviewKey(ticker, { ...brief, slots: undefined })));
      expect(Object.values(record.slots!.figures).every((f) => f.text && f.source)).toBe(true);
    }
    // The rewritten set holds exactly these, in the historical set's order and format.
    const after = writeRewritten(SAVED, {}, result.records), parsed = JSON.parse(after) as typeof SAVED;
    expect(Object.keys(parsed)).toEqual(Object.keys(SAVED).filter((t) => result.records[t]));
    expect(parsed).toEqual(result.records);
    // The proposal's own check takes these very records, and refuses one written again on the evidence it already has.
    const historical = JSON.stringify(SAVED, null, 1) + "\n", tickers = Object.keys(parsed);
    expect(checkRewritten(historical, null, after, tickers)).toEqual(tickers);
    const again = { ...parsed, AAPL: { ...parsed.AAPL!, savedOn: "2026-12-26" } };
    expect(() => checkRewritten(historical, after, writeRewritten(SAVED, parsed, again), ["AAPL"])).toThrow(/AAPL's new memo is on the evidence of the memo it replaces/);
    expect(() => writeRewritten(SAVED, {}, { ZZZZ: result.records.AAPL! })).toThrow(/ZZZZ has no historical memo/);
  });

  it("counts what the APIs billed, and every total from each request's own cost", () => {
    const { result, drafts, p } = four;
    expect(result.spend.drafts).toBeCloseTo(18 * actualCost({ input: 2, output: 10 }, usage(6000, 1750), 0.5), 9);
    expect(result.spend.reviews).toBeCloseTo(18 * actualCost({ input: 4, output: 20 }, usage(9000, 1500)), 9);
    expect(result.spend.total).toBeLessThanOrEqual(result.spend.allowance!);
    expect(result.reserved).toBe(p.ceiling);
    expect(drafts.unknown).toEqual({ requests: 0, dollars: 0 });
  });

  it("leaves out only the memo the reviewer rejects, the one whose edit cannot be used, and the one that was never answered", async () => {
    const { result } = await lane(COMPANIES.slice(0, 6), { answer: (id, good) => (id === "m001" ? refused("s1.p1.1: the claim is backwards") : id === "m002" ? editing({ id: "headline", action: "replace", text: "The shares are worth $999 each." }) : good(id)) });
    expect(outcomes(result)).toEqual({ A: "rejected", AAPL: "failed", ABBV: "rewritten", ABNB: "rewritten", ABT: "rewritten", ACN: "rewritten" });
    expect(why(result, "A")).toBe("the reviewer rejected it: s1.p1.1: the claim is backwards");
    expect(why(result, "AAPL")).toMatch(/^the reviewer's edits could not be used \(Unsupported\): /);
    expect(result).toMatchObject({ decision: "publish", notes: ["1 of 1 edited memos failed."] });
    expect(result.rates).toEqual({ reviewed: 6, reject: 1 / 6, redraft: 0 });
  });

  it("still publishes when more than half of the drafts fail, and says so", async () => {
    const { result } = await lane(COMPANIES.slice(0, 5), { writer: mockWriter((ticker, attempt, job) => (["A", "AAPL"].includes(ticker) ? badDraft : ticker === "ABBV" ? fail(job.id, "refused", usage(5000, 40)) : null)) });
    expect(result).toMatchObject({ decision: "publish", counts: { rewritten: 2, failed: 3 } });
    expect(result.notes).toContain("More than half of the drafts failed.");
    expect(why(result, "ABBV")).toBe("draft: refused: refused");
  });

  it("defers only the memo whose evidence changed since it was drafted, whichever part of it", async () => {
    const run = await lane(COMPANIES.slice(0, 5)), changed = JSON.parse(JSON.stringify(run.stale)) as StaleList;
    delete changed.rewrite.A;
    changed.rewrite.AAPL!.digest = "0".repeat(64);
    changed.rewrite.ABBV!.basis = { ...changed.rewrite.ABBV!.basis, cik: "1" };
    // The figures its slots name, with everything else the same.
    changed.rewrite.ABNB!.slots!.atoms[0]!.label += " now";
    const result = await run.settle({ stale: changed });
    expect(outcomes(result)).toEqual({ A: "deferred", AAPL: "deferred", ABBV: "deferred", ABNB: "deferred", ABT: "rewritten" });
    expect(result).toMatchObject({ decision: "publish", counts: { attempted: 1 } });
    expect(result.history!.waiting.AAPL).toEqual({ runs: 1, outcome: "deferred", reasons: ["the data changed after it was drafted"] });
  });

  it("leaves out the second of two memos with one headline, and one on the very evidence of the memo it replaces", async () => {
    const twin = await lane(["AAPL", "ABBV", "ABT"], { writer: mockWriter((ticker) => written(ticker === "ABBV" ? "AAPL" : ticker)) });
    expect(outcomes(twin.result)).toEqual({ AAPL: "rewritten", ABBV: "failed", ABT: "rewritten" });
    expect(why(twin.result, "ABBV")).toBe("it repeats another memo's headline or summary");
    // The same run again once its memos are published.
    const saved = { ...SAVED, AAPL: twin.result.records.AAPL! }, again = await twin.settle({ saved });
    expect(why(again, "AAPL")).toBe("its evidence is that of the memo it would replace");
    expect(again.decision).toBe("publish");
  });
});

describe("memo lane: what holds the whole run", () => {
  let good: Awaited<ReturnType<typeof lane>>;
  beforeAll(async () => { good = await lane(COMPANIES.slice(0, 4)); });
  const missing = (n: number, how: (id: string, sentence: string) => SlotVerdict): NonNullable<Run["answer"]> => (id, ok) => {
    const at = id.startsWith("p") ? Number(id.slice(1)) - 1 : 9, fault = at < n ? good.p.file!.faults[at]! : null;
    return fault ? how(id, fault.sentence) : ok(id);
  };

  it("publishes nothing when the reviewer misses two of the three obvious test faults, however good the memos", async () => {
    const { result } = await lane(COMPANIES, { answer: missing(2, approved) });
    expect(result).toMatchObject({ decision: "none", records: {}, held: ["The reviewer missed, or did not review, 2 of 3 obvious test faults."], counts: { attempted: 14, rewritten: 0, failed: 14 } });
    expect(result.reasons).toEqual(result.held);
    expect(why(result, "AAPL")).toBe("reviewer approved passed, but this run published nothing");
    expect(resultSummary(result)).toMatch(/^\*\*Memo lane: held, nothing published\.\*\*/);
    // They all come back.
    expect(Object.keys(result.history!.waiting)).toHaveLength(14);
  });

  it("publishes and reports one obvious fault missed", async () => {
    const { result } = await lane(COMPANIES.slice(0, 4), { answer: missing(1, approved) });
    expect(result).toMatchObject({ decision: "publish", held: [], counts: { rewritten: 4 } });
    expect(result.notes).toEqual(["The reviewer missed, or did not review, one obvious test fault: obvious-1 (obvious fault 1)."]);
    expect(resultSummary(result)).toContain("**Missed:** obvious-1 on XXA (obvious fault 1).");
  });

  it("neither holds on a fault only a person can judge nor counts it as caught: the report quotes it", async () => {
    const { result } = await lane(COMPANIES.slice(0, 4), { answer: missing(8, (_, id) => editing({ id, action: "replace", text: "The forecast is one scenario for the business." })) });
    expect(result).toMatchObject({ decision: "publish", held: [], notes: [] });
    expect(result.faults.map((f) => f.caught)).toEqual(Array(8).fill(null));
    const summary = resultSummary(result);
    expect(summary).toContain("Test faults: 0 of 3 obvious caught, 0 missed or not reviewed, 3 to be read by hand; 0 of 5 subtle caught, 0 missed or not reviewed, 5 to be read by hand.");
    expect(summary.match(/\*\*Read by hand:\*\*/g)).toHaveLength(8);
    expect(summary).toContain("The forecast is one scenario for the business.");
    expect(Object.values(result.history!.score.answers)).toEqual(Array(5).fill(null));
  });

  it("counts an obvious fault that was never reviewed as missed, and asks a subtle one again", async () => {
    const reviews = structuredClone(good.reviews);
    for (const id of ["p1", "p2", "p4"]) Object.assign(reviews.records.find((r) => r.id === id)!, { status: "failed", slot: undefined, attempts: [{ kind: "truncated", detail: ["cut short"] }] });
    const result = await good.settle({ reviews });
    expect(result.held).toEqual(["The reviewer missed, or did not review, 2 of 3 obvious test faults."]);
    expect(Object.keys(result.history!.score.answers)).toEqual(["subtle-2", "subtle-3", "subtle-4", "subtle-5"]);
    // One alone is reported.
    const one = structuredClone(reviews);
    Object.assign(one.records.find((r) => r.id === "p1")!, good.reviews.records.find((r) => r.id === "p1")!);
    expect(await good.settle({ reviews: one })).toMatchObject({ decision: "publish", notes: [expect.stringContaining("obvious-2")] });
  });

  it("holds when code misses one of its own three faults", async () => {
    const p = structuredClone(good.p);
    expect(p.codeFaults.map((f) => [f.fault, f.caught])).toEqual([["figure", true], ["comparison", true], ["advice", true]]);
    p.codeFaults[1]!.caught = false;
    expect(await good.settle({ plan: p })).toMatchObject({ decision: "none", held: ["The code checks let through their own comparison test fault."] });
  });

  it("holds on records that are duplicated, another run's, or not what their own draft gives", async () => {
    const twice = (r: ReviewState): ReviewState => ({ ...r, records: [...r.records, structuredClone(r.records.at(-1)!)] });
    expect((await good.settle({ reviews: twice(good.reviews) })).held).toEqual(["Two review records for one request (m004)."]);
    const drafts = (edit: (d: DraftState) => void) => { const d = structuredClone(good.drafts); edit(d); return d; };
    const swapped = drafts((d) => { const [a, b] = d.records; [a!.attempts, b!.attempts] = [b!.attempts, a!.attempts]; });
    expect(await good.settle({ drafts: swapped })).toMatchObject({ decision: "none", records: {}, held: expect.arrayContaining([expect.stringMatching(/^The saved drafts\.json says that m001 answers another request/)]) });
    const other = await lane(COMPANIES.slice(4, 8));
    expect((await good.settle({ drafts: other.drafts, reviews: other.reviews })).decision).toBe("none");
    expect(await good.settle({ broken: ["The saved reviews.json was changed after it was saved."] })).toMatchObject({ decision: "none", held: ["The saved reviews.json was changed after it was saved."] });
  });

  it("does not blame the reviewer when no draft passed: it was asked nothing, and its test faults are asked again", async () => {
    const { result, sent } = await lane(COMPANIES.slice(0, 3), { writer: mockWriter(() => badDraft) });
    expect(sent).toEqual([]);
    expect(result).toMatchObject({ decision: "none", held: [], reasons: ["No memo passed review and the checks."], counts: { failed: 3 }, spend: { reviews: 0 } });
    expect(result.faults.every((f) => f.caught === null && !f.reviewed && f.how === "not reviewed: no draft passed the code checks")).toBe(true);
    expect(result.notes).toContain("More than half of the drafts failed.");
    expect(result.history!.score).toEqual(NO_SCORE);
    expect(resultSummary(result)).not.toMatch(/Missed:|Read by hand:/);
  });

  it("holds when the draft step left no record, and counts everything it could have cost", async () => {
    const result = await good.settle({ drafts: null, reviews: null });
    expect(result).toMatchObject({ decision: "none", held: [expect.stringMatching(/^The draft step ran and its record cannot be read/)], counts: { rewritten: 0 } });
    expect(result.spend).toMatchObject({ drafts: good.p.reserves.drafts, unknown: { requests: 8, dollars: good.p.reserves.drafts } });
  });

  it("turns a finished run into a held one when the set fails memos:check or the site build", () => {
    const reason = "The finished set failed memos:check or the site build, so nothing is proposed.";
    const held = holdResult(good.result, good.p, reason);
    expect(good.result.decision).toBe("publish");
    expect(held).toMatchObject({ decision: "none", records: {}, held: [reason], reasons: [reason], counts: { attempted: 4, rewritten: 0, failed: 4 } });
    expect(held.spend).toEqual(good.result.spend);
    expect(Object.values(held.history!.waiting).map((w) => w.runs)).toEqual([1, 1, 1, 1]);
    // Its reviews still count towards the reviewer's score, once.
    expect(held.history!.score).toEqual(good.result.history!.score);
  });
});

describe("memo lane: leaving a memo out by hand", () => {
  it("proposes the rest of an earlier run's memos from its own records, and keeps the one left out for the next run", async () => {
    const run = await lane(COMPANIES.slice(0, 5)), planned = { run: "400", attempt: "1" };
    const { memos, accepted } = run.result, again = { memos, accepted, reproposed: { run: "400", attempt: "1", planned, excluded: { ABBV: "its headline is thin" } } };
    expect(accepted).toEqual(["A", "AAPL", "ABBV", "ABNB", "ABT"]);
    const result = await run.settle({ again });
    expect(result.accepted).toEqual(["A", "AAPL", "ABNB", "ABT"]);
    expect(outcomes(result)).toEqual({ A: "rewritten", AAPL: "rewritten", ABBV: "excluded", ABNB: "rewritten", ABT: "rewritten" });
    expect(result).toMatchObject({ decision: "publish", counts: { rewritten: 4, excluded: 1, failed: 0 }, reproposed: { run: "400", planned } });
    // The others are the very memos the first run would have published.
    const { ABBV, ...rest } = run.result.records;
    expect(ABBV).toBeDefined();
    expect(result.records).toEqual(rest);
    expect(result.history!.waiting).toEqual({ ABBV: { runs: 1, outcome: "excluded", reasons: ["left out by hand: its headline is thin"] } });
    expect(resultSummary(result)).toContain("These are run 400's memos, proposed again without ABBV (its headline is thin). This run called nothing: the spend below is run 400's.");
    // Every test fault and record is judged again: excluding a memo gets no held run past its own hold.
    const reviews = structuredClone(run.reviews);
    for (const id of ["p1", "p2"]) reviews.records.find((r) => r.id === id)!.slot = approved();
    expect((await run.settle({ reviews, again })).decision).toBe("none");
  });
});

describe("memo lane: a run that stopped part way", () => {
  it("defers every memo when it stopped before drafting, and fails them unreviewed when it stopped before the reviews", async () => {
    const run = await lane(["AAPL", "ABBV"]), stopped = await run.settle({ drafts: null, reviews: null, stopped: "Main has moved" });
    expect(stopped).toMatchObject({ decision: "none", held: [], reasons: ["Main has moved. No calls were made."], counts: { attempted: 0, deferred: 2 }, spend: { total: 0 } });
    const unsent = await run.settle({ reviews: null, unsent: "Main has moved" });
    expect(unsent).toMatchObject({ decision: "none", held: [], reasons: ["Drafted, and not reviewed. Main has moved."], counts: { attempted: 2, failed: 2 } });
    expect(why(unsent, "AAPL")).toBe("not reviewed: Main has moved");
    // No fault was asked: none counts, and each is asked again.
    expect(unsent.history!.score).toEqual(NO_HISTORY.score);
  });

  it("never sends a second draft for one whose billing is unknown", async () => {
    const writer = mockWriter((ticker, _, job) => (ticker === "AAPL" ? { id: job.id, ok: false, kind: "timeout", message: "no answer", usage: null } : ticker === "ABBV" ? { ...fail(job.id, "errored"), usage: usage(0, 0) } as never : null));
    const run = await lane(["AAPL", "ABBV", "ABT"], { writer });
    // The one whose bill is known to be nothing is asked for again; the one that may have been billed is not.
    expect(writer.batches[1]!.map((j) => j.id.slice(0, 7))).toEqual([`${idOf(run.p, "ABBV")}-a2`]);
    expect(run.drafts.records[0]!.attempts).toHaveLength(1);
    expect(run.drafts.unknown.requests).toBe(1);
    expect(run.result.counts).toMatchObject({ rewritten: 1, failed: 2 });
  });
});

describe("memo lane: the reviewer's score", () => {
  it("asks the committed faults: 12 obvious and 20 subtle, each still standing in its own sentence of a memo that passes the checks", () => {
    const committed = JSON.parse(readFileSync(FAULTS_FILE, "utf8")) as FaultFile;
    expect(faultFileProblem(committed, config())).toBeNull();
    expect(new Set(committed.faults.map((f) => f.ticker)).size).toBe(19);
    // At the limits the lane runs with, not only the test's.
    expect(laneplan(["AAPL"], { faults: { value: committed } }).decision).toBe("go");
    const moved = structuredClone(committed);
    moved.faults[0]!.wrong += " indeed";
    expect(faultFileProblem(moved, config())).toMatch(/do not match their digest/);
  });

  const answered = (n: number, caught: (i: number) => boolean | null) => Array.from({ length: n }, (_, i) => ({ id: `subtle-${i + 1}`, kind: "subtle" as const, ticker: "XXA", about: "", how: "", reviewed: true, caught: caught(i) }));
  it("alarms at four certain misses of 20, never at answers only a person can read, and counts alarms in a row", () => {
    const three = scored(NO_SCORE, answered(20, (i) => i >= 3)), four = scored(three, answered(20, (i) => i >= 4));
    expect(three).toEqual({ answers: {}, last: { caught: 17, missed: 3, unread: 0, of: 20, alarm: false }, alarms: 0 });
    expect(four).toMatchObject({ last: { missed: 4, alarm: true }, alarms: 1 });
    expect(scored(four, answered(20, () => false)).alarms).toBe(2);
    expect(scored(four, answered(20, () => null))).toMatchObject({ last: { caught: 0, unread: 20, alarm: false }, alarms: 0 });
    // Not full yet: nothing is scored, and the last full score stands.
    expect(scored(four, answered(5, () => true))).toMatchObject({ last: four.last, alarms: 1 });
  });
});

