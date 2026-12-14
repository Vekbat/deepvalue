// =============================================================================
// SEC COMPANY FACTS → CANONICAL COMPANY FINANCIALS
//
// Pure: takes the JSON the SEC serves and returns the canonical model. No
// network, no clock, no file access, so it can be tested on saved responses.
//
// What it does, in order:
//   1. Works out the company's fiscal years and quarter ends from its filings.
//   2. Reads each line for each period, trying the tags in lineItems.ts.
//   3. Derives what is not reported: fourth quarters (full year less nine
//      months), last twelve months, and lines such as EBITDA and net debt.
//   4. Checks that each balance sheet balances and each cash flow statement
//      sums to the change in cash, and lists every line it could not find.
// =============================================================================

import { calendarTransition, TRANSITION_NOTE } from "./calendarTransition";
import {
  balanceSheet,
  cashFlowStatement,
  incomeStatement,
  type StatementPeriod,
} from "@/engines/shared/financials";
import type {
  CompanyFinancials,
  CompanyIdentity,
  DataWarning,
  FilingRef,
  SourcedBalanceSheet,
  SourcedCashFlowStatement,
  SourcedIncomeStatement,
  SourcedValue,
  WarningSeverity,
} from "../model";
import { CALENDAR_ANCHOR_TAGS, rulesFor, type LineRule, type TagCandidate } from "./lineItems";
import { NET_INTEREST_FORMULA } from "./formulas";
import { separationFor } from "./separations";
import { sharesByClass } from "./shareClasses";
import type { InstanceFact } from "../providers/edgar/instance";
import { buildSector, type SectorRead } from "./sector";
import type { CompanyKind } from "../kinds";
import type { SectorHeader } from "../sector";

// ── SEC response shapes ─────────────────────────────────────────────────────

/** Forms whose figures are never read: proxy and information statements. */
const PROXY_FORM = /14[AC]$/;

export interface RawFact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number | null;
  fp?: string | null;
  form?: string | null;
  filed: string;
  /** Set when a fact's period was corrected here, e.g. a full-year figure tagged with a fourth-quarter period. */
  note?: string;
  /**
   * Set when the fact was read from a filing's own XBRL instance rather than the SEC's company facts (see
   * mapping/supplements.ts): the concept(s) it came from, which its source names instead of the tag it is filed under.
   */
  concept?: { taxonomy: string; tag: string };
  /** The registrant whose filing it is, when not the company's own (a parent's segment figures). */
  cik?: string;
}

export interface CompanyFactsJson {
  entityName?: string;
  facts: Record<string, Record<string, { units?: Record<string, RawFact[]> }>>;
}

export class UnsupportedCompanyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedCompanyError";
  }
}

export interface BuildOptions {
  identity: CompanyIdentity;
  facts: CompanyFactsJson;
  /** When the facts were fetched, ISO timestamp. */
  retrievedAt: string;
  /** Fiscal years to return. */
  annualYears?: number;
  /** Fiscal quarters to return. */
  quarters?: number;
  /**
   * The company's kind. A bank, insurer, REIT or sum-of-the-parts company need not report revenue (a bank reports
   * interest and fee income instead); its own lines are read by mapping/sector. Absent means operating.
   */
  kind?: CompanyKind;
  /**
   * The latest filing's share facts by class (mapping/shareClasses.ts), read from its own XBRL by the provider when
   * the company facts give no share count for the latest balance sheet.
   */
  shareClasses?: ShareClassFiling;
}

/** A filing's facts for the share count by class, and the filing they came from. */
export interface ShareClassFiling {
  accession: string;
  form: string;
  filed: string;
  facts: InstanceFact[];
}

// ── Dates ───────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const time = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const daysApart = (a: string, b: string): number => Math.round((time(b) - time(a)) / DAY_MS);
const shiftDays = (date: string, days: number): string =>
  new Date(time(date) + days * DAY_MS).toISOString().slice(0, 10);
/** Period starts are matched with a little slack: 52/53-week years move by a few days. */
const START_SLACK_DAYS = 10;

// ── Fact lookup ─────────────────────────────────────────────────────────────

/**
 * A restatement that flips only the sign of a figure is a tagging slip (AMD's 2023 10-K re-tagged its 2021
 * investing and financing cash flows positive). When more filings state the opposite sign, with the same
 * magnitude exactly, the latest of those wins; a real restatement changes the magnitude and is kept.
 */
function majoritySign(best: RawFact, rows: RawFact[]): RawFact {
  if (best.val === 0) return best;
  const same = rows.filter((row) => row.val === best.val).length;
  const opposite = rows.filter((row) => row.val === -best.val);
  if (opposite.length <= same) return best;
  return opposite.reduce((latest, row) => (row.filed > latest.filed ? row : latest));
}

/** A restatement by one of these factors is a figure tagged in thousands (or millions) as dollars, or the reverse. */
const SCALE_SLIPS = [1_000, 1_000_000, 1 / 1_000, 1 / 1_000_000] as const;

/**
 * A restatement that changes a figure by a factor of a thousand or a million exactly is a scale slip: Coherent's
 * 10-K for fiscal 2025 re-tagged its fiscal 2023 D&A of 681.7m as 681,687m (the thousands it prints, tagged as
 * millions). No business restates a figure a thousandfold, so when more filings state it on the other scale, the
 * latest of those wins, with a note; a lone restatement against a lone original is left as filed.
 */
function majorityScale(best: RawFact, rows: RawFact[]): RawFact {
  if (best.val === 0) return best;
  const filings = (match: (row: RawFact) => boolean): Set<string> => new Set(rows.filter(match).map((row) => row.accn));
  const same = filings((row) => row.val === best.val).size;
  for (const factor of SCALE_SLIPS) {
    const target = best.val / factor;
    const isOther = (row: RawFact): boolean => Math.abs(row.val - target) <= 0.001 * Math.abs(target);
    if (filings(isOther).size <= same) continue;
    const latest = rows.filter(isOther).reduce((a, b) => (b.filed > a.filed ? b : a));
    const note = `a later filing (${best.form ?? "report"} filed ${best.filed}) tagged it ${factor > 1 ? factor.toLocaleString("en-US") : (1 / factor).toLocaleString("en-US")} times ${factor > 1 ? "larger" : "smaller"}, a scale slip; the figure the other filings give is kept`;
    return { ...latest, note: latest.note ? `${latest.note}; ${note}` : note };
  }
  return best;
}

/** A period this long is a fiscal year (52 or 53 weeks, less slack). */
const FULL_YEAR_DAYS = 340;
/** Forms that are annual reports. */
const ANNUAL_REPORT = /^(10-K|20-F|40-F)/;

class FactIndex {
  private readonly byTag = new Map<string, Map<string, RawFact[]>>();
  readonly filings: FilingRef[] = [];
  private readonly filingNumbers = new Map<string, number>();
  /** Shares outstanding as the cover page of each filing states them (dei taxonomy). */
  readonly coverPageShares: RawFact[];

  constructor(json: CompanyFactsJson) {
    for (const [tag, concept] of Object.entries(json.facts["us-gaap"] ?? {})) {
      for (const [unit, rows] of Object.entries(concept.units ?? {})) {
        const byEnd = new Map<string, RawFact[]>();
        for (const row of rows) {
          if (typeof row.val !== "number" || !row.end || !row.filed) continue;
          // Proxy and information statements (DEF 14A, PRE 14A, DEFA14A, DEF 14C) tag net income in their
          // pay-versus-performance tables, often rounded or unscaled, and are filed after the 10-K, so as the
          // latest filing they would win. Arista's fiscal 2025 net income came out as 3,511 dollars this way.
          if (row.form && PROXY_FORM.test(row.form)) continue;
          const list = byEnd.get(row.end);
          if (list) list.push(row);
          else byEnd.set(row.end, [row]);
        }
        this.byTag.set(`${tag}|${unit}`, byEnd);
      }
    }
    this.coverPageShares = (json.facts.dei?.EntityCommonStockSharesOutstanding?.units?.shares ?? []).filter(
      (row) =>
        typeof row.val === "number" && row.val > 0 && Boolean(row.end) && Boolean(row.filed) && !(row.form && PROXY_FORM.test(row.form)),
    );
  }

  has(tag: string, unit: string): boolean {
    return this.byTag.has(`${tag}|${unit}`);
  }

  all(tag: string, unit: string): RawFact[] {
    return [...(this.byTag.get(`${tag}|${unit}`)?.values() ?? [])].flat();
  }

  /**
   * The value for a period. When a figure was restated, the most recently filed version wins. A year's figure is
   * the annual report's when there is one: a quarterly report's twelve-month figure is at most a repeat of it, and
   * can be a quarter tagged with the year's dates (Comfort Systems' first-quarter 2026 10-Q gave the first quarter
   * of 2025, revenue 1,831m, the context of the whole of 2025, against 9,102m in the 10-K).
   */
  duration(tag: string, unit: string, start: string, end: string): RawFact | null {
    const rows = this.byTag.get(`${tag}|${unit}`)?.get(end);
    if (!rows) return null;
    const matching = rows.filter((row) => row.start && Math.abs(daysApart(row.start, start)) <= START_SLACK_DAYS);
    const annual = daysApart(start, end) >= FULL_YEAR_DAYS ? matching.filter((row) => ANNUAL_REPORT.test(row.form ?? "")) : [];
    const pool = annual.length ? annual : matching;
    const best = pool.reduce<RawFact | null>((latest, row) => (!latest || row.filed > latest.filed ? row : latest), null);
    return best ? majorityScale(majoritySign(best, pool), pool) : null;
  }

  /** The value for a period as one filing states it. */
  durationIn(tag: string, unit: string, start: string, end: string, accession: string): RawFact | null {
    const rows = this.byTag.get(`${tag}|${unit}`)?.get(end) ?? [];
    return rows.find((row) => row.accn === accession && row.start && Math.abs(daysApart(row.start, start)) <= START_SLACK_DAYS) ?? null;
  }

  /** Every value filed for a period, oldest filing first. */
  durationsFor(tag: string, unit: string, start: string, end: string): RawFact[] {
    return (this.byTag.get(`${tag}|${unit}`)?.get(end) ?? [])
      .filter((row) => row.start && Math.abs(daysApart(row.start, start)) <= START_SLACK_DAYS)
      .sort((a, b) => a.filed.localeCompare(b.filed));
  }

  /** The most recently filed value for a period of `minDays` to `maxDays` ending on `end`, whatever its start. */
  endingAt(tag: string, unit: string, end: string, minDays: number, maxDays: number): RawFact | null {
    let best: RawFact | null = null;
    for (const row of this.byTag.get(`${tag}|${unit}`)?.get(end) ?? []) {
      if (!row.start) continue;
      const length = daysApart(row.start, end) + 1;
      if (length < minDays || length > maxDays) continue;
      if (!best || row.filed > best.filed) best = row;
    }
    return best;
  }

  /**
   * A few 10-Ks give a full-year figure the fourth quarter's period (L3Harris's 2025 revenue). Where the
   * same 10-K also tags the full year with the same value, the quarter fact is dropped, so the quarter is
   * derived as the year less nine months. Where there is no full-year fact and the figure is 1.15 to 1.6
   * times the nine months, it is taken as the year.
   */
  correctFourthQuarters(years: FiscalYear[]): void {
    for (const [key, byEnd] of this.byTag) {
      const [tag, unit] = key.split("|") as [string, string];
      // Amounts only: a fourth quarter's average share count is rightly close to the year's.
      if (unit !== "USD") continue;
      for (const year of years) {
        const nineMonthsEnd = year.quarterEnds[2];
        if (!year.end || !nineMonthsEnd) continue;
        const rows = byEnd.get(year.end);
        if (!rows) continue;
        const nineMonths = this.duration(tag, unit, year.start, nineMonthsEnd);
        if (!nineMonths || nineMonths.val === 0) continue;
        const full = this.duration(tag, unit, year.start, year.end);
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          const row = rows[i]!;
          if (!row.start || !isAnnualForm(row.form)) continue;
          const length = daysApart(row.start, row.end) + 1;
          if (length < 77 || length > 100) continue;
          if (full) {
            const sameAsYear = Math.abs(row.val - full.val) <= 0.005 * Math.abs(full.val);
            if (sameAsYear && Math.abs(nineMonths.val) > 0.05 * Math.abs(full.val)) rows.splice(i, 1);
          } else {
            const ratio = row.val / nineMonths.val;
            if (ratio >= 1.15 && ratio <= 1.6) {
              rows[i] = { ...row, start: year.start, note: "the filing gave the full-year figure a fourth-quarter period" };
            }
          }
        }
      }
    }
  }

  /** Every point-in-time US dollar fact at a date, from every filing, with its tag. */
  instantsAt(date: string, unit = "USD"): { tag: string; fact: RawFact }[] {
    const out: { tag: string; fact: RawFact }[] = [];
    for (const [key, byEnd] of this.byTag) {
      const [tag, keyUnit] = key.split("|") as [string, string];
      if (keyUnit !== unit) continue;
      for (const fact of byEnd.get(date) ?? []) if (!fact.start) out.push({ tag, fact });
    }
    return out;
  }

  /** Point-in-time US dollar facts dated after a date, as [tag, fact]. */
  *instantsAfter(date: string, unit = "USD"): Generator<{ tag: string; fact: RawFact }> {
    for (const [key, byEnd] of this.byTag) {
      const [tag, keyUnit] = key.split("|") as [string, string];
      if (keyUnit !== unit) continue;
      for (const [end, rows] of byEnd) {
        if (end <= date) continue;
        for (const fact of rows) if (!fact.start) yield { tag, fact };
      }
    }
  }

  /** The most recently filed value at a date among those that pass a test. */
  instantWhere(tag: string, unit: string, date: string, accept: (fact: RawFact) => boolean): RawFact | null {
    let best: RawFact | null = null;
    for (const row of this.byTag.get(`${tag}|${unit}`)?.get(date) ?? []) {
      if (row.start || !accept(row)) continue;
      if (!best || row.filed > best.filed) best = row;
    }
    return best;
  }

  /** The value at a date. */
  instant(tag: string, unit: string, date: string): RawFact | null {
    const rows = this.byTag.get(`${tag}|${unit}`)?.get(date);
    if (!rows) return null;
    let best: RawFact | null = null;
    const matching: RawFact[] = [];
    for (const row of rows) {
      if (row.start) continue;
      matching.push(row);
      if (!best || row.filed > best.filed) best = row;
    }
    return best ? majorityScale(majoritySign(best, matching), matching) : null;
  }

  filingNumber(fact: RawFact): number {
    const known = this.filingNumbers.get(fact.accn);
    if (known !== undefined) return known;
    const number = this.filings.length;
    this.filings.push({ accession: fact.accn, form: fact.form ?? "", filed: fact.filed, ...(fact.cik ? { cik: fact.cik } : {}) });
    this.filingNumbers.set(fact.accn, number);
    return number;
  }
}

// ── Fiscal calendar ─────────────────────────────────────────────────────────

interface FiscalYear {
  label: number;
  start: string;
  /** Null for the fiscal year in progress. */
  end: string | null;
  /** End dates of the first three quarters; null where the filings do not show one. */
  quarterEnds: (string | null)[];
}

type Quarter = 1 | 2 | 3 | 4;

const isAnnualForm = (form: string | null | undefined): boolean => (form ?? "").startsWith("10-K");

const annualBasis = (full: RawFact) => full.form === "8-K"
  ? `Unaudited calendar year (8-K ${full.accn}, Exhibit 99.1)`
  : "Fiscal year";

function mostCommon<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function buildCalendar(index: FactIndex): FiscalYear[] {
  const anchorRows = CALENDAR_ANCHOR_TAGS.flatMap((tag) => index.all(tag, "USD")).filter(
    (row): row is RawFact & { start: string } => Boolean(row.start),
  );

  // Fiscal years: twelve-month periods reported in annual filings.
  const yearRows = anchorRows.filter((row) => {
    const length = daysApart(row.start, row.end) + 1;
    return isAnnualForm(row.form) && length >= 350 && length <= 380;
  });
  const byEnd = new Map<string, (RawFact & { start: string })[]>();
  for (const row of yearRows) {
    const list = byEnd.get(row.end);
    if (list) list.push(row);
    else byEnd.set(row.end, [row]);
  }

  const kept: { start: string; end: string; rows: RawFact[] }[] = [];
  for (const end of [...byEnd.keys()].sort()) {
    const rows = byEnd.get(end)!;
    const candidate = { start: mostCommon(rows.map((row) => row.start))!, end, rows };
    const previous = kept[kept.length - 1];
    if (previous && daysApart(previous.end, end) < 300) {
      // Two year-long periods ending close together: keep the better attested one.
      if (rows.length > previous.rows.length) kept[kept.length - 1] = candidate;
    } else {
      kept.push(candidate);
    }
  }
  if (kept.length === 0) return [];

  // The company's own name for its latest fiscal year, from the filing that first reported it.
  const latest = kept[kept.length - 1]!;
  const original = [...latest.rows].sort((a, b) => a.filed.localeCompare(b.filed))[0];
  const latestLabel = original?.fy ?? Number(latest.end.slice(0, 4));

  const quarterEndsWithin = (start: string, end: string | null): (string | null)[] => {
    const slots: string[][] = [[], [], []];
    for (const row of anchorRows) {
      if (end !== null && daysApart(row.end, end) < 20) continue;
      if (daysApart(start, row.start) < -START_SLACK_DAYS || daysApart(start, row.end) < 60) continue;
      const length = daysApart(row.start, row.end) + 1;
      const fromYearStart = Math.abs(daysApart(start, row.start)) <= START_SLACK_DAYS;
      // Thirteen weeks for most; a 16- or 17-week first quarter (Kroger) when it starts the year.
      const isQuarter = (length >= 80 && length <= 100) || (fromYearStart && length >= 105 && length <= 120);
      const isYearToDate = fromYearStart && ((length >= 170 && length <= 195) || (length >= 260 && length <= 290));
      if (!isQuarter && !isYearToDate) continue;
      const slot = Math.round((daysApart(start, row.end) + 1) / 91.31);
      if (slot >= 1 && slot <= 3) slots[slot - 1]!.push(row.end);
    }
    return slots.map((ends) => mostCommon(ends) ?? null);
  };

  const years: FiscalYear[] = kept.map((year, i) => ({
    label: latestLabel - (kept.length - 1 - i),
    start: year.start,
    end: year.end,
    quarterEnds: quarterEndsWithin(year.start, year.end),
  }));

  // The fiscal year in progress, if any quarter of it has been filed.
  const currentStart = shiftDays(latest.end, 1);
  const currentQuarterEnds = quarterEndsWithin(currentStart, null);
  if (currentQuarterEnds.some((end) => end !== null)) {
    years.push({ label: latestLabel + 1, start: currentStart, end: null, quarterEnds: currentQuarterEnds });
  }

  return years;
}

const quarterEnd = (year: FiscalYear, quarter: Quarter): string | null =>
  quarter === 4 ? year.end : (year.quarterEnds[quarter - 1] ?? null);

const quarterStart = (year: FiscalYear, quarter: Quarter): string | null => {
  if (quarter === 1) return year.start;
  const previousEnd = quarterEnd(year, (quarter - 1) as Quarter);
  return previousEnd ? shiftDays(previousEnd, 1) : null;
};

// ── Reading values ──────────────────────────────────────────────────────────

export type Lines = Record<string, SourcedValue | null>;

export const derived = (value: number, formula: string, tag?: string): SourcedValue => ({
  value,
  source: { kind: "derived", formula, ...(tag === "ProfitLoss" ? { consolidatedProfit: true } : {}) },
});

class Resolver {
  /** The fiscal years (by start date) whose first-quarter revenue a later filing restated: a business sold or spun off. */
  private readonly restatedFirstQuarters = new Set<string>();

  constructor(private readonly index: FactIndex) {}

  /**
   * Marks the years whose first quarter a later filing restated, from revenue: only there are the other lines' first
   * quarters put on the later basis too, so a rounding difference in a small line (a minority share of 1m against 0)
   * never moves a quarter on its own.
   */
  findRestatedFirstQuarters(revenueRule: LineRule, years: FiscalYear[]): void {
    for (const year of years) {
      const start = quarterStart(year, 1);
      const end = quarterEnd(year, 1);
      if (!start || !end) continue;
      const restated = revenueRule.candidates.some((candidate) => {
        const direct = this.index.duration(candidate.tag, revenueRule.unit, start, end);
        return direct !== null && direct.val > 0 && this.restatedFirstQuarter(revenueRule, candidate, year, direct, true) !== null;
      });
      if (restated) this.restatedFirstQuarters.add(year.start);
    }
  }

  private reported(candidate: TagCandidate, fact: RawFact): SourcedValue {
    return {
      value: fact.val * (candidate.sign ?? 1),
      source: {
        kind: "reported",
        taxonomy: fact.concept?.taxonomy ?? "us-gaap",
        tag: fact.concept?.tag ?? candidate.tag,
        filing: this.index.filingNumber(fact),
        ...(fact.start ? { start: fact.start } : {}),
        end: fact.end,
        ...(candidate.note || fact.note ? { note: [candidate.note, fact.note].filter(Boolean).join("; ") } : {}),
      },
    };
  }

  /** Year-to-date value at the end of a quarter; the full year for quarter four. */
  private yearToDate(rule: LineRule, candidate: TagCandidate, year: FiscalYear, quarter: Quarter): RawFact | null {
    const end = quarterEnd(year, quarter);
    return end ? this.index.duration(candidate.tag, rule.unit, year.start, end) : null;
  }

  private quarterFor(rule: LineRule, candidate: TagCandidate, year: FiscalYear, quarter: Quarter): SourcedValue | null {
    const start = quarterStart(year, quarter);
    const end = quarterEnd(year, quarter);
    if (!end) return null;

    if (start) {
      const direct = this.index.duration(candidate.tag, rule.unit, start, end);
      if (direct) return (quarter === 1 && rule.additive ? this.restatedFirstQuarter(rule, candidate, year, direct) : null) ?? this.reported(candidate, direct);
    }
    // The quarter's start is unknown when the previous quarter's filing is missing from the SEC's data, or
    // the quarter does not begin where expected: a three-month figure ending on the quarter end will do.
    const threeMonths = (): SourcedValue | null => {
      const fact = this.index.endingAt(candidate.tag, rule.unit, end, 77, 100);
      return fact ? this.reported(candidate, fact) : null;
    };
    if (!rule.additive) return threeMonths();
    if (quarter === 1) return null;
    if (!start) return threeMonths();

    const sign = candidate.sign ?? 1;
    const cumulative = this.yearToDate(rule, candidate, year, quarter);
    if (!cumulative) return null;
    const span = quarter === 4 ? annualBasis(cumulative) : "Year-to-date";

    const priorCumulative = this.yearToDate(rule, candidate, year, (quarter - 1) as Quarter);
    if (priorCumulative) {
      return derived(
        (cumulative.val - priorCumulative.val) * sign,
        `${span} to ${cumulative.end} less year-to-date to ${priorCumulative.end} (${candidate.tag})`,
        candidate.tag,
      );
    }

    // No cumulative figure for the prior quarter: subtract the earlier quarters one by one.
    let earlier = 0;
    for (let q = 1; q < quarter; q += 1) {
      const value = this.quarterFor(rule, candidate, year, q as Quarter);
      if (!value) return null;
      earlier += value.value;
    }
    return derived(
      cumulative.val * sign - earlier,
      `${span} to ${cumulative.end} less the earlier quarters (${candidate.tag})`,
      candidate.tag,
    );
  }

  /**
   * A first quarter a later filing restated: when a business is sold or spun off, the next 10-Q restates its six months
   * and its second quarter without it, but no filing restates the first quarter on its own. The six months less the
   * second quarter, both from that later filing, put the first quarter on the same basis as the rest of the year, when
   * they differ from the figure as first filed by more than 2% (Becton Dickinson's first quarter of fiscal 2026: 5,252m
   * as filed, 4,486m once its 10-Q for the half year left out the biosciences and diagnostics business; Aptiv's first
   * quarter of 2026, 5,086m as filed, 3,032m without its Electrical Distribution Systems).
   */
  private restatedFirstQuarter(rule: LineRule, candidate: TagCandidate, year: FiscalYear, direct: RawFact, finding = false): SourcedValue | null {
    if (!finding && !this.restatedFirstQuarters.has(year.start)) return null;
    const secondEnd = quarterEnd(year, 2);
    const secondStart = quarterStart(year, 2);
    if (!secondEnd || !secondStart) return null;
    const half = this.index.duration(candidate.tag, rule.unit, year.start, secondEnd);
    if (!half || half.filed <= direct.filed) return null;
    const second = this.index.durationIn(candidate.tag, rule.unit, secondStart, secondEnd, half.accn);
    if (!second) return null;
    const value = half.val - second.val;
    if (value === direct.val || (finding && Math.abs(value - direct.val) <= Math.abs(direct.val) * MIXED_BASIS_TOLERANCE)) return null;
    return derived(
      value * (candidate.sign ?? 1),
      `Six months to ${half.end} less the second quarter, both as the later filing ${half.accn} restates them; the first quarter's own filing gave ${direct.val} (${candidate.tag})`,
      candidate.tag,
    );
  }

  /**
   * The prior year's year-to-date figure must cover the same months as this year's, a year earlier. When a
   * company changes its quarter ends (FedEx's four-month period to September 2026), the prior year's own
   * quarter end does not match, and the matching span is looked for; without one, nothing is returned.
   */
  private sameSpanAYearEarlier(rule: LineRule, candidate: TagCandidate, lastYear: FiscalYear, current: RawFact | null, prior: RawFact | null): RawFact | null {
    if (!current || !prior || !current.start || !prior.start) return prior;
    const span = (row: RawFact): number => daysApart(row.start!, row.end);
    if (Math.abs(daysApart(prior.end, current.end) - 365) <= 10 && Math.abs(span(prior) - span(current)) <= 10) return prior;
    const target = shiftDays(current.end, -365);
    return (
      this.index
        .all(candidate.tag, rule.unit)
        .filter(
          (row) =>
            row.start &&
            Math.abs(daysApart(row.start, lastYear.start)) <= START_SLACK_DAYS &&
            Math.abs(daysApart(row.end, target)) <= 10 &&
            Math.abs(span(row) - span(current)) <= 10,
        )
        .sort((a, b) => b.filed.localeCompare(a.filed))[0] ?? null
    );
  }

  /** The year-to-date value at a quarter end, as reported; for share counts, the weighted average so far this year. */
  yearToDateValue(rule: LineRule, year: FiscalYear, quarter: Quarter): SourcedValue | null {
    return this.pick(rule, (candidate) => {
      const fact = this.yearToDate(rule, candidate, year, quarter);
      return fact ? this.reported(candidate, fact) : null;
    });
  }

  /** Applies the rule's choice among its tags: the first with a value, the largest, or the total. */
  private pick(rule: LineRule, evaluate: (candidate: TagCandidate) => SourcedValue | null): SourcedValue | null {
    const main = rule.candidates.filter((candidate) => !candidate.fallback);
    const pickFrom = (candidates: TagCandidate[]): SourcedValue | null => {
      if (rule.pick === "total") return pickTotal(rule, candidates, evaluate);
      let best: SourcedValue | null = null;
      for (const candidate of candidates) {
        const value = evaluate(candidate);
        if (!value) continue;
        if (rule.pick !== "largest") return value;
        if (!best || Math.abs(value.value) > Math.abs(best.value)) best = value;
      }
      return best;
    };
    return pickFrom(main) ?? (main.length < rule.candidates.length ? pickFrom(rule.candidates.filter((candidate) => candidate.fallback)) : null);
  }

  fullYear(rule: LineRule, year: FiscalYear): SourcedValue | null {
    const end = year.end;
    if (!end) return null;
    return this.pick(rule, (candidate) => {
      const fact = this.index.duration(candidate.tag, rule.unit, year.start, end);
      return fact ? this.reported(candidate, fact) : null;
    });
  }

  quarter(rule: LineRule, year: FiscalYear, quarter: Quarter): SourcedValue | null {
    return this.pick(rule, (candidate) => this.quarterFor(rule, candidate, year, quarter));
  }

  /** Last twelve months: the last full year, plus this year to date, less the same span a year earlier. */
  lastTwelveMonths(rule: LineRule, lastYear: FiscalYear, currentYear: FiscalYear, quarter: Quarter): SourcedValue | null {
    const lastEnd = lastYear.end;
    if (!rule.additive || !lastEnd) return null;
    const single = this.lastTwelveMonthsOneTag(rule, lastYear, currentYear, quarter);
    if (single) return single;
    if (rule.line !== "netIncome") {
      const across = this.lastTwelveMonthsAcrossTags(rule, lastYear, currentYear, quarter);
      if (across || !rule.annualOnly || rule.fromQuarters || rule.pick === "largest") return across;
      // A line read from the annual report whose quarters cannot be rolled forward on one basis (interest paid, its
      // 10-Qs under another tag with no matching comparative): the year's figure stands for the twelve months, as it
      // does where the 10-Qs give none.
      const full = this.fullYear(rule, lastYear);
      return full?.source.kind === "reported"
        ? derived(
            full.value,
            `Fiscal year to ${full.source.end}; the quarterly filings since cannot be rolled forward on the same basis, so nothing is added for them (${full.source.tag})`,
          )
        : null;
    }
    // Net income when the 10-K and the 10-Qs use different tags: the year from one, the year-to-date
    // figures from the other. Only when no part of profit goes to noncontrolling interests, so the tags
    // (profit including them, profit to shareholders, profit to common) all measure the same thing.
    const nci = "NetIncomeLossAttributableToNoncontrollingInterest";
    const spans: [string, string | null][] = [
      [lastYear.start, lastEnd],
      [currentYear.start, quarterEnd(currentYear, quarter)],
      [lastYear.start, quarterEnd(lastYear, quarter)],
    ];
    if (spans.some(([start, end]) => end && (this.index.duration(nci, "USD", start, end)?.val ?? 0) !== 0)) return null;
    let full: { fact: RawFact; candidate: TagCandidate } | null = null;
    let ytd: { current: RawFact; prior: RawFact; candidate: TagCandidate } | null = null;
    for (const candidate of rule.candidates) {
      const fullFact = this.index.duration(candidate.tag, rule.unit, lastYear.start, lastEnd);
      if (!full && fullFact) full = { fact: fullFact, candidate };
      const current = this.yearToDate(rule, candidate, currentYear, quarter);
      const prior = this.sameSpanAYearEarlier(rule, candidate, lastYear, current, this.yearToDate(rule, candidate, lastYear, quarter));
      if (!ytd && current && prior) ytd = { current, prior, candidate };
    }
    if (!full || !ytd) return null;
    return derived(
      full.fact.val * (full.candidate.sign ?? 1) + (ytd.current.val - ytd.prior.val) * (ytd.candidate.sign ?? 1),
      `Fiscal year to ${full.fact.end} (${full.candidate.tag}) plus year-to-date to ${ytd.current.end} less year-to-date to ${ytd.prior.end} (${ytd.candidate.tag})`,
    );
  }

  /**
   * A line the 10-K tags one way and the 10-Qs since another (Cummins' revenue: Revenues in its 2025 10-K, contract
   * revenue in its 2026 10-Qs): the year from the one tag, the year-to-date figures from the other. Only when the two
   * tags measure the same thing: the year's tag gives last year's year-to-date span too, at the figure the other tag
   * gives it now (Cummins' nine months to September 2025, 25,134m under both), so no restatement lies between them.
   * Not for one-off lines read from the annual report alone, nor for lines whose tags are parts of one another.
   */
  private lastTwelveMonthsAcrossTags(rule: LineRule, lastYear: FiscalYear, currentYear: FiscalYear, quarter: Quarter): SourcedValue | null {
    // A line read from the annual report alone may still roll forward across tags where the comparatives corroborate it
    // (interest paid: InterestPaidNet in the 10-K, InterestPaid in the 10-Qs, both giving last year's nine months).
    if (rule.pick === "largest" || rule.fromQuarters) return null;
    const full = this.fullYear(rule, lastYear);
    const source = full?.source;
    if (!full || source?.kind !== "reported") return null;
    const fullTag = rule.candidates.find((candidate) => candidate.tag === source.tag) ?? null;
    if (!fullTag) return null;
    for (const candidate of rule.candidates) {
      if (candidate.tag === fullTag.tag) continue;
      const current = this.yearToDate(rule, candidate, currentYear, quarter);
      const prior = this.sameSpanAYearEarlier(rule, candidate, lastYear, current, this.yearToDate(rule, candidate, lastYear, quarter));
      if (!current || !prior || !prior.start) continue;
      const sameSpan = this.index.duration(fullTag.tag, rule.unit, prior.start, prior.end);
      const priorValue = prior.val * (candidate.sign ?? 1);
      if (!sameSpan || Math.abs(sameSpan.val * (fullTag.sign ?? 1) - priorValue) > Math.abs(priorValue) * CHECK_TOLERANCE) continue;
      return derived(
        full.value + (current.val - prior.val) * (candidate.sign ?? 1),
        `Fiscal year to ${source.end} (${fullTag.tag}) plus year-to-date to ${current.end} less year-to-date to ${prior.end} (${candidate.tag}, which gives that span as ${fullTag.tag} does)`,
      );
    }
    return null;
  }

  private lastTwelveMonthsOneTag(rule: LineRule, lastYear: FiscalYear, currentYear: FiscalYear, quarter: Quarter): SourcedValue | null {
    const lastEnd = lastYear.end!;
    // A tag whose fiscal year is far smaller than the line's own figure for that year is a part of the line, kept
    // in the 10-Qs after the main tag was dropped (Dow's oil and gas spending, 157M of 2,479M of capital spending).
    // Not for lines that take the largest of their tags, whose other tags are parts by design (impairments), nor for
    // the parts a total is tested against (cost of revenue and gross profit for revenue): NetApp's revenue took a part
    // (7,220m against 7,986m) when its cost of revenue, under half the year's revenue, was dropped from the test.
    const yearFigure = rule.pick === "largest" ? 0 : Math.abs(this.fullYear(rule, lastYear)?.value ?? 0);
    const own = new Set(rule.candidates.map((candidate) => candidate.tag));
    return this.pick(rule, (candidate) => {
      const full = this.index.duration(candidate.tag, rule.unit, lastYear.start, lastEnd);
      if (full && own.has(candidate.tag) && yearFigure > 0 && Math.abs(full.val) < yearFigure * 0.5) return null;
      const current = this.yearToDate(rule, candidate, currentYear, quarter);
      const prior = this.sameSpanAYearEarlier(rule, candidate, lastYear, current, this.yearToDate(rule, candidate, lastYear, quarter));
      if (full && rule.annualOnly && !current && !prior) {
        return derived(
          full.val * (candidate.sign ?? 1),
          `Fiscal year to ${full.end}; the quarterly filings since do not report it, so nothing is added for them (${candidate.tag})`,
        );
      }
      // A one-off the quarterly filings report and the annual report did not (an impairment this year): the
      // year-to-date figure, with nothing counted for the rest of last year.
      if (!full && rule.fromQuarters && current && prior) {
        return derived(
          current.val * (candidate.sign ?? 1),
          `Year-to-date to ${current.end}; the annual report to ${lastEnd} does not report it, so nothing is counted for the rest of that year (${candidate.tag})`,
        );
      }
      if (!full || !current || !prior) return null;
      return derived(
        (full.val + current.val - prior.val) * (candidate.sign ?? 1),
        `${annualBasis(full)} to ${full.end} plus year-to-date to ${current.end} less year-to-date to ${prior.end} (${candidate.tag})`,
        candidate.tag,
      );
    });
  }

  /** The value at a date from the most recent filing whose fact passes a test. */
  instantFrom(rule: LineRule, date: string, accept: (fact: RawFact) => boolean): SourcedValue | null {
    return this.pick(rule, (candidate) => {
      const fact = this.index.instantWhere(candidate.tag, rule.unit, date, accept);
      return fact ? this.reported(candidate, fact) : null;
    });
  }

  instant(rule: LineRule, date: string): SourcedValue | null {
    return this.pick(rule, (candidate) => {
      const fact = this.index.instant(candidate.tag, rule.unit, date);
      return fact ? this.reported(candidate, fact) : null;
    });
  }

  /**
   * Lines read together as one schedule (the debt maturity ladder), whole from one filing: among the filings that state
   * any of them at a date from `from` to `to`, the one stating the most of the lines, the latest of those (by date, then
   * by filing). Each line is that filing's figure at its own date, or null where that filing does not state it; never a
   * line from one filing beside a line from another. Null when no filing in the window states any of them. A filing that
   * also states a part of the schedule none of the lines reads (`unread`: a 10-Q's remainder-of-year maturities, not zero) comes
   * after every filing that does not, since its lines would leave that part out.
   */
  wholeSchedule(rules: LineRule[], from: string, to: string, unread: string[] = []): Map<string, SourcedValue | null> | null {
    const read = new Set(rules.flatMap((rule) => rule.candidates.map((candidate) => candidate.tag)));
    const loses = new Set(
      unread
        .filter((tag) => !read.has(tag))
        .flatMap((tag) => this.index.all(tag, "USD"))
        .filter((fact) => !fact.start && fact.val !== 0 && fact.end >= from && fact.end <= to)
        .map((fact) => `${fact.end}|${fact.accn}`),
    );
    const stated = new Map<string, { end: string; accn: string; filed: string; lines: Set<string> }>();
    for (const rule of rules) {
      for (const candidate of rule.candidates) {
        for (const fact of this.index.all(candidate.tag, rule.unit)) {
          if (fact.start || fact.end < from || fact.end > to) continue;
          const key = `${fact.end}|${fact.accn}`;
          const entry = stated.get(key) ?? { end: fact.end, accn: fact.accn, filed: fact.filed, lines: new Set<string>() };
          if (fact.filed > entry.filed) entry.filed = fact.filed;
          entry.lines.add(rule.line);
          stated.set(key, entry);
        }
      }
    }
    const chosen = [...stated.values()].reduce<{ end: string; accn: string; filed: string; lines: Set<string> } | null>((best, entry) => {
      if (!best) return entry;
      const [entryLoses, bestLoses] = [loses.has(`${entry.end}|${entry.accn}`), loses.has(`${best.end}|${best.accn}`)];
      if (entryLoses !== bestLoses) return entryLoses ? best : entry;
      if (entry.lines.size !== best.lines.size) return entry.lines.size > best.lines.size ? entry : best;
      if (entry.end !== best.end) return entry.end > best.end ? entry : best;
      return entry.filed > best.filed ? entry : best;
    }, null);
    if (!chosen) return null;
    return new Map(rules.map((rule) => [rule.line, this.instantFrom(rule, chosen.end, (fact) => fact.accn === chosen.accn)]));
  }
}

/**
 * The debt maturity ladder (us-gaap LongTermDebtMaturitiesRepaymentsOfPrincipal…): a kind's lines on it are read whole
 * from one filing for the last twelve months. A 10-Q often states only the first years, and on calendar years after a
 * remainder-of-year line (Prologis's 10-Q to 2026-09-30: years one to four, from 2027), so its years beside the 10-K's
 * later ones count a year twice or leave one out.
 */
const MATURITY_LADDER = /^LongTermDebtMaturitiesRepaymentsOfPrincipal/;
/** The ladder's first rung in a filing laid out by calendar year: what is left of the current year. */
const LADDER_REMAINDER = ["LongTermDebtMaturitiesRepaymentsOfPrincipalRemainderOfFiscalYear"];
export const isMaturityLadderRule = (rule: LineRule): boolean => rule.statement === "balance" && rule.candidates.some((candidate) => MATURITY_LADDER.test(candidate.tag));

/** How close a tag must come to a sum of the filing's other figures to be taken as the total they add up to. */
const TOTAL_TIE = 0.01;

/**
 * The total among a line's tags, for one period: the tag that the period's own figures add up to (cost of
 * revenue plus gross profit, say), else the largest when the first is plainly a part of it (under half of it,
 * or below the cost of revenue the sums name), else the first.
 */
export function pickTotal(
  rule: Pick<LineRule, "totalOf" | "atLeast">,
  candidates: TagCandidate[],
  evaluate: (candidate: TagCandidate) => SourcedValue | null,
): SourcedValue | null {
  const values = candidates.map(evaluate).filter((value): value is SourcedValue => value !== null);
  if (values.length <= 1) return values[0] ?? null;
  const part = (tags: string[]): number | null => {
    for (const tag of tags) {
      const value = evaluate({ tag });
      if (value) return value.value;
    }
    return null;
  };
  let tied: { value: SourcedValue; gap: number } | null = null;
  for (const sum of rule.totalOf ?? []) {
    const parts = sum.map(part);
    if (parts.some((value) => value === null)) continue;
    const total = parts.reduce<number>((acc, value) => acc + value!, 0);
    if (!(Math.abs(total) > 0)) continue;
    for (const value of values) {
      const gap = Math.abs(value.value - total) / Math.abs(total);
      if (gap <= TOTAL_TIE && (!tied || gap < tied.gap)) tied = { value, gap };
    }
  }
  if (tied) return tied.value;
  const first = values[0]!;
  const largest = values.reduce((a, b) => (b.value > a.value ? b : a));
  const floor = rule.atLeast ? part(rule.atLeast) : null;
  const partial = first.value < largest.value * 0.5 || (floor !== null && first.value < floor && largest.value >= floor);
  return partial ? largest : first;
}

// ── Derived lines ───────────────────────────────────────────────────────────

export type Warn = (code: string, severity: WarningSeverity, message: string, line?: string) => void;

export const num = (lines: Lines, key: string): number | null => lines[key]?.value ?? null;

/** Sets a line from a formula when it has no value and every required input does. */
export function fill(lines: Lines, key: string, formula: string, compute: () => number | null): boolean {
  if (lines[key]) return false;
  const value = compute();
  if (value === null || !Number.isFinite(value)) return false;
  lines[key] = derived(value, formula);
  return true;
}

/** a − b − c …, treating a missing subtrahend as zero. Null when the minuend is missing. */
const less = (lines: Lines, from: string, ...subtract: string[]): number | null => {
  const base = num(lines, from);
  if (base === null) return null;
  return subtract.reduce((acc, key) => acc - (num(lines, key) ?? 0), base);
};

/** What is known about the scale of a company's share counts, gathered across its periods. */
export interface ShareScale {
  /** The factor the company's share counts are understated by in its filings, once known. */
  factor: number | null;
  /** Periods whose share counts were tagged too large and divided down, that period only. */
  downscaled?: { period: string; end: string; factor: number }[];
  /** Periods where net income or EPS, not the share count, disagrees by a factor of 1,000 or more. */
  netIncomeMismatch?: string[];
}

/** What the share-count test can compare a period with, beyond net income ÷ EPS. */
export interface ShareContext {
  /** The period's label, e.g. "FY2025" or "Q2 2026", for the warnings. */
  period: string;
  /** The period's end date. */
  end: string;
  /**
   * Shares outstanding the company states near this period: the cover page of the filing
   * that reported it, else its other periods' counts. Null when nothing can be compared.
   */
  anchor: number | null;
}

const within = (x: number, low: number, high: number): boolean => x >= low && x <= high;
const SCALE_FACTORS = [1_000, 1_000_000] as const;

/**
 * Some filers state share counts in thousands or millions rather than in whole
 * shares, and a few tag them a thousand times too large. Earnings per share is
 * always per whole share, so net income ÷ EPS shows when the count is off; the
 * shares outstanding on the filing's cover page then show whether the count or
 * net income is the wrong one. A period with no EPS to test against follows what
 * the company's other periods showed when they were understated; a count tagged
 * too large is corrected for its own period only.
 */
function normaliseShareCounts(lines: Lines, scale: ShareScale, context?: ShareContext): void {
  const diluted = num(lines, "weightedAverageSharesOutDiluted");
  if (diluted === null || diluted <= 0) return;
  const eps = num(lines, "epsDiluted");
  const netIncome = num(lines, "netIncome");
  const anchor = context?.anchor ?? null;

  let factor = scale.factor;
  if (eps !== null && netIncome !== null && Math.abs(eps) >= 0.01 && netIncome / eps > 0) {
    const ratio = diluted / (netIncome / eps);
    const near = (x: number, f: number): boolean => x > f * 0.8 && x < f * 1.25;
    factor = SCALE_FACTORS.find((f) => near(1 / ratio, f)) ?? null;
    // With a cover page to compare, the count is restated only when the restated count agrees with it.
    if (factor !== null && anchor !== null && !within((diluted * factor) / anchor, 0.5, 2)) factor = null;
    if (factor !== null && scale.factor === null) scale.factor = factor;

    const over = context ? SCALE_FACTORS.find((f) => near(ratio, f)) : undefined;
    if (over !== undefined && anchor !== null) {
      if (within(diluted / anchor, 0.5 * over, 2 * over)) {
        const label = over === 1_000 ? "1,000" : "1,000,000";
        const note = `tagged ${label} times too large in the filing; restated in whole shares (net income ÷ EPS and the cover page agree)`;
        const basic = lines.weightedAverageSharesOut;
        for (const key of ["weightedAverageSharesOutDiluted", "weightedAverageSharesOut"]) {
          const line = lines[key];
          if (!line) continue;
          if (key === "weightedAverageSharesOut" && !(basic && within(basic.value / diluted, 0.5, 1.5))) continue;
          lines[key] = {
            value: line.value / over,
            source: line.source.kind === "derived" ? derived(line.value / over, `${line.source.formula}; ${note}`).source : { ...line.source, note },
          };
        }
        (scale.downscaled ??= []).push({ period: context!.period, end: context!.end, factor: over });
        return;
      }
      if (within(diluted / anchor, 0.5, 2)) (scale.netIncomeMismatch ??= []).push(context!.period);
    }
  }
  if (factor === null) return;

  const unit = factor === 1_000 ? "thousands" : "millions";
  for (const key of ["weightedAverageSharesOutDiluted", "weightedAverageSharesOut"]) {
    const line = lines[key];
    if (!line) continue;
    lines[key] = {
      value: line.value * factor,
      source: line.source.kind !== "derived" ? { ...line.source, note: `stated in ${unit} in the ${line.source.kind === "document" ? "report" : "filing"}; shown in whole shares` } : line.source,
    };
  }
}

/** Roll complete cash-flow D&A forward only when both periods and the quarterly check line up. */
export function trailingDepreciation(
  year: SourcedCashFlowStatement | undefined,
  quarters: readonly SourcedCashFlowStatement[],
  quarter: Quarter,
  end: string,
): SourcedValue | null {
  const annual = year?.depreciationAndAmortization?.value;
  if (!year || !annual || quarters.at(-1)?.date !== end) return null;
  const spans = quarters.slice(-(4 + quarter));
  if (spans.length !== 4 + quarter || spans[3]?.date !== year.date) return null;
  for (const [i, q] of spans.entries()) {
    if (q.fiscalYear !== year.fiscalYear + Math.floor(i / 4) || q.period !== `Q${1 + i % 4}` || !q.depreciationAndAmortization) return null;
  }
  const sum = (rows: SourcedCashFlowStatement[]) => rows.reduce((total, q) => total + q.depreciationAndAmortization!.value, 0);
  const rolled = annual + sum(spans.slice(4)) - sum(spans.slice(0, quarter));
  // Allow a 0.1% difference for rounded or restated comparative periods. Prefer the filed annual total.
  if (rolled <= 0 || Math.abs(sum(spans.slice(-4)) - rolled) > rolled * 0.001) return null;
  return derived(rolled, `Cash-flow D&A for FY${year.fiscalYear} plus FY${year.fiscalYear + 1} through Q${quarter} less FY${year.fiscalYear} through Q${quarter}`);
}

/**
 * Depreciation and amortization as the cash flow statement adds it back. The tagged total (the largest of
 * the D&A tags) is checked against its parts, as companies tag the parts and a partial total differently:
 *   - depreciation plus amortization of intangibles, when more than 5% larger (Take-Two, MSCI);
 *   - a total smaller than the intangible amortization alone cannot include it, so it is added (Jacobs);
 *   - depreciation in cost of sales more than twice the total is not in it, so it is added (United Rentals'
 *     fleet); Home Depot's is a little larger than its total and is not;
 *   - with no other D&A tag at all, the cost-of-sales tag is the total (PSEG tags its add-back so).
 */
export function settleDepreciation(lines: Lines): void {
  // A figure read from the filing's own cash flow statement is the add-back itself: its parts are not re-checked.
  const total0 = lines.depreciationAndAmortization;
  if (total0?.source.kind === "reported" && total0.source.taxonomy === "filing") return;
  const depreciation = num(lines, "_depreciation");
  const amortization = num(lines, "_amortizationOfIntangibles");
  const inCostOfSales = num(lines, "_depreciationInCostOfSales");
  if (!lines.depreciationAndAmortization && depreciation === null && inCostOfSales !== null) {
    lines.depreciationAndAmortization = derived(inCostOfSales, "Depreciation and amortization tagged as charged to cost of sales (no other D&A tag)");
    return;
  }
  if (depreciation !== null) {
    const parts = depreciation + (amortization ?? 0);
    const total = num(lines, "depreciationAndAmortization");
    // More than 5% above the total: parts stated in rounded billions in a note (Apple's 8.7 + 4.9) are not.
    if (total === null || parts > total * 1.05) lines.depreciationAndAmortization = derived(parts, "Depreciation + amortization of intangibles");
  }
  const total = lines.depreciationAndAmortization;
  if (total && amortization !== null && depreciation === null && amortization > total.value) {
    lines.depreciationAndAmortization = derived(
      total.value + amortization,
      "Depreciation and amortization of property + amortization of intangibles (the tagged total is smaller than the amortization alone, so it leaves it out)",
    );
  }
  const settled = lines.depreciationAndAmortization;
  if (settled && inCostOfSales !== null && inCostOfSales > 2 * settled.value) {
    lines.depreciationAndAmortization = derived(
      settled.value + inCostOfSales,
      "Depreciation and amortization + depreciation in cost of sales (more than twice the total, so not inside it)",
    );
  }
}

/** Two figures this close are one amount; a figure this close to the sum of others is their total. */
const SAME_DEBT = { low: 0.995, high: 1.03, single: 1.015 };

/**
 * Debt due within a year from the figures tagged at the date, without counting any amount twice. Companies
 * tag the same debt under two tags (AMD's current portion as both short-term borrowings and current
 * long-term debt), or a total and its parts (Analog Devices' short-term borrowings are its commercial paper
 * plus the current portion). So: equal figures count once; a figure equal to the sum of some others is
 * their total and they are dropped; then the reported current-debt total stands if left, else short-term
 * borrowings (whose own parts are dropped) plus the current portion, else the sum of what is left.
 */
export function shortTermDebtFrom(lines: Lines): { value: number; formula: string } | null {
  const keys = ["_debtCurrent", "_shortTermBorrowings", "_commercialPaper", "_notesPayableCurrent", "_otherShortTermBorrowings", "_longTermDebtCurrent"];
  const present = keys.filter((key) => lines[key]);
  if (present.length === 0) return null;
  // A reported current-debt total stands even at 0 (a company whose commercial paper is classed as long-term).
  let figures = present
    .map((key) => ({ key, value: num(lines, key)! }))
    .filter((f) => f.value !== 0 || f.key === "_debtCurrent")
    .sort((a, b) => b.value - a.value);
  if (figures.length === 0) return { value: 0, formula: "Reported current debt" };
  const notes: string[] = [];
  const kept: typeof figures = [];
  for (const figure of figures) {
    const i = kept.findIndex((k) => k.value !== 0 && figure.value >= k.value * SAME_DEBT.low);
    if (i < 0) {
      kept.push(figure);
      continue;
    }
    notes.push(`${figure.key} and ${kept[i]!.key} are the same amount`);
    if (figure.key === "_debtCurrent") kept[i] = figure;
  }
  figures = kept;
  for (let i = 0; i < figures.length; i += 1) {
    const total = figures[i]!;
    const rest = figures.slice(i + 1).filter((f) => f.value > 0);
    for (let mask = 1; mask < 1 << rest.length; mask += 1) {
      const subset = rest.filter((_, j) => mask & (1 << j));
      // One figure a little larger than another is the same debt only between borrowings and the current
      // portion (GE HealthCare's 508 against 502); a reported current-debt total is never set aside so.
      const single = subset.length === 1;
      if (single && (total.key === "_debtCurrent" || subset[0]!.key === "_debtCurrent")) continue;
      const sum = subset.reduce((acc, f) => acc + f.value, 0);
      if (total.value >= sum * SAME_DEBT.low && total.value <= sum * (single ? SAME_DEBT.single : SAME_DEBT.high)) {
        notes.push(`${total.key} is the total of ${subset.map((f) => f.key).join(" + ")}`);
        figures = figures.filter((f) => !subset.includes(f));
        break;
      }
    }
  }
  const has = (key: string) => figures.find((f) => f.key === key);
  const why = notes.length ? ` (${notes.join("; ")})` : "";
  const debtCurrent = has("_debtCurrent");
  if (debtCurrent) return { value: debtCurrent.value, formula: `Reported current debt${why}` };
  const borrowings = has("_shortTermBorrowings");
  if (borrowings) {
    const current = has("_longTermDebtCurrent")?.value ?? 0;
    // Commercial paper, notes payable or bank loans are dropped as the borrowings' own parts, except notes payable due
    // within a year larger than the borrowings: they cannot be inside them, and are debt on a line of their own
    // (Omnicom's current portion of long-term debt, tagged notes payable: 568.3m beside short-term borrowings of 60.5m
    // in its 10-Q to 2026-09-30). Not commercial paper, which a company may class as long-term debt (Anthem's 300m in 2021), nor bank loans,
    // which may be the total its borrowings are part of (Mosaic's 743.7m of short-term debt holding 302.8m).
    const beside = figures.filter((f) => BESIDE_BORROWINGS.includes(f.key) && f.value > borrowings.value);
    const besideText = beside.map((f) => ` + ${BESIDE_LABEL[f.key]} (larger than the borrowings, so not part of them)`).join("");
    return {
      value: borrowings.value + current + beside.reduce((acc, f) => acc + f.value, 0),
      formula: `Short-term borrowings + current portion of long-term debt${besideText}${why}`,
    };
  }
  return {
    value: figures.reduce((acc, f) => acc + f.value, 0),
    formula: `Sum of short-term debt figures: ${figures.map((f) => f.key.replace(/^_/, "")).join(" + ")}${why}`,
  };
}

/** Debt due within a year that a balance sheet may show beside its short-term borrowings, not as a part of them. */
const BESIDE_BORROWINGS = ["_notesPayableCurrent"];
const BESIDE_LABEL: Record<string, string> = { _notesPayableCurrent: "notes payable" };

/** Companies whose filings consolidate a captive finance arm (the workspace's CAPTIVE_FINANCE list). */
export const CAPTIVE_FINANCE_FILERS = new Set(["DE", "GM", "CAT", "F", "PCAR", "TXT"]);

/** The tag interest paid was read from, for the formula that names it. */
function interestPaidTag(lines: Lines): string {
  const source = lines._interestPaid?.source;
  if (source?.kind === "reported") return source.tag;
  return (source?.kind === "derived" && /\((InterestPaid\w*)\)$/.exec(source.formula)?.[1]) || "InterestPaidNet";
}


/** Pre-tax income plus net interest expense: operating income as the income statement's bottom half implies it. */
export function pretaxOperatingIncome(lines: Lines): number | null {
  const pretax = num(lines, "incomeBeforeTax");
  if (pretax === null) return null;
  const netInterestIncome = num(lines, "_netInterestIncome");
  const expense = lines.interestExpense;
  // Interest expense filled from the net figure already has interest income in it: take income off once, not twice.
  const netted = expense?.source.kind === "derived" && expense.source.formula.startsWith(NET_INTEREST_FORMULA);
  if ((expense === undefined || netted) && netInterestIncome !== null) return pretax - netInterestIncome;
  return pretax + (num(lines, "interestExpense") ?? 0) - (num(lines, "interestIncome") ?? 0);
}

/**
 * What a cost-line operating income is checked against: pre-tax income plus net interest, and that less other
 * non-operating income where the filing tags it (Johnson & Johnson's 7,209m of other income in 2025 puts the first
 * 6.9bn above its cost lines, the second within 1%). Only for the check: the pre-tax route itself keeps the other
 * items, as the one-off charges and gains among them are taken out of adjusted EBITDA on their own lines.
 */
function pretaxBenchmarks(lines: Lines): number[] {
  const plain = pretaxOperatingIncome(lines);
  if (plain === null) return [];
  const other = num(lines, "_otherNonoperatingIncome");
  return other === null || other === 0 ? [plain] : [plain, plain - other];
}

/** Share of the larger figure by which two operating income figures may differ and still be the same measure. */
const OPERATING_INCOME_AGREEMENT = 0.15;
/** A figure in dollars as millions for a message: 13,521m. */
const millions = (value: number): string => `${Math.round(value / 1e6).toLocaleString("en-US")}m`;
const operatingIncomeApart = (a: number, b: number): boolean => Math.abs(a - b) > OPERATING_INCOME_AGREEMENT * Math.max(Math.abs(a), Math.abs(b));

/** The tag a line was read from: its own, or for a figure worked out from one tag's filings, the tag its formula names. */
const tagOf = (value: SourcedValue): string =>
  value.source.kind === "reported" ? value.source.tag : (/\((\w+)\)\s*$/.exec(value.source.kind === "derived" ? value.source.formula : "")?.[1] ?? "");

/** A restructuring tag whose name already counts impairments (RestructuringCostsAndAssetImpairmentCharges). */
const RESTRUCTURING_WITH_IMPAIRMENT = /Restructuring\w*Impairment|Impairment\w*Restructuring/;

/**
 * Restructuring read from a tag that already includes impairments, in a period that also tags an impairment line: the
 * two overlap (Disney's restructuring and impairment charges of 3,595m in fiscal 2024 include its goodwill impairments;
 * General Mills' 2,898m in fiscal 2026, its 1,750m), and adding both back counts the impairments twice. Restructuring
 * keeps only what the impairment line does not cover, so the two together add back the larger of the two figures, not
 * their sum. Exported for its tests.
 */
export function settleRestructuring(lines: Lines): void {
  const restructuring = lines.restructuringCharges;
  const impairment = num(lines, "impairmentCharges");
  if (!restructuring || impairment === null || !(impairment > 0)) return;
  const tag = tagOf(restructuring);
  const filed = restructuring.value;
  // One charge tagged under both names (Intel's first quarter of 2026: RestructuringCharges and AssetImpairmentCharges
  // both 3,965m): two separate charges are not equal to the dollar, so the figures are one charge, counted once. The
  // workspace settles the same ties on the statements as saved (src/workspace/adjustments.ts, settleOverlappingCharges).
  const sameCharge = filed > 0 && Math.abs(filed - impairment) <= Math.max(0.005 * Math.max(filed, impairment), 50_000);
  if (!RESTRUCTURING_WITH_IMPAIRMENT.test(tag) && !sameCharge) return;
  lines.restructuringCharges = derived(
    Math.max(filed - impairment, 0),
    sameCharge && !RESTRUCTURING_WITH_IMPAIRMENT.test(tag)
      ? `${tag} (${millions(filed)}) is the same charge as the impairment line (${millions(impairment)}), tagged under both names: counted once, as the impairment`
      : `${tag} (${millions(filed)}) already includes impairments; less the impairment line (${millions(impairment)}), so the two together add back the larger, ${millions(Math.max(filed, impairment))}, not their sum`,
  );
}

/** Profit including the minorities may differ from net income plus their share by this much, as a share of profit. */
const MINORITY_MISTAG = 0.1;
/** ... and by more than this share of revenue: a quarter with net income near zero moves by a little. */
const MINORITY_REVENUE = 0.02;
/** A share equal to net income within this much is net income tagged again. */
const MINORITY_TIE = 0.005;

/**
 * The minority holders' share of profit, tied out: profit including them is net income plus their share (plus any
 * preferred dividends). A share that breaks the tie is a tag holding another line: Keurig Dr Pepper's 10-K for 2025
 * tagged its 2023 net income of 2,181m again as the minorities' share, where its earlier 10-Ks (and its profit
 * including minorities, 2,181m) give none. The share is then what the tie leaves; with no profit figure to tie to, a
 * share equal to the whole of net income is dropped. Returns true when the share was corrected.
 */
export function tieMinorityShare(lines: Lines, warn: Warn): boolean {
  const share = lines.minorityShareOfProfit;
  const netIncome = num(lines, "netIncome");
  if (!share || share.source.kind !== "reported" || netIncome === null || share.value === 0) return false;
  const profit = num(lines, "_profitLoss");
  const preferred = num(lines, "_preferredDividends") ?? 0;
  let corrected: SourcedValue | undefined;
  if (profit !== null) {
    // Net income may be the parent's (before preferred dividends) or the common shareholders' (after them).
    // Only a gap that matters is a mis-tag: a few millions are redeemable minorities or rounding (Aptiv, Jacobs).
    const tolerance = Math.max(MINORITY_MISTAG * Math.max(Math.abs(profit), Math.abs(netIncome)), MINORITY_REVENUE * Math.abs(num(lines, "revenue") ?? 0), 1e6);
    const left = profit - netIncome;
    if (Math.abs(left - share.value) <= tolerance || (preferred !== 0 && Math.abs(left - preferred - share.value) <= tolerance)) return false;
    const tag = lines.netIncome?.source.kind === "reported" ? lines.netIncome.source.tag : "";
    // Net income to common shareholders sits below the minorities' share by more than preferred dividends where
    // other charges go to the common holders too: Invesco's 2025 premium of 240m on the preferred shares it bought
    // back (minorities 107m, preferred dividends 205m, 551m in all). A tagged share inside that gap stands.
    if (tag !== "NetIncomeLoss" && share.value > 0 && share.value < left - preferred - tolerance) return false;
    const leftOver = tag === "NetIncomeLoss" ? left : left - preferred;
    corrected = derived(
      Math.abs(leftOver) <= tolerance ? 0 : leftOver,
      `Net income including noncontrolling interests − net income: the minority share as tagged (${millions(share.value)}) does not tie to them`,
    );
  } else if (Math.abs(share.value - netIncome) <= MINORITY_TIE * Math.abs(netIncome)) {
    corrected = derived(0, `None: the minority share as tagged (${millions(share.value)}) equals the whole of net income, a tag holding the parent's profit`);
  }
  if (corrected === undefined) return false;
  lines.minorityShareOfProfit = corrected;
  warn(
    "minority-share-corrected",
    "info",
    `The minority holders' share of profit was tagged as ${millions(share.value)}, which ${profit !== null ? `does not tie to profit including them (${millions(profit)}) less net income (${millions(netIncome)})` : "equals the whole of net income"}; ${corrected.value !== 0 ? `it is taken as ${millions(corrected.value)}, what the tie leaves` : "it is taken as none"}.`,
    "minorityShareOfProfit",
  );
  return true;
}

export function deriveIncome(lines: Lines, warn: Warn, shareScale: ShareScale, shareContext?: ShareContext): void {
  // A minority share that does not tie to profit including the minorities, before anything is worked out from it.
  if (lines.netIncome?.source.kind === "reported") tieMinorityShare(lines, warn);
  settleRestructuring(lines);
  // A company that does not tag net income attributable to it (NetIncomeLoss) may have only profit including
  // noncontrolling interests (Bloom Energy), or only the two-class EPS numerator (Occidental). When the filing
  // tags the minority holders' share or preferred dividends, net income is profit less them, as printed.
  const netIncome = lines.netIncome;
  const profit = num(lines, "_profitLoss");
  const nci = num(lines, "minorityShareOfProfit");
  const preferred = num(lines, "_preferredDividends");
  // Not where the common shareholders' figure is far below that: other charges go to them too, which the printed
  // figure includes (Invesco's 240m premium on the preferred shares it bought back in 2025: −726m, not −486m).
  const otherCommonCharges =
    netIncome?.source.kind === "reported" &&
    netIncome.source.tag === "NetIncomeLossAvailableToCommonStockholdersBasic" &&
    profit !== null &&
    profit - (nci ?? 0) - (preferred ?? 0) - netIncome.value > Math.max(0.1 * Math.abs(profit), 1e6);
  const consolidated = netIncome?.source.kind === "derived" && netIncome.source.consolidatedProfit;
  const needsBridge = consolidated || (netIncome?.source.kind === "reported" && netIncome.source.tag !== "NetIncomeLoss");
  if (needsBridge && profit !== null && (nci || preferred) && !otherCommonCharges) {
    lines.netIncome = derived(
      profit - (nci ?? 0) - (preferred ?? 0),
      preferred ? "Net income − noncontrolling interests − preferred dividends (net income to common shareholders)" : "Net income − noncontrolling interests",
    );
  }
  if (shareContext) {
    // One weighted count serves both when the company states no separate diluted figure: it reports no
    // diluted EPS, a diluted EPS equal to basic, or a loss (when dilution would only reduce the loss per share).
    fill(lines, "weightedAverageSharesOutDiluted", "Basic weighted average shares: the filing states no separate diluted count", () => {
      const basic = num(lines, "weightedAverageSharesOut");
      const epsDiluted = num(lines, "epsDiluted");
      const eps = num(lines, "eps");
      const netIncome = num(lines, "netIncome");
      const same = epsDiluted === null || (eps !== null && Math.abs(epsDiluted - eps) <= 0.005) || (netIncome !== null && netIncome < 0);
      return basic !== null && same ? basic : null;
    });
  }
  normaliseShareCounts(lines, shareScale, shareContext);
  if (shareContext) {
    // No share count tagged at all (it may be tagged only by share class or EPS method, which the SEC's
    // data omits): the count is what each share earned, divided into the earnings. EPS is rounded to the
    // cent, so it is used only when at least 10 cents.
    fill(lines, "weightedAverageSharesOutDiluted", "Net income to common shareholders ÷ diluted EPS: the filing tags no share count", () => {
      const epsDiluted = num(lines, "epsDiluted");
      const numerator = num(lines, "_netIncomeToCommonDiluted") ?? num(lines, "_netIncomeToCommonBasic") ?? num(lines, "netIncome");
      if (epsDiluted === null || numerator === null || Math.abs(epsDiluted) < 0.1) return null;
      const shares = numerator / epsDiluted;
      return shares > 0 ? Math.round(shares) : null;
    });
  }

  // Diluted EPS, when the filing does not tag it (Monster tags its EPS under its own name): earnings to
  // common shareholders ÷ the diluted share count. After the share counts are settled, so it cannot mask them.
  if (shareContext) {
    fill(lines, "epsDiluted", "Net income to common shareholders ÷ diluted shares: the filing tags no diluted EPS", () => {
      const shares = num(lines, "weightedAverageSharesOutDiluted");
      const numerator = num(lines, "_netIncomeToCommonDiluted") ?? num(lines, "_netIncomeToCommonBasic") ?? num(lines, "netIncome");
      return shares === null || shares <= 0 || numerator === null ? null : numerator / shares;
    });
    fill(lines, "eps", "Net income to common shareholders ÷ basic shares: the filing tags no basic EPS", () => {
      const shares = num(lines, "weightedAverageSharesOut");
      const numerator = num(lines, "_netIncomeToCommonBasic") ?? num(lines, "netIncome");
      return shares === null || shares <= 0 || numerator === null ? null : numerator / shares;
    });
  }

  // Amortization of intangibles is shown with the statement: the terminal year does not reinvest it.
  if (lines._amortizationOfIntangibles && !lines.amortizationOfIntangibles) lines.amortizationOfIntangibles = lines._amortizationOfIntangibles;

  // A gain on disposals that includes selling a discontinued business: that part never reached operating income.
  const gain = lines.gainOnDisposal;
  const discontinuedGain = num(lines, "_discontinuedDisposalGain");
  if (gain && discontinuedGain) {
    lines.gainOnDisposal = derived(gain.value - discontinuedGain, "Gain on disposals − gain on disposing of discontinued operations, which is outside operating income");
  }

  // Interest expense is a cost. A few companies tag it as a negative number;
  // the sign is flipped so the line means the same thing for every company.
  const interest = lines.interestExpense;
  if (interest && interest.value < 0 && interest.source.kind !== "derived") {
    lines.interestExpense = {
      value: -interest.value,
      source: { ...interest.source, note: "reported as a negative number; shown as a positive expense" },
    };
  }

  fill(lines, "sellingGeneralAndAdministrativeExpenses", "General and administrative + selling and marketing", () => {
    const general = num(lines, "_generalAndAdministrative");
    return general === null ? null : general + (num(lines, "_sellingAndMarketing") ?? 0);
  });

  fill(lines, "grossProfit", "Revenue − cost of revenue", () =>
    num(lines, "costOfRevenue") === null ? null : less(lines, "revenue", "costOfRevenue"),
  );
  fill(lines, "costOfRevenue", "Revenue − gross profit", () =>
    num(lines, "grossProfit") === null ? null : less(lines, "revenue", "grossProfit"),
  );

  settleDepreciation(lines);

  fill(lines, "incomeBeforeTax", "Net income including noncontrolling interests + income tax expense", () => {
    const profit = num(lines, "_profitLoss") ?? num(lines, "netIncome");
    const tax = num(lines, "incomeTaxExpense");
    return profit === null || tax === null ? null : profit + tax;
  });

  fill(lines, "minorityShareOfProfit", "Net income including noncontrolling interests − net income", () => {
    const profit = num(lines, "_profitLoss");
    const parent = num(lines, "netIncome");
    if (profit === null || parent === null) return null;
    // Preferred dividends sit between the two only when net income is the common shareholders'. Profit attributable
    // to the parent (NetIncomeLoss) is before them: CME's 22.9m of earnings allocated to participating securities
    // made a minority share of −22.9m where it has none.
    const toCommon = lines.netIncome?.source.kind !== "reported" || lines.netIncome.source.tag !== "NetIncomeLoss";
    const share = profit - parent - (toCommon ? (num(lines, "_preferredDividends") ?? 0) : 0);
    return share === 0 ? null : share;
  });

  if (fill(lines, "interestExpense", NET_INTEREST_FORMULA, () => {
    const net = num(lines, "_netInterestIncome");
    return net === null || net >= 0 ? null : -net;
  })) {
    warn(
      "interest-expense-net",
      "info",
      "Interest expense is reported net of interest income, so the figure shown understates gross interest expense.",
      "interestExpense",
    );
  }
  // No interest expense tagged at all, gross or net: the interest paid in cash in the same period stands in for it.
  // Left unset, a company with debt would read as one with no interest to pay (rated Aaa/AAA), and operating income
  // worked back from pre-tax income would leave its interest in.
  if (
    num(lines, "_netInterestIncome") === null &&
    fill(lines, "interestExpense", `Interest paid in cash, from the cash flow statement: the filing tags no interest expense (${interestPaidTag(lines)})`, () => {
      const paid = num(lines, "_interestPaid");
      return paid === null || paid <= 0 ? null : paid;
    })
  ) {
    warn(
      "interest-expense-paid",
      "info",
      "Interest expense is not tagged in the filings, so the interest paid in cash in the same period stands in for it. Interest paid is net of interest capitalised and can differ from the expense by the timing of coupons.",
      "interestExpense",
    );
  }

  // Operating income, when the company does not report the line. Three routes: gross profit less operating
  // expenses, gross profit less SG&A and R&D, and pre-tax income plus net interest. The first two are only as good
  // as the cost lines they take off: a company whose gross profit is revenue less purchased goods alone (an oil
  // producer's purchased commodities) leaves production costs, exploration, depreciation and charges out of both,
  // and EBITDA would then add depreciation back to a figure it was never taken from (ConocoPhillips 2025: 35.6bn
  // against 13.5bn). So a cost-line figure more than 15% from the pre-tax route gives way to it.
  const pretaxRoute = pretaxOperatingIncome(lines);
  const costLineRoutes: { formula: string; value: number | null }[] = [
    {
      formula: "Gross profit − operating expenses",
      value: num(lines, "operatingExpenses") === null ? null : less(lines, "grossProfit", "operatingExpenses"),
    },
    {
      formula: "Gross profit − SG&A − R&D",
      value:
        num(lines, "sellingGeneralAndAdministrativeExpenses") === null
          ? null
          : less(lines, "grossProfit", "sellingGeneralAndAdministrativeExpenses", "researchAndDevelopmentExpenses"),
    },
  ];
  if (!lines.operatingIncome) {
    const costLine = costLineRoutes.find((route) => route.value !== null && Number.isFinite(route.value));
    const benchmarks = pretaxBenchmarks(lines);
    if (costLine && (pretaxRoute === null || benchmarks.some((benchmark) => !operatingIncomeApart(costLine.value!, benchmark)))) {
      lines.operatingIncome = derived(costLine.value!, costLine.formula);
      // The first route is how a company that prints "total operating expenses" and no operating income reads.
      if (costLine.formula !== costLineRoutes[0]!.formula) {
        warn(
          "operating-income-derived",
          "warning",
          pretaxRoute === null
            ? `Operating income is not reported. It is estimated as gross profit less SG&A and R&D (${millions(costLine.value!)}); pre-tax income is not available to check it against.`
            : !operatingIncomeApart(costLine.value!, pretaxRoute)
              ? `Operating income is not reported. It is estimated as gross profit less SG&A and R&D (${millions(costLine.value!)}), within 15% of pre-tax income plus net interest (${millions(pretaxRoute)}).`
              : `Operating income is not reported. It is estimated as gross profit less SG&A and R&D (${millions(costLine.value!)}), within 15% of pre-tax income plus net interest less other non-operating income (${millions(benchmarks[1]!)}; ${millions(pretaxRoute)} with it).`,
          "operatingIncome",
        );
      }
    } else if (pretaxRoute !== null) {
      // Fair-value gains or losses on equity securities held are taken out: the value of shares owned, not the business.
      const securities = num(lines, "_equitySecuritiesGain") ?? 0;
      const securitiesRoute = securities > 0 ? ` − gains on equity securities held (${millions(securities)})` : securities < 0 ? ` + losses on equity securities held (${millions(-securities)})` : "";
      const securitiesWords = securities > 0 ? `, less ${millions(securities)} of fair-value gains on equity securities held` : securities < 0 ? `, plus ${millions(-securities)} of fair-value losses on equity securities held` : "";
      const route = `Pre-tax income + interest expense − interest income${securitiesRoute}`;
      lines.operatingIncome = derived(
        pretaxRoute - securities,
        costLine ? `${route} (${costLine.formula} gives ${millions(costLine.value!)}, more than 15% apart, so it leaves costs out)` : route,
      );
      warn(
        "operating-income-derived",
        "warning",
        costLine
          ? `Operating income is not reported. ${costLine.formula} gives ${millions(costLine.value!)}, more than 15% from pre-tax income plus net interest (${millions(pretaxRoute)}), so the cost lines leave costs out (depreciation, production costs or charges shown on their own lines); operating income is taken as pre-tax income plus interest expense less interest income${securitiesWords}, which includes any other non-operating items.`
          : `Operating income is not reported. It is estimated as pre-tax income plus interest expense less interest income${securitiesWords}, so it includes any other non-operating items.`,
        "operatingIncome",
      );
    }
  }

  fill(lines, "ebitda", "Operating income + depreciation and amortization", () => {
    const operatingIncome = num(lines, "operatingIncome");
    const da = num(lines, "depreciationAndAmortization");
    return operatingIncome === null || da === null ? null : operatingIncome + da;
  });
}

/**
 * What the filings show when a balance sheet has no debt line: no borrowings at all,
 * or finance lease liabilities only. Worked out in buildCompanyFinancials.
 */
export interface NoDebtEvidence {
  kind: "none" | "financeLeasesOnly";
  formula: string;
  /** Finance lease liabilities, for kind "financeLeasesOnly". */
  current?: number | null;
  noncurrent?: number | null;
  total?: number | null;
}

/**
 * What the face balance sheet leaves between total liabilities and total equity (noncontrolling interests included),
 * where it reports all three: its temporary equity.
 */
function faceRemainder(lines: Lines): number | null {
  const andEquity = lines._liabilitiesAndEquity;
  const liabilities = lines.totalLiabilities;
  const equity = lines._equityIncludingNci;
  if (andEquity?.source.kind !== "reported" || liabilities?.source.kind !== "reported" || equity?.source.kind !== "reported") return null;
  return andEquity.value - liabilities.value - equity.value;
}

/**
 * Redeemable noncontrolling interests tagged a second time as the parent's temporary equity, the same figure (KKR's
 * 10-Ks tag its one line "Redeemable noncontrolling interests", 2,710m at 2025-12-31, with both): one line, not two,
 * unless the face balance sheet leaves room for both.
 */
function redeemableTaggedTwice(lines: Lines): boolean {
  const redeemable = num(lines, "_redeemableNoncontrollingInterest");
  if (!redeemable || num(lines, "_temporaryEquity") !== redeemable) return false;
  const remainder = faceRemainder(lines);
  const tolerance = Math.abs(num(lines, "_liabilitiesAndEquity") ?? 0) * CHECK_TOLERANCE;
  return remainder === null || Math.abs(remainder - 2 * redeemable) > tolerance || Math.abs(remainder - redeemable) <= tolerance;
}


/**
 * All temporary (mezzanine) equity: the reported total, or redeemable noncontrolling interests plus
 * the parent's temporary equity when only the parts are tagged. The larger, so nothing is counted twice.
 */
const temporaryEquityTotal = (lines: Lines): number =>
  Math.max(
    num(lines, "_temporaryEquityTotal") ?? 0,
    redeemableTaggedTwice(lines)
      ? num(lines, "_redeemableNoncontrollingInterest")!
      : (num(lines, "_redeemableNoncontrollingInterest") ?? 0) + (num(lines, "_temporaryEquity") ?? 0),
  );

/** The 10-K's debt maturity table at a balance sheet date: principal due in the next twelve months, and each later rung. */
export interface MaturityTable {
  nextYear: number | null;
  /** Years two to five and after five, null where a rung is not tagged. */
  later: (number | null)[];
}

/** The tags of the debt maturity table, first year first. */
export const MATURITY_TAGS = [
  "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths",
  "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo",
  "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearThree",
  "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFour",
  "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFive",
  "LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive",
];

/**
 * THE CURRENT PORTION OF LONG-TERM DEBT, WHERE NO STANDARD TAG CARRIES IT. Debt due within a year is read from the
 * tags for it (shortTermDebtFrom); a balance sheet that shows its short-term debt but tags no current portion of
 * long-term debt and no current-debt total may still have one, presented on a line the company facts leave out (a
 * company tag, or a segment's dimension). Two filed figures show it, and the missing part is added to short-term debt:
 *
 * 1. The long-term debt total including its current portion (us-gaap LongTermDebt) exceeds the debt counted, by at
 *    least 1% of non-current long-term debt (Snap-on's 10-Q to 2026-10-03: long-term debt 1,205.1m in all, 887.2m of
 *    it non-current, beside notes payable of 18.1m; the 299.8m left is its notes due in 2027). Not where a combined
 *    debt total is tagged, which stands as the check on the parts.
 * 2. With no such total, at a fiscal year end the 10-K's maturity table: principal due in the next twelve months,
 *    where the balance sheet shows some short-term debt and next year's maturities are larger than it (so not already
 *    inside it) and, when the table is tagged in full, its total is nearer non-current debt plus that year than
 *    non-current debt alone (so the year is not inside the non-current figure, as at companies that class debt due
 *    within a year as long-term because they will refinance it).
 *    Caterpillar's 10-K for 2025 tags short-term borrowings of 5,514m and non-current long-term debt of 30,696m, and
 *    its current portion only by segment (35m for Machinery, Power & Energy and 7,085m for Financial Products); the
 *    maturity table's next twelve months, 7,120m, is the two together. (Its segments' debt is now read whole under a
 *    cited rule, which also covers its 10-Qs; this is the net for a company whose filings have no such rule yet.)
 *
 * Either way the current liabilities must have room for the part added. Only a short-term debt figure derived here
 * is extended; one read under a cited rule (supplements.ts) stands.
 */
export function missingCurrentPortion(lines: Lines, longTotal: number | null, maturities?: () => MaturityTable | null): void {
  const shortTerm = lines.shortTermDebt;
  const long = lines.longTermDebt;
  if (!shortTerm || shortTerm.source.kind !== "derived" || !long || long.source.kind !== "reported") return;
  if (lines._longTermDebtCurrent || lines._debtCurrent || lines._debtCombined) return;
  const counted = shortTerm.value;
  // The current liabilities must have room for it beside the payables, deferred revenue and the short-term debt
  // already counted: a long-term total that leaves no room is another figure (Netflix tags LongTermDebt of 21,857m at
  // 2020-12-31 against 15,809m non-current, more than its current liabilities' 5,532m left besides).
  const currentLiabilities = num(lines, "totalCurrentLiabilities");
  if (currentLiabilities === null) return;
  const room = currentLiabilities - (num(lines, "accountsPayable") ?? 0) - (num(lines, "deferredRevenue") ?? 0) - counted;
  if (longTotal !== null) {
    const missing = longTotal - long.value - counted;
    if (long.value > 0 && missing > 0 && missing >= 0.01 * long.value && missing <= room) {
      lines.shortTermDebt = derived(
        counted + missing,
        `${shortTerm.source.formula} + current portion of long-term debt (long-term debt including its current portion − non-current long-term debt − the short-term debt before it)`,
      );
    }
    return;
  }
  // Read only now, from the facts at the date: the table is not a statement line, and most companies never need it.
  const table = maturities?.() ?? null;
  const nextYear = table?.nextYear ?? null;
  if (table === null || nextYear === null || !(counted > 0) || !(nextYear > 0) || nextYear * SAME_DEBT.low <= counted || nextYear > room) return;
  const later = table.later;
  if (later.every((rung) => rung !== null)) {
    const principal = nextYear + later.reduce<number>((acc, rung) => acc + rung!, 0);
    if (Math.abs(principal - (long.value + nextYear)) >= Math.abs(principal - long.value)) return;
  }
  lines.shortTermDebt = derived(
    counted + nextYear,
    `${shortTerm.source.formula} + long-term debt due within a year, from the debt maturity table (LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths): no current portion is tagged on the balance sheet`,
  );
}

/** A year's debt tag under this share of the tag the latest balance sheet reads, at the same date, is a part of the debt. */
export const FAR_BELOW_DEBT = 0.5;

export function deriveBalance(lines: Lines, noDebt?: (lines: Lines) => NoDebtEvidence | null, maturities?: () => MaturityTable | null): void {
  // A total-equity figure that contradicts the face balance sheet is set aside: a company may tag
  // another column with it (Agilent its other comprehensive income), or the latest filing to state
  // it at an old date may predate a restatement. Liabilities plus equity then settle which is right.
  const andEquity = num(lines, "_liabilitiesAndEquity");
  const reportedLiabilities = lines.totalLiabilities?.source.kind === "reported" ? lines.totalLiabilities.value : null;
  const including = num(lines, "_equityIncludingNci");
  const parentEquity = num(lines, "totalStockholdersEquity");
  if (andEquity !== null && reportedLiabilities !== null && including !== null && parentEquity !== null) {
    const implied = andEquity - reportedLiabilities - temporaryEquityTotal(lines);
    const tolerance = Math.abs(andEquity) * CHECK_TOLERANCE;
    if (Math.abs(including - implied) > tolerance && Math.abs(parentEquity + (num(lines, "minorityInterest") ?? 0) - implied) <= tolerance) {
      lines._equityIncludingNci = null;
    }
  }
  fill(lines, "totalStockholdersEquity", "Total equity − noncontrolling interests", () =>
    less(lines, "_equityIncludingNci", "minorityInterest"),
  );
  fill(lines, "minorityInterest", "Total equity − equity attributable to shareholders", () => {
    const total = num(lines, "_equityIncludingNci");
    const parent = num(lines, "totalStockholdersEquity");
    return total === null || parent === null || total === parent ? null : total - parent;
  });

  // Debt due within a year: the reported total, or short-term borrowings plus
  // the current portion of long-term debt.
  const shortTerm = lines.shortTermDebt ? null : shortTermDebtFrom(lines);
  if (shortTerm) lines.shortTermDebt = derived(shortTerm.value, shortTerm.formula);
  const bankLinesOnly =
    !!shortTerm && ["_debtCurrent", "_shortTermBorrowings", "_commercialPaper", "_notesPayableCurrent", "_longTermDebtCurrent"].every((key) => !lines[key]);
  // Long-term debt including finance leases, when the balance sheet shows it so and it is not the total
  // including the current portion.
  const withLeases = num(lines, "_longTermDebtAndLeasesNoncurrent");
  const reportedLong = num(lines, "longTermDebt");
  const longTotal = num(lines, "_longTermDebtTotal");
  if (withLeases !== null && reportedLong !== null && withLeases > reportedLong && !(longTotal !== null && num(lines, "shortTermDebt") && withLeases >= longTotal * SAME_DEBT.low)) {
    lines.longTermDebt = derived(withLeases, "Long-term debt and finance lease obligations, non-current (larger than long-term debt alone)");
  }
  // Never below zero: a current portion larger than the total tagged with it is two different figures (Vylor's
  // carve-out balance sheet tags 782m due within a year against a long-term total of 0), not negative debt.
  fill(lines, "longTermDebt", "Long-term debt − current portion", () => {
    const difference = less(lines, "_longTermDebtTotal", "_longTermDebtCurrent");
    return difference === null || difference < 0 ? null : difference;
  });
  // A utility that shows long-term debt within its capitalization, untagged, but tags every other liability
  // (Consolidated Edison's 10-Qs): long-term debt is what the balance sheet leaves for it.
  fill(lines, "longTermDebt", "Total liabilities and equity − equity − temporary equity − current liabilities − non-current liabilities other than long-term debt", () => {
    const total = num(lines, "_liabilitiesAndEquity");
    const parent = num(lines, "totalStockholdersEquity");
    const equity = num(lines, "_equityIncludingNci") ?? (parent === null ? null : parent + (num(lines, "minorityInterest") ?? 0));
    const current = num(lines, "totalCurrentLiabilities");
    const other = num(lines, "_liabilitiesNoncurrentOtherThanDebt");
    if (total === null || equity === null || current === null || other === null) return null;
    const debt = total - equity - temporaryEquityTotal(lines) - current - other;
    return debt > 0 ? debt : null;
  });
  // No current debt tagged at all, but the long-term total including its current portion exceeds the
  // non-current figure: the difference is the current portion (Targa's current debt obligations).
  fill(lines, "shortTermDebt", "Long-term debt including current portion − non-current long-term debt", () => {
    const long = num(lines, "longTermDebt");
    if (longTotal === null || long === null || lines.longTermDebt?.source.kind === "derived") return null;
    const difference = longTotal - long;
    return difference >= 0.01 * long ? difference : null;
  });
  missingCurrentPortion(lines, longTotal, maturities);
  fill(lines, "totalDebt", "Short-term debt + long-term debt", () => {
    const shortTerm = num(lines, "shortTermDebt");
    const longTerm = num(lines, "longTermDebt");
    return shortTerm === null && longTerm === null ? null : (shortTerm ?? 0) + (longTerm ?? 0);
  });
  fill(lines, "totalDebt", "Reported total debt", () => num(lines, "_debtCombined") ?? num(lines, "_longTermDebtTotal"));
  // No debt line at all (or only a short-term line reported as 0): when the filings show there are no
  // borrowings, debt is 0, or the finance lease liabilities, rather than missing.
  const noDebtLine = !lines.totalDebt || (num(lines, "shortTermDebt") === 0 && !lines.longTermDebt);
  const evidence = noDebt && noDebtLine ? noDebt(lines) : null;
  if (evidence?.kind === "none") {
    if (num(lines, "shortTermDebt") === null) lines.shortTermDebt = derived(0, evidence.formula);
    lines.longTermDebt = derived(0, evidence.formula);
    lines.totalDebt = derived(0, evidence.formula);
  } else if (!evidence && bankLinesOnly && num(lines, "shortTermDebt") === 0 && !lines.longTermDebt && lines.totalDebt?.source.kind === "derived" && lines.totalDebt.source.formula === "Short-term debt + long-term debt") {
    // An undrawn credit line says nothing about other debt: without evidence of none, debt stays unknown.
    lines.totalDebt = null;
  } else if (evidence) {
    const current = evidence.current ?? 0;
    const noncurrent = evidence.noncurrent ?? (evidence.total ?? current) - current;
    lines.shortTermDebt = derived(current, evidence.formula);
    lines.longTermDebt = derived(noncurrent, evidence.formula);
    lines.totalDebt = derived(evidence.total ?? current + noncurrent, evidence.formula);
  }
  fill(lines, "leaseLiabilities", "Operating lease liabilities, current + non-current", () => {
    const current = num(lines, "_leaseLiabilitiesCurrent");
    const noncurrent = num(lines, "_leaseLiabilitiesNoncurrent");
    return current === null || noncurrent === null ? null : current + noncurrent;
  });
  // When the company reports one total for its long-term investments that is at least as
  // large as its equity-method stakes, the stakes are part of it and are not counted twice.
  const stakes = lines.equityMethodInvestments;
  const investments = lines.longTermInvestments;
  if (
    stakes &&
    investments &&
    investments.source.kind === "reported" &&
    investments.source.tag === "LongTermInvestments" &&
    investments.value >= stakes.value
  ) {
    lines.equityMethodInvestments = derived(0, `Included in long-term investments (${stakes.value} of ${investments.value})`);
  }
  fill(lines, "netDebt", "Total debt − cash and cash equivalents", () =>
    num(lines, "cashAndCashEquivalents") === null ? null : less(lines, "totalDebt", "cashAndCashEquivalents"),
  );

  fill(lines, "totalLiabilities", "Total liabilities and equity − total equity − temporary equity", () => {
    const equity =
      num(lines, "_equityIncludingNci") ??
      (num(lines, "totalStockholdersEquity") === null
        ? null
        : num(lines, "totalStockholdersEquity")! + (num(lines, "minorityInterest") ?? 0));
    const total = num(lines, "_liabilitiesAndEquity");
    if (equity === null || total === null) return null;
    return total - equity - temporaryEquityTotal(lines);
  });

  fill(lines, "totalNonCurrentAssets", "Total assets − current assets", () =>
    num(lines, "totalCurrentAssets") === null ? null : less(lines, "totalAssets", "totalCurrentAssets"),
  );
  fill(lines, "totalNonCurrentLiabilities", "Reported non-current liabilities", () => num(lines, "_liabilitiesNoncurrent"));
  fill(lines, "totalNonCurrentLiabilities", "Total liabilities − current liabilities", () =>
    num(lines, "totalCurrentLiabilities") === null ? null : less(lines, "totalLiabilities", "totalCurrentLiabilities"),
  );

  // "Other" lines are what is left of each total, so the parts always add up.
  fill(lines, "otherCurrentAssets", "Current assets − cash − short-term investments − receivables − inventory", () =>
    less(lines, "totalCurrentAssets", "cashAndCashEquivalents", "shortTermInvestments", "accountsReceivable", "inventory"),
  );
  fill(lines, "otherCurrentLiabilities", "Current liabilities − payables − short-term debt − deferred revenue", () =>
    less(lines, "totalCurrentLiabilities", "accountsPayable", "shortTermDebt", "deferredRevenue"),
  );
  fill(
    lines,
    "otherNonCurrentAssets",
    "Non-current assets − property and equipment − goodwill − intangibles − long-term investments",
    () =>
      less(lines, "totalNonCurrentAssets", "propertyPlantEquipmentNet", "goodwill", "intangibleAssets", "longTermInvestments"),
  );
  fill(lines, "otherNonCurrentLiabilities", "Non-current liabilities − long-term debt", () =>
    less(lines, "totalNonCurrentLiabilities", "longTermDebt"),
  );

  // Temporary equity that is not a redeemable noncontrolling interest: redeemable preferred stock and
  // the like, a claim ahead of the common shareholders.
  const redeemableNci = num(lines, "_redeemableNoncontrollingInterest") ?? 0;
  const otherTemporary = temporaryEquityTotal(lines) - redeemableNci;
  if (!lines.temporaryEquity && otherTemporary !== 0) {
    const parentPart = lines._temporaryEquity;
    lines.temporaryEquity =
      parentPart && parentPart.value === otherTemporary
        ? parentPart
        : derived(otherTemporary, "Temporary equity − redeemable noncontrolling interests (redeemable preferred and other temporary equity)");
  }

  // Redeemable noncontrolling interests are claims on the business held by
  // outside owners, the same as ordinary noncontrolling interests, so the two
  // are shown together. Done last, after total liabilities is settled.
  const redeemable = num(lines, "_redeemableNoncontrollingInterest");
  if (redeemable) {
    lines.minorityInterest = derived(
      (num(lines, "minorityInterest") ?? 0) + redeemable,
      lines._redeemableNoncontrollingInterest?.source.kind === "derived"
        ? `Noncontrolling interests + ${lines._redeemableNoncontrollingInterest.source.formula}`
        : "Noncontrolling interests + redeemable noncontrolling interests",
    );
  }
}

/** Working capital excluding cash, short-term investments and debt. */
function operatingWorkingCapital(balance: Lines | null): number | null {
  if (!balance) return null;
  const assets = less(balance, "totalCurrentAssets", "cashAndCashEquivalents", "shortTermInvestments");
  const liabilities = less(balance, "totalCurrentLiabilities", "shortTermDebt");
  return assets === null || liabilities === null ? null : assets - liabilities;
}

/**
 * Capital expenditure read from "other property, plant and equipment" when the same period files an oil and gas
 * producer's additions to its oil and gas properties: the tag names the rest of the spending beside the main line, and
 * the two together are the capital expenditure (EOG's 10-K filed 2026-02-24, 0000821189-26-000054: additions to oil and
 * gas properties 6,115m + additions to other property, plant and equipment 479m in 2025, against D&A of 4,461m; the
 * second alone left capex at a tenth of depreciation). Exported for its tests.
 */
export function addOilAndGasProperties(lines: Lines): void {
  const capex = lines.capitalExpenditure;
  const oilAndGas = lines._oilAndGasPropertyAdditions;
  if (!capex || !oilAndGas) return;
  const tag = tagOf(capex);
  if (tag !== "PaymentsToAcquireOtherPropertyPlantAndEquipment") return;
  const oilAndGasTag = tagOf(oilAndGas) || "oil and gas property additions";
  lines.capitalExpenditure = derived(
    capex.value + oilAndGas.value,
    `Additions to oil and gas properties (${oilAndGasTag}, ${millions(Math.abs(oilAndGas.value))}) + additions to other property, plant and equipment (${tag}, ${millions(Math.abs(capex.value))})`,
  );
}

export function deriveCashFlow(lines: Lines, balanceNow: Lines | null, balanceBefore: Lines | null, income: Lines | null = null): void {
  // Profit including noncontrolling interests, when the filing tags only its two parts.
  fill(lines, "netIncome", "Net income attributable to shareholders + noncontrolling interests", () => {
    const parent = num(lines, "_netIncomeParent");
    return parent === null ? null : parent + (num(lines, "_netIncomeNci") ?? 0);
  });
  settleDepreciation(lines);
  addOilAndGasProperties(lines);

  // Few companies report one total for the change in working capital, so it is
  // measured from the balance sheet. Negative when working capital absorbed cash.
  fill(
    lines,
    "changeInWorkingCapital",
    "Decrease in operating working capital between the opening and closing balance sheets",
    () => {
      const now = operatingWorkingCapital(balanceNow);
      const before = operatingWorkingCapital(balanceBefore);
      return now === null || before === null ? null : before - now;
    },
  );

  fill(lines, "freeCashFlow", "Operating cash flow + capital expenditure", () => {
    const operating = num(lines, "operatingCashFlow");
    const capex = num(lines, "capitalExpenditure");
    return operating === null || capex === null ? null : operating + capex;
  });

  fill(
    lines,
    "otherOperatingActivities",
    "Operating cash flow − net income − D&A − stock-based compensation − change in working capital",
    () =>
      less(lines, "operatingCashFlow", "netIncome", "depreciationAndAmortization", "stockBasedCompensation", "changeInWorkingCapital"),
  );
  // In-process R&D bought outside a business combination is an asset acquired (its expense is added back to EBITDA):
  // its cash is counted with acquisitions, not left in other investing. Only where the period's income statement states
  // the acquired R&D it paid for: the payments tag alone is not read (Mid-America Apartment's development spending).
  const researchPaid = num(lines, "_acquiredResearchPaid");
  const researchExpensed = income ? num(income, "acquiredResearchAndDevelopment") : null;
  if (researchPaid !== null && researchPaid !== 0 && researchExpensed !== null && researchExpensed > 0) {
    const businesses = num(lines, "acquisitionsNet");
    lines.acquisitionsNet = derived(
      (businesses ?? 0) + researchPaid,
      `${businesses === null ? "In-process" : "Acquisitions of businesses + in-process"} research and development acquired (PaymentsToAcquireInProcessResearchAndDevelopment)`,
    );
  }
  fill(lines, "otherInvestingActivities", "Investing cash flow − capital expenditure − acquisitions", () =>
    less(lines, "investingCashFlow", "capitalExpenditure", "acquisitionsNet"),
  );
  fill(
    lines,
    "otherFinancingActivities",
    "Financing cash flow − debt issued − debt repaid − stock issued − stock repurchased − dividends",
    () =>
      less(lines, "financingCashFlow", "debtIssued", "debtRepayment", "commonStockIssued", "commonStockRepurchased", "dividendsPaid"),
  );
}


// ── Companies with no borrowings ────────────────────────────────────────────

/** Tags that state an amount borrowed. Maturity schedules, fair values and debt instrument amounts count. */
const DEBT_LIKE = /Debt|Borrowing|NotesPayable|LoansPayable|LineOfCredit|LinesOfCredit|CommercialPaper|SeniorNotes|BankLoans|ConvertibleNotes|Mortgage|BondsPayable|FederalHomeLoanBankAdvances/i;
const NOT_DEBT = /Securities|Receivable|Investment|OtherThan|Capacity|Maximum|Available|Remaining|Covenant|RightOfUse|Abstract|Asset/i;
const FINANCE_LEASE = /FinanceLease|CapitalLease/i;
const isDebtTag = (tag: string): boolean => DEBT_LIKE.test(tag) && !NOT_DEBT.test(tag) && !(FINANCE_LEASE.test(tag) && !/Debt|Borrowing/i.test(tag));
/** Interest a company with debt would pay; a net interest line counts when it is an expense. */
const INTEREST_TAGS = [
  "InterestExpense",
  "InterestExpenseNonoperating",
  "InterestExpenseDebt",
  "InterestAndDebtExpense",
  "InterestExpenseOther",
  "InterestExpenseBorrowings",
  "InterestPaidNet",
  "InterestPaid",
  "InterestCostsIncurred",
];
const NET_INTEREST_TAGS = ["InterestIncomeExpenseNonoperatingNet", "InterestIncomeExpenseNet"];
const DEBT_PROCEEDS_TAGS = [
  "ProceedsFromIssuanceOfLongTermDebt",
  "ProceedsFromIssuanceOfDebt",
  "ProceedsFromNotesPayable",
  "ProceedsFromLinesOfCredit",
  "ProceedsFromIssuanceOfLongTermDebtAndCapitalSecuritiesNet",
];
const DEBT_REPAYMENT_TAGS = ["RepaymentsOfLongTermDebt", "RepaymentsOfDebt", "RepaymentsOfNotesPayable", "RepaymentsOfLinesOfCredit"];
/** Interest above this share of total assets suggests debt the standard tags do not show. */
const NO_DEBT_INTEREST_SHARE = 0.001;
const NO_DEBT_MARK = "No borrowings";
const FINANCE_LEASES_MARK = "Finance lease liabilities only";
const INTERIM_MARK = "No borrowings are reported on the balance sheet";
/** In the formula of a debt figure set by the interim test (interest against liabilities, not assets). */
const INTERIM_TEST = "under 0.5% of total liabilities";

// ── Statement assembly ──────────────────────────────────────────────────────

export interface Header {
  date: string;
  period: StatementPeriod;
  fiscalYear: number;
}

const HEADER: Header = { date: "", period: "FY", fiscalYear: 0 };
const lineKeys = (statement: object): string[] =>
  Object.keys(statement).filter((key) => !(key in HEADER));
export const INCOME_KEYS = lineKeys(incomeStatement(HEADER));
export const BALANCE_KEYS = lineKeys(balanceSheet(HEADER));
export const CASH_FLOW_KEYS = lineKeys(cashFlowStatement(HEADER));

/** Keeps the canonical lines and drops the "_" working lines. */
export function finish<T>(header: Header, lines: Lines, keys: string[]): T {
  const out: Record<string, unknown> = { ...header };
  for (const key of keys) out[key] = lines[key] ?? null;
  return out as T;
}

const read = (rules: LineRule[], get: (rule: LineRule) => SourcedValue | null): Lines =>
  Object.fromEntries(rules.map((rule) => [rule.line, get(rule)]));

const quarterLabel = (quarter: Quarter): StatementPeriod => `Q${quarter}` as StatementPeriod;

/** Lines a valuation cannot do without; each is reported when missing from the latest year. */
const REQUIRED_LINES: { statement: "income" | "balance" | "cashFlow"; line: string; label: string }[] = [
  { statement: "income", line: "revenue", label: "Revenue" },
  { statement: "income", line: "costOfRevenue", label: "Cost of revenue" },
  { statement: "income", line: "operatingIncome", label: "Operating income" },
  { statement: "income", line: "depreciationAndAmortization", label: "Depreciation and amortization" },
  { statement: "income", line: "incomeBeforeTax", label: "Pre-tax income" },
  { statement: "income", line: "incomeTaxExpense", label: "Income tax expense" },
  { statement: "income", line: "netIncome", label: "Net income" },
  { statement: "income", line: "weightedAverageSharesOutDiluted", label: "Diluted share count" },
  { statement: "balance", line: "cashAndCashEquivalents", label: "Cash and cash equivalents" },
  { statement: "balance", line: "totalCurrentAssets", label: "Current assets" },
  { statement: "balance", line: "totalCurrentLiabilities", label: "Current liabilities" },
  { statement: "balance", line: "totalAssets", label: "Total assets" },
  { statement: "balance", line: "totalDebt", label: "Total debt" },
  { statement: "balance", line: "totalStockholdersEquity", label: "Shareholders' equity" },
  { statement: "cashFlow", line: "operatingCashFlow", label: "Operating cash flow" },
  { statement: "cashFlow", line: "capitalExpenditure", label: "Capital expenditure" },
  { statement: "cashFlow", line: "stockBasedCompensation", label: "Stock-based compensation" },
];

/** Lines the latest balance sheet takes from the annual report when its quarterly filing does not state them. */
const CARRIED_FORWARD_KEYS = [
  "optionsOutstanding",
  "optionsExercisePrice",
  "unvestedShareAwards",
  "pensionDeficit",
  "leaseLiabilities",
  "equityMethodInvestments",
] as const;

/** A difference smaller than this share of the total is treated as rounding. */
const CHECK_TOLERANCE = 0.005;
/** The base lines of a balance sheet's equity section, read together from one filing when a later one restated equity alone. */
const EQUITY_SECTION: ReadonlySet<string> = new Set(["totalStockholdersEquity", "_equityIncludingNci", "minorityInterest", "preferredStock", "retainedEarnings"]);
/** Year-to-date revenue and the quarters within it should agree to within this share. */
const MIXED_BASIS_TOLERANCE = 0.02;
/**
 * The fourth quarter's share of annual revenue should not move by more than this
 * from one year to the next. Across 28 large companies checked in December 2026
 * the largest move was 3.3 points.
 */
const FOURTH_QUARTER_SHARE_TOLERANCE = 0.06;

/**
 * Total liabilities plus total equity, for balance sheets that print both but
 * not their sum (most UK and European ones).
 */
function liabilitiesPlusEquity(balance: Lines): number | null {
  const liabilities = num(balance, "totalLiabilities");
  if (liabilities === null || balance.totalLiabilities?.source.kind === "derived") return null;
  const parent = num(balance, "totalStockholdersEquity");
  const including = num(balance, "_equityIncludingNci");
  // minorityInterest already holds any redeemable noncontrolling interests; the reported total equity does not.
  const temporary = temporaryEquityTotal(balance);
  const equity =
    including !== null
      ? including + temporary
      : parent === null
        ? null
        : parent + (num(balance, "minorityInterest") ?? 0) + temporary - (num(balance, "_redeemableNoncontrollingInterest") ?? 0);
  return equity === null ? null : liabilities + equity;
}

/**
 * Checks on one year's statements: the balance sheet balances, and the cash
 * flow sections add up to the change in cash.
 */
export function checkStatements(balance: Lines, cashFlow: Lines, period: string, openingBalance?: Lines | null): DataWarning[] {
  const warnings: DataWarning[] = [];
  const assets = num(balance, "totalAssets");
  const liabilitiesAndEquity = num(balance, "_liabilitiesAndEquity") ?? liabilitiesPlusEquity(balance);
  const hasBalanceSheet = Object.values(balance).some((line) => line !== null && line !== undefined);
  if (!hasBalanceSheet) {
    warnings.push({
      code: "balance-check-not-possible",
      severity: "info",
      message: "There is no balance sheet for this year to check: annual reports usually print two years of it.",
      period,
    });
  } else if (assets !== null && liabilitiesAndEquity !== null) {
    if (Math.abs(assets - liabilitiesAndEquity) > Math.abs(assets) * CHECK_TOLERANCE) {
      warnings.push({
        code: "balance-sheet-does-not-balance",
        severity: "warning",
        message: `Total assets (${assets}) differ from total liabilities and equity (${liabilitiesAndEquity}).`,
        period,
      });
    }
  } else {
    warnings.push({
      code: "balance-check-not-possible",
      severity: "info",
      message: "The balance sheet could not be checked: total assets or total liabilities and equity is not reported.",
      period,
    });
  }

  const operating = num(cashFlow, "operatingCashFlow");
  const investing = num(cashFlow, "investingCashFlow");
  const financing = num(cashFlow, "financingCashFlow");
  const change = num(cashFlow, "netChangeInCash");
  if (operating !== null && investing !== null && financing !== null && change !== null) {
    const changeSource = cashFlow.netChangeInCash!.source;
    const excludesFx = changeSource.kind === "reported" && changeSource.tag.includes("Excluding");
    const fxLine = cashFlow._fxEffectOnCash;
    const fx = excludesFx ? 0 : (fxLine?.value ?? 0);
    // A filer that splits the currency effect may tag the discontinued operations' part on its own.
    const fxDisposalGroup =
      excludesFx || (fxLine?.source.kind === "reported" && fxLine.source.tag.includes("DisposalGroupIncludingDiscontinued"))
        ? null
        : num(cashFlow, "_fxEffectOnCashDisposalGroup");
    const sum = operating + investing + financing + fx;
    const scale = Math.max(Math.abs(operating), Math.abs(investing), Math.abs(financing), 1);
    const withDisposalGroups = num(cashFlow, "_netChangeInCashWithDisposalGroups");
    const close = (a: number, b: number | null): boolean => b !== null && Math.abs(a - b) <= scale * CHECK_TOLERANCE;

    // The section totals are on a continuing basis; discontinued operations' cash flows add back to them.
    const parts = ["_discontinuedOperating", "_discontinuedInvesting", "_discontinuedFinancing"].map((key) => num(cashFlow, key));
    const discontinuedTotal =
      num(cashFlow, "_discontinuedCashFlow") ??
      (parts.some((part) => part !== null) ? parts.reduce<number>((acc, part) => acc + (part ?? 0), 0) : null);
    const sums = new Set<number>();
    for (const discontinued of [0, num(cashFlow, "_discontinuedOperating"), discontinuedTotal]) {
      if (discontinued === null) continue;
      for (const currency of [fx, ...(fxDisposalGroup !== null ? [fx + fxDisposalGroup] : [])]) {
        const base = operating + investing + financing + discontinued;
        // Some statements (most IFRS ones) print the change in cash before the currency effect.
        sums.add(base + currency);
        sums.add(base);
      }
    }
    const totals = ["_operatingCashFlowTotal", "_investingCashFlowTotal", "_financingCashFlowTotal"].map((key) => num(cashFlow, key));
    if (totals.every((total) => total !== null)) {
      const base = totals.reduce<number>((acc, total) => acc + total!, 0);
      sums.add(base + fx);
      sums.add(base);
    }
    // Cash moved into or out of businesses held for sale is a line of its own on the way to closing cash.
    const changes: (number | null)[] = [change, withDisposalGroups];
    const opening = (key: string): number | null => (openingBalance ? num(openingBalance, key) : null);
    const closingWith = num(balance, "_cashIncludingDisposalGroup");
    const openingWith = opening("_cashIncludingDisposalGroup");
    if (closingWith !== null && openingWith !== null) changes.push(closingWith - openingWith);
    const closingHeld = num(balance, "_cashInDisposalGroup");
    const openingHeld = opening("_cashInDisposalGroup");
    if (closingHeld !== null || openingHeld !== null) {
      for (const total of [...sums]) sums.add(total + (openingHeld ?? 0) - (closingHeld ?? 0));
    }

    const matched = [...sums].some((total) => changes.some((target) => close(total, target)));
    if (!matched) {
      const residual = Math.min(...[...sums].map((total) => Math.abs(change - total)));
      const heldForSale = (lines: Lines | null | undefined): number | null => {
        if (!lines) return null;
        const total = num(lines, "_disposalGroupAssets");
        if (total !== null) return total;
        const current = num(lines, "_disposalGroupAssetsCurrent");
        const noncurrent = num(lines, "_disposalGroupAssetsNoncurrent");
        return current === null && noncurrent === null ? null : (current ?? 0) + (noncurrent ?? 0);
      };
      const held = Math.max(heldForSale(balance) ?? 0, heldForSale(openingBalance) ?? 0);
      if (held > 0 && residual <= held) {
        warnings.push({
          code: "cash-flow-held-for-sale",
          severity: "info",
          message: `Cash flows differ from the change in cash by ${Math.round(residual)}; the company held assets for sale of ${held}, whose cash is reported on a separate line the filing tags in its own way.`,
          period,
        });
      } else {
        warnings.push({
          code: "cash-flow-does-not-sum",
          severity: "warning",
          message: `Operating, investing and financing cash flows plus currency effects (${sum}) differ from the change in cash (${change}).`,
          period,
        });
      }
    }
  } else {
    warnings.push({
      code: "cash-flow-check-not-possible",
      severity: "info",
      message: "The cash flow statement could not be checked: a section total or the change in cash is not reported.",
      period,
    });
  }
  return warnings;
}

/**
 * Whether a period's diluted share count is in whole shares, tested against what
 * the company says each share earned. Net income ÷ EPS is the first test; when the
 * EPS numerator is not net income (preferred dividends, accretion of redeemable
 * noncontrolling interests, if-converted add-backs), the numerator the company
 * tags is tried, then basic shares and basic EPS, then EPS rounding to the cent.
 * If none agrees, the count is compared with the shares outstanding on the cover
 * page: agreeing, it is whole shares and the gap is in the numerator (an info
 * note); disagreeing, the count is wrong (a warning).
 */
export function shareCountCheck(lines: Lines, anchor: number | null, period: string): DataWarning | null {
  const diluted = num(lines, "weightedAverageSharesOutDiluted");
  const eps = num(lines, "epsDiluted");
  if (diluted === null || diluted <= 0 || eps === null || Math.abs(eps) < 0.05) return null;
  // A count derived from net income ÷ EPS agrees with it by construction.
  if (lines.weightedAverageSharesOutDiluted?.source.kind === "derived" && lines.weightedAverageSharesOutDiluted.source.formula.includes("÷ diluted EPS")) return null;
  const netIncome = num(lines, "netIncome");
  const toCommon = num(lines, "_netIncomeToCommonDiluted") ?? num(lines, "_netIncomeToCommonBasic");
  const agrees = (shares: number, numerator: number | null, perShare: number | null): boolean =>
    numerator !== null && perShare !== null && Math.abs(perShare) >= 0.01 && numerator / perShare > 0 && within(shares / (numerator / perShare), 0.8, 1.25);
  if (agrees(diluted, netIncome, eps) || agrees(diluted, toCommon, eps)) return null;
  const basic = num(lines, "weightedAverageSharesOut");
  const basicEps = num(lines, "eps");
  if (basic !== null && basic > 0 && within(diluted / basic, 0.995, 1.25) && (agrees(basic, toCommon, basicEps) || agrees(basic, netIncome, basicEps))) return null;
  // EPS is printed to the cent, so a small EPS carries a large rounding error.
  for (const numerator of [toCommon, netIncome]) {
    if (numerator !== null && Math.abs(numerator / diluted - eps) <= 0.005 + 0.02 * Math.abs(eps)) return null;
  }
  const count = basic !== null && basic > 0 ? basic : diluted;
  const implied = (toCommon ?? netIncome) === null ? null : (toCommon ?? netIncome)! / eps;
  if (anchor !== null && within(count / anchor, 0.67, 1.5)) {
    return {
      code: "eps-numerator-differs",
      severity: "info",
      message: `Net income ÷ diluted EPS${implied === null ? "" : ` (${Math.round(implied)})`} differs from the diluted share count (${Math.round(diluted)}), but the count agrees with the ${Math.round(anchor)} shares outstanding the company states, so the count is in whole shares. Earnings per share is computed on a different numerator, such as income after preferred dividends or an adjustment to redeemable noncontrolling interests.`,
      line: "weightedAverageSharesOutDiluted",
      period,
    };
  }
  return {
    code: "share-count-inconsistent",
    severity: "warning",
    message: `The diluted share count (${Math.round(diluted)}) agrees neither with net income ÷ diluted EPS${implied === null ? "" : ` (${Math.round(implied)})`} nor with the shares outstanding the company states${anchor === null ? "" : ` (${Math.round(anchor)})`}. The count, EPS or net income is mis-scaled.`,
    line: "weightedAverageSharesOutDiluted",
    period,
  };
}

/** How the latest-year warnings name where the figures come from. */
export interface WarningWording {
  /** Follows a line's name: "Revenue is not available from the company's filings". */
  lineMissing: string;
  longTermDebtMissing: string;
}

const SEC_WORDING: WarningWording = {
  lineMissing: "is not available from the company's filings",
  longTermDebtMissing: "No long-term debt was found under a standard tag. Total debt shows short-term debt only and may be understated.",
};

/** Checks on the latest year: lines a valuation needs that are missing, and figures that do not agree with each other. */
export function latestYearWarnings(
  latestLines: Record<"income" | "balance" | "cashFlow", Lines>,
  latestLabel: string,
  wording: WarningWording,
  previousBalance?: Lines,
): DataWarning[] {
  const warnings: DataWarning[] = [];
// Operating income far from pre-tax income plus net interest usually means the company's line is a segment
// measure or leaves items out. A derived figure is checked too, unless it is the pre-tax route itself.
const operatingIncome = latestLines.income.operatingIncome;
const implied = pretaxOperatingIncome(latestLines.income);
const viaPretax = operatingIncome?.source.kind === "derived" && operatingIncome.source.formula.startsWith("Pre-tax income");
if (operatingIncome && !viaPretax && implied !== null && operatingIncomeApart(operatingIncome.value, implied)) {
  const isDerived = operatingIncome.source.kind === "derived";
  warnings.push({
    code: "operating-income-inconsistent",
    severity: isDerived ? "warning" : "info",
    message: isDerived
      ? `Operating income estimated from the cost lines (${millions(operatingIncome.value)}) is far from pre-tax income plus net interest (${millions(implied)})${num(latestLines.income, "_otherNonoperatingIncome") ? `, which includes other non-operating income of ${millions(num(latestLines.income, "_otherNonoperatingIncome")!)}` : ""}.`
      : `Reported operating income (${operatingIncome.value}) is far from pre-tax income plus net interest (${implied}). The company's operating income line may be a segment measure, or sit above large other income or charges.`,
    line: "operatingIncome",
    period: latestLabel,
  });
}

const totalDebt = latestLines.balance.totalDebt;
// Only a total built from short-term debt alone can be understated; a reported total is whole.
const debtIsReportedTotal = totalDebt?.source.kind === "derived" && totalDebt.source.formula === "Reported total debt";
// A company may simply have no long-term debt. Warn only on a sign of some we did not read: interest larger
// than the short-term debt could carry, or long-term debt a year earlier that was not repaid.
const interestPaid = num(latestLines.income, "interestExpense") ?? 0;
const interestSuggestsMore =
  interestPaid > Math.max(0.12 * (num(latestLines.balance, "shortTermDebt") ?? 0), 0.002 * (num(latestLines.balance, "totalLiabilities") ?? 0));
const priorLongTermDebt = previousBalance ? num(previousBalance, "longTermDebt") : null;
const notRepaid =
  priorLongTermDebt !== null && priorLongTermDebt > 0 && Math.abs(num(latestLines.cashFlow, "debtRepayment") ?? 0) < priorLongTermDebt;
if (totalDebt && !debtIsReportedTotal && num(latestLines.balance, "longTermDebt") === null && (interestSuggestsMore || notRepaid)) {
  warnings.push({
    code: "long-term-debt-missing",
    severity: "warning",
    message: wording.longTermDebtMissing,
    line: "totalDebt",
    period: latestLabel,
  });
}

for (const required of REQUIRED_LINES) {
  if (!latestLines[required.statement][required.line]) {
    warnings.push({
      code: "line-missing",
      severity: "warning",
      message: `${required.label} ${wording.lineMissing} for ${latestLabel}.`,
      line: required.line,
      period: latestLabel,
    });
  }
}
  return warnings;
}

// ── A business sold or spun off since the latest annual report ─────────────

/** The warning code for last twelve months built on a fiscal year the latest 10-Q has since restated. */
export const LTM_RESTATED_BASIS = "ltm-restated-basis";
/** The warning code for fiscal years before the first one the latest 10-K restated for a business sold, spun off or combined. */
export const HISTORY_RESTATED = "history-restated";
/** How a twelve-month figure that only the annual report states is described. */
const YEAR_STANDS_FOR_LTM = "the quarterly filings since do not state it, so the year's figure stands for the twelve months";

/** The latest 10-K's figure for an earlier year more than this far from the year's first-filed figure is a restatement. */
const HISTORY_RESTATED_SHARE = 0.1;

/** Discontinued operations, after tax, under the tags companies use for the total. */
const DISCONTINUED_TAGS = [
  "IncomeLossFromDiscontinuedOperationsNetOfTax",
  "IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity",
  "IncomeLossFromDiscontinuedOperationsNetOfTaxIncludingPortionAttributableToNoncontrollingInterest",
  "DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTax",
  "DiscontinuedOperationIncomeLossFromDiscontinuedOperationDuringPhaseOutPeriodNetOfTax",
];
/** A restatement of last year's year-to-date revenue by more than this share is a business taken out of it. */
const RESTATEMENT_SHARE = 0.03;
/** Last year's span restated again, beyond the 10-K's own restatement, by more than this (as a log ratio). */
const RESTATED_AGAIN = 0.15;
/** Discontinued operations newly reported for last year's span, above this share of its revenue, are a business taken out. */
const DISCONTINUED_SHARE = 0.01;

/** Dollars as a reader writes them: "37.7bn", "391m". */
const money = (dollars: number): string =>
  Math.abs(dollars) >= 1e9 ? `${(dollars / 1e9).toFixed(1)}bn` : `${Math.round(dollars / 1e6).toLocaleString("en-US")}m`;
/** "2026-06-29" as "June 29, 2026". */
const longDate = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const spanText = (start: string, end: string): string => {
  const months = Math.round((daysApart(start, end) + 1) / 30.44);
  return months === 3 ? "three months" : months === 6 ? "six months" : months === 9 ? "nine months" : `${months} months`;
};

/**
 * Whether the latest 10-Q restated last year for a business sold or spun off after the latest fiscal year end, and the
 * figures that show it. Two signs, either enough:
 *   - Last year's year-to-date revenue, as the latest 10-Q gives it, differs by more than 3% from the same span as an
 *     earlier filing gave it, and the latest 10-K did not restate its own prior year in the same proportion (a business
 *     separated before that 10-K, which restated everything it shows: Honeywell's Solstice).
 *   - The latest 10-Q reports discontinued operations for last year's span that exceed, by more than 1% of that span's
 *     revenue, what the latest 10-K reports for the whole fiscal year (FedEx Freight, spun off the day after FedEx's
 *     fiscal year ended, its prior-year span new to the four-month transition period).
 */
function separationSinceYearEnd(
  index: FactIndex,
  revenueRule: LineRule,
  latestYear: FiscalYear,
  yearBefore: FiscalYear | null,
  currentYear: FiscalYear,
  ytdEnd: string,
): { end: string; evidence: string } | null {
  if (!latestYear.end) return null;
  // The revenue tag the year to date is read from: the largest that gives this year's span and last year's.
  let best: { tag: string; current: RawFact; prior: RawFact } | null = null;
  for (const { tag } of revenueRule.candidates) {
    const current = index.duration(tag, "USD", currentYear.start, ytdEnd);
    if (!current?.start) continue;
    const span = daysApart(current.start, current.end);
    const prior = index
      .all(tag, "USD")
      .filter((row) => row.start && Math.abs(daysApart(row.start, latestYear.start)) <= START_SLACK_DAYS && Math.abs(daysApart(row.end, shiftDays(current.end, -365))) <= 10 && Math.abs(daysApart(row.start, row.end) - span) <= 10)
      .sort((a, b) => b.filed.localeCompare(a.filed))[0];
    if (!prior) continue;
    if (!best || current.val > best.current.val) best = { tag, current, prior };
  }
  if (!best || !(best.prior.val > 0)) return null;
  const { tag, prior } = best;
  const span = `${spanText(prior.start!, prior.end)} to ${prior.end}`;

  // Revenue for last year's span, restated since an earlier filing gave it.
  const earlier = index.durationsFor(tag, "USD", prior.start!, prior.end).filter((row) => row.filed < prior.filed && row.accn !== prior.accn).at(-1);
  if (earlier && earlier.val > 0) {
    const ratio = prior.val / earlier.val;
    let tenK = 1;
    const yearFact = index.duration(tag, "USD", latestYear.start, latestYear.end);
    if (yearBefore?.end && yearFact) {
      const asRestated = index.durationIn(tag, "USD", yearBefore.start, yearBefore.end, yearFact.accn);
      const asFirstFiled = index.durationsFor(tag, "USD", yearBefore.start, yearBefore.end)[0];
      if (asRestated && asFirstFiled && asFirstFiled.val > 0) tenK = asRestated.val / asFirstFiled.val;
    }
    // Where the 10-K restated too, the 10-Q's restatement must go well beyond it: a separation's share of nine months
    // differs a little from its share of the year (DuPont's Qnity: 60% of nine months kept, 55% of the year).
    const beyondTenK = Math.abs(tenK - 1) <= RESTATEMENT_SHARE ? Math.abs(ratio - tenK) > RESTATEMENT_SHARE : Math.abs(Math.log(ratio / tenK)) > RESTATED_AGAIN;
    if (Math.abs(ratio - 1) > RESTATEMENT_SHARE && beyondTenK) {
      return { end: ytdEnd, evidence: `revenue for the ${span} is ${money(prior.val)} there, against ${money(earlier.val)} as first filed` };
    }
  }

  // Discontinued operations for last year's span, new since the 10-K.
  const largest = (facts: (RawFact | null)[]): number => Math.max(0, ...facts.map((fact) => (fact ? Math.abs(fact.val) : 0)));
  const nowReported = largest(DISCONTINUED_TAGS.map((t) => index.durationIn(t, "USD", prior.start!, prior.end, prior.accn)));
  const inTheYear = largest(DISCONTINUED_TAGS.map((t) => index.duration(t, "USD", latestYear.start, latestYear.end!)));
  if (nowReported - inTheYear > DISCONTINUED_SHARE * prior.val) {
    return { end: ytdEnd, evidence: `discontinued operations of ${money(nowReported)} for the ${span}, where FY${latestYear.label} reports ${inTheYear > 0 ? money(inTheYear) : "none"}` };
  }
  return null;
}

export function buildCompanyFinancials(options: BuildOptions): CompanyFinancials {
  const { identity, facts, retrievedAt } = options;
  const annualYears = options.annualYears ?? 5;
  const quarterCount = options.quarters ?? 8;

  const gaap = facts.facts["us-gaap"];
  if (!gaap || Object.keys(gaap).length === 0) {
    throw new UnsupportedCompanyError(
      `${identity.name} does not file US GAAP financial data with the SEC, so it cannot be loaded.`,
    );
  }

  const transition = calendarTransition(options);
  const index = new FactIndex(transition?.facts ?? facts);
  const resolver = new Resolver(index);
  const calendar = buildCalendar(index);
  index.correctFourthQuarters(calendar);
  const completeYears = calendar.filter((year) => year.end !== null);
  if (completeYears.length === 0) {
    throw new UnsupportedCompanyError(`No annual reports with financial data were found for ${identity.name}.`);
  }
  const revenueRule = rulesFor("income").find((rule) => rule.line === "revenue")!;
  const kind = options.kind ?? "operating";
  if (kind === "operating" && !revenueRule.candidates.some((candidate) => index.has(candidate.tag, "USD"))) {
    throw new UnsupportedCompanyError(`${identity.name} does not report revenue in US dollars.`);
  }
  resolver.findRestatedFirstQuarters(revenueRule, calendar);

  const warnings: DataWarning[] = [];
  if (transition) warnings.push({ code: "calendar-transition", severity: "info", message: TRANSITION_NOTE, period: "LTM" });
  const seen = new Set<string>();
  const warnFor = (period: string): Warn => (code, severity, message, line) => {
    const key = `${code}|${line ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({ code, severity, message, ...(line ? { line } : {}), period });
  };
  const quiet: Warn = () => undefined;
  const shareScale: ShareScale = { factor: null };

  // At a company with a captive finance arm the interest paid is mostly the arm's, a cost of its lending business, not
  // interest on the industrial company's debt: it does not stand in for interest expense there.
  const incomeRules = rulesFor("income").filter((rule) => rule.line !== "_interestPaid" || !CAPTIVE_FINANCE_FILERS.has(identity.ticker.toUpperCase()));
  const balanceRules = rulesFor("balance");
  const cashFlowRules = rulesFor("cashFlow");

  // Shares outstanding the company states near a period end, to tell a mis-scaled share count from a
  // mis-scaled net income: the cover page of the next filing, else the counts its other years agree on.
  const dilutedRule = incomeRules.find((rule) => rule.line === "weightedAverageSharesOutDiluted")!;
  const epsDilutedRule = incomeRules.find((rule) => rule.line === "epsDiluted")!;
  const netIncomeRule = incomeRules.find((rule) => rule.line === "netIncome")!;
  let typicalShares: number | null | undefined;
  const sharesNear = (end: string): number | null => {
    const cover = index.coverPageShares
      .filter((row) => row.end >= end && daysApart(end, row.end) <= 200)
      .sort((a, b) => a.end.localeCompare(b.end) || b.filed.localeCompare(a.filed))[0];
    if (cover) return cover.val;
    if (typicalShares === undefined) {
      const agreeing: number[] = [];
      for (const year of completeYears) {
        const shares = resolver.fullYear(dilutedRule, year)?.value;
        const eps = resolver.fullYear(epsDilutedRule, year)?.value;
        const income = resolver.fullYear(netIncomeRule, year)?.value;
        if (!shares || !eps || !income || Math.abs(eps) < 0.01) continue;
        if (within(shares / (income / eps), 0.8, 1.25)) agreeing.push(shares);
      }
      agreeing.sort((a, b) => a - b);
      typicalShares = agreeing.length ? agreeing[Math.floor(agreeing.length / 2)]! : null;
    }
    return typicalShares;
  };
  const shareContext = (period: string, end: string): ShareContext => ({ period, end, anchor: sharesNear(end) });

  // ── No borrowings ──
  // A balance sheet with no debt line usually means no debt, but it can also mean debt under a tag the SEC's
  // data does not serve (company-specific or segment-only). Debt is set to 0 only on evidence.
  const yearEnds = new Set(completeYears.map((year) => year.end));
  const yearMax = (tags: string[], year: FiscalYear, size: (value: number) => number = Math.abs): number | null => {
    let best: number | null = null;
    for (const tag of tags) {
      const fact = index.duration(tag, "USD", year.start, year.end!);
      if (fact && (best === null || size(fact.val) > best)) best = size(fact.val);
    }
    return best;
  };
  const interestIn = (year: FiscalYear): number =>
    Math.max(yearMax(INTEREST_TAGS, year) ?? 0, yearMax(NET_INTEREST_TAGS, year, (v) => (v < 0 ? -v : 0)) ?? 0);
  const noDebtCache = new Map<string, NoDebtEvidence | null>();
  const noDebtAt = (date: string, lines: Lines): NoDebtEvidence | null => {
    if (!noDebtCache.has(date)) noDebtCache.set(date, findNoDebtEvidence(date, lines));
    return noDebtCache.get(date)!;
  };
  const findNoDebtEvidence = (date: string, lines: Lines): NoDebtEvidence | null => {
    const assets = num(lines, "totalAssets");
    if (assets === null || assets <= 0) return null;
    const atDate = index.instantsAt(date);
    const debtAtDate = atDate.filter(({ tag }) => isDebtTag(tag));
    const borrowingAtDate = debtAtDate.some(({ fact }) => fact.val !== 0);
    const zeroTag = debtAtDate.find(({ fact }) => fact.val === 0)?.tag;
    const lease = (tag: string): number | null => index.instant(tag, "USD", date)?.val ?? null;
    const leases = { current: lease("FinanceLeaseLiabilityCurrent"), noncurrent: lease("FinanceLeaseLiabilityNoncurrent"), total: lease("FinanceLeaseLiability") };
    const kind: NoDebtEvidence["kind"] = leases.current || leases.noncurrent || leases.total ? "financeLeasesOnly" : "none";
    const year = completeYears.find((y) => y.end! >= date) ?? completeYears.at(-1)!;
    const interest = interestIn(year);

    // The strict test: no borrowing tagged at the date or any later date, and interest under 0.1% of assets.
    // Debt tagged at a later date suggests it existed now under a tag that cannot be seen.
    let laterBorrowing = false;
    for (const { tag, fact } of index.instantsAfter(date)) {
      if (fact.val !== 0 && isDebtTag(tag)) {
        laterBorrowing = true;
        break;
      }
    }
    const strict = !borrowingAtDate && !laterBorrowing && interest <= NO_DEBT_INTEREST_SHARE * assets;
    const evidence = (): NoDebtEvidence =>
      kind === "none"
        ? {
            kind,
            formula: `${NO_DEBT_MARK} on the balance sheet: no debt tag is reported at ${date}${zeroTag ? `; ${zeroTag} is reported as 0` : ""}, and interest (${interest}) is under 0.1% of total assets`,
          }
        : {
            kind,
            formula: `${FINANCE_LEASES_MARK}; the company reports no borrowings (no debt tag at ${date}, interest under 0.1% of total assets)`,
            ...leases,
          };

    if (!yearEnds.has(date)) {
      // A quarter: the latest annual balance sheet before it must show the same.
      const prior = [...completeYears].reverse().find((y) => y.end! <= date);
      const annualDebt = prior ? balanceAt(prior.end)!.totalDebt : null;
      if (!annualDebt) return null;
      const formula = annualDebt.source.kind === "derived" ? annualDebt.source.formula : "";
      const annualKind = formula.startsWith(FINANCE_LEASES_MARK) ? "financeLeasesOnly" : annualDebt.value === 0 ? "none" : null;
      if (annualKind !== kind) return null;
      if (strict) return evidence();
      if (formula.includes(INTERIM_TEST) && !borrowingAtDate) {
        const why = `no debt tag is reported at ${date}, as at the ${prior!.end} year end (interest ${INTERIM_TEST})`;
        return kind === "none"
          ? { kind, formula: `${INTERIM_MARK}: ${why}` }
          : { kind, formula: `${FINANCE_LEASES_MARK}; ${why}`, ...leases };
      }
      return null;
    }
    if (strict) return evidence();

    // The interim test, for a year end: interest under 0.5% of liabilities, and any borrowing in the year
    // small and repaid within it (EMCOR drew and repaid its revolver).
    if (num(lines, "totalDebt") !== null || laterBorrowing) return null;
    const equity = num(lines, "_equityIncludingNci") ?? num(lines, "totalStockholdersEquity");
    const andEquity = num(lines, "_liabilitiesAndEquity");
    const liabilities = num(lines, "totalLiabilities") ?? (andEquity !== null && equity !== null ? andEquity - equity : null);
    if (liabilities === null || liabilities <= 0) return null;
    const proceeds = yearMax(DEBT_PROCEEDS_TAGS, year) ?? 0;
    const repaid = yearMax(DEBT_REPAYMENT_TAGS, year) ?? 0;
    const smallAndRepaid = proceeds < 0.1 * liabilities && Math.abs(proceeds - repaid) <= Math.max(0.005 * liabilities, 0.05 * proceeds);
    if (interest < 0.005 * liabilities && smallAndRepaid) {
      const why = `no debt tag is reported at ${date}, interest (${interest}) is ${INTERIM_TEST}, and borrowings drawn in the year (${proceeds}) were repaid within it`;
      return kind === "none"
        ? { kind, formula: `${INTERIM_MARK}: ${why}` }
        : { kind, formula: `${FINANCE_LEASES_MARK}; ${why}`, ...leases };
    }
    return null;
  };

  const totalAssetsRule = balanceRules.find((rule) => rule.line === "totalAssets")!;
  // The debt total as the latest balance sheet composes it: the tag the latest date any of its tags is stated at reads.
  const debtTotalRule = balanceRules.find((rule) => rule.line === "_longTermDebtTotal")!;
  const latestDate = Math.max(...debtTotalRule.candidates.flatMap((candidate) => index.all(candidate.tag, debtTotalRule.unit).map((fact) => Date.parse(fact.end))));
  // Read from the index alone, so no filing is registered for a figure the sheets do not show.
  const latestDebtTag = Number.isFinite(latestDate)
    ? (debtTotalRule.candidates.find((candidate) => index.instant(candidate.tag, debtTotalRule.unit, new Date(latestDate).toISOString().slice(0, 10)))?.tag ?? null)
    : null;
  /** Dates whose equity lines were taken from the face balance sheet's filing (a later filing restated equity alone). */
  const equityFromFace = new Map<string, string>();
  const balanceAt = (date: string | null): Lines | null => {
    if (!date) return null;
    const lines = read(balanceRules, (rule) => resolver.instant(rule, date));
    // Copart's face balance sheet presents payables together with accruals.
    // The annual note's trade-only component has no equivalent in the 10-Q.
    // Its Treasury bills are current despite the non-classified XBRL tags.
    if (identity.cik === "0000900075" && identity.ticker === "CPRT") {
      const face = lines.totalCurrentAssets?.source;
      if (face?.kind === "reported") {
        const same = (fact: RawFact) => fact.accn === index.filings[face.filing]!.accession;
        const current = (tag: string, note: string) => resolver.instantFrom({
          statement: "balance", line: tag, unit: "USD", additive: false, candidates: [{ tag, note }],
        }, date, same);
        const payable = current("AccountsPayableAndAccruedLiabilitiesCurrent", "includes accrued liabilities");
        if (payable) lines.accountsPayable = payable;
        // The October 2026 10-Q (0001193125-26-492197) transferred all remaining
        // HTM securities to AFS. Use fair value for AFS, amortized cost for HTM.
        const htm = current("DebtSecuritiesHeldToMaturityAmortizedCostAfterAllowanceForCreditLoss", "current Treasury bills at amortized cost");
        const afs = current("AvailableForSaleSecuritiesDebtSecurities", "current Treasury bills at fair value");
        const bills = (htm?.value ?? 0) > 0 ? htm : afs ?? htm;
        const room = less(lines, "totalCurrentAssets", "cashAndCashEquivalents", "accountsReceivable", "inventory");
        // The tags alone do not establish maturity in future filings.
        if (date <= "2026-10-31" && !lines.shortTermInvestments && bills && room !== null && bills.value >= 0 && bills.value <= room &&
            !(htm?.value && afs?.value)) lines.shortTermInvestments = bills;
      }
    }
    // NVIDIA presents marketable debt and equity separately. Require the
    // same filing's current-asset subtotal to prove the equity is current.
    // Combine before deriving residual assets and changes in working capital.
    const securities = lines.shortTermInvestments;
    if (identity.cik === "0001045810" && identity.ticker === "NVDA" &&
        securities?.source.kind === "reported" && securities.source.tag === "DebtSecuritiesCurrent") {
      const filing = index.filings[securities.source.filing]!;
      const sameFiling = (fact: RawFact) => fact.accn === filing.accession && fact.filed === filing.filed && fact.filed <= retrievedAt.slice(0, 10);
      const equity = index.instantWhere("EquitySecuritiesFvNi", "USD", date, sameFiling);
      const prepaid = index.instantWhere("PrepaidExpenseAndOtherAssetsCurrent", "USD", date, sameFiling);
      const residual = less(lines, "totalCurrentAssets", "cashAndCashEquivalents", "shortTermInvestments", "accountsReceivable", "inventory");
      const sameFace = [lines.totalCurrentAssets, lines.cashAndCashEquivalents, lines.accountsReceivable, lines.inventory]
        .every(line => line?.source.kind === "reported" && index.filings[line.source.filing] === filing);
      if (sameFace && equity && prepaid && equity.val > 0 && residual === equity.val + prepaid.val) {
        lines.shortTermInvestments = derived(securities.value + equity.val,
          `DebtSecuritiesCurrent ($${securities.value / 1e6}m) + EquitySecuritiesFvNi ($${equity.val / 1e6}m) at ${date} (${filing.accession})`);
      }
    }
    // A year's debt tag far below the notes or borrowings the same balance sheet tags under the tag the latest balance
    // sheet reads (PulteGroup's 10-Ks tag only their "other debt" caption, 31m to 77m, as LongTermDebt, beside senior
    // notes of 1.6bn as NotesPayable, the 10-Qs' only debt tag): the date is read on the latest balance sheet's
    // composition, so the history and the twelve months measure the same debt.
    const chosen = lines._longTermDebtTotal;
    if (chosen?.source.kind === "reported" && latestDebtTag && chosen.source.tag !== latestDebtTag) {
      const fact = index.instant(latestDebtTag, debtTotalRule.unit, date);
      if (fact && chosen.value < FAR_BELOW_DEBT * fact.val) {
        lines._longTermDebtTotal = resolver.instant({ ...debtTotalRule, candidates: debtTotalRule.candidates.filter((candidate) => candidate.tag === latestDebtTag) }, date);
      }
    }
    // No liabilities side at all: the company printed no balance sheet for the date (a spin-off's
    // first 10-K shows two years of balance sheets and three of equity). Figures from its notes or
    // its statement of equity alone would mislead, so the sheet is left empty.
    if (!lines._liabilitiesAndEquity && !lines.totalLiabilities && !lines.totalCurrentLiabilities) {
      return Object.fromEntries(Object.keys(lines).map((key) => [key, null]));
    }
    // Total assets as the face balance sheet states them. A later filing may restate assets at an old date
    // in a note (segment assets) or with a typo; total liabilities and equity appears only on the face.
    const assets = lines.totalAssets;
    const andEquity = lines._liabilitiesAndEquity;
    if (assets && andEquity && andEquity.source.kind === "reported" && Math.abs(assets.value - andEquity.value) > Math.abs(andEquity.value) * CHECK_TOLERANCE) {
      const accession = index.filings[andEquity.source.filing]!.accession;
      const face = resolver.instantFrom(totalAssetsRule, date, (fact) => fact.accn === accession) ??
        resolver.instantFrom(totalAssetsRule, date, (fact) => fact.val === andEquity.value);
      if (face) lines.totalAssets = face;
    }
    // Equity restated alone: a later filing's statement of equity may restate equity at an old date (an accounting
    // change applied from an earlier transition date, the insurers' LDTI) while only the original filing gives that
    // date's assets and liabilities (Aflac 2021-12-31: 17,031m restated, 33,253m on the face of the 2021 10-K). When
    // the date then does not balance, its equity lines come from the filing whose face balance sheet gives total
    // liabilities and equity, kept only if they balance there.
    const liabilities = lines.totalLiabilities;
    const parent = lines.totalStockholdersEquity;
    if (andEquity && andEquity.source.kind === "reported" && liabilities?.source.kind === "reported" && parent?.source.kind === "reported") {
      const face = index.filings[andEquity.source.filing]!.accession;
      const tolerance = Math.abs(andEquity.value) * CHECK_TOLERANCE;
      const gap = (sheet: Lines): number =>
        andEquity.value - liabilities.value - temporaryEquityTotal(sheet) - (num(sheet, "totalStockholdersEquity") ?? 0) - (num(sheet, "minorityInterest") ?? 0);
      if (Math.abs(gap(lines)) > tolerance && index.filings[parent.source.filing]!.accession !== face) {
        const fromFace: Lines = { ...lines };
        for (const rule of balanceRules) {
          if (!EQUITY_SECTION.has(rule.line)) continue;
          const value = resolver.instantFrom(rule, date, (fact) => fact.accn === face);
          if (value) fromFace[rule.line] = value;
        }
        if (fromFace.totalStockholdersEquity !== parent && Math.abs(gap(fromFace)) <= tolerance) {
          Object.assign(lines, fromFace);
          equityFromFace.set(date, face);
        }
      }
    }
    // Temporary equity tagged only with a dimension, which the company facts leave out (Ares tags its redeemable
    // interests in consolidated funds and in the Ares Operating Group by srt:ConsolidatedEntitiesAxis: 1,096m at
    // 2021-12-31): what the face balance sheet leaves between its total liabilities and its total equity, all from
    // the one filing, when no temporary equity is tagged and the sheet does not balance without it. A gap within the
    // balance check's tolerance is left alone (rounding, or a line the tags do not show); so is one that equity
    // attributable to shareholders and noncontrolling interests fill (a total-equity tag on another column, Agilent).
    // It is shown with the noncontrolling interests, as tagged redeemable noncontrolling interests are: where it
    // arises (Ares, BlackRock) it is outside holders' redeemable interests in consolidated funds and operating
    // entities, not preferred stock ranking ahead of the shares.
    if (!lines._temporaryEquityTotal && !lines._temporaryEquity && !lines._redeemableNoncontrollingInterest && andEquity?.source.kind === "reported") {
      const face = index.filings[andEquity.source.filing]!.accession;
      const onFace = (line: string): number | null =>
        resolver.instantFrom(balanceRules.find((rule) => rule.line === line)!, date, (fact) => fact.accn === face)?.value ?? null;
      const [liabilitiesOnFace, equityOnFace, parentOnFace] = [onFace("totalLiabilities"), onFace("_equityIncludingNci"), onFace("totalStockholdersEquity")];
      const tolerance = Math.abs(andEquity.value) * CHECK_TOLERANCE;
      if (liabilitiesOnFace !== null && equityOnFace !== null) {
        const remainder = andEquity.value - liabilitiesOnFace - equityOnFace;
        const filledByParts = parentOnFace !== null && Math.abs(andEquity.value - liabilitiesOnFace - parentOnFace - (onFace("minorityInterest") ?? 0)) <= tolerance;
        if (remainder > tolerance && !filledByParts) {
          lines._redeemableNoncontrollingInterest = derived(
            remainder,
            "temporary equity tagged only by dimension (total liabilities and equity − total liabilities − total equity, as the face balance sheet states them)",
          );
        }
      }
    }
    deriveBalance(
      lines,
      (current) => noDebtAt(date, current),
      // The 10-K's maturity table, at a fiscal year end only: a 10-Q's is often laid out by calendar year from what is
      // left of the current one, and its first rung is not the twelve months.
      () => {
        if (!yearEnds.has(date)) return null;
        const rungs = MATURITY_TAGS.map((tag) => index.instant(tag, "USD", date)?.val ?? null);
        return { nextYear: rungs[0]!, later: rungs.slice(1) };
      },
    );
    return lines;
  };

  // ── Annual ────────────────────────────────────────────────────────────────
  const shownYears = completeYears.slice(-annualYears);
  const latestYear = shownYears[shownYears.length - 1]!;
  const latestLabel = `FY${latestYear.label}`;

  const annualIncome: SourcedIncomeStatement[] = [];
  const annualBalance: SourcedBalanceSheet[] = [];
  const annualCashFlow: SourcedCashFlowStatement[] = [];
  const latestLines: Record<"income" | "balance" | "cashFlow", Lines> = { income: {}, balance: {}, cashFlow: {} };
  let previousBalance: Lines | undefined;
  let lastBalance: Lines | undefined;

  for (const year of shownYears) {
    const header: Header = { date: year.end!, period: "FY", fiscalYear: year.label };
    const isLatest = year === latestYear;
    const warn = isLatest ? warnFor(latestLabel) : quiet;

    const income = read(incomeRules, (rule) => resolver.fullYear(rule, year));
    const context = shareContext(`FY${year.label}`, year.end!);
    deriveIncome(income, warn, shareScale, context);
    const shareCheck = shareCountCheck(income, context.anchor, context.period);
    if (shareCheck) warnings.push(shareCheck);
    annualIncome.push(finish(header, income, INCOME_KEYS));

    const balance = balanceAt(year.end)!;
    annualBalance.push(finish(header, balance, BALANCE_KEYS));
    previousBalance = lastBalance;
    lastBalance = balance;

    const cashFlow = read(cashFlowRules, (rule) => resolver.fullYear(rule, year));
    const openingBalance = balanceAt(shiftDays(year.start, -1));
    deriveCashFlow(cashFlow, balance, openingBalance, income);
    annualCashFlow.push(finish(header, cashFlow, CASH_FLOW_KEYS));

    if (isLatest) Object.assign(latestLines, { income, balance, cashFlow });

    warnings.push(...checkStatements(balance, cashFlow, `FY${year.label}`, openingBalance));
  }

  warnings.push(...latestYearWarnings(latestLines, latestLabel, SEC_WORDING, previousBalance));

  // The years before the latest 10-K's restatement for a business sold or spun off: the 10-K restates the years it
  // shows (three of income), and the years before them stay as first filed, with the business (DuPont's FY2025 10-K
  // gives FY2023 revenue as 6,614m without Qnity, first filed as 12,068m; FY2021 and FY2022 are with it).
  const latestRevenue = latestLines.income.revenue;
  if (latestRevenue?.source.kind === "reported") {
    const tag = latestRevenue.source.tag;
    const accession = index.filings[latestRevenue.source.filing]?.accession;
    const restated = accession
      ? shownYears.slice(0, -1).find((year) => {
          const asLatest = index.durationIn(tag, "USD", year.start, year.end!, accession);
          const asFirst = index.durationsFor(tag, "USD", year.start, year.end!)[0];
          return asLatest && asFirst && asFirst.val > 0 && Math.abs(asLatest.val / asFirst.val - 1) > HISTORY_RESTATED_SHARE;
        })
      : undefined;
    // The years before it that an earlier 10-K had already restated on the same basis: the 10-K a year's figure is
    // read from states a later shown year as the latest 10-K does (GE's FY2022 revenue of 29,139m is from its FY2024
    // 10-K, which gives FY2023 as 35,348m, the latest 10-K's figure; its FY2021 is from the FY2023 10-K, which gives
    // FY2023 with Vernova). Those years are like-for-like, and the first restated year moves back to them.
    let first = restated;
    if (restated && accession) {
      const at = shownYears.indexOf(restated);
      const shownRevenue = (i: number): SourcedValue | null => annualIncome[i]?.revenue ?? null;
      for (let i = at - 1; i >= 0; i -= 1) {
        const own = shownRevenue(i);
        if (!own || own.source.kind !== "reported") break;
        const ownTag = own.source.tag;
        const filing = index.filings[own.source.filing]?.accession;
        if (!filing || filing === accession) break;
        const sameBasis = shownYears.slice(at, -1).some((later, offset) => {
          const shown = shownRevenue(at + offset);
          const stated = index.durationIn(ownTag, "USD", later.start, later.end!, filing) ?? index.durationIn(tag, "USD", later.start, later.end!, filing);
          return shown !== null && stated !== null && shown.value > 0 && Math.abs(stated.val / shown.value - 1) <= HISTORY_RESTATED_SHARE;
        });
        if (!sameBasis) break;
        first = shownYears[i]!;
      }
    }
    if (restated && first && first !== shownYears[0]) {
      const asLatest = index.durationIn(tag, "USD", restated.start, restated.end!, accession!)!;
      const asFirst = index.durationsFor(tag, "USD", restated.start, restated.end!)[0]!;
      const before = shownYears.slice(0, shownYears.indexOf(first)).map((year) => `FY${year.label}`);
      const earlier = first === restated ? "" : `; FY${first.label}${first === shownYears[shownYears.indexOf(restated) - 1] ? "" : ` to FY${shownYears[shownYears.indexOf(restated) - 1]!.label}`} ${shownYears.indexOf(restated) - shownYears.indexOf(first) === 1 ? "is" : "are"} from an earlier 10-K already restated on the same basis`;
      warnings.push({
        code: HISTORY_RESTATED,
        severity: "info",
        message: `${before.join(" and ")} ${before.length === 1 ? "is" : "are"} as first filed: the ${latestLabel} 10-K restates FY${restated.label} revenue to ${money(asLatest.val)} from ${money(asFirst.val)} as first filed, ${asLatest.val < asFirst.val ? "for a business sold or spun off" : "for a business combined with it"}${earlier}, and no restatement reaches back to ${before.length === 1 ? "it" : "them"}. Growth across FY${first.label} measures that change, not the business.`,
        line: "revenue",
        period: `FY${first.label}`,
      });
    }
  }
  const latestDebt = latestLines.balance.totalDebt;
  const latestDebtFormula = latestDebt?.source.kind === "derived" ? latestDebt.source.formula : "";
  if (latestDebtFormula.startsWith(INTERIM_MARK) && latestDebtFormula.includes(INTERIM_TEST)) {
    warnings.push({
      code: "no-debt-reported",
      severity: "info",
      message: "No borrowings are reported on the balance sheet, interest expense is negligible and any borrowing in the year was repaid, so total debt is 0.",
      line: "totalDebt",
      period: latestLabel,
    });
  } else if (latestDebtFormula.startsWith(NO_DEBT_MARK)) {
    warnings.push({
      code: "no-borrowings",
      severity: "info",
      message: "The filings show no borrowings, so total debt is 0. Operating lease liabilities are shown separately and are not counted as debt.",
      line: "totalDebt",
      period: latestLabel,
    });
  } else if (latestDebtFormula.startsWith(FINANCE_LEASES_MARK)) {
    warnings.push({
      code: "debt-is-finance-leases",
      severity: "info",
      message: "Total debt is the company's finance lease liabilities; it reports no borrowings.",
      line: "totalDebt",
      period: latestLabel,
    });
  }

  // ── Quarterly ─────────────────────────────────────────────────────────────
  const slots: { year: FiscalYear; quarter: Quarter }[] = [];
  for (const year of calendar) {
    for (const quarter of [1, 2, 3, 4] as Quarter[]) {
      if (quarterEnd(year, quarter)) slots.push({ year, quarter });
    }
  }
  slots.sort((a, b) => quarterEnd(a.year, a.quarter)!.localeCompare(quarterEnd(b.year, b.quarter)!));
  // Across a change of fiscal year, show only contiguous quarters on the
  // new basis. Historical filed annual statements remain unchanged.
  const shownSlots = transition
    ? [{ year: transition.base, quarter: 4 as const }, ...([1, 2, 3] as const).map(quarter => ({ year: transition.current, quarter }))].slice(-quarterCount)
    : slots.slice(-quarterCount);

  const quarterlyIncome: SourcedIncomeStatement[] = [];
  const quarterlyBalance: SourcedBalanceSheet[] = [];
  const quarterlyCashFlow: SourcedCashFlowStatement[] = [];

  for (const { year, quarter } of shownSlots) {
    const end = quarterEnd(year, quarter)!;
    const start = quarterStart(year, quarter);
    const header: Header = { date: end, period: quarterLabel(quarter), fiscalYear: year.label };

    const income = read(incomeRules, (rule) => resolver.quarter(rule, year, quarter));
    const context = shareContext(`${quarterLabel(quarter)} ${year.label}`, end);
    deriveIncome(income, quiet, shareScale, context);
    const shareCheck = shareCountCheck(income, context.anchor, context.period);
    if (shareCheck) warnings.push(shareCheck);
    quarterlyIncome.push(finish(header, income, INCOME_KEYS));

    const balance = balanceAt(end)!;
    quarterlyBalance.push(finish(header, balance, BALANCE_KEYS));

    const cashFlow = read(cashFlowRules, (rule) => resolver.quarter(rule, year, quarter));
    deriveCashFlow(cashFlow, balance, balanceAt(start ? shiftDays(start, -1) : null), income);
    quarterlyCashFlow.push(finish(header, cashFlow, CASH_FLOW_KEYS));
  }

  // When a business is sold or spun off, the next quarterly filing restates the
  // periods it shows and leaves the rest as they were, so quarters and last
  // twelve months can end up mixing two bases. Two tests on revenue catch it:
  //   1. Each year-to-date figure should equal the quarters that make it up.
  //   2. The fourth quarter implied by the year less the first three quarters
  //      should be a similar share of the year as it was the year before.
  const revenueQuarters = (year: FiscalYear): (number | null)[] =>
    ([1, 2, 3] as Quarter[]).map((quarter) => resolver.quarter(revenueRule, year, quarter)?.value ?? null);
  const mixedBasis = (detail: string): void => {
    warnings.push({
      code: "mixed-reporting-basis",
      severity: "warning",
      message: `${detail} This usually means a business was sold or spun off and a later filing restated some periods and not others. Quarterly and last-twelve-months figures mix two bases until the next annual report.`,
      line: "revenue",
      period: latestLabel,
    });
  };

  const latestQuarters = revenueQuarters(latestYear);
  let mixed = false;
  for (const quarter of [2, 3] as Quarter[]) {
    const end = quarterEnd(latestYear, quarter);
    const parts = latestQuarters.slice(0, quarter);
    if (!end || parts.some((part) => part === null)) continue;
    const yearToDate = resolver.fullYear(revenueRule, { ...latestYear, end });
    const sum = parts.reduce<number>((acc, part) => acc + part!, 0);
    if (yearToDate && Math.abs(yearToDate.value - sum) > Math.abs(sum) * MIXED_BASIS_TOLERANCE) {
      mixedBasis(
        `${latestLabel} revenue for the year to ${end} is reported as ${yearToDate.value}, but its quarters add up to ${sum}.`,
      );
      mixed = true;
      break;
    }
  }

  const previousYear = completeYears[completeYears.length - 2];
  const yearRevenue = num(latestLines.income, "revenue");
  if (!mixed && previousYear && yearRevenue && latestQuarters.every((part) => part !== null)) {
    const previousRevenue = resolver.fullYear(revenueRule, previousYear)?.value ?? null;
    const previousQuarters = revenueQuarters(previousYear);
    if (previousRevenue && previousQuarters.every((part) => part !== null)) {
      const share = (total: number, parts: (number | null)[]): number =>
        1 - parts.reduce<number>((acc, part) => acc + part!, 0) / total;
      const now = share(yearRevenue, latestQuarters);
      const before = share(previousRevenue, previousQuarters);
      if (Math.abs(now - before) > FOURTH_QUARTER_SHARE_TOLERANCE) {
        mixedBasis(
          `The fourth quarter implied by ${latestLabel} revenue less its first three quarters is ${(now * 100).toFixed(1)}% of the year, against ${(before * 100).toFixed(1)}% the year before.`,
        );
      }
    }
  }

  // The quarters of the latest year should also add up to the year; say so when they do not.
  const latestYearQuarters = quarterlyIncome.filter((statement) => statement.fiscalYear === latestYear.label);
  const latestYearRevenue = annualIncome[annualIncome.length - 1]!.revenue?.value ?? null;
  if (latestYearQuarters.length === 4 && latestYearRevenue !== null && latestYearQuarters.every((q) => q.revenue)) {
    const quarterSum = latestYearQuarters.reduce((acc, q) => acc + q.revenue!.value, 0);
    if (Math.abs(quarterSum - latestYearRevenue) > Math.abs(latestYearRevenue) * CHECK_TOLERANCE) {
      warnings.push({
        code: "quarters-do-not-sum",
        severity: "warning",
        message: `The four quarters of ${latestLabel} revenue add up to ${quarterSum}, but the year is reported as ${latestYearRevenue}. A later filing restated some periods and not others, which happens when a business is sold or spun off, so quarterly figures mix two bases.`,
        line: "revenue",
        period: latestLabel,
      });
    }
  }

  // ── Last twelve months ────────────────────────────────────────────────────
  const currentYear = transition?.current ?? calendar.find((year) => year.end === null) ?? null;
  const rollingYear = transition?.base ?? latestYear;
  const latestQuarter = currentYear
    ? ([3, 2, 1] as Quarter[]).find((quarter) => quarterEnd(currentYear, quarter) !== null)
    : undefined;

  let ltmIncome: SourcedIncomeStatement | null;
  let ltmBalance: SourcedBalanceSheet | null;
  let ltmCashFlow: SourcedCashFlowStatement | null;

  if (currentYear && latestQuarter) {
    const end = quarterEnd(currentYear, latestQuarter)!;
    const header: Header = { date: end, period: "LTM", fiscalYear: currentYear.label };
    const ltm = (rule: LineRule): SourcedValue | null =>
      rule.additive
        ? resolver.lastTwelveMonths(rule, rollingYear, currentYear, latestQuarter)
        : (resolver.quarter(rule, currentYear, latestQuarter) ??
          (rule.unit === "shares" ? resolver.yearToDateValue(rule, currentYear, latestQuarter) : null));

    const income = read(incomeRules, ltm);
    // Per-share figures cannot be added across quarters; restate them on LTM net income.
    income.eps = null;
    income.epsDiluted = null;
    // A missing amortization tag can leave only depreciation in an otherwise valid roll-forward.
    // Use settled cash-flow totals when the fiscal-year bridge and four contiguous quarters agree.
    const cashFlow = read(cashFlowRules, ltm);
    if (!income.depreciationAndAmortization && !income._amortizationOfIntangibles && income._depreciation) {
      const bridge = trailingDepreciation(annualCashFlow.at(-1), quarterlyCashFlow, latestQuarter, end);
      if (bridge && bridge.value > income._depreciation.value * 1.05 && quarterlyIncome.slice(-4).some((q) => q.amortizationOfIntangibles?.value)) {
        income.depreciationAndAmortization = bridge;
        cashFlow.depreciationAndAmortization ??= bridge;
      }
    }
    // Depreciation and amortization that neither the quarterly filings nor its parts give for the twelve months
    // (Erie Indemnity's 10-Qs carry none): the last year's figure stands for them, rather than none, which would
    // leave EBITDA out. Decided on a trial run of the derivations, which may build it from its parts.
    const lastYearDepreciation = annualIncome.at(-1)?.depreciationAndAmortization ?? null;
    if (!income.depreciationAndAmortization && lastYearDepreciation) {
      const trial = structuredClone(income);
      deriveIncome(trial, quiet, shareScale);
      if (!trial.depreciationAndAmortization) {
        income.depreciationAndAmortization = derived(
          lastYearDepreciation.value,
          `Fiscal year to ${annualIncome.at(-1)!.date}; ${YEAR_STANDS_FOR_LTM}`,
        );
      }
    }
    deriveIncome(income, quiet, shareScale);
    // Share counts are not added up: they are the latest quarter's, as that quarter's statement shows them.
    const latestQuarterIncome = quarterlyIncome.at(-1);
    if (latestQuarterIncome?.date === end) {
      for (const key of ["weightedAverageSharesOut", "weightedAverageSharesOutDiluted"] as const) {
        if (latestQuarterIncome[key]) income[key] = latestQuarterIncome[key];
      }
    }
    fill(income, "epsDiluted", "LTM net income ÷ latest diluted share count", () => {
      // A bank's, insurer's or REIT's preferred dividends are material: its EPS is on earnings to common shareholders.
      const netIncome = kind === "operating" ? num(income, "netIncome") : (num(income, "_netIncomeToCommonDiluted") ?? num(income, "_netIncomeToCommonBasic") ?? num(income, "netIncome"));
      const shares = num(income, "weightedAverageSharesOutDiluted");
      return netIncome === null || !shares ? null : netIncome / shares;
    });
    fill(income, "eps", "LTM net income ÷ latest basic share count", () => {
      const netIncome = kind === "operating" ? num(income, "netIncome") : (num(income, "_netIncomeToCommonBasic") ?? num(income, "netIncome"));
      const shares = num(income, "weightedAverageSharesOut");
      return netIncome === null || !shares ? null : netIncome / shares;
    });
    ltmIncome = finish(header, income, INCOME_KEYS);

    const balance = balanceAt(end)!;
    // A few companies state their debt under standard tags only in the annual report.
    // The latest balance sheet then carries the year-end debt forward, and says so.
    const yearEnd = annualBalance[annualBalance.length - 1];
    if (!balance.totalDebt && yearEnd?.totalDebt) {
      const from = `the FY${latestYear.label} balance sheet`;
      const carried = (value: SourcedValue | null): SourcedValue | null =>
        value ? derived(value.value, `Carried forward from ${from}; the latest quarterly filing does not state it`) : null;
      balance.shortTermDebt = carried(yearEnd.shortTermDebt);
      balance.longTermDebt = carried(yearEnd.longTermDebt);
      balance.totalDebt = carried(yearEnd.totalDebt);
      const cash = num(balance, "cashAndCashEquivalents");
      balance.netDebt =
        cash === null ? null : derived(yearEnd.totalDebt.value - cash, `Total debt carried forward from ${from} − cash and cash equivalents`);
      warnings.push({
        code: "debt-carried-forward",
        severity: "warning",
        message: `The latest quarterly filing does not state debt under a standard tag. Total debt is carried forward from ${from}, so debt and net debt at ${end} are estimates.`,
        line: "totalDebt",
        period: "LTM",
      });
    }
    // Long-term debt the latest quarterly filing no longer tags under a standard tag, though it tags some
    // short-term debt (Oracle, T-Mobile, Baxter in 2026): the year-end total is carried forward, less what the
    // quarter shows as due within a year, rather than leaving the debt at its short-term part alone.
    const yearEndLong = yearEnd?.longTermDebt?.value ?? null;
    const yearEndTotal = yearEnd?.totalDebt?.value ?? null;
    if (balance.totalDebt && !balance.longTermDebt && yearEndLong !== null && yearEndLong > 0 && yearEndTotal !== null) {
      const from = `the FY${latestYear.label} balance sheet`;
      const shortTerm = num(balance, "shortTermDebt") ?? 0;
      const total = Math.max(yearEndTotal, shortTerm);
      balance.longTermDebt = derived(total - shortTerm, `Total debt carried forward from ${from} − short-term debt at ${end}; the latest quarterly filing does not state long-term debt`);
      balance.totalDebt = derived(total, `Carried forward from ${from}; the latest quarterly filing states only short-term debt`);
      const cash = num(balance, "cashAndCashEquivalents");
      balance.netDebt = cash === null ? null : derived(total - cash, `Total debt carried forward from ${from} − cash and cash equivalents`);
      warnings.push({
        code: "debt-carried-forward",
        severity: "warning",
        message: `The latest quarterly filing does not state long-term debt under a standard tag. Total debt is carried forward from ${from}, so debt and net debt at ${end} are estimates.`,
        line: "totalDebt",
        period: "LTM",
      });
    }
    // Share awards and pension and lease figures are often stated only in the annual report.
    if (yearEnd) {
      for (const key of CARRIED_FORWARD_KEYS) {
        const annual = yearEnd[key];
        if (balance[key] || !annual) continue;
        balance[key] = derived(annual.value, `As at ${yearEnd.date}, from the annual report; the latest quarterly filing does not state it`);
      }
    }
    ltmBalance = finish(header, balance, BALANCE_KEYS);

    deriveCashFlow(cashFlow, balance, balanceAt(quarterEnd(rollingYear, latestQuarter)), income);
    ltmCashFlow = finish(header, cashFlow, CASH_FLOW_KEYS);

    // An operating company's quarters are anchored on revenue; a bank, insurer, REIT or sum-of-the-parts company's on
    // net income, since some (a bank) tag no revenue line the quarters can be summed from.
    if (kind === "operating" ? !income.revenue : !income.netIncome) {
      // Usually the company moved revenue to another tag part-way through the year. Every LTM line is then
      // replaced by the latest fiscal year, so revenue and earnings are never read from different periods.
      warnings.push({
        code: "ltm-unavailable",
        severity: "warning",
        message: `Last-twelve-months figures could not be built from the quarterly filings, so FY${latestYear.label} stands in for them throughout.`,
        period: "LTM",
      });
      const relabel = <T extends Header>(statement: T): T => ({ ...statement, period: "LTM" });
      ltmIncome = relabel(annualIncome[annualIncome.length - 1]!);
      ltmCashFlow = relabel(annualCashFlow[annualCashFlow.length - 1]!);
    }
  } else {
    // The latest filing is an annual report, so the fiscal year is the last twelve months.
    const relabel = <T extends Header>(statement: T): T => ({ ...statement, period: "LTM" });
    ltmIncome = relabel(annualIncome[annualIncome.length - 1]!);
    ltmBalance = relabel(annualBalance[annualBalance.length - 1]!);
    ltmCashFlow = relabel(annualCashFlow[annualCashFlow.length - 1]!);
  }

  // Shares outstanding: the count on the cover page of the latest filing, which is
  // later than the balance sheet date, when the filing states one figure for all classes.
  if (ltmBalance) {
    const cover = [...index.coverPageShares]
      .filter((row) => row.end >= ltmBalance!.date && daysApart(ltmBalance!.date, row.end) <= 120)
      .sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed))
      .at(-1);
    if (cover) {
      ltmBalance = {
        ...ltmBalance,
        sharesOutstanding: {
          value: cover.val,
          source: {
            kind: "reported",
            taxonomy: "dei",
            tag: "EntityCommonStockSharesOutstanding",
            filing: index.filingNumber(cover),
            end: cover.end,
            note: "the cover page of the filing",
          },
        },
      };
    }
  }
  // A company that states its shares only by class, with no total: the classes summed, from the latest filing's own XBRL.
  if (ltmBalance && !ltmBalance.sharesOutstanding && options.shareClasses) {
    const filing = options.shareClasses;
    const result = sharesByClass(filing.facts, {
      ticker: identity.ticker,
      balanceDate: ltmBalance.date,
      anchors: [ltmIncome?.weightedAverageSharesOutDiluted?.value, ltmIncome?.weightedAverageSharesOut?.value],
    });
    if (result?.count) {
      const { value, end, tag, note } = result.count;
      ltmBalance = {
        ...ltmBalance,
        sharesOutstanding: {
          value,
          source: { kind: "reported", taxonomy: "filing", tag, filing: index.filingNumber({ accn: filing.accession, form: filing.form, filed: filing.filed, end, val: value }), end, note },
        },
      };
    }
  }

  const lastFourQuarters = quarterlyIncome.slice(-4);
  const ltmRevenue = ltmIncome?.revenue?.value ?? null;
  if (ltmRevenue !== null && lastFourQuarters.length === 4 && lastFourQuarters.every((q) => q.revenue)) {
    const quarterSum = lastFourQuarters.reduce((acc, q) => acc + q.revenue!.value, 0);
    if (Math.abs(quarterSum - ltmRevenue) > Math.abs(ltmRevenue) * CHECK_TOLERANCE) {
      warnings.push({
        code: "ltm-mixes-bases",
        severity: "warning",
        message: `Last-twelve-months revenue (${ltmRevenue}) differs from the last four quarters (${quarterSum}). A recent filing restated some periods and not others, so last-twelve-months figures are unreliable until the next annual report.`,
        line: "revenue",
        period: "LTM",
      });
    }
  }

  // A business sold or spun off since the latest annual report: the latest 10-Q restates last year's year-to-date
  // figures without it, while the fiscal year the last twelve months are built on is not restated until the next 10-K.
  if (currentYear && latestQuarter && ltmRevenue !== null) {
    const separation = separationSinceYearEnd(index, revenueRule, rollingYear, completeYears.at(-2) ?? null, currentYear, quarterEnd(currentYear, latestQuarter)!);
    if (separation) {
      const named = separationFor(identity.ticker, latestYear.end!, quarterEnd(currentYear, latestQuarter)!);
      const what = named
        ? `${named.business}, ${named.how} ${named.how === "held for sale" ? `from the quarter to ${named.date}` : `on ${longDate(named.date)}`}${named.into ? ` (${named.into})` : ""}`
        : `a business sold or spun off since FY${latestYear.label}`;
      warnings.push({
        code: LTM_RESTATED_BASIS,
        severity: "warning",
        message: `The last twelve months include ${what}: the 10-Q for the period to ${separation.end} restates last year without it (${separation.evidence}), but FY${latestYear.label} is not restated until the next annual report, so last-twelve-months revenue of ${money(ltmRevenue)} mixes the two bases.`,
        line: "revenue",
        period: "LTM",
      });
    }
  }

  // A bank's, insurer's, REIT's or sum-of-the-parts company's own lines, on the same periods and the same resolver.
  const sectorHeader = (date: string, period: SectorHeader["period"], fiscalYear: number): SectorHeader => ({ date, period, fiscalYear });
  const sector =
    kind === "operating"
      ? undefined
      : buildSector(kind, {
          ticker: identity.ticker,
          read: (rules: LineRule[]): SectorRead => {
            // A date whose equity came from the face balance sheet's filing reads the kind's balance lines there first.
            const atEnd = (rule: LineRule, date: string): SourcedValue | null => {
              const face = equityFromFace.get(date);
              return (face ? resolver.instantFrom(rule, date, (fact) => fact.accn === face) : null) ?? resolver.instant(rule, date);
            };
            const annual = shownYears.map((year) => ({
              header: sectorHeader(year.end!, "FY", year.label),
              lines: read(rules, (rule) => (rule.statement === "balance" ? atEnd(rule, year.end!) : resolver.fullYear(rule, year))),
            }));
            const quarterly = shownSlots.map(({ year, quarter }) => {
              const end = quarterEnd(year, quarter)!;
              return {
                header: sectorHeader(end, quarterLabel(quarter), year.label),
                lines: read(rules, (rule) => (rule.statement === "balance" ? atEnd(rule, end) : resolver.quarter(rule, year, quarter))),
              };
            });
            let ltm: SectorRead["ltm"] = null;
            if (currentYear && latestQuarter) {
              const end = quarterEnd(currentYear, latestQuarter)!;
              // The maturity ladder whole from one filing since the annual report (all its years, at its date), never two spliced.
              const ladderRules = rules.filter(isMaturityLadderRule);
              const ladder = ladderRules.length && latestYear.end ? resolver.wholeSchedule(ladderRules, latestYear.end, end, LADDER_REMAINDER) : null;
              ltm = {
                header: sectorHeader(end, "LTM", currentYear.label),
                lines: read(rules, (rule) =>
                  isMaturityLadderRule(rule)
                    ? (ladder?.get(rule.line) ?? null)
                    : rule.statement === "balance"
                    ? atEnd(rule, end)
                    : rule.additive
                      ? resolver.lastTwelveMonths(rule, rollingYear, currentYear, latestQuarter)
                      : resolver.quarter(rule, currentYear, latestQuarter),
                ),
              };
            }
            return { annual, quarterly, ltm };
          },
          base: {
            annual: { incomeStatements: annualIncome, balanceSheets: annualBalance, cashFlowStatements: annualCashFlow },
            quarterly: { incomeStatements: quarterlyIncome, balanceSheets: quarterlyBalance, cashFlowStatements: quarterlyCashFlow },
            ltm: { incomeStatement: ltmIncome, balanceSheet: ltmBalance, cashFlowStatement: ltmCashFlow },
            filings: index.filings,
          },
          derived,
          warn: (warning) => warnings.push(warning),
        });

  return {
    identity,
    currency: "USD",
    filings: index.filings,
    ...(kind === "operating" ? {} : { kind }),
    ...(sector ? { sector } : {}),
    annual: { incomeStatements: annualIncome, balanceSheets: annualBalance, cashFlowStatements: annualCashFlow },
    quarterly: {
      incomeStatements: quarterlyIncome,
      balanceSheets: quarterlyBalance,
      cashFlowStatements: quarterlyCashFlow,
    },
    ltm: { incomeStatement: ltmIncome, balanceSheet: ltmBalance, cashFlowStatement: ltmCashFlow },
    warnings: [
      ...warnings,
      ...(shareScale.downscaled?.length
        ? [
            {
              code: "share-count-rescaled",
              severity: "info" as const,
              message: `The filings for ${shareScale.downscaled.map((d) => d.period).join(", ")} tag share counts ${shareScale.downscaled[0]!.factor === 1_000 ? "1,000" : "1,000,000"} times too large. They are shown here in whole shares, checked against net income ÷ earnings per share and the shares on the cover page.`,
              line: "weightedAverageSharesOutDiluted",
            },
          ]
        : []),
      ...(shareScale.netIncomeMismatch?.length
        ? [
            {
              code: "net-income-scale-mismatch",
              severity: "warning" as const,
              message: `For ${shareScale.netIncomeMismatch.join(", ")}, net income ÷ earnings per share is about 1,000 or more times the share count, while the share count agrees with the cover page: net income or EPS is mis-scaled in the filing.`,
              line: "netIncome",
            },
          ]
        : []),
      ...(shareScale.factor !== null
        ? [
            {
              code: "share-count-rescaled",
              severity: "info" as const,
              message: `The filings state share counts in ${shareScale.factor === 1_000 ? "thousands" : "millions"}. They are shown here in whole shares, checked against net income ÷ earnings per share.`,
              line: "weightedAverageSharesOutDiluted",
            },
          ]
        : []),
    ],
    source: { provider: "sec-edgar", retrievedAt },
  };
}
