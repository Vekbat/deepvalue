// The memo probe's rules (scripts/memos/probe.ts) with mock services, on made-up companies that share one frozen
// company's evidence: the saved file, the reserve, two attempts a draft, which drafts are reviewed, what binds a
// verdict to its request, and the report. run.ts is driven in memoProbeRun.test.ts. No key, no network, no spend.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../scripts/memos/slotRequest", () => ({ subjectOf: async (ticker: string) => {
  if (ticker === "XXB") throw new Error("XXB did not load: withheld pending SEC review");
  return (await import("../helpers/memoProbe")).examples().find((s) => s.ticker === ticker)!;
} }));

import { actualCost, draftCeiling, reviewCeiling, upCents } from "../../scripts/memos/budget";
import { assemble, sendReviewBatch, type ReviewBatch, type ReviewState } from "../../scripts/memos/lane";
import { plantSlotFaults } from "../../scripts/memos/planted";
import {
  buildProbeFile, caughtFault, draftProbe, ESTIMATE, probeEstimate, probeFileProblem, probeMarkdown, probeReport, probeRequestsProblem, probeReserves, probeResult, probeReviewRequests,
  type ProbeDrafts, type ProbeFile, type ProbePlan,
} from "../../scripts/memos/probe";
import { probeCommand as probeCommandOf } from "../../scripts/memos/probeRequest";
import type { OpenAIBatch, ReviewBatchClient } from "../../scripts/memos/providers/openai";
import type { Outcome } from "../../scripts/memos/providers/types";
import { slotReview, checkAnswer, settleReview, type SlotVerdict } from "../../scripts/memos/slotPrompt";
import type { SlotDraft } from "../../scripts/memos/slots";
import { fail, requestIdOf, REVIEW_SNAPSHOT, staleList, usage } from "../helpers/memoLane";
import { approved, draftOptions, editing, examples, faults, goodReviewer, mockWriter, MONTH, planned, probeFile, probeSettings, refused, RELEASE, START, withSentence } from "../helpers/memoProbe";
import { host, read } from "./fixtures/memoSlots";

// Each check of a memo reads every sentence against its evidence, and a probe makes dozens.
vi.setConfig({ testTimeout: 60_000 });
const cfg = probeSettings();
const ref = { run: "400", attempt: "1" };
const ADVICE = withSentence("Investors should buy the shares now.");
const UNREADABLE = withSentence("The share price is {F999}.");
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const redigest = (file: ProbeFile) => { const { digest, ...rest } = file; void digest; file.digest = sha(rest); return file; };
const draftAll = (p: ProbePlan, script?: Parameters<typeof mockWriter>[0], over: Parameters<typeof draftOptions>[0] = {}) => { const w = mockWriter(script); return draftProbe(p, cfg, w.provider, draftOptions(over)).then((drafts) => ({ drafts, batches: w.batches })); };

type Line = { custom_id: string; response: { status_code: number; body: Record<string, unknown> }; error: null };
/** Sends the reviews to a fake Batch API that answers each review id by `answer`; `lines` may rewrite what it returns. */
async function reviewAll(p: ProbePlan, drafts: ProbeDrafts, answer: (id: string) => SlotVerdict = goodReviewer(p.file!), lines: (rows: Map<string, Line>) => (Line | string)[] = (rows) => [...rows.values()], out = 1500): Promise<{ batch: ReviewBatch; reviews: ReviewState; sent: Record<string, unknown>[] }> {
  let file = "";
  const batch = (): OpenAIBatch => ({ id: "batch_1", status: "completed", input_file_id: "file-in", endpoint: "/v1/responses", metadata: { ...ref, month: MONTH }, output_file_id: "file-out", error_file_id: null });
  const client: ReviewBatchClient = {
    upload: async (jsonl) => { file = jsonl; return { id: "file-in" }; }, create: async () => batch(), retrieve: async () => batch(), cancel: async () => batch(),
    content: async () => {
      const rows = file.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { custom_id: string; body: { reasoning: unknown } });
      return lines(new Map(rows.map(({ custom_id, body }): [string, Line] => [requestIdOf(custom_id), { custom_id, error: null, response: { status_code: 200, body: { model: REVIEW_SNAPSHOT, status: "completed", reasoning: body.reasoning,
        output: [{ type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(answer(requestIdOf(custom_id))) }] }], usage: { input_tokens: 9000, output_tokens: out } } } }]))).map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n");
    },
  };
  const now = () => new Date(START);
  const result = await sendReviewBatch(probeReviewRequests(p, drafts, cfg, now(), ref), p.month, cfg, client, { ...ref, now, deadline: new Date(START + 7_200_000), save: () => {} }, true);
  return { batch: result.batch, reviews: result.reviews!, sent: file.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) };
}
const memo = (p: ProbePlan, drafts: ProbeDrafts, reviews: ReviewState | null, ticker: string) => probeReport(p, drafts, reviews).memos.find((m) => m.ticker === ticker)!;
const bandOf = (p: ProbePlan, drafts: ProbeDrafts, reviews: ReviewState | null, name: string) => probeReport(p, drafts, reviews).measures.find((m) => m.name.startsWith(name))!;

describe("the saved requests", () => {
  it("hold the exact requests and are rebuilt, byte for byte, before anything is spent", () => {
    const file = probeFile();
    expect(probeFileProblem(file, cfg)).toBeNull();
    expect(file.requests).toHaveLength(14);
    expect(file.requests[0]!.params).toMatchObject({ model: "claude-sonnet-5-6", max_tokens: 16_000, output_config: { effort: "medium" } });
    expect(file.faults[0]!.body).toMatchObject({ model: "gpt-6.3-astra", reasoning: { effort: "low" }, max_output_tokens: 25_000 });
    expect(file.faults.map((f) => f.kind)).toEqual([...Array(3).fill("obvious"), ...Array(5).fill("subtle")]);
  });

  type Params = { system: string; messages: { content: string }[]; output_config: { effort: string } };
  const params = (file: ProbeFile) => file.requests[3]!.params as Params;
  it.each([
    ["a changed byte with the digest left", (f: ProbeFile) => { params(f).messages[0]!.content += " "; }, false, /do not match their digest/],
    ["another prompt", (f: ProbeFile) => { params(f).system += " "; f.requests[3]!.digest = sha(params(f)); }, true, /XXD is not the one its evidence gives/],
    ["another effort in one request", (f: ProbeFile) => { params(f).output_config.effort = "high"; f.requests[3]!.digest = sha(params(f)); }, true, /XXD is not the one its evidence gives/],
    ["another writer", (f: ProbeFile) => { f.writer.model = "claude-sonnet-5-5"; }, true, /saved for claude-sonnet-5-5/],
    ["another reviewer effort", (f: ProbeFile) => { f.reviewer.effort = "medium"; }, true, /at medium effort/],
    ["a request digest that is not its own", (f: ProbeFile) => { f.requests[3]!.digest = f.requests[4]!.digest; }, true, /name a company twice/],
    ["another company's evidence", (f: ProbeFile) => { f.requests[3]!.subject = f.requests[4]!.subject; }, true, /names another company's evidence/],
    ["changed evidence", (f: ProbeFile) => { f.subjects[f.requests[3]!.subject]!.company = "Other"; }, true, /evidence of XXD does not match its digest/],
    ["a company named twice", (f: ProbeFile) => { f.requests[3] = f.requests[4]!; }, true, /name a company twice/],
    ["seven test faults", (f: ProbeFile) => { f.faults.pop(); }, true, /4 subtle test faults, not 5/],
    ["a changed test fault", (f: ProbeFile) => { f.faults[7]!.draft.summary += " It holds."; }, true, /review of test fault subtle-5/],
    ["fifteen requests", (f: ProbeFile) => { f.requests.push(f.requests[0]!); }, true, /not in the expected form/],
    ["a field nobody knows", (f: ProbeFile) => { (f as unknown as Record<string, unknown>).note = 1; }, true, /not in the expected form/],
  ])("stop the probe on %s", (_, edit, digests, why) => {
    const file = probeFile();
    edit(file);
    if (digests) redigest(file);
    const problem = probeFileProblem(file, cfg)!;
    expect(problem).toMatch(why);
    const p = planned({ file: { value: file } });
    expect(p).toMatchObject({ decision: "stop", held: true, allowance: null, file: null, reasons: [`${problem}. No calls were made.`] });
  });

  it("stop it when the lane's own model, effort or limits moved after they were saved", () => {
    for (const change of [{ drafter: { ...cfg.drafter, model: "claude-sonnet-6" } }, { drafter: { ...cfg.drafter, effort: "high" as const } }, { reviewer: { ...cfg.reviewer, maxOutputTokens: 6_000 } }, { reviewer: { ...cfg.reviewer, model: "gpt-7" } }]) {
      expect(planned({ config: { ...cfg, ...change } })).toMatchObject({ decision: "stop", allowance: null });
    }
    expect(planned({ config: probeSettings({ DEEPVALUE_MEMO_REVIEW_MODE: "sync" }) }).reasons[0]).toContain("Batch API");
    expect(planned({ file: { missing: "There are no saved requests at x" } }).reasons).toEqual(["There are no saved requests at x. No calls were made."]);
  });

  it("refuse a test fault whose wrong words are not in exactly one sentence, or that cannot be shown", () => {
    const build = (change: (f: ReturnType<typeof faults>[number]) => void) => { const list = faults(); change(list[0]!); return () => buildProbeFile({ subjects: examples(2), skipped: [], faults: list, release: RELEASE, saved: "x", config: cfg }); };
    expect(build((f) => { f.wrong = "words that are not there"; })).toThrow(/stands in 0 sentences/);
    expect(build((f) => { f.wrong = "the"; })).toThrow(/stands in \d+ sentences/);
    expect(build((f) => { f.draft = UNREADABLE; })).toThrow(/cannot be shown to the reviewer/);
    expect(build((f) => { f.ticker = "XXK"; })).toThrow(/not one of the saved companies/);
  });

  it("are written by a free command that skips a company it cannot draft and goes on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "memo-probe-file-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const out = join(dir, "requests.json"), list = join(dir, "faults.json"), market = join(dir, "market.json");
      // Its own release: npm run prebuild has not run when CI tests.
      writeFileSync(market, JSON.stringify({ id: "a".repeat(64), date: "2026-12-18" }));
      const probeCommand = (args: string[]) => probeCommandOf(args, market);
      writeFileSync(list, JSON.stringify(faults()));
      expect(await probeCommand(["save", "XXA", "XXB", "XXC", "--faults", list, "--out", out])).toBe(0);
      const file = JSON.parse(readFileSync(out, "utf8")) as ProbeFile;
      expect(file.requests.map((r) => r.ticker)).toEqual(["XXA", "XXC"]);
      expect(file.skipped).toEqual([{ ticker: "XXB", reason: "XXB did not load: withheld pending SEC review" }]);
      expect(file.release).toEqual({ snapshot: "a".repeat(64), close: "2026-12-18" });
      expect(await probeCommand(["check", "--out", out])).toBe(0);
      expect(log.mock.calls.flat().join("\n")).toMatch(/XXB: skipped\. .*withheld[\s\S]*Reserved, and the hard limit/);
      const p = planned({ file: { value: file } });
      expect(p).toMatchObject({ decision: "go", deferred: file.skipped });
      file.requests[0]!.ticker = "XXQ";
      writeFileSync(out, JSON.stringify(file));
      expect(await probeCommand(["check", "--out", out])).toBe(2);
      expect(await probeCommand(["save", "XXB", "--faults", list, "--out", out])).toBe(2);
      writeFileSync(list, JSON.stringify(faults().slice(1)));
      await expect(probeCommand(["save", "XXA", "--faults", list, "--out", out])).rejects.toThrow(/takes 3 obvious test faults, and the file has 2/);
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("code's own free test faults", () => {
  it("are caught before anything is paid for, on a company whose DCF value is above zero", () => {
    const checkpoint = read<{ companies: Record<string, { company: string; evidence: never }> }>("evidence-checkpoint-a.json").companies;
    const subject = (ticker: string) => ({ ticker, ...checkpoint[ticker]! });
    expect(plantSlotFaults([subject("INTC"), subject("VZ")])).toEqual(["figure", "comparison", "advice"].map((fault) => expect.objectContaining({ fault, ticker: "VZ", caught: true })));
    expect(plantSlotFaults([subject("INTC")])).toBeNull();
    expect(planned().codeFaults.map((f) => f.caught)).toEqual([true, true, true]);
  });
});

describe("the reserve", () => {
  it("covers two attempts and a review for each memo and every test fault, at the slot requests' own size", () => {
    const p = planned(), r = probeReserves(p.file!, cfg);
    expect(p.allowance!.dollars).toBe(upCents(r.total) / 100);
    expect(p.ceiling).toBe(r.total);
    expect(r.memos).toHaveLength(14);
    expect(r.faults).toHaveLength(8);
    // The exact text for what exists already, at a token a byte and the whole output limit.
    const params = p.file!.requests[0]!.params as { system: string; messages: { content: string }[] };
    expect(r.memos[0]!.first).toBe(draftCeiling(cfg.drafter, params.system, params.messages[0]!.content));
    const body = p.file!.faults[0]!.body as { instructions: string; input: string };
    expect(r.faults[0]).toBe(reviewCeiling(cfg.reviewer, body.instructions, body.input));
    // The answer forms are the slot memo's and the slot verdict's, not the older lane's.
    expect(cfg.drafter.overheadTokens).toBe(1907);
    expect(cfg.reviewer.overheadTokens).toBe(1734);
  });

  it("still covers every call when each request bills its ceiling and every draft fails at the longest the checks read", async () => {
    const p = planned();
    const long: SlotDraft = structuredClone(ADVICE);
    for (const s of long.sections) s.paragraphs = s.paragraphs.map((t) => { let text = t; while (text.length + t.length < 1_650) text += " " + t; return text; });
    expect(JSON.stringify(long).length).toBeGreaterThan(10_000);
    // Usage that costs each request's own ceiling. (Unknown usage counts the same and is never asked for again.)
    const { drafter } = cfg, most = (job: { system: string; user: string }) => Math.ceil((draftCeiling(drafter, job.system, job.user) / drafter.batchDiscount * 1e6 - drafter.maxTokens * drafter.price!.output) / drafter.price!.input - 1e-6);
    const { drafts, batches } = await draftAll(p, (_t, _a, job) => ({ id: job.id, ok: true, value: long, usage: usage(most(job), drafter.maxTokens) }));
    expect(batches.map((b) => b.length)).toEqual([14, 14]);
    const { requests, unsent } = probeReviewRequests(p, drafts, cfg, new Date(START), ref);
    expect([requests.length, unsent.length]).toEqual([22, 0]);
    expect(drafts.spent + requests.reduce((sum, r) => sum + r.ceiling, 0)).toBeLessThanOrEqual(p.allowance!.dollars);
  });

  it("is never passed: what does not fit is not sent", async () => {
    const p = planned();
    const { drafts } = await draftAll(p);
    const first = probeReviewRequests(p, drafts, cfg, new Date(START), ref).requests;
    p.allowance!.dollars = drafts.spent + first.slice(0, 10).reduce((sum, r) => sum + r.ceiling, 0) + 0.01;
    const { requests, unsent } = probeReviewRequests(p, drafts, cfg, new Date(START), ref);
    expect(requests.map((r) => r.id)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "m001", "m002"]);
    expect(unsent).toHaveLength(12);
    const short = planned();
    short.allowance!.dollars = 1;
    const tight = await draftAll(short, () => ADVICE);
    expect(tight.batches).toHaveLength(1);
    expect(tight.drafts.records[0]!.attempts.at(-1)).toMatchObject({ kind: "cap", cost: 0 });
  });

  it("is refused whole when the caps leave less, and by an unread ledger or an earlier attempt", () => {
    for (const over of [{ monthToDate: 110 }, { config: probeSettings({ DEEPVALUE_MEMO_RUN_CAP_USD: "15" }) }, { monthToDate: null }, { attempt: 2 }, { byHand: false }, { keys: { anthropic: true, openai: false } }]) {
      expect(planned(over)).toMatchObject({ decision: "stop", allowance: null, file: null });
    }
  });

  it("is told apart from the estimate, which gives the token counts it rests on", () => {
    const e = probeEstimate(probeFile(), cfg);
    expect(e.tokens.expected.writer.output).toBeCloseTo(14 * 1.3 * ESTIMATE.writer.output.expected, 6);
    expect(e.tokens.most.reviewer.output).toBe(22 * ESTIMATE.reviewer.output.most);
    const t = e.tokens.most;
    expect(e.dollars.most).toBeCloseTo((t.writer.input * 1 + t.writer.output * 5 + t.reviewer.input * 4 + t.reviewer.output * 20) / 1e6, 10);
    expect(e.dollars.expected).toBeLessThan(e.dollars.most);
    expect(e.dollars.most).toBeLessThan(planned().allowance!.dollars);
  });
});

describe("two attempts a draft", () => {
  it("sends the draft and its problems back once, and reviews the last one that renders even when it fails a check", async () => {
    const p = planned();
    const { drafts, batches } = await draftAll(p, (ticker, attempt) => ticker === "XXB" ? (attempt === 1 ? ADVICE : null) : ticker === "XXC" ? ADVICE : ticker === "XXD" ? (attempt === 1 ? ADVICE : UNREADABLE) : ticker === "XXE" ? UNREADABLE : null);
    expect(batches.map((b) => b.length)).toEqual([14, 4]);
    expect(batches[1]![0]!.user).toContain("Your earlier draft did not pass.");
    expect(batches[1]![0]!.user).toContain("Investors should buy the shares now.");
    const of = (ticker: string) => drafts.records.find((r) => r.ticker === ticker)!;
    expect(of("XXA")).toMatchObject({ status: "passed", reviewed: 0 });
    expect(of("XXB")).toMatchObject({ status: "passed", reviewed: 1, attempts: [{ kind: "checks", rules: ["advice"] }, { kind: "ok" }] });
    expect(of("XXC")).toMatchObject({ status: "failed", reviewed: 1 });
    expect(of("XXD")).toMatchObject({ status: "failed", reviewed: 0 });
    expect(of("XXE")).toMatchObject({ status: "failed", reviewed: null });
    const requests = probeReviewRequests(p, drafts, cfg, new Date(START), ref).requests;
    expect(requests.map((r) => r.ticker).slice(8)).not.toContain("XXE");
    expect(requests).toHaveLength(8 + 13);

    // Approved by the reviewer, a draft that failed a check still settles as nothing.
    const { reviews } = await reviewAll(p, drafts);
    for (const ticker of ["XXC", "XXD"]) expect(memo(p, drafts, reviews, ticker)).toMatchObject({ draft: "failed", reviewedFailing: true, verdict: "approve", outcome: "unfit" });
    expect(memo(p, drafts, reviews, "XXE")).toMatchObject({ outcome: "draft failed", verdict: null });
    expect(memo(p, drafts, reviews, "XXB")).toMatchObject({ outcome: "approved", reviewedFailing: false });
    const report = probeReport(p, drafts, reviews);
    expect(report.blocked).toMatchObject({ advice: 4, "unknown-slot": 3 });
    expect(probeMarkdown(report)).toContain("| XXC | 2 | failed | unfit (reviewed although it failed a check) |");
  });

  it("keeps the cost of every attempt, usable or not, and asks again only where that can help", async () => {
    const spent = usage(6000, 16_000);
    const p = planned();
    const script = (ticker: string, attempt: number): Outcome | null => ticker === "XXA" ? { id: "", ok: false, kind: "truncated", message: "The draft was cut off", usage: spent }
      : ticker === "XXB" ? { id: "", ok: false, kind: "mismatch", message: "The answer did not come from claude-sonnet-5-6", usage: null }
      : ticker === "XXC" && attempt === 1 ? fail("", "errored") : ticker === "XXD" ? { id: "", ok: false, kind: "refused", message: "The model declined", usage: usage(6000, 10) } : null;
    const { drafts, batches } = await draftAll(p, script);
    expect(batches[1]!.map((j) => j.id.slice(0, 7))).toEqual(["m001-a2", "m003-a2"]);
    expect(batches[1]![0]!.user).toBe(batches[0]![0]!.user);
    const price = cfg.drafter.price!, truncated = actualCost(price, spent, 0.5);
    expect(drafts.records[0]!.attempts.map((a) => a.cost)).toEqual([truncated, truncated]);
    const ceiling = draftCeiling(cfg.drafter, batches[0]![1]!.system, batches[0]![1]!.user);
    expect(drafts.records[1]!.attempts).toMatchObject([{ kind: "mismatch", cost: ceiling }]);
    expect(drafts.unknown).toEqual({ requests: 1, dollars: ceiling });
    expect(drafts.spent).toBeCloseTo(drafts.records.flatMap((r) => r.attempts).reduce((sum, a) => sum + a.cost, 0), 12);
    const { reviews } = await reviewAll(p, drafts);
    const report = probeReport(p, drafts, reviews);
    expect(report.cost.anthropic.unusable).toBeCloseTo(2 * truncated + ceiling + actualCost(price, usage(6000, 10), 0.5), 12);
    expect(report.cost.anthropic.spent).toBeCloseTo(drafts.spent, 12);
    expect(report.measures[3]).toMatchObject({ value: "3 (2 cut off, 1 wrong model, 0 wrong effort)", band: "probe again" });
  });

  it("counts a missing or doubled answer at its ceiling, and sends nothing in another month or too late", async () => {
    const p = planned();
    const odd = await draftProbe(p, cfg, { draft: async (jobs) => jobs.flatMap((job): Outcome[] => job.id.startsWith("m001") ? [] : Array(job.id.startsWith("m002") ? 2 : 1).fill({ id: job.id, ok: true, value: host, usage: usage(6000, 1750) })) }, draftOptions());
    expect(odd.records.slice(0, 3).map((r) => r.attempts.map((a) => a.kind))).toEqual([["timeout"], ["mismatch"], ["ok"]]);
    expect(odd.unknown.requests).toBe(2);
    const later = await draftAll(p, undefined, { now: () => new Date("2027-01-01T00:00:01Z") });
    expect(later.batches).toEqual([]);
    expect(later.drafts).toMatchObject({ spent: 0 });
    const late = await draftAll(p, () => ADVICE, { deadline: new Date(START + 60_000) });
    expect(late.batches).toHaveLength(1);
  });
});

describe("a verdict counts for its own request only", () => {
  it("names each review by the slot review's digest, in the record and in the id it is sent under", async () => {
    const p = planned(), { drafts } = await draftAll(p), { batch, reviews, sent } = await reviewAll(p, drafts);
    expect(batch.probe && reviews.probe).toBe(true);
    batch.requests.forEach((r, n) => {
      const subject = r.planted ? p.file!.subjects[p.file!.faults[n]!.subject]! : examples().find((s) => s.ticker === r.ticker)!;
      const result = checkAnswer(subject, r.planted ? p.file!.faults[n]!.draft : host);
      expect(r.digest).toBe(slotReview("any", subject, result).request);
      expect(r.customId).toBe(`r400-a1-${r.id}-${r.digest.slice(0, 32)}`);
      expect(sent[n]!.custom_id).toBe(r.customId);
    });
    // A test fault goes out exactly as it was saved.
    expect(sent.slice(0, 8).map((s) => s.body)).toEqual(p.file!.faults.map((f) => f.body));
    expect(reviews.records.every((r) => r.status === "reviewed" && r.slot && !r.verdict)).toBe(true);
    expect(probeReport(p, drafts, reviews)).toMatchObject({ verdict: "go", held: [] });
  });

  it("reports what code changed without being asked: a deletion for a refused replacement, a size word taken from a draft", async () => {
    const strong = "The base-case final-year EBITDA margin of {F17} is well below the LTM EBITDA margin of {F3} [R7].";
    const p = planned(), { drafts } = await draftAll(p, (t) => (t === "XXB" ? withSentence(strong) : null));
    const good = goodReviewer(p.file!);
    const { reviews } = await reviewAll(p, drafts, (id) => (id === "m001" ? editing({ id: "s4.p1.1", action: "replace", text: "Is revenue growth the figure to watch?" }) : good(id)));
    const a = memo(p, drafts, reviews, "XXA"), b = memo(p, drafts, reviews, "XXB");
    expect(a).toMatchObject({ outcome: "edited", narrowed: [], automatic: [{ id: "s4.p1.1", why: expect.stringContaining("Its replacement was refused") }] });
    expect(b).toMatchObject({ outcome: "approved", attempts: 1, automatic: [], narrowed: [{ where: "section 3 paragraph 2", words: "well" }] });
    const report = probeReport(p, drafts, reviews), text = probeMarkdown(report);
    expect(text).toContain("Sentences code deleted after the review, which the reviewer did not ask for:");
    expect(text).toContain("| XXA s4.p1.1 | The figure to watch is reported revenue growth in the next annual report. |");
    expect(text).toContain("| XXB, section 3 paragraph 2 | well |");
    expect(probeMarkdown(probeReport(p, (await draftAll(p)).drafts, null))).not.toContain("Sentences code deleted");
  });

  it("fails only the memo whose answer is missing, doubled, cut off, another model's or at another effort", async () => {
    const p = planned(), { drafts } = await draftAll(p);
    const { reviews } = await reviewAll(p, drafts, undefined, (rows) => {
      const body = (id: string) => rows.get(id)!.response.body;
      rows.delete("m001");
      body("m003").status = "incomplete";
      body("m003").incomplete_details = { reason: "max_output_tokens" };
      body("m004").model = "gpt-6.3-astra-mini";
      body("m005").reasoning = { effort: "high" };
      (body("m006").output as { status: string }[])[0]!.status = "incomplete";
      return [...rows.values(), rows.get("m002")!, "not json"];
    });
    const report = probeReport(p, drafts, reviews);
    expect(report.held).toEqual([]);
    expect(report.memos.slice(0, 7).map((m) => m.outcome)).toEqual([...Array(6).fill("not reviewed"), "approved"]);
    expect(report.measures[3]).toMatchObject({ value: "4 (2 cut off, 1 wrong model, 1 wrong effort)", band: "probe again" });
    // Each still counts: at its usage where the answer gave one, else at its ceiling.
    const failed = reviews.records.filter((r) => r.status !== "reviewed"), known = actualCost(cfg.reviewer.price!, usage(9000, 1500));
    expect(failed.filter((r) => r.cost === known).map((r) => r.id)).toEqual(["m003", "m006"]);
    expect(reviews.unknown.requests).toBe(4);
    expect(report.cost.openai.unusable).toBeCloseTo(failed.reduce((sum, r) => sum + r.cost!, 0), 12);
    expect(report.cost.openai.unusable).toBeGreaterThan(4 * 0.5);
  });

  it("trusts nothing in a batch with an answer to a request it did not send", async () => {
    const p = planned(), { drafts } = await draftAll(p);
    const { batch, reviews } = await reviewAll(p, drafts, undefined, (rows) => [...rows.values(), { ...rows.get("m001")!, custom_id: "r399-a1-m001-" + "0".repeat(32) }]);
    expect(batch.mismatch).toContain("a request this run did not send");
    expect(reviews.spent).toBeCloseTo(batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 12);
    const report = probeReport(p, drafts, reviews);
    expect(report.memos.every((m) => m.outcome === "not reviewed")).toBe(true);
    expect(report.held).toEqual(["The reviewer missed, or did not review, 3 of 3 obvious test faults."]);
  });

  it("holds the run when its saved records are swapped, doubled, unknown or not its drafts'", async () => {
    const p = planned(), { drafts } = await draftAll(p, (t) => (t === "XXB" ? ADVICE : null)), { reviews } = await reviewAll(p, drafts);
    const held = (change: (r: ReviewState, d: ProbeDrafts) => void) => { const r = structuredClone(reviews), d = structuredClone(drafts); change(r, d); return probeReport(p, d, r); };
    const at = (r: ReviewState, id: string) => r.records.find((x) => x.id === id)!;
    const swapped = held((r) => { const [a, b] = [at(r, "m001"), at(r, "m003")]; [a.id, b.id] = [b.id, a.id]; [a.ticker, b.ticker] = [b.ticker, a.ticker]; });
    expect(swapped.held).toEqual(["m001", "m003"].map((id) => `The review of ${id} answers another request: another draft, company, evidence or prompt.`));
    expect(swapped.memos.filter((m) => m.outcome === "not reviewed").map((m) => m.ticker)).toEqual(["XXA", "XXC"]);
    expect(swapped.verdict).toBe("stop");
    expect(held((r) => { r.records.push(structuredClone(at(r, "m001"))); }).held).toEqual(["Two review records for one request (m001)."]);
    expect(held((_, d) => { d.records.push(structuredClone(d.records[0]!)); }).held).toEqual(["Two draft records for one request (m001)."]);
    expect(held((r) => { at(r, "m001").id = "m099"; }).held).toEqual(["A review record for a request this probe did not make (m099 XXA)."]);
    expect(held((r) => { at(r, "m001").effort = "high"; }).held).toHaveLength(1);
    expect(held((r) => { r.effort = "high"; }).held[0]).toContain("at low effort");
    expect(held((_, d) => { d.records[1]!.status = "passed"; }).held).toEqual(["The saved state of m002 is not what its own draft gives."]);
    expect(held((r) => { delete r.probe; }).held).toEqual(["The saved records do not agree that this is a probe."]);
    // A record that is simply absent fails its own memo.
    const missing = held((r) => { r.records = r.records.filter((x) => x.id !== "m001"); });
    expect(missing.held).toEqual([]);
    expect(missing.memos[0]).toMatchObject({ outcome: "not reviewed" });
  });

  it("is checked again by the run that collects it: every request is rebuilt from the plan and the drafts", async () => {
    const p = planned(), { drafts } = await draftAll(p), { batch } = await reviewAll(p, drafts);
    expect(probeRequestsProblem(p, drafts, batch, cfg)).toBeNull();
    const problem = (change: (x: { p: ProbePlan; d: ProbeDrafts; b: ReviewBatch }) => void) => { const x = structuredClone({ p, d: drafts, b: batch }); change(x); return probeRequestsProblem(x.p, x.d, x.b, cfg); };
    expect(problem((x) => { x.d.records[0]!.attempts[0]!.answer = withSentence("The forecast is a cautious one."); })).toBe("request m001 is not for the text its plan and drafts give");
    expect(problem((x) => { [x.b.requests[8]!.digest, x.b.requests[9]!.digest] = [x.b.requests[9]!.digest, x.b.requests[8]!.digest]; })).toMatch(/is not for the text/);
    expect(problem((x) => { x.b.requests[8]!.ceiling = 0; })).toBe("request m001's ceiling is not its own text's");
    expect(problem((x) => { x.b.requests[8]!.id = "m099"; })).toMatch(/not one its plan and drafts make/);
    expect(problem((x) => { x.p.file!.faults[0]!.about = "x"; })).toBe("its saved requests do not match their digest");
    for (const part of ["p", "d", "b"] as const) expect(problem((x) => { delete (x[part] as { probe?: true }).probe; })).toContain("do not agree that it is a probe");
  });

  it("is refused by the lane's own assembly, whichever record carries the flag", async () => {
    const p = planned(), { drafts } = await draftAll(p), { reviews } = await reviewAll(p, drafts);
    const strip = <T extends { probe?: true }>(x: T) => { const { probe, ...rest } = x; void probe; return rest as T; };
    for (const [a, b, c] of [[p, strip(drafts as { probe?: true }), strip(reviews)], [strip(p as { probe?: true }), drafts, strip(reviews)], [strip(p as { probe?: true }), strip(drafts as { probe?: true }), reviews]]) {
      await expect(assemble({ plan: a as never, drafts: b as never, reviews: c as never, stale: staleList([]), saved: {}, config: cfg, savedOn: "2026-12-18" })).rejects.toThrow("A probe's memos are never published");
    }
  });
});

describe("what the probe measures", () => {
  const p = planned();
  const good = goodReviewer(p.file!);
  const outcome = async (script?: Parameters<typeof mockWriter>[0], answer = good, out?: number) => { const { drafts } = await draftAll(p, script); const { reviews } = await reviewAll(p, drafts, answer, undefined, out); return { drafts, reviews }; };
  const failing = (n: number) => (ticker: string) => (ticker.charCodeAt(2) - 65 < n ? ADVICE : null);

  it("reads the drafts passing within two attempts as the plan's table does", async () => {
    for (const [fails, band] of [[4, "go"], [5, "probe again"], [7, "probe again"], [8, "stop"]] as const) {
      const { drafts, reviews } = await outcome(failing(fails));
      expect(bandOf(p, drafts, reviews, "Drafts passing"), String(fails)).toMatchObject({ value: String(14 - fails), band });
    }
    const { drafts, reviews } = await outcome(failing(8));
    expect(probeReport(p, drafts, reviews).notes).toEqual(["More than half of the drafts failed.", "One rule, advice, blocked 16 of the 16 drafts that failed."]);
  });

  it("averages the reviewer's output tokens over the memos' own reviews", async () => {
    const { drafts, reviews } = await outcome(undefined, good, 6_700);
    expect(bandOf(p, drafts, reviews, "Average output")).toMatchObject({ value: "6,700", band: "go" });
    reviews.records.find((r) => r.id === "m001")!.usage!.outputTokens += 14;
    expect(bandOf(p, drafts, reviews, "Average output")).toMatchObject({ value: "6,701", band: "stop" });
  });

  it("holds the run when two obvious test faults get through, and only reports one", async () => {
    const missing = (...ids: string[]) => (id: string) => (ids.includes(id) ? approved() : good(id));
    const one = await outcome(undefined, missing("p1", "p4", "p5"));
    expect(probeReport(p, one.drafts, one.reviews)).toMatchObject({ verdict: "probe again", held: [] });
    const two = await outcome(undefined, missing("p1", "p2"));
    const report = probeReport(p, two.drafts, two.reviews);
    expect(report).toMatchObject({ verdict: "stop", held: ["The reviewer missed, or did not review, 2 of 3 obvious test faults."] });
    expect(report.faults.map((f) => f.caught)).toEqual([false, false, true, true, true, true, true, true]);
  });

  it("counts edited memos that fail the re-check, and keeps drafts that had already failed apart", async () => {
    const broken = editing({ id: "headline", action: "delete", text: null });
    const fine = editing({ id: "s4.p2.1", action: "replace", text: "What explains the fourth quarter being a larger share of the year's revenue?" });
    const answer = (n: number) => (id: string) => (id.startsWith("p") ? good(id) : id === "m014" ? fine : Number(id.slice(1)) <= n + 1 ? broken : approved());
    const { drafts } = await draftAll(p, failing(1));
    for (const [n, band] of [[3, "go"], [4, "probe again"], [8, "stop"]] as const) {
      const { reviews } = await reviewAll(p, drafts, answer(n));
      expect(bandOf(p, drafts, reviews, "Edited memos"), String(n)).toMatchObject({ value: String(n), band });
      expect(memo(p, drafts, reviews, "XXN").outcome).toBe("edited");
      expect(memo(p, drafts, reviews, "XXA")).toMatchObject({ outcome: "unfit", reviewedFailing: true });
    }
  });

  it("calls a test fault caught only when the reviewer names its sentence or takes the wrong words out", () => {
    const fault = { sentence: "s3.p2.4", wrong: "margins would close the gap" };
    const says = (v: SlotVerdict) => caughtFault(fault, v).caught;
    expect(says(refused("s3.p2.4: no relation tests margins"))).toBe(true);
    expect(says(refused("Sentence s3.p2.4."))).toBe(true);
    expect(says(refused("s3.p2.41: wrong", "xs3.p2.4: wrong", "s3.p2: weak"))).toBe(false);
    expect(says(approved())).toBe(false);
    expect(says(editing({ id: "s3.p2.4", action: "delete", text: null }))).toBe(true);
    expect(says(editing({ id: "s3.p2.3", action: "delete", text: null }))).toBe(false);
    expect(says(editing({ id: "s3.p2.4", action: "replace", text: "Better  margins would close the gap." }))).toBe(false);
    // Other words may say the same: a person reads them.
    expect(says(editing({ id: "s3.p2.4", action: "replace", text: "Better margins are assumed." }))).toBeNull();
  });

  it("says so when no draft can be reviewed, when the reviews were never recorded, and when they are still running", async () => {
    const none = await outcome(() => UNREADABLE);
    expect(none.reviews.records).toEqual([]);
    expect(none.reviews.spent).toBe(0);
    expect(probeReport(p, none.drafts, none.reviews)).toMatchObject({ verdict: "stop" });
    const { drafts } = await draftAll(p), counts = { dated: 1, withdrawn: 2 };
    const lost = probeResult(p, drafts, null, null, counts, null);
    expect(lost.probe).toMatchObject({ state: "reviewed", held: ["The reviewer missed, or did not review, 3 of 3 obvious test faults."] });
    const { batch } = await reviewAll(p, drafts);
    const waiting = probeResult(p, drafts, null, batch, counts, null);
    const ceilings = batch.requests.reduce((sum, r) => sum + r.ceiling, 0);
    expect(waiting).toMatchObject({ decision: "none", records: {}, spend: { reviews: ceilings, unknown: { requests: 22 } }, probe: { state: "pending", verdict: "not measured", held: [], cost: { openai: { spent: ceilings, unknown: ceilings } } } });
    expect(probeMarkdown(waiting.probe)).toContain("Do not merge a change to the memo code until then.");
  });

  it("names a data release that moved on after the requests were saved", async () => {
    const moved = planned({ live: { snapshot: "b".repeat(64), close: "2026-12-25" } });
    expect(moved.decision).toBe("go");
    const { drafts } = await draftAll(moved);
    expect(probeReport(moved, drafts, null).notes.join()).toContain("The site has moved to the 2026-12-25 data release");
    expect(planned({ live: RELEASE }).live).toEqual(RELEASE);
  });

  it("never settles a failing draft, whatever the reviewer says", () => {
    const subject = examples(1)[0]!, result = checkAnswer(subject, ADVICE);
    expect(settleReview(subject, result, { request: slotReview("", subject, result).request, model: "gpt-6.3-astra", effort: "low", answer: approved() })).toMatchObject({ outcome: "failed" });
  });
});

afterEach(() => { vi.restoreAllMocks(); });
