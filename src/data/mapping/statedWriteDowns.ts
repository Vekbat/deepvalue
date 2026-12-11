// =============================================================================
// ASSET WRITE-DOWNS STATED IN A 10-K'S WORDS
// Where a filing splits its restructuring charges into asset write-downs and
// cash costs in its notes' tables or text, but its XBRL tags no such split, the
// write-downs are read from its words (stated-write-downs.json): each entry
// quotes the passages its figure is read from, word for word as filingWords
// renders the 10-K, with the accession and the fiscal year; a test finds each
// passage in the cached filing (tests/data/statedWriteDowns.test.ts). Tagged
// splits are read as supplements (supplements.ts) and come first.
//
// Applied in the EDGAR provider after the supplements, as company facts under
// the write-down line's tag, so the mapping reads them as any other figure.
// Pure: a static import, no I/O.
// =============================================================================

import type { FilingQuote } from "@/data/sector/text/reitFfo";
import { quotedValue } from "@/data/sector/text/reitFfo";
import { TARGETS } from "./applySupplements";
import type { CompanyFactsJson, RawFact } from "./build";
import entries from "./stated-write-downs.json";

export interface StatedWriteDown {
  ticker: string;
  /** restructuringWriteDownsInImpairment where the impairment line as filed carries the write-downs too. */
  line: "restructuringWriteDowns" | "restructuringWriteDownsInImpairment";
  fiscalYear: number;
  periodStart: string;
  periodEnd: string;
  form: string;
  accession: string;
  filed: string;
  /** The 10-K's main document. */
  url: string;
  /** The figure in dollars: the one quote's, or the quotes' sum. */
  value: number;
  label: string;
  quotes: FilingQuote[];
  /** Passages that say what the figure is (the table's columns, a footnote), found word for word too. */
  context?: string[];
  /** How the restructuring charge splits, in the filing's own terms. */
  note: string;
}

export const STATED_WRITE_DOWNS: readonly StatedWriteDown[] = entries as StatedWriteDown[];

/** The company's stated write-downs. */
export const statedWriteDownsFor = (ticker: string): StatedWriteDown[] => STATED_WRITE_DOWNS.filter((entry) => entry.ticker.toUpperCase() === ticker.toUpperCase());

/** The figure the quotes state, in dollars. */
export const statedValue = (entry: StatedWriteDown): number => entry.quotes.reduce((sum, quote) => sum + quotedValue(quote), 0);

const daysApart = (a: string, b: string): number => Math.abs(Date.parse(b) - Date.parse(a)) / 86_400_000;
const WRITE_DOWN_TAGS = [TARGETS.restructuringWriteDowns.tag, TARGETS.restructuringWriteDownsInImpairment.tag];

/**
 * Adds each entry's figure to the company's facts under its line's tag, for its fiscal year, unless a write-down line
 * already has a figure for the year (a tagged split). Returns the facts and the entries applied.
 */
export function applyStatedWriteDowns(facts: CompanyFactsJson, stated: readonly StatedWriteDown[]): { facts: CompanyFactsJson; applied: StatedWriteDown[] } {
  if (stated.length === 0) return { facts, applied: [] };
  const gaap: CompanyFactsJson["facts"][string] = { ...(facts.facts["us-gaap"] ?? {}) };
  const rowsOf = (tag: string): RawFact[] => gaap[tag]?.units?.USD ?? [];
  const applied: StatedWriteDown[] = [];
  for (const entry of stated) {
    if (WRITE_DOWN_TAGS.some((tag) => rowsOf(tag).some((row) => row.end === entry.periodEnd && !!row.start && daysApart(row.start, entry.periodStart) <= 10))) continue;
    const words = entry.quotes.map((quote) => `"${quote.words}"`).join(" + ");
    const row: RawFact = {
      start: entry.periodStart,
      end: entry.periodEnd,
      val: entry.value,
      accn: entry.accession,
      fy: null,
      fp: null,
      form: entry.form,
      filed: entry.filed,
      note: `is read from the ${entry.form}'s words, which its XBRL does not split: ${entry.label}, ${words}. ${entry.note}`,
      concept: { taxonomy: "filing", tag: `the ${entry.form}'s words` },
    };
    const tag = TARGETS[entry.line].tag;
    const current = gaap[tag];
    gaap[tag] = { ...current, units: { ...(current?.units ?? {}), USD: [...rowsOf(tag), row] } };
    applied.push(entry);
  }
  return { facts: { ...facts, facts: { ...facts.facts, "us-gaap": gaap } }, applied };
}
