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
import { digestOf, evidenceKey, specialistEvidence, unsupportedDates, validBriefQuote, reviewKey, modelBrief, specialistBrief, type PublishedBrief, type SavedBrief } from "../src/workspace/brief";
import { headlineOn } from "../src/workspace/headlineBand";
import { transactionNote } from "../src/data/universe/transactionNotes";
import { carriedFrom, filingHold, latestPeriodic, savedRegisterDate, withheldCarry } from "../src/data/universe/filingHolds";
import { reviewChanges } from "./universe/briefReview";
import { readArchive, verifyResearch } from "../src/workspace/research";
import { createHash } from "node:crypto";
import { STALE_TEXT, cents, correction, hasWithdrawal, memoAnchor, staleReasons, storedEvidence, withdrawal, type DatedPin, type MemoBasis, type MemoNow, type StaleReason } from "../src/workspace/datedMemo";
import { MEMO_BASIS, readMemoBasis, type MemoBasisFile } from "../src/workspace/memoBasis";
import { HISTORICAL_MEMOS, readMemoSet, REWRITTEN_MEMOS } from "../src/workspace/memoSet";
import { workspaceEvidence, type MemoEvidence } from "../src/workspace/memoRelations";
import type { MemoWorkspace } from "../src/workspace/memoAtoms";
import { marksIn, SLOT, slotFigures, slotMemoProblem, type SlotRecord } from "../src/workspace/slotMemo";
import { unread } from "./memos/allowed.mjs";
import { evidenceDigest, renderKeyed, slotView } from "./memos/slots";

// Reviewed memos (the Dec 8 drafts stay with the historical research). Each binds the exact evidence key it was written
// from: the fixed Dec 11 set, with each memo the memo lane (scripts/memos) rewrote in place of its issuer's record
// (src/workspace/memoSet.ts). A rewritten memo carries its own basis, recorded while it was pinned on exactly its
// evidence; the rest of the set reads theirs from the checksummed basis file.
const memoSet = readMemoSet();
const current: Record<string, SavedBrief & { evidence?: string; basis?: MemoBasis }> = memoSet.memos;
// --basis records what each memo was written on (src/workspace/memoBasis.ts), only while every memo is pinned.
// --stale prints the dated memos a rule has withdrawn, with the reasons, as JSON for the memo-rewrite lane, and for
// each one not held, the evidence a new memo would be written and pinned on (`rewrite`).
const basisMode = process.argv.includes("--basis");
const staleMode = process.argv.includes("--stale");

/**
 * Whether a saved slot memo still reads as it was reviewed on the model as it is now: every figure and every sentence code
 * prints is the same. Its evidence holds figures the memo facts do not, so the digest of those facts alone cannot say.
 */
function stillReads(memo: Memo, slots: SlotRecord, kind: string, data: MemoWorkspace | null): boolean {
  const now = workspaceEvidence(kind, data);
  if (!now.ok) return false;
  const digest = evidenceDigest(now);
  if (slots.keyed.evidence === digest) return true;
  try {
    return JSON.stringify(renderKeyed({ ...slots.keyed, evidence: digest }, now)) === JSON.stringify(memo) && JSON.stringify(slotFigures(slots.text, slotView(now))) === JSON.stringify(slots.figures);
  } catch {
    return false;
  }
}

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
    // A slot memo is its writer's own text, or a person has read and cleared exactly the text it is.
    const problem = draft.slots ? unread({ memo: draft.memo, slots: draft.slots }) : null;
    if (problem) errors.push([ticker, `Saved memo cannot be published: ${problem}`]);
  }
  const published = new Set(UNIVERSE.entries.filter(hasSnapshot).map(e => e.ticker));
  for (const ticker of Object.keys(drafts)) if (!published.has(ticker)) errors.push([ticker, "Saved memo for an unpublished issuer"]);
  const file = "src/data/briefs.json";
  // The index as last published: a withdrawal it records carries forward (withdrawal() in src/workspace/datedMemo.ts).
  // A refresh stages on the published tree, so this is the prior release; a check reads the file it checks, unchanged.
  const previous: Record<string, PublishedBrief> = JSON.parse(readFileSync(file, "utf8"));
  const recorded: MemoBasisFile | null = basisMode ? null : readMemoBasis();
  if (recorded && recorded.memos !== HISTORICAL_MEMOS) errors.push(["*", "Memo basis belongs to another memo set"]);
  const basis: Record<string, MemoBasis> = {};
  const staleReport: Record<string, { since: string; reasons: StaleReason[] }> = {};
  // For the memo lane: exactly what a new memo for a withdrawn, unheld issuer is written from and pinned on.
  const rewrite: Record<string, { kind: string; company: string; ticker: string; asOf: string; facts: { label: string; value: string }[];
    evidence: string; digest: string; basis: MemoBasis;
    /** What a slot memo is written from. Null, with the reason, for a company that gets none. */
    slots: MemoEvidence | null; deferred?: string }> = {};
  const datedShown: string[] = [];
  // Reviewed memos not attached because their ticker now names another issuer (a different CIK).
  const unbound: string[] = [];
  let reviewedClose: string | null = null;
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
    const { company } = w.data;
    const hold = filingHold(ticker);
    // A carry without published values has no quote. Date the hold by its register and
    // keep the unpublished close out of the evidence, digest and withdrawal comparison.
    const quote = w.data.quote;
    if ((quote ? quote.manual || !validBriefQuote(ticker, quote) : !withheldCarry(hold)) || company.identity.ticker !== ticker) {
      errors.push([ticker, "Invalid quote or issuer"]);
      continue;
    }
    setDisplayCurrency(company.currency);
    const held = hold !== undefined;
    const price = quote?.price ?? null;
    const asOf = quote?.asOf ?? savedRegisterDate();
    let method: string;
    let headline: number | null;
    let facts: Fact[];
    let memo: Memo;
    // The figures the dated-memo rules read (src/workspace/datedMemo.ts): the price's range, and the multiple it is on.
    let range: readonly [number, number] | null;
    let multiple: MemoBasis["multiple"] = null;
    if (w.kind === "operating") {
      operating++;
      const { defaults: inputs, notes, lens, peerSeed } = w.data;
      const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
      const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
      const subject = { ...peerFigures(f, company.identity.name, income ? periodLabel(income) : "Latest", price), ticker, sources: peerSources(company, f, price) };
      const args = { company, quote, inputs, notes, lens, subject, results: evaluate(f, quote, inputs),
        comps: compsFor(subject, inputs, peerSeed ?? {}), precedents: precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash) };
      facts = memoFacts(args);
      const { headline: choice } = headlineOn(lens, {
        financials: f, results: args.results, comps: args.comps, subject, price, investmentsAsCash: inputs.investmentsAsCash,
      });
      headline = choice.value;
      method = choice.lead === "comps" ? choice.multiple : choice.lead;
      multiple = choice.multiple;
      const peer = args.comps.result.implied.find(r => r.kind === choice.multiple);
      range = !held && peer && peer.low.perShare !== null && peer.high.perShare !== null ? [peer.low.perShare, peer.high.perShare] : null;
      memo = modelBrief(args);
    } else {
      const spec = specFor(w.kind);
      const result = spec.evaluate(company, quote, w.data.defaults.settings, w.data.context);
      // A held specialist's evidence is the hold, never this week's model values (the operating facts withhold them).
      facts = specialistEvidence(spec.memoFacts(result, company, quote), w.data.filingHold);
      if (w.kind === "reit") facts = facts.filter(f => f.label !== "Method");
      const choice = spec.headline(result);
      method = choice.method;
      // A held specialist states no current value (the operating lens is withheld by loadCompany already).
      headline = w.data.filingHold ? null : choice.perShare;
      range = !w.data.filingHold && choice.low != null && choice.high != null ? [choice.low, choice.high] : null;
      memo = specialistBrief(w.kind, choice, price, facts, w.data.filingHold);
    }
    const key = w.kind === "operating" ? ticker : JSON.stringify([ticker, price, asOf]);
    const digest = await digestOf(evidenceKey(key, facts));
    const req = { company: company.identity.name, ticker, asOf, facts };
    const evidence = w.kind === "operating" || !quote ? req : { ...req, facts: [...facts, {
      group: longDate(asOf), label: "Share price", value: perShare(quote.price),
      source: { kind: "market", source: quote.source, asOf },
    }] };
    if (!MemoRequestSchema.safeParse(evidence).success) errors.push([ticker, "Invalid evidence"]);
    const prior = research.get(ticker);
    const reasons: string[] = [];
    if (!prior || prior.cik !== company.identity.cik) reasons.push("new issuer");
    else {
      reasons.push(...reviewChanges(prior, { price, headline, transaction: transactionNote(company, asOf) }));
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
    const before = previous[ticker];
    const priorPin = before && "memo" in before ? before.dated : undefined;
    const review = drafts[ticker];
    // A memo a later check found wrong (CORRECTIONS in datedMemo.ts) is never current: it is dated, and withdrawn below.
    const corrected = review ? correction(ticker, review.reviewDigest) : undefined;
    // A slot memo whose own figures have moved while the memo facts have not is dated, as any other the model left behind.
    const moved = !!review?.slots && review.digest === digest && !stillReads(review.memo, review.slots, w.kind, w.kind === "operating" ? w.data : null);
    const draft = !held && !corrected && !moved && review?.digest === digest && !hasWithdrawal(priorPin, review) ? review : undefined;
    if (moved) reasons.push("memo figures");
    if (held) reasons.push("filing hold");
    if (!draft && reasons.length) reviewQueue[ticker] = reasons;
    // Dated research. A memo pinned on this evidence fixes its basis, which must agree with the model it was reviewed
    // on. A memo the evidence has moved away from keeps its own evidence and close: it stays, dated, unless a rule
    // withdraws it (src/workspace/datedMemo.ts). Neither changes the memo or what the page shows as current.
    const report = latestPeriodic(company.filings, company.identity.cik);
    const now: MemoNow = {
      asOf, price, headline, range, method, multiple, held,
      report: report ? { form: report.form, accession: report.accession, filed: report.filed } : null,
      transaction: transactionNote(company, asOf) ?? null,
    };
    let dated: DatedPin | undefined;
    // The basis a memo reviewed on exactly this evidence has: computed from the model, never read back.
    const basisNow: MemoBasis = { digest, cik: company.identity.cik, company: company.identity.name, kind: w.kind, method, multiple, report: now.report, transaction: now.transaction };
    if (review) {
      const stored = storedEvidence(review.evidence ?? "");
      // A rewritten memo's own basis, else the set's checksummed one: once dated, nothing can recompute it.
      const kept: MemoBasis | undefined = review.basis ?? recorded?.issuers[ticker];
      const fixed: MemoBasis | undefined = draft ? basisNow : kept;
      const anchor = stored && fixed ? memoAnchor(stored, fixed) : null;
      if (!stored || stored.ticker !== ticker || !fixed || fixed.digest !== review.digest || !anchor) {
        errors.push([ticker, "Reviewed memo has no readable basis or dated evidence"]);
      } else if (!draft && fixed.cik !== company.identity.cik) {
        // The ticker now names another issuer: the memo was about the company it was reviewed on, so it is not attached
        // here at all, dated or withdrawn. The review queue already records the new issuer.
        unbound.push(ticker);
      } else if (draft) {
        basis[ticker] = fixed;
        if (basisMode) {
          reviewedClose ??= anchor.asOf;
          if (anchor.asOf !== reviewedClose) errors.push([ticker, "Reviewed memos were written on different closes"]);
        }
        // The basis names the figures the rules compare; they must be the model's own, as the memo was written with them.
        const shown = (value: number | null) => (value === null ? null : cents(perShare(value)));
        if (anchor.asOf !== asOf || anchor.price !== shown(price) || anchor.headline !== shown(headline) ||
            (anchor.range !== null && (range === null || anchor.range[0] !== shown(range[0]) || anchor.range[1] !== shown(range[1])))) {
          errors.push([ticker, "Memo anchor differs from the model it was reviewed on"]);
        }
        if ((review.basis || recorded) && JSON.stringify(kept) !== JSON.stringify(fixed)) {
          errors.push([ticker, "Memo basis differs from the model it was reviewed on"]);
        }
      } else {
        // Still exactly the memo that was reviewed, and every figure and date in it found in its own stored evidence.
        // Against the issuer's name at the memo's close, as it was written: a later rename does not unsettle a figure.
        const evidenceOf = { company: fixed.company, asOf: stored.asOf, facts: stored.facts };
        const text = memoText(review.memo);
        if (!review.model || !review.reviewedBy || !review.reviewDigest || review.reviewDigest !== await digestOf(reviewKey(ticker, review)) ||
            (review.slots ? slotMemoProblem(review.memo, review.slots)
              : memoSegments(text, evidenceOf).some(s => s.kind === "figure" && s.fact === null) || unsupportedDates(text, evidenceOf).length)) {
          errors.push([ticker, "Dated memo does not verify against its stored evidence"]);
        } else {
          const found = [...(corrected ? [corrected] : []), ...staleReasons(fixed, anchor, now)];
          // A carried issuer's close is its last good release's, earlier than this release: its memo is withdrawn at
          // this release, the register's date, and a later run reads the withdrawal on the same date (datedMemo.ts).
          const withdrawn = withdrawal(priorPin,
            { digest: review.digest, reviewDigest: review.reviewDigest }, found.map(r => r.code), carriedFrom(hold) ? savedRegisterDate() : asOf);
          if (withdrawn === null) errors.push([ticker, "The published withdrawal of this memo cannot be read"]);
          dated = { digest: review.digest, reviewDigest: review.reviewDigest, asOf: anchor.asOf, cik: fixed.cik, company: fixed.company, ...(withdrawn ?? {}) };
          if (withdrawn) {
            // This week's reasons with their figures; any still carried from an earlier week are named as such.
            const carried = withdrawn.stale.filter(code => !found.some(r => r.code === code))
              .map(code => ({ code, detail: `Carried from the withdrawal at the ${withdrawn.withdrawn} close (${STALE_TEXT[code]}) until a new memo is reviewed` }));
            staleReport[ticker] = { since: withdrawn.withdrawn, reasons: [...found, ...carried] };
            // A held issuer keeps no reviewed memo at all, so none is written for it until the hold clears.
            const given = !held && staleMode ? workspaceEvidence(w.kind, w.kind === "operating" ? w.data : null) : null;
            if (!held) rewrite[ticker] = { kind: w.kind, company: req.company, ticker, asOf, facts: evidence.facts.map(({ label, value }) => ({ label, value })),
              evidence: evidenceKey(key, facts), digest, basis: basisNow, slots: given?.ok ? given : null, ...(given && !given.ok ? { deferred: given.refused.reason } : {}) };
          } else datedShown.push(ticker);
        }
      }
    }
    const saved = draft ?? {
      digest, savedOn: asOf, model: null, memo, ...(reasons.length ? { reviewReasons: reasons } : {}), ...(dated ? { dated } : {}),
    };
    if (saved.model) {
      authored++;
      const { headline, summary, sections, caveats } = saved.memo;
      if (headlines.has(headline) || summaries.has(summary)) errors.push([ticker, "Duplicated analysis"]);
      headlines.add(headline);
      summaries.add(summary);
      if (!headline.trim() || !summary.trim() || sections.length < 2 || (!caveats.length && !saved.slots) ||
          sections.some(s => !s.heading.trim() || !s.paragraphs.length || s.paragraphs.some(p => !p.trim())) ||
          caveats.some(c => !c.trim())) errors.push([ticker, "Incomplete memo"]);
      if (!saved.reviewedBy || !saved.reviewDigest || saved.reviewDigest !== await digestOf(reviewKey(ticker, saved))) {
        errors.push([ticker, "Missing review or changes since review"]);
      }
    }
    if (process.argv.includes("--evidence")) console.log(JSON.stringify({ ...req, digest, kind: w.kind, close: quote ? perShare(quote.price) : null, facts: facts.map(({label, value}) => ({label, value})) }));
    for (const candidate of new Set([memo, saved.memo])) {
      MemoSchema.parse(candidate);
      const slots = candidate === saved.memo && saved.model ? saved.slots : undefined;
      if (slots) {
        // Code wrote its figures in, each with its source: they are checked as that, not looked up in the prose.
        const problem = slotMemoProblem(candidate, slots);
        if (problem) errors.push([ticker, `Slot memo: ${problem}`]);
        const text = memoText(candidate);
        figures += [...memoText(slots.text).matchAll(SLOT)].length;
        words += text.trim().split(/\s+/).length;
        citations += marksIn(slots.text).length;
        continue;
      }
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
    count, operating, authored, local: count - authored, dated: datedShown.length, stale: Object.keys(staleReport).length, unbound: unbound.length,
    figures, citations, meanWords: count ? Math.round(words / count) : null, failures: errors.length,
  }, errors.slice(0,12));
  if (process.argv.includes("--require-reviewed") && (count !== authored || authored !== Object.keys(drafts).length)) {
    throw new Error("The reviewed draft set must exactly match the published universe");
  }
  if (errors.length || !count) throw new Error("Invalid memo evidence");
  if (basisMode) {
    // Only on exactly the evidence every memo was reviewed on: afterwards nothing can recompute it. The basis file is the
    // historical set's; a rewritten memo records its own.
    if (Object.keys(memoSet.rewritten).length) throw new Error(`The basis file belongs to ${HISTORICAL_MEMOS}; rewritten memos carry their own`);
    if (Object.keys(basis).length !== Object.keys(drafts).length || !reviewedClose) throw new Error("Every reviewed memo must be pinned to record its basis");
    const text = JSON.stringify({ schema: 1, memos: HISTORICAL_MEMOS, asOf: reviewedClose, issuers: basis } satisfies MemoBasisFile, null, 2) + "\n";
    writeFileSync(MEMO_BASIS, text);
    console.error("Wrote " + MEMO_BASIS + " sha256 " + createHash("sha256").update(text).digest("hex"));
    return;
  }
  const output = JSON.stringify(archive, null, 2) + "\n";
  if (process.argv.includes("--write")) writeFileSync(file, output);
  else if (!process.argv.includes("--evidence") && readFileSync(file, "utf8") !== output) throw new Error("Stale memo archive. Review changes and run npm run memos:refresh.");
  // For the memo-rewrite lane: every dated memo a rule withdrew, and why, with the figures on both sides.
  if (staleMode) console.log(JSON.stringify({ memos: HISTORICAL_MEMOS, rewritten: REWRITTEN_MEMOS, reviewedClose: recorded?.asOf ?? null,
    dated: datedShown, stale: staleReport, unbound, rewrite }));
}
void run();
