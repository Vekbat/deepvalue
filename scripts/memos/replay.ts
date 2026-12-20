// =============================================================================
// MEMO LANE: CHECKING A RUN'S DRAFTS AGAIN, OFFLINE
// Reads a lane run's plan and drafts (the memo-result artifact) and checks
// them again with the code checks as they are now. A draft that failed keeps
// its text (lane.ts, Attempt.memo) and is checked again in full. A run from
// before that, such as the Dec 18, 2026 pilot, kept only its failures: each is
// read against the facts its memo was drafted from, which says whether the
// figure is in the facts as written, in the facts with another sign, or in no
// fact at all, but not whether the draft passes now. Calls nothing. Pure:
// run.ts reads the files.
// =============================================================================

import { unsupportedDates } from "../../src/workspace/brief";
import { checkDraft, laneDates, lookAlone, problemLines, type Evidence } from "./checks";
import type { DraftState, Plan } from "./lane";

/** What one failure line of a run without draft texts is, read against the facts. */
export type FailureClass =
  /** The amount is in a fact as written: the words around it in the draft were not the fact's. */
  | "in-facts"
  /** The amount is in a fact as a negative, written there in accounting form, "(3.8%)" or "$(723) million". */
  | "negative-in-facts"
  /** No fact states the amount: invented, rounded, rescaled or computed. */
  | "not-in-facts"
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
export interface Replay { memos: ReplayedMemo[]; classes: Partial<Record<FailureClass, number>> }

const SCALES = ["", " million", " billion", " thousand", " trillion"];

const shown = (fact: { label: string; value: string }) => `${fact.label}: ${fact.value.length > 80 ? fact.value.slice(0, 77) + "..." : fact.value}`;

/** One failure line of a draft whose text was not kept, read against the facts it was drafted from. */
export function classifyLine(line: string, evidence: Evidence): ReplayedLine {
  const figure = /^figure: (?:"[^"]*" \()?(.+?)\)? (?:is not in the facts|is in the facts)/.exec(line)?.[1];
  if (figure) {
    // The line does not give the scale the memo wrote after the figure: each is tried.
    const found = lookAlone(figure, SCALES, evidence);
    return found ? { line, class: found.as === "written" ? "in-facts" : "negative-in-facts", fact: shown(found.fact) } : { line, class: "not-in-facts" };
  }
  const date = /^date: (.+) is neither the close nor in a fact$/.exec(line)?.[1];
  if (date) return { line, class: unsupportedDates(date, evidence).length || laneDates(date, evidence).length ? "date-fails" : "date-passes" };
  return { line, class: "needs-text" };
}

/** Every draft attempt of a run, checked again: in full where its text was kept, line by line otherwise. */
export function replayDrafts(plan: Pick<Plan, "jobs">, drafts: Pick<DraftState, "records">): Replay {
  const classes: Replay["classes"] = {};
  const memos = drafts.records.map((record): ReplayedMemo => {
    const job = plan.jobs.find((j) => j.id === record.id && j.ticker === record.ticker);
    if (!job) throw new Error(`${record.id} (${record.ticker}) is not one of the plan's memos`);
    const attempts = record.attempts.flatMap((attempt, n): ReplayedAttempt[] => {
      const memo = attempt.kind === "ok" ? record.memo : attempt.memo;
      if (memo) {
        const check = checkDraft(memo, job.evidence);
        return [{ attempt: n + 1, now: check.ok ? "passes" : "fails", problems: problemLines(check.problems) }];
      }
      if (attempt.kind !== "checks") return [];
      const lines = attempt.detail.filter((line) => !/^billing unknown/.test(line)).map((line) => classifyLine(line, job.evidence));
      for (const l of lines) classes[l.class] = (classes[l.class] ?? 0) + 1;
      return [{ attempt: n + 1, now: "unknown", lines }];
    });
    return { id: record.id, ticker: record.ticker, attempts };
  });
  return { memos, classes };
}

/** The replay as Markdown, for the console or a step summary. */
export function replayMarkdown(replay: Replay): string {
  const out = ["# Memo drafts checked again", ""];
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
  return out.join("\n") + "\n";
}
