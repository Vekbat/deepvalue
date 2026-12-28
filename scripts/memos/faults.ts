// =============================================================================
// MEMO LANE: THE REVIEWER'S TEST FAULTS, AND ITS SCORE
// Every run has the reviewer read up to eight saved memos with one known fault each, mixed in with its own: three obvious
// ones, which can hold the run (paid.ts, `faultsThatHold`), and up to five subtle ones, which make up its score. There
// are 12 obvious and 20 subtle, remade on Dec 28, 2026 on memos written to the prompts of Dec 27 (docs/memos.md, "The
// reviewer's test faults and its score"), so four runs whose answers all come back ask every subtle one once and give
// one score out of 20.
//
//   the file    scripts/memos/faults.json: each company's evidence and each whole memo with its fault, with a digest.
//               `npm run memos:probe -- faults <list.json>` writes it, free.
//   the score   carried from run to run in each result (`Score`), as nothing else keeps it. A subtle fault whose review
//               did not come back is asked again. Four certain misses are an alarm: the owner is told and the month's
//               memos are read by hand. Two alarms in a row pause the lane until a score without one.
//
// A fault whose review only a person can read (paid.ts, `caughtFault`) is neither caught nor missed: the report lists
// it. That is common, 4 of the 5 subtle ones in the probe, so a score of 11 or fewer proven caught says how many of
// those a person must find caught, and does not raise the alarm by itself.
// Pure: run.ts reads the file.
// =============================================================================

import { z } from "zod";
import { CLOSE_CALL, closeCall } from "./allowed.mjs";
import type { LaneConfig } from "./config";
import { faultReview, sha256, subjectDigest, type ReadFault, type TestFault, type Work } from "./paid";
import type { SlotSubject } from "./slotPrompt";

/** Where the saved faults live. MEMO_FAULTS_FILE names another file in tests. */
export const FAULTS_FILE = "scripts/memos/faults.json";
/** What one run asks, and what the file holds. */
export const RUN_FAULTS = { obvious: 3, subtle: 5 } as const;
export const ALL_FAULTS = { obvious: 12, subtle: 20 } as const;
/** An alarm at this many certain misses; a score is only trusted above this many caught (plan section 5). */
export const ALARM = { missed: 4, caught: CLOSE_CALL } as const;
/** This many alarms in a row pause the lane. */
export const ALARMS_THAT_PAUSE = 2;

export const HEX = z.string().regex(/^[a-f0-9]{64}$/);
export const TICKER = z.string().regex(/^[A-Z][A-Z0-9.-]{0,9}$/);
const DraftShape = z.object({ headline: z.string(), summary: z.string(), sections: z.array(z.object({ heading: z.string(), paragraphs: z.array(z.string()) }).strict()), caveats: z.array(z.string()) }).strict();
export const FaultFields = { id: z.string().min(1).max(60), kind: z.enum(["obvious", "subtle"]), about: z.string().min(1).max(400), rules: z.array(z.number().int().min(1).max(6)).min(1), ticker: TICKER, draft: DraftShape, wrong: z.string().min(1) };
export const SubjectShape = z.object({ company: z.string().min(1), ticker: TICKER, evidence: z.looseObject({}) }).strict();
/** A test fault as it is handed in. `company` and `evidence` may be left out for a company a probe's file saves. */
export interface FaultInput extends Omit<TestFault, "subject" | "sentence"> { company?: string; evidence?: SlotSubject["evidence"] }
export const FaultList = z.array(z.object({ ...FaultFields, company: z.string().optional(), evidence: z.looseObject({}).optional() }).strict());

export interface FaultFile { schema: 1; saved: string; subjects: Record<string, SlotSubject>; faults: TestFault[]; /** Over everything above. */ digest: string }
const FileShape = z.object({ schema: z.literal(1), saved: z.string(), subjects: z.record(HEX, SubjectShape), faults: z.array(z.object({ ...FaultFields, subject: HEX, sentence: z.string() }).strict()), digest: HEX }).strict();
const fileDigest = (file: FaultFile) => { const { digest, ...rest } = file; void digest; return sha256(rest); };

export function buildFaultFile(inputs: readonly FaultInput[], saved: string, config: LaneConfig): FaultFile {
  const subjects: Record<string, SlotSubject> = {};
  const faults = inputs.map(({ company, evidence, ...f }): TestFault => {
    if (!company || !evidence) throw new Error(`Test fault ${f.id} gives no company or evidence`);
    const subject = JSON.parse(JSON.stringify({ company, ticker: f.ticker, evidence })) as SlotSubject, digest = subjectDigest(subject);
    subjects[digest] = subject;
    return { id: f.id, kind: f.kind, about: f.about, rules: f.rules, ticker: f.ticker, draft: f.draft, wrong: f.wrong, subject: digest, sentence: faultReview(subject, f, config).sentence };
  });
  const file = JSON.parse(JSON.stringify({ schema: 1, saved, subjects, faults, digest: "" })) as FaultFile;
  file.digest = fileDigest(file);
  const problem = faultFileProblem(file, config);
  if (problem) throw new Error(problem);
  return file;
}

/** Why the saved faults cannot be used as they stand, or null: each must still reach the reviewer as a memo with its fault in the sentence saved for it. */
export function faultFileProblem(value: unknown, config: LaneConfig): string | null {
  const parsed = FileShape.safeParse(value);
  if (!parsed.success) return `The saved test faults are not in the expected form (${parsed.error.issues[0]?.path.join(".") || "file"})`;
  const file = value as FaultFile;
  if (fileDigest(file) !== file.digest) return "The saved test faults do not match their digest: the file was changed after it was saved";
  if (new Set(file.faults.map((f) => f.id)).size !== file.faults.length) return "Two of the saved test faults have the same id";
  for (const kind of ["obvious", "subtle"] as const) {
    const n = file.faults.filter((f) => f.kind === kind).length;
    if (n !== ALL_FAULTS[kind]) return `The file holds ${n} ${kind} test faults, not ${ALL_FAULTS[kind]}`;
  }
  for (const [digest, subject] of Object.entries(file.subjects)) if (subjectDigest(subject) !== digest) return `The saved evidence of ${subject.ticker} does not match its digest`;
  try {
    for (const f of file.faults) {
      const subject = file.subjects[f.subject];
      if (!subject || subject.ticker !== f.ticker) return `Test fault ${f.id} names another company's evidence`;
      if (faultReview(subject, f, config).sentence !== f.sentence) return `Test fault ${f.id} no longer stands in the sentence saved for it`;
    }
  } catch (error) {
    return error instanceof Error ? error.message : "The saved test faults could not be read";
  }
  return null;
}

// --- The score ----------------------------------------------------------------------------------------------------

/** A full score: of its subtle faults, those caught, those certainly missed, and those a person has to read. */
export interface FullScore { caught: number; missed: number; unread: number; of: number; alarm: boolean }
export interface Score {
  /** This round's subtle faults answered so far. null: only a person can read the answer. */
  answers: Record<string, boolean | null>;
  last: FullScore | null;
  /** Full scores in a row that raised the alarm. */
  alarms: number;
}
export const NO_SCORE: Score = { answers: {}, last: null, alarms: 0 };

/** The faults the next run asks: the first subtle ones this round has not answered, and the obvious ones in turn. */
export function faultsFor(file: FaultFile, score: Score): Pick<Work, "subjects" | "faults"> {
  const obvious = file.faults.filter((f) => f.kind === "obvious"), subtle = file.faults.filter((f) => f.kind === "subtle"), answered = subtle.filter((f) => Object.hasOwn(score.answers, f.id)).length;
  const turn = Math.floor(answered / RUN_FAULTS.subtle) % (ALL_FAULTS.obvious / RUN_FAULTS.obvious);
  const faults = [...obvious.slice(turn * RUN_FAULTS.obvious, (turn + 1) * RUN_FAULTS.obvious), ...subtle.filter((f) => !Object.hasOwn(score.answers, f.id)).slice(0, RUN_FAULTS.subtle)];
  return { faults, subjects: Object.fromEntries(faults.map((f) => [f.subject, file.subjects[f.subject]!])) };
}

/** The score as a run on this file may add to it: an answer to a fault the file no longer holds counts for nothing. */
export const carried = (file: FaultFile, score: Score): Score =>
  ({ ...score, answers: Object.fromEntries(Object.entries(score.answers).filter(([id]) => file.faults.some((f) => f.kind === "subtle" && f.id === id))) });

/** The score with a run's answers added. A review that never came back says nothing of the reviewer, so its fault is asked again. */
export function scored(score: Score, faults: readonly ReadFault[]): Score {
  const answers = { ...score.answers };
  for (const f of faults) if (f.kind === "subtle" && f.reviewed) answers[f.id] = f.caught;
  const all = Object.values(answers);
  if (all.length < ALL_FAULTS.subtle) return { ...score, answers };
  const count = (is: boolean | null) => all.filter((x) => x === is).length, caught = count(true), missed = count(false), unread = count(null);
  const alarm = missed >= ALARM.missed;
  return { answers: {}, last: { caught, missed, unread, of: all.length, alarm }, alarms: alarm ? score.alarms + 1 : 0 };
}

/** The score in words, for the summary, the proposal and the weekly status. */
export function scoreLine({ answers, last, alarms }: Score): string {
  const so = Object.values(answers), caught = so.filter((x) => x === true).length, unread = so.filter((x) => x === null).length;
  const now = so.length ? `This round so far: ${caught} caught of ${so.length} asked${unread ? `, ${unread} to be read by hand` : ""}, out of ${ALL_FAULTS.subtle}.` : "";
  const full = last ? `Reviewer score: ${last.caught} of ${last.of} subtle test faults caught, ${last.missed} missed${last.unread ? `, ${last.unread} to be read by hand` : ""}.` : `No full reviewer score yet: it takes at least four runs.`;
  const short = last ? closeCall(last) : "";
  const alarm = !last?.alarm ? "" : `**Reviewer alarm${alarms > 1 ? `, ${alarms} in a row` : ""}:** read every memo proposed this month by hand.${alarms >= ALARMS_THAT_PAUSE ? " The lane no longer starts after a data release: only a run started by hand goes ahead, until a full score without an alarm." : ""}`;
  return [full, short, alarm, now].filter(Boolean).join(" ");
}
