// =============================================================================
// MEMO LANE: CHECKING A RUN'S DRAFTS AGAIN, OFFLINE
// Reads a lane run's plan and drafts (the memo-result artifact) and checks
// them again with the code checks as they are now. A draft keeps its text
// (lane.ts, Attempt.memo) and is checked again in full: with its fact ids
// (checkMarkedDraft) when the run asked for them, as written otherwise. A run from
// before that, such as the Dec 18, 2026 pilot, kept only its failures: each is
// read against the facts its memo was drafted from, which says whether the
// figure is in the facts as written, in the facts with another sign, or in no
// fact at all, but not whether the draft passes now. Calls nothing. Pure:
// run.ts reads the files.
// =============================================================================

import { unsupportedDates } from "../../src/workspace/brief";
import { checkDraft, checkMarkedDraft, laneDates, lookAlone, problemLines, publicDetail, type Evidence } from "./checks";
import type { DraftState, Plan } from "./lane";

/** What one failure line of a run without draft texts is, read against the facts. */
export type FailureClass =
  /** Possible match at one of the scales tried. The original claim is unknown. */
  | "amount-candidate"
  /** Possible negative match. The failure line alone cannot establish the sign. */
  | "negative-candidate"
  /** No match found at the scales tried. */
  | "no-candidate"
  /** A date the checks read now: the same day as a date in the facts. */
  | "date-passes"
  | "date-fails"
  /** Shape and the other rules need the draft's text. */
  | "needs-text";

export interface ReplayedLine { line: string; class: FailureClass; fact?: string }
export interface ReplayedAttempt {
  attempt: number;
  /** passes or fails: the draft's text was checked again in full. unknown: only its failure lines were kept. */
  now: "passes" | "fails" | "unknown";
  problems?: string[];
  lines?: ReplayedLine[];
}
export interface ReplayedMemo { id: string; ticker: string; attempts: ReplayedAttempt[] }
/** `factIds`: the run's drafts were written with fact ids, and are checked with them. */
export interface Replay { factIds: boolean; memos: ReplayedMemo[]; classes: Partial<Record<FailureClass, number>> }

const SCALES = ["", " million", " billion", " thousand", " trillion"];

const shown = (fact: { label: string; value: string }) => `${fact.label}: ${fact.value.length > 80 ? fact.value.slice(0, 77) + "..." : fact.value}`;

/** One failure line of a draft whose text was not kept, read against the facts it was drafted from. */
export function classifyLine(line: string, evidence: Evidence): ReplayedLine {
  const figure = /^figure: (?:"[^"]*" \()?(.+?)\)? (?:is not in the facts|is in the facts)/.exec(line)?.[1];
  if (figure) {
    // The line does not give the scale the memo wrote after the figure: each is tried.
    const found = lookAlone(figure, SCALES, evidence);
    return found ? { line, class: found.as === "written" ? "amount-candidate" : "negative-candidate", fact: shown(found.fact) } : { line, class: "no-candidate" };
  }
  const date = /^date: (.+) is neither the close nor in a fact$/.exec(line)?.[1];
  if (date) return { line, class: unsupportedDates(date, evidence).length || laneDates(date, evidence).length ? "date-fails" : "date-passes" };
  return { line, class: "needs-text" };
}

/** Every draft attempt of a run, checked again: in full where its text was kept, line by line otherwise. */
export function replayDrafts(plan: Pick<Plan, "jobs">, drafts: Pick<DraftState, "records" | "factIds">): Replay {
  const classes: Replay["classes"] = {};
  const factIds = drafts.factIds === true;
  const memos = drafts.records.map((record): ReplayedMemo => {
    const job = plan.jobs.find((j) => j.id === record.id && j.ticker === record.ticker);
    if (!job) throw new Error(`${record.id} (${record.ticker}) is not one of the plan's memos`);
    const attempts = record.attempts.flatMap((attempt, n): ReplayedAttempt[] => {
      // A run with fact ids keeps every draft as written; one before kept a passing draft only as the record's memo.
      const memo = attempt.memo ?? (attempt.kind === "ok" && !factIds ? record.memo : undefined);
      if (memo) {
        const check = factIds ? checkMarkedDraft(memo, job.evidence) : checkDraft(memo, job.evidence);
        return [{ attempt: n + 1, now: check.ok ? "passes" : "fails", problems: problemLines(check.problems) }];
      }
      if (attempt.kind !== "checks") return [];
      const lines = attempt.detail.filter((line) => !/^billing unknown/.test(line)).map((line) => classifyLine(line, job.evidence));
      for (const l of lines) classes[l.class] = (classes[l.class] ?? 0) + 1;
      return [{ attempt: n + 1, now: "unknown", lines }];
    });
    return { id: record.id, ticker: record.ticker, attempts };
  });
  return { factIds, memos, classes };
}

/** The replay as Markdown, for the console or a step summary. */
export function replayMarkdown(replay: Replay): string {
  const out = ["# Memo drafts checked again", "", replay.factIds
    ? "Drafted with fact ids: each draft is checked with them (checkMarkedDraft)."
    : "Drafted before fact ids: each draft is checked as written (checkDraft).", ""];
  for (const memo of replay.memos) {
    for (const a of memo.attempts) {
      if (a.now !== "unknown") {
        out.push(`- ${memo.ticker} draft ${a.attempt}: **${a.now}**${a.problems?.length ? `: ${a.problems.join("; ")}` : ""}`);
        continue;
      }
      out.push(`- ${memo.ticker} draft ${a.attempt}: text not kept; ${a.lines!.length} failure(s) read against the facts:`);
      for (const l of a.lines!) out.push(`  - ${l.class}: ${l.line}${l.fact ? ` (${l.fact})` : ""}`);
    }
  }
  const counts = Object.entries(replay.classes).map(([k, v]) => `${k} ${v}`).join(", ");
  if (counts) out.push("", `Failure lines by class: ${counts}.`);
  return out.map(publicDetail).join("\n") + "\n";
}
