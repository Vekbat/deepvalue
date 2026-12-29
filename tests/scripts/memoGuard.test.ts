// What a memo proposal may change, the spending guard and its ledger, the paid-AI switch, the weekly status and the
// workflow's permissions. Offline: git runs only in a throwaway repository, and no step reaches the network.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ALLOWED_PATHS, BRIEFS, HISTORICAL_MEMOS, memoDigest, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten, plain } from "../../scripts/memos/allowed.mjs";
import * as SET from "../../src/workspace/memoSet";
import { actualCost, affordable, allowance, draftCeiling, reviewCeiling, upCents } from "../../scripts/memos/budget";
import { LedgerError, ledgerName, mayHaveSpent, PAID_STEPS, readLedger, settleName, windowStart, type LaneJob, type LedgerRun } from "../../scripts/memos/ledger";
import { dollars, DRAFTER_MODEL, reviewerPrice, VERIFIED_PRICES } from "../../scripts/memos/config";
import { resultSummary, statusReport } from "../../scripts/memos/status";
import type { LaneResult } from "../../scripts/memos/lane";
import type { Memo } from "../../src/ai/memo";
import type { Cleared } from "../../src/workspace/slotMemo";
import { controls, MEMO_AI_SWITCH, paidAI } from "../../scripts/refresh/policy";
import { listPrice } from "../../src/ai/spend";
import { SLOT_MEMO_FORM, SLOT_VERDICT_FORM } from "../../scripts/memos/slotPrompt";
import { config, laneplan, SAVED, staleList, usage } from "../helpers/memoLane";
import { proposer } from "../helpers/memoPropose";
import { expectKeysScoped } from "../helpers/workflowSecrets";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const NO_CACHE = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;

// --- A proposal changes only the rewritten set and the index, and only the rewritten records ---------------------

const TICKERS = ["AAPL", "ABBV"];
// The historical set: the fixture every proposal is checked against, never changed.
const historical = JSON.stringify(SAVED, null, 1) + "\n";
const briefsBefore = readFileSync(BRIEFS, "utf8");
type Records = Record<string, Record<string, unknown>>;
const format = (records: unknown) => JSON.stringify(records, null, 1) + "\n";
/** A complete rewritten record for `ticker`, on its historical evidence moved to another close, with one figure in a slot. */
function record(ticker: string, close = "Dec 18, 2026", savedOn = "2026-12-19"): Record<string, unknown> {
  const evidence = SAVED[ticker]!.evidence.replace("Dec 11, 2026", close);
  const digest = sha(evidence);
  const headline = (figure: string) => `${ticker} trades at ${figure} a share.`;
  const memo = { ...SAVED[ticker]!.memo, headline: headline("$190.20") }, keyed = { evidence: sha("slots " + digest).slice(0, 16) };
  return { digest, savedOn, model: "Claude Sonnet 5.6", reviewedBy: "Astra 6.3", reviewDigest: sha("review " + ticker + close),
    evidence, memo, basis: { digest, company: ticker },
    slots: { keyed, text: { ...SAVED[ticker]!.memo, headline: headline("{price}") }, figures: { price: { text: "$190.20", label: "Share price", source: { kind: "quote", date: close } } }, written: memoDigest(memo as Memo, keyed) } };
}
type Slotted = { memo: { headline: string }; slots: { written: string; cleared?: Cleared; keyed: { evidence: string }; text: { headline: string }; figures: Record<string, { text: string; label: string; source?: object }> } };
/** The rewritten set after this run rewrote TICKERS, on top of `earlier`, and the index re-pinned. */
function rewritten(edit: (records: Records) => void = () => undefined, earlier: Records = {}) {
  const next: Records = {};
  for (const ticker of Object.keys(SAVED)) {
    if (TICKERS.includes(ticker)) next[ticker] = record(ticker);
    else if (earlier[ticker]) next[ticker] = structuredClone(earlier[ticker]!);
  }
  edit(next);
  const memoSet = format(next);
  const briefs = JSON.parse(briefsBefore) as Record<string, unknown>;
  for (const ticker of TICKERS) briefs[ticker] = { digest: next[ticker]!.digest, reviewDigest: next[ticker]!.reviewDigest };
  return { memoSet, briefs: JSON.stringify(briefs, null, 2) + "\n" };
}

/** What a run that may publish says of its test faults: code caught its three, and the reviewer the obvious ones. */
const caught = (faults: (f: { kind: string; caught: boolean | null; reviewed: boolean }[]) => void = () => undefined) => {
  const of = (kind: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${kind}-${i + 1}`, kind, ticker: "KO", about: "a wrong claim", caught: true as boolean | null, reviewed: true, how: "deleted s1.p1.1" }));
  const all = [...of("obvious", 3), ...of("subtle", 5)];
  all[4]!.caught = null;
  faults(all);
  return { decision: "publish", held: [], codeFaults: ["figure", "comparison", "advice"].map((fault) => ({ fault, ticker: "KO", caught: true })), faults: all };
};

describe("memo lane: the proposal guard", () => {
  it("names the files the memo system serves, and never the historical set", () => {
    expect(ALLOWED_PATHS).toEqual(["src/ai/saved/memos-rewritten.json", "src/data/briefs.json"]);
    expect(ALLOWED_PATHS).not.toContain(HISTORICAL_MEMOS);
    // The same files the site and memos:check read (src/workspace/memoSet.ts).
    expect([HISTORICAL_MEMOS, REWRITTEN_MEMOS]).toEqual([SET.HISTORICAL_MEMOS, SET.REWRITTEN_MEMOS]);
  });

  it("accepts the first rewrite, which adds the rewritten set, complete and re-pinned", () => {
    const { memoSet, briefs } = rewritten();
    expect(checkRewritten(historical, null, memoSet, TICKERS)).toEqual(TICKERS);
    expect(() => checkBriefs(briefsBefore, briefs, memoSet, TICKERS)).not.toThrow();
  });

  it("accepts a later rewrite that replaces an earlier one and keeps the others exactly", () => {
    const earlier: Records = { AAPL: record("AAPL", "Dec 4, 2026", "2026-12-05"), ABT: record("ABT", "Dec 4, 2026", "2026-12-05") };
    const { memoSet } = rewritten(undefined, earlier);
    expect(checkRewritten(historical, format(earlier), memoSet, TICKERS)).toEqual(TICKERS);
    expect(Object.keys(JSON.parse(memoSet))).toEqual(["AAPL", "ABBV", "ABT"]);
    // On the evidence of the earlier rewrite it replaces, not the historical memo's.
    const again = (slots: (s: Slotted["slots"]) => void) => rewritten((r) => { r.AAPL = { ...structuredClone(earlier.AAPL!), savedOn: "2026-12-19", reviewDigest: sha("again") }; slots((r.AAPL as unknown as Slotted).slots); }, earlier).memoSet;
    expect(() => checkRewritten(historical, format(earlier), again(() => {}), TICKERS)).toThrow(/AAPL's new memo is on the evidence of the memo it replaces/);
    // The same facts with other figures or sources behind the slots are other evidence.
    expect(checkRewritten(historical, format(earlier), again((x) => { x.keyed.evidence = sha("other slots").slice(0, 16); x.written = memoDigest(earlier.AAPL!.memo as Memo, x.keyed); }), TICKERS)).toEqual(TICKERS);
    // An earlier rewrite this run did not redo stays exactly as it was, and stays in the set.
    expect(() => checkRewritten(historical, format(earlier), rewritten((r) => { r.ABT!.savedOn = "2026-12-19"; }, earlier).memoSet, TICKERS))
      .toThrow(/ABT was not rewritten/);
    expect(() => checkRewritten(historical, format(earlier), rewritten((r) => { delete r.ABT; }, earlier).memoSet, TICKERS))
      .toThrow(/gains, loses or reorders/);
  });

  it.each([
    ["another issuer's record", (r: Records) => { r.ABT = record("ABT"); }, /gains, loses or reorders/],
    ["a record without its basis", (r: Records) => { delete r.AAPL!.basis; }, /does not have exactly/],
    ["evidence that does not hash to its digest", (r: Records) => { r.AAPL!.evidence += " "; }, /does not match its digest/],
    ["a basis bound to other evidence", (r: Records) => { r.AAPL!.basis = { digest: "0".repeat(64) }; }, /basis is not bound/],
    ["no reviewer", (r: Records) => { r.AAPL!.reviewedBy = ""; }, /attribution/],
    ["an issuer with no historical memo", (r: Records) => { r.ZZZZ = r.AAPL!; }, /gains, loses or reorders/],
    ["a plain-text memo, with no figure's source", (r: Records) => { delete r.AAPL!.slots; }, /does not have exactly/],
    ["a figure its slot does not give", (r: Records) => { (r.AAPL as unknown as Slotted).memo.headline = "AAPL trades at $90.20 a share."; }, /AAPL's figures and sources are not those of its text/],
    ["a figure with no source", (r: Records) => { delete (r.AAPL as unknown as Slotted).slots.figures.price!.source; }, /figures and sources/],
    ["a slot that names no figure", (r: Records) => { (r.AAPL as unknown as Slotted).slots.text.headline = "AAPL trades at {spot} a share."; }, /figures and sources/],
    ["a figure no slot names", (r: Records) => { (r.AAPL as unknown as Slotted).slots.figures.spare = { text: "$1", label: "Spare", source: { kind: "quote" } }; }, /figures and sources/],
    ["issuers out of the historical order", (r: Records) => { const a = r.AAPL!; delete r.AAPL; r.AAPL = a; }, /gains, loses or reorders/],
  ])("refuses %s", (_, edit, reason) => {
    expect(() => checkRewritten(historical, null, rewritten(edit).memoSet, TICKERS)).toThrow(reason);
  });

  it("refuses a memo on the evidence it replaces, a reformatted file, an unrewritten issuer and a base it cannot read", () => {
    // A slot memo may stand on the same facts as the plain-text memo it replaces: that one named no figure's source.
    const facts = { AAPL: { ...record("AAPL"), digest: SAVED.AAPL!.digest, evidence: SAVED.AAPL!.evidence, basis: { digest: SAVED.AAPL!.digest } } };
    expect(checkRewritten(historical, null, format(facts), ["AAPL"])).toEqual(["AAPL"]);
    expect(() => checkRewritten(historical, null, JSON.stringify(JSON.parse(rewritten().memoSet), null, 2) + "\n", TICKERS)).toThrow(/own format/);
    expect(() => checkRewritten(historical, null, rewritten().memoSet, ["AAPL"])).toThrow(/gains, loses or reorders/);
    expect(() => checkRewritten(historical, null, format({}), TICKERS)).toThrow(/gains, loses or reorders/);
    expect(() => checkRewritten(historical, format({ ZZZZ: record("AAPL") }), rewritten().memoSet, TICKERS)).toThrow(/ZZZZ has no historical memo/);
    const earlier = { AAPL: record("AAPL", "Dec 4, 2026") };
    expect(() => checkRewritten(historical, format(earlier), format(earlier), [])).toThrow(/no memo changed/);
  });

  it("refuses an index that leaves a rewritten memo unpinned or changes another entry", () => {
    const { memoSet } = rewritten();
    expect(() => checkBriefs(briefsBefore, briefsBefore, memoSet, TICKERS)).toThrow(/AAPL is not pinned to its new memo/);
    const other = JSON.parse(rewritten().briefs);
    other.ABT = { digest: "f".repeat(64), reviewDigest: "f".repeat(64) };
    expect(() => checkBriefs(briefsBefore, JSON.stringify(other, null, 2) + "\n", memoSet, TICKERS)).toThrow(/ABT's entry changed/);
    expect(() => checkBriefs(briefsBefore, rewritten().briefs, format({}), TICKERS)).toThrow(/AAPL is not in the rewritten memo set/);
  });

  it("refuses a patch that touches any other path, the historical set included, or deletes, renames or changes a mode", () => {
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nM\t${BRIEFS}`, "")).not.toThrow();
    // The first rewrite adds the rewritten set, and only it.
    expect(() => checkPaths(`A\t${REWRITTEN_MEMOS}\nM\t${BRIEFS}`, ` create mode 100644 ${REWRITTEN_MEMOS}\n`)).not.toThrow();
    expect(() => checkPaths(`A\t${REWRITTEN_MEMOS}`, ` create mode 100755 ${REWRITTEN_MEMOS}\n`)).toThrow(/mode or name/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nM\t${HISTORICAL_MEMOS}`, "")).toThrow(/memos-2026-12-11.json is outside/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nM\tsrc/ai/client.ts`, "")).toThrow(/src\/ai\/client.ts is outside/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nA\t${BRIEFS}`, "")).toThrow(/is added/);
    expect(() => checkPaths(`D\t${BRIEFS}\nM\t${REWRITTEN_MEMOS}`, "")).toThrow(/is deleted/);
    expect(() => checkPaths(`D\t${REWRITTEN_MEMOS}`, ` delete mode 100644 ${REWRITTEN_MEMOS}`)).toThrow(/is deleted/);
    expect(() => checkPaths(`R100\t${REWRITTEN_MEMOS}\t${BRIEFS}`, "")).toThrow(/is outside/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}`, ` mode change 100644 => 100755 ${REWRITTEN_MEMOS}`)).toThrow(/mode or name/);
    expect(() => checkPaths(`M\t${BRIEFS}`, "")).toThrow(/does not change the rewritten memo set/);
    expect(() => checkPaths("", "")).toThrow(/changes nothing/);
  });

  function scratchProposal(edit?: (records: Records) => void) {
    const repo = mkdtempSync(join(tmpdir(), "memo-guard-"));
    onTestFinished(() => rmSync(repo, { recursive: true, force: true }));
    const git = (...args: string[]) => {
      const out = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
      expect(out.status, out.stderr).toBe(0);
      return out.stdout;
    };
    git("init", "-q");
    for (const [path, text] of [[HISTORICAL_MEMOS, historical], [BRIEFS, briefsBefore], [".github/workflows/ci.yml", "name: CI\n"]] as const) {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git("add", "-A");
    git("commit", "-qm", "base");
    const { memoSet, briefs } = rewritten(edit);
    writeFileSync(join(repo, REWRITTEN_MEMOS), memoSet);
    writeFileSync(join(repo, BRIEFS), briefs);
    return { repo, git, memoSet };
  }

  it.each(["success", "refused", "dispatch failure", "stopped"])(
    "checks page two, pushes the bound tree locally and settles after proposal (%s)", scenario => {
    const { repo, git, memoSet } = scratchProposal();
    const at = (path: string) => join(repo, path);
    git("init", "-q", "--bare", "remote.git");
    git("remote", "add", "origin", at("remote.git"));
    git("add", "src");
    const base = git("rev-parse", "HEAD").trim(), tree = git("write-tree").trim(), patch = git("diff", "--cached", "--binary");
    const long = Array.from({ length: 60 }, (_, n) => ({ ticker: "T" + n, outcome: "failed", detail: ["draft: checks: @someone said [go](https://example.invalid) " + "x".repeat(900)] }));
    // Every fault the run asked, subtle ones first, each rewritten at length in words code cannot read.
    const unread = caught((all) => { all.reverse(); for (const f of all) Object.assign(f, { caught: null, how: "rewrote s1.p1.1 as " + "word ".repeat(300) }); });
    const result = JSON.stringify({ ...unread, records: JSON.parse(memoSet), spend: { total: 1, reviews: 0.8, drafts: 0.2 }, notes: ["8 of 12 drafts failed."],
      memos: [...TICKERS.map(ticker => ({ ticker, outcome: "rewritten", detail: [], changes: ["section 1: deleted \"It leads.\" (why)"] })), ...long, { ticker: "COP", outcome: "excluded", detail: ["left out by hand: a wrong claim"] }], review: { batch: "batch_77", collected: { run: "200", attempt: "1" } } });
    const settled = { run: 200, attempt: 1, batch: "batch_77" };
    const settle = settleName("2026-12", "400", "1", settled, 100), snapshot = "c".repeat(64);
    const propose = proposer(repo, { base, tree, snapshot, patch, result, event: "schedule", settle });
    expect(propose({ open: "yes" }).stderr).toContain("A memo proposal is already open");
    expect(existsSync(at("settle/settle.json"))).toBe(false);
    const done = propose({ scenario });
    expect(done.status, done.stderr).toBe(scenario === "success" ? 0 : 1);
    const json = (path: string) => JSON.parse(readFileSync(at(path), "utf8"));
    const branch = "memos/2026-12-19-" + tree.slice(0, 16);
    const head = git("--git-dir=remote.git", "rev-parse", "refs/heads/" + branch).trim();
    expect(git("rev-parse", head + "^{tree}").trim()).toBe(tree);
    expect(git("rev-parse", head + "^").trim()).toBe(base);
    expect(json("pull.json")).toMatchObject({ head: branch, base: "main" });
    // What it says of the memos it leaves out names nobody, links nowhere and is cut short, whatever a model wrote.
    const { body } = json("pull.json") as { body: string };
    expect(body).toContain("- AAPL: section 1: deleted \"It leads.\" (why)");
    expect(body).toContain("- T0 (failed): draft: checks: (at)someone said (go)(https://example.invalid) x");
    expect(body).toMatch(/- and \d+ more, in the run's summary\n\nLeft out by hand:\n\n- COP: left out by hand: a wrong claim/);
    // The faults nobody has judged come first: whoever merges has to read them.
    expect(body.split("\n\n")[1]).toMatch(/^\*\*Before merging, read these 8 reviewer test fault\(s\) by hand\.\*\*/);
    expect(body.split("\n\n")[2]!.split("\n").map((line) => /^- (\S+) on /.exec(line)![1])).toEqual(["obvious-3", "obvious-2", "obvious-1", "subtle-5", "subtle-4", "subtle-3", "subtle-2", "subtle-1"]);
    expect(body).toContain('run the memo lane with mode "exclude" and run 400');
    expect(body).not.toMatch(/@|\[/);
    expect(body.length).toBeLessThan(25_000);
    expect(json("dispatch.json")).toEqual({ ref: branch, inputs: { snapshot, tree } });
    expect(json("settle/settle.json")).toEqual({ name: settle, settled, cents: 100, note: "collected and proposed in https://example.invalid/pr" });
    expect(readFileSync(at("out"), "utf8")).toBe(`pr=https://example.invalid/pr\nhead=${head}\nsettle=${settle}\n`);
    // GitHub holds the pull request's own CI for approval: the bot's run at the pushed head is approved, once, and the
    // fork's held run is not.
    if (scenario === "refused" || scenario === "stopped") {
      expect(existsSync(at("approved.json"))).toBe(false);
      const message = "Memo proposal CI not started. " + (scenario === "refused" ? "GitHub refused to approve CI run" : "Publishing blocked by DEEPVALUE_STOP");
      expect(done.stdout).toContain(message);
      expect(readFileSync(at("summary"), "utf8")).toContain(message);
      return;
    }
    if (scenario === "dispatch failure") expect(done.stdout).toContain("CI dispatch failed");
    expect(json("approved.json")).toEqual({});
    expect(json("run.json")).toMatchObject({ head_sha: head, head_branch: branch });
    expect(done.stdout).toContain("Approved CI run https://example.invalid/runs/77 for " + head + " in https://example.invalid/pr.");
  }, 30_000);

  /** AAPL's memo with its headline cut after it was written, and, if given, a person's clearing of that text. */
  const cut = (cleared?: (digest: string) => Partial<Cleared>) => (records: Records) => {
    const { memo, slots } = records.AAPL as unknown as Slotted, headline = "Even so, " + memo.headline;
    memo.headline = headline;
    slots.text.headline = "Even so, " + slots.text.headline;
    if (cleared) slots.cleared = { by: "a-person", at: "2026-12-19T09:30:00.000Z", run: "400", ...cleared(memoDigest(memo as unknown as Memo, slots.keyed as never)) } as Cleared;
  };
  it("refuses a memo that is not as it was written, unless a person cleared exactly that text", () => {
    const check = (edit: (r: Records) => void) => () => checkRewritten(historical, null, rewritten(edit).memoSet, TICKERS);
    expect(check(cut((memo) => ({ memo })))()).toEqual(TICKERS);
    expect(check(cut())).toThrow(/AAPL: it is not the text its writer wrote, and nobody has read and cleared it/);
    for (const other of [{ memo: "0".repeat(64) }, { by: "" }, { by: "github-actions[bot]" }, { by: null as never }, { run: 400 as never }, { at: ["2026-12-19T09:30:00.000Z"] as never }, { at: undefined }, { at: "yesterday" }, { run: "" }, { run: "x1" }, { note: "more" }]) expect(check(cut((memo) => ({ memo, ...other }))), JSON.stringify(other)).toThrow(/AAPL: it is not the text that was read and cleared/);
    expect(check((r) => { cut((memo) => ({ memo }))(r); (r.AAPL as unknown as { slots: { cleared: unknown } }).slots.cleared = null; })).toThrow(/not the text that was read and cleared/);
    // Nor one changed again after it was cleared, nor one that no longer says what it was written as.
    expect(check((r) => { cut((memo) => ({ memo }))(r); const { memo, slots } = r.AAPL as unknown as Slotted; memo.headline += " Buy."; slots.text.headline += " Buy."; })).toThrow(/not the text that was read and cleared/);
    expect(check((r) => { delete (r.AAPL as unknown as { slots: { written?: string } }).slots.written; })).toThrow(/figures and sources/);
  });

  it("proposes a cleared memo by name and says in full what is still held, in the pull request or, if it is too long, where to read it", () => {
    const run = (edit: (r: Records) => void, over: object) => {
      const { repo, git, memoSet } = scratchProposal(edit), at = (path: string) => join(repo, path);
      git("init", "-q", "--bare", "remote.git");
      git("remote", "add", "origin", at("remote.git"));
      git("add", "src");
      const base = git("rev-parse", "HEAD").trim(), tree = git("write-tree").trim(), patch = git("diff", "--cached", "--binary");
      const result = { ...caught((all) => { for (const f of all) f.caught = true; }), records: JSON.parse(memoSet), spend: { total: 1, reviews: 0.8, drafts: 0.2 }, review: { batch: "batch_1", collected: null },
        memos: [...TICKERS.map((ticker) => ({ ticker, outcome: "rewritten", detail: [] })), { ticker: "ABT", outcome: "held", detail: ["held for a person to read"] }, { ticker: "KO", outcome: "failed", detail: ["draft: checks"] }], ...over };
      const done = proposer(repo, { base, tree, snapshot: "c".repeat(64), patch, result: JSON.stringify(result) })();
      return { done, body: existsSync(at("pull.json")) ? (JSON.parse(readFileSync(at("pull.json"), "utf8")) as { body: string }).body : null };
    };
    const right = cut((memo) => ({ memo })), clearing = ((rewritten(right).memoSet && JSON.parse(rewritten(right).memoSet)) as Record<string, Slotted>).AAPL!.slots.cleared!;
    const reproposed = { run: "300", attempt: "1", planned: { run: "300", attempt: "1" }, excluded: {}, cleared: { AAPL: clearing } };
    const reading = (words: string) => [{ ticker: "ABT", memo: "d".repeat(64), report: `### ABT: Abbott\n\n- Before: ${words}\n- After: nothing, the sentence is gone.` }];
    const score = { answers: {}, last: { caught: 9, missed: 2, unread: 9, of: 20, alarm: false }, alarms: 0 };
    const good = run(right, { reproposed, reading: reading("The @price holds."), history: { waiting: {}, score } });
    expect(good.done.status, good.done.stderr).toBe(0);
    expect(good.body).toMatch(/^\*\*Accepted 2, held for reading 1, failed 1, rejected 0\.\*\* Memo lane run /);
    expect(good.body).toContain("These are the memos of run 300, proposed again with AAPL, which a person has read. This run made no API call.");
    expect(good.body).toContain("Held before, and in this pull request because a person read them:\n\n- AAPL: read and cleared by a-person on 2026-12-19 09:30 UTC, run 400");
    expect(good.body).toContain("**Held for a person to read, and not in this pull request: ABT.**");
    expect(good.body).toContain('merge or close this, then run the memo lane with mode "clear", run 400 and their tickers');
    expect(good.body!.endsWith("### ABT: Abbott\n\n- Before: The (at)price holds.\n- After: nothing, the sentence is gone.")).toBe(true);
    // No alarm, and too few caught to do without reading the unread ones: the owner is asked to, as in the run's summary.
    expect(good.body).toContain("Read those 9 by hand: unless at least 3 of them were caught, read every memo proposed this month by hand.");
    // Too long for a pull request: said, counted, and never cut short.
    const long = run(right, { reproposed, reading: reading("Word ".repeat(13_000)) });
    expect(long.body).toMatch(/^\*\*Accepted 2, held for reading 1/);
    expect(long.body).toContain("Each one's edits and whole text are too long for this page: read them at https://github.com/Vekbat/deepvalue/actions/runs/400, or in held-memos.md in that run's artifact memo-result-400-1.");
    expect(long.body).not.toContain("Word Word");
    // The patch, its records and the run's result must tell one story, or nothing is pushed.
    const cases: [string, (r: Records) => void, object, RegExp][] = [
      ["a held memo in the patch", right, { reproposed, reading: [{ ...reading("x")[0]!, ticker: "ABBV" }] }, /ABBV is held for a person to read, and is in the patch/],
      ["a clearing the run does not know of", right, {}, /AAPL's record and the run's result do not agree on who cleared it/],
      ["a clearing by someone else", right, { reproposed: { ...reproposed, cleared: { AAPL: { ...clearing, by: "someone" } } } }, /do not agree on who cleared it/],
      ["a memo that needed none", () => undefined, { reproposed }, /do not agree on who cleared it/],
      ["an edited memo nobody cleared", cut(), {}, /AAPL: it is not the text its writer wrote, and nobody has read and cleared it/],
    ];
    for (const [name, edit, over, reason] of cases) {
      const { done, body } = run(edit, over);
      expect(done.status, name).toBe(1);
      expect(done.stderr, name).toMatch(reason);
      expect(body, name).toBeNull();
    }
  }, 60_000);

  it("refuses, through git, a real patch that also touches the historical set or a workflow", () => {
    const { repo, git } = scratchProposal();
    // As run.ts patch does for the first rewrite: the new file is intended, so the diff and the patch carry it.
    git("add", "--intent-to-add", "--", REWRITTEN_MEMOS);
    expect(git("diff", "--name-status", "HEAD")).toBe(`A\t${REWRITTEN_MEMOS}\nM\t${BRIEFS}\n`);
    expect(() => checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"))).not.toThrow();
    writeFileSync(join(repo, HISTORICAL_MEMOS), historical.replace("Dec 11, 2026", "Dec 18, 2026"));
    expect(() => checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"))).toThrow(/memos-2026-12-11\.json is outside/);
    writeFileSync(join(repo, HISTORICAL_MEMOS), historical);
    writeFileSync(join(repo, ".github/workflows/ci.yml"), "name: CI\npermissions: write-all\n");
    expect(() => checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"))).toThrow(/\.github\/workflows\/ci\.yml is outside/);
  });
});

// --- Spending -------------------------------------------------------------------------------------------------------

describe("memo lane: the spending guard", () => {
  const cfg = config();

  it("prices drafts at the in-app list price, halved for Batches, and refuses an unknown model", () => {
    expect(listPrice("claude-sonnet-5-6")).toMatchObject({ input: 2, output: 10 });
    expect(listPrice("gpt-6.3-astra")).toBeNull();
    expect(listPrice("constructor")).toBeNull();
    // 1,000 bytes in, plus the schema and framing, at $2 and 13,456 tokens out at $10 per million, halved.
    const schema = (value: unknown) => Buffer.byteLength(JSON.stringify(value)) + 1000;
    expect(cfg.drafter.overheadTokens).toBe(schema(SLOT_MEMO_FORM.schema));
    expect(cfg.reviewer.overheadTokens).toBe(schema(SLOT_VERDICT_FORM.schema));
    expect(cfg.drafter.overheadTokens).toBeGreaterThan(1500);
    expect(draftCeiling(cfg.drafter, "x".repeat(400), "y".repeat(600))).toBeCloseTo(((1000 + cfg.drafter.overheadTokens) * 2 + 13_456 * 10) / 1e6 / 2, 12);
    expect(draftCeiling({ ...cfg.drafter, price: null }, "", "")).toBe(Infinity);
    // The reviewer's reservation uses its whole 4,000-token output limit, reasoning included.
    expect(cfg.reviewer.maxOutputTokens).toBe(4_000);
    expect(reviewCeiling(cfg.reviewer, "x".repeat(400), "y".repeat(600))).toBeCloseTo(((1000 + cfg.reviewer.overheadTokens) * 4 + 4000 * 20) / 1e6, 12);
    // Sonnet 5.6 bills a cache read at $0.10 a million, 5% of its input price, not a tenth (re-review): as configured
    // and as the fallback for a price without cache multiples.
    expect(cfg.drafter.price!.cache).toEqual({ read: 0.05, write: 1.25 });
    const million = { inputTokens: 1e6, outputTokens: 1e6, cachedInputTokens: 1e6, cacheWriteTokens: 1e6 };
    expect(actualCost(cfg.drafter.price!, million, 0.5)).toBeCloseTo((2 + 10 + 0.1 + 2.5) / 2, 9);
    expect(actualCost(cfg.drafter.price!, { ...NO_CACHE, cachedInputTokens: 1e6 })).toBeCloseTo(listPrice(DRAFTER_MODEL)!.cachedInput, 9);
    expect(actualCost({ input: 2, output: 10 }, million, 0.5)).toBeCloseTo((2 + 10 + 0.1 + 2.5) / 2, 9);
  });

  it("takes the reviewer's price only for exactly its model, and caps only as plain dollar amounts", () => {
    expect(reviewerPrice("gpt-6.3-astra:8/40", "gpt-6.3-astra")).toEqual({ input: 8, output: 40, cache: { read: 0.05, write: 1.25 } });
    expect(reviewerPrice("gpt-6.3-astra:0/40", "gpt-6.3-astra")).toBeNull();
    expect(reviewerPrice("gpt-6.3:8/40", "gpt-6.3-astra")).toBeNull();
    expect(reviewerPrice(undefined, "gpt-6.3-astra")).toBeNull();
    expect(dollars(undefined, 60)).toBe(60);
    expect(dollars(" 75.50 ", 60)).toBe(75.5);
    for (const bad of ["1e9", "60 USD", "$60", "-1", "Infinity"]) expect(() => dollars(bad, 60)).toThrow();
    expect(config()).toMatchObject({ runCap: 100, monthCap: 100, pilot: false, maxMemos: 300 });
    expect(config({ DEEPVALUE_MEMO_RUN_CAP_USD: "25", DEEPVALUE_MEMO_MONTH_CAP_USD: "80" })).toMatchObject({ runCap: 25, monthCap: 80 });
  });

  it("refuses a price below the verified rate unless the override is set, and then says so (the 4/2 repro)", () => {
    // At 4/2 the guard would admit 298 memos for $99.87 that cost about $150 at the real 4/20.
    expect(() => config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2" }))
      .toThrow("The reviewer's Batch price gpt-6.3-astra 4/2 is below its verified rate of 4/20 dollars per million tokens. Set DEEPVALUE_MEMO_REVIEWER_PRICE to at least that, or set DEEPVALUE_MEMO_PRICE_OVERRIDE to true to use it anyway");
    expect(() => config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:3.99/40" })).toThrow(/below its verified rate/);
    expect(() => config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2", DEEPVALUE_MEMO_PRICE_OVERRIDE: "yes" })).toThrow(/DEEPVALUE_MEMO_PRICE_OVERRIDE must be one of true, false/);
    const overridden = config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2", DEEPVALUE_MEMO_PRICE_OVERRIDE: "true" });
    expect(overridden.reviewer.price).toMatchObject({ input: 4, output: 2 });
    expect(overridden.overrides).toEqual(["The reviewer's Batch price gpt-6.3-astra 4/2 is below its verified rate of 4/20 dollars per million tokens; used because DEEPVALUE_MEMO_PRICE_OVERRIDE is true"]);
    // At the verified rate, or above it, nothing is overridden; the drafter's list price is at its verified rate.
    expect(config().overrides).toEqual([]);
    expect(config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:8/40" }).overrides).toEqual([]);
    expect(listPrice(DRAFTER_MODEL)).toMatchObject(VERIFIED_PRICES.drafterList);
    // Under the same cap, the verified price admits fewer memos than the underpriced one would have.
    const at = (env: Record<string, string>) => laneplan(Object.keys(SAVED).slice(0, 60), { config: config({ DEEPVALUE_MEMO_RUN_CAP_USD: "20", ...env }) }).jobs.length;
    const under = at({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2", DEEPVALUE_MEMO_PRICE_OVERRIDE: "true" }), verified = at({});
    expect(verified).toBeGreaterThan(20);
    expect(under).toBeGreaterThan(verified + 3);
  });

  it("allows the smaller of the run cap and what is left of the month, and fits items in order", () => {
    expect(allowance(60, 200, 0).dollars).toBe(60);
    expect(allowance(60, 200, 170).dollars).toBe(30);
    expect(allowance(60, 200, 230).dollars).toBe(0);
    expect(affordable([1, 1, 1], 0.5, 2.6)).toBe(2);
    expect(affordable([1], 3, 2)).toBe(0);
    expect(affordable([Infinity], 0, 100)).toBe(0);
    expect(upCents(0.101)).toBe(11);
    expect(upCents(0.1)).toBe(10);
    // The least that can be added to a cent still counts (25 millionths of a cent), and binary rounding does not.
    expect(upCents(0.01000025)).toBe(2);
    expect(upCents(0.1 + 0.2)).toBe(30);
    expect(upCents(1.1 * 3)).toBe(330);
    expect(upCents(0)).toBe(0);
  });

});

// --- The ledger -----------------------------------------------------------------------------------------------------

const paidJob = (attempt: number, started: string, completed: string | null = started.replace(/T\d\d/, "T23"), ran = true): LaneJob => ({
  attempt, status: completed ? "completed" : "in_progress", conclusion: completed ? "success" : null, started, completed,
  steps: [{ name: "Plan", status: "completed", conclusion: "success" },
    ...PAID_STEPS.map((name) => ({ name, status: ran ? "completed" : "completed", conclusion: ran ? "success" : "skipped" }))],
});
const lane = (id: number, attempts: LaneJob[], records: [string, "reserve" | "actual" | "unknown", number, number?][], created = attempts[0]?.started ?? "2026-12-10T01:00:00Z"): LedgerRun => ({
  id, attempts: Math.max(1, ...attempts.map((a) => a.attempt)), created, lane: attempts,
  artifacts: [...records.map(([month, kind, cents, attempt = 1]) => ledgerName(month, String(id), String(attempt), kind, cents)), `memo-result-${id}-1`],
});
const NOW = new Date("2026-12-20T12:00:00Z");

describe("memo lane: the ledger", () => {
  it("counts each attempt's actual spend, else its whole reserve, from this workflow's runs", () => {
    const runs = [
      lane(100, [paidJob(1, "2026-12-01T10:00:00Z")], [["2026-12", "reserve", 6000], ["2026-12", "actual", 1234]]),
      lane(101, [paidJob(1, "2026-12-02T10:00:00Z")], [["2026-12", "reserve", 6000]]), // stopped before recording: counts in full
      lane(102, [paidJob(1, "2026-12-03T10:00:00Z", undefined, false), paidJob(2, "2026-12-03T12:00:00Z")], [["2026-12", "reserve", 2500, 2], ["2026-12", "actual", 0, 2]]),
      lane(90, [paidJob(1, "2026-11-05T10:00:00Z")], [["2026-11", "actual", 9999]]), // November
    ];
    const ledger = readLedger(runs, "2026-12", NOW);
    expect(ledger.dollars).toBe(72.34);
    expect(ledger.entries.map((e) => [e.run, e.attempt, e.kind, e.cents])).toEqual([[100, 1, "actual", 1234], [101, 1, "reserve", 6000], [102, 2, "actual", 0]]);
    expect(readLedger([], "2026-12", NOW)).toEqual({ dollars: 0, attempts: 0, entries: [] });
    expect(readLedger(runs, "2026-11", NOW).dollars).toBe(99.99);
  });

  it("refuses a record listed under another run than the one it names, the forged zero (repro)", () => {
    // Run 200 reserved $60. A record claiming run 200 spent nothing, uploaded by another run, must not cancel it.
    const reserved = lane(200, [paidJob(1, "2026-12-05T10:00:00Z")], [["2026-12", "reserve", 6000]]);
    const forger: LedgerRun = { ...lane(201, [], [], "2026-12-06T10:00:00Z"), artifacts: [ledgerName("2026-12", "200", "1", "actual", 0)] };
    expect(() => readLedger([reserved, forger], "2026-12", NOW)).toThrow(new LedgerError("Run 201 lists a ledger record for run 200"));
    // Alone, run 200 counts its full reserve.
    expect(readLedger([reserved], "2026-12", NOW).dollars).toBe(60);
    // A record for an attempt the run never had is refused too.
    const extra = { ...reserved, artifacts: [...reserved.artifacts, ledgerName("2026-12", "200", "3", "actual", 0)] };
    expect(() => readLedger([extra], "2026-12", NOW)).toThrow(/attempt 3, which it never had/);
  });

  it("refuses a history where an attempt ran a paid step and has no record, the deleted ledger (repro)", () => {
    const deleted = lane(300, [paidJob(1, "2026-12-07T10:00:00Z")], []);
    expect(() => readLedger([deleted], "2026-12", NOW)).toThrow(new LedgerError("Run 300 attempt 1 ran a paid step and has no ledger record"));
    // A run whose paid steps were skipped, or whose lane job never ran, spent nothing and needs no record.
    expect(readLedger([lane(301, [paidJob(1, "2026-12-07T10:00:00Z", undefined, false)], [])], "2026-12", NOW).dollars).toBe(0);
    expect(readLedger([lane(302, [], [], "2026-12-07T10:00:00Z")], "2026-12", NOW).dollars).toBe(0);
    // Once that month is over, it no longer blocks the next one.
    expect(readLedger([deleted], "2027-01", new Date("2027-01-05T00:00:00Z")).dollars).toBe(0);
  });

  it("treats a lane job that ran with no step list as one that may have spent", () => {
    const job: LaneJob = { attempt: 1, status: "completed", conclusion: "failure", started: "2026-12-08T10:00:00Z", completed: "2026-12-08T11:00:00Z", steps: [] };
    expect(mayHaveSpent(job)).toBe(true);
    expect(mayHaveSpent({ ...job, conclusion: "skipped", started: null })).toBe(false);
    expect(mayHaveSpent({ ...job, steps: [{ name: "Draft (Anthropic Batches)", status: "in_progress", conclusion: null }] })).toBe(true);
    expect(mayHaveSpent({ ...job, steps: [{ name: "Review (OpenAI)", status: "queued", conclusion: null }] })).toBe(false);
  });

  it("counts a run that crosses the end of a month against both months (repro)", () => {
    const crossing = lane(400, [paidJob(1, "2026-11-30T22:00:00Z", "2026-12-01T03:00:00Z")], [["2026-11", "reserve", 6000], ["2026-11", "actual", 4321]]);
    expect(readLedger([crossing], "2026-11", NOW).dollars).toBe(43.21);
    expect(readLedger([crossing], "2026-12", NOW).entries).toEqual([{ run: 400, attempt: 1, kind: "actual", cents: 4321, months: ["2026-11", "2026-12"] }]);
    // Still running at the turn of the month: it counts in the new one too.
    const running = lane(401, [paidJob(1, "2026-11-30T23:00:00Z", null)], [["2026-11", "reserve", 6000]]);
    expect(readLedger([running], "2026-12", new Date("2026-12-01T00:30:00Z")).dollars).toBe(60);
    // 35 days back: past the previous month's first day, and far enough for a run re-run up to 30 days after it was created.
    expect(windowStart("2026-12")).toBe("2026-10-27");
    expect(windowStart("2027-01")).toBe("2026-11-27");
    expect(windowStart("2027-03")).toBe("2027-01-25");
  });

  it("keeps every attempt without a clean actual in the next month for the day it could still bill (the $100 run at 23:00 on Dec 31)", () => {
    const late = (records: [string, "reserve" | "actual" | "unknown", number][], completed = "2026-12-31T23:40:00Z") =>
      lane(700, [paidJob(1, "2026-12-31T23:00:00Z", completed)], records);
    const january = new Date("2027-01-01T06:00:00Z");
    // Only its reserve: it stopped before recording (a crash before the batch id was saved, say). All $100 counts in January too.
    expect(readLedger([late([["2026-12", "reserve", 10000]])], "2027-01", january)).toMatchObject({ dollars: 100, entries: [{ kind: "reserve", months: ["2026-12", "2027-01"] }] });
    // Its spend includes requests of unknown billing (a batch create that timed out): counted in January too, at that spend.
    expect(readLedger([late([["2026-12", "reserve", 10000], ["2026-12", "unknown", 9500]])], "2027-01", january))
      .toMatchObject({ dollars: 95, entries: [{ kind: "unknown", months: ["2026-12", "2027-01"] }] });
    // Still in January's count once the day is over: the month it may have been billed in keeps it.
    expect(readLedger([late([["2026-12", "unknown", 9500]])], "2027-01", new Date("2027-01-20T00:00:00Z")).dollars).toBe(95);
    // A clean actual ends with its job, and a run that ended more than a day before the month began is not January's.
    expect(readLedger([late([["2026-12", "reserve", 10000], ["2026-12", "actual", 9500]])], "2027-01", january).dollars).toBe(0);
    expect(readLedger([late([["2026-12", "reserve", 10000]], "2026-12-30T22:00:00Z")], "2027-01", january).dollars).toBe(0);
    // A reserve whose paid steps never started spent nothing after its job: no tail.
    expect(readLedger([lane(701, [paidJob(1, "2026-12-31T23:00:00Z", "2026-12-31T23:40:00Z", false)], [["2026-12", "reserve", 10000]])], "2027-01", january).dollars).toBe(0);
    // The name of an unknown record, and of a pending one, which names its batch.
    expect(ledgerName("2026-12", "700", "1", "unknown", 9500)).toBe("memo-ledger-2026-12-r700-a1-unknown-9500");
    expect(ledgerName("2026-12", "700", "1", "pending", 9500, "batch_x1")).toBe("memo-ledger-2026-12-r700-a1-pending-batch_x1-9500");
    expect(() => ledgerName("2026-12", "700", "1", "pending", 9500)).toThrow(LedgerError);
    expect(() => ledgerName("2026-12", "700", "1", "actual", 9500, "batch_x1")).toThrow(LedgerError);
  });

  it("finds a run created on Jan 31 and re-run on March 1, and counts the re-run in March", () => {
    const rerun = lane(950, [paidJob(1, "2027-01-31T10:00:00Z"), paidJob(2, "2027-03-01T08:00:00Z")], [["2027-01", "actual", 100, 1], ["2027-03", "actual", 2500, 2]]);
    // GitHub lists runs by their first creation date: March's query must reach back to it.
    expect(windowStart("2027-03") <= rerun.created.slice(0, 10)).toBe(true);
    expect(readLedger([rerun], "2027-03", new Date("2027-03-02T00:00:00Z"))).toMatchObject({ dollars: 25, entries: [{ run: 950, attempt: 2, kind: "actual", cents: 2500 }] });
    // And any run re-run up to 30 days after it was created, in any month.
    for (const month of ["2026-12", "2027-01", "2027-03", "2028-03"]) {
      const [year, m] = month.split("-").map(Number) as [number, number];
      const earliest = new Date(Date.UTC(year, m - 1, 1) - 31 * 86_400_000 - 31 * 3_600_000).toISOString().slice(0, 10);
      expect(windowStart(month) <= earliest, month).toBe(true);
    }
  });

  it("settles a pending batch by its id, whichever run is older (an old re-run collecting a newer run's batch)", () => {
    const newer: LedgerRun = { ...lane(900, [paidJob(1, "2026-12-10T10:00:00Z")], [["2026-12", "reserve", 10000]]), main: true };
    newer.artifacts.push(ledgerName("2026-12", "900", "1", "pending", 7300, "batch_new"));
    expect(readLedger([newer], "2026-12", NOW).dollars).toBe(73);
    // Run 850's second attempt, a re-run days later, collected run 900's batch: $12.
    const older: LedgerRun = { ...lane(850, [paidJob(1, "2026-12-05T10:00:00Z"), paidJob(2, "2026-12-12T10:00:00Z", undefined, false)], [["2026-12", "actual", 500, 1]]), main: true };
    const collected = { ...older, artifacts: [...older.artifacts, settleName("2026-12", "850", "2", { run: 900, attempt: 1, batch: "batch_new" }, 1200)] };
    expect(readLedger([newer, collected], "2026-12", NOW)).toMatchObject({ dollars: 17,
      entries: expect.arrayContaining([expect.objectContaining({ run: 900, kind: "settled", cents: 1200 }), expect.objectContaining({ run: 850, kind: "actual", cents: 500 })]) });
    // A settle for another batch, from a run not on main, or by the attempt itself never replaces the pending count.
    const otherBatch = { ...older, artifacts: [...older.artifacts, settleName("2026-12", "850", "2", { run: 900, attempt: 1, batch: "batch_old" }, 1200)] };
    expect(readLedger([newer, otherBatch], "2026-12", NOW).dollars).toBe(78);
    expect(readLedger([newer, { ...collected, main: false }], "2026-12", NOW).dollars).toBe(78);
    const itself = { ...newer, artifacts: [...newer.artifacts, settleName("2026-12", "900", "1", { run: 900, attempt: 1, batch: "batch_new" }, 1)] };
    expect(readLedger([itself], "2026-12", NOW).dollars).toBe(73);
    // An attempt cannot leave two batches pending.
    const two = { ...newer, artifacts: [...newer.artifacts, ledgerName("2026-12", "900", "1", "pending", 100, "batch_two")] };
    expect(() => readLedger([two], "2026-12", NOW)).toThrow(/left two review batches pending/);
  });

  it("leaves out only the attempt reading it, and refuses a malformed listing", () => {
    const run = lane(500, [paidJob(1, "2026-12-09T10:00:00Z"), paidJob(2, "2026-12-09T14:00:00Z", null, false)], [["2026-12", "actual", 500]]);
    expect(readLedger([run], "2026-12", NOW, { run: 500, attempt: 2 }).dollars).toBe(5);
    expect(() => readLedger([run, run], "2026-12", NOW)).toThrow(/repeats/);
    const twoMonths = { ...run, artifacts: [ledgerName("2026-12", "500", "1", "reserve", 1), ledgerName("2026-11", "500", "1", "actual", 1)] };
    expect(() => readLedger([twoMonths], "2026-12", NOW)).toThrow(/two months/);
  });
});

describe("memo lane: the paid-AI switch", () => {
  it("is off unless the memo switch is exactly true and the operator stop is not", () => {
    expect(MEMO_AI_SWITCH).toBe("DEEPVALUE_MEMO_AI");
    expect(paidAI(env({})).memos).toBe(false);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "TRUE" })).memos).toBe(false);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "1" })).memos).toBe(false);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "true" })).memos).toBe(true);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "true" }))).toEqual({ memos: false, reason: "DEEPVALUE_STOP is true" });
    // The weekly refresh itself never makes a paid call, whatever the memo switch says.
    expect(controls(env({ DEEPVALUE_MEMO_AI: "true" })).paidAI).toBe(false);
  });
});

// --- Status ---------------------------------------------------------------------------------------------------------

const last: LaneResult = {
  schema: 1, decision: "none", reasons: ["No memo passed review and the checks."], held: [], notes: ["The reviewer missed, or did not review, one obvious test fault: obvious-2 (a flipped comparison)."],
  memos: [{ ticker: "ABBV", outcome: "rejected", detail: ["reviewer rejected: wrong | direction"] }, { ticker: "ACN", outcome: "deferred", detail: ["withheld"] }],
  faults: [
    { id: "obvious-1", kind: "obvious", ticker: "KO", about: "a wrong price", caught: true, reviewed: true, how: "rejected the memo, naming s1.p1.1" },
    { id: "obvious-2", kind: "obvious", ticker: "KO", about: "a flipped comparison", caught: false, reviewed: true, how: "approved it" },
    { id: "subtle-7", kind: "subtle", ticker: "MO", about: "a cause the evidence does not give", caught: null, reviewed: true, how: "rewrote s2.p1.1 as \"The price rests on growth.\"" },
  ],
  codeFaults: (["figure", "comparison", "advice"] as const).map((fault) => ({ fault, ticker: "KO", slotted: "", caught: true })),
  counts: { attempted: 2, rewritten: 0, rejected: 1, failed: 1, deferred: 1, pending: 0, dated: 4, withdrawn: 3 },
  spend: { drafts: 0.1, reviews: 0.25, total: 0.35, allowance: 60, usage: { drafts: usage(1, 1), reviews: usage(1, 1) }, unknown: { requests: 0, dollars: 0 } },
  reserved: 1.6,
  review: { mode: "batch", model: "gpt-6.3-astra", effort: "low", batch: "batch_abc", collected: null },
  rates: { reviewed: 1, reject: 1, redraft: 0.5 },
  reasoning: { reviews: 4, total: 9000, max: 4000 },
  records: {}, accepted: [],
};

describe("memo lane: status", () => {
  it("reports the switches, spend, memo counts, withheld issuers and notes", () => {
    const citation = { cik: "1", accession: "0000000001-26-000001", form: "8-K", filed: "2026-12-16", items: ["4.02"], classification: "restatement" };
    const text = statusReport({
      stale: { ...staleList(["AAPL"], ["ACN"]), dated: ["MSFT", "KO"], unbound: ["XYZ"] },
      register: { schema: 1, asOf: "2026-12-18", issuers: [{ ticker: "ACN", held: { asOf: "2026-12-11", price: 1, value: 1, method: "dcf", gap: 0 }, events: [{ symbol: "ACN", event: citation }] }],
        releases: [{ ticker: "KO", symbol: "KO", event: { ...citation, items: ["2.02"] } }] },
      ledger: { dollars: 0.35, attempts: 1, entries: [] },
      last, history: { score: { answers: { "subtle-7": null, "subtle-1": true }, last: null, alarms: 0 }, waiting: { AAPL: { runs: 3, outcome: "failed", reasons: ["draft: checks: a | b"] }, ACN: { runs: 1, outcome: "deferred", reasons: ["over the run's limit"] }, MSFT: { runs: 9, outcome: "failed", reasons: ["rewritten since"] } } },
      config: config({ DEEPVALUE_MEMO_AI: "false" }), keys: { anthropic: false, openai: true }, current: 497, month: "2026-12",
    });
    expect(text).toContain("Paid AI: **off** (DEEPVALUE_MEMO_AI is not set to true)");
    expect(text).toContain("Anthropic missing, OpenAI present");
    expect(text).toContain("price $4.00 in / $20.00 out per million tokens");
    expect(text).toContain("Caps: $100.00 a run, $100.00 a month.");
    expect(text).toContain("Reviews: Astra 6.3 (gpt-6.3-astra), low effort, through OpenAI's Batch API, up to 4,000 output tokens");
    // What the pilot measures, from the last run's record.
    expect(text).toContain("Reviews: OpenAI Batch (batch_abc), gpt-6.3-astra at low effort.");
    expect(text).toContain("Reasoning tokens: 9,000 over 4 review(s), 2,250 on average, at most 4,000.");
    expect(text).toContain("Reject rate 100% of 1 reviewed draft(s); redraft rate 50%.");
    expect(text).toContain("Actual $0.35 against $1.60 reserved.");
    expect(text).toContain("$0.35 this month across 1 run attempt(s)");
    expect(text).toContain("Current: 497. Dated and still shown: 2. Withdrawn: 2. Not attached because the ticker now names another issuer: 1.");
    expect(text).toContain("attempted 2, rewritten 0, rejected 1, failed 1, deferred 1");
    expect(text).toContain("Test faults: 1 of 2 obvious caught, 1 missed or not reviewed, 0 to be read by hand; 0 of 1 subtle caught, 0 missed or not reviewed, 1 to be read by hand.");
    expect(text).toContain("**Missed:** obvious-2 on KO (a flipped comparison). The reviewer's answer: approved it.");
    expect(text).toContain('**Read by hand:** subtle-7 on MO (a cause the evidence does not give). The reviewer rewrote s2.p1.1 as "The price rests on growth."');
    expect(text).toContain("Code's own test faults: figure caught, comparison caught, advice caught.");
    // Who waits, and the reviewer's score: only companies whose memo is still withdrawn.
    expect(text).toContain("No full reviewer score yet: it takes at least four runs. This round so far: 1 caught of 2 asked, 1 to be read by hand, out of 20.");
    expect(text).toContain("**Waiting more than 2 runs:** AAPL (3).");
    expect(text).toContain("| AAPL | 3 | failed | draft: checks: a / b |");
    expect(text).not.toContain("| MSFT |");
    expect(text).toContain("| ACN | 2026-12-11 | 8-K items 4.02 filed 2026-12-16 (SEC 0000000001-26-000001) |");
    expect(text).toContain("| KO | 8-K items 2.02 filed 2026-12-16 (SEC 0000000001-26-000001) |");
  });

  it("never bills a run for another's work: an exclusion and a collection spend nothing of their own", () => {
    const at = (own: Partial<LaneResult>) => statusReport({ stale: staleList([]), register: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] }, ledger: { dollars: 0.35, attempts: 1, entries: [] }, last: { ...last, ...own }, config: config(), keys: null, month: "2026-12" });
    const planned = { run: "300", attempt: "1" };
    expect(at({})).toContain("Last run: $0.35 (drafts $0.10, reviews $0.25).");
    expect(at({ reproposed: { run: "310", attempt: "1", planned, excluded: { ABBV: "thin" } } })).toContain("Last run: nothing of its own. It proposed run 310's memos again; what they cost, $0.35 (drafts $0.10, reviews $0.25), is run 300's bill.");
    expect(at({ review: { ...last.review, collected: planned } })).toContain("Last run: nothing of its own. It collected run 300's reviews; what they cost, $0.35 (drafts $0.10, reviews $0.25), is run 300's bill.");
  });

  it("says plainly when the ledger cannot be read, the price is missing, or no run is on record", () => {
    const text = statusReport({ stale: staleList([]), register: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] },
      ledger: { error: "Run 300 attempt 1 ran a paid step and has no ledger record" }, last: null,
      config: config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "astra" }), keys: null, month: "2026-12" });
    expect(text).toContain("The ledger could not be read or verified: Run 300 attempt 1 ran a paid step and has no ledger record. The lane spends nothing until it can be.");
    expect(text).toContain("**not configured**, so the lane will not call it");
    expect(text).toContain("not yet checked (no lane run is on record)");
    expect(text).toContain("None at the 2026-12-18 close.");
    expect(text).toContain("No memo lane run is on record.");
    const pilot = statusReport({ stale: staleList([]), register: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] }, ledger: { dollars: 0, attempts: 0, entries: [] },
      last: null, config: config({ DEEPVALUE_MEMO_PILOT: "true" }), keys: null, month: "2026-12" });
    expect(pilot).toContain("Caps: $40.00 a run, $100.00 a month. **Pilot**: at most 50 memos a run.");
    expect(statusReport({ stale: staleList([]), register: { schema: 1, asOf: "x", issuers: [], releases: [] }, ledger: { dollars: 0, attempts: 0, entries: [] }, last: null, config: null, keys: null, month: "2026-12" }))
      .toContain("A memo lane repository variable is malformed");
  });

  it("summarises a run without breaking its table on a reviewer's text", () => {
    const text = resultSummary(last);
    expect(text).toContain("**Memo lane: nothing published.**");
    expect(text).toContain("| ABBV | rejected | reviewer rejected: wrong / direction |");
    expect(text).not.toContain("| ACN |");
  });

  it("fits in an issue, however many companies wait and whatever their reasons say", () => {
    const waiting = Object.fromEntries(Object.keys(SAVED).slice(0, 300).map((t) => [t, { runs: 1, outcome: "failed", reasons: ["draft: checks: " + "long ".repeat(200)] }]));
    const text = statusReport({ stale: staleList([], Object.keys(waiting)), register: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] }, ledger: { dollars: 0, attempts: 0, entries: [] },
      last, history: { waiting, score: { answers: {}, last: null, alarms: 0 } }, config: config(), keys: null, month: "2026-12" });
    expect(text).toContain("(the first 40 of 300)");
    expect(text.length).toBeLessThan(65_000);
  });

  it("repeats a model's words with nothing in them that GitHub acts on", () => {
    // The marker is put together here, so that no file or diff of ours holds one.
    const marker = "[" + "skip ci" + "]";
    expect(plain("Ask @someone\n[here](https://example.invalid) <img src=x> `run` " + marker)).toBe("Ask (at)someone (here)(https://example.invalid) img src=x 'run' (skip ci)");
  });
});

// --- The run.ts plan step with no keys: green, a clear summary, no network ----------------------------------------

describe("memo lane: the plan step with no keys", () => {
  it("exits green with a summary and makes no call", () => {
    const dir = mkdtempSync(join(tmpdir(), "memo-plan-"));
    const shims = join(dir, "bin");
    mkdirSync(shims);
    for (const cmd of ["gh", "curl", "git"]) writeFileSync(join(shims, cmd), `#!/bin/sh\ntouch "${join(dir, "attempted")}"\nexit 1\n`, { mode: 0o700 });
    writeFileSync(join(dir, "stale.json"), JSON.stringify(staleList(["AAPL", "ABBV"])));
    const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/memos/run.ts", "plan"], {
      encoding: "utf8", timeout: 120_000,
      env: { NODE_ENV: "test", PATH: `${shims}:${process.env.PATH}`, HOME: dir, MEMO_LANE_DIR: join(dir, "lane"), STALE_FILE: join(dir, "stale.json"),
        GITHUB_OUTPUT: join(dir, "output"), GITHUB_STEP_SUMMARY: join(dir, "summary"), GITHUB_REPOSITORY: "Vekbat/deepvalue",
        DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/20", HAS_ANTHROPIC_KEY: "false", HAS_OPENAI_KEY: "false" },
    });
    expect(out.status, out.stderr).toBe(0);
    expect(existsSync(join(dir, "attempted"))).toBe(false);
    expect(readFileSync(join(dir, "output"), "utf8")).toBe("go=false\n");
    const summary = readFileSync(join(dir, "summary"), "utf8");
    expect(summary).toContain("**Memo lane plan: no calls.**");
    expect(summary).toContain("No ANTHROPIC_API_KEY or OPENAI_API_KEY in the memo-ai environment. No calls were made.");
    expect(JSON.parse(readFileSync(join(dir, "lane", "plan.json"), "utf8"))).toMatchObject({ decision: "stop", jobs: [], keys: { anthropic: false, openai: false } });
    expect(existsSync(join(dir, "lane", "reserve.json"))).toBe(false);
  }, 120_000);

  // A malformed cap fails the run only when the lane could otherwise spend: off, or without its keys, it is idle.
  function planWith(extra: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "memo-plan-"));
    const shims = join(dir, "bin");
    mkdirSync(shims);
    for (const cmd of ["gh", "curl", "git"]) writeFileSync(join(shims, cmd), `#!/bin/sh\ntouch "${join(dir, "attempted")}"\nexit 1\n`, { mode: 0o700 });
    writeFileSync(join(dir, "stale.json"), JSON.stringify(staleList(["AAPL"])));
    const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/memos/run.ts", "plan"], {
      encoding: "utf8", timeout: 120_000,
      env: { NODE_ENV: "test", PATH: `${shims}:${process.env.PATH}`, HOME: dir, MEMO_LANE_DIR: join(dir, "lane"), STALE_FILE: join(dir, "stale.json"),
        GITHUB_OUTPUT: join(dir, "output"), GITHUB_STEP_SUMMARY: join(dir, "summary"), GITHUB_REPOSITORY: "Vekbat/deepvalue",
        DEEPVALUE_MEMO_RUN_CAP_USD: "sixty", ...extra },
    });
    return { out, attempted: existsSync(join(dir, "attempted")), output: readFileSync(join(dir, "output"), "utf8"), summary: readFileSync(join(dir, "summary"), "utf8") };
  }

  it.each([
    ["the switch is off", { HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" }, "Paid AI is off (DEEPVALUE_MEMO_AI is not set to true)"],
    ["the stop is set", { DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" }, "Paid AI is off (DEEPVALUE_STOP is true)"],
    ["a key is missing", { DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "false" }, "A key is missing in the memo-ai environment"],
  ])("a malformed cap ends green when %s, naming the setting to fix", (_, extra, reason) => {
    const { out, attempted, output, summary } = planWith(extra);
    expect(out.status, out.stderr).toBe(0);
    expect(attempted).toBe(false);
    expect(output).toBe("go=false\n");
    expect(summary).toContain(`**Memo lane: no calls.** ${reason}. No calls were made. Fix this setting before turning the lane on: `);
    expect(summary).toContain("DEEPVALUE_MEMO_RUN_CAP_USD");
  }, 120_000);

  it("a malformed cap fails the run when the lane is on and has both keys", () => {
    const { out, attempted, output, summary } = planWith({ DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" });
    expect(out.status).toBe(1);
    expect(attempted).toBe(false);
    expect(output).toBe("go=false\n");
    expect(summary).toContain("**Memo lane: no calls.** DEEPVALUE_MEMO_RUN_CAP_USD");
  }, 120_000);
});

// --- The workflow -----------------------------------------------------------------------------------------------

const workflow = readFileSync(".github/workflows/memos.yml", "utf8");
function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(0);
  const rest = workflow.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}
const permissions = (block: string) => /\n {4}permissions:\n((?: {6}.+\n)+)/.exec(block)?.[1]?.trim().split("\n").map((l) => l.trim()).sort() ?? [];
function step(block: string, name: string): string {
  const start = block.indexOf(`- name: ${name}\n`);
  expect(start, name).toBeGreaterThan(0);
  const rest = block.slice(start);
  const end = rest.slice(1).search(/\n {6}- /);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

describe("memo lane: the workflow", () => {
  it("runs after a data release, weekly and by dispatch, with no default permissions", () => {
    expect(workflow).toMatch(/workflow_run:\n {4}workflows: \["Refresh S&P 500 data"\]\n {4}types: \[completed\]\n {4}branches: \[main\]/);
    expect(readFileSync(".github/workflows/refresh.yml", "utf8")).toMatch(/^name: Refresh S&P 500 data$/m);
    expect(workflow).toMatch(/\npermissions: \{\}\n/);
    expect(workflow).toContain("options: [status, rewrite, exclude, clear, probe]");
  });

  it("starts a probe by hand only, and never proposes from one", () => {
    // The lane job runs on a schedule without a mode; `inputs.mode` is set by a dispatch alone, and run.ts checks the event too.
    expect(job("lane")).toContain("(github.event_name == 'workflow_dispatch' && (inputs.mode == 'rewrite' || inputs.mode == 'exclude' || inputs.mode == 'clear' || inputs.mode == 'probe'))");
    expect(job("lane")).toContain("MEMO_MODE: ${{ inputs.mode }}");
    expect(job("propose")).toContain("inputs.mode != 'probe' && needs.lane.outputs.publish == 'true'");
    expect(readFileSync("scripts/memos/run.ts", "utf8")).toContain('byHand: env.GITHUB_EVENT_NAME === "workflow_dispatch"');
    expect(workflow.match(/== 'probe'/g)).toHaveLength(1);
  });

  it("proposes a run's memos again, without some or with some a person has read, by hand only and with no key, reserve or paid step", () => {
    const lane = job("lane"), read = step(lane, "Read the memos to propose again, without some or with some a person has read");
    // `inputs.mode` is set by a dispatch alone, and run.ts checks for a clearing that a person made it.
    expect(read).toContain("if: steps.release.outputs.released == 'true' && (inputs.mode == 'exclude' || inputs.mode == 'clear')");
    expect(read).toContain('run.ts "$MEMO_MODE"');
    expect(read).not.toContain("secrets.");
    // What a person typed reaches the step as text in its environment, never as part of a command.
    expect(workflow.match(/\$\{\{ inputs\.(run|tickers|reason) \}\}/g)).toHaveLength(3);
    for (const [name, input] of [["AGAIN_RUN", "run"], ["AGAIN_TICKERS", "tickers"], ["AGAIN_REASON", "reason"]]) expect(read).toContain(`${name}: \${{ inputs.${input} }}`);
    // Every paid step follows the plan, and the plan follows the search for a batch, which these modes skip.
    expect(step(lane, "Find a review batch an earlier run left running")).toContain("inputs.mode != 'exclude' && inputs.mode != 'clear'");
    expect(step(lane, "Plan, and stop unless every switch, key, price and cap allows it")).toContain("if: steps.find.outputs.mode == 'plan'");
    expect(step(lane, "Apply edits, re-check and decide")).toContain("steps.again.outputs.ready == 'true'");
    // What a person reads to judge a held memo is kept with the run's record.
    expect(step(lane, "Upload the lane's record for the status report")).toContain("memo-lane/held-memos.md");
  });

  it("holds the whole run when the finished set does not check or build, and tells assemble and the ledger which paid steps ran", () => {
    const lane = job("lane"), check = step(lane, "Pin the new memos and check every memo"), hold = step(lane, "Hold the run, whose finished set failed");
    expect(check).toMatch(/npm run memos:refresh\n\s+npm run memos:check\n\s+npm run build/);
    expect(hold).toContain("steps.assemble.outputs.publish == 'true' && steps.patch.outcome != 'success'");
    expect(hold).toContain("CHECK_STEP: ${{ steps.check.outcome }}");
    // Its proposal is uploaded only from a patch that was checked, and its record after the hold.
    expect(step(lane, "Upload the proposal")).toContain("if: steps.patch.outputs.tree != ''");
    expect(lane.indexOf("- name: Hold the run")).toBeLessThan(lane.indexOf("- name: Upload the lane's record"));
    for (const name of ["Apply edits, re-check and decide", "Record actual spend"]) {
      expect(step(lane, name)).toContain("DRAFT_STEP: ${{ steps.draft.outcome }}");
      expect(step(lane, name)).toContain("REVIEW_STEP: ${{ steps.review.outcome }}");
    }
  });

  it("gives each job only what it needs", () => {
    expect(permissions(job("lane"))).toEqual(["actions: read", "contents: read", "pull-requests: read"]);
    expect(permissions(job("propose"))).toEqual(["actions: write", "contents: write", "pull-requests: write"]);
    expect(permissions(job("status"))).toEqual(["actions: read", "contents: read"]);
    expect(permissions(job("post-status"))).toEqual(["actions: read", "issues: write"]);
  });

  it("exposes each key only to the steps that call its service, in the one job with the environment", () => {
    expectKeysScoped(workflow, "lane", "memo-ai", { ANTHROPIC_API_KEY: ["Draft (Anthropic Batches)"],
      OPENAI_API_KEY: ["Read that batch (OpenAI, no paid call)", "Review (OpenAI)"] });
    for (const name of ["propose", "status", "post-status"]) expect(job(name)).not.toMatch(/secrets\.|environment:/);
  });

  it("reserves the allowance before the first call and records actual spend even after a failure", () => {
    const lane = job("lane");
    expect(lane.indexOf("Reserve this run's allowance")).toBeLessThan(lane.indexOf("Draft (Anthropic Batches)"));
    expect(step(lane, "Reserve this run's allowance in the ledger")).toContain("if-no-files-found: error");
    // The reserve must be listed under this run, and main and the refresh settled, before each paid step.
    const order = ["Reserve this run's allowance in the ledger", "Confirm the reserve is in the ledger", "Check main and the data refresh before drafting",
      "Draft (Anthropic Batches)", "Check main and the data refresh before reviewing", "Review (OpenAI)"];
    expect(order.map((name) => lane.indexOf("- name: " + name))).toEqual([...order.map((name) => lane.indexOf("- name: " + name))].sort((a, b) => a - b));
    expect(step(lane, "Confirm the reserve is in the ledger")).toContain("run.ts ledger confirm");
    expect(step(lane, "Draft (Anthropic Batches)")).toContain("if: steps.settled-draft.outputs.ok == 'true'");
    expect(step(lane, "Check main and the data refresh before drafting")).toContain("if: steps.confirm.outputs.confirmed == 'true'");
    expect(step(lane, "Review (OpenAI)")).toContain("if: steps.settled-review.outputs.ok == 'true'");
    // The ledger knows the paid steps by these names.
    for (const name of PAID_STEPS) expect(lane).toContain("- name: " + name + "\n");
    expect(step(lane, "Record actual spend")).toContain("always()");
  });

  it("holds one workflow lock through proposal and settlement, independent of weekly status", () => {
    const [header, jobs] = workflow.split("\njobs:\n");
    expect(header).toContain("concurrency:\n  group: ${{ (github.event.schedule == '0 14 * * 1' || inputs.mode == 'status') && 'deepvalue-memo-status' || 'deepvalue-memo-lane' }}\n  cancel-in-progress: false");
    expect(jobs).not.toContain("concurrency:");
  });

  it("proposes from the trusted branch only, never checking out the proposal, installing packages or merging", () => {
    const propose = job("propose");
    expect(propose).toContain("needs.lane.outputs.publish == 'true'");
    expect(propose).toContain("vars.DEEPVALUE_MEMO_AI == 'true' && vars.DEEPVALUE_STOP != 'true'");
    expect(propose).not.toMatch(/npm |ref:|merge/);
    expect(propose).toContain("node scripts/memos/propose.mjs");
    const script = readFileSync("scripts/memos/propose.mjs", "utf8");
    expect(script.match(/^import .*$/gm)).toEqual([
      'import assert from "node:assert/strict";', 'import { execFileSync } from "node:child_process";', 'import { createHash } from "node:crypto";',
      'import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";', 'import { tmpdir } from "node:os";', 'import { join } from "node:path";',
      'import { setTimeout as sleep } from "node:timers/promises";', 'import { memoGuard, pullRequestCi } from "../refresh/publishControls.mjs";',
      'import { againWords, BRIEFS, clearedBy, clearedIn, closeCall, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten, plain } from "./allowed.mjs";',
    ]);
    // The shared approval of the pull request's own CI is plain Node too.
    expect(readFileSync("scripts/refresh/publishControls.mjs", "utf8").match(/^import .*$/gm)).toEqual(['import assert from "node:assert/strict";']);
    expect(script).not.toMatch(/\/merge|merge_method/);
    expect(readFileSync("scripts/memos/allowed.mjs", "utf8").match(/^import .*$/gm)).toEqual(['import { createHash } from "node:crypto";']);
  });

  it("refuses, before any git or network call, a result that a run must be held for", () => {
    const base = "a".repeat(40);
    const attempt = (over: object = {}, extra: { event?: string; review?: unknown; settle?: string } = {}) => {
      const temp = mkdtempSync(join(tmpdir(), "memo-propose-test-"));
      mkdirSync(join(temp, "proposal"));
      const result = JSON.stringify({ ...caught(), memos: [{ ticker: "AAPL", outcome: "rewritten", detail: [] }],
        review: extra.review ?? { mode: "batch", model: "gpt-6.3-astra", effort: "low", batch: "batch_1", collected: null }, ...over });
      writeFileSync(join(temp, "proposal", "result.json"), result);
      writeFileSync(join(temp, "proposal", "memo.patch"), "not a patch\n");
      // An empty PATH apart from node: git and gh cannot run, so the refusal must come before either.
      return spawnSync(process.execPath, ["scripts/memos/propose.mjs"], { encoding: "utf8", env: {
        NODE_ENV: "test", PATH: "", GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "Vekbat/deepvalue", GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: extra.event ?? "workflow_run",
        GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", DEEPVALUE_MEMO_AI: "true", RUNNER_TEMP: temp, BASE: base, GITHUB_SHA: base, TREE: "b".repeat(40), SNAPSHOT: "c".repeat(64),
        PATCH: sha("not a patch\n"), RESULT: sha(result), ...(extra.settle === undefined ? {} : { SETTLE: extra.settle }) } });
    };
    // It goes on past these checks, to the patch, and stops there: git is not on its PATH.
    const goes = (out: ReturnType<typeof attempt>) => { expect(out.stderr).not.toMatch(/AssertionError/); expect(out.stderr).toMatch(/ENOENT|spawnSync git/); };
    goes(attempt());
    // One obvious fault missed, any number to be read by hand and any number of subtle ones missed are reported in the proposal.
    goes(attempt(caught((f) => { f[0]!.caught = false; f[1]!.caught = null; for (const x of f.slice(3)) x.caught = false; })));
    for (const [over, why] of [
      [caught((f) => { f[0]!.caught = false; f[1]!.caught = false; }), /The reviewer missed, or did not review, two or more obvious test faults/],
      [caught((f) => { f[0]!.caught = false; f[1]!.reviewed = false; }), /missed, or did not review, two or more/],
      [caught((f) => { for (const x of f.slice(0, 2)) delete (x as { caught?: unknown }).caught; }), /missed, or did not review, two or more/],
      [caught((f) => { f.splice(0, 1); }), /did not ask the reviewer about exactly three obvious test faults/],
      [{ faults: undefined }, /exactly three obvious test faults/],
      [{ held: ["The finished set failed memos:check."] }, /The run is held/], [{ held: undefined }, /The run is held/],
      [{ codeFaults: caught().codeFaults.slice(1) }, /did not try exactly code's own three test faults/],
      [{ codeFaults: caught().codeFaults.map((f, n) => ({ ...f, caught: n > 0 })) }, /The code checks let through one of their own test faults/],
      [{ probe: null }, /A probe's memos are never proposed/], [{ decision: "none" }, /did not decide to publish/],
      [{ memos: [{ ticker: "AAPL", outcome: "excluded", detail: [] }] }, /No rewritten memo/],
    ] as const) expect(attempt(over).stderr).toMatch(why);

    // The daily collection proposes the memos of a batch it collected, with a settle naming this run and that batch.
    const collected = { mode: "batch", model: "gpt-6.3-astra", effort: "low", batch: "batch_77", collected: { run: "200", attempt: "1" } };
    const good = settleName("2026-12", "400", "1", { run: 200, attempt: 1, batch: "batch_77" }, 1234);
    const daily = attempt({}, { event: "schedule", review: collected, settle: good });
    goes(daily);
    // Nothing else on that schedule, and never a settle that names another run, attempt or batch, or none at all.
    expect(attempt({}, { event: "schedule" }).stderr).toMatch(/The daily run proposes only the memos of a review batch it collected/);
    for (const wrong of [settleName("2026-12", "401", "1", { run: 200, attempt: 1, batch: "batch_77" }, 1234), settleName("2026-12", "400", "1", { run: 199, attempt: 1, batch: "batch_77" }, 1234),
      settleName("2026-12", "400", "1", { run: 200, attempt: 1, batch: "batch_78" }, 1234), settleName("2026-12", "400", "1", { run: 200, attempt: 1, batch: null }, 1234), ""]) {
      expect(attempt({}, { event: "schedule", review: collected, settle: wrong }).stderr, wrong).toMatch(/The settle record does not name this run and the review batch it collected/);
    }
    expect(attempt({}, { settle: good }).stderr).toMatch(/A settle record for a run that collected no review batch/);
  });

  it("settles a collected batch only once its memos are in a pull request, or found to publish nothing", () => {
    const lane = job("lane");
    // Nothing uploads the collected batch's settle before its memos are assembled, and nothing waits for a settle first.
    expect(workflow).not.toContain("ledger settled");
    const steps = lane.slice(lane.indexOf("\n    steps:\n"));
    const assembleAt = steps.indexOf("- name: Apply edits, re-check and decide");
    const uses = [...steps.matchAll(/steps\.collect\.outputs\.settle \}\}/g)].map((m) => m.index!);
    expect(uses.length).toBeGreaterThan(0);
    for (const n of uses) expect(n).toBeGreaterThan(assembleAt);
    expect(step(lane, "Settle an unreadable batch at what its run counted")).toContain("name: ${{ steps.find.outputs.settle }}");
    const discard = step(lane, "Settle the collected batch, whose memos publish nothing");
    expect(discard).toContain("if: ${{ always() && (steps.assemble.outputs.discard == 'true' || steps.hold.outputs.discard == 'true') && steps.record.outcome == 'success' && steps.collect.outputs.settle != '' }}");
    expect(step(lane, "Apply edits, re-check and decide")).toContain("steps.collect.outputs.mode == 'assemble'");
    expect(lane).toContain("settle: ${{ steps.collect.outputs.settle }}");
    // In the propose job: after the pull request exists, from the file propose.mjs writes then.
    const propose = job("propose");
    expect(propose).toContain("SETTLE: ${{ needs.lane.outputs.settle }}");
    const settle = step(propose, "Settle the collected batch, whose memos are proposed");
    expect(propose.indexOf("- name: Settle the collected batch")).toBeGreaterThan(propose.indexOf("node scripts/memos/propose.mjs"));
    expect(settle).toContain("if: ${{ always() && steps.propose.outputs.pr != '' && steps.propose.outputs.settle != '' }}");
    expect(settle).toContain("name: ${{ steps.propose.outputs.settle }}");
    // The daily collection runs the lane only with paid AI on, and the propose job does not exclude it.
    expect(job("lane")).toContain("(github.event_name == 'schedule' && github.event.schedule == '41 6 * * *' && vars.DEEPVALUE_MEMO_AI == 'true')");
    expect(propose).not.toContain("event_name");
    const script = readFileSync("scripts/memos/propose.mjs", "utf8");
    expect(script).toContain('["workflow_run", "workflow_dispatch", "schedule"].includes(env.GITHUB_EVENT_NAME)');
    expect(script.indexOf('output("settle"')).toBeGreaterThan(script.indexOf('const pr = api("pulls"'));
  });

  it("pins every action and never persists checkout credentials", () => {
    for (const uses of workflow.match(/uses: \S+/g)!) expect(uses).toMatch(/@[a-f0-9]{40}$/);
    expect(workflow.match(/uses: actions\/checkout@/g)!.length).toBe(workflow.match(/persist-credentials: false/g)!.length);
    expect(job("post-status")).not.toContain("actions/checkout");
  });
});
