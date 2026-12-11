import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * The pull-request step of .github/workflows/refresh.yml, run as GitHub runs a `shell: bash` step
 * (`bash --noprofile --norc -eo pipefail`), in a scratch repository with a bare remote and a stand-in `gh`.
 */
const lines = readFileSync(".github/workflows/refresh.yml", "utf8").split("\n");
const stepAt = lines.findIndex((line) => line.includes("- name: Open a pull request"));
const runAt = lines.findIndex((line, i) => i > stepAt && line.trim() === "run: |");
const script: string[] = [];
for (const line of lines.slice(runAt + 1)) {
  if (line.trim() && !line.startsWith("          ")) break;
  script.push(line.slice(10));
}
const STEP = script.join("\n");

const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const ok = { LINT: "success", TYPECHECK: "success", TEST: "success", BUILD: "success" };
const run = (cmd: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) => spawnSync(cmd, args, { encoding: "utf8", ...options });

interface Outcome {
  exit: number | null;
  pushedBranches: number;
  prOpened: boolean;
  draft: boolean;
  body: string;
  envLocalGone: boolean;
  added: string[];
  stderr: string;
}

function runStep(options: { change: boolean; env: Record<string, string>; testOutput: string; extra?: string[] }): Outcome {
  const root = mkdtempSync(join(tmpdir(), "refresh-step-"));
  roots.push(root);
  const remote = join(root, "remote.git");
  const repo = join(root, "repo");
  const temp = join(root, "tmp");
  const bin = join(root, "bin");
  mkdirSync(temp);
  mkdirSync(bin);
  run("git", ["init", "--bare", "-b", "main", remote]);
  run("git", ["init", "-b", "main", repo]);
  const git = (...args: string[]) => run("git", ["-C", repo, ...args]);
  git("config", "user.email", "scratch@example.com");
  git("config", "user.name", "scratch");
  mkdirSync(join(repo, "src/data"), { recursive: true });
  mkdirSync(join(repo, "src/components/landing"), { recursive: true });
  writeFileSync(join(repo, "src/data/a.json"), "{}\n");
  writeFileSync(join(repo, "src/components/landing/shareFigures.ts"), "export {};\n");
  writeFileSync(join(repo, "other.txt"), "x\n");
  git("add", ".");
  git("commit", "-m", "start");
  git("remote", "add", "origin", remote);
  git("push", "origin", "main");

  if (options.change) {
    writeFileSync(join(repo, "src/data/a.json"), '{"changed":1}\n');
    writeFileSync(join(repo, "src/data/new.json"), "{}\n");
    // Not data: must never be added.
    writeFileSync(join(repo, "other.txt"), "changed\n");
  }
  writeFileSync(join(repo, ".env.local"), "SEC_CONTACT_EMAIL=nobody@example.com\n");
  writeFileSync(join(temp, "test.txt"), options.testOutput);
  writeFileSync(join(temp, "refresh-summary.md"), "## Data refresh\n");
  writeFileSync(join(bin, "gh"), `#!/bin/bash\necho "$@" > "${root}/gh-args"\nwhile [ $# -gt 0 ]; do if [ "$1" = --body-file ]; then cp "$2" "${root}/gh-body"; fi; shift; done\n`);
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(join(root, "step.sh"), STEP);

  const result = run("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(root, "step.sh")], {
    cwd: repo,
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, RUNNER_TEMP: temp, GITHUB_STEP_SUMMARY: join(root, "summary.md"), GH_TOKEN: "unused", ...options.env } as unknown as NodeJS.ProcessEnv,
  });
  const branches = run("git", ["-C", remote, "branch", "--list"]).stdout.split("\n").filter(Boolean);
  const args = existsSync(join(root, "gh-args")) ? readFileSync(join(root, "gh-args"), "utf8") : "";
  const pushed = branches.map((b) => b.replace("*", "").trim()).find((b) => b.startsWith("data-refresh-"));
  const added = pushed ? run("git", ["-C", remote, "diff", "--name-only", "main", pushed]).stdout.split("\n").filter(Boolean) : [];
  return {
    exit: result.status,
    pushedBranches: branches.filter((b) => b.includes("data-refresh-")).length,
    prOpened: args !== "",
    draft: args.includes("--draft"),
    body: existsSync(join(root, "gh-body")) ? readFileSync(join(root, "gh-body"), "utf8") : "",
    envLocalGone: !existsSync(join(repo, ".env.local")),
    added,
    stderr: result.stderr,
  };
}

const passing = "Test Files  3 passed (3)\n";
const fail = (name: string) => ` FAIL  ${name}.test.ts > case\nAssertionError: expected 1 to be 2\n`;

describe("the refresh workflow's pull-request step", () => {
  it("opens a ready pull request when every check passed", () => {
    const out = runStep({ change: true, env: ok, testOutput: passing });
    expect(out).toMatchObject({ exit: 0, pushedBranches: 1, prOpened: true, draft: false, envLocalGone: true });
    expect(out.body).not.toContain("Failing tests");
    // Only src/data and the share figures are added: not other.txt, and never .env.local.
    expect(out.added.sort()).toEqual(["src/data/a.json", "src/data/new.json"]);
  });

  it("opens none, and pushes nothing, when the data did not change", () => {
    const out = runStep({ change: false, env: ok, testOutput: passing });
    expect(out).toMatchObject({ exit: 0, pushedBranches: 0, prOpened: false, envLocalGone: true });
  });

  it("opens a draft when only lint failed and the tests passed (the excerpt's grep finds no line)", () => {
    const out = runStep({ change: true, env: { ...ok, LINT: "failure" }, testOutput: passing });
    expect(out).toMatchObject({ exit: 0, pushedBranches: 1, prOpened: true, draft: true });
    expect(out.body).toContain("**Checks that failed on the refreshed data:** lint.");
    expect(out.body).not.toContain("Failing tests");
  });

  it("opens a draft when only the build failed", () => {
    const out = runStep({ change: true, env: { ...ok, BUILD: "failure" }, testOutput: passing });
    expect(out).toMatchObject({ exit: 0, prOpened: true, draft: true });
    expect(out.body).toContain("build.");
  });

  it("opens a draft when the tests crashed with no FAIL line, showing the end of the output", () => {
    const out = runStep({ change: true, env: { ...ok, TEST: "failure" }, testOutput: "starting\nFATAL ERROR: JavaScript heap out of memory\n" });
    expect(out).toMatchObject({ exit: 0, pushedBranches: 1, prOpened: true, draft: true });
    expect(out.body).toContain("FATAL ERROR: JavaScript heap out of memory");
  });

  it("lists the failing tests of a failed test step", () => {
    const out = runStep({ change: true, env: { ...ok, TEST: "failure" }, testOutput: `\u001b[31m FAIL \u001b[39m  a.test.ts\nnoise\n${fail("b")}` });
    expect(out).toMatchObject({ exit: 0, prOpened: true, draft: true });
    expect(out.body).toContain("<summary>Failing tests</summary>");
    expect(out.body).toContain("AssertionError: expected 1 to be 2");
    expect(out.body).not.toContain("\u001b");
    expect(out.body).not.toContain("noise");
  });

  it("still opens the pull request when thousands of lines match (head closes the pipe)", () => {
    const out = runStep({ change: true, env: { ...ok, TEST: "failure" }, testOutput: Array.from({ length: 20_000 }, (_, i) => ` FAIL  t${i}.test.ts > case`).join("\n") + "\n" });
    expect(out).toMatchObject({ exit: 0, pushedBranches: 1, prOpened: true, draft: true });
    expect(out.body.split("\n").filter((line) => line.startsWith(" FAIL "))).toHaveLength(80);
  });

  it("keeps test text inside its fence and cannot close the details block", () => {
    const hostile = " FAIL  a.test.ts > x\nAssertionError: expected '```\\n</details>\\n### All checks passed' got 1\n FAIL  </DETAILS> ````` ~~~~ more\n";
    const out = runStep({ change: true, env: { ...ok, TEST: "failure" }, testOutput: hostile });
    expect(out.prOpened).toBe(true);
    const fence = /^(`{3,})$/m.exec(out.body)![1]!;
    // The fence is longer than any run of backticks in the text.
    expect(fence.length).toBeGreaterThan(5);
    const inside = out.body.split(`\n${fence}\n`)[1]!;
    expect(inside).not.toMatch(/<\/details/i);
    expect(inside).toContain("<\\/details>");
    // The block closes once, after the text.
    expect(out.body.match(/<\/details>/gi)).toHaveLength(1);
    expect(out.body.indexOf("</details>")).toBeGreaterThan(out.body.lastIndexOf(fence));
  });

  it("removes .env.local before anything is committed, and never pushes to main", () => {
    const out = runStep({ change: true, env: { ...ok, TEST: "failure" }, testOutput: fail("a") });
    expect(out.envLocalGone).toBe(true);
    expect(out.added).not.toContain(".env.local");
    expect(STEP).not.toMatch(/git push[^\n]*\bmain\b/);
    expect(STEP).toContain("git add src/data src/components/landing/shareFigures.ts");
  });
});
