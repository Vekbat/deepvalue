// =============================================================================
// MEMO EVIDENCE: INSPECT ONE COMPANY, OFFLINE
// Prints a company's memo atoms, the statements its notes become, the relations between the atoms and its watch items for
// the next filing (src/workspace/memoAtoms.ts, memoRelations.ts), from the saved data. No key, no network, no write.
//
//   npm run memos:inspect -- CAT            plain text
//   npm run memos:inspect -- CAT --prompt   compact writer view
//   npm run memos:inspect -- CAT --json     the evidence as JSON
//   npm run memos:inspect -- --fixture <file> CAT CIEN ... [--unheld DE ...]
//       writes a frozen fixture for tests/workspace/memoRelations.fixture.test.ts: each company's raw operating workspace and the DCF
//       engine's own inputs, so tests re-run the engine on them whatever later weeks' data says. --unheld lifts a
//       company's filing hold, for a basis check only; the fixture marks it.
// Run on saved data: DATA_MODE=demo, after npm run prebuild.
// =============================================================================

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { toHistoricalFinancials } from "../../src/data/model";
import { resolveDataSources } from "../../src/data/sources";
import { toDcfHistoricals } from "../../src/engines/dcf/fromFinancials";
import { calculateDCF } from "../../src/engines/dcf/engine";
import { adjustedFinancials } from "../../src/workspace/adjustments";
import { loadCompany } from "../../src/workspace/load";
import { fillSlots, memoInputFor, type Atom } from "../../src/workspace/memoAtoms";
import { workspaceEvidence, memoPrompt, SIZE_RULE, type MemoEvidence } from "../../src/workspace/memoRelations";
import { entryFigures, entryOptions } from "../../src/workspace/model";

async function evidenceFor(ticker: string, holds = true) {
  const sources = resolveDataSources({ DATA_MODE: "demo" });
  const loaded = await loadCompany(ticker, sources, { holds });
  if (!loaded.ok) throw new Error(`${ticker} did not load: ${loaded.failure.kind}`);
  return { loaded, evidence: workspaceEvidence(loaded.kind, loaded.kind === "operating" ? loaded.data : null) };
}

function show(ticker: string, evidence: MemoEvidence): string {
  const atoms = new Map<string, Atom>(evidence.atoms.map((atom) => [atom.key, atom]));
  const fill = (text: string) => fillSlots(text, atoms);
  const lines: string[] = [`${ticker}`, "", `ATOMS (${evidence.atoms.length})`];
  const width = Math.max(...evidence.atoms.map((atom) => atom.key.length));
  for (const atom of evidence.atoms) {
    lines.push(`  ${atom.key.padEnd(width)}  ${atom.text.padEnd(16)}  ${atom.basis.padEnd(26)}  ${atom.measure} · ${atom.period} · ${atom.source.kind}${atom.note ? " · from " + atom.note : ""}`);
    if (atom.sample) lines.push(`      n=${atom.sample.count}`);
    if (atom.assumes) lines.push(`  ${"".padEnd(width)}  assumes: ${atom.assumes}`);
  }
  lines.push("", `RANGES (${evidence.ranges.length})`);
  for (const range of evidence.ranges) lines.push(`  ${range.key}: ${fill(`{${range.low}} to {${range.high}}`)}`);
  lines.push("", `STATEMENTS (${evidence.statements.length})`);
  for (const statement of evidence.statements) lines.push(`  ${statement.key}: ${fill(statement.text)}`);
  const plain = evidence.relations.filter((relation) => relation.kind !== "group");
  lines.push("", `RELATIONS (${plain.length})`);
  for (const relation of plain) lines.push(`  [${relation.direction}${relation.size ? ", " + relation.size : ""}] ${fill(relation.text)}`, `      ${relation.key} ${relation.explains ? "[gap sensitivity]" : ""} ${relation.requiredCaveats.join(", ")}`);
  const groups = evidence.relations.filter((relation) => relation.kind === "group");
  lines.push("", `GROUP CLAIMS (${groups.length})`);
  for (const relation of groups) lines.push(`  [${relation.direction} ${relation.group!.count}/${relation.group!.of}] ${fill(relation.text)} ${relation.requiredCaveats.join(", ")}`);
  lines.push("", `WATCH ITEMS (${evidence.watchItems.length})`);
  for (const test of evidence.watchItems) lines.push(`  ${test.key}: ${fill(test.text)}`);
  lines.push("", `REFUSED ACROSS BASES (${evidence.refused.length})`);
  for (const refused of evidence.refused) lines.push(`  ${refused.key}: ${refused.reason}`);
  lines.push("", `ABSENT (${evidence.absent.length + evidence.unrelated.length})`);
  for (const absent of [...evidence.absent, ...evidence.unrelated]) lines.push(`  ${absent.key}: ${absent.reason}`);
  lines.push("", `CONTEXT NOTES, NOT OFFERED AS FIGURES (${evidence.context.length})`);
  for (const note of evidence.context) lines.push(`  ${note.label}: ${note.text.length > 140 ? note.text.slice(0, 137) + "..." : note.text}`);
  lines.push("", "SIZE WORDS", ...Object.entries(SIZE_RULE).map(([word, rule]) => `  ${word}: ${rule}`));
  return lines.join("\n");
}

/** The DCF engine's own inputs, as `evaluate` builds them, checked against the result the memo read. */
function engineInputs(ticker: string, loaded: Awaited<ReturnType<typeof evidenceFor>>["loaded"]) {
  if (!loaded.ok || loaded.kind !== "operating") return null;
  const { company, quote, defaults: inputs } = loaded.data;
  const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const entry = entryFigures(f, entryOptions(inputs, quote?.price ?? null));
  const marketValue = quote ? quote.price * entry.dilutedShares : null;
  const { historicals } = toDcfHistoricals(f, {
    price: quote?.price ?? 0, marketCap: quote?.marketCap ?? marketValue,
    enterpriseValue: marketValue !== null ? marketValue + entry.netDebt : null,
  });
  const input = memoInputFor(loaded.data);
  const assumptions = input.results.dcfAssumptions.base;
  const rerun = calculateDCF(historicals, assumptions);
  const base = input.results.dcf.base;
  if (rerun.impliedSharePrice !== base.impliedSharePrice || rerun.reverseDCF.impliedEbitdaMargin !== base.reverseDCF.impliedEbitdaMargin) {
    throw new Error(`${ticker}: the DCF re-run on the captured inputs does not reproduce the workspace's base case.`);
  }
  return {
    historicals, assumptions,
    output: {
      impliedSharePrice: base.impliedSharePrice,
      impliedEbitdaMargin: base.reverseDCF.impliedEbitdaMargin ?? null,
      impliedRevenueCAGR: base.reverseDCF.impliedRevenueCAGR,
      projectedMargins: base.projectedFinancials.map((year) => year.ebitdaMargin),
    },
  };
}

/** JSON with one atom, statement or engine field to a line: readable in a diff, a third the size of indented JSON. */
function lines(value: unknown, depth = 0): string {
  const pad = " ".repeat(depth + 1);
  if (depth >= 5 || value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return value.length ? `[\n${value.map((item) => pad + lines(item, depth + 1)).join(",\n")}\n${" ".repeat(depth)}]` : "[]";
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length ? `{\n${entries.map(([key, item]) => `${pad}${JSON.stringify(key)}: ${lines(item, depth + 1)}`).join(",\n")}\n${" ".repeat(depth)}}` : "{}";
}

async function main() {
  const args = process.argv.slice(2);
  const fixtureAt = args.indexOf("--fixture");
  if (fixtureAt >= 0) {
    const file = args[fixtureAt + 1];
    if (!file) throw new Error("--fixture needs a file.");
    const unheld = new Set<string>();
    const tickers: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (i === fixtureAt || i === fixtureAt + 1) continue;
      if (args[i] === "--unheld") unheld.add(args[++i]!);
      else tickers.push(args[i]!);
    }
    const companies: Record<string, unknown> = {};
    for (const ticker of [...tickers, ...unheld].sort()) {
      const { loaded } = await evidenceFor(ticker, !unheld.has(ticker));
      if (!loaded.ok || loaded.kind !== "operating") throw new Error(ticker + " is not operating.");
      const { company, quote, defaults, peerSeed, notes, lens } = loaded.data;
      companies[ticker] = { ...(unheld.has(ticker) ? { holdsLifted: true } : {}),
        workspace: { company, quote, defaults, peerSeed, notes, lens }, engine: engineInputs(ticker, loaded) };
    }
    const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    writeFileSync(file, lines({
      note: "Frozen operating inputs and DCF reference outputs from saved data (DATA_MODE=demo). Capture with npm run memos:inspect -- --fixture.",
      dataRevision: revision, companies,
    }) + "\n");
    console.log(`Wrote ${Object.keys(companies).length} companies to ${file}.`);
    return;
  }
  const json = args.includes("--json");
  const tickers = args.filter((arg) => !arg.startsWith("--"));
  if (!tickers.length) throw new Error("Name a company: npm run memos:inspect -- CAT");
  for (const ticker of tickers) {
    let evidence;
    try {
      ({ evidence } = await evidenceFor(ticker.toUpperCase()));
    } catch {
      console.error(ticker + ": failed to load or evaluate.");
      continue;
    }
    if (args.includes("--prompt") && evidence.ok) console.log(memoPrompt(evidence));
    else if (json) console.log(JSON.stringify(evidence, null, 1));
    else console.log(evidence.ok ? show(ticker.toUpperCase(), evidence) : `${ticker.toUpperCase()}: refused (${evidence.refused.code}). ${evidence.refused.reason}`);
    if (!json && tickers.length > 1) console.log("\n" + "=".repeat(100) + "\n");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
