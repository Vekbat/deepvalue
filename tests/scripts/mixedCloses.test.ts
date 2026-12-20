import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { evidenceKey, reviewKey } from "@/workspace/brief";
import { dec11Snapshot } from "../fixtures/dec11";
import { compliantMemo } from "../helpers/memoLane";

vi.mock("server-only", () => ({}));
const ROOT = process.cwd();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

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
    const cli = (args: string[], memos: object = {}) => {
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
        UNIVERSE.entries = UNIVERSE.entries.filter(r => ["AAPL", "DIS"].includes(r.ticker));
        replace("./src/data/universe/filingHolds", { filingHold: () => undefined });
        replace("./src/workspace/memoBasis", { readMemoBasis: () => null });
        replace("./src/workspace/research", { readArchive: () => new Map() });
        replace("./src/workspace/memoSet", { readMemoSet: () => ({ memos: require("./fixture.json"), rewritten: {} }) });
        fromRoot("./scripts/briefs.ts");
      `;
      return spawnSync(process.execPath, ["--conditions=react-server", "--import", import.meta.resolve("tsx"),
        "-e", setup, "--", ...args], { cwd: dir, encoding: "utf8", timeout: 60_000,
        env: { NODE_ENV: "test", PATH: process.env.PATH, TMPDIR: tmpdir(), DATA_MODE: "demo", TSX_TSCONFIG_PATH: join(ROOT, "tsconfig.json") } });
    };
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
