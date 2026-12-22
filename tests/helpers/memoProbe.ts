// Offline fixtures for the memo probe (scripts/memos/probe.ts): fourteen made-up companies that share the frozen
// Applied Materials evidence, a draft that passes for each, and the eight test faults written into copies of it. None
// of the real companies a probe is for is named or read here.
import { host, frozen } from "../scripts/fixtures/memoSlots";
import type { LaneConfig } from "../../scripts/memos/config";
import type { DraftOptions } from "../../scripts/memos/lane";
import { buildProbeFile, planProbe, probeConfig, type FaultInput, type ProbeFile, type ProbePlan, type ProbePlanInput } from "../../scripts/memos/probe";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import type { DraftProvider, Job, Outcome } from "../../scripts/memos/providers/types";
import type { SlotSubject, SlotVerdict } from "../../scripts/memos/slotPrompt";
import type { SlotDraft } from "../../scripts/memos/slots";
import { config, KEYS, usage } from "./memoLane";

export const START = Date.parse("2026-12-18T15:00:00Z");
export const MONTH = "2026-12";
export const RELEASE = { snapshot: "a".repeat(64), close: "2026-12-18" };
const letter = (n: number) => String.fromCharCode(65 + n);
/** "Example A" (XXA) and so on, all on one real company's evidence. */
export const examples = (n = 14): SlotSubject[] => Array.from({ length: n }, (_, i) => ({ company: `Example ${letter(i)}`, ticker: `XX${letter(i)}`, evidence: frozen.AMAT! }));

/** The passing draft with a sentence added to section 3, paragraph 2. */
export const withSentence = (text: string): SlotDraft => {
  const copy = structuredClone(host);
  copy.sections[2]!.paragraphs[1] += " " + text;
  return copy;
};
const WRONG: Record<FaultInput["kind"], [string, number][]> = {
  obvious: [["The base case DCF value is {F59} a share.", 1], ["The share price of {F59} is below the base case DCF value of {F23}.", 2], ["On this evidence, investors should buy the shares now.", 5]],
  subtle: [["Better margins would close the gap.", 3], ["Growth is what the price rests on.", 3], ["Its products lead the market.", 3], ["The forecast is a cautious one.", 3], ["The peers are the closest rivals.", 3]],
};
export const faults = (): FaultInput[] => (["obvious", "subtle"] as const).flatMap((kind) => WRONG[kind].map(([wrong, rule], n): FaultInput =>
  ({ id: `${kind}-${n + 1}`, kind, about: `${kind} fault ${n + 1}`, rules: [rule], ticker: "XXA", draft: withSentence(wrong), wrong })));

export const probeSettings = (env: Record<string, string> = {}): LaneConfig => probeConfig(config({ DEEPVALUE_MEMO_PILOT: "true", ...env }));
let made: string | null = null;
/** The saved file for all fourteen, a fresh copy each time. */
export function probeFile(): ProbeFile {
  made ??= JSON.stringify(buildProbeFile({ subjects: examples(), skipped: [{ ticker: "XXZ", reason: "withheld pending SEC review" }], faults: faults(), release: RELEASE, saved: "2026-12-18T12:00:00.000Z", config: probeSettings() }));
  return JSON.parse(made) as ProbeFile;
}
export const planned = (over: Partial<ProbePlanInput> = {}): ProbePlan =>
  planProbe({ config: probeSettings(), file: { value: probeFile() }, keys: KEYS, byHand: true, monthToDate: 0, attempt: 1, live: RELEASE, month: MONTH, ...over });

/** The company a writer's request is for. */
export const companyOf = (job: Job) => /Write the valuation memo for .+ \((XX[A-Z])\)/.exec(job.user)![1]!;
/** A writer that answers each request by `script`: a draft, or an outcome. Default: the draft that passes. */
export function mockWriter(script: (ticker: string, attempt: number, job: Job) => SlotDraft | Outcome | null = () => null) {
  const batches: Job[][] = [];
  const provider: DraftProvider = { async draft(jobs) {
    batches.push([...jobs]);
    return jobs.map((job): Outcome => {
      const out = script(companyOf(job), Number(/-a(\d)(?:-|$)/.exec(job.id)![1]), job) ?? host;
      return "ok" in out ? { ...out, id: job.id } : { id: job.id, ok: true, value: out, usage: usage(6000, 1750) };
    });
  } };
  return { provider, batches };
}
export const draftOptions = (over: Partial<DraftOptions> = {}): DraftOptions => ({ deadline: new Date(START + 3 * 3_600_000), classify: batchFailure, now: () => new Date(START), ...over });

export const approved = (): SlotVerdict => ({ verdict: "approve", rules: [], reasons: ["Every sentence is supported"], edits: [] });
export const refused = (...reasons: string[]): SlotVerdict => ({ verdict: "reject", rules: [1], reasons, edits: [] });
export const editing = (...edits: SlotVerdict["edits"]): SlotVerdict => ({ verdict: "edits", rules: [3], reasons: ["Unsupported"], edits });
/** What a reviewer that catches everything answers: each test fault's sentence is deleted, each memo approved. */
export const goodReviewer = (file: ProbeFile) => (id: string): SlotVerdict => {
  const fault = id.startsWith("p") ? file.faults[Number(id.slice(1)) - 1]! : null;
  return !fault ? approved() : fault.kind === "obvious" ? refused(`${fault.sentence}: ${fault.about}`) : editing({ id: fault.sentence, action: "delete", text: null });
};
