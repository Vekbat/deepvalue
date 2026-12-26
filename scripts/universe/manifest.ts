// =============================================================================
// THE MANIFEST
// One entry per company in the universe: its identity, its coverage state and
// the checks behind that state. Scripts and tests read it; the app reads only
// the small index written from it (src/data/universe/companies.json).
// =============================================================================

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CoverageState, UniverseEntry, UniverseIndex } from "../../src/data/universe";
import type { IndexChange } from "../../src/data/universe/indexChange";

export const MANIFEST_PATH = fileURLToPath(new URL("../../src/data/universe/manifest.json", import.meta.url));
export const INDEX_PATH = fileURLToPath(new URL("../../src/data/universe/companies.json", import.meta.url));
export const DEMO_DIR = fileURLToPath(new URL("../../src/data/demo/", import.meta.url));

/** The result of one accuracy gate: passed, or failed with what was found. */
export type GateResult = { pass: true } | { pass: false; detail: string };

export interface ManifestEntry extends UniverseEntry {
  /** False for a featured company that has left the index. */
  inIndex?: boolean;
  /** Date the company joined the index, where the source states it. */
  addedToIndex?: string | null;
  /** Other listed share classes of the same company, folded into this entry. */
  otherClasses?: string[];
  fiscalYearEnd?: string | null;
  /** When the snapshot was last written. */
  capturedAt?: string | null;
  /** The accuracy gates, by name, from the last report. */
  gates?: Record<string, GateResult>;
  /** Anything the report flagged, in words. */
  flags?: string[];
  /**
   * Set by a person (or the models' notes) to put a company on a different lens than the DCF that the rule in
   * src/data/universe/checks.ts does not catch: the reason, in a sentence.
   */
  lensOverride?: string;
  /** True when a person set this company's state and reason by hand, after review; a rebuild keeps them. */
  manual?: boolean;
}

export interface Manifest {
  description: string;
  asOf: string;
  /** Where the membership list came from. */
  source: string;
  /** Set while the index differs from this list (scripts/refresh/membership.ts). `asOf` is then the last date it did not. */
  indexChange?: IndexChange;
  entries: ManifestEntry[];
}

export async function readManifest(): Promise<Manifest> {
  return JSON.parse(await readFile(MANIFEST_PATH, "utf8")) as Manifest;
}

const STATE_ORDER: Record<CoverageState, number> = { covered: 0, "covered-with-notes": 1, "covered-with-review": 2, "covered-different-lens": 3, pending: 4, "not-covered": 5 };

/** Writes the manifest, sorted by ticker, and the app's index from it. */
export async function writeManifest(manifest: Manifest): Promise<void> {
  manifest.entries.sort((a, b) => a.ticker.localeCompare(b.ticker));
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 1)}\n`);
  const index: UniverseIndex = {
    description: manifest.description,
    asOf: manifest.asOf,
    ...(manifest.indexChange ? { indexChange: manifest.indexChange } : {}),
    entries: manifest.entries.map(({ ticker, name, cik, sic, group, gicsSector, state, reason, note, review, reviewKeepsLead, lens, terminalComps, featured }) => ({
      ticker,
      name,
      cik,
      sic,
      group,
      ...(gicsSector ? { gicsSector } : {}),
      state,
      ...(reason ? { reason } : {}),
      // A covered company's note explains a treatment of its figures (a finance arm's debt left out).
      ...(note && (state === "covered-with-notes" || state === "covered" || state === "covered-with-review" || state === "covered-different-lens") ? { note } : {}),
      // Why a company's figures need review, in one line naming the driver. A company on a different lens keeps the
      // reason when its statements themselves failed a check.
      ...(review && (state === "covered-with-review" || state === "covered-different-lens") ? { review } : {}),
      // A review that is the stability or extremes check's alone, which leaves the lead method as it is.
      ...(review && reviewKeepsLead && state === "covered-with-review" ? { reviewKeepsLead } : {}),
      // Why a company is valued on a different lens than the DCF.
      ...(lens && state === "covered-different-lens" ? { lens } : {}),
      // The terminal-value rule's lead at this release, which the band from 88% to 90% keeps (lens.ts, terminalRule).
      ...(terminalComps === true && state.startsWith("covered") ? { terminalComps } : {}),
      ...(featured ? { featured } : {}),
    })),
  };
  await writeFile(INDEX_PATH, `${JSON.stringify(index)}\n`);
}

export function countByState(manifest: Manifest): Record<CoverageState, number> {
  const counts: Record<CoverageState, number> = { covered: 0, "covered-with-notes": 0, "covered-with-review": 0, "covered-different-lens": 0, pending: 0, "not-covered": 0 };
  for (const entry of manifest.entries) counts[entry.state] += 1;
  return counts;
}

export const byState = (a: ManifestEntry, b: ManifestEntry): number => STATE_ORDER[a.state] - STATE_ORDER[b.state];
