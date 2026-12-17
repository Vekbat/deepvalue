import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { verifyRehearsal } from "./localDrill";
import { candidateTree } from "./tree";
import { commit } from "./contract";
import { webkit } from "playwright-core";
import { MarketManifest } from "../../src/data/marketStatus";

const started = Date.now();
const root = realpathSync(process.cwd());
const base = commit.parse(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
const full = process.argv.slice(2).includes("--full");
// --reader: the stage runs with the AI filing reader on (stage.ts), and the decisions file is part of the candidate.
const reader = process.argv.slice(2).includes("--reader");
assert(process.argv.slice(2).every(v => v === "--full" || v === "--reader"), "Unknown rehearsal option");
const cache = full ? execFileSync("npm", ["config", "get", "cache"], { encoding: "utf8" }).trim() : undefined;
const read = (home: string, path: string) => JSON.parse(readFileSync(join(home, path), "utf8"));
const run = (name: string, ...args: string[]) => ["--conditions=react-server", "--import", "tsx", "scripts/" + name + ".ts", ...args];

function sandbox() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "deepvalue-rehearsal-")));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test", PATH: process.env.PATH, HOME: home, TMPDIR: home, DATA_MODE: "demo", NEXT_TELEMETRY_DISABLED: "1", DEEP_REHEARSAL: home,
    TZ: "UTC", LANG: "en_US.UTF-8", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file", GIT_NO_LAZY_FETCH: "1",
  };
  // Let Next select production for build and start, and Vitest select test.
  Reflect.deleteProperty(env, "NODE_ENV");
  console.log("Isolated fixture rehearsal", process.env.GITHUB_ACTIONS ? "temporary" : home, "base", base);
  writeFileSync(join(home, ".isolated"), base, { flag: "wx", mode: 0o600 });
  return { home, env };
}

function checkout({ home, env }: ReturnType<typeof sandbox>, name: "stage" | "previous" | "candidate", shared?: string) {
  const cwd = join(home, name);
  // A single file-transport commit works with a shallow or detached runner.
  // Never copy local hooks, credentials, dirty files or earlier build outputs.
  execFileSync("git", ["clone", "--quiet", "--no-local", "--depth=1", "--single-branch", root, cwd], { env });
  execFileSync("git", ["remote", "remove", "origin"], { cwd, env });
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd, env, encoding: "utf8" }).trim(), base);
  if (shared) symlinkSync(join(shared, "node_modules"), join(cwd, "node_modules"), "dir");
  else execFileSync("npm", ["ci", "--offline", "--no-audit", "--no-fund"], {
    cwd, env: { ...env, npm_config_cache: cache }, stdio: "inherit", timeout: 10 * 60000,
  });
  return cwd;
}

/**
 * CI's own check of the candidate (ci.yml, when dispatched with the proposal): a fresh checkout of the base with the
 * candidate's files, whose tree must be the validated one, built as CI builds it (prebuild: buildTerminal), whose market
 * id, Terminal key and date must be the ones the stage staged. A data file the build hashes that the stage wrote after
 * its last build would fail here.
 */
function rebuild(box: ReturnType<typeof sandbox>, from: string, validated: ReturnType<typeof candidateTree>,
  staged: ReturnType<typeof MarketManifest.parse>, shared?: string) {
  const cwd = checkout(box, "candidate", shared);
  for (const { path } of validated.changes) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    copyFileSync(join(from, path), join(cwd, path));
  }
  execFileSync("git", ["add", "--", ...validated.changes.map(c => c.path)], { cwd, env: box.env });
  assert.equal(execFileSync("git", ["write-tree"], { cwd, env: box.env, encoding: "utf8" }).trim(), validated.tree, "The rebuilt candidate's tree differs");
  const offline = { ...box.env, NODE_OPTIONS: '--require="' + join(cwd, "scripts/refresh/offline.cjs") + '"' };
  execFileSync(process.execPath, run("buildTerminal"), { cwd, env: offline, stdio: "inherit", timeout: 20 * 60000 });
  const built = MarketManifest.parse(read(cwd, ".generated/market.json"));
  assert.deepEqual({ id: built.id, key: built.key, date: built.date }, { id: staged.id, key: staged.key, date: staged.date },
    "The candidate CI rebuilds has another snapshot than the staged one");
  console.log("Rebuilt candidate", built.id, built.key);
  return built;
}

function stage(shared?: string) {
  const box = sandbox();
  const { home, env } = box;
  const cwd = checkout(box, "stage", shared);
  const offline = { ...env, NODE_OPTIONS: '--require="' + join(cwd, "scripts/refresh/offline.cjs") + '"' };
  const options = { cwd, env: offline, timeout: 40 * 60000 };
  execFileSync(process.execPath, run("buildTerminal"), { ...options, stdio: "inherit" });
  const proof = execFileSync(process.execPath, run("refresh/collectFixture"), { ...options, encoding: "utf8" }).trim();
  assert.match(proof, /^[a-f0-9]{64}$/);
  execFileSync(process.execPath, run("refresh/stage", proof, ...reader ? ["--reader"] : []), { ...options, stdio: "inherit" });
  const tickers = read(cwd, "src/data/universe/manifest.json").entries.map((t: {ticker:string}) => t.ticker);
  const validated = candidateTree(cwd, base, tickers);
  writeFileSync(join(home, "tree.json"), JSON.stringify(validated), { flag: "wx" });
  assert(validated.changes.length > 0);
  console.log("Validated fixture tree", validated.tree, validated.changes.length, "files");
  const summary = read(home, "rehearsal.json");
  assert(summary.frozenHash === proof && summary.eligible === false && summary.mode === "rehearsal" &&
    summary.beforeManifest.key !== summary.afterManifest.key);
  const proofOfTree = verifyRehearsal(home);
  assert.equal(proofOfTree.localDataTree, validated.tree);
  assert.equal(proofOfTree.files, validated.changes.length);
  assert.equal(summary.reader, reader);
  if (reader) {
    assert.equal(summary.decisionsAsOf, summary.afterManifest.date, "The reader's decisions file is not this session's");
    assert(validated.changes.some(c => c.path === "src/data/universe/filing-decisions.json"), "The candidate leaves out the reader's decisions file");
  }
  const rebuilt = rebuild(box, cwd, validated, MarketManifest.parse(summary.afterManifest), shared);
  return { ...box, cwd, options, tickers, validated, summary, proofOfTree, proof, rebuilt };
}

const first = stage(full ? undefined : root);
const { home, env, cwd, options, tickers, validated, summary, proofOfTree, proof, rebuilt } = first;
let duplicateMs: number | undefined;
if (full) {
  const failures: string[] = [];
  const check = (name: string, task: () => unknown) => {
    try { task(); } catch { failures.push(name); }
  };
  const build = (folder: string, task: string) => execFileSync("npm", ["run", task], {
    cwd: folder, env: { ...env, npm_config_offline: "true" }, stdio: "inherit", timeout: 20 * 60000,
  });
  for (const task of ["lint", "typecheck", "test", "build"]) check(task, () => build(cwd, task));
  if (!failures.includes("build")) {
    for (const task of ["check/snapshot", "check/valuation"]) {
      check(task, () => execFileSync(process.execPath, run(task), { ...options, stdio: "inherit" }));
    }
    const browserEnv = { ...env, PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())), TMPDIR: home,
      DEEP_REHEARSAL_PARENT: String(process.pid) };
    check("browser", () => execFileSync(process.execPath, ["scripts/check/staged.mjs"], {
      cwd, env: browserEnv, stdio: "inherit", timeout: 45 * 60000,
    }));
    // Use a second untouched production build as the rollback target. Both
    // deployments remain live behind one loopback origin during the fault.
    check("recovery", () => {
      build(checkout(first, "previous"), "build");
      execFileSync(process.execPath, ["scripts/check/recovery.mjs"], {
        cwd, env: browserEnv, stdio: "inherit", timeout: 25 * 60000,
      });
      const recovery = read(home, "recovery.json");
      assert(recovery.base === base && recovery.fault === 503 && recovery.interrupted && recovery.eligible === false);
      assert.equal(recovery.candidate.id, summary.afterManifest.id);
      assert.equal(recovery.restored.id, summary.beforeManifest.id);
      assert.deepEqual(recovery.prior, recovery.restored);
    });
  }
  check("duplicate", () => {
    const start = Date.now();
    const repeat = stage(cwd);
    assert.equal(repeat.proof, proof);
    assert.deepEqual(repeat.validated, validated);
    for (const path of ["prior-financials.json", "financials.json", "stage/.generated/terminal.json",
      "stage/.generated/market.json", "stage/.generated/dependencies.json"]) {
      assert(readFileSync(join(home, path)).equals(readFileSync(join(repeat.home, path))), "Changed replay " + path);
    }
    duplicateMs = Date.now() - start;
    console.log("Identical second run", validated.changes.length, "files", duplicateMs, "ms");
  });
  assert.deepEqual(candidateTree(cwd, base, tickers), validated);
  assert.deepEqual(failures, [], "Fixture checks failed");
}
const receipt = {
  schema: 1, mode: "rehearsal", base, eligible: false, full, reader, duplicateMs, rebuilt: { id: rebuilt.id, key: rebuilt.key },
  smoke: full ? read(home, "smoke.json") : undefined, recovery: full ? read(home, "recovery.json") : undefined,
  tree: validated.tree, pathsHash: validated.pathsHash, files: validated.changes.length,
  frozen: proof, independentTree: proofOfTree.localDataTree, prior: MarketManifest.parse(summary.beforeManifest),
  actual: MarketManifest.parse(summary.afterManifest), coverage: summary.coverage, financials: summary.financials,
  review: summary.findings.length, coverageHolds: summary.holds, contained: summary.contained, elapsedMs: Date.now() - started,
};
writeFileSync(join(home, "receipt.json"), JSON.stringify(receipt, null, 2), { flag: "wx" });
const report = [
  "### Isolated rehearsal", "", "Synthetic " + receipt.actual.date + " · no publication · paid spend $0",
  "Base " + base + " · tree " + receipt.tree + " · " + receipt.files + " files",
  "Snapshot " + receipt.actual.id + " · Terminal " + receipt.actual.key + " · rebuilt as CI builds it: identical",
  reader ? "AI filing reader on: decisions file dated " + summary.decisionsAsOf + " in the candidate" : "AI filing reader off",
  receipt.review + " moves for review · " + receipt.coverageHolds + " coverage holds",
  receipt.contained.newly.length + " issuers newly contained · " + (receipt.contained.applied
    ? receipt.contained.issuers.length + " contained in the tree" : "a live run would hold the release (" + receipt.contained.release.length + " reasons)"),
  full ? "Identical replay in " + duplicateMs + " ms. Restored " + receipt.prior.key + " after the loopback 503." : "Construction check only.",
  "Fixture checks complete. No publication. " + receipt.elapsedMs + " ms", "",
].join("\n\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
console.log(report);
