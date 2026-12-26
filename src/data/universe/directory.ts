// =============================================================================
// THE UNIVERSE, AS THE PAGES SHOW IT
// Counts, the directory by sector, search, and the short words for a company
// that does not open. Everything is read from companies.json through the
// universe index; nothing here keeps a list or a count of its own.
// =============================================================================

import { longDate } from "../../workspace/format";
import { hasSnapshot, UNIVERSE, type UniverseEntry } from "./index";
import { indexNote } from "./indexChange";

/**
 * A name as a reader sees it: the SEC's suffixes for a state of incorporation
 * ("Inc/", "\de\", " / Ma") and a dangling "&" dropped, and an upper-case "CORP" or "INC" set in
 * ordinary case.
 */
export function displayName(name: string): string {
  return name
    .replace(/\s*[\\/]\s*(?:[a-z]{1,3}\s*[\\/]?)?\s*$/i, "")
    // A name cut before "Co." ("Deere &") reads as the name alone.
    .replace(/\s*&\s*$/, "")
    .replace(/\b(INC|CORP|CO|LTD|PLC)\b/g, (word) => (word === "PLC" ? "plc" : word.charAt(0) + word.slice(1).toLowerCase()));
}

/** The date the membership was taken, as "Dec 9, 2026". */
export const UNIVERSE_AS_OF = longDate(UNIVERSE.asOf);

/** What to say while the index has changed since that date, or null. */
export const INDEX_NOTE = indexNote(UNIVERSE);

/** The companies with hand-picked peers and tested values, in the order the index lists them. */
export const FEATURED: readonly UniverseEntry[] = UNIVERSE.entries.filter((entry) => entry.featured);

export interface UniverseCounts {
  total: number;
  /** With a saved snapshot: covered, with or without a footnoted exception. */
  saved: number;
  withNotes: number;
  /** Open, with their default figures under review. */
  underReview: number;
  /** Open, and valued on a different lens than the DCF: regulated utilities, managed care, captive finance. */
  differentLens: number;
  pending: number;
  notCovered: number;
}

export function countsOf(entries: readonly UniverseEntry[]): UniverseCounts {
  const counts: UniverseCounts = { total: entries.length, saved: 0, withNotes: 0, underReview: 0, differentLens: 0, pending: 0, notCovered: 0 };
  for (const entry of entries) {
    if (hasSnapshot(entry)) counts.saved += 1;
    if (entry.state === "covered-with-notes") counts.withNotes += 1;
    if (entry.state === "covered-with-review") counts.underReview += 1;
    if (entry.state === "covered-different-lens") counts.differentLens += 1;
    if (entry.state === "pending") counts.pending += 1;
    if (entry.state === "not-covered") counts.notCovered += 1;
  }
  return counts;
}

export const UNIVERSE_COUNTS = countsOf(UNIVERSE.entries);

/**
 * Why a company is not covered, cut to its first clause and set to follow a
 * colon: "A bank or lender: valued on book value, ..." is "a bank or lender".
 */
export function shortReason(entry: Pick<UniverseEntry, "reason">): string | null {
  const first = entry.reason?.split(":")[0]?.split(/ whose /)[0]?.trim();
  if (!first) return null;
  return first.charAt(0).toLowerCase() + first.slice(1);
}

/** The muted line under a company that does not open; null for one that does. */
export function availabilityNote(entry: Pick<UniverseEntry, "state" | "reason">): string | null {
  if (entry.state === "not-covered") {
    const reason = shortReason(entry);
    return reason ? `Not covered: ${reason}` : "Not covered";
  }
  if (entry.state === "pending") return "Data being prepared";
  return null;
}

/** The muted line under a company that opens with its default figures under review; null for any other. */
export function reviewNote(entry: Pick<UniverseEntry, "state">): string | null {
  return entry.state === "covered-with-review" ? "Opens; default figures under review" : null;
}

/**
 * What a company valued on a different lens is, and what it is valued on, in a few words from its reason: "A
 * regulated utility: ..., so it is valued mainly on earnings multiples; ..." is "A regulated utility, valued on
 * earnings multiples". Null for a company the DCF fits.
 */
export function lensNote(entry: Pick<UniverseEntry, "state" | "lens">): string | null {
  if (entry.state !== "covered-different-lens") return null;
  const what = entry.lens?.split(":")[0]?.trim();
  const on = /valued mainly on ([^;.]+)/.exec(entry.lens ?? "")?.[1]?.trim();
  if (!what) return "Valued on a different lens";
  return on ? `${what}, valued on ${on}` : what;
}

export interface SectorGroup {
  sector: string;
  entries: UniverseEntry[];
  counts: UniverseCounts;
}

const byName = (a: UniverseEntry, b: UniverseEntry): number =>
  displayName(a.name).localeCompare(displayName(b.name), "en", { sensitivity: "base" });

/** Every company in the index, grouped by GICS sector, sectors and names in alphabetical order. */
export function sectors(entries: readonly UniverseEntry[] = UNIVERSE.entries): SectorGroup[] {
  const groups = new Map<string, UniverseEntry[]>();
  for (const entry of entries) {
    const sector = entry.gicsSector?.trim() || "Sector not stated";
    const list = groups.get(sector) ?? [];
    list.push(entry);
    groups.set(sector, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([sector, list]) => {
      const sorted = [...list].sort(byName);
      return { sector, entries: sorted, counts: countsOf(sorted) };
    });
}

/**
 * Companies matching a ticker or a name, best match first: the exact ticker,
 * then tickers that start with what was typed, then names with a word that
 * starts with it, then names that contain it. Within each, a company that
 * opens comes before one that does not.
 */
export function searchUniverse(query: string, limit = 8, entries: readonly UniverseEntry[] = UNIVERSE.entries): UniverseEntry[] {
  const needle = query.trim().toUpperCase();
  if (!needle) return [];
  const wordStart = new RegExp(`(?:^|[^A-Z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const ranked: { entry: UniverseEntry; rank: number; order: number }[] = [];
  entries.forEach((entry, order) => {
    const name = entry.name.toUpperCase();
    const rank =
      entry.ticker === needle ? 0 : entry.ticker.startsWith(needle) ? 1 : wordStart.test(name) ? 2 : name.includes(needle) ? 3 : -1;
    if (rank >= 0) ranked.push({ entry, rank, order });
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || Number(hasSnapshot(b.entry)) - Number(hasSnapshot(a.entry)) || a.order - b.order)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** A company with saved figures, offered as a peer on the comparables view. */
export interface PeerSuggestion {
  ticker: string;
  name: string;
  /** The GICS sub-industry, so the companies in the subject's own business can be offered first. */
  group: string | null;
  sector: string | null;
}
