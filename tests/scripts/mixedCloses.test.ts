import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { evidenceKey, reviewKey, type PublishedBrief } from "@/workspace/brief";
import type { CompanySnapshot } from "@/data/providers/demo";
import { MEMO_BASIS } from "@/workspace/memoBasis";
import { readMemoSet } from "@/workspace/memoSet";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";
import type { StaleList } from "../../scripts/memos/lane";
import { dec11Snapshot } from "../fixtures/dec11";
import { compliantMemo } from "../helpers/memoLane";

vi.mock("server-only", () => ({}));
const ROOT = process.cwd();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// A scratch publication index. The CLI still computes the evidence and checks each review itself.
function runBriefs(dir: string, tickers: string[], args: string[], memos: object, held = false) {
  writeFileSync(join(dir, "fixture.json"), JSON.stringify(memos));
  const setup = `
    const fromRoot = require("node:module").createRequire(${JSON.stringify(join(ROOT, "package.json"))});
    const replace = (path, overrides) => {
      const original = fromRoot(path);
      require.cache[fromRoot.resolve(path)].exports = { ...original, ...overrides };
    };
    for (const file of ["reference/betas", "reference/yields", "reference/peer-multiples", "universe/companies"]) {
      const fixture = fromRoot("./tests/fixtures/dec11/" + file.split("/")[1] + ".json");
      replace("./src/data/" + file + ".json", fixture);
    }
    const { UNIVERSE } = fromRoot("./src/data/universe");
    UNIVERSE.entries = UNIVERSE.entries.filter(r => ${JSON.stringify(tickers)}.includes(r.ticker));
    replace("./src/data/universe/filingHolds", { filingHold: () => ${held} ? { ticker: "GM", held: null, events: [], checks: [{ kind: "check", since: "2026-12-18", subject: "fixture" }] } : undefined });
    if (!require("node:fs").existsSync(${JSON.stringify(MEMO_BASIS)})) replace("./src/workspace/memoBasis", { readMemoBasis: () => null });
    replace("./src/workspace/research", { readArchive: () => new Map() });
    replace("./src/workspace/memoSet", { readMemoSet: () => ({ memos: require("./fixture.json"), rewritten: {} }) });
    fromRoot("./scripts/briefs.ts");
  `;
  return spawnSync(process.execPath, ["--conditions=react-server", "--import", import.meta.resolve("tsx"),
    "-e", setup, "--", ...args], { cwd: dir, encoding: "utf8", timeout: 60_000,
    env: { NODE_ENV: "test", PATH: process.env.PATH, TMPDIR: tmpdir(), DATA_MODE: "demo", TSX_TSCONFIG_PATH: join(ROOT, "tsconfig.json") } });
}

// Run the CLI on just two reviewed memos. Substitute the Dec 11 data and a synthetic
// review set in the child process. No historical archive, checksum or basis is edited.
it("rejects different closes even when every reviewed memo is pinned", () => {
  const tickers = ["AAPL", "DIS"];
  const dir = mkdtempSync(join(tmpdir(), "memo-closes-"));
  try {
    mkdirSync(join(dir, "src/data/demo"), { recursive: true });
    writeFileSync(join(dir, "src/data/briefs.json"), "{}");
    for (const ticker of tickers) {
      const path = ticker + ".json";
      const snapshot = dec11Snapshot(ticker);
      if (ticker === "DIS") snapshot.quote!.asOf = "2026-12-18";
      writeFileSync(join(dir, "src/data/demo", path), JSON.stringify(snapshot));
    }
    const cli = (args: string[], memos: object = {}) => runBriefs(dir, tickers, args, memos);
    const evidence = cli(["--evidence"]);
    expect(evidence.status, evidence.stderr).toBe(0);
    const memos = Object.fromEntries(evidence.stdout.trim().split("\n").map(line => {
      const input = JSON.parse(line);
      const { ticker, digest, asOf: savedOn } = input;
      const record = { digest, savedOn, model: "fixture", reviewedBy: "fixture", memo: compliantMemo(input),
        evidence: evidenceKey(ticker, input.facts) };
      expect(sha(record.evidence)).toBe(digest);
      return [ticker, { ...record, reviewDigest: sha(reviewKey(ticker, record)) }];
    }));
    expect(Object.keys(memos).sort()).toEqual(tickers);
    expect([memos.AAPL.savedOn, memos.DIS.savedOn]).toEqual(["2026-12-11", "2026-12-18"]);
    const pinned = cli(["--require-reviewed", "--evidence"], memos);
    expect(pinned.status, pinned.stderr).toBe(0);
    const mixed = cli(["--require-reviewed", "--basis"], memos);
    expect(mixed.status, mixed.stderr).toBe(1);
    expect(mixed.stderr).toContain("Reviewed memos were written on different closes");
    expect(mixed.stderr).toContain("failures: 1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);

it("withdraws the corrected GM memo through a price move and a hold, then pins and serves its replacement", async () => {
  const dir = mkdtempSync(join(tmpdir(), "memo-correction-"));
  try {
    mkdirSync(join(dir, "src/data/demo"), { recursive: true });
    const file = join(dir, "src/data/briefs.json");
    const index = (): Record<string, PublishedBrief> => JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, "{}");
    copyFileSync(MEMO_BASIS, join(dir, MEMO_BASIS));
    const snapshot: CompanySnapshot = JSON.parse(readFileSync("src/data/demo/GM.json", "utf8"));
    snapshot.quote = { ticker: "GM", source: "fixture", price: 120, marketCap: null, yearLow: null, yearHigh: null, asOf: "2026-12-18" };
    writeFileSync(join(dir, "src/data/demo/GM.json"), JSON.stringify(snapshot));
    const original = { GM: readMemoSet().historical.GM! };
    const refresh = (memos: object, held = false): StaleList => {
      const out = runBriefs(dir, ["GM"], ["--write", "--stale"], memos, held);
      expect(out.status, out.stderr).toBe(0);
      return JSON.parse(out.stdout);
    };
    const held = refresh(original, true);
    expect(held.stale.GM!.reasons.map(r => r.code)).toEqual(expect.arrayContaining(["correction", "filing-hold", "price-move"]));
    expect(held.rewrite.GM).toBeUndefined();
    expect(await savedMemoFor("GM", index(), original)).toBeUndefined();
    const input = refresh(original).rewrite.GM!;
    expect(await datedMemoFor("GM", input.basis.cik, index(), original)).toMatchObject({
      refresh: { reasons: expect.arrayContaining(["correction", "price-move"]) },
    });
    const record = { digest: input.digest, savedOn: input.asOf, model: "fixture", reviewedBy: "fixture",
      evidence: input.evidence, basis: input.basis, memo: compliantMemo(input) };
    const GM = { ...record, reviewDigest: sha(reviewKey("GM", record)) };
    expect(GM.reviewDigest).not.toBe(original.GM.reviewDigest);
    expect(refresh({ GM }).stale.GM).toBeUndefined();
    expect(index().GM).toEqual({ digest: GM.digest, reviewDigest: GM.reviewDigest });
    expect(await savedMemoFor("GM", index(), { GM })).toMatchObject({ memo: GM.memo, digest: GM.digest });
    expect(await datedMemoFor("GM", input.basis.cik, index(), { GM })).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);
