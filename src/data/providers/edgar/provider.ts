// =============================================================================
// SEC EDGAR FINANCIALS PROVIDER
// Statements from the company-facts API, identity and industry code from the
// submissions API, ticker lookup from the SEC's ticker file.
// =============================================================================

import {
  buildCompanyFinancials,
  type CompanyFactsJson,
  type RawFact,
  type ShareClassFiling,
} from "../../mapping/build";
import { displayName } from "../../companyName";
import type { MaturityLadder } from "../../sector";
import { kindOf } from "../../universe";
import type { CompanyFinancials, CompanyIdentity, SourcedCashFlowStatement } from "../../model";
import { derived } from "../../mapping/build";
import { acquisitionSinceYearEnd } from "../../mapping/acquisitions";
import {
  CompanyNotFoundError,
  IssuerDataError,
  type CompanySearchResult,
  type FinancialsProvider,
} from "../types";
import { reconcileReviewedFilings } from "../../mapping/reviewedFilings";
import { retainCashEvidence } from "../../mapping/cashEvidence";
import { applyReviewedCover } from "../../mapping/coverShares";
import { applySupplements, conceptsOf, TARGETS, type AppliedSupplement, type SupplementFiling } from "../../mapping/applySupplements";
import {
  applyCashFlowStatement,
  cashFlowFigures,
  cashFlowNeeds,
  cashFlowStructure,
  localName,
  NO_CAPEX_TAG,
  type AppliedCashFlowLine,
  type CashFlowFiling,
  type CashFlowNeeds,
  type MetaLinks,
} from "../../mapping/cashFlowStatement";
import { isLadderFact, LADDER_KINDS, readMaturityLadder, type LadderFiling } from "../../mapping/ladder";
import { joinStubs, type StubJoin } from "../../mapping/successions";
import { CLASS_AXIS, SHARE_CLASS_CONCEPTS } from "../../mapping/shareClasses";
import { SEGMENT_PREDECESSORS, supplementsFor, type SupplementRule } from "../../mapping/supplements";
import { applyStatedWriteDowns, statedWriteDownsFor, type StatedWriteDown } from "../../mapping/statedWriteDowns";
import { type EdgarClient, unlessMissing } from "./client";
import { FilingInstanceReader, type FilingFacts, type FilingToRead } from "./instance";
import { precisionOf, sameFigure } from "./precision";
import { assertFilingBasis, factsAtClose, filingsAtClose, periodic, type FilingWindow } from "./eligibility";

const HOUR = 3_600_000;
/** The ticker list changes rarely; filings arrive through the day. */
const TICKERS_MAX_AGE = 7 * 24 * HOUR;
const COMPANY_MAX_AGE = 12 * HOUR;

const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const submissionsUrl = (cik: string): string => `https://data.sec.gov/submissions/CIK${cik}.json`;
const companyFactsUrl = (cik: string): string => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;

type TickerFile = Record<string, { cik_str: number; ticker: string; title: string }>;

/**
 * Companies that moved into a new holding company, which became the successor
 * issuer (Form 8-K12B): the new registrant has only the filings made since, and
 * the history is under the predecessor's CIK. Their filed facts are read together.
 */
export const PREDECESSOR_CIK: Record<string, { cik: string; note: string }> = {
  "0002115436": {
    cik: "0000034088",
    note: "ExxonMobil Holdings Corporation became the successor issuer to Exxon Mobil Corporation on July 1, 2026 (Form 8-K12B). Figures before then are Exxon Mobil Corporation's, from its own filings.",
  },
  // Bunge Global SA (BG). Bunge Limited (CIK 0001144519) redomiciled to Switzerland as Bunge Global SA in
  // November 2023. Bunge Limited's 10-K filed 2023-02-24 holds the 2021 balance sheet the successor's
  // filings lack: Assets 23,819m = liabilities and equity 23,819m, StockholdersEquity 7,669m.
  "0001996862": {
    cik: "0001144519",
    note: "Bunge Global SA is the successor to Bunge Limited after its November 2023 redomiciliation to Switzerland. Figures before then are Bunge Limited's, from its own filings.",
  },
  // Ferguson Enterprises Inc. (FERG). Form 8-K12B 0001193125-24-190512, filed 2024-08-01, states it
  // "became the successor issuer to Ferguson plc" (CIK 0001832433). Ferguson plc's 10-K filed 2023-09-26
  // holds the 2022 balance sheet: Assets 15,661m = Liabilities 10,996m + StockholdersEquity 4,665m.
  // (Skydance is not listed: adding Paramount Global's history makes its data stop at June 2025.)
  "0002011641": {
    cik: "0001832433",
    note: "Ferguson Enterprises Inc. became the successor issuer to Ferguson plc on August 1, 2024 (Form 8-K12B). Figures before then are Ferguson plc's, from its own filings.",
  },
};

/**
 * Companies whose filings print the year of an acquisition as two stubs, the predecessor's and the successor's
 * (see mapping/successions.ts). The stubs are joined into the year, its nine months and its quarter.
 */
export const SUCCESSOR_STUBS: Record<string, StubJoin & { note: string }> = {
  // Paramount Skydance (SKYD). Its 10-K filed 2026-02-25 (0002041610-26-000011) prints 2025 as Paramount Global
  // (predecessor) for the seven months to August 6 and Paramount Skydance (successor) for the five months from
  // August 7: revenues 16,622m + 12,269m. Its XBRL tags the successor's stub from August 8.
  "0002041610": {
    predecessorEnd: "2025-08-06",
    successorStart: "2025-08-08",
    predecessor: "Paramount Global (predecessor)",
    successor: "Paramount Skydance (successor)",
    note: "Skydance acquired Paramount Global on August 7, 2025. Its 2025 is Paramount Global's figures to August 6 plus Paramount Skydance's from August 7, both as Paramount Skydance's 10-K prints them; years before are Paramount Global's.",
  },
};

/**
 * Reverse acquisitions: the company (the legal acquirer, whose CIK and ticker go on) was acquired for accounting by
 * another registrant, so its filings from the merger on present the accounting acquirer's history (ASC 805). Its
 * figures before the merger are the accounting acquirer's, from that registrant's own filings, with share counts and
 * per-share figures restated at the exchange ratio, as the company's later filings restate them; the company's own
 * filings before the merger (the legal acquirer's history) are not read.
 */
export interface ReverseAcquisition {
  /** The accounting acquirer's CIK and name. */
  cik: string;
  name: string;
  /** The day the merger closed. */
  closed: string;
  /** Shares of the company each of the accounting acquirer's shares became. */
  exchangeRatio: number;
  /** Shown with the company's figures; cites the filing that states the merger, its accounting and the ratio. */
  note: string;
}

export const REVERSE_ACQUISITIONS: Record<string, ReverseAcquisition> = {
  // Vivmark Residential (VMRK), formerly Equity Residential. Its 10-Q for 2026-09-30 (0001193125-26-453735, filed
  // 2026-11-09) states the merger with AvalonBay closed on 2026-08-17, was accounted for as a reverse acquisition with
  // AvalonBay the accounting acquirer, and converted each AvalonBay share into 2.793 of its shares; its comparatives
  // are AvalonBay's (Assets 22,192.1m at 2025-12-31; Revenues 766.8m and NetIncomeLoss 381.3m for 2025's third
  // quarter), its share counts AvalonBay's times 2.793 (391,245,275 shares at 2025-12-31).
  "0000906107": {
    cik: "0000915912",
    name: "AvalonBay Communities",
    closed: "2026-08-17",
    exchangeRatio: 2.793,
    note: "Equity Residential (now Vivmark Residential) merged with AvalonBay Communities on August 17, 2026, a reverse acquisition with AvalonBay the acquirer for accounting, so the company's statements are AvalonBay's history (10-Q filed 2026-11-09, 0001193125-26-453735). Figures before the merger are AvalonBay's, from its own filings, its share counts multiplied and its per-share figures divided by the exchange ratio of 2.793 Vivmark shares for each AvalonBay share. The third quarter of 2026 holds AvalonBay alone to August 16 and the combined company from August 17.",
  },
};

/**
 * The accounting acquirer's facts as the company's history: each row marked with the acquirer's CIK (its filings sit
 * in the acquirer's folder on EDGAR), share counts multiplied and per-share figures divided by the exchange ratio.
 */
export function restateAccountingAcquirer(acquirer: CompanyFactsJson, deal: ReverseAcquisition): CompanyFactsJson {
  const facts: CompanyFactsJson["facts"] = {};
  const scale = (unit: string): number => (unit === "shares" ? deal.exchangeRatio : unit === "USD/shares" ? 1 / deal.exchangeRatio : 1);
  for (const [taxonomy, tags] of Object.entries(acquirer.facts ?? {})) {
    facts[taxonomy] = {};
    for (const [tag, entry] of Object.entries(tags)) {
      const units: Record<string, RawFact[]> = {};
      for (const [unit, rows] of Object.entries(entry.units ?? {})) {
        const factor = scale(unit);
        const note =
          factor === 1
            ? `is ${deal.name}'s figure, from its own filing: the company's history before the merger`
            : `is ${deal.name}'s figure, from its own filing, ${unit === "shares" ? "multiplied" : "divided"} by the exchange ratio of ${deal.exchangeRatio}: the company's history before the merger`;
        units[unit] = rows.map((row) => ({ ...row, val: row.val * factor, cik: deal.cik, note }));
      }
      facts[taxonomy][tag] = { ...entry, units };
    }
  }
  return { entityName: acquirer.entityName, facts };
}

/** Only the facts from filings made on or after a day (the legal acquirer's filings since a reverse acquisition). */
export function factsFiledSince(facts: CompanyFactsJson, day: string): CompanyFactsJson {
  const out: CompanyFactsJson["facts"] = {};
  for (const [taxonomy, tags] of Object.entries(facts.facts ?? {})) {
    for (const [tag, entry] of Object.entries(tags)) {
      const units: Record<string, RawFact[]> = {};
      for (const [unit, rows] of Object.entries(entry.units ?? {})) {
        const kept = rows.filter((row) => row.filed >= day);
        if (kept.length) units[unit] = kept;
      }
      if (Object.keys(units).length) (out[taxonomy] ??= {})[tag] = { ...entry, units };
    }
  }
  return { entityName: facts.entityName, facts: out };
}

type RecentFilings = NonNullable<NonNullable<SubmissionsJson["filings"]>["recent"]>;

/**
 * One list of filings for a reverse acquisition: the accounting acquirer's filed before the merger closed and the
 * company's since, newest first, each with the CIK of the registrant that filed it. The company's name, industry and
 * the rest stay its own.
 */
export function joinReverseAcquisitionFilings(company: SubmissionsJson, acquirer: SubmissionsJson, deal: ReverseAcquisition, companyCik: string): SubmissionsJson {
  const rowsOf = (recent: RecentFilings | undefined, cik: string, keep: (filed: string) => boolean) =>
    (recent?.accessionNumber ?? [])
      .map((accession, i) => ({
        accessionNumber: accession,
        form: recent?.form?.[i] ?? "",
        filingDate: recent?.filingDate?.[i] ?? "",
        reportDate: recent?.reportDate?.[i] ?? "",
        isXBRL: recent?.isXBRL?.[i] ?? 0,
        items: recent?.items?.[i] ?? "",
        primaryDocDescription: recent?.primaryDocDescription?.[i] ?? "",
        cik,
      }))
      .filter((row) => keep(row.filingDate));
  const rows = [
    ...rowsOf(company.filings?.recent, companyCik, (filed) => filed >= deal.closed),
    ...rowsOf(acquirer.filings?.recent, deal.cik, (filed) => filed < deal.closed),
  ].sort((a, b) => b.filingDate.localeCompare(a.filingDate));
  const recent: RecentFilings = {
    accessionNumber: rows.map((row) => row.accessionNumber),
    form: rows.map((row) => row.form),
    filingDate: rows.map((row) => row.filingDate),
    reportDate: rows.map((row) => row.reportDate),
    isXBRL: rows.map((row) => row.isXBRL),
    items: rows.map((row) => row.items),
    primaryDocDescription: rows.map((row) => row.primaryDocDescription),
    cik: rows.map((row) => row.cik),
  };
  return { ...company, filings: { recent } };
}

/**
 * A filing since a reverse acquisition is the company's own when its comparatives are the accounting acquirer's
 * history: revenue and net income agree to within 0.5% for every comparative period both state (at least one of each),
 * and diluted weighted shares to within 1% after the exchange ratio. The 90% test does not fit it: the first filing
 * after the merger reclassifies the acquirer's lines to the combined company's presentation.
 */
export function agreesAsAccountingAcquirer(accession: string, part: CompanyFactsJson, history: CompanyFactsJson): { agreed: number; compared: number } | null {
  const checks: [string, string, number][] = [
    ["Revenues", "USD", 0.005],
    ["NetIncomeLoss", "USD", 0.005],
    ["WeightedAverageNumberOfDilutedSharesOutstanding", "shares", 0.01],
  ];
  let agreed = 0;
  let compared = 0;
  for (const [tag, unit, tolerance] of checks) {
    const rows = (part.facts["us-gaap"]?.[tag]?.units?.[unit] ?? []).filter((row) => row.accn === accession);
    const ownRows = (history.facts?.["us-gaap"]?.[tag]?.units?.[unit] ?? []).filter((row) => row.accn !== accession);
    let seen = 0;
    for (const row of rows) {
      const same = ownRows.filter((other) => other.end === row.end && (other.start ?? "") === (row.start ?? ""));
      if (same.length === 0) continue;
      seen += 1;
      compared += 1;
      if (same.some((other) => Math.abs(other.val - row.val) <= Math.abs(row.val) * tolerance)) agreed += 1;
    }
    if (seen === 0) return null;
  }
  return agreed === compared ? { agreed, compared } : null;
}

/** One set of company facts from two registrants: every filed value of both, so the latest filing for each period wins. */
export function mergeFacts(predecessor: CompanyFactsJson, successor: CompanyFactsJson): CompanyFactsJson {
  const facts: CompanyFactsJson["facts"] = {};
  for (const source of [predecessor, successor]) {
    for (const [taxonomy, tags] of Object.entries(source.facts ?? {})) {
      facts[taxonomy] ??= {};
      for (const [tag, entry] of Object.entries(tags)) {
        const target = (facts[taxonomy][tag] ??= { ...entry, units: {} });
        for (const [unit, rows] of Object.entries(entry.units ?? {})) {
          target.units![unit] = [...(target.units![unit] ?? []), ...rows];
        }
      }
    }
  }
  return { entityName: successor.entityName ?? predecessor.entityName, facts };
}

export interface SubmissionsJson {
  name?: string;
  sic?: string;
  sicDescription?: string;
  exchanges?: string[];
  fiscalYearEnd?: string;
  filings?: {
    recent?: {
      accessionNumber?: string[];
      acceptanceDateTime?: string[];
      form?: string[];
      filingDate?: string[];
      reportDate?: string[];
      isXBRL?: (number | boolean)[];
      items?: string[];
      primaryDocDescription?: string[];
      /** The registrant of each filing, where the list joins two (a reverse acquisition); the company's own when absent. */
      cik?: string[];
    };
    /** Older filings, a page each (data.sec.gov/submissions/<name>), when "recent" holds only the last thousand. */
    files?: { name: string; filingFrom?: string; filingTo?: string }[];
  };
}

/** Annual and quarterly reports, whose facts the statements are built from. */
const PERIODIC_FORM = periodic;
/** A filing's header page lists every registrant that filed it. */
const headerUrl = (cik: string, accession: string): string =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${accession}-index-headers.html`;
/** Filings do not change once made. */
const FILING_MAX_AGE = 365 * 24 * HOUR;
/** How far back missing filings are looked for: the five years shown. */
const RECOVERY_YEARS = 4;
/** Share of the figures two sets have in common that must agree for a recovered filing to be the company's own. */
const RECOVERY_AGREEMENT = 0.9;

/** Every accession number that has at least one fact in a set of company facts. */
function accessionsIn(facts: CompanyFactsJson): Set<string> {
  const out = new Set<string>();
  for (const tags of Object.values(facts.facts ?? {})) {
    for (const entry of Object.values(tags)) {
      for (const rows of Object.values(entry.units ?? {})) for (const row of rows) out.add(row.accn);
    }
  }
  return out;
}

/** The latest period end among the company's own 10-K and 10-Q filings, per the SEC's list of them. */
export function latestFiledPeriod(submissions: SubmissionsJson): string | null {
  const recent = submissions.filings?.recent;
  let latest: string | null = null;
  recent?.form?.forEach((form, i) => {
    const period = recent.reportDate?.[i];
    if (PERIODIC_FORM.test(form) && period && (!latest || period > latest)) latest = period;
  });
  return latest;
}

/** Earnings per share, or from continuing operations (Kimco, Regency tag only that). */
const EPS_TAG = /^(EarningsPerShare(Basic|Diluted|BasicAndDiluted)|IncomeLossFromContinuingOperationsPer(Basic|Diluted|BasicAndDiluted)Share)$/;

/**
 * A filing's own XBRL instance as company facts: its non-dimensional us-gaap, dei and srt figures, one row per
 * concept, unit and period (a period it states twice with different values is dropped).
 */
export function instanceAsCompanyFacts(read: FilingFacts, entityName?: string): CompanyFactsJson {
  const out: CompanyFactsJson = { entityName, facts: {} };
  // Per concept, unit and period: the figure, and its precision (decimals; INF as Infinity).
  const seen = new Map<string, { value: number; decimals: number } | null>();
  for (const fact of read.facts) {
    if (fact.value === null || !fact.unit || Object.keys(fact.dimensions ?? {}).length) continue;
    const [taxonomy, name] = fact.concept.split(":");
    if (!taxonomy || !name || !/^(us-gaap|dei|srt)$/.test(taxonomy)) continue;
    const key = `${fact.concept}|${fact.unit}|${fact.start ?? ""}|${fact.end}`;
    const decimals = precisionOf(fact.decimals);
    const earlier = seen.get(key);
    if (earlier === undefined) seen.set(key, { value: fact.value, decimals });
    else if (earlier !== null) seen.set(key, sameFigure(earlier, { value: fact.value, decimals }));
  }
  for (const [key, figure] of seen) {
    if (figure === null) continue;
    const value = figure.value;
    const [concept, unit, start, end] = key.split("|") as [string, string, string, string];
    const [taxonomy, name] = concept.split(":") as [string, string];
    const entry = ((out.facts[taxonomy] ??= {})[name] ??= { units: {} });
    (entry.units![unit] ??= []).push({
      ...(start ? { start } : {}),
      end,
      val: value,
      accn: read.accession,
      fy: null,
      fp: null,
      form: read.form,
      filed: read.filed,
      note: "is read from the filing's own XBRL instance: the SEC's company facts do not list this filing",
    });
  }
  return out;
}

// Only consolidated USD facts for this precise filing and period can
// establish the balance and YTD cash bridge for an unlisted report.
function validateInstanceStatements(part: CompanyFactsJson, accession: string, period: string) {
  const rows = (tag: string) => (part.facts["us-gaap"]?.[tag]?.units?.USD ?? [])
    .filter(r => r.accn === accession && r.end === period);
  const value = (tag: string, start?: string) => {
    const matches = rows(tag).filter(r => r.start === start);
    if (matches.length !== 1 || !Number.isSafeInteger(matches[0].val)) throw new IssuerDataError("Missing or ambiguous instance " + tag);
    return matches[0].val;
  };
  const assets = value("Assets");
  if (assets <= 0 || assets !== value("LiabilitiesAndStockholdersEquity")) throw new IssuerDataError("Unbalanced instance " + accession);
  const cash = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
  const change = cash + "PeriodIncreaseDecreaseIncludingExchangeRateEffect";
  const start = rows(change).flatMap(r => r.start ? [r.start] : []).sort()[0];
  if (!start || start >= period) throw new IssuerDataError("Missing instance cash period " + accession);
  const sum = ["Operating", "Investing", "Financing"]
    .reduce((n, section) => n + value("NetCashProvidedByUsedIn" + section + "Activities", start), 0);
  const fx = "EffectOfExchangeRateOn" + cash;
  const movement = value(change, start);
  if (rows(fx).some(r => r.start === start) ? sum + value(fx, start) !== movement : sum !== movement)
    throw new IssuerDataError("Unreconciled instance cash movement " + accession);
  const opening = new Date(Date.parse(start) - 86400000).toISOString().slice(0, 10);
  const prior = part.facts["us-gaap"]?.[cash]?.units?.USD?.filter(r => r.accn === accession && !r.start && r.end === opening);
  if (prior?.length !== 1 || !Number.isSafeInteger(prior[0].val) || value(cash) - prior[0].val !== movement)
    throw new IssuerDataError("Unreconciled instance cash balances " + accession);
}

/** How many of a filing's figures the company's own filings also state, and how many agree (for a refusal's note). */
function factsOfFilingTally(accession: string, part: CompanyFactsJson, own: CompanyFactsJson): { agreed: number; compared: number } {
  let compared = 0;
  let agreed = 0;
  for (const [tag, entry] of Object.entries(part.facts["us-gaap"] ?? {})) {
    for (const [unit, rows] of Object.entries(entry.units ?? {})) {
      const ownRows = own.facts?.["us-gaap"]?.[tag]?.units?.[unit] ?? [];
      for (const row of rows.filter((r) => r.accn === accession)) {
        const same = ownRows.filter((other) => other.end === row.end && (other.start ?? "") === (row.start ?? ""));
        if (same.length === 0) continue;
        compared += 1;
        const rounding = row.val % 1_000_000 === 0 ? 550_000 : 0;
        if (same.some((other) => Math.abs(other.val - row.val) <= Math.max(Math.abs(row.val) * 0.005, rounding))) agreed += 1;
      }
    }
  }
  return { agreed, compared };
}

/**
 * The facts of one filing as a co-registrant's company facts hold them, if they are the company's own:
 * they include earnings per share (a subsidiary that files with its parent reports none), and where they
 * state a figure the company's own filings also state, at least 90% of them agree to within 0.5% (or to
 * within rounding, when one states it to the million).
 */
export function factsOfFiling(
  accession: string,
  coFiler: CompanyFactsJson,
  own: CompanyFactsJson,
): { facts: CompanyFactsJson; compared: number; agreed: number } | null {
  const part: CompanyFactsJson = { entityName: coFiler.entityName, facts: {} };
  let hasEps = false;
  let compared = 0;
  let agreed = 0;
  // Financial statement facts only: the cover page's shares outstanding there are the co-registrant's own.
  for (const [taxonomy, tags] of Object.entries(coFiler.facts ?? {})) {
    if (taxonomy !== "us-gaap") continue;
    for (const [tag, entry] of Object.entries(tags)) {
      for (const [unit, rows] of Object.entries(entry.units ?? {})) {
        const keep = rows.filter((row) => row.accn === accession);
        if (keep.length === 0) continue;
        ((part.facts[taxonomy] ??= {})[tag] ??= { ...entry, units: {} }).units![unit] = keep;
        if (taxonomy === "us-gaap" && EPS_TAG.test(tag)) hasEps = true;
        const ownRows = own.facts?.[taxonomy]?.[tag]?.units?.[unit] ?? [];
        for (const row of keep) {
          const same = ownRows.filter((other) => other.end === row.end && (other.start ?? "") === (row.start ?? ""));
          if (same.length === 0) continue;
          compared += 1;
          // Within 0.5%, or within rounding when one filing states the figure to the million and the other finer.
          const rounding = row.val % 1_000_000 === 0 ? 550_000 : 0;
          if (same.some((other) => Math.abs(other.val - row.val) <= Math.max(Math.abs(row.val) * 0.005, rounding))) agreed += 1;
        }
      }
    }
  }
  if (!hasEps || compared === 0 || agreed < compared * RECOVERY_AGREEMENT) return null;
  return { facts: part, compared, agreed };
}

/** Annual and quarterly reports read for a company's filing supplements: the years and quarters shown, and the comparatives they carry. */
const SUPPLEMENT_ANNUAL_FILINGS = 5;
const SUPPLEMENT_QUARTERLY_FILINGS = 8;

/** The 10-K and 10-Q filings whose instances a company's supplements read: the latest five annual and eight quarterly. */
export function filingsToRead(cik: string, submissions: SubmissionsJson): FilingToRead[] {
  const recent = submissions.filings?.recent;
  const rows = (recent?.accessionNumber ?? []).map((accession, i) => ({
    cik: recent?.cik?.[i] ?? cik,
    accession,
    form: recent?.form?.[i] ?? "",
    filed: recent?.filingDate?.[i] ?? "",
  }));
  const newestFirst = rows.filter((row) => PERIODIC_FORM.test(row.form)).sort((a, b) => b.filed.localeCompare(a.filed));
  return [
    ...newestFirst.filter((row) => !row.form.startsWith("10-Q")).slice(0, SUPPLEMENT_ANNUAL_FILINGS),
    ...newestFirst.filter((row) => row.form.startsWith("10-Q")).slice(0, SUPPLEMENT_QUARTERLY_FILINGS),
  ];
}

/** The warning that says a line was read from the filings' own XBRL, and why. */
function supplementWarning(applied: AppliedSupplement): { code: string; severity: "info"; message: string; line: string } {
  return {
    code: "filing-supplement",
    severity: "info",
    line: applied.rule.line,
    message: `${applied.rule.label}, read from the filings' own XBRL for ${applied.periods.length} period${applied.periods.length === 1 ? "" : "s"}: ${applied.rule.why}`,
  };
}

/** The warning that says a line's restructuring write-downs were read from 10-Ks' words, one year after another. */
function statedWriteDownWarning(entries: StatedWriteDown[]): { code: string; severity: "info"; message: string; line: string } {
  const years = entries.map(
    (entry) => `Fiscal ${entry.fiscalYear}, ${(entry.value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m (${entry.form} ${entry.accession}): ${entry.note}`,
  );
  return {
    code: "stated-write-downs",
    severity: "info",
    line: entries[0]!.line,
    message: `${entries[0]!.label}, read from the filings' words, which their XBRL does not split, for ${entries.length} fiscal year${entries.length === 1 ? "" : "s"}. ${years.join(" ")}`,
  };
}

/** Annual reports whose cash flow statements are read: three cover the five years shown. */
const CASH_FLOW_ANNUAL_FILINGS = 3;
const folderUrl = (cik: string, accession: string): string =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}`;

const LINE_NAMES = { depreciationAndAmortization: "Depreciation and amortization", capitalExpenditure: "Capital expenditure" } as const;

/** What reading the cash flow statements changed, as warnings. */
function cashFlowStatementWarnings(entry: AppliedCashFlowLine): { code: string; severity: "info"; message: string; line: string }[] {
  const out: { code: string; severity: "info"; message: string; line: string }[] = [];
  if (entry.periods.length) {
    const lines = entry.labels.length ? ` (${entry.labels.map((label) => `"${label}"`).join(" + ")})` : "";
    out.push({
      code: "cash-flow-statement-read",
      severity: "info",
      line: entry.line,
      message: `${LINE_NAMES[entry.line]} is read from the cash flow statement in the filings' own XBRL${lines} for ${entry.periods.length} period${entry.periods.length === 1 ? "" : "s"}: the SEC's company facts leave the line out, tag it differently from one filing to the next, or give only a note's rounded figures.`,
    });
  }
  if (entry.zero.length) {
    out.push({
      code: "no-capital-expenditure-line",
      severity: "info",
      line: entry.line,
      message: `The cash flow statement has no purchase of property and equipment for ${entry.zero.length} period${entry.zero.length === 1 ? "" : "s"} (${entry.zero.map((period) => period.split("..")[1]).join(", ")}), so capital expenditure is 0 there, not missing.`,
    });
  }
  return out;
}

/** Capital expenditure of 0 where the statement has no purchase line: a derived 0 with the reason, as every statement shows it. */
function markZeroCapitalExpenditure(financials: CompanyFinancials, applied: AppliedCashFlowLine[], filings: CashFlowFiling[]): void {
  const capex = applied.find((entry) => entry.line === "capitalExpenditure");
  if (!capex?.zero.length) return;
  const ends = new Set(capex.zero.map((period) => period.split("..")[1]!));
  const filingFor = (end: string): CashFlowFiling | undefined =>
    [...filings].sort((a, b) => b.filed.localeCompare(a.filed)).find((filing) => filing.figures.noCapitalExpenditure.some((period) => period.end === end));
  const mark = (statement: SourcedCashFlowStatement | null): void => {
    if (!statement) return;
    const value = statement.capitalExpenditure;
    const fromZeroRow = value?.source.kind === "reported" && value.source.tag === NO_CAPEX_TAG;
    // A quarter or twelve months worked out from zero rows is zero too.
    const workedOutAsZero = value?.source.kind === "derived" && value.value === 0 && ends.has(statement.date);
    if (!fromZeroRow && !workedOutAsZero) return;
    const filing = filingFor(statement.date);
    statement.capitalExpenditure = derived(
      0,
      `No purchase of property and equipment on the cash flow statement${filing ? ` (${filing.form} filed ${filing.filed}, ${filing.accession})` : ""}: capital expenditure is 0`,
    );
  };
  for (const statement of [...financials.annual.cashFlowStatements, ...financials.quarterly.cashFlowStatements]) mark(statement);
  mark(financials.ltm.cashFlowStatement);
}

export class EdgarProvider implements FinancialsProvider {
  readonly name = "SEC EDGAR";

  constructor(
    private readonly client: EdgarClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async tickers(): Promise<CompanySearchResult[]> {
    const file = await this.client.getJson<TickerFile>(TICKERS_URL, TICKERS_MAX_AGE);
    return Object.values(file).map((entry) => ({
      ticker: entry.ticker.toUpperCase(),
      name: displayName(entry.ticker, entry.title),
      cik: String(entry.cik_str).padStart(10, "0"),
    }));
  }

  async search(query: string, limit = 10): Promise<CompanySearchResult[]> {
    const needle = query.trim().toUpperCase();
    if (!needle) return [];
    const all = await this.tickers();
    // The SEC lists companies largest first, so that order is kept within each group.
    const exact = all.filter((entry) => entry.ticker === needle);
    const tickerPrefix = all.filter((entry) => entry.ticker !== needle && entry.ticker.startsWith(needle));
    const nameMatch = all.filter(
      (entry) => !entry.ticker.startsWith(needle) && entry.name.toUpperCase().includes(needle),
    );
    return [...exact, ...tickerPrefix, ...nameMatch].slice(0, limit);
  }

  /** A refresh must select accessions before any merger, instance, sector or supplement mapping. */
  private async documents(cik: string, window?: FilingWindow, sectorHistory = false) {
    const [raw, facts] = await Promise.all([
      this.client.getJson<SubmissionsJson & { cik?: string }>(submissionsUrl(cik), COMPANY_MAX_AGE),
      this.client.getJson<CompanyFactsJson & { cik?: number }>(companyFactsUrl(cik), COMPANY_MAX_AGE),
    ]);
    const submissions = structuredClone(raw);
    if (window && (String(raw.cik).padStart(10, "0") !== cik || String(facts.cik).padStart(10, "0") !== cik)) {
      throw Error("SEC submissions and Company Facts issuer mismatch");
    }
    if (window || sectorHistory) await this.addOlderFilings(submissions, window);
    if (!window) return { submissions, facts };
    const selection = filingsAtClose(submissions, window);
    // Select by acceptance before fetching any instance. A missing original
    // may be supplied by its own filing, never by an amendment or a later close.
    const have = accessionsIn(facts);
    const missing = selection.changes.filter(r => /^(10-K|10-Q)$/.test(r.form) && !have.has(r.accession));
    if (!missing.length) return { submissions: selection.submissions, facts: factsAtClose(facts, selection) };
    const eligible = factsAtClose(facts, { ...selection, changes: selection.changes.filter(r => !missing.includes(r)) });
    const recovered = await this.fillUnlistedFilings(cik, selection.submissions, eligible, undefined,
      new Set(missing.map(r => r.accession)));
    // Re-run the complete cutoff and accession checks, including pending reports.
    return { submissions: selection.submissions, facts: factsAtClose(recovered.facts, selection), filled: recovered.filled };
  }

  async getFinancials(ticker: string, window?: FilingWindow): Promise<CompanyFinancials> {
    const symbol = ticker.trim().toUpperCase();
    const matches = (await this.tickers()).filter((entry) => entry.ticker === symbol);
    if (matches.length > 1) throw Error("Ambiguous SEC ticker " + symbol);
    const [match] = matches;
    if (!match) throw new CompanyNotFoundError(symbol);

    const { submissions: ownSubmissions, facts: ownFacts, filled = [] } = await this.documents(match.cik, window);
    // A large bank or broker files so much that "recent" can hold a single 10-K; a company of another kind than
    // operating reads the older pages until it has the five annual reports its sector lines need. Operating
    // companies read "recent" only, as they always have.
    const nonOperating = kindOf({ ticker: symbol, cik: match.cik, sic: ownSubmissions.sic ?? null }) !== "operating";
    if (!window && nonOperating) await this.addOlderFilings(ownSubmissions);
    // A reverse acquisition: the history is the accounting acquirer's, from its own filings, restated at the exchange
    // ratio; the company's own facts and filings count only from the merger on.
    const reverse = REVERSE_ACQUISITIONS[match.cik];
    let submissions = ownSubmissions;
    let history = ownFacts;
    if (reverse) {
      const { submissions: acquirerSubmissions, facts: acquirerFacts } = await this.documents(reverse.cik, window, nonOperating);
      submissions = joinReverseAcquisitionFilings(ownSubmissions, acquirerSubmissions, reverse, match.cik);
      history = mergeFacts(restateAccountingAcquirer(acquirerFacts, reverse), factsFiledSince(ownFacts, reverse.closed));
    }
    const predecessor = PREDECESSOR_CIK[match.cik];
    const withPredecessor = predecessor
      ? mergeFacts(window ? (await this.documents(predecessor.cik, window)).facts
        : await this.client.getJson<CompanyFactsJson>(companyFactsUrl(predecessor.cik), COMPANY_MAX_AGE), history)
      : history;
    const stubs = SUCCESSOR_STUBS[match.cik];
    const joined = stubs ? joinStubs(withPredecessor, stubs).facts : withPredecessor;
    const { facts: recoveredFacts, recovered } = await this.recoverMisfiledFilings(match.cik, submissions, joined);
    // Check the latest annual filing even when company facts already include a subsequent quarter.
    const unlisted = await this.fillUnlistedFilings(match.cik, submissions, recoveredFacts, reverse);
    const companyFacts = unlisted.facts;
    const supplemented = await this.supplement(supplementsFor(symbol), match.cik, submissions, companyFacts, window);
    const { applied } = supplemented;
    // Asset write-downs a 10-K splits out of its restructuring charges only in its words (mapping/statedWriteDowns.ts).
    const stated = applyStatedWriteDowns(supplemented.facts, statedWriteDownsFor(symbol)
      .filter(entry => !window || submissions.filings?.recent?.accessionNumber?.includes(entry.accession)));
    const facts = stated.facts;

    const identity: CompanyIdentity = {
      ticker: symbol,
      cik: match.cik,
      name: displayName(symbol, submissions.name ?? match.name),
      sic: submissions.sic || null,
      sicDescription: submissions.sicDescription || null,
      exchange: submissions.exchanges?.[0] ?? null,
      fiscalYearEnd: submissions.fiscalYearEnd || null,
    };

    const retrievedAt = this.now().toISOString();
    // A bank, insurer, REIT or sum-of-the-parts company also gets its own lines (mapping/sector).
    const kind = kindOf(identity);
    let financials = buildCompanyFinancials({ identity, facts, retrievedAt, kind });
    // No share count for the latest balance sheet: the company may state its shares only by class, which the SEC's
    // company facts leave out. The latest filing's own XBRL is read for them (mapping/shareClasses.ts).
    const shareClasses = financials.ltm.balanceSheet && !financials.ltm.balanceSheet.sharesOutstanding ? await this.readShareClasses(match.cik, submissions) : undefined;
    if (shareClasses) financials = buildCompanyFinancials({ identity, facts, retrievedAt, kind, shareClasses });
    // Capital expenditure or D&A the company facts leave out, or give from a note's rounded figures: read from the
    // filings' own cash flow statements (mapping/cashFlowStatement.ts), unless a supplement already reads the line.
    const needs = cashFlowNeeds(financials, new Set(applied.map((entry) => entry.rule.line)));
    let fromStatements: { applied: AppliedCashFlowLine[]; filings: CashFlowFiling[] } = { applied: [], filings: [] };
    if (needs.capitalExpenditure || needs.depreciation) {
      const filings = await this.readCashFlowStatements(match.cik, submissions, needs);
      const result = applyCashFlowStatement(facts, filings, needs, TARGETS);
      if (result.applied.length) {
        financials = buildCompanyFinancials({ identity, facts: result.facts, retrievedAt, kind, shareClasses });
        fromStatements = { applied: result.applied, filings };
        markZeroCapitalExpenditure(financials, result.applied, filings);
      }
    }
    if (predecessor) financials.warnings.push({ code: "successor-issuer", severity: "info", message: predecessor.note });
    if (reverse) financials.warnings.push({ code: "reverse-acquisition", severity: "info", message: reverse.note });
    if (stubs) financials.warnings.push({ code: "successor-stubs-joined", severity: "info", message: stubs.note });
    for (const { accession, form, agreed, compared } of [...filled, ...unlisted.filled]) {
      financials.warnings.push({
        code: "filing-read-from-instance",
        severity: "info",
        message: `The SEC's company facts do not list ${form} ${accession}. Its figures are read from the filing's own XBRL; ${agreed} of the ${compared} figures it shares with the company's other filings agree.`,
      });
    }
    for (const { accession, form, agreed, compared } of unlisted.refused) {
      financials.warnings.push({
        code: "latest-filing-not-read",
        severity: "info",
        message: `The SEC's company facts do not list ${form} ${accession}, and its own XBRL was not taken: ${agreed} of the ${compared} figures it shares with the company's other filings agree (90% needed), or it states no earnings per share.`,
      });
    }
    for (const { accession, form, cik } of recovered) {
      financials.warnings.push({
        code: "filing-recovered",
        severity: "info",
        message: `The SEC's data lists the facts of ${form} ${accession}, filed jointly with a subsidiary, under the subsidiary's CIK ${cik}. They are read from there; they include earnings per share and agree with the company's other filings.`,
      });
    }
    for (const entry of applied) if (entry.periods.length) financials.warnings.push(supplementWarning(entry));
    for (const line of new Set(stated.applied.map((entry) => entry.line))) financials.warnings.push(statedWriteDownWarning(stated.applied.filter((entry) => entry.line === line)));
    for (const entry of fromStatements.applied) financials.warnings.push(...cashFlowStatementWarnings(entry));
    const segment = SEGMENT_PREDECESSORS[symbol];
    if (segment && applied.some((entry) => entry.rule.from && entry.rule.from.relation !== "subsidiary" && entry.periods.length)) {
      // The gates read this code: the years before the spin are a segment, not full statements.
      financials.warnings.push({ code: "segment-predecessor", severity: "info", message: segment.note });
    }
    // A company spun off from a segment completes its separation under the same 8-K item: that is not a deal.
    const acquisition = financials.warnings.some((w) => w.code === "segment-predecessor") ? null : acquisitionSinceYearEnd(financials, submissions.filings?.recent);
    if (acquisition) financials.warnings.push(acquisition);
    const latestFiled = latestFiledPeriod(submissions);
    if (latestFiled) financials.source.latestFiledPeriod = latestFiled;
    if (financials.sector && LADDER_KINDS.includes(financials.sector.kind)) {
      financials.sector.maturityLadder = await this.readMaturityLadder(match.cik, submissions, financials);
    }
    financials = reconcileReviewedFilings(financials);
    if (window) {
      const recent = ownSubmissions.filings?.recent;
      const accepted = new Map(recent?.accessionNumber?.map((acc, i) => [acc, recent.acceptanceDateTime?.[i]]));
      financials.filings = financials.filings.map(ref => accepted.has(ref.accession)
        ? { ...ref, accepted: accepted.get(ref.accession) } : ref);
      assertFilingBasis(financials, window.session);
      applyReviewedCover(financials, window.session);
      retainCashEvidence(financials, ownFacts);
    }
    return financials;
  }

  /**
   * The debt maturity ladder from the filings' own XBRL (mapping/ladder.ts): the latest annual report and the 10-Qs
   * since, read for their maturity and debt facts only. The company facts leave out a company's own tags, which many
   * 10-Qs use for the years after the last one they list.
   */
  private async readMaturityLadder(cik: string, submissions: SubmissionsJson, financials: CompanyFinancials): Promise<MaturityLadder | null> {
    const all = filingsToRead(cik, submissions).sort((a, b) => b.filed.localeCompare(a.filed));
    const annual = all.find((filing) => !filing.form.startsWith("10-Q"));
    const toRead = all.filter((filing) => filing === annual || (filing.form.startsWith("10-Q") && (!annual || filing.filed > annual.filed)));
    const reader = new FilingInstanceReader(this.client);
    const filings: LadderFiling[] = [];
    for (const filing of toRead) {
      const read = await reader.read(filing, isLadderFact);
      if (read) filings.push({ accession: read.accession, form: read.form, filed: read.filed, facts: read.facts, ...(filing.cik !== cik ? { cik: filing.cik } : {}) });
    }
    const balances = [...financials.annual.balanceSheets, ...financials.quarterly.balanceSheets, ...(financials.ltm.balanceSheet ? [financials.ltm.balanceSheet] : [])];
    return readMaturityLadder(filings, {
      fiscalYearEnd: financials.identity.fiscalYearEnd,
      totalDebtAt: (date) => balances.find((sheet) => sheet.date === date && sheet.totalDebt)?.totalDebt ?? null,
      filingNumber: (filing) => {
        const known = financials.filings.findIndex((ref) => ref.accession === filing.accession);
        if (known >= 0) return known;
        financials.filings.push({ accession: filing.accession, form: filing.form, filed: filing.filed, ...(filing.cik ? { cik: filing.cik } : {}) });
        return financials.filings.length - 1;
      },
    });
  }

  /** Appends older submission pages to "recent" until it lists SUPPLEMENT_ANNUAL_FILINGS annual reports. */
  private async addOlderFilings(submissions: SubmissionsJson, window?: FilingWindow): Promise<void> {
    const recent = submissions.filings?.recent;
    if (!recent?.accessionNumber || !recent.form || !recent.filingDate) return;
    const annuals = (): number => recent.form!.filter((form) => form === "10-K" || form === "10-KT").length;
    for (const page of submissions.filings?.files ?? []) {
      if (window ? recent.form.filter((form, i) => /^10-KT?$/.test(form) && recent.filingDate![i] < window.session).length >= 7
        : annuals() >= SUPPLEMENT_ANNUAL_FILINGS) break;
      if (!/^CIK\d{10}-submissions-\d+\.json$/.test(page.name)) throw Error("Invalid SEC history page");
      const older = await this.client.getJson<NonNullable<NonNullable<SubmissionsJson["filings"]>["recent"]>>(
        `https://data.sec.gov/submissions/${page.name}`,
        COMPANY_MAX_AGE,
      );
      const count = older.accessionNumber?.length ?? 0;
      for (let i = 0; i < count; i++) {
        recent.accessionNumber.push(older.accessionNumber![i]!);
        recent.form.push(older.form?.[i] ?? "");
        recent.filingDate.push(older.filingDate?.[i] ?? "");
        recent.reportDate?.push(older.reportDate?.[i] ?? "");
        recent.acceptanceDateTime?.push(older.acceptanceDateTime?.[i] ?? "");
        recent.items?.push(older.items?.[i] ?? "");
        recent.isXBRL?.push(older.isXBRL?.[i] ?? 0);
        recent.primaryDocDescription?.push(older.primaryDocDescription?.[i] ?? "");
      }
    }
  }

  /**
   * The registry's rules for the company (mapping/supplements.ts), applied to its facts from the filings' own XBRL
   * instances. Only the concepts the rules name are kept from each instance.
   */
  private async supplement(
    rules: SupplementRule[],
    cik: string,
    submissions: SubmissionsJson,
    facts: CompanyFactsJson,
    window?: FilingWindow,
  ): Promise<{ facts: CompanyFactsJson; applied: AppliedSupplement[] }> {
    if (rules.length === 0) return { facts, applied: [] };
    const reader = new FilingInstanceReader(this.client);
    const filings: SupplementFiling[] = [];
    // The company's own filings, and those of any parent a rule reads (its segment before a spin-off).
    const sources = [...new Map(rules.map((rule) => [rule.from?.cik ?? cik, rule.from?.cik ?? null])).entries()];
    for (const [sourceCik, parent] of sources) {
      const own = rules.filter((rule) => (rule.from?.cik ?? cik) === sourceCik);
      const concepts = new Set(own.flatMap((rule) => rule.read.flatMap(conceptsOf)));
      const raw = parent ? await this.client.getJson<SubmissionsJson>(submissionsUrl(sourceCik), COMPANY_MAX_AGE) : submissions;
      const list = parent && window ? filingsAtClose(raw, window).submissions : raw;
      // Rules that read annual reports only need no quarterly report read.
      const annualOnly = own.every((rule) => rule.annualOnly);
      for (const filing of filingsToRead(sourceCik, list).filter((row) => !annualOnly || !row.form.startsWith("10-Q"))) {
        const read = await reader.read(filing, (fact) => concepts.has(fact.concept));
        if (!read) continue;
        // A parent's filings are marked with its CIK, so their figures link to the parent's filing; so are an accounting
        // acquirer's, the company's own history before a reverse acquisition, which its rules read as the company's.
        const folder = !parent && filing.cik !== cik ? { folderCik: filing.cik } : {};
        filings.push({ accession: read.accession, form: read.form, filed: read.filed, facts: read.facts, ...(parent ? { cik: parent } : {}), ...folder });
      }
    }
    return applySupplements(facts, rules, filings);
  }

  /** The latest annual or quarterly report's share facts by class (mapping/shareClasses.ts); none when it tags no class. */
  private async readShareClasses(cik: string, submissions: SubmissionsJson): Promise<ShareClassFiling | undefined> {
    const latest = filingsToRead(cik, submissions).sort((a, b) => b.filed.localeCompare(a.filed))[0];
    if (!latest) return undefined;
    const concepts = new Set(SHARE_CLASS_CONCEPTS);
    const read = await new FilingInstanceReader(this.client).read(latest, (fact) => concepts.has(fact.concept) && fact.dimensions[CLASS_AXIS] !== undefined);
    if (!read?.facts.length) return undefined;
    return { accession: read.accession, form: read.form, filed: read.filed, facts: read.facts };
  }

  /**
   * The cash flow statements of the company's latest three annual reports (five years) and of the quarterly reports
   * since the latest (the year to date and the same span a year earlier): their structure from each filing's
   * MetaLinks.json, their figures from its instance. A filing without either is skipped.
   */
  private async readCashFlowStatements(cik: string, submissions: SubmissionsJson, needs: CashFlowNeeds): Promise<CashFlowFiling[]> {
    const reader = new FilingInstanceReader(this.client);
    const all = filingsToRead(cik, submissions);
    const annual = all.filter((filing) => !filing.form.startsWith("10-Q")).slice(0, CASH_FLOW_ANNUAL_FILINGS);
    const latestAnnual = annual[0]?.filed ?? "";
    const quarterly = all.filter((filing) => filing.form.startsWith("10-Q") && filing.filed > latestAnnual).slice(0, 3);
    const out: CashFlowFiling[] = [];
    // A filing whose MetaLinks carries no calculations (some 2024 renderings) is read with the structure of the
    // nearest later annual report of the same company: the statement's lines rarely change from year to year.
    let later: ReturnType<typeof cashFlowStructure> = null;
    for (const filing of [...annual, ...quarterly]) {
      // A filing without MetaLinks is skipped; one that could not be read stops the mapping.
      const meta = await unlessMissing(this.client.getJson<MetaLinks>(`${folderUrl(filing.cik, filing.accession)}/MetaLinks.json`, FILING_MAX_AGE));
      const own = meta && typeof meta === "object" ? cashFlowStructure(meta) : null;
      if (own && !filing.form.startsWith("10-Q")) later = own;
      const structure = own ?? (!filing.form.startsWith("10-Q") ? later : null);
      if (!structure) continue;
      const lines = [
        ...structure.operatingTotals,
        ...structure.investingTotals,
        ...(needs.depreciation ? structure.depreciation.map((line) => line.concept) : []),
        ...(needs.capitalExpenditure ? structure.capitalExpenditure.map((line) => line.concept) : []),
      ];
      const keep = new Set(lines.map(localName));
      const read = await reader.read(filing, (fact) => keep.has(localName(fact.concept)));
      if (!read) continue;
      out.push({ accession: filing.accession, form: filing.form, filed: filing.filed, figures: cashFlowFigures(structure, read.facts), ...(filing.cik !== cik ? { cik: filing.cik } : {}) });
    }
    return out;
  }

  /**
   * The company's own 10-Ks and 10-Qs that the SEC's company facts still do not list, for periods later than every
   * filing they do list or for a missing latest annual base, read from each filing's XBRL instance. Kept only on the co-filer test (factsOfFiling):
   * earnings per share, and 90% agreement with the company's own figures; or, for the company's filings since a
   * reverse acquisition, on its comparatives being the accounting acquirer's (agreesAsAccountingAcquirer).
   */
  private async fillUnlistedFilings(
    cik: string,
    submissions: SubmissionsJson,
    facts: CompanyFactsJson,
    reverse?: ReverseAcquisition,
    requested?: Set<string>,
  ): Promise<{
    facts: CompanyFactsJson;
    filled: { accession: string; form: string; agreed: number; compared: number }[];
    refused: { accession: string; form: string; agreed: number; compared: number }[];
  }> {
    const recent = submissions.filings?.recent;
    const filled: { accession: string; form: string; agreed: number; compared: number }[] = [];
    const refused: { accession: string; form: string; agreed: number; compared: number }[] = [];
    if (!recent?.accessionNumber) return { facts, filled, refused };
    const have = accessionsIn(facts);
    const rows = recent.accessionNumber.map((accession, i) => ({
      accession,
      form: recent.form?.[i] ?? "",
      filed: recent.filingDate?.[i] ?? "",
      period: recent.reportDate?.[i] ?? "",
      xbrl: Boolean(recent.isXBRL?.[i]),
      cik: recent.cik?.[i] ?? cik,
    }));
    const latestIn = rows.filter((row) => PERIODIC_FORM.test(row.form) && have.has(row.accession)).reduce((a, row) => (row.period > a ? row.period : a), "");
    if (!latestIn) return { facts, filled, refused };
    const latestAnnual = rows.filter(row => row.form === "10-K").reduce((end, row) => row.period > end ? row.period : end, "");
    const candidates = rows
      .filter((row) => (!requested || (row.cik === cik && requested.has(row.accession))) && PERIODIC_FORM.test(row.form) && row.xbrl && !have.has(row.accession) &&
        (row.period > latestIn || (row.form === "10-K" && row.period === latestAnnual)))
      .sort((a, b) => a.period.localeCompare(b.period));
    const reader = new FilingInstanceReader(this.client);
    let merged = facts;
    for (const row of candidates) {
      const read = await reader.read({ cik: row.cik, accession: row.accession, form: row.form, filed: row.filed }, (fact) => Object.keys(fact.dimensions ?? {}).length === 0 && fact.value !== null);
      if (!read) continue;
      const part = instanceAsCompanyFacts(read, facts.entityName);
      // Another registrant's filing (an accounting acquirer's): its figures link to that registrant's folder.
      if (row.cik !== cik) for (const tags of Object.values(part.facts)) for (const entry of Object.values(tags)) for (const rows of Object.values(entry.units ?? {})) for (const fact of rows) fact.cik = row.cik;
      const sinceMerger = reverse && row.cik === cik && row.filed >= reverse.closed;
      const found = sinceMerger ? agreesAsAccountingAcquirer(row.accession, part, merged) : factsOfFiling(row.accession, part, merged);
      if (!found) {
        const tally = factsOfFilingTally(row.accession, part, merged);
        refused.push({ accession: row.accession, form: row.form, ...tally });
        continue;
      }
      if (row.cik === cik && /^(10-K|10-Q)$/.test(row.form) && (requested || row.period > latestIn))
        validateInstanceStatements(part, row.accession, row.period);
      // The whole filing's facts, its cover page (dei) included: it is the company's own filing.
      merged = mergeFacts(part, merged);
      filled.push({ accession: row.accession, form: row.form, agreed: found.agreed, compared: found.compared });
    }
    return { facts: merged, filled, refused };
  }

  /**
   * Some 10-Ks and 10-Qs filed jointly by a parent and a subsidiary (utilities, Dow, United Rentals) appear in
   * the SEC's company facts only under the subsidiary's CIK. Each of the company's recent periodic filings
   * with no facts of its own is looked up there, and only that filing's facts are taken, when they are the
   * parent's (see factsOfFiling).
   */
  private async recoverMisfiledFilings(
    cik: string,
    submissions: SubmissionsJson,
    facts: CompanyFactsJson,
  ): Promise<{ facts: CompanyFactsJson; recovered: { accession: string; form: string; cik: string }[] }> {
    const recent = submissions.filings?.recent;
    const dates = recent?.filingDate ?? [];
    const newest = dates.reduce((a, b) => (b > a ? b : a), "");
    if (!recent?.accessionNumber || !newest) return { facts, recovered: [] };
    const since = `${Number(newest.slice(0, 4)) - RECOVERY_YEARS}${newest.slice(4)}`;
    const have = accessionsIn(facts);
    const recovered: { accession: string; form: string; cik: string }[] = [];
    let merged = facts;
    for (let i = 0; i < recent.accessionNumber.length; i += 1) {
      const accession = recent.accessionNumber[i]!;
      const form = recent.form?.[i] ?? "";
      if (!PERIODIC_FORM.test(form) || !recent.isXBRL?.[i] || (dates[i] ?? "") < since || have.has(accession)) continue;
      const filer = recent.cik?.[i] ?? cik;
      // A filing without a header page is skipped; one that could not be read stops the mapping, never reads as no co-filer.
      const header = await unlessMissing(this.client.getText(headerUrl(filer, accession), FILING_MAX_AGE));
      if (header === null) continue;
      const coFilers = [...new Set([...header.matchAll(/CENTRAL INDEX KEY:\s*(\d+)/g)].map((m) => m[1]!.padStart(10, "0")))].filter((other) => other !== cik && other !== filer);
      for (const other of coFilers) {
        const theirs = await unlessMissing(this.client.getJson<CompanyFactsJson>(companyFactsUrl(other), COMPANY_MAX_AGE));
        if (!theirs) continue;
        const found = factsOfFiling(accession, theirs, merged);
        if (!found) continue;
        merged = mergeFacts(found.facts, merged);
        recovered.push({ accession, form, cik: other });
        break;
      }
    }
    return { facts: merged, recovered };
  }
}
