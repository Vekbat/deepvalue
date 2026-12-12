// =============================================================================
// THE WEEKLY REFRESH: ITS PURE PARTS
// What scripts/universe/refresh.ts and capture.ts decide without touching the
// disk or the network, so each rule has a test (tests/scripts/refresh.test.ts):
// which companies have filed since their snapshot, the share splits a fresh
// capture must be restated for again, which hand-read text figures a newer
// filing has made stale, and what moved between two runs of the report.
// =============================================================================

import type { CompanyFinancials, FilingRef } from "../../src/data/model";
import { applySplit, SPLIT_WARNING, splitsToApply, type StockSplit } from "../../src/data/mapping/splits";

// ── Splits ──────────────────────────────────────────────────────────────────

/**
 * The splits a saved snapshot was restated for, read back from the warning applySplit leaves on it ("The shares split
 * 8-for-1 (split effective 2026-11-20), …"). A capture rebuilds the statements from the filings, which are still on the
 * old basis until the company files after the split, so without these the restatement is lost (SanDisk's 8-for-1 of
 * November 20, 2026, after its October 2 balance sheet).
 */
export function savedSplits(financials: Pick<CompanyFinancials, "warnings"> | null | undefined): StockSplit[] {
  const out: StockSplit[] = [];
  for (const warning of financials?.warnings ?? []) {
    if (warning.code !== SPLIT_WARNING) continue;
    const match = /split (\d+)-for-(\d+) \(split effective (\d{4}-\d{2}-\d{2})\)/.exec(warning.message);
    if (!match) continue;
    out.push({ numerator: Number(match[1]), denominator: Number(match[2]), date: match[3]! });
  }
  return out;
}

/**
 * Restates a fresh capture for the splits its previous snapshot carried, where they are still due: after the new
 * latest balance sheet and on or before the saved price's date. A capture that already holds a balance sheet dated
 * after the split (the company has filed on the new basis) needs none. Mutates `fresh`; returns what was applied.
 */
export function carrySplits(previous: Pick<CompanyFinancials, "warnings"> | null | undefined, fresh: CompanyFinancials, priceDate: string): { split: StockSplit; restated: number }[] {
  const due = splitsToApply(fresh, savedSplits(previous), priceDate);
  return due.map((split) => ({ split, restated: applySplit(fresh, split) }));
}

// ── New filings ─────────────────────────────────────────────────────────────

/** The SEC's list of a company's filings (data.sec.gov/submissions/CIK##########.json), the part read here. */
export interface SubmissionsRecent {
  filings?: { recent?: { accessionNumber?: string[]; form?: string[]; filingDate?: string[] } };
}

/** The reports a snapshot's statements are built from: annual and quarterly, and their transition and amended forms. */
const PERIODIC = /^10-(K|Q|KT)(\/A)?$/;

/**
 * The company's latest annual or quarterly report when the saved snapshot was built before it: filed after every
 * periodic filing the snapshot cites, and not itself cited. Null when the snapshot is up to date.
 */
export function newPeriodicFiling(submissions: SubmissionsRecent, saved: readonly FilingRef[]): FilingRef | null {
  const recent = submissions.filings?.recent;
  let latest: FilingRef | null = null;
  (recent?.form ?? []).forEach((form, i) => {
    const accession = recent?.accessionNumber?.[i];
    const filed = recent?.filingDate?.[i];
    if (!PERIODIC.test(form) || form.endsWith("/A") || !accession || !filed) return;
    if (!latest || filed > latest.filed) latest = { accession, form, filed };
  });
  if (!latest) return null;
  const found = latest as FilingRef;
  if (saved.some((filing) => filing.accession === found.accession)) return null;
  const savedLatest = saved.filter((filing) => PERIODIC.test(filing.form)).reduce((max, filing) => (filing.filed > max ? filing.filed : max), "");
  return found.filed > savedLatest ? found : null;
}

/**
 * The period a company has filed for that its snapshot's statements do not reach yet (the SEC's company facts lag a
 * filing by days, sometimes weeks): the snapshot's own record of its latest filed period, against its latest quarter
 * or year, as the history gate reads them. Such a company is captured again each week until the facts carry it.
 */
export function filedPeriodNotInData(company: CompanyFinancials): string | null {
  const filed = company.source?.latestFiledPeriod;
  const latest = [company.quarterly.incomeStatements.at(-1)?.date, company.annual.incomeStatements.at(-1)?.date].filter(Boolean).sort().at(-1);
  if (!filed || !latest) return null;
  return Date.parse(filed) - Date.parse(latest) > 7 * 86_400_000 ? `filed for ${filed}, data ends ${latest}` : null;
}

// ── Text figures read by hand ───────────────────────────────────────────────

/** One figure read by hand from a filing's text, as every text file under src/data/sector/text gives it. */
export interface TextFigure {
  file: string;
  ticker: string;
  figure: string;
  /** The period the figure is for: a fiscal year's end, or a quarter's. */
  period: string;
  accession: string;
  /** The form it was read from, where the file says. */
  form?: string;
}

/** The figures in one text file, whatever its shape (a list, or a list under `entries` or `figures`). */
export function textFiguresIn(file: string, data: unknown): TextFigure[] {
  const rows: unknown[] = Array.isArray(data) ? data : ((data as { entries?: unknown[] }).entries ?? (data as { figures?: unknown[] }).figures ?? []);
  const fileFigure = (data as { figure?: string }).figure;
  const out: TextFigure[] = [];
  for (const row of rows as Record<string, unknown>[]) {
    const ticker = typeof row.ticker === "string" ? row.ticker : null;
    const period = typeof row.periodEnd === "string" ? row.periodEnd : typeof row.period === "string" ? row.period : null;
    if (!ticker || !period) continue;
    const figure = typeof row.figure === "string" ? row.figure : typeof row.line === "string" ? row.line : (fileFigure ?? file.replace(/\.json$/, ""));
    out.push({ file, ticker, figure, period, accession: String(row.accession ?? ""), ...(typeof row.form === "string" ? { form: row.form } : {}) });
  }
  return out;
}

export interface StaleTextFigure extends TextFigure {
  /** The later period the company has now filed for. */
  latest: string;
}

/**
 * The text figures a newer filing has made stale: an annual figure once the snapshot holds a later fiscal year, a
 * quarter's once it holds a later balance sheet. A file may keep earlier years of a figure beside the latest (a
 * history): only the latest read of each company's figure is judged. The form is the figure's own, else the form of
 * the snapshot's filing with its accession, else annual. These are read by hand, so the refresh lists them rather
 * than guessing.
 */
export function staleTextFigures(figures: readonly TextFigure[], snapshots: ReadonlyMap<string, CompanyFinancials>): StaleTextFigure[] {
  const latestRead = new Map<string, TextFigure>();
  for (const figure of figures) {
    const key = `${figure.file}|${figure.ticker}|${figure.figure}`;
    const seen = latestRead.get(key);
    if (!seen || figure.period > seen.period) latestRead.set(key, figure);
  }
  const out: StaleTextFigure[] = [];
  for (const figure of latestRead.values()) {
    const company = snapshots.get(figure.ticker);
    if (!company) continue;
    const form = figure.form ?? company.filings.find((filing) => filing.accession === figure.accession)?.form ?? "10-K";
    const latest = form.startsWith("10-Q")
      ? (company.ltm.balanceSheet?.date ?? company.quarterly.balanceSheets.at(-1)?.date ?? company.annual.balanceSheets.at(-1)?.date ?? null)
      : (company.annual.incomeStatements.at(-1)?.date ?? company.annual.balanceSheets.at(-1)?.date ?? null);
    // A fiscal year that ends a few days off the calendar (a 52- or 53-week year) is the same year.
    if (latest && Date.parse(latest) - Date.parse(figure.period) > 20 * 86_400_000) out.push({ ...figure, latest });
  }
  return out;
}

// ── What moved ──────────────────────────────────────────────────────────────

/** A company's state and default value as one run of the report left them. */
export interface CompanyValue {
  state: string;
  /** The headline value per share: the base DCF for an operating company, the kind's headline for the others. */
  value: number | null;
  method: string;
  price: number | null;
  /** The data gates it fails (the price gate left out). */
  failedGates: string[];
}

export interface Moves {
  states: { ticker: string; from: string; to: string }[];
  values: { ticker: string; method: string; previousMethod?: string; from: number | null; to: number | null; change: number | null }[];
  gates: { ticker: string; newlyFailing: string[]; nowPassing: string[] }[];
  added: string[];
  removed: string[];
}

/** What moved between two runs of the report: every change of state, each value that moved more than `threshold` (0.1 is 10%), gates. */
export function movesBetween(before: Record<string, CompanyValue>, after: Record<string, CompanyValue>, threshold: number): Moves {
  const moves: Moves = { states: [], values: [], gates: [], added: [], removed: [] };
  for (const ticker of Object.keys(before)) if (!after[ticker]) moves.removed.push(ticker);
  for (const [ticker, now] of Object.entries(after)) {
    const was = before[ticker];
    if (!was) {
      moves.added.push(ticker);
      continue;
    }
    if (was.state !== now.state) moves.states.push({ ticker, from: was.state, to: now.state });
    const from = was.value;
    const to = now.value;
    const finite = (x: number | null): x is number => x !== null && Number.isFinite(x);
    if (finite(from) && finite(to)) {
      const change = from !== 0 ? to / from - 1 : to === 0 ? 0 : Infinity;
      if (Math.abs(change) > threshold || was.method !== now.method) moves.values.push({ ticker, method: now.method, ...(was.method !== now.method ? { previousMethod: was.method } : {}), from, to, change: Number.isFinite(change) ? Math.round(change * 1000) / 1000 : null });
    } else if (finite(from) !== finite(to)) moves.values.push({ ticker, method: now.method, ...(was.method !== now.method ? { previousMethod: was.method } : {}), from, to, change: null });
    const newlyFailing = now.failedGates.filter((gate) => !was.failedGates.includes(gate));
    const nowPassing = was.failedGates.filter((gate) => !now.failedGates.includes(gate));
    if (newlyFailing.length || nowPassing.length) moves.gates.push({ ticker, newlyFailing, nowPassing });
  }
  moves.values.sort((a, b) => Math.abs(b.change ?? Infinity) - Math.abs(a.change ?? Infinity));
  return moves;
}

/** Keys that change on every run whatever the data: when a file was fetched, captured or written. */
const VOLATILE_KEYS = new Set(["retrievedAt", "capturedAt", "written", "retrieved"]);

/**
 * A JSON document with the keys that only stamp a run taken out, for telling a real change from a re-stamp. The
 * manifest's and the index's own date and description, which name the day the list was read, go too, and so do keys
 * whose value is null. Keys are compared in order, arrays as they are.
 */
export function withoutStamps(value: unknown, top = true): unknown {
  if (Array.isArray(value)) return value.map((item) => withoutStamps(item, false));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  // In key order: a file written with its keys in another order holds the same data.
  for (const [key, inner] of Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    // A line saved as null and a line not saved at all read the same (a line the mapping added since the last capture).
    if (VOLATILE_KEYS.has(key) || inner === null) continue;
    if (top && (key === "asOf" || key === "description") && Array.isArray((value as { entries?: unknown }).entries)) continue;
    out[key] = withoutStamps(inner, false);
  }
  return out;
}

/** True when two versions of a saved JSON file differ only in their stamps. */
export function sameButStamps(before: string, after: string): boolean {
  if (before === after) return true;
  try {
    return JSON.stringify(withoutStamps(JSON.parse(before))) === JSON.stringify(withoutStamps(JSON.parse(after)));
  } catch {
    return false;
  }
}
