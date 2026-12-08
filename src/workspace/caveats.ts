// =============================================================================
// CAVEATS
// What a reader must know about a line before trusting it: that it was
// estimated, that the filings do not state it, or that a starting assumption
// had to be guessed. Each caveat names the lines it touches, so every table
// that shows one of those lines can mark the row and print the note at its
// foot, the way a printed exhibit carries a footnote. Pure.
// =============================================================================

import type { ReactNode } from "react";
import type { CompanyFinancials } from "@/data/model";
import type { FieldNote } from "@/engines/shared/defaults";

export interface Caveat {
  id: string;
  /** Row keys the caveat applies to, in any table: statement lines and operating assumptions share one set of names. */
  lines: string[];
  message: string;
}

/** The lines built on each statement line, which inherit its caveats. */
const BUILT_ON: Record<string, string[]> = {
  operatingIncome: ["ebitda", "ebit", "ebitdaMargin", "operatingMargin", "ltmEbitda"],
  costOfRevenue: ["cogsPercent"],
  totalDebt: ["netDebt"],
  revenue: [],
};

const FIELD_LINES: Record<FieldNote["field"], string[]> = {
  projectionYears: [],
  revenueGrowth: ["revenueGrowth"],
  margins: ["cogsPercent", "sgaPercent", "rndPercent", "otherOpexPercent", "ebitdaMargin"],
  cogsPercent: ["cogsPercent"],
  sgaPercent: ["sgaPercent"],
  rndPercent: ["rndPercent"],
  otherOpexPercent: ["otherOpexPercent"],
  sbcPercent: ["sbcPercent"],
  daPercent: ["daPercent"],
  capexPercent: ["capexPercent"],
  nwcPercent: ["nwcPercent"],
  taxRate: ["taxRate"],
};

/** Every caveat on a company's data and starting assumptions, most serious first. */
export function caveatsFor(company: CompanyFinancials, fieldNotes: FieldNote[]): Caveat[] {
  const caveats: Caveat[] = [];
  const seen = new Set<string>();

  const ordered = [...company.warnings].sort(
    (a, b) => Number(b.severity === "warning") - Number(a.severity === "warning"),
  );
  for (const warning of ordered) {
    if (!warning.line) continue;
    const id = `${warning.code}:${warning.line}`;
    if (seen.has(id)) continue;
    seen.add(id);

    let message = warning.message;
    if (warning.code === "line-missing" && warning.line === "costOfRevenue") {
      message =
        "Cost of revenue is not reported in the company's filings. The projections start it at zero and carry those costs under other operating costs.";
    }
    // A note for information stays on its own line; a warning follows the line into everything built on it.
    const builtOn =
      warning.code === "debt-carried-forward"
        ? ["shortTermDebt", "longTermDebt", "netDebt", "leverage"]
        : warning.severity === "warning"
          ? (BUILT_ON[warning.line] ?? [])
          : [];
    caveats.push({ id, lines: [warning.line, ...builtOn], message });
  }

  for (const note of fieldNotes) {
    const lines = FIELD_LINES[note.field];
    if (lines.length > 0) caveats.push({ id: `assumption:${note.field}`, lines, message: note.message });
  }
  return caveats;
}

/** The estimate a line rests on, if any: the message to show beside a figure on that line. */
export function estimateCaveat(caveats: Caveat[], line: string): string | null {
  return caveats.find((caveat) => caveat.id.startsWith("operating-income-derived:") && caveat.lines.includes(line))?.message ?? null;
}

/** The note on debt carried forward from the last annual report, when the latest quarter does not state it. */
export function carriedDebtCaveat(caveats: Caveat[], line: string): string | null {
  return caveats.find((caveat) => caveat.id.startsWith("debt-carried-forward:") && caveat.lines.includes(line))?.message ?? null;
}

export interface ExhibitNote {
  mark: string;
  text: ReactNode;
}

interface Markable {
  key: string;
  marks?: string[];
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/**
 * Marks the rows a caveat applies to and returns the notes to print at the
 * foot. Marks are letters in order of first appearance down the tables given,
 * so one exhibit holding several tables carries one run of marks.
 *
 * `aliases` names the caveat line a row stands for when its key differs.
 */
export function annotate<T extends Markable>(
  tables: T[][],
  caveats: Caveat[],
  aliases: Record<string, string> = {},
): { tables: T[][]; notes: ExhibitNote[] } {
  if (caveats.length === 0) return { tables, notes: [] };
  const marks = new Map<string, string>();
  const notes: ExhibitNote[] = [];

  const annotated = tables.map((rows) =>
    rows.map((row) => {
      const line = aliases[row.key] ?? row.key;
      const applying = caveats.filter((caveat) => caveat.lines.includes(line));
      if (applying.length === 0) return row;
      const rowMarks = applying.map((caveat) => {
        let mark = marks.get(caveat.id);
        if (!mark) {
          mark = LETTERS[marks.size % LETTERS.length]!;
          marks.set(caveat.id, mark);
          notes.push({ mark, text: caveat.message });
        }
        return mark;
      });
      return { ...row, marks: rowMarks };
    }),
  );
  return { tables: annotated, notes };
}
