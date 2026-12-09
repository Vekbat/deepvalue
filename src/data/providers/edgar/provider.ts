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
import type { EdgarClient } from "./client";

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
    const facts = predecessor
      ? mergeFacts(await this.client.getJson<CompanyFactsJson>(companyFactsUrl(predecessor.cik), COMPANY_MAX_AGE), ownFacts)
      : ownFacts;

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
    return financials;
  }
}
