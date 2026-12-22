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
//       applies the reviewer's answer, checks again and writes <T>.memo.json when the memo could publish
// Run on saved data: DATA_MODE=demo, after npm run prebuild.
// =============================================================================

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDataSources } from "../../src/data/sources";
import { loadCompany } from "../../src/workspace/load";
import { workspaceEvidence } from "../../src/workspace/memoRelations";
import { laneConfig } from "./config";
import { draftParams } from "./providers/anthropic";
import { responsesBody } from "./providers/openai";
import type { Job } from "./providers/types";
import { checkAnswer, draftJob, reviewJob, settleReview, type SlotSubject } from "./slotPrompt";
import type { SlotResult } from "./slots";

const USAGE = "Usage: npm run memos:slots -- request <TICKER...> --out <dir> | check <TICKER> --out <dir> --draft <file> | settle <TICKER> --out <dir> --verdict <file>";

const readable = (job: Job, model: string, effort: string) => `# ${job.id}: ${model}, ${effort} effort\n\n## SYSTEM\n${job.system}\n\n## USER\n${job.user}\n`;

async function subjectOf(ticker: string): Promise<SlotSubject> {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }), { holds: true });
  if (!loaded.ok) throw new Error(`${ticker} did not load: ${loaded.failure.kind}`);
  const evidence = workspaceEvidence(loaded.kind, loaded.kind === "operating" ? loaded.data : null);
  if (!evidence.ok) throw new Error(`${ticker} has no slot evidence (${evidence.refused.code}): ${evidence.refused.reason}`);
  return { company: loaded.data.company.identity.name, ticker, evidence };
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const options = new Map<string, string>();
  const tickers: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i]!.startsWith("--")) options.set(rest[i]!, rest[++i] ?? "");
    else tickers.push(rest[i]!.toUpperCase());
  }
  const out = options.get("--out");
  if (!out || !tickers.length || tickers.some((t) => !/^[A-Z][A-Z0-9.-]{0,9}$/.test(t)) || !(mode === "request" || (tickers.length === 1 && (mode === "check" && options.get("--draft") || mode === "settle" && options.get("--verdict"))))) throw new Error(USAGE);
  // The lane's defaults: this command reads no repository variable and no key.
  const config = laneConfig({} as NodeJS.ProcessEnv);
  const path = (ticker: string, name: string) => join(out, `${ticker}.${name}`);
  const put = (ticker: string, name: string, value: unknown) => { writeFileSync(path(ticker, name), typeof value === "string" ? value : JSON.stringify(value, null, 1) + "\n"); console.log(`  wrote ${path(ticker, name)}`); };
  const json = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
  const { drafter, reviewer } = config;
  mkdirSync(out, { recursive: true });

  if (mode === "request") {
    for (const ticker of tickers) {
      const subject = await subjectOf(ticker);
      const job = draftJob(`${ticker}-draft`, subject);
      console.log(`${ticker}: ${subject.company}, ${subject.evidence.atoms.length} facts, ${subject.evidence.relations.length} relations`);
      put(ticker, "subject.json", subject);
      put(ticker, "request.json", draftParams(drafter, job));
      put(ticker, "request.md", readable(job, drafter.model, drafter.effort));
    }
    return;
  }
  const ticker = tickers[0]!;
  const subject = json<SlotSubject>(path(ticker, "subject.json"));
  if (mode === "check") {
    const result = checkAnswer(subject, json(options.get("--draft")!));
    console.log(`${ticker}: ${result.ok ? "passes" : `${result.problems.length} problem(s)`}, ${result.flags.length} flag(s), ${result.words ?? 0} words of its own`);
    for (const p of result.problems) console.log(`  BLOCK ${p.rule} @ ${p.where}: ${p.detail}${p.sentence ? `\n        "${p.sentence}"` : ""}`);
    for (const f of result.flags) console.log(`  flag  ${f.id}: "${f.sentence}"\n        ${f.reasons.map((r) => `${r.rule}: ${r.reason}`).join("\n        ")}`);
    put(ticker, "draft.json", result);
    if (!result.ok) return put(ticker, "retry.md", readable(draftJob(`${ticker}-retry`, subject, { draft: result.keyed && json(options.get("--draft")!), problems: result.problems }), drafter.model, drafter.effort));
    const job = reviewJob(`${ticker}-review`, subject, result);
    put(ticker, "review.json", responsesBody(reviewer, job));
    return put(ticker, "review.md", readable(job, reviewer.model, reviewer.effort));
  }
  const settled = settleReview(subject, json<SlotResult>(path(ticker, "draft.json")), json(options.get("--verdict")!));
  console.log(`${ticker}: ${settled.outcome}`);
  if (settled.outcome === "failed") for (const reason of settled.reasons) console.log(`  ${reason}`);
  else for (const reason of settled.verdict.reasons) console.log(`  ${reason}`);
  if ("result" in settled) put(ticker, "memo.json", settled.result.memo);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
