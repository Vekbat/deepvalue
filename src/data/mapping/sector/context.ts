// =============================================================================
// THE SECTOR MAPPING'S CONTRACT
// What build.ts hands a kind's mapping (sector/<kind>.ts): a reader that
// resolves the kind's line rules for every period the base statements show,
// exactly as the base lines are resolved (the same tag choice, fourth-quarter
// arithmetic and last-twelve-months roll), and the base statements already
// built. Pure: no I/O.
// =============================================================================

import type { CompanyFinancials, DataWarning, SourcedValue } from "@/data/model";
import type { SectorHeader } from "@/data/sector";
import type { LineRule } from "../lineItems";

/** One period's lines, keyed by line name; null where no tag gives the line. */
export type SectorLinesRead = Record<string, SourcedValue | null>;

/** The rules' values for every period shown, with the periods' headers. */
export interface SectorRead {
  annual: { header: SectorHeader; lines: SectorLinesRead }[];
  quarterly: { header: SectorHeader; lines: SectorLinesRead }[];
  ltm: { header: SectorHeader; lines: SectorLinesRead } | null;
}

export interface SectorContext {
  ticker: string;
  /**
   * Resolves the rules for every period: a rule on the "balance" statement is read at each period's end, any other
   * over the period (fiscal year, quarter, or the last twelve months for additive lines; the latest quarter otherwise).
   * A rule may use unit "pure" for a ratio.
   */
  read(rules: LineRule[]): SectorRead;
  /** The base statements already built, with their sources. */
  base: Pick<CompanyFinancials, "annual" | "quarterly" | "ltm" | "filings">;
  /** A derived value with its formula, as build.ts writes them. */
  derived(value: number, formula: string): SourcedValue;
  /** Adds a warning to the company's (shown with the statements and read by the gates). */
  warn(warning: DataWarning): void;
}
