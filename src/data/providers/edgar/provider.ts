// =============================================================================
// SEC EDGAR FINANCIALS PROVIDER
// Statements from the company-facts API, identity and industry code from the
// submissions API, ticker lookup from the SEC's ticker file.
// =============================================================================

import {
  buildCompanyFinancials,
  type CompanyFactsJson,
} from "../../mapping/build";
import { displayName } from "../../companyName";
import type { CompanyFinancials, CompanyIdentity } from "../../model";
import {
  CompanyNotFoundError,
  type CompanySearchResult,
  type FinancialsProvider,
} from "../types";
import { applySupplements, conceptsOf, type AppliedSupplement } from "../../mapping/applySupplements";
import { supplementsFor, type SupplementRule } from "../../mapping/supplements";
import type { EdgarClient } from "./client";
import { FilingInstanceReader, type FilingFacts, type FilingToRead } from "./instance";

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

interface SubmissionsJson {
  name?: string;
  sic?: string;
  sicDescription?: string;
  exchanges?: string[];
  fiscalYearEnd?: string;
  filings?: {
    recent?: {
      accessionNumber?: string[];
      form?: string[];
      filingDate?: string[];
      reportDate?: string[];
      isXBRL?: (number | boolean)[];
    };
  };
}

/** Annual and quarterly reports, whose facts the statements are built from. */
const PERIODIC_FORM = /^10-(K|Q|KT)$/;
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
        if (taxonomy === "us-gaap" && /^EarningsPerShare(Basic|Diluted)$/.test(tag)) hasEps = true;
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
    cik,
    accession,
    form: recent?.form?.[i] ?? "",
    filed: recent?.filingDate?.[i] ?? "",
  }));
  const newestFirst = rows.filter((row) => PERIODIC_FORM.test(row.form)).sort((a, b) => b.filed.localeCompare(a.filed));
  return [
    ...newestFirst.filter((row) => row.form !== "10-Q").slice(0, SUPPLEMENT_ANNUAL_FILINGS),
    ...newestFirst.filter((row) => row.form === "10-Q").slice(0, SUPPLEMENT_QUARTERLY_FILINGS),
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

  async getFinancials(ticker: string): Promise<CompanyFinancials> {
    const symbol = ticker.trim().toUpperCase();
    const match = (await this.tickers()).find((entry) => entry.ticker === symbol);
    if (!match) throw new CompanyNotFoundError(symbol);

    const [submissions, ownFacts] = await Promise.all([
      this.client.getJson<SubmissionsJson>(submissionsUrl(match.cik), COMPANY_MAX_AGE),
      this.client.getJson<CompanyFactsJson>(companyFactsUrl(match.cik), COMPANY_MAX_AGE),
    ]);
    const predecessor = PREDECESSOR_CIK[match.cik];
    const withPredecessor = predecessor
      ? mergeFacts(await this.client.getJson<CompanyFactsJson>(companyFactsUrl(predecessor.cik), COMPANY_MAX_AGE), ownFacts)
      : ownFacts;
    const { facts: companyFacts, recovered } = await this.recoverMisfiledFilings(match.cik, submissions, withPredecessor);
    const { facts, applied } = await this.supplement(supplementsFor(symbol), match.cik, submissions, companyFacts);

    const identity: CompanyIdentity = {
      ticker: symbol,
      cik: match.cik,
      name: displayName(symbol, submissions.name ?? match.name),
      sic: submissions.sic || null,
      sicDescription: submissions.sicDescription || null,
      exchange: submissions.exchanges?.[0] ?? null,
      fiscalYearEnd: submissions.fiscalYearEnd || null,
    };

    const financials = buildCompanyFinancials({ identity, facts, retrievedAt: this.now().toISOString() });
    if (predecessor) financials.warnings.push({ code: "successor-issuer", severity: "info", message: predecessor.note });
    for (const { accession, form, cik } of recovered) {
      financials.warnings.push({
        code: "filing-recovered",
        severity: "info",
        message: `The SEC's data lists the facts of ${form} ${accession}, filed jointly with a subsidiary, under the subsidiary's CIK ${cik}. They are read from there; they include earnings per share and agree with the company's other filings.`,
      });
    }
    for (const entry of applied) if (entry.periods.length) financials.warnings.push(supplementWarning(entry));
    const latestFiled = latestFiledPeriod(submissions);
    if (latestFiled) financials.source.latestFiledPeriod = latestFiled;
    return financials;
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
  ): Promise<{ facts: CompanyFactsJson; applied: AppliedSupplement[] }> {
    if (rules.length === 0) return { facts, applied: [] };
    const concepts = new Set(rules.flatMap((rule) => rule.read.flatMap(conceptsOf)));
    const reader = new FilingInstanceReader(this.client);
    const filings: FilingFacts[] = [];
    for (const filing of filingsToRead(cik, submissions)) {
      const read = await reader.read(filing, (fact) => concepts.has(fact.concept));
      if (read) filings.push(read);
    }
    return applySupplements(facts, rules, filings);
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
      let header: string;
      try {
        header = await this.client.getText(headerUrl(cik, accession), FILING_MAX_AGE);
      } catch {
        continue;
      }
      const coFilers = [...new Set([...header.matchAll(/CENTRAL INDEX KEY:\s*(\d+)/g)].map((m) => m[1]!.padStart(10, "0")))].filter((other) => other !== cik);
      for (const other of coFilers) {
        let theirs: CompanyFactsJson;
        try {
          theirs = await this.client.getJson<CompanyFactsJson>(companyFactsUrl(other), COMPANY_MAX_AGE);
        } catch {
          continue;
        }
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
