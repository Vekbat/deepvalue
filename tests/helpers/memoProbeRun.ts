// A memo probe through run.ts, one step a process as the workflow runs it, with a fake GitHub and both model APIs faked
// (fakeModels.mjs): no key, no network, no spend.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect } from "vitest";
import type { ProbeFile } from "../../scripts/memos/probe";
import { host } from "../scripts/fixtures/memoSlots";
import { staleList } from "./memoLane";
import { approved, goodReviewer, probeFile, withSentence } from "./memoProbe";
import { CLOCK_NOW, fakeGitHub, runStep } from "./memoRun";

const HELPER = join(process.cwd(), "tests/helpers/fakeModels.mjs");
const scratch = mkdtempSync(join(tmpdir(), "memo-probe-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

export type Models = { drafts: Record<string, unknown>; verdicts: Record<string, unknown>; batch: "completed" | "in_progress" };
/** A run of the workflow: its folder, its fake GitHub and its steps, each with only the key the workflow gives it. */
export function workflow(id: string, env: Record<string, string>, models: (file: ProbeFile) => Models, file: ProbeFile | string = probeFile(), log?: string) {
  const root = mkdtempSync(join(scratch, "run-"));
  const gh = fakeGitHub(root);
  const at = (name: string) => join(root, name);
  writeFileSync(at("requests.json"), typeof file === "string" ? file : JSON.stringify(file));
  writeFileSync(at("stale.json"), JSON.stringify(staleList(["AAPL"])));
  writeFileSync(at("models.json"), JSON.stringify({ ...models(typeof file === "string" ? probeFile() : file), log: log ?? at("calls") }));
  const step = (args: string[], own: Record<string, string> = {}) => {
    rmSync(at("output"), { force: true });
    rmSync(at("summary"), { force: true });
    return runStep(root, gh.bin, args, { STALE_FILE: at("stale.json"), MEMO_PROBE_FILE: at("requests.json"), FAKE_MODELS: at("models.json"), FETCH_MOCK: HELPER, DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_PILOT: "true",
      DEEPVALUE_MEMO_MONTH_CAP_USD: "100", GITHUB_RUN_ID: id, GITHUB_SHA: "a".repeat(40), ...env, ...own });
  };
  return { root, gh, at, step, calls: () => (existsSync(log ?? at("calls")) ? readFileSync(log ?? at("calls"), "utf8") : "") };
}
export const BY_HAND = { MEMO_MODE: "probe", GITHUB_EVENT_NAME: "workflow_dispatch", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" };
export const created = new Date(CLOCK_NOW - 60_000).toISOString();
export const answers = (batch: Models["batch"]) => (file: ProbeFile): Models => {
  const review = goodReviewer(file);
  return { batch, drafts: { default: host, "m002-a1": withSentence("Investors should buy the shares now.") }, verdicts: { default: approved(), ...Object.fromEntries(file.faults.map((_, n) => [`p${n + 1}`, review(`p${n + 1}`)])) } };
};

/** Plan, reserve, draft and review, as the workflow of run 400, or of run `id`, does. */
export function probeRun(batch: Models["batch"], id = 400) {
  const run = workflow(String(id), BY_HAND, answers(batch));
  run.gh.runs([{ id, created, artifacts: [] }]);
  const plan = run.step(["plan"]);
  expect(plan.out.status, plan.out.stderr).toBe(0);
  expect(plan.output).toMatch(new RegExp(`^go=true\\nreserve=memo-ledger-2026-12-r${id}-a1-reserve-\\d+\\n$`));
  const reserve = plan.lane("reserve.json") as { name: string; probe: true };
  run.gh.runs([{ id, created, artifacts: [reserve.name] }]);
  expect(run.step(["ledger", "confirm"]).output).toBe("confirmed=true\n");
  // Main has moved and nothing says otherwise: the probe reads only its own saved evidence.
  expect(run.step(["guard"]).output).toBe("ok=true\n");
  for (const [step, key] of [["draft", "ANTHROPIC_API_KEY"], ["review", "OPENAI_API_KEY"]] as const) {
    const out = run.step([step], { [key]: "sk-test" });
    expect(out.out.status, out.out.stderr).toBe(0);
  }
  return { run, plan, reserve };
}

/** The same run again in a folder of its own, as its steps have left it so far, to change and to go on from. */
export function resumed(from: ReturnType<typeof workflow>, id = "400", env: Record<string, string> = BY_HAND) {
  const run = workflow(id, env, answers("completed"));
  cpSync(join(from.root, "lane"), join(run.root, "lane"), { recursive: true });
  // What the fake reviewer was sent, so that it can still answer.
  for (const kept of ["calls.sent", "calls.sent.batch"]) if (existsSync(from.at(kept))) cpSync(from.at(kept), run.at(kept));
  return run;
}
