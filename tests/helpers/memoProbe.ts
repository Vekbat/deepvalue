// Offline fixtures for the memo probe (scripts/memos/probe.ts): fourteen made-up companies that share the frozen
// Applied Materials evidence, a draft that passes for each, and the eight test faults written into copies of it. None
// of the real companies a probe is for is named or read here.
import { frozen } from "../scripts/fixtures/memoSlots";
import type { LaneConfig } from "../../scripts/memos/config";
import type { FaultInput } from "../../scripts/memos/faults";
import { buildProbeFile, planProbe, type ProbeFile, type ProbePlan, type ProbePlanInput } from "../../scripts/memos/probe";
import type { SlotSubject } from "../../scripts/memos/slotPrompt";
import { config, faultInputs, KEYS, MONTH } from "./memoLane";

export { approved, draftOptions, editing, goodReviewer, mockWriter, MONTH, refused, START, withSentence } from "./memoLane";

export const RELEASE = { snapshot: "a".repeat(64), close: "2026-12-18" };
const letter = (n: number) => String.fromCharCode(65 + n);
/** "Example A" (XXA) and so on, all on one real company's evidence. */
export const examples = (n = 14): SlotSubject[] => Array.from({ length: n }, (_, i) => ({ company: `Example ${letter(i)}`, ticker: `XX${letter(i)}`, evidence: frozen.AMAT! }));
export const faults = (): FaultInput[] => [...faultInputs("obvious", 3), ...faultInputs("subtle", 5)];

export const probeSettings = (env: Record<string, string> = {}): LaneConfig => config({ DEEPVALUE_MEMO_PILOT: "true", ...env });
let made: string | null = null;
/** The saved file for all fourteen, a fresh copy each time. */
export function probeFile(): ProbeFile {
  made ??= JSON.stringify(buildProbeFile({ subjects: examples(), skipped: [{ ticker: "XXZ", reason: "withheld pending SEC review" }], faults: faults(), release: RELEASE, saved: "2026-12-18T12:00:00.000Z", config: probeSettings() }));
  return JSON.parse(made) as ProbeFile;
}
export const planned = (over: Partial<ProbePlanInput> = {}): ProbePlan =>
  planProbe({ config: probeSettings(), file: { value: probeFile() }, keys: KEYS, byHand: true, monthToDate: 0, attempt: 1, live: RELEASE, month: MONTH, ...over });
