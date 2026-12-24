// Drives scripts/memos/run.ts as the workflow does, one step a process, with a fake `gh` (canned API pages and artifacts)
// and a fixed clock: no network and no key.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const REPO = "Vekbat/deepvalue";
export const CLOCK_NOW = Date.parse("2026-12-18T15:00:00Z");
export const MONTH = "2026-12";

/** A `gh` that answers `gh api <path>` from files and `gh run download` from folders, and nothing else. It applies no --jq: a fixture for such a call is what jq would give. */
export function fakeGitHub(root: string) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), `#!/bin/sh
D="${root}/gh"
if [ "$1" = api ]; then
  [ "$2" = --paginate ] && shift
  key=$(printf '%s' "$2" | tr '/?&=%' '_____')
  [ -f "$D/api/$key" ] || { echo "no fixture for $2" >&2; exit 1; }
  cat "$D/api/$key"; exit 0
fi
if [ "$1" = run ] && [ "$2" = download ]; then
  r="$3"; shift 3
  while [ $# -gt 0 ]; do case "$1" in -n) n="$2"; shift 2;; -D) d="$2"; shift 2;; *) shift;; esac; done
  [ -d "$D/artifacts/$r/$n" ] || exit 1
  mkdir -p "$d"; cp -R "$D/artifacts/$r/$n/." "$d/"; exit 0
fi
exit 1
`, { mode: 0o700 });
  const raw = (path: string, text: string) => {
    mkdirSync(join(root, "gh", "api"), { recursive: true });
    writeFileSync(join(root, "gh", "api", path.replace(/[/?&=%]/g, "_")), text);
  };
  const api = (path: string, body: unknown) => raw(path, JSON.stringify(body));
  /** Main at this commit, no data refresh running, and `open`, if any, the memo proposal still open. */
  const settled = (sha: string, open = "") => { raw(`repos/${REPO}/commits/main`, sha); raw(`repos/${REPO}/actions/workflows/refresh.yml/runs?per_page=30`, "0"); raw(`repos/${REPO}/pulls?state=open&per_page=100`, open); };
  const artifact = (runId: number, name: string, files: Record<string, unknown>) => {
    const into = join(root, "gh", "artifacts", String(runId), name);
    mkdirSync(into, { recursive: true });
    for (const [file, value] of Object.entries(files)) writeFileSync(join(into, file), JSON.stringify(value));
  };
  /** The workflow's runs since the ledger window opens, in pages of 100, each with its jobs and artifacts. */
  const runs = (list: { id: number; created: string; branch?: string; fork?: boolean; attempts?: number; artifacts: string[] }[]) => {
    const since = encodeURIComponent(">=" + windowStartOf(MONTH));
    const pages = Math.max(1, Math.ceil(list.length / 100));
    for (let page = 1; page <= pages; page++) {
      api(`repos/${REPO}/actions/workflows/memos.yml/runs?created=${since}&per_page=100&page=${page}`, { total_count: list.length,
        workflow_runs: list.slice((page - 1) * 100, page * 100).map((r) => ({ id: r.id, run_attempt: r.attempts ?? 1, path: ".github/workflows/memos.yml", created_at: r.created,
          head_branch: r.branch ?? "main", repository: { full_name: REPO }, head_repository: { full_name: r.fork ? "someone/deepvalue" : REPO } })) });
    }
    for (const r of list) {
      api(`repos/${REPO}/actions/runs/${r.id}/jobs?filter=all&per_page=100&page=1`, { total_count: 0, jobs: [] });
      api(`repos/${REPO}/actions/runs/${r.id}/artifacts?per_page=100&page=1`, { total_count: r.artifacts.length,
        artifacts: r.artifacts.map((name, n) => ({ id: r.id * 100 + n, name, expired: false, workflow_run: { id: r.id } })) });
    }
  };
  return { bin, api, settled, artifact, runs };
}

/** Thirty-five days before the month: GitHub re-runs a run up to 30 days after it was created, under that date. */
function windowStartOf(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 1, 1) - 35 * 86_400_000).toISOString().slice(0, 10);
}

const CLOCK = join(process.cwd(), "tests/helpers/fixedClock.mjs");

/** `cwd`: the checkout the step runs in, this one unless given. The code is always this one's. */
export function runStep(root: string, bin: string, step: string[], env: Record<string, string> = {}, cwd = process.cwd()) {
  const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", CLOCK, ...(env.FETCH_MOCK ? ["--import", env.FETCH_MOCK] : []),
    join(process.cwd(), "scripts/memos/run.ts"), ...step], {
    cwd, encoding: "utf8", timeout: 120_000,
    env: { NODE_ENV: "test", TSX_TSCONFIG_PATH: join(process.cwd(), "tsconfig.json"), FAKE_NOW: new Date(CLOCK_NOW).toISOString(), PATH: `${bin}:${process.env.PATH}`, HOME: root, MEMO_LANE_DIR: join(root, "lane"), GITHUB_OUTPUT: join(root, "output"),
      GITHUB_STEP_SUMMARY: join(root, "summary"), GITHUB_REPOSITORY: REPO, GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", ...env },
  });
  const read = (name: string) => { try { return readFileSync(join(root, name), "utf8"); } catch { return ""; } };
  return { out, output: read("output"), summary: read("summary"), lane: (name: string) => JSON.parse(readFileSync(join(root, "lane", name), "utf8")) };
}
