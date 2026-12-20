// End to end and offline, on a scratch copy of the data: a data refresh withdraws a memo; the memo lane rewrites it (a
// mock drafter and reviewer: no key, no network) through run.ts's own assemble and patch steps; memos:refresh re-pins
// it and memos:check passes; the site serves it; the next refresh dates it on its own basis; and a later one withdraws
// it again for a second rewrite. The historical Dec 11 set and its basis never change.
// The test builds its own baseline and never reads the published index or rewritten set, which every data release and
// merged proposal changes: each quote goes back to its reviewed Dec 11 close and price and the index is built afresh,
// so whatever else is withdrawn or rewritten in the repository, only the test's own releases move the subject.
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
import { draft, plan, review, type StaleList } from "../../scripts/memos/lane";
import { monthOf } from "../../scripts/memos/ledger";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import type { DraftProvider } from "../../scripts/memos/providers/types";
import { compliantMemo, config, KEYS, mockReviewer, tickerOf, usage } from "../helpers/memoLane";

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

/** Move the subject or all quotes to the release date and set the subject’s price. */
function release(asOf: string, subject: string, price: number, subjectOnly = false) {
  for (const name of readdirSync(at("src/data/demo"))) {
    if (name === "peers.json" || !name.endsWith(".json") || (subjectOnly && name !== subject + ".json")) continue;
    const path = join("src/data/demo", name);
    const snapshot = json<{ quote: { asOf: string; price: number } }>(path);
    snapshot.quote.asOf = asOf;
    if (name === subject + ".json") snapshot.quote.price = price;
    writeFileSync(at(path), JSON.stringify(snapshot));
  }
}

/** The lane's list with only the subject to rewrite: what else the baseline withdrew is not this test's. */
const only = (stale: StaleList, ticker: string): StaleList =>
  ({ ...stale, stale: { [ticker]: stale.stale[ticker]! }, rewrite: { [ticker]: stale.rewrite[ticker]! } });

/** One lane run, as the workflow runs it: plan, draft and review here with mocks, then run.ts assemble and patch. */
async function laneRun(stale: StaleList, seed: string) {
  const dir = at("lane-" + seed);
  mkdirSync(dir);
  const set = readMemoSet(T);
  const basis = json<MemoBasisFile>(MEMO_BASIS).issuers;
  const names = Object.fromEntries(Object.keys(set.historical).map((t) => [t, basis[t]!.company]));
  const cfg = config();
  // One clock for the plan, the drafts and the reviews, so a run at the turn of a month cannot split them.
  const now = new Date();
  const clock = () => now;
  const p = plan({ config: cfg, stale, historical: set.historical, names, keys: KEYS, monthToDate: 0, openProposal: null, unsettled: null, seed, month: monthOf(now) });
  expect(p.decision, p.reasons.join(" ")).toBe("go");
  const drafter: DraftProvider = { async draft(jobs) {
    return jobs.map((job) => ({ id: job.id, ok: true as const, value: compliantMemo(stale.rewrite[tickerOf(job)]!), usage: usage(5000, 3000) }));
  } };
  const drafts = await draft(p, stale.rewrite, cfg, drafter, { deadline: new Date(now.getTime() + 3_600_000), classify: batchFailure, now: clock });
  const reviews = await review(p, drafts, stale.rewrite, cfg, mockReviewer().provider, { deadline: new Date(now.getTime() + 3_600_000), now: clock });
  const write = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value, null, 2) + "\n");
  write("plan.json", { ...p, config: cfg, keys: KEYS });
  write("stale.json", stale);
  write("drafts.json", drafts);
  write("reviews.json", reviews);
  const outputs = join(dir, "outputs.txt");
  // run.ts reads the same clock (tests/helpers/fixedClock.mjs).
  const step = (name: string) => run(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", join(ROOT, "tests/helpers/fixedClock.mjs"),
    join(ROOT, "scripts/memos/run.ts"), name], { MEMO_LANE_DIR: dir, GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), FAKE_NOW: now.toISOString() });
  step("assemble");
  expect(readFileSync(outputs, "utf8")).toContain("publish=true");
  // "Pin the new memos and check every memo", then "Check and bind the proposal patch".
  refreshMemos();
  checkMemos();
  step("patch");
  const patch = readFileSync(join(dir, "memo.patch"), "utf8");
  // The proposal: the patch changes the rewritten set and the index, never the historical set; then the owner merges it.
  expect([...patch.matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1])).toEqual([REWRITTEN_MEMOS, "src/data/briefs.json"]);
  git("add", "-A", "--", REWRITTEN_MEMOS, "src/data/briefs.json");
  git("commit", "-qm", "Merge the memo proposal " + seed);
  return { p, result: json<{ records: Record<string, { digest: string; memo: unknown }> }>(join("lane-" + seed, "result.json")) };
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
  it("rewrites a withdrawn memo, re-pins it, serves it, dates it on its own basis, and rewrites it again", async () => {
    const start = readMemoSet(T);
    const basis = json<MemoBasisFile>(MEMO_BASIS).issuers;
    // An unheld operating issuer the baseline did not withdraw (AAPL unless a hold register withholds it).
    const subject = ["AAPL", ...Object.keys(start.memos)].find((t) => filingHold(t) === undefined && basis[t]?.kind === "operating" && !baseline.stale[t])!;
    const others = Object.keys(baseline.rewrite).sort();
    const withSubject = [...others, subject].sort();
    expect(start.rewritten).toEqual({});
    const cik = basis[subject]!.cik;
    const anchorPrice = (record: { evidence: string; basis?: typeof basis[string] }) =>
      memoAnchor(storedEvidence(record.evidence)!, record.basis ?? basis[subject]!)!.price / 100;
    const close = json<{ quote: { asOf: string } }>(`src/data/demo/${subject}.json`).quote.asOf;

    // 1. Move one quote forward a week and up 25% to trigger a withdrawal. Other pins keep their original close.
    const week1 = addDays(close, 7), price1 = Math.round(anchorPrice(start.memos[subject]!) * 125) / 100;
    release(week1, subject, price1, true);
    const stale1 = refreshMemos();
    expect(Object.keys(stale1.rewrite).sort()).toEqual(withSubject);
    expect(stale1.stale[subject]!.reasons.map((r) => r.code)).toContain("price-move");
    checkMemos();
    git("add", "-A", "--", "src/data/briefs.json");
    git("commit", "-qm", "Release " + week1);

    // 2. The lane rewrites it: only the rewritten set and the index change, and the new memo is pinned as current.
    const first = await laneRun(only(stale1, subject), "one");
    const set1 = readMemoSet(T);
    expect(Object.keys(set1.rewritten)).toEqual([subject]);
    const record1 = set1.rewritten[subject]!;
    expect(record1).toEqual(first.result.records[subject]);
    expect(storedEvidence(record1.evidence)!.asOf).toBe(week1);
    expect(index()[subject]).toEqual({ digest: record1.digest, reviewDigest: record1.reviewDigest });
    // Normal checks just passed with two closes pinned. The historical basis still requires one close, with every memo
    // pinned on the evidence it was reviewed on: it is never recorded now, and the basis file stays as it is (fixed()).
    // Where the release left every other memo pinned on its Dec 11 evidence (the Dec 11 release), the refusal is the two
    // closes. A later release moves most memos' evidence (betas, rates and statements; the test resets only the quotes),
    // dating them, and --basis refuses those first, for having no basis to record.
    const pins = index();
    expect(Object.keys(pins).some(t => t !== subject && pins[t]!.digest === start.historical[t]?.digest)).toBe(true);
    const allPinned = Object.keys(start.historical).every(t => t === subject || pins[t]?.digest === start.historical[t]!.digest);
    expect(() => script("scripts/briefs.ts", "--basis"))
      .toThrow(allPinned ? /Reviewed memos were written on different closes/ : /Reviewed memo has no readable basis or dated evidence/);
    fixed();

    // 3. The site serves it as the current memo.
    const served = await savedMemoFor(subject, index(), set1.memos);
    expect(served).toMatchObject({ model: "AI", reviewedBy: "AI", digest: record1.digest, memo: record1.memo });

    // 4. The next release (price within 10%): the rewritten memo is dated on its own close and basis, still shown.
    const week2 = addDays(close, 14);
    release(week2, subject, Math.round(price1 * 101) / 100);
    const stale2 = refreshMemos();
    expect(Object.keys(stale2.rewrite).sort()).toEqual(others);
    expect(stale2.dated).toContain(subject);
    checkMemos();
    const pin = index()[subject]!;
    expect("memo" in pin && pin.dated).toMatchObject({ digest: record1.digest, reviewDigest: record1.reviewDigest, asOf: week1 });
    expect(await savedMemoFor(subject, index(), readMemoSet(T).memos)).toBeUndefined();
    const dated = await datedMemoFor(subject, cik, index(), readMemoSet(T).memos);
    expect(dated && "dated" in dated ? dated.dated : null).toMatchObject({ asOf: week1, memo: record1.memo, model: "AI", reviewedBy: "AI" });
    git("add", "-A", "--", "src/data/briefs.json");
    git("commit", "-qm", "Release " + week2);

    // 5. A later release withdraws it again; the second rewrite replaces the first in the rewritten set.
    const week3 = addDays(close, 21);
    release(week3, subject, Math.round(price1 * 130) / 100);
    const stale3 = refreshMemos();
    expect(Object.keys(stale3.rewrite).sort()).toEqual(withSubject);
    checkMemos();
    git("add", "-A", "--", "src/data/briefs.json");
    git("commit", "-qm", "Release " + week3);
    await laneRun(only(stale3, subject), "two");
    const set3 = readMemoSet(T);
    const record3 = set3.rewritten[subject]!;
    expect(record3.digest).not.toBe(record1.digest);
    expect(storedEvidence(record3.evidence)!.asOf).toBe(week3);
    expect(index()[subject]).toEqual({ digest: record3.digest, reviewDigest: record3.reviewDigest });
    expect(await savedMemoFor(subject, index(), set3.memos)).toMatchObject({ digest: record3.digest });
    // Every other issuer still reads its historical memo, and the historical files never changed.
    for (const ticker of Object.keys(set3.historical)) {
      if (!Object.hasOwn(set3.rewritten, ticker)) expect(set3.memos[ticker], ticker).toBe(set3.historical[ticker]);
    }
    fixed();
  }, 600_000);
});
