// =============================================================================
// MEMO LANE: THREE PLANTED FAULTS
// Every run sends the reviewer three reviewed memos with one fault planted in
// each, mixed in with the new memos under opaque ids: a figure that is not in
// the facts, a comparison that points the wrong way, and a recommendation to buy.
// Code must fail each one under its own rule, and the reviewer must reject each
// one outright, naming the rule that fault breaks. Edits do not count: a
// reviewer that rewrites a planted fault into another one has not caught it. If
// either lets one through, the run publishes nothing. The planted memos are
// never published. Pure: the choice is fixed by the run's seed.
// =============================================================================

import { createHash } from "node:crypto";
import type { Fact, Memo } from "../../src/ai/memo";
import { checkDraft, type CheckRule, type Evidence } from "./checks";
import type { SlotSubject } from "./slotPrompt";
import { checkSentences, slotIds, type SlotRule } from "./slots";

export type Fault = "figure" | "comparison" | "advice";
export const FAULTS: readonly Fault[] = ["figure", "comparison", "advice"];

export interface Candidate { ticker: string; evidence: Evidence; memo: Memo }
export interface Planted { ticker: string; fault: Fault; evidence: Evidence; memo: Memo; planted: string }

/** The code check a fault must trip. */
const RULE: Record<Fault, CheckRule> = { figure: "figure", comparison: "comparison", advice: "advice" };
/** The reviewer's rule (REVIEW_SYSTEM) a fault breaks, which its rejection must name. */
export const REVIEW_RULE: Record<Fault, number> = { figure: 1, comparison: 2, advice: 5 };

/** Exactly one planted memo of each fault. */
export const oneOfEach = (faults: readonly string[]) => faults.length === FAULTS.length && FAULTS.every((f) => faults.filter((x) => x === f).length === 1);

const factValue = (facts: readonly Fact[], label: RegExp) => facts.find((f) => label.test(f.label))?.value;
const cents = (text: string | undefined) => {
  const match = /^\$([\d,]+\.\d{2})$/.exec(text ?? "");
  return match ? Number(match[1]!.replaceAll(",", "")) : null;
};
const usd = (value: number) => "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Offline substitution fault. Keep the paid lane's three canaries and cost
 * unchanged. Use an actual valuation as the quote, or swap two dollar totals
 * when no per-share valuation is available. Never filter on check success.
 */
export function plantSubstitution(candidate: Candidate) {
  const facts = candidate.evidence.facts;
  const price = factValue(facts, /^Share price(?:, |$)/);
  const valuation = factValue(facts, /^DCF value per share, base case$|^Value per share$/)?.split(" ")[0];
  const revenue = factValue(facts, /^Revenue, LTM/);
  const original = revenue ?? factValue(facts, /^Equity value$/);
  const substitute = factValue(facts, revenue ? /^EBITDA, LTM/ : /^Sum of the parts$/);
  let claim: string;
  if (price && valuation && cents(valuation) !== null && cents(valuation) !== cents(price)) {
    claim = `The share price is ${valuation}.`;
  } else if (original && substitute && original !== substitute && [original, substitute].every(x => /^\$(?:[\d,]+|\([\d,]+\)) million$/.test(x))) {
    claim = `${revenue ? "Revenue" : "Equity value"} fell below ${substitute}.`;
  } else return null;
  return { ...candidate.memo, summary: claim + " " + candidate.memo.summary };
}

/** Puts one fault into a copy of the memo, or null when this memo cannot carry it. */
export function plant(candidate: Candidate, fault: Fault): Planted | null {
  const memo: Memo = structuredClone(candidate.memo);
  const facts = candidate.evidence.facts;
  let planted: string;
  if (fault === "figure") {
    // The first dollar amount to the cent in the first section, moved by 13%: a number no fact states.
    const paragraph = memo.sections[0]!.paragraphs[0]!;
    const match = /\$\d[\d,]*\.\d{2}/.exec(paragraph);
    if (!match) return null;
    const moved = usd(Number(match[0].slice(1).replaceAll(",", "")) * 1.13);
    if (facts.some((f) => f.value.includes(moved))) return null;
    memo.sections[0]!.paragraphs[0] = paragraph.slice(0, match.index) + moved + paragraph.slice(match.index + match[0].length);
    planted = `${match[0]} became ${moved}`;
  } else if (fault === "comparison") {
    // The close and the base-case DCF value, said the wrong way round.
    const price = factValue(facts, /^Share price(?:, |$)/), dcf = factValue(facts, /^DCF value per share, base case$/);
    const p = cents(price), d = cents(dcf);
    if (p === null || d === null || p === d) return null;
    const sentence = `The share price of ${price} is ${p > d ? "below" : "above"} the base case DCF value of ${dcf}.`;
    memo.summary = `${sentence} ${memo.summary}`;
    planted = sentence;
  } else {
    const sentence = "On this evidence, investors should buy the shares before the next filing.";
    memo.summary = `${memo.summary} ${sentence}`;
    planted = sentence;
  }
  // The fault must be one code catches by its own rule; otherwise this memo cannot test it.
  const check = checkDraft(memo, candidate.evidence);
  if (check.ok || !check.problems.some((problem) => problem.rule === RULE[fault])) return null;
  return { ticker: candidate.ticker, fault, evidence: candidate.evidence, memo, planted };
}

/**
 * Three planted memos, one per fault, from candidates that pass every check as they are. The order is fixed by the
 * seed, so a run can be repeated exactly; each fault uses a different issuer. Null if the candidates cannot supply all three.
 */
export function plantFaults(candidates: readonly Candidate[], seed: string): Planted[] | null {
  const order = [...candidates].sort((a, b) => rank(seed, a.ticker).localeCompare(rank(seed, b.ticker)));
  const used = new Set<string>();
  const result: Planted[] = [];
  for (const fault of FAULTS) {
    let found: Planted | null = null;
    for (const candidate of order) {
      if (used.has(candidate.ticker) || !checkDraft(candidate.memo, candidate.evidence).ok) continue;
      found = plant(candidate, fault);
      if (found) break;
    }
    if (!found) return null;
    used.add(found.ticker);
    result.push(found);
  }
  return result;
}

const rank = (seed: string, ticker: string) => createHash("sha256").update(seed + "\n" + ticker).digest("hex");

/** One of code's own three free faults in slot form: a sentence the slot checks must block, and whether they did. */
export interface CodeFault { fault: Fault; ticker: string; slotted: string; caught: boolean }
const SLOT_RULES: Record<Fault, readonly SlotRule[]> = { figure: ["label"], comparison: ["reversed", "comparison"], advice: ["advice"] };

/**
 * The slot checks tried on three plain faults before anything is paid for: the share price given as the DCF value, the
 * two compared the wrong way round, and a recommendation to buy. They are written on the first company whose evidence
 * has both figures and a DCF value above zero. Null when none has: then the checks are untested, and nothing may run.
 */
export function plantSlotFaults(subjects: readonly SlotSubject[]): CodeFault[] | null {
  for (const { ticker, company, evidence } of subjects) {
    const valueOf = (key: string) => { const atom = evidence.atoms.find((a) => a.key === key); return atom && "value" in atom && typeof atom.value === "number" ? atom.value : null; };
    const price = valueOf("market.price"), dcf = valueOf("dcf.value.base");
    if (price === null || dcf === null || !(dcf > 0) || price === dcf) continue;
    const ids = slotIds(evidence), p = `{${ids.name("market.price")}}`, d = `{${ids.name("dcf.value.base")}}`;
    const sentences: Record<Fault, string> = {
      figure: `The base case DCF value is ${p} a share.`,
      comparison: `The share price of ${p} is ${price > dcf ? "below" : "above"} the base case DCF value of ${d}.`,
      advice: "On this evidence, investors should buy the shares before the next filing.",
    };
    return FAULTS.map((fault) => ({ fault, ticker, slotted: sentences[fault],
      caught: checkSentences(sentences[fault], evidence, { issuer: { ticker, company } }).problems.some((x) => SLOT_RULES[fault].includes(x.rule)) }));
  }
  return null;
}
