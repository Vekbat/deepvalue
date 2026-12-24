// End to end and offline, on a scratch copy of the data: a data refresh withdraws four memos; the memo lane, as a pilot,
// writes new ones through the workflow's own steps, one process each, with both model APIs and GitHub faked (no key, no
// network); one draft fails, one memo the reviewer edited is held for a person, and the other two are proposed; the owner
// leaves one of those out and the last is proposed again with no API call; memos:refresh re-pins it, memos:check passes
// and the site serves it; the owner clears the held memo, which is proposed alone; the next run's plan starts with the
// two left behind; the next refresh dates the new memo on its own basis, and a later one withdraws it again.
// The historical Dec 11 set and its basis never change.
// The test builds its own baseline and never reads the published index or rewritten set, which every data release and
// merged proposal changes: each quote goes back to its reviewed Dec 11 close and price and the index is built afresh,
// so whatever else is withdrawn or rewritten in the repository, only the test's own releases move its companies.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { filingHold } from "../../src/data/universe/filingHolds";
import type { PublishedBrief } from "../../src/workspace/brief";
import { memoAnchor, storedEvidence } from "../../src/workspace/datedMemo";
import { MEMO_BASIS, MEMO_BASIS_SHA256, type MemoBasisFile } from "../../src/workspace/memoBasis";
import { HISTORICAL_MEMOS, HISTORICAL_MEMOS_SHA256, readMemoSet, REWRITTEN_MEMOS } from "../../src/workspace/memoSet";
import { datedMemoFor, savedMemoFor } from "../../src/workspace/savedMemos";
import type { LaneResult, Plan, StaleList } from "../../scripts/memos/lane";
import type { SlotVerdict } from "../../scripts/memos/slotPrompt";
import { ledgerName } from "../../scripts/memos/ledger";
import { goodReviewer, plainDraft, withSentence } from "../helpers/memoLane";
import { proposer } from "../helpers/memoPropose";
import { CLOCK_NOW, fakeGitHub, MONTH, runStep } from "../helpers/memoRun";

const ROOT = process.cwd();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const DAY = 86_400_000;
const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);

let T = "";
const at = (path: string) => join(T, path);
const json = <V>(path: string): V => JSON.parse(readFileSync(at(path), "utf8")) as V;

/** A command in the scratch copy, with no key or token in its environment. */
function run(command: string, args: string[], extra: Record<string, string> = {}) {
  const out = spawnSync(command, args, { cwd: T, encoding: "utf8", maxBuffer: 64e6, timeout: 240_000, env: {
    PATH: process.env.PATH ?? "", HOME: T, TMPDIR: tmpdir(), NODE_ENV: "test", DATA_MODE: "demo", GIT_CONFIG_NOSYSTEM: "1",
    TSX_TSCONFIG_PATH: join(ROOT, "tsconfig.json"), ...extra } });
  expect(out.status, `${command} ${args.join(" ")}\n${out.stderr.slice(-3000)}`).toBe(0);
  return out.stdout;
}
const script = (path: string, ...args: string[]) => run(process.execPath, ["--conditions=react-server", "--import", "tsx", join(ROOT, path), ...args]);
const git = (...args: string[]) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args]);
/** memos:refresh (with --stale, the lane's list), and memos:check. */
const refreshMemos = () => JSON.parse(script("scripts/briefs.ts", "--write", "--stale")) as StaleList;
const checkMemos = () => script("scripts/briefs.ts");

/** Move the subjects' or all quotes to the release date, and set each subject's price. */
function release(asOf: string, prices: Record<string, number>, subjectsOnly = false) {
  for (const name of readdirSync(at("src/data/demo"))) {
    const price = prices[name.replace(/\.json$/, "")];
    if (name === "peers.json" || !name.endsWith(".json") || (subjectsOnly && price === undefined)) continue;
    const path = join("src/data/demo", name);
    const snapshot = json<{ quote: { asOf: string; price: number } }>(path);
    snapshot.quote.asOf = asOf;
    if (price !== undefined) snapshot.quote.price = price;
    writeFileSync(at(path), JSON.stringify(snapshot));
  }
}

/** The lane's list with only these companies to rewrite: what else the baseline withdrew is not this test's. */
const only = (stale: StaleList, ...tickers: string[]): StaleList => {
  const pick = <V>(from: Record<string, V>) => Object.fromEntries(tickers.map((t) => [t, from[t]!]));
  return { ...stale, stale: pick(stale.stale), rewrite: pick(stale.rewrite) };
};

/** The lane's earlier runs, as GitHub lists them: each with its record's artifact. */
const past: { id: number; created: string; artifacts: string[]; record: Record<string, unknown> }[] = [];
const FACES = ["plan.json", "result.json", "drafts.json", "reviews.json"];

/** One run of the workflow: its steps, in the scratch copy, with GitHub and both model APIs faked. */
function laneRun(id: number, stale: StaleList, mode: "rewrite" | "exclude" | "clear", env: Record<string, string> = {}) {
  const root = at("run-" + id), base = git("rev-parse", "HEAD").trim(), created = new Date(CLOCK_NOW - 60_000).toISOString();
  mkdirSync(root);
  const gh = fakeGitHub(root), list = (artifacts: string[]) => gh.runs([...past, { id, created, artifacts }]);
  gh.settled(base);
  list([]);
  for (const run of past) gh.artifact(run.id, `memo-result-${run.id}-1`, run.record);
  writeFileSync(join(root, "stale.json"), JSON.stringify(stale));
  const calls = () => (existsSync(join(root, "calls")) ? readFileSync(join(root, "calls"), "utf8") : "");
  const step = (args: string[], own: Record<string, string> = {}) => {
    for (const name of ["output", "summary"]) rmSync(join(root, name), { force: true });
    const done = runStep(root, gh.bin, args, { STALE_FILE: join(root, "stale.json"), MEMO_FAULTS_FILE: join(ROOT, "scripts/memos/faults.json"), GITHUB_RUN_ID: String(id), GITHUB_SHA: base, GITHUB_EVENT_NAME: "workflow_dispatch",
      MEMO_MODE: mode, DEEPVALUE_MEMO_AI: "true", TMPDIR: tmpdir(), ...env, ...own }, T);
    expect(done.out.status, `${args.join(" ")}\n${done.out.stderr}${done.out.stdout}${done.summary}`).toBe(0);
    return done;
  };
  /** Kept for later runs to read, as its record's artifact. */
  const keep = (artifacts: string[] = []) => past.push({ id, created, artifacts: [...artifacts, `memo-result-${id}-1`],
    record: Object.fromEntries(FACES.filter((name) => existsSync(join(root, "lane", name))).map((name) => [name, JSON.parse(readFileSync(join(root, "lane", name), "utf8"))])) });
  return { root, base, gh, list, step, calls, keep, lane: <V>(name: string) => JSON.parse(readFileSync(join(root, "lane", name), "utf8")) as V };
}
type LaneRun = ReturnType<typeof laneRun>;

/** Plans, reserves, drafts and reviews. `more`: a sentence the writer adds to a company's plain memo that passes. `cut`: the company where the reviewer deletes it. */
function paidSteps(run: LaneRun, id: number, more: Record<string, string> = {}, cut?: string): Plan {
  const planned = run.step(["plan"], { HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" }), p = run.lane<Plan>("plan.json");
  expect(p.decision, p.reasons.join(" ")).toBe("go");
  const reserve = /^go=true\nreserve=(memo-ledger-\S+)\n$/.exec(planned.output)![1]!;
  run.list([reserve]);
  expect(run.step(["ledger", "confirm"]).output).toBe("confirmed=true\n");
  const drafts = Object.fromEntries(p.jobs.flatMap((job, n) => {
    const plain = plainDraft(p.file!.subjects[p.file!.requests[n]!.subject]!), draft = more[job.ticker] ? withSentence(more[job.ticker]!, plain) : plain;
    return [1, 2].map((a) => [`m${String(n + 1).padStart(3, "0")}-a${a}`, draft]);
  }));
  const good = goodReviewer(p.file!), verdicts = { default: good("m001"), ...Object.fromEntries(p.file!.faults.map((_, n) => [`p${n + 1}`, good(`p${n + 1}`)])) } as Record<string, SlotVerdict>;
  for (const [n, job] of p.jobs.entries()) if (job.ticker === cut) {
    const last = drafts[`m${String(n + 1).padStart(3, "0")}-a1`]!.sections[2]!.paragraphs[1]!.split(/(?<=[.?!]) /).length;
    verdicts[`m${String(n + 1).padStart(3, "0")}`] = { verdict: "edits", rules: [3], reasons: [`s3.p2.${last}: nothing here supports it`], edits: [{ id: `s3.p2.${last}`, action: "delete", text: null }] };
  }
  writeFileSync(join(run.root, "models.json"), JSON.stringify({ drafts, verdicts, batch: "completed", log: join(run.root, "calls") }));
  const paid = { FETCH_MOCK: join(ROOT, "tests/helpers/fakeModels.mjs"), FAKE_MODELS: join(run.root, "models.json") };
  for (const [name, key] of [["draft", "ANTHROPIC_API_KEY"], ["review", "OPENAI_API_KEY"]] as const) {
    expect(run.step(["guard"]).output).toBe("ok=true\n");
    run.step([name], { ...paid, [key]: "sk-test" });
  }
  expect(run.step(["ledger", "actual"]).output).toMatch(new RegExp(`^actual=${ledgerName(MONTH, String(id), "1", "actual", 0).replace(/0$/, "")}\\d+\\n$`));
  return p;
}

/** What the run decided, "Pin the new memos and check every memo" (`check`: six seconds, so not for every run here), then "Check and bind the proposal patch" and the proposal's own job, on a clone. */
function propose(run: LaneRun, id: number, check = false) {
  const assembled = run.step(["assemble"]);
  expect(assembled.output).toBe("publish=true\n");
  const result = run.lane<LaneResult>("result.json");
  refreshMemos();
  if (check) checkMemos();
  const bound = Object.fromEntries(run.step(["patch"]).output.trim().split("\n").map((line) => line.split("=") as [string, string]));
  const patch = readFileSync(join(run.root, "lane/memo.patch"), "utf8");
  // The patch changes the rewritten set and the index, never the historical set.
  expect([...patch.matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1])).toEqual([REWRITTEN_MEMOS, "src/data/briefs.json"]);
  expect(bound.base).toBe(run.base);
  const clone = join(run.root, "clone");
  git("clone", "-q", T, clone);
  const done = proposer(clone, { base: run.base, tree: bound.tree!, snapshot: bound.snapshot!, patch, result: readFileSync(join(run.root, "lane/result.json"), "utf8"), run: String(id) })();
  expect(done.status, done.stderr).toBe(0);
  const { head, body } = JSON.parse(readFileSync(join(clone, "pull.json"), "utf8")) as { head: string; body: string };
  // Back to main as the job found it: the proposal is only a branch until the owner merges it.
  git("checkout", "-q", "HEAD", "--", "src/data/briefs.json");
  if (git("ls-files", "--", REWRITTEN_MEMOS)) git("reset", "-q", "HEAD", "--", REWRITTEN_MEMOS);
  if (git("ls-tree", "HEAD", "--", REWRITTEN_MEMOS)) git("checkout", "-q", "HEAD", "--", REWRITTEN_MEMOS); else rmSync(at(REWRITTEN_MEMOS), { force: true });
  return { result, body, patch, said: assembled.summary, merge: () => { git("merge", "-q", "--ff-only", head); } };
}

const index = () => json<Record<string, PublishedBrief>>("src/data/briefs.json");
const fixed = () => {
  expect(sha(readFileSync(at(HISTORICAL_MEMOS), "utf8"))).toBe(HISTORICAL_MEMOS_SHA256);
  expect(sha(readFileSync(at(MEMO_BASIS), "utf8"))).toBe(MEMO_BASIS_SHA256);
};

/** What the baseline withdrew before any release of the test's own, and listed to rewrite. */
let baseline: StaleList;

beforeAll(() => {
  T = mkdtempSync(join(tmpdir(), "memo-cycle-"));
  // The data and the files fixed by checksum only: never the published index or the rewritten set.
  // The carried store too: a carried issuer (src/data/universe/carried.json) opens on the company file it stores.
  for (const path of ["src/data/demo", "src/data/universe/carried.json", MEMO_BASIS, HISTORICAL_MEMOS, "src/ai/saved/research-2026-12-08.jsonl"]) {
    cpSync(join(ROOT, path), at(path), { recursive: true });
  }
  symlinkSync(join(ROOT, "node_modules"), at("node_modules"));
  mkdirSync(at(".generated"));
  writeFileSync(at(".generated/market.json"), JSON.stringify({ id: "c".repeat(64) }));
  // Each issuer's quote at its reviewed Dec 11 close and price, and an index built from nothing.
  const { historical } = readMemoSet(T);
  const basis = json<MemoBasisFile>(MEMO_BASIS).issuers;
  for (const name of readdirSync(at("src/data/demo"))) {
    const ticker = name.replace(/\.json$/, "");
    const record = historical[ticker], issuer = basis[ticker];
    if (name === "peers.json" || !name.endsWith(".json") || !record || !issuer) continue;
    const anchor = memoAnchor(storedEvidence(record.evidence)!, issuer)!;
    const path = join("src/data/demo", name);
    const snapshot = json<{ quote: { asOf: string; price: number } }>(path);
    snapshot.quote.asOf = anchor.asOf;
    snapshot.quote.price = anchor.price / 100;
    writeFileSync(at(path), JSON.stringify(snapshot));
  }
  writeFileSync(at("src/data/briefs.json"), "{}\n");
  baseline = refreshMemos();
  checkMemos();
  expect(existsSync(at(REWRITTEN_MEMOS))).toBe(false);
  git("init", "-q");
  git("add", "--", "src/data/briefs.json", MEMO_BASIS, "src/ai/saved");
  git("commit", "-qm", "The baseline");
}, 240_000);
afterAll(() => { if (T) rmSync(T, { recursive: true, force: true }); });

describe("the memo lane, refresh to refresh", () => {
  it("proposes the memos that pass, leaves one out and clears a held one by hand, serves them, and comes back to those left behind", async () => {
    const start = readMemoSet(T), basis = json<MemoBasisFile>(MEMO_BASIS).issuers;
    // Four unheld operating issuers the baseline did not withdraw (AAPL among them unless a hold register withholds it).
    const [subject, second, third, fourth] = ["AAPL", ...Object.keys(start.memos)].filter((t, n, all) => all.indexOf(t) === n && filingHold(t) === undefined && basis[t]?.kind === "operating" && !baseline.stale[t]).slice(0, 4) as [string, string, string, string];
    const others = Object.keys(baseline.rewrite).sort();
    expect(start.rewritten).toEqual({});
    const priceOf = (record: { evidence: string; basis?: typeof basis[string] }, t: string) => memoAnchor(storedEvidence(record.evidence)!, record.basis ?? basis[t]!)!.price / 100;
    const close = json<{ quote: { asOf: string } }>(`src/data/demo/${subject}.json`).quote.asOf, up = (t: string, by: number) => Math.round(priceOf(start.memos[t]!, t) * by) / 100;

    // 1. Four quotes move forward and up 25%, which withdraws their memos. Other pins keep their original close.
    const day1 = addDays(close, 3);
    release(day1, { [subject]: up(subject, 125 / 100), [second]: up(second, 1.25), [third]: up(third, 1.25), [fourth]: up(fourth, 1.25) }, true);
    const stale1 = refreshMemos();
    expect(Object.keys(stale1.rewrite).sort()).toEqual([...others, subject, second, third, fourth].sort());
    expect(stale1.stale[subject]!.reasons.map((r) => r.code)).toContain("price-move");
    checkMemos();
    git("add", "-A", "--", "src/data/briefs.json");
    git("commit", "-qm", "Release " + day1);

    // 2. A pilot: the third company's draft gives advice twice, the reviewer takes a sentence out of the fourth's, and the other two are proposed without them.
    const EXTRA = "The next filing is the first real test of it.", one = laneRun(400, only(stale1, subject, second, third, fourth), "rewrite", { DEEPVALUE_MEMO_PILOT: "true" });
    paidSteps(one, 400, { [third]: "Investors should buy the shares now.", [fourth]: EXTRA }, fourth);
    const first = propose(one, 400);
    expect(first.result).toMatchObject({ decision: "publish", held: [], counts: { attempted: 4, rewritten: 2, failed: 1, held: 1 } });
    expect(Object.keys(first.result.records).sort()).toEqual([subject, second].sort());
    expect(first.body).toContain(`${third} (failed): draft: checks: (advice)`);
    // What a person reads is on the pull request, in the run's record and on its page, and the memo itself is in none of its files.
    expect(first.body).toMatch(/^\*\*Accepted 2, held for reading 1, failed 1, rejected 0\.\*\*/);
    expect(first.body).toContain(`**Held for a person to read, and not in this pull request: ${fourth}.**`);
    for (const text of [first.body, readFileSync(join(one.root, "lane/held-memos.md"), "utf8"), first.said]) expect(text).toContain(`- Before: ${EXTRA}\n- After: nothing, the sentence is gone.`);
    expect(first.patch).not.toContain(`"${fourth}"`);
    one.keep([ledgerName(MONTH, "400", "1", "actual", 100)]);
    // Had the finished set failed memos:check, the run would be held whole, its record with it.
    cpSync(join(one.root, "lane"), join(T, "held", "lane"), { recursive: true });
    const held = runStep(at("held"), one.gh.bin, ["hold"], { CHECK_STEP: "failure" }, T);
    expect(held.out.status, held.out.stderr).toBe(0);
    expect(held.output).toBe("publish=false\n");
    expect(held.lane("result.json")).toMatchObject({ decision: "none", records: {}, held: [expect.stringContaining("failed memos:check or the site build")], counts: { rewritten: 0, failed: 3, held: 1 } });

    // 3. The owner closes that proposal and leaves the second memo out. The rest is proposed again, and nothing is called.
    const two = laneRun(401, only(stale1, subject, second, third, fourth), "exclude", { AGAIN_RUN: "400", AGAIN_TICKERS: second.toLowerCase(), AGAIN_REASON: "its headline is thin" });
    expect(two.step(["exclude"]).output).toBe("ready=true\n");
    const again = propose(two, 401, true);
    expect(two.calls()).toBe("");
    expect(existsSync(join(two.root, "lane/reserve.json"))).toBe(false);
    expect(again.result).toMatchObject({ decision: "publish", counts: { rewritten: 1, excluded: 1, failed: 1, held: 1 }, reproposed: { run: "400" }, spend: first.result.spend });
    expect(again.result.records).toEqual({ [subject]: first.result.records[subject] });
    expect(again.body).toContain(`These are the memos of run 400, proposed again without ${second}. This run made no API call.`);
    two.keep();
    again.merge();
    const set1 = readMemoSet(T), record1 = set1.rewritten[subject]!;
    expect(set1.rewritten).toEqual({ [subject]: first.result.records[subject] });
    expect(storedEvidence(record1.evidence)!.asOf).toBe(day1);
    expect(index()[subject]).toEqual({ digest: record1.digest, reviewDigest: record1.reviewDigest });
    fixed();

    // 4. The owner has read the held memo and clears it. The first pull request is merged, so it is proposed alone, and nothing is called.
    const cleared = laneRun(402, only(refreshMemos(), second, third, fourth), "clear", { AGAIN_RUN: "401", AGAIN_TICKERS: fourth, GITHUB_ACTOR: "a-person" });
    expect(cleared.step(["clear"]).output).toBe("ready=true\n");
    const read = propose(cleared, 402);
    expect(cleared.calls()).toBe("");
    expect(read.result).toMatchObject({ decision: "publish", counts: { rewritten: 1, excluded: 1, failed: 1 }, reproposed: { run: "401", planned: { run: "400" } } });
    expect(Object.keys(read.result.records)).toEqual([fourth]);
    expect(read.body).toMatch(new RegExp(`- ${fourth}: read and cleared by a-person on 2026-12-18 1\\d:\\d\\d UTC, run 402`));
    cleared.keep();
    read.merge();
    const both = readMemoSet(T), record = both.rewritten[fourth]!;
    expect(Object.keys(both.rewritten).sort()).toEqual([subject, fourth].sort());
    expect(both.rewritten[subject]).toEqual(record1);
    expect(record.slots!.cleared).toMatchObject({ by: "a-person", run: "402", memo: first.result.reading![0]!.memo });
    expect(JSON.stringify(record.memo)).not.toContain(EXTRA);
    refreshMemos();
    checkMemos();
    // memos:check reads that clearing: without it, the edited memo is not one the site may show.
    const kept = readFileSync(at(REWRITTEN_MEMOS), "utf8"), stripped = JSON.parse(kept) as typeof both.rewritten;
    delete stripped[fourth]!.slots!.cleared;
    writeFileSync(at(REWRITTEN_MEMOS), JSON.stringify(stripped, null, 1) + "\n");
    expect(checkMemos).toThrow(/Saved memo cannot be published: it is not the text its writer wrote, and nobody has read and cleared it/);
    writeFileSync(at(REWRITTEN_MEMOS), kept);

    // The site serves both, neither with a word of who read it, and the first as the current memo, each figure with its source, beside the plain-text ones of Dec 11.
    const now = readMemoSet(T).memos, served = await savedMemoFor(subject, index(), now), other = await savedMemoFor(fourth, index(), now);
    expect(other).toMatchObject({ digest: record.digest, memo: record.memo, slots: { figures: record.slots!.figures } });
    expect(JSON.stringify(other)).not.toContain("a-person");
    expect(served).toMatchObject({ model: "AI", reviewedBy: "AI", digest: record1.digest, memo: record1.memo, slots: { figures: record1.slots!.figures } });
    const plain = Object.keys(index()).find((t) => t !== subject && t !== fourth && "digest" in index()[t]! && !("dated" in index()[t]!))!;
    expect((await savedMemoFor(plain, index(), now))!.slots).toBeUndefined();

    // 5. The next run starts with the two left behind, each with what became of it, and before any other.
    const waiting = [second, third].sort(), extra = others.find((t) => stale1.rewrite[t]!.slots)!;
    const stale2 = refreshMemos();
    expect(Object.keys(stale2.rewrite).sort()).toEqual([...others, second, third].sort());
    const three = laneRun(403, only(stale2, extra, second, third), "rewrite"), p = paidSteps(three, 403);
    expect(p.jobs.map((j) => j.ticker).slice(0, 2).sort()).toEqual(waiting);
    expect(p.jobs[2]).toMatchObject({ ticker: extra });
    expect(p.jobs[2]!.last).toBeUndefined();
    const last = Object.fromEntries(p.jobs.map((j) => [j.ticker, j.last]));
    expect(last[second]).toEqual({ runs: 1, outcome: "excluded", reasons: ["left out by hand: its headline is thin"] });
    expect(last[third]).toMatchObject({ runs: 1, outcome: "failed", reasons: [expect.stringContaining("[advice]"), expect.stringContaining("[advice]")] });
    const third1 = propose(three, 403, true);
    expect(third1.result).toMatchObject({ decision: "publish", counts: { rewritten: 3 }, history: { waiting: {} } });
    three.keep([ledgerName(MONTH, "403", "1", "actual", 100)]);
    third1.merge();
    expect(readMemoSet(T).rewritten[subject]).toEqual(record1);

    // 6. The next release (price within 10%): the rewritten memo is dated on its own close and basis, still shown.
    const day2 = addDays(close, 5);
    release(day2, { [subject]: up(subject, 1.26) });
    const stale3 = refreshMemos();
    expect(stale3.dated).toContain(subject);
    checkMemos();
    const pin = index()[subject]!;
    expect("memo" in pin && pin.dated).toMatchObject({ digest: record1.digest, reviewDigest: record1.reviewDigest, asOf: day1 });
    expect(await savedMemoFor(subject, index(), readMemoSet(T).memos)).toBeUndefined();
    const dated = await datedMemoFor(subject, basis[subject]!.cik, index(), readMemoSet(T).memos);
    expect(dated && "dated" in dated ? dated.dated : null).toMatchObject({ asOf: day1, memo: record1.memo, model: "AI", reviewedBy: "AI" });
    git("add", "-A", "--", "src/data/briefs.json");
    git("commit", "-qm", "Release " + day2);

    // 7. A later release withdraws it again; the second rewrite replaces the first in the rewritten set.
    const day3 = addDays(close, 7);
    release(day3, { [subject]: up(subject, 1.6) });
    const stale4 = refreshMemos();
    expect(Object.keys(stale4.rewrite)).toContain(subject);
    git("add", "-A", "--", "src/data/briefs.json");
    git("commit", "-qm", "Release " + day3);
    const four = laneRun(404, only(stale4, subject), "rewrite");
    paidSteps(four, 404);
    propose(four, 404).merge();
    const set4 = readMemoSet(T), record4 = set4.rewritten[subject]!;
    expect(record4.digest).not.toBe(record1.digest);
    expect(storedEvidence(record4.evidence)!.asOf).toBe(day3);
    expect(await savedMemoFor(subject, index(), set4.memos)).toMatchObject({ digest: record4.digest });
    // Every other issuer still reads its historical memo, and the historical files never changed.
    for (const ticker of Object.keys(set4.historical)) if (!Object.hasOwn(set4.rewritten, ticker)) expect(set4.memos[ticker], ticker).toBe(set4.historical[ticker]);
    fixed();
  }, 600_000);
});
