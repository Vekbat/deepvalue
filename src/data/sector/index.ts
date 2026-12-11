// =============================================================================
// SECTOR STATEMENTS
// The lines a bank, insurer, REIT or sum-of-the-parts company is valued on that
// the base statements (income, balance sheet, cash flow) do not carry. Each
// kind's lines are listed in its own file; every amount is a SourcedValue, read
// from a filing or derived with its formula, as in the base statements.
//
// Attached to CompanyFinancials as `sector` by the mapping (mapping/sector).
// Absent for an operating company. The contract between a kind's data builder
// (who fills the lines) and its engine builder (who reads them).
// =============================================================================

import type { SourcedValue } from "@/data/model";
import type { CompanyKind } from "@/data/kinds";
import type { StatementPeriod } from "@/engines/shared/financials";
import type { BankLines } from "./bank";
import type { InsurerLines } from "./insurer";
import type { MaturityLadder } from "./ladder";
import type { PartsLines, SegmentLine } from "./parts";
import type { ReitLines } from "./reit";

export type { BankLines } from "./bank";
export type { InsurerLines } from "./insurer";
export type { LadderRung, MaturityLadder } from "./ladder";
export type { PartsLines, SegmentLine } from "./parts";
export type { ReitLines } from "./reit";

/** The kinds that carry a sector block. */
export type SectorKind = Exclude<CompanyKind, "operating">;

/** A period's header: as the base statements' (date is the period end; FY, Q1–Q4 or LTM). */
export interface SectorHeader {
  date: string;
  period: StatementPeriod;
  fiscalYear: number;
}

/** Every line of a kind as a sourced amount, or null where the filings do not give it. */
export type SectorLines<T> = { [K in keyof T]: SourcedValue | null };

export interface SectorLinesByKind {
  bank: BankLines;
  insurer: InsurerLines;
  reit: ReitLines;
  parts: PartsLines;
}

/** One period of a kind's lines. */
export type SectorStatement<K extends SectorKind> = SectorHeader &
  SectorLines<SectorLinesByKind[K]> &
  // A sum-of-the-parts company also lists its reported segments.
  (K extends "parts" ? { segments: SegmentLine[] } : unknown);

/** A kind's lines over the same periods as the base statements: fiscal years and quarters oldest first, and the last twelve months. */
export interface SectorBlockOf<K extends SectorKind> {
  kind: K;
  annual: SectorStatement<K>[];
  quarterly: SectorStatement<K>[];
  /** Flows over the last twelve months; balances at the latest quarter end. Null when the filings give no quarter after the last year. */
  ltm: SectorStatement<K> | null;
  /**
   * The debt maturity ladder, whole from the latest filing that states one (mapping/ladder.ts), for the kinds in
   * LADDER_KINDS. Absent for other kinds; null when no filing since the last annual report states one.
   */
  maturityLadder?: MaturityLadder | null;
}

export type SectorBlock = { [K in SectorKind]: SectorBlockOf<K> }[SectorKind];

/** The block of one kind, or null when the company carries another kind's or none. */
export function sectorOf<K extends SectorKind>(block: SectorBlock | undefined, kind: K): SectorBlockOf<K> | null {
  return block && block.kind === kind ? (block as SectorBlockOf<K>) : null;
}

/** The latest period with lines: the last twelve months where there are some, else the last fiscal year. */
export function latestSector<K extends SectorKind>(block: SectorBlockOf<K>): SectorStatement<K> | null {
  return block.ltm ?? block.annual.at(-1) ?? null;
}

/** A line's plain value, or null. */
export const amount = (value: SourcedValue | null | undefined): number | null => value?.value ?? null;
