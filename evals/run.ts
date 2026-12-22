/**
 * Evaluates deal extraction against announcements whose terms are known.
 *
 *   npm run evals            every deal in deals.json
 *   npm run evals -- splunk  only deals whose id contains "splunk"
 *
 * Needs ANTHROPIC_API_KEY (the model is called once per deal) and
 * SEC_CONTACT_EMAIL (the texts are fetched from SEC EDGAR the first time) in
 * .env.local. Writes evals/results/latest.json and evals/RESULTS.md, and exits
 * with an error if a figure was invented or accuracy is under 90%.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { AI_LABEL } from "../src/ai/modelName";
import { aiConfigured } from "../src/ai/client";
import { extractDeal } from "../src/ai/extractDeal";
import { Spend } from "../src/ai/spend";
import { scoreDeal, summarise, type DealScore, type EvalDeal } from "./score";
import { sourceText } from "./sources";

const HERE = fileURLToPath(new URL("./", import.meta.url));
const PASS_ACCURACY = 0.9;

async function main(): Promise<void> {
  const { deals } = JSON.parse(await readFile(`${HERE}deals.json`, "utf8")) as { deals: EvalDeal[] };
  const only = process.argv.slice(2).map((arg) => arg.toLowerCase());
  const chosen = only.length > 0 ? deals.filter((deal) => only.some((word) => deal.id.includes(word))) : deals;

  if (!aiConfigured()) {
    console.log("No Anthropic API key is set, so the evaluation cannot run.");
    console.log("Put ANTHROPIC_API_KEY in .env.local, then run: npm run evals");
    console.log(`\n${chosen.length} deals are ready to evaluate:`);
    for (const deal of chosen) console.log(`  ${deal.id}: ${deal.description}`);
    process.exitCode = 2;
    return;
  }

  console.log(`Evaluating ${chosen.length} deals.\n`);
  const scores: DealScore[] = [];
  const failures: string[] = [];
  const spend = new Spend();
  const seconds: Record<string, number> = {};

  for (const deal of chosen) {
    const text = await sourceText(deal.id, deal.url);
    const started = Date.now();
    const result = await extractDeal(text);
    seconds[deal.id] = (Date.now() - started) / 1000;
    if (!result.ok) {
      if (result.spent) spend.add(result.spent.model, result.spent.usage);
      failures.push(`${deal.id}: ${result.kind}: ${result.message}`);
      console.log(`${deal.id.padEnd(30)} no answer (${result.kind})`);
      continue;
    }
    spend.add(result.model, result.usage);
    const score = scoreDeal(deal, result.value.checked);
    scores.push(score);
    console.log(`${deal.id.padEnd(30)} ${score.correct}/${score.total} correct, ${score.invented} invented, ${score.verified}/${score.stated} figures found in the text`);
    for (const field of score.fields.filter((entry) => entry.verdict !== "correct")) {
      console.log(`    ${field.verdict.padEnd(9)} ${field.field}: expected ${field.expected}, got ${field.got}`);
    }
  }

  const summary = summarise(scores);
  const today = new Date().toISOString().slice(0, 10);
  console.log(`\n${summary.correct}/${summary.total} fields correct (${(summary.accuracy * 100).toFixed(1)}%). ${summary.invented} invented. ${summary.verified}/${summary.stated} figures found in the text.`);
  if (failures.length > 0) console.log(`${failures.length} deals had no answer:\n  ${failures.join("\n  ")}`);

  await mkdir(`${HERE}results`, { recursive: true });
  await writeFile(`${HERE}results/latest.json`, `${JSON.stringify({ date: today, model: AI_LABEL, summary, failures, seconds, spend: spend.report(), scores }, null, 2)}\n`);

  console.log(`\nSpent: ${spend.report()}`);
  const rows = scores.map((score) => `| ${score.id} | ${score.correct} of ${score.total} | ${score.invented} | ${score.verified} of ${score.stated} | ${(seconds[score.id] ?? 0).toFixed(0)} s |`);
  const times = Object.values(seconds).sort((a, b) => a - b);
  const cost = spend.dollars();
  const misses = scores.flatMap((score) => score.fields.filter((field) => field.verdict !== "correct").map((field) => `- ${score.id}, ${field.field}: ${field.verdict}. Expected ${field.expected}; got ${field.got}.`));
  await writeFile(
    `${HERE}RESULTS.md`,
    [
      "# Deal extraction: evaluation results",
      "",
      `Run on ${today}. ${summary.deals} announcements, ${summary.total} fields.`,
      "",
      `- **${(summary.accuracy * 100).toFixed(1)}%** of fields correct (${summary.correct} of ${summary.total}).`,
      `- **${summary.invented}** figures invented: returned although the text does not state them.`,
      `- **${summary.verified} of ${summary.stated}** returned figures were found in the text by the app's own check.`,
      "",
      times.length > 0 ? `- Each reading took ${times[0]!.toFixed(0)} to ${times.at(-1)!.toFixed(0)} seconds${cost === null ? "" : `; the run cost about $${cost.toFixed(2)} at list prices`}.` : "",
      "",
      "| Announcement | Fields correct | Invented | Figures found in the text | Time |",
      "|---|---|---|---|---|",
      ...rows,
      "",
      misses.length > 0 ? "## What was not correct\n" : "Every field was correct.",
      ...misses,
      ...(failures.length > 0 ? ["", "## No answer", "", ...failures.map((line) => `- ${line}`)] : []),
      "",
    ].join("\n"),
  );

  if (failures.length > 0 || summary.invented > 0 || summary.accuracy < PASS_ACCURACY) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
