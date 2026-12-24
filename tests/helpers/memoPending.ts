// A review batch run 200 left running, for the collect step of run 400 (scripts/memos/run.ts): a real plan, drafts and
// batch submission against a fake Batch API, sealed as run 200 seals them, and what the fake OpenAI answers next.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { upCents } from "../../scripts/memos/budget";
import type { Plan } from "../../scripts/memos/lane";
import { draftWork } from "../../scripts/memos/paid";
import type { ReviewBatch } from "../../scripts/memos/reviewBatch";
import { planRoot, withSeal } from "../../scripts/memos/seal";
import type { SlotVerdict } from "../../scripts/memos/slotPrompt";
import { config, draftOptions, goodReviewer, KEYS, laneplan, mockWriter, requestIdOf, REVIEW_SNAPSHOT, reviewWork, staleList } from "./memoLane";
import { MONTH, runStep } from "./memoRun";

/** What identifies run 200's batch to OpenAI: the file it uploaded, the endpoint, and the run, attempt and month. */
const IDENTITY = { input_file_id: "file-in", endpoint: "/v1/responses", metadata: { run: "200", attempt: "1", month: MONTH } };
/** The records run 200 seals and leaves with its batch, each made from the one before. */
export const sealed = <P extends object, D extends object, B extends object>({ p, drafts, batch }: { p: P; drafts: D; batch: B }) => {
  const plan = withSeal(p, planRoot({ run: 200, attempt: 1 })), made = withSeal(drafts, plan.seal.digest);
  return { p: plan, drafts: made, batch: withSeal(batch, made.seal.digest) };
};
/** Run 200's pending record, from a real plan, drafts and batch submission against a fake Batch API. */
export async function pendingRun(endsAt: "running" | "completed", answer?: (id: string) => SlotVerdict) {
  const tickers = ["AAPL", "ABBV"], stale = staleList(tickers), cfg = config();
  const p: Plan = { ...laneplan(tickers, { config: cfg, stale }), seal: { from: "r200-a1" } };
  const drafts = await draftWork(p, cfg, mockWriter().provider, draftOptions());
  const { batch: left, sent } = await reviewWork(p, drafts, cfg, { ended: false, ref: { run: "200", attempt: "1" } });
  const batch: ReviewBatch = { ...left, batch: "batch_77" }, says = answer ?? goodReviewer(p.file!);
  // What the fake OpenAI answers when the next run reads the batch.
  const rows = (sent as { custom_id: string; body: { reasoning: unknown } }[]).map(({ custom_id: id, body }) => JSON.stringify({ custom_id: id,
    response: { status_code: 200, body: { model: REVIEW_SNAPSHOT, status: "completed", reasoning: body.reasoning, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(says(requestIdOf(id))) }] }],
      usage: { input_tokens: 5000, output_tokens: 2000, output_tokens_details: { reasoning_tokens: 1500 } } } }, error: null })).join("\n");
  return { ...sealed({ p: { ...p, config: cfg, keys: KEYS }, drafts, batch }), stale, rows, status: endsAt === "running" ? "in_progress" : "completed" };
}

export function fetchMock(root: string, status: string, rows: string): string {
  const path = join(root, "fetch-mock.mjs");
  writeFileSync(path, `globalThis.fetch = async (url) => {
const u = String(url);
if (u.endsWith("/batches/batch_77")) return new Response(JSON.stringify({ id: "batch_77", status: ${JSON.stringify(status)}, ...${JSON.stringify(IDENTITY)}, output_file_id: "file-out", error_file_id: null }), { status: 200 });
if (u.endsWith("/files/file-out/content")) return new Response(${JSON.stringify(rows)}, { status: 200 });
return new Response("{}", { status: 404 });
};
`);
  return path;
}

/** The lane on: the switches the workflow passes to the collect steps. */
export const ON = { DEEPVALUE_MEMO_AI: "true" };

/** What run 200 counted for the batch it left: its drafts and every review at its ceiling, in cents. */
export const pendingCents = (left: Awaited<ReturnType<typeof pendingRun>>) => upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
/** What it leaves with the batch, by file. */
export const leftFiles = ({ p, drafts, batch }: { p: object; drafts: object; batch: object }) => ({ "plan.json": p, "drafts.json": drafts, "review-batch.json": batch });

/** The find part with the fake GitHub and no key, then the read part with the fake OpenAI and a `gh` that only records being called. */
export function collect(root: string, bin: string, env: Record<string, string>, red = false) {
  env = { ...ON, ...env };
  const keyless = Object.fromEntries(Object.entries(env).filter(([name]) => name !== "OPENAI_API_KEY" && name !== "FETCH_MOCK"));
  const find = runStep(root, bin, ["collect", "find"], keyless);
  expect(find.out.status, find.out.stderr).toBe(red ? 1 : 0);
  if (find.output !== "mode=read\n") return { find, read: null };
  rmSync(join(root, "output"));
  const trap = join(root, "trap");
  mkdirSync(trap, { recursive: true });
  writeFileSync(join(trap, "gh"), `#!/bin/sh\ntouch "${root}/gh-called"\nexit 1\n`, { mode: 0o700 });
  const read = runStep(root, trap, ["collect", "read"], env);
  expect(read.out.status, read.out.stderr).toBe(0);
  expect(existsSync(join(root, "gh-called")), "the read part never calls GitHub").toBe(false);
  return { find, read };
}
