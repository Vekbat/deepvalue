// =============================================================================
// MEMO LANE: ONE COMPANY'S SLOT MEMO BY HAND, OFFLINE
// Writes the exact requests the slot writer and reviewer would be sent (slotPrompt.ts), and reads their answers back
// through the same checks, so a prompt can be tried in a free session. No key, no network, no API call.
//
//   npm run memos:slots -- request TXN LLY --out <dir>
//       <T>.subject.json (name and evidence), <T>.request.json (the Message Batches params), <T>.request.md (to read)
//   npm run memos:slots -- check TXN --out <dir> --draft <answer.json>
//       prints what blocks and what is flagged; writes <T>.draft.json (the checked draft) and either
//       <T>.retry.md (the writer's one retry) or <T>.review.md and <T>.review.json (the reviewer's request)
//   npm run memos:slots -- settle TXN --out <dir> --verdict <answer.json>
//       applies the reviewer's answer, checks again and writes <T>.memo.json when the memo could publish.
//       The answer names the request, model and effort it came from, in the form <T>.review.md gives.
// Each command first removes the files of the steps after it, so a file there is always the last step's. The exit code
// is 0 only when the draft passes or the memo could publish, 2 when it does not, and 1 when the command could not run.
// `request` skips a company it cannot draft, says why and goes on: it gives 2 only when it wrote none.
// Run on saved data: DATA_MODE=demo, after npm run prebuild.
// =============================================================================

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDataSources } from "../../src/data/sources";
import { loadCompany } from "../../src/workspace/load";
import { workspaceEvidence } from "../../src/workspace/memoRelations";
import { laneConfig } from "./config";
import { draftParams } from "./providers/anthropic";
import { responsesBody } from "./providers/openai";
import type { Job } from "./providers/types";
import { checkAnswer, draftJob, settleReview, slotReview, type SlotAnswer, type SlotSubject } from "./slotPrompt";
import type { SlotResult } from "./slots";

const USAGE = "Usage: npm run memos:slots -- request <TICKER...> --out <dir> | check <TICKER> --out <dir> --draft <file> | settle <TICKER> --out <dir> --verdict <file>";
/** The files of each step, in order. */
const STEPS = { request: ["subject.json", "request.json", "request.md"], check: ["draft.json", "retry.md", "review.json", "review.md"], settle: ["memo.json"] } as const;
/** What a step writes when its draft or memo does not pass. */
const REFUSED = 2;

const readable = (job: Job, model: string, effort: string, note = "") => `# ${job.id}: ${model}, ${effort} effort\n${note}\n## SYSTEM\n${job.system}\n\n## USER\n${job.user}\n`;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** One company's evidence from the saved data. Throws when it cannot be drafted: withheld, not loaded, or no evidence. */
export async function subjectOf(ticker: string): Promise<SlotSubject> {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }), { holds: true });
  if (!loaded.ok) throw new Error(`${ticker} did not load: ${loaded.failure.kind}`);
  const evidence = workspaceEvidence(loaded.kind, loaded.kind === "operating" ? loaded.data : null);
  if (!evidence.ok) throw new Error(`${ticker} has no slot evidence (${evidence.refused.code}): ${evidence.refused.reason}`);
  return { company: loaded.data.company.identity.name, ticker, evidence };
}

/** Runs one command and gives its exit code. Throws when it could not run. */
export async function slotCommand([mode, ...rest]: string[]): Promise<number> {
  const options = new Map<string, string>();
  const tickers: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i]!.startsWith("--")) options.set(rest[i]!, rest[++i] ?? "");
    else tickers.push(rest[i]!.toUpperCase());
  }
  const out = options.get("--out");
  if (!out || !tickers.length || tickers.some((t) => !/^[A-Z][A-Z0-9.-]{0,9}$/.test(t)) || !(mode === "request" || (tickers.length === 1 && (mode === "check" && options.get("--draft") || mode === "settle" && options.get("--verdict"))))) throw new Error(USAGE);
  // The lane's defaults: this command reads no repository variable and no key.
  const { drafter, reviewer } = laneConfig({} as NodeJS.ProcessEnv);
  const path = (ticker: string, name: string) => join(out, `${ticker}.${name}`);
  const put = (ticker: string, name: string, value: unknown) => { writeFileSync(path(ticker, name), typeof value === "string" ? value : JSON.stringify(value, null, 1) + "\n"); console.log(`  wrote ${path(ticker, name)}`); };
  const json = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
  /** Clears this step's files and every later one's: an old memo never outlives the draft it came from. */
  const clear = (ticker: string, from: keyof typeof STEPS) => { const steps = Object.keys(STEPS) as (keyof typeof STEPS)[]; for (const step of steps.slice(steps.indexOf(from))) for (const name of STEPS[step]) rmSync(path(ticker, name), { force: true }); };
  mkdirSync(out, { recursive: true });

  if (mode === "request") {
    let written = 0;
    for (const ticker of tickers) {
      clear(ticker, "request");
      // One company that cannot be drafted is said and left out: it never stops the others.
      let subject: SlotSubject;
      try { subject = await subjectOf(ticker); } catch (error) { console.log(`${ticker}: skipped. ${error instanceof Error ? error.message : String(error)}`); continue; }
      const job = draftJob(`${ticker}-draft`, subject);
      console.log(`${ticker}: ${subject.company}, ${subject.evidence.atoms.length} facts, ${subject.evidence.relations.length} relations`);
      put(ticker, "subject.json", { ...subject, digest: digest(subject) });
      put(ticker, "request.json", draftParams(drafter, job));
      put(ticker, "request.md", readable(job, drafter.model, drafter.effort));
      written++;
    }
    return written ? 0 : REFUSED;
  }
  const ticker = tickers[0]!;
  // Read before anything is cleared: the answer may be a file an earlier step wrote.
  const answer = json(options.get(mode === "check" ? "--draft" : "--verdict")!);
  clear(ticker, mode as "check" | "settle");
  const { digest: named, ...subject } = json<SlotSubject & { digest?: string }>(path(ticker, "subject.json"));
  if (subject.ticker !== ticker || named !== digest(subject)) throw new Error(`${path(ticker, "subject.json")} is not ${ticker}'s own request: run request again`);
  if (mode === "check") {
    const result = checkAnswer(subject, answer);
    console.log(`${ticker}: ${result.ok ? "passes" : `${result.problems.length} problem(s)`}, ${result.flags.length} flag(s), ${result.words ?? 0} words of its own`);
    for (const x of result.narrowed ?? []) console.log(`  code took out "${x.words}" @ ${x.where}: "${x.sentence}"`);
    for (const p of result.problems) console.log(`  BLOCK ${p.rule} @ ${p.where}: ${p.detail}${p.sentence ? `\n        "${p.sentence}"` : ""}`);
    for (const f of result.flags) console.log(`  flag  ${f.id}: "${f.sentence}"\n        ${f.reasons.map((r) => `${r.rule}: ${r.reason}`).join("\n        ")}`);
    put(ticker, "draft.json", result);
    if (!result.ok) {
      put(ticker, "retry.md", readable(draftJob(`${ticker}-retry`, subject, { draft: result.keyed && answer as SlotResult["keyed"], problems: result.problems }), drafter.model, drafter.effort));
      return REFUSED;
    }
    const { job, request } = slotReview(`${ticker}-review`, subject, result, reviewer.model, reviewer.effort);
    const form: SlotAnswer = { request, model: reviewer.model, effort: reviewer.effort, answer: "<the answer>" };
    put(ticker, "review.json", responsesBody(reviewer, job));
    put(ticker, "review.md", readable(job, reviewer.model, reviewer.effort, `\nSave the answer for \`settle\` as ${JSON.stringify(form)}, with the model and effort that gave it.\n`));
    return 0;
  }
  // A person ran this and reads what it says, as in a pilot.
  const settled = settleReview(subject, json<SlotResult>(path(ticker, "draft.json")), answer as SlotAnswer, true);
  console.log(`${ticker}: ${settled.outcome}`);
  if (settled.outcome === "failed") for (const reason of settled.reasons) console.log(`  ${reason}`);
  else for (const reason of settled.verdict.reasons) console.log(`  ${reason}`);
  if (settled.outcome === "held") for (const c of settled.changes) console.log(`  ${c.id}: "${c.before}"\n        now: ${c.after === null ? "deleted" : `"${c.after}"`}${c.code ? `. ${c.code}` : ""}`);
  if (!("result" in settled)) return REFUSED;
  put(ticker, "memo.json", settled.result.memo);
  return 0;
}

if (/slotRequest\.ts$/.test(process.argv[1] ?? "")) {
  slotCommand(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
