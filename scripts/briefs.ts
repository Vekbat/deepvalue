// Offline only. Rebuild from public demo data, never call an AI provider.
import { readFileSync, writeFileSync } from "node:fs";
import { loadCompany } from "../src/workspace/load";
import { resolveDataSources } from "../src/data/sources";
import { UNIVERSE } from "../src/data/universe";
import { toHistoricalFinancials } from "../src/data/model";
import { adjustedFinancials } from "../src/workspace/adjustments";
import { evaluate } from "../src/workspace/model";
import { peerFigures } from "../src/workspace/peers";
import { peerSources } from "../src/workspace/peerSources";
import { periodLabel } from "../src/workspace/tables/statements";
import { compsFor, precedentsFor } from "../src/workspace/relative";
import { asSent, memoFacts } from "../src/workspace/memoFacts";
import { MemoSchema, MemoRequestSchema, type Fact, type Memo } from "../src/ai/memo";
import { checkMemo, memoCitations, memoSegments, memoText } from "../src/ai/memoText";
import { specFor } from "../src/workspace/kinds";
import { perShare, setDisplayCurrency } from "../src/workspace/format";
import { digestOf, evidenceKey, reviewKey, modelBrief, specialistBrief, type PublishedBrief, type SavedBrief } from "../src/workspace/brief";
import analyst from "../src/ai/saved/analyst.json";

async function run() {
  const source = resolveDataSources({ DATA_MODE: "demo" });
  const archive: Record<string, PublishedBrief> = {};
  const drafts: Record<string, SavedBrief> = analyst;
  const file = "src/data/briefs.json";
  const errors = [];
  const headlines = new Set<string>();
  const summaries = new Set<string>();
  let authored = 0, operating = 0, figures = 0, words = 0, citations = 0;
  for (const { ticker } of UNIVERSE.entries) {
    const w = await loadCompany(ticker, source);
    if (!w.ok) {
      if (w.failure.kind !== "not-saved") errors.push([ticker, w.failure.kind]);
      continue;
    }
    const { company, quote } = w.data;
    setDisplayCurrency(company.currency);
    let facts: Fact[];
    let memo: Memo;
    if (w.kind === "operating") {
      operating++;
      const { defaults: inputs, notes, lens, peerSeed } = w.data;
      const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
      const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
      const price = quote?.price ?? null;
      const subject = { ...peerFigures(f, company.identity.name, income ? periodLabel(income) : "Latest", price), ticker, sources: peerSources(company, f, price) };
      const args = { company, quote, inputs, notes, lens, subject, results: evaluate(f, quote, inputs),
        comps: compsFor(subject, inputs, peerSeed ?? {}), precedents: precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash) };
      facts = asSent(memoFacts(args));
      memo = modelBrief(args);
    } else {
      const spec = specFor(w.kind);
      const result = spec.evaluate(company, quote, w.data.defaults.settings, w.data.context);
      facts = spec.memoFacts(result, company, quote);
      if (w.kind === "reit") facts = facts.filter(f => f.label !== "Method");
      memo = specialistBrief(w.kind, spec.headline(result), quote?.price ?? null, facts);
    }
    const key = w.kind === "operating" ? ticker : JSON.stringify([ticker, quote?.price, quote?.asOf]);
    const digest = await digestOf(evidenceKey(key, facts));
    const draft = drafts[ticker];
    const asOf = quote?.asOf;
    if (!asOf) { errors.push([ticker, "quote date missing"]); continue; }
    const req = { company: company.identity.name, ticker, asOf, facts };
    if (w.kind === "operating" && !MemoRequestSchema.safeParse(req).success) errors.push([ticker, "request invalid"]);
    if (draft && draft.digest !== digest) console.warn(ticker, "Evidence changed. Falling back to the model brief.");
    const saved = draft?.digest === digest ? draft : { digest, savedOn: asOf, model: null, memo };
    if (saved.model) {
      authored++;
      const { headline, summary, sections, caveats } = saved.memo;
      if (headlines.has(headline) || summaries.has(summary)) errors.push([ticker, "Duplicated analysis"]);
      headlines.add(headline);
      summaries.add(summary);
      if (!headline.trim() || !summary.trim() || sections.length < 2 || !caveats.length ||
          sections.some(s => !s.heading.trim() || !s.paragraphs.length || s.paragraphs.some(p => !p.trim())) ||
          caveats.some(c => !c.trim())) errors.push([ticker, "Incomplete memo"]);
      if (!saved.reviewedBy || !saved.reviewDigest || saved.reviewDigest !== await digestOf(reviewKey(ticker, saved))) {
        errors.push([ticker, "Missing review or changes since review"]);
      }
    }
    if (process.argv.includes("--evidence")) console.log(JSON.stringify({ ...req, digest, kind: w.kind, close: perShare(quote.price), facts: facts.map(({label, value}) => ({label, value})) }));
    for (const candidate of new Set([memo, saved.memo])) {
      MemoSchema.parse(candidate);
      const evidence = w.kind === "operating" ? req : { ...req, facts: [...facts, { label: "Share price", value: perShare(quote.price) }] };
      const check = checkMemo(candidate, evidence);
      if (check.unsupported.length) errors.push([ticker, check.unsupported]);
      if (candidate === saved.memo) {
        const text = memoText(candidate);
        figures += check.figures;
        words += text.trim().split(/\s+/).length;
        citations += memoCitations(memoSegments(text, evidence)).length;
      }
    }
    archive[ticker] = saved.model && saved.reviewDigest ? { digest, reviewDigest: saved.reviewDigest } : saved;
  }
  const count = Object.keys(archive).length;
  console.error({ count, operating, authored, figures, citations, meanWords: count ? Math.round(words / count) : null, failures: errors.length }, errors.slice(0,12));
  if (process.argv.includes("--require-reviewed") && (count !== authored || authored !== Object.keys(drafts).length)) {
    throw new Error("The reviewed draft set must exactly match the published universe");
  }
  if (errors.length || !count) throw new Error("Invalid memo evidence");
  const output = JSON.stringify(archive, null, 2) + "\n";
  if (process.argv.includes("--write")) writeFileSync(file, output);
  else if (!process.argv.includes("--evidence") && readFileSync(file, "utf8") !== output) throw new Error("Stale memo archive. Review changes and run npm run memos:refresh.");
}
void run();
