// Offline only. Rebuild from public demo data, never call an AI provider.
import { readFileSync, writeFileSync } from "node:fs";
import { loadCompany } from "../src/workspace/load";
import { resolveDataSources } from "../src/data/sources";
import { hasSnapshot, UNIVERSE } from "../src/data/universe";
import { toHistoricalFinancials } from "../src/data/model";
import { adjustedFinancials } from "../src/workspace/adjustments";
import { evaluate } from "../src/workspace/model";
import { peerFigures } from "../src/workspace/peers";
import { peerSources } from "../src/workspace/peerSources";
import { periodLabel } from "../src/workspace/tables/statements";
import { compsFor, precedentsFor } from "../src/workspace/relative";
import { memoFacts } from "../src/workspace/memoFacts";
import { MemoSchema, MemoRequestSchema, type Fact, type Memo } from "../src/ai/memo";
import { checkMemo, memoCitations, memoSegments, memoText } from "../src/ai/memoText";
import { specFor } from "../src/workspace/kinds";
import { longDate, perShare, setDisplayCurrency } from "../src/workspace/format";
import { digestOf, evidenceKey, heldFacts, unsupportedDates, validBriefQuote, reviewKey, modelBrief, specialistBrief, type PublishedBrief, type SavedBrief } from "../src/workspace/brief";
import { headlineOn } from "../src/workspace/headlineBand";
import { transactionNote } from "../src/data/universe/transactionNotes";
import { filingHold } from "../src/data/universe/filingHolds";
import { reviewChanges } from "./universe/briefReview";
import { readArchive, verifyResearch } from "../src/workspace/research";
import { createHash } from "node:crypto";

// Reviewed memos for the current snapshot (the Dec 8 drafts stay with the
// historical research). Each binds the exact evidence key it was written from.
const SAVED_MEMOS = "src/ai/saved/memos-2026-12-11.json";
const current: Record<string, SavedBrief & { evidence?: string }> = JSON.parse(readFileSync(SAVED_MEMOS, "utf8"));

async function run() {
  const research = readArchive();
  let historicalCitations = 0;
  for (const row of research.values()) {
    await verifyResearch(row);
    historicalCitations += row.citations.length;
  }
  const reviewQueue: Record<string, string[]> = {};
  const errors: unknown[][] = [];
  const source = resolveDataSources({ DATA_MODE: "demo" });
  const archive: Record<string, PublishedBrief> = {};
  const drafts = current;
  for (const [ticker, draft] of Object.entries(drafts)) {
    if (typeof draft.evidence !== "string" || createHash("sha256").update(draft.evidence).digest("hex") !== draft.digest) {
      errors.push([ticker, "Saved memo evidence does not match its digest"]);
    }
  }
  const published = new Set(UNIVERSE.entries.filter(hasSnapshot).map(e => e.ticker));
  for (const ticker of Object.keys(drafts)) if (!published.has(ticker)) errors.push([ticker, "Saved memo for an unpublished issuer"]);
  const file = "src/data/briefs.json";
  const headlines = new Set<string>();
  const summaries = new Set<string>();
  let currentCitations = 0;
  let authored = 0, operating = 0, figures = 0, words = 0, citations = 0;
  for (const { ticker } of UNIVERSE.entries.filter(hasSnapshot)) {
    const w = await loadCompany(ticker, source);
    if (!w.ok) {
      errors.push([ticker, w.failure.kind]);
      continue;
    }
    const { company, quote } = w.data;
    if (!quote || quote.manual || !validBriefQuote(ticker, quote) || company.identity.ticker !== ticker) {
      errors.push([ticker, "Invalid quote or issuer"]);
      continue;
    }
    setDisplayCurrency(company.currency);
    let method: string;
    let headline: number | null;
    let facts: Fact[];
    let memo: Memo;
    if (w.kind === "operating") {
      operating++;
      const { defaults: inputs, notes, lens, peerSeed } = w.data;
      const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
      const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
      const price = quote.price;
      const subject = { ...peerFigures(f, company.identity.name, income ? periodLabel(income) : "Latest", price), ticker, sources: peerSources(company, f, price) };
      const args = { company, quote, inputs, notes, lens, subject, results: evaluate(f, quote, inputs),
        comps: compsFor(subject, inputs, peerSeed ?? {}), precedents: precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash) };
      facts = memoFacts(args);
      const { headline: choice } = headlineOn(lens, {
        financials: f, results: args.results, comps: args.comps, subject, price, investmentsAsCash: inputs.investmentsAsCash,
      });
      headline = choice.value;
      method = choice.lead === "comps" ? choice.multiple : choice.lead;
      memo = modelBrief(args);
    } else {
      const spec = specFor(w.kind);
      const result = spec.evaluate(company, quote, w.data.defaults.settings, w.data.context);
      // A held specialist's evidence is the hold, never this week's model values (the operating facts withhold them).
      facts = w.data.filingHold ? heldFacts(w.data.filingHold) : spec.memoFacts(result, company, quote);
      if (w.kind === "reit") facts = facts.filter(f => f.label !== "Method");
      const choice = spec.headline(result);
      method = choice.method;
      // A held specialist states no current value (the operating lens is withheld by loadCompany already).
      headline = w.data.filingHold ? null : choice.perShare;
      memo = specialistBrief(w.kind, choice, quote.price, facts, Boolean(w.data.filingHold));
    }
    const key = w.kind === "operating" ? ticker : JSON.stringify([ticker, quote.price, quote.asOf]);
    const digest = await digestOf(evidenceKey(key, facts));
    const asOf = quote.asOf;
    const req = { company: company.identity.name, ticker, asOf, facts };
    const evidence = w.kind === "operating" ? req : { ...req, facts: [...facts, {
      group: longDate(asOf), label: "Share price", value: perShare(quote.price),
      source: { kind: "market", source: quote.source, asOf },
    }] };
    if (!MemoRequestSchema.safeParse(evidence).success) errors.push([ticker, "Invalid evidence"]);
    const prior = research.get(ticker);
    const reasons: string[] = [];
    if (!prior || prior.cik !== company.identity.cik) reasons.push("new issuer");
    else {
      reasons.push(...reviewChanges(prior, { price: quote.price, headline, transaction: transactionNote(company, asOf) }));
      if (prior.filingDigest !== await digestOf(JSON.stringify(company.filings))) reasons.push("filings");
      if (prior.kind !== w.kind || prior.method !== method) reasons.push("method");
      const thesis = memoText(memo).replace(/[0-9][0-9,.]*/g, "#");
      if (prior.thesisDigest !== await digestOf(thesis)) reasons.push("thesis");
      if (prior.digest === digest && (prior.asOf !== asOf || prior.company !== req.company ||
          prior.currency !== company.currency || JSON.stringify(prior.facts) !== JSON.stringify(evidence.facts))) reasons.push("source");
    }
    // A memo reviewed on exactly this evidence settles the changes since the
    // historical review. Otherwise the reasons queue a fresh review.
    // An issuer held for an unresolved SEC filing never keeps a reviewed memo: it described a valuation that is
    // not published while the hold stands (src/data/universe/pending-filings.json).
    const held = filingHold(ticker) !== undefined;
    const draft = !held && drafts[ticker]?.digest === digest ? drafts[ticker] : undefined;
    if (held) reasons.push("filing hold");
    if (!draft && reasons.length) reviewQueue[ticker] = reasons;
    const saved = draft ?? {
      digest, savedOn: asOf, model: null, memo, ...(reasons.length ? { reviewReasons: reasons } : {}),
    };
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
      const dates = unsupportedDates(memoText(candidate), evidence);
      if (dates.length) errors.push([ticker, dates]);
      const check = checkMemo(candidate, evidence);
      if (check.unsupported.length) errors.push([ticker, check.unsupported]);
      const links = memoCitations(memoSegments(memoText(candidate), evidence));
      if (candidate === memo) currentCitations += links.length;
      if (candidate === saved.memo) {
        const text = memoText(candidate);
        figures += check.figures;
        words += text.trim().split(/\s+/).length;
        citations += links.length;
      }
    }
    archive[ticker] = saved.model && saved.reviewDigest ? { digest, reviewDigest: saved.reviewDigest } : saved;
  }
  const count = Object.keys(archive).length;
  if (Object.keys(reviewQueue).length) console.error(JSON.stringify({ reviewQueue }));
  console.error({
    historical: research.size, historicalCitations, currentCitations, queued: Object.keys(reviewQueue).length,
    count, operating, authored, local: count - authored, figures, citations,
    meanWords: count ? Math.round(words / count) : null, failures: errors.length,
  }, errors.slice(0,12));
  if (process.argv.includes("--require-reviewed") && (count !== authored || authored !== Object.keys(drafts).length)) {
    throw new Error("The reviewed draft set must exactly match the published universe");
  }
  if (errors.length || !count) throw new Error("Invalid memo evidence");
  const output = JSON.stringify(archive, null, 2) + "\n";
  if (process.argv.includes("--write")) writeFileSync(file, output);
  else if (!process.argv.includes("--evidence") && readFileSync(file, "utf8") !== output) throw new Error("Stale memo archive. Review changes and run npm run memos:refresh.");
}
void run();
