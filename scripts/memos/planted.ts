// =============================================================================
// MEMO LANE: CODE'S OWN THREE TEST FAULTS
// Before anything is paid for, a run tries its slot checks on three plain faults: a figure given as another, a
// comparison that points the wrong way, and a recommendation to buy. They cost nothing. If one gets through, the checks
// cannot be trusted and the run calls nothing. The reviewer's test faults are saved ones (faults.ts). Pure.
// =============================================================================

import type { SlotSubject } from "./slotPrompt";
import { checkSentences, slotIds, type SlotRule } from "./slots";

export type Fault = "figure" | "comparison" | "advice";
export const FAULTS: readonly Fault[] = ["figure", "comparison", "advice"];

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
