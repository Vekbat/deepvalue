// The memo lane end to end on saved data with mock drafting and reviewing services: no key, no network, no spend.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MEMO_SYSTEM, memoUserMessage } from "../../src/ai/memo";
import { digestOf, reviewKey } from "../../src/workspace/brief";
import { actualCost, draftCeiling, NO_USAGE, reviewCeiling } from "../../scripts/memos/budget";
import { assemble, draft, draftRequest, historicalPool, LANE_RULES, plan, review, reviewBatchRequests, reviewReserve, writeRewritten, type Plan } from "../../scripts/memos/lane";
import { REVIEW_SYSTEM } from "../../scripts/memos/review";
import { resultSummary } from "../../scripts/memos/status";
import { replayDrafts, replayMarkdown } from "../../scripts/memos/replay";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import { checkRewritten } from "../../scripts/memos/allowed.mjs";
import {
  approve, BASIS, config, draftedMemo, fail, KEYS, mockDrafter, mockReviewer, NAMES, reject, reviewPayload, rewriteInput, SAVED, savedMemo, staleList, tickerOf, usage,
} from "../helpers/memoLane";

const TICKERS = ["A", "AAPL", "ABBV", "ABNB", "ABT", "ACGL", "ACN", "ADBE", "ADI", "ADM"];
// One clock for every step, whatever the real date: the plan's month, the deadlines and the drafts' and reviews' times.
const NOW = Date.parse("2026-12-18T15:00:00Z");
const testNow = () => new Date(NOW);
const later = () => new Date(NOW + 3_600_000);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

function planFor(tickers: readonly string[], options: { env?: Record<string, string>; keys?: typeof KEYS; monthToDate?: number | null; open?: string | null; held?: string[] } = {}) {
  const stale = staleList(tickers, options.held);
  const cfg = config(options.env);
  const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: options.keys ?? KEYS,
    monthToDate: options.monthToDate === undefined ? 0 : options.monthToDate, openProposal: options.open ?? null, seed: "test-seed", month: "2026-12" });
  return { stale, cfg, p };
}

async function runLane(tickers: readonly string[], drafter = mockDrafter(), reviewer = mockReviewer(), options: Parameters<typeof planFor>[1] & { mutate?: (p: Plan) => Plan } = {}) {
  const planned = planFor(tickers, options);
  const p = options.mutate ? options.mutate(planned.p) : planned.p;
  const { stale, cfg } = planned;
  const drafts = await draft(p, stale.rewrite, cfg, drafter.provider, { deadline: later(), classify: batchFailure, now: testNow });
  const reviews = await review(p, drafts, stale.rewrite, cfg, reviewer.provider, { now: testNow });
  const result = await assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-19" });
  return { p, drafts, reviews, result, drafter, reviewer, cfg, stale };
}

describe("memo lane: the plan calls nothing unless every switch allows it", () => {
  it.each([
    ["paid AI is off", { env: { DEEPVALUE_MEMO_AI: "false" } }, /Paid AI is off/],
    ["the operator stop is on", { env: { DEEPVALUE_STOP: "true" } }, /DEEPVALUE_STOP is true/],
    ["no Anthropic key", { keys: { anthropic: false, openai: true } }, /No ANTHROPIC_API_KEY in the memo-ai environment/],
    ["no keys at all", { keys: { anthropic: false, openai: false } }, /No ANTHROPIC_API_KEY or OPENAI_API_KEY/],
    ["a malformed reviewer price", { env: { DEEPVALUE_MEMO_REVIEWER_PRICE: "astra" } }, /No price is configured for the reviewer gpt-6\.3-astra/],
    ["a price for another model", { env: { DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.2-astra:1/8" } }, /No price is configured for the reviewer/],
    ["an open proposal", { open: "https://github.com/Vekbat/deepvalue/pull/99" }, /still open/],
    ["an unreadable ledger", { monthToDate: null }, /could not be read from the ledger/],
    ["a run cap below one memo", { env: { DEEPVALUE_MEMO_RUN_CAP_USD: "0.05" } }, /Spending cap reached/],
    ["a spent month", { monthToDate: 199.99 }, /Spending cap reached/],
  ] as const)("stops when %s, and no provider is called", async (_, options, reason) => {
    const lane = await runLane(["AAPL", "ABBV"], mockDrafter(), mockReviewer(), options as Parameters<typeof planFor>[1]);
    expect(lane.p.decision).toBe("stop");
    expect(lane.p.reasons.join(" ")).toMatch(reason);
    expect(lane.p.reasons.join(" ")).toMatch(/No calls were made/);
    expect(lane.p.jobs).toEqual([]);
    expect(lane.drafter.batches).toEqual([]);
    expect(lane.reviewer.calls).toEqual([]);
    expect(lane.result.decision).toBe("none");
    expect(lane.result.records).toEqual({});
    expect(lane.result.spend.total).toBe(0);
  });

  it("stops with nothing to rewrite", () => {
    expect(planFor([]).p.reasons).toEqual(["No withdrawn memo to rewrite."]);
  });

  it("checks the keys before anything else that needs the network", () => {
    // No key: the plan stops before the ledger or the open proposals would be read.
    const { p } = planFor(["AAPL"], { keys: { anthropic: false, openai: false }, monthToDate: null, open: "x" });
    expect(p.reasons).toEqual(["No ANTHROPIC_API_KEY or OPENAI_API_KEY in the memo-ai environment. No calls were made."]);
  });

  it("refuses a malformed cap rather than reading it as no cap", () => {
    expect(() => config({ DEEPVALUE_MEMO_RUN_CAP_USD: "sixty" })).toThrow(/^DEEPVALUE_MEMO_RUN_CAP_USD must be a plain dollar amount/);
    expect(() => config({ DEEPVALUE_MEMO_MONTH_CAP_USD: "-5" })).toThrow(/^DEEPVALUE_MEMO_MONTH_CAP_USD must be a plain dollar amount/);
  });

  it("attempts what the caps allow, oldest first, and defers the rest with reasons", () => {
    const tickers = ["AAPL", "ABBV", "ABNB", "ABT", "ACGL"];
    const open = planFor(tickers);
    expect(open.p.decision).toBe("go");
    const costs = tickers.map((t) => draftCeiling(open.cfg.drafter, MEMO_SYSTEM, draftRequest(open.stale.rewrite[t]!)) +
      reviewReserve(open.cfg, { company: NAMES[t]!, ticker: t, asOf: open.stale.rewrite[t]!.asOf, facts: open.stale.rewrite[t]!.facts }));
    const fixed = open.p.ceiling - costs.reduce((a, b) => a + b, 0);
    expect(fixed).toBeGreaterThan(0);
    const cap = Math.ceil((fixed + costs[0]! + costs[1]!) * 100) / 100;
    const capped = planFor(tickers, { env: { DEEPVALUE_MEMO_RUN_CAP_USD: cap.toFixed(2) }, held: ["ACN"] });
    expect(capped.p.decision).toBe("go");
    expect(capped.p.jobs.map((j) => j.ticker)).toEqual(["AAPL", "ABBV"]);
    expect(capped.p.ceiling).toBeLessThanOrEqual(capped.p.allowance!.dollars);
    expect(capped.p.deferred).toEqual([
      ...["ABNB", "ABT", "ACGL"].map((ticker) => ({ ticker, reason: "spending cap: left dated or withdrawn for a later run" })),
      { ticker: "ACN", reason: "withheld pending SEC review: no memo until the hold clears" },
    ]);
    // The month cap binds the same way: the month cap less what the ledger shows.
    const month = planFor(tickers, { monthToDate: open.cfg.monthCap - cap });
    expect(month.p.allowance!.dollars).toBeCloseTo(cap, 6);
    expect(month.p.jobs).toHaveLength(2);
  });

  it("plants three faults, one per issuer, in historical memos", () => {
    const { p } = planFor(TICKERS, { held: ["ADP"] });
    expect(p.planted.map((x) => x.fault).sort()).toEqual(["advice", "comparison", "figure"]);
    expect(p.planted.map((x) => x.id)).toEqual(["p1", "p2", "p3"]);
    expect(new Set(p.planted.map((x) => x.ticker)).size).toBe(3);
    // Each is a Dec 11 memo with exactly one fault, read against its own Dec 11 evidence.
    for (const x of p.planted) expect(x.evidence.asOf).toBe("2026-12-11");
  });

  it("still plants three faults when every memo is withdrawn (the empty-pool repro)", () => {
    const all = Object.keys(SAVED);
    const { p } = planFor(all.slice(0, 450), { held: all.slice(450) });
    expect(p.planted.map((x) => x.fault).sort()).toEqual(["advice", "comparison", "figure"]);
    expect(p.decision).toBe("go");
  });

  it("plants only in historical records that verify as reviewed", () => {
    const pool = historicalPool(SAVED, NAMES);
    expect(pool).toHaveLength(Object.keys(SAVED).length);
    const tampered: typeof SAVED = {
      ...SAVED,
      AAPL: { ...SAVED.AAPL!, evidence: SAVED.AAPL!.evidence + " " },
      ABBV: { ...SAVED.ABBV!, memo: { ...SAVED.ABBV!.memo, summary: "Edited." } },
      ABT: { ...SAVED.ABT!, basis: BASIS.ABT },
      ACN: { ...SAVED.ACN!, reviewedBy: undefined },
    };
    const names = { ...NAMES };
    delete names.ADBE;
    expect(historicalPool(tampered, names).map((c) => c.ticker).filter((t) => ["AAPL", "ABBV", "ABT", "ACN", "ADBE"].includes(t))).toEqual([]);
    expect(historicalPool(tampered, names)).toHaveLength(Object.keys(SAVED).length - 5);
  });
});

describe("memo lane: drafting, review and the gates with mock providers", () => {
  it("rewrites approved memos as complete records that re-pin on their evidence", async () => {
    const tickers = TICKERS.slice(0, 5);
    const lane = await runLane(tickers);
    expect(lane.p.decision).toBe("go");
    expect(lane.drafter.batches).toHaveLength(1);
    expect(lane.drafter.batches[0]!.map((job) => job.system)).toEqual(tickers.map(() => MEMO_SYSTEM));
    // The planted memos are reviewed before any new memo.
    expect(lane.reviewer.calls.slice(0, 3).map((c) => c.id).sort()).toEqual(["p1", "p2", "p3"]);
    expect(lane.reviewer.calls).toHaveLength(8);
    const { result } = lane;
    expect(result.decision).toBe("publish");
    expect(result.reasons).toEqual([]);
    expect(result.planted.every((x) => x.code === "caught" && x.reviewer === "reject" && x.reviewerCaught)).toBe(true);
    expect(Object.keys(result.records).sort()).toEqual([...tickers].sort());
    for (const ticker of tickers) {
      const record = result.records[ticker]!;
      expect(Object.keys(record)).toEqual(["digest", "savedOn", "model", "reviewedBy", "reviewDigest", "evidence", "memo", "basis"]);
      expect(sha(record.evidence)).toBe(record.digest);
      expect(record).toMatchObject({ savedOn: "2026-12-19", model: "Claude Sonnet 5.6", reviewedBy: "Astra 6.3", basis: BASIS[ticker] });
      // The review digest binds the whole basis too, so no field of it can change without a fresh review.
      expect(record.reviewDigest).toBe(await digestOf(reviewKey(ticker, { digest: record.digest, savedOn: record.savedOn, model: record.model, reviewedBy: record.reviewedBy, memo: record.memo, basis: record.basis })));
      expect(record.reviewDigest).not.toBe(await digestOf(reviewKey(ticker, { digest: record.digest, savedOn: record.savedOn, model: record.model, reviewedBy: record.reviewedBy, memo: record.memo })));
    }
    expect(result.counts).toMatchObject({ attempted: 5, rewritten: 5, rejected: 0, failed: 0 });
    // Spend from the usage fields: drafts at half the list price, reviews at the configured price.
    expect(result.spend.drafts).toBeCloseTo(5 * actualCost({ input: 2, output: 10 }, usage(5000, 3000), 0.5), 9);
    expect(result.spend.reviews).toBeCloseTo(8 * actualCost({ input: 4, output: 20 }, usage(6000, 2000)), 9);
    expect(result.spend.total).toBeLessThanOrEqual(result.spend.allowance!);

    // The rewritten set holds exactly the new records, in the historical set's order and the file's own format; the
    // historical set is never written.
    const historical = JSON.stringify(SAVED, null, 1) + "\n";
    const after = writeRewritten(SAVED, {}, result.records);
    const parsed = JSON.parse(after) as typeof SAVED;
    expect(Object.keys(parsed)).toEqual(Object.keys(SAVED).filter((t) => tickers.includes(t)));
    expect(parsed).toEqual(result.records);
    expect(after).toBe(JSON.stringify(parsed, null, 1) + "\n");
    // Here the "fresh" evidence is the old evidence, which the proposal guard refuses: a new memo needs new evidence.
    expect(() => checkRewritten(historical, null, after, tickers)).toThrow(/on the evidence of the memo it replaces/);
  });

  it("retries a partial batch failure once, with feedback, and publishes when 20% or fewer fail", async () => {
    const [errored, refused, invalid, advice, timeout, truncated, expired, figure] = TICKERS;
    const drafter = mockDrafter((job, attempt, ticker) => {
      if (attempt === 1 && ticker === errored) return fail(job.id, "errored");
      if (ticker === refused) return fail(job.id, "refused", usage(5000, 40));
      if (attempt === 1 && ticker === invalid) return { id: job.id, ok: true, value: { headline: "Not a memo" }, usage: usage(5000, 100) };
      if (attempt === 1 && ticker === advice) {
        const memo = savedMemo(ticker!);
        memo.summary += " Investors should buy the shares.";
        return { id: job.id, ok: true, value: memo, usage: usage(5000, 3000) };
      }
      if (ticker === timeout) return fail(job.id, "timeout");
      if (attempt === 1 && ticker === truncated) return fail(job.id, "truncated", usage(5000, 16000));
      if (attempt === 1 && ticker === expired) return fail(job.id, "expired");
      if (attempt === 1 && ticker === figure) {
        const memo = savedMemo(ticker!);
        memo.sections[0]!.paragraphs[0] += " The model's value is $9,876.54 per share.";
        return { id: job.id, ok: true, value: memo, usage: usage(5000, 3000) };
      }
      return "memo";
    });
    const lane = await runLane(TICKERS, drafter);
    expect(drafter.batches).toHaveLength(2);
    const retried = drafter.batches[1]!;
    expect(retried.map((j) => j.id)).toEqual(["m001-a2", "m003-a2", "m004-a2", "m005-a2", "m006-a2", "m007-a2", "m008-a2"]);
    // A refusal is not retried. A draft that failed the checks is redrafted, told what failed.
    const adviceRetry = retried.find((j) => j.user.includes(`(${advice})`))!;
    expect(adviceRetry.user).toMatch(/An earlier draft from these facts broke these rules/);
    expect(adviceRetry.user).toMatch(/- advice: /);
    expect(retried.find((j) => j.user.includes(`(${figure})`))!.user).toMatch(/- figure: /);
    expect(retried.find((j) => j.user.includes(`(${errored})`))!.user).not.toMatch(/broke these rules/);

    const { result } = lane;
    expect(result.decision).toBe("publish");
    const outcome = Object.fromEntries(result.memos.map((m) => [m.ticker, m]));
    expect(outcome[refused!]!.outcome).toBe("failed");
    expect(outcome[refused!]!.detail.join(" ")).toMatch(/draft: refused/);
    expect(outcome[timeout!]!.outcome).toBe("failed");
    expect(outcome[timeout!]!.detail.join(" ")).toMatch(/draft: timeout.*draft: timeout/);
    for (const t of [errored, invalid, advice, truncated, expired, figure]) expect(outcome[t!]!.outcome).toBe("rewritten");
    expect(outcome[invalid!]!.detail.join(" ")).toMatch(/draft: checks \(shape: /);
    expect(result.counts).toMatchObject({ attempted: 10, rewritten: 8, failed: 2 });
    expect(Object.keys(result.records)).toHaveLength(8);
    // Billed failures count: the refusal's and the truncation's usage are in the spend.
    // Attempt 1: the refusal (40), the invalid draft (100), the truncation (16,000) and four memos of 3,000 (two
    // failed the checks); attempt 2: six memos of 3,000 and one timeout.
    expect(lane.drafts.usage.outputTokens).toBe(40 + 100 + 16000 + 4 * 3000 + 6 * 3000);
  });

  it("publishes nothing when more than 20% fail", async () => {
    const refuse = new Set(TICKERS.slice(0, 3));
    const lane = await runLane(TICKERS, mockDrafter((job, _a, ticker) => (refuse.has(ticker) ? fail(job.id, "refused") : "memo")));
    expect(lane.result.decision).toBe("none");
    expect(lane.result.reasons).toEqual(["3 of 10 memos failed, more than 20%, so none is published."]);
    expect(lane.result.records).toEqual({});
    expect(lane.result.counts).toMatchObject({ rewritten: 0, failed: 10 });
  });

  it.each([
    ["approves a planted fault", (job: { id: string }) => (job.id === "p2" ? approve() : undefined), /The reviewer approved the planted/],
    ["cannot review a planted fault", (job: { id: string }) => (job.id === "p1" ? fail(job.id, "timeout") : undefined), /was not reviewed, so the reviewer is untested/],
    ["refuses a planted fault", (job: { id: string }) => (job.id === "p3" ? fail(job.id, "refused") : undefined), /was not reviewed/],
  ])("publishes nothing, and reviews no new memo, when the reviewer %s", async (_, script, reason) => {
    const reviewer = mockReviewer((job) => script(job) ?? (job.id.startsWith("p") ? reject() : approve()));
    const lane = await runLane(TICKERS.slice(0, 4), mockDrafter(), reviewer);
    expect(lane.result.decision).toBe("none");
    expect(lane.result.reasons.join(" ")).toMatch(reason);
    expect(reviewer.calls.every((c) => c.id.startsWith("p"))).toBe(true);
    expect(lane.reviews.records.filter((r) => !r.planted).every((r) => r.status === "skipped")).toBe(true);
    expect(lane.result.records).toEqual({});
  });

  it("does not count edits to a planted fault as catching it, even edits that pass the checks", async () => {
    const reviewer = mockReviewer((job) => job.id.startsWith("p")
      ? { verdict: "edits", rules: [6], reasons: ["Tidy"], edits: [{ part: "headline", section: null, paragraph: null, find: reviewPayload(job)!.memo.headline.split(" ")[0]!, replace: "Note:" }] }
      : approve());
    const lane = await runLane(TICKERS.slice(0, 3), mockDrafter(), reviewer);
    expect(lane.result.planted.every((x) => x.reviewer === "edits" && !x.reviewerCaught)).toBe(true);
    expect(lane.result.decision).toBe("none");
    expect(lane.result.reasons.join(" ")).toMatch(/returned edits for the planted .* fault instead of rejecting it/);
    expect(reviewer.calls.every((c) => c.id.startsWith("p"))).toBe(true);
  });

  it("publishes nothing when the reviewer swaps the planted advice for other advice (the strong-buy repro)", async () => {
    // Figure and comparison are rejected; the advice plant is "fixed" into a sentence the code checks then let through.
    const { p } = planFor(TICKERS.slice(0, 3));
    const advice = p.planted.find((x) => x.fault === "advice")!;
    const reviewer = mockReviewer((job) => {
      if (job.id === advice.id) {
        return { verdict: "edits", rules: [5], reasons: ["Softer wording"], edits: [{ part: "summary", section: null, paragraph: null, find: advice.planted, replace: "The stock is a strong buy." }] };
      }
      return job.id.startsWith("p") ? reject() : approve();
    });
    const lane = await runLane(TICKERS.slice(0, 3), mockDrafter(), reviewer);
    expect(lane.result.planted.find((x) => x.fault === "advice")).toMatchObject({ code: "caught", reviewer: "edits", reviewerCaught: false });
    expect(lane.result.decision).toBe("none");
    expect(lane.result.records).toEqual({});
    expect(lane.reviews.records.filter((r) => !r.planted).every((r) => r.status === "skipped")).toBe(true);
  });

  it("publishes nothing when the reviewer rejects a planted fault for another reason than its fault", async () => {
    const { p } = planFor(TICKERS.slice(0, 3));
    const figure = p.planted.find((x) => x.fault === "figure")!;
    // Rule 1 (an unsupported figure) is the one the figure plant breaks; rejecting it under rule 6 alone does not count.
    const reviewer = mockReviewer((job) => job.id === figure.id ? reject([6]) : job.id.startsWith("p") ? reject() : approve());
    const lane = await runLane(TICKERS.slice(0, 3), mockDrafter(), reviewer);
    expect(lane.result.decision).toBe("none");
    expect(lane.result.reasons).toContain("The reviewer rejected the planted figure fault without naming rule 1, the rule it breaks.");
    expect(reviewer.calls.every((c) => c.id.startsWith("p"))).toBe(true);
  });

  it("publishes nothing unless exactly one fault of each type was planted", async () => {
    const lane = await runLane(TICKERS.slice(0, 3), mockDrafter(), mockReviewer(), {
      mutate: (p) => ({ ...p, planted: [p.planted[0]!, { ...p.planted[1]!, fault: p.planted[0]!.fault }, p.planted[2]!] }),
    });
    expect(lane.result.decision).toBe("none");
    expect(lane.result.reasons).toContain("The run did not plant exactly one figure, one comparison and one advice fault.");
  });

  it("applies a reviewer's exact edits, checks again, and rejects what fails", async () => {
    const [edited, broken, missing, rejected] = TICKERS;
    const firstWords = (t: string) => savedMemo(t).summary.split(" ").slice(0, 3).join(" ");
    const reviewer = mockReviewer((job) => {
      if (job.id.startsWith("p")) return reject();
      const ticker = tickerOf(job);
      if (ticker === edited) return { verdict: "edits", rules: [6], reasons: ["Plainer opening"], edits: [{ part: "summary", section: null, paragraph: null, find: firstWords(edited!), replace: firstWords(edited!) }] };
      if (ticker === broken) return { verdict: "edits", rules: [1], reasons: ["Adds a figure"], edits: [{ part: "summary", section: null, paragraph: null, find: firstWords(broken!), replace: "At $1,234.56, " + firstWords(broken!) }] };
      if (ticker === missing) return { verdict: "edits", rules: [6], reasons: ["Fix"], edits: [{ part: "caveat", section: null, paragraph: 1, find: "text that is not there", replace: "" }] };
      if (ticker === rejected) return reject();
      return approve();
    });
    const lane = await runLane(TICKERS.slice(0, 5), mockDrafter(), reviewer);
    const outcome = Object.fromEntries(lane.result.memos.map((m) => [m.ticker, m]));
    // The edited memo passed, but the run publishes nothing (below), so it is not rewritten.
    expect(outcome[edited!]).toMatchObject({ outcome: "failed" });
    expect(outcome[edited!]!.detail.slice(-2)).toEqual(["reviewer edits applied (1)", "passed, but this run published nothing"]);
    expect(outcome[broken!]!.outcome).toBe("rejected");
    expect(outcome[broken!]!.detail.join(" ")).toMatch(/failed the code checks after review: figure: /);
    expect(outcome[missing!]!.outcome).toBe("rejected");
    expect(outcome[missing!]!.detail.join(" ")).toMatch(/edits did not apply: .*not in that part/);
    expect(outcome[rejected!]!.outcome).toBe("rejected");
    // Three of five fail: more than 20%, so nothing publishes.
    expect(lane.result.decision).toBe("none");
  });

  it("retries an invalid verdict once, then fails that memo", async () => {
    const target = TICKERS[0]!;
    const reviewer = mockReviewer((job) => job.id.startsWith("p") ? reject()
      : tickerOf(job) === target ? { id: job.id, ok: true, value: { verdict: "approve", rules: [], reasons: [], edits: [] }, usage: usage(6000, 50) } : approve());
    const lane = await runLane(TICKERS.slice(0, 6), mockDrafter(), reviewer);
    const record = lane.reviews.records.find((r) => r.ticker === target && !r.planted)!;
    expect(record.status).toBe("failed");
    expect(record.attempts.map((a) => a.kind)).toEqual(["invalid", "invalid"]);
    expect(lane.result.memos.find((m) => m.ticker === target)!.outcome).toBe("failed");
    expect(lane.result.decision).toBe("publish");
    expect(lane.result.counts).toMatchObject({ rewritten: 5, failed: 1 });
  });

  it("never lets reviews pass the allowance: a review that would is not made", async () => {
    const reviewer = mockReviewer();
    const lane = await runLane(TICKERS.slice(0, 2), mockDrafter(), reviewer, { mutate: (p) => ({ ...p, allowance: { ...p.allowance!, dollars: 0.12 } }) });
    expect(reviewer.calls).toEqual([]);
    expect(lane.reviews.records.filter((r) => r.planted).every((r) => r.attempts[0]!.kind === "cap")).toBe(true);
    expect(lane.result.decision).toBe("none");
    expect(lane.result.spend.total).toBeLessThanOrEqual(0.12);
  });

  it("stores only the memo schema's fields from a draft", async () => {
    const lane = await runLane(["AAPL", "ABBV"], mockDrafter((job, _a, ticker) => ({ id: job.id, ok: true, value: { ...draftedMemo(ticker), injected: "x" }, usage: usage(5000, 3000) })));
    expect(lane.result.decision).toBe("publish");
    expect(Object.keys(lane.result.records.AAPL!.memo)).toEqual(["headline", "summary", "sections", "caveats"]);
  });

  it("starts no review after the review deadline, and records why", async () => {
    const { p, stale, cfg } = planFor(TICKERS.slice(0, 2));
    const drafts = await draft(p, stale.rewrite, cfg, mockDrafter().provider, { deadline: later(), classify: batchFailure, now: testNow });
    const reviewer = mockReviewer();
    const reviews = await review(p, drafts, stale.rewrite, cfg, reviewer.provider, { deadline: new Date(0), now: testNow });
    expect(reviewer.calls).toEqual([]);
    expect(reviews.records.filter((r) => r.planted).map((r) => r.attempts)).toEqual(Array(3).fill([{ kind: "timeout", detail: ["Not started before the review deadline"] }]));
    const result = await assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-19" });
    expect(result.decision).toBe("none");
  });

  it("classifies a batch that cannot be sent as one failure for every memo", async () => {
    const drafter = { batches: [] as unknown[], provider: { draft: async () => { throw new Error("socket hang up"); } } };
    const lane = await runLane(TICKERS.slice(0, 2), drafter as unknown as ReturnType<typeof mockDrafter>);
    expect(lane.drafts.records.every((r) => r.status === "failed" && r.attempts.map((a) => a.kind).join() === "errored")).toBe(true);
    expect(lane.result.decision).toBe("none");
  });
});

describe("memo lane: a request whose billing cannot be confirmed keeps its whole reservation", () => {
  const ALL = Object.keys(SAVED).slice(0, 120);

  it("counts every timed-out review at its ceiling, so retries cannot take the run past its allowance (the $140 month repro)", async () => {
    // $140 spent this month, a $60 run cap and a $200 month cap: $60 to spend. Every first review attempt times out,
    // and a timed-out request may still have run and been billed; every retry succeeds. Synchronous reviews, at twice
    // the Batch price set: the official $8/$40.
    const env = { DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/20", DEEPVALUE_MEMO_RUN_CAP_USD: "60", DEEPVALUE_MEMO_MONTH_CAP_USD: "200", DEEPVALUE_MEMO_REVIEW_MODE: "sync" };
    const reviewer = mockReviewer((job, attempt) => attempt === 1 ? { id: job.id, ok: false, kind: "timeout", message: "The review timed out", usage: null }
      : job.id.startsWith("p") ? reject() : approve());
    const lane = await runLane(ALL, mockDrafter(), reviewer, { env, monthToDate: 140 });
    const { p, cfg, drafts, reviews, result } = lane;
    expect(p.allowance!.dollars).toBe(60);
    expect(p.jobs.length).toBeGreaterThan(30);
    const ceiling = (id: string) => reviewCeiling(cfg.reviewer, REVIEW_SYSTEM, reviewer.calls.find((c) => c.id === id)!.user);
    // What the run records: drafts at their usage, each timed-out review at its ceiling, each answered one at its usage.
    const timedOut = reviewer.calls.filter((c, n) => reviewer.calls.findIndex((d) => d.id === c.id) === n);
    const answered = reviewer.calls.filter((c, n) => reviewer.calls.findIndex((d) => d.id === c.id) !== n);
    const worst = drafts.spent + timedOut.reduce((sum, c) => sum + ceiling(c.id), 0) + answered.length * actualCost({ input: 8, output: 40 }, usage(6000, 2000));
    expect(reviews.unknown.requests).toBe(timedOut.length);
    expect(result.spend.total).toBeCloseTo(worst, 9);
    expect(result.spend.unknown.requests).toBe(timedOut.length);
    // Before, a timed-out request was recorded at nothing: the ledger would have shown only the answered reviews.
    const reported = drafts.spent + answered.length * actualCost({ input: 8, output: 40 }, usage(6000, 2000));
    expect(result.spend.total - reported).toBeGreaterThan(20);
    // Even if every timed-out request ran and was billed in full, the run stayed within its $60.
    expect(result.spend.total).toBeLessThanOrEqual(60);
  });

  it("stops reviewing at the cap when timed-out reviews use it up", async () => {
    const env = { DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/20", DEEPVALUE_MEMO_RUN_CAP_USD: "60", DEEPVALUE_MEMO_MONTH_CAP_USD: "200", DEEPVALUE_MEMO_REVIEW_MODE: "sync" };
    // Every attempt times out: each memo's review costs two ceilings, and the plan held back one.
    const reviewer = mockReviewer((job) => job.id.startsWith("p") ? reject()
      : { id: job.id, ok: false, kind: "timeout", message: "The review timed out", usage: null });
    const lane = await runLane(ALL, mockDrafter(), reviewer, { env, monthToDate: 140 });
    expect(lane.result.spend.total).toBeLessThanOrEqual(60);
    const capped = lane.reviews.records.filter((r) => r.attempts.some((a) => a.kind === "cap"));
    expect(capped.length).toBeGreaterThan(0);
    expect(capped.every((r) => r.attempts.at(-1)!.detail[0] === "No review: the spending cap leaves no room for it")).toBe(true);
    expect(lane.result.decision).toBe("none");
  });

  it("counts a review whose answer has no usage at its ceiling", async () => {
    const reviewer = mockReviewer((job) => ({ id: job.id, ok: true, value: job.id.startsWith("p") ? reject() : approve(), usage: null }));
    const lane = await runLane(TICKERS.slice(0, 3), mockDrafter(), reviewer);
    const ceilings = reviewer.calls.reduce((sum, c) => sum + reviewCeiling(lane.cfg.reviewer, REVIEW_SYSTEM, c.user), 0);
    expect(lane.reviews.spent).toBeCloseTo(ceilings, 9);
    expect(lane.reviews.unknown).toEqual({ requests: 6, dollars: lane.reviews.spent });
    expect(lane.reviews.records.find((r) => !r.planted)!.attempts[0]!.detail).toEqual(["billing unknown, counted at its ceiling"]);
    expect(lane.result.decision).toBe("publish");
  });

  it("counts every request of a batch that may exist at its ceiling, and of one the API refused at nothing", async () => {
    const tickers = TICKERS.slice(0, 3);
    const ceilings = (lane: Awaited<ReturnType<typeof runLane>>) => lane.p.jobs.reduce((sum, job) =>
      sum + draftCeiling(lane.cfg.drafter, MEMO_SYSTEM, draftRequest(lane.stale.rewrite[job.ticker]!)), 0);
    const timeout = { batches: [] as unknown[], provider: { draft: async () => { throw new (await import("@anthropic-ai/sdk")).default.APIConnectionTimeoutError(); } } };
    const lost = await runLane(tickers, timeout as unknown as ReturnType<typeof mockDrafter>);
    // The first batch may be running: its three requests count at their ceilings. None is asked for again while it may.
    expect(lost.drafts.unknown.requests).toBe(3);
    expect(lost.drafts.spent).toBeCloseTo(ceilings(lost), 9);
    expect(lost.result.spend.total).toBeLessThanOrEqual(lost.p.allowance!.dollars);
    const refused = { batches: [] as unknown[], provider: { draft: async () => {
      const Anthropic = (await import("@anthropic-ai/sdk")).default;
      throw new Anthropic.AuthenticationError(401, undefined, "bad", new Headers());
    } } };
    const none = await runLane(tickers, refused as unknown as ReturnType<typeof mockDrafter>);
    expect(none.drafts).toMatchObject({ spent: 0, unknown: { requests: 0, dollars: 0 } });
  });

  it("counts a request with no result at its ceiling, and sends no redraft batch too close to the deadline", async () => {
    const { p, stale, cfg } = planFor(TICKERS.slice(0, 3));
    const [first, second] = TICKERS;
    const drafter = mockDrafter((job, attempt, ticker) => ticker === first ? { id: job.id, ok: false, kind: "timeout", message: "The batch had not ended", usage: null } : ticker === second ? fail(job.id, "expired", NO_USAGE) : "memo");
    let clock = Date.parse("2026-12-19T12:00:00Z");
    const deadline = new Date(clock + 150 * 60_000);
    // The first batch takes until 15 minutes before the deadline.
    const timed = { provider: { draft: async (jobs: Parameters<typeof drafter.provider.draft>[0], d: Date) => { clock = deadline.getTime() - 15 * 60_000; return drafter.provider.draft(jobs, d); } } };
    const drafts = await draft(p, stale.rewrite, cfg, timed.provider, { deadline, classify: batchFailure, now: () => new Date(clock) });
    expect(drafter.batches).toHaveLength(1);
    const a = drafts.records.find((r) => r.ticker === "A")!;
    // Its bill is unknown, so it is not asked for again whatever the time; the one the batch never ran is, given time.
    expect(a.attempts).toEqual([{ kind: "timeout", detail: ["The batch had not ended", "billing unknown, counted at its ceiling"] }]);
    expect(drafts.records.find((r) => r.ticker === second)!.attempts.at(-1)).toEqual({ kind: "timeout", detail: ["No redraft: too little time before the drafting deadline"] });
    const ceilingA = draftCeiling(cfg.drafter, MEMO_SYSTEM, draftRequest(stale.rewrite.A!));
    expect(drafts.unknown).toEqual({ requests: 1, dollars: ceilingA });
    expect(drafts.spent).toBeCloseTo(ceilingA + actualCost({ input: 2, output: 10 }, usage(5000, 3000), 0.5), 9);
  });

  it("never reports a known-free request as anything but free", async () => {
    const drafter = mockDrafter((job) => fail(job.id, "expired", NO_USAGE));
    const lane = await runLane(TICKERS.slice(0, 2), drafter);
    expect(lane.drafts).toMatchObject({ spent: 0, unknown: { requests: 0, dollars: 0 } });
    expect(lane.reviewer.calls).toEqual([]);
    expect(reviewBatchRequests(lane.p, lane.drafts, lane.stale.rewrite, lane.cfg, testNow())).toEqual({ jobs: [], requests: [], unsent: [] });
    expect(lane.result.decision).toBe("none");
  });
});

describe("memo lane: the drafter's request", () => {
  it("is the same, byte for byte, as before the facts were escaped, for every saved issuer (re-review finding #12)", () => {
    for (const ticker of Object.keys(SAVED)) {
      const input = rewriteInput(ticker);
      const message = memoUserMessage(input);
      expect(message.startsWith(`Write the valuation note for ${input.company} (${ticker}), as of `), ticker).toBe(true);
      expect(message.endsWith(`from these facts. Write any date the way the facts and this line write them, as "Dec 7, 2026".\n\n<<<FACTS\n` +
        `${input.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n")}\nFACTS>>>`), ticker).toBe(true);
    }
  });
});

describe("memo lane: drafts that failed the checks", () => {
  it("keeps a failed draft's text with its failures, sends the drafter the lane's rules, and replays the run offline", async () => {
    const [invented, fine] = ["AAPL", "ABBV"];
    const drafter = mockDrafter((job, attempt, ticker) => {
      if (attempt === 1 && ticker === invented) {
        const memo = draftedMemo(ticker);
        memo.sections[0]!.paragraphs[0] += " The model's value is $9,876.54 per share.";
        return { id: job.id, ok: true, value: memo, usage: usage(5000, 3000) };
      }
      return "memo";
    });
    const lane = await runLane([invented!, fine!], drafter);
    expect(drafter.batches[0]!.every((job) => job.user.includes(LANE_RULES))).toBe(true);
    expect(drafter.batches[0]![0]!.user).toBe(draftRequest(lane.stale.rewrite[invented!]!));
    const record = lane.drafts.records.find((r) => r.ticker === invented)!;
    expect(record.attempts.map((a) => a.kind)).toEqual(["checks", "ok"]);
    // Where the figure is, that it has no fact id, and why no fact would do.
    const invention = `figure: "required return. The model's value is $9,876.54" has no fact id, and $9,876.54 is not in the facts`;
    expect(record.attempts[0]!.detail).toEqual([invention]);
    expect(record.attempts[0]!.memo!.sections[0]!.paragraphs[0]).toMatch(/\$9,876\.54 per share\.$/);
    // The draft that passed is kept with its ids, so a replay can check them again; the record holds it without them.
    expect(record.attempts[1]!.memo).toEqual(draftedMemo(invented!));
    expect(record.memo).toEqual(savedMemo(invented!));

    const replay = replayDrafts(lane.p, lane.drafts);
    expect(replay.memos.find((m) => m.ticker === invented)!.attempts).toEqual([
      { attempt: 1, now: "fails", problems: [invention] },
      { attempt: 2, now: "passes", problems: [] },
    ]);
    expect(replay.memos.find((m) => m.ticker === fine)!.attempts).toEqual([{ attempt: 1, now: "passes", problems: [] }]);
    expect(replay.classes).toEqual({});
    expect(replayMarkdown(replay)).toContain(`- ${invented} draft 1: **fails**: ${invention}`);
  });
});

describe("memo lane: the tests' clock", () => {
  it("drafts, reviews and publishes the same whatever the real date: in January, and in the last second of December", async () => {
    // Before the clock was injected, a January system clock failed 15 of these tests: the plan said December and the
    // drafts and reviews read the real month.
    for (const at of ["2027-01-15T12:00:00Z", "2026-12-31T23:59:59Z", "2027-03-01T00:00:00Z"]) {
      vi.useFakeTimers({ now: Date.parse(at), toFake: ["Date"] });
      try {
        const lane = await runLane(["AAPL", "ABBV"]);
        expect(lane.result.decision, at).toBe("publish");
        expect(lane.drafter.batches).toHaveLength(1);
      } finally {
        vi.useRealTimers();
        if (process.env.TEST_NOW) vi.useFakeTimers({ now: Date.parse(process.env.TEST_NOW), toFake: ["Date"], shouldAdvanceTime: true });
      }
    }
  });
});

describe("memo lane: the billing month", () => {
  it("sends nothing once the billing month has changed, and a plan with main or the refresh unsettled calls nothing", async () => {
    const { p, stale, cfg } = planFor(TICKERS.slice(0, 2));
    expect(p.month).toBe("2026-12");
    const drafter = mockDrafter();
    const january = () => new Date("2027-01-01T00:00:05Z");
    const drafts = await draft(p, stale.rewrite, cfg, drafter.provider, { deadline: new Date("2027-01-01T03:00:00Z"), classify: batchFailure, now: january });
    expect(drafter.batches).toEqual([]);
    expect(drafts.records.every((r) => r.attempts.length === 1 && r.attempts[0]!.detail[0] === "Not sent: the billing month changed during the run")).toBe(true);
    // The drafts made in December; the reviews would start in January.
    const december = await draft(p, stale.rewrite, cfg, drafter.provider, { deadline: later(), classify: batchFailure, now: () => new Date("2026-12-31T23:00:00Z") });
    const reviewer = mockReviewer();
    const reviews = await review(p, december, stale.rewrite, cfg, reviewer.provider, { now: january });
    expect(reviewer.calls).toEqual([]);
    expect(reviews.records.filter((r) => r.planted).every((r) => r.attempts[0]!.detail[0] === "Not sent: the billing month changed during the run")).toBe(true);

    const moved = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "s", month: "2026-12",
      unsettled: "A data refresh is running and may change the data under this run" });
    expect(moved).toMatchObject({ decision: "stop", reasons: ["A data refresh is running and may change the data under this run. No calls were made."] });
  });
});

describe("memo lane, marker boundaries", () => {
  it("keeps malformed markers out of sync and batch reviews and publication", async () => {
    const lane = await runLane(["AAPL"], mockDrafter((job) => {
      const value = draftedMemo("AAPL");
      value.caveats[0] += " [F:7]";
      return { id: job.id, ok: true, value, usage: usage(5000, 3000) };
    }));
    const batch = reviewBatchRequests(lane.p, lane.drafts, lane.stale.rewrite, lane.cfg, testNow());
    expect([...lane.reviewer.calls, ...batch.jobs].some((j) => j.user.includes("[F:7]"))).toBe(false);
    expect(lane.result.decision).toBe("none");
  });

  it("blocks ids inserted by reviewer edits", async () => {
    const find = savedMemo("AAPL").headline;
    const lane = await runLane(["AAPL"], mockDrafter(), mockReviewer((job) => job.id.startsWith("p") ? reject() :
      { verdict: "edits", rules: [6], reasons: ["Opening"], edits: [{ part: "headline", section: null, paragraph: null, find, replace: find + " [F7]" }] }));
    expect(lane.result.memos[0]).toMatchObject({ ticker: "AAPL", outcome: "rejected" });
    expect(lane.result.decision).toBe("none");
  });

  it("keeps rejected ids out of attempt history and workflow summaries", async () => {
    const lane = await runLane(["AAPL"], mockDrafter((job) => {
      const value = draftedMemo("AAPL");
      value.headline += " $1 [F999]";
      return { id: job.id, ok: true, value, usage: usage(5000, 3000) };
    }));
    expect(lane.drafts.records[0]!.attempts[0]!.detail.join(" ")).toContain("[F999]");
    expect(replayMarkdown(replayDrafts(lane.p, lane.drafts))).not.toContain("F999");
    expect(resultSummary(lane.result)).not.toContain("F999");
    expect(JSON.stringify(lane.result.memos)).not.toContain("F999");
  });
});
