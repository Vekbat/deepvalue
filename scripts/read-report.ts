/**
 * Reads the financial statements out of an annual report on disk, the same way
 * an upload is read, and says how it went.
 *
 *   npm run report:read -- <file>                  read and report
 *   npm run report:read -- <file> --save <url>     and keep it as the saved example
 *   npm run report:read -- <file> --out <json>     and write the checked reading to a file
 *
 * With --save, the reading goes into src/ai/saved/report.json, which a copy of
 * the app with no API key shows on the upload page; <url> is where the report
 * can be read (the company's own copy). Nothing saved is edited afterwards.
 *
 * Needs ANTHROPIC_API_KEY in .env.local. Calls the model once per report.
 */
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { aiConfigured } from "../src/ai/client";
import { AI_LABEL } from "../src/ai/modelName";
import { readReportStatements } from "../src/ai/extractStatements";
import { Spend } from "../src/ai/spend";
import { companyFromReport, tickerFor } from "../src/data/documents/build";

const SAVED = fileURLToPath(new URL("../src/ai/saved/report.json", import.meta.url));

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const saveAt = args.indexOf("--save");
  const url = saveAt >= 0 ? args[saveAt + 1] : undefined;
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : undefined;
  const values = new Set([saveAt, outAt].filter((at) => at >= 0).map((at) => at + 1));
  const file = args.find((arg, index) => !arg.startsWith("--") && !values.has(index));
  if (!file || (saveAt >= 0 && !url) || (outAt >= 0 && !out)) {
    console.log("Usage: npm run report:read -- <file> [--save <url of the report>] [--out <json file>]");
    process.exitCode = 2;
    return;
  }
  if (!aiConfigured()) {
    console.log("No Anthropic API key is set. Put ANTHROPIC_API_KEY in .env.local, then run this again.");
    process.exitCode = 2;
    return;
  }

  const bytes = new Uint8Array(await readFile(file));
  const fileName = basename(file);
  console.log(`Reading ${fileName} (${(bytes.length / 1024 / 1024).toFixed(1)} MB) with AI.`);
  const started = Date.now();
  const result = await readReportStatements(bytes, fileName);
  const spend = new Spend();
  if (!result.ok) {
    console.log(`No reading (${result.kind}): ${result.message}`);
    if (result.spent) {
      spend.add(result.spent.model, result.spent.usage);
      console.log(`Spent: ${spend.report()}`);
    }
    process.exitCode = 1;
    return;
  }
  spend.add(result.model, result.usage);
  const { checked } = result.value;
  const report = { ...result.value.report, model: AI_LABEL };

  console.log(`\n${checked.companyName ?? "Unnamed company"} (${checked.ticker ?? "no ticker printed"}), ${checked.currency ?? "currency not found"}`);
  console.log(`Fiscal years: ${checked.fiscalYears.map((year) => year.fiscalYear).join(", ")}`);
  console.log(`Read ${report.partsRead} of ${report.parts} parts in ${Math.round((Date.now() - started) / 1000)} s.`);
  console.log(`Figures: ${checked.verified} of ${checked.figures} found in the report's text.`);
  for (const row of checked.rows) {
    const failed = row.values.filter((value) => value.status !== "verified");
    if (failed.length > 0) console.log(`  left out: ${row.key} "${row.printedLabel}": ${failed.map((value) => `FY${value.fiscalYear} ${value.status}`).join(", ")}`);
  }

  const company = companyFromReport({ checked, report, ticker: tickerFor(checked), readAt: new Date().toISOString() });
  console.log(`\nWarnings from the statements' own checks:`);
  for (const warning of company.warnings) console.log(`  ${warning.severity}: ${warning.period ? `${warning.period} ` : ""}${warning.message}`);
  if (company.warnings.length === 0) console.log("  none");
  if (checked.notes) console.log(`\nAI note: ${checked.notes}`);
  console.log(`\nSpent: ${spend.report()}`);

  if (out) {
    await writeFile(out, `${JSON.stringify({ checked, report }, null, 2)}\n`);
    console.log(`Reading written to ${out}.`);
  }

  if (url) {
    const saved = JSON.parse(await readFile(SAVED, "utf8")) as { about: string; reading: unknown };
    saved.reading = { checked, report, url, savedOn: new Date().toISOString().slice(0, 10) };
    await writeFile(SAVED, `${JSON.stringify(saved, null, 2)}\n`);
    console.log(`Saved as the example in src/ai/saved/report.json.`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
