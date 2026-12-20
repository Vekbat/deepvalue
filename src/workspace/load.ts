// =============================================================================
// LOADING A COMPANY
// Server-side: fetches a company's financials and quote from whichever sources
// are configured, and assembles everything the workspace needs to open.
// =============================================================================

import { builtManifest } from "@/data/marketStatus";
import { apdSources } from "@/engines/shared/investment";
import { startingPeers } from "./peers";
import { universeEntry } from "@/data/universe";
import "server-only";
import type { DataSourceInfo, WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { HISTORY_RESTATED, UnsupportedCompanyError } from "@/data/mapping/build";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { unbuiltKind } from "@/data/universe";
import { isBuiltKind } from "@/data/kinds";
import type { SectorKind } from "@/data/sector";
import type { KindWorkspaceData } from "./kinds/data";
import { specFor } from "./kinds";
import { assembleKindWorkspace } from "./kinds/load";
import { NotInDemoError } from "@/data/providers/demo";
import { CompanyNotFoundError, ProviderUnavailableError, type MarketQuote } from "@/data/providers/types";
import {
  equityRiskPremiumFor,
  EQUITY_RISK_PREMIUM,
  COUNTRY_RISK,
  industryTables,
  regionForCurrency,
  RISK_FREE_RATE_SNAPSHOT,
  industryBetaForSic,
  industryEvToEbitda,
  marketEvToEbitda,
  riskFreeRate,
  localRiskFree,
  risklessLocalRate,
} from "@/data/reference";
import { resolveDataSources, type DataSources } from "@/data/sources";
import { limitations, reviewClose, transactionNote } from "@/data/universe/transactionNotes";
import { carriedFrom, filingHold, holdNote, holdReason, pendingReleases, statementBasis, withheldCarry, type FiledRelease, type FilingHold, type FilingRegister } from "@/data/universe/filingHolds";
import { carriedCompany, carriedRiskFree, type CarriedRate, type CarriedStore } from "@/data/universe/carried";
import { affiliateReview, basisIssue } from "@/data/universe/eligibility";
import { peerBeta, peerDebtWeight, regressionBeta } from "@/data/reference/betas";
import { pandemicRevenue } from "@/data/reference/pandemic";
import { peerMultiples, savedMultiples, seededPeers } from "@/data/reference/peerMultiples";
import { libraryDealsFor } from "@/data/precedents/library";
import { MINIMUM_DEALS } from "@/engines/precedents/engine";
import { baseCaseDcf, defaultInputs, netDebtBasisFor } from "./model";
import { adjustedFinancials, type EbitdaAdjustments } from "./adjustments";
import { CAPTIVE_NOTE, headlineLens, insuranceNote, insurancePortfolio, isConsolidatedCaptive, isManagedCare, isUtility, MANAGED_CARE_NOTE, type CompanyLens } from "./lens";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";

/** An ISO date as "Dec 7, 2026"; other wording ("January 2026") as it is. */
const datedAs = (asOf: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? new Date(`${asOf}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : asOf;

/** The note for a regulated utility, whose value a DCF reads poorly. */
export const UTILITY_NOTE =
  "Regulated utilities invest more than they earn while their rate base grows, so an unlevered DCF often comes out low or negative. Bankers value them mainly on P/E, EV / EBITDA and dividends: see the comparables.";

/** The note for a company whose last twelve months' EBITDA is negative. */
export const NEGATIVE_EBITDA_NOTE =
  "EBITDA over the last twelve months is negative. A DCF built on today's figures says little about the value until the company is profitable, so weigh it lightly against the other methods.";

/** Notes on where a DCF fits a company poorly: a utility (by its GICS sector), or EBITDA below zero. */
export function methodNotes(financials: HistoricalFinancials, gicsSector: string | null, adjustments: EbitdaAdjustments): string[] {
  const notes: string[] = [];
  if (gicsSector?.trim().toLowerCase() === "utilities") notes.push(UTILITY_NOTE);
  // On EBITDA as every model reads it: one-off items out.
  const adjusted = adjustedFinancials(financials, adjustments);
  const ebitda = (adjusted.ltm.incomeStatement ?? latest(adjusted.annual.incomeStatements))?.ebitda;
  if (typeof ebitda === "number" && Number.isFinite(ebitda) && ebitda < 0) notes.push(NEGATIVE_EBITDA_NOTE);
  return notes;
}

export type LoadFailure = {
  /** What went wrong, in a form the page can choose a response to. */
  kind: "invalid-ticker" | "not-found" | "not-saved" | "unsupported" | "rate-limited" | "unavailable" | "error";
  message: string;
};

export type LoadResult = { ok: true; data: WorkspaceData } | { ok: false; failure: LoadFailure };

/** A company of any kind: the operating workspace's data, or a bank's, insurer's, REIT's or sum-of-the-parts company's. */
export type CompanyLoadResult =
  | { ok: true; kind: "operating"; data: WorkspaceData }
  | { ok: true; kind: SectorKind; data: KindWorkspaceData }
  | { ok: false; failure: LoadFailure };

/** The kind a company opens as: its own when that kind is built, else operating (which reports a kind not built as such). */
function openingKind(company: CompanyFinancials): SectorKind | null {
  const kind = company.kind;
  if (!kind || kind === "operating") return null;
  // A builder previews a kind on its own server before it ships: DEEPVALUE_PREVIEW_KINDS=bank,reit (server-side only).
  const preview = (process.env.DEEPVALUE_PREVIEW_KINDS ?? "").split(",").map((k) => k.trim()).includes(kind);
  return (isBuiltKind(kind) || preview) && specFor(kind).built ? kind : null;
}

export type LoadOptions = {
  /**
   * Apply the published release's filing holds (src/data/universe/filingHolds.ts), on saved data only. True for every
   * page and surface. Only the refresh's offline model audits turn it off, to measure a withheld issuer's model.
   */
  holds?: boolean;
  /** The register to apply, when not the saved release's (an offline check of another register). */
  register?: FilingRegister;
  /** With `register`, the carried values that register's carried issuers open on (src/data/universe/carried.ts). */
  carried?: CarriedStore;
};

/**
 * Loads a company of any kind, for its page. An operating company assembles exactly as loadWorkspace does; a company
 * of a built kind other than operating assembles through its kind's spec (workspace/kinds).
 */
export async function loadCompany(rawTicker: string, sources: DataSources = resolveDataSources(),
  { holds = true, register, carried: store }: LoadOptions = {}): Promise<CompanyLoadResult> {
  const fetched = await fetchCompany(rawTicker, sources);
  if (!fetched.ok) return fetched;
  // A hold, and a release noted on the filed statements, describe the saved release, never a company read live.
  const saved = holds && sources.demoFinancials && sources.demoPrices;
  const hold = saved ? filingHold(fetched.company.identity.ticker, register) : undefined;
  // A carried issuer opens on the company file its last good release published, statements and quote together, never a
  // fresh quote on old statements (scripts/refresh/carried.ts). Only the saved release's own register has its store.
  const carried = hold && (!register || store) ? await carriedCompany(hold, store) : null;
  // Carried with no good values to keep: withheld, with no quote at all (withheldCarry).
  const { company, quote } = carried ? { company: carried.financials, quote: carried.quote }
    : withheldCarry(hold) ? { company: fetched.company, quote: null } : fetched;
  // So is its risk-free rate: that release's, dated, never this week's on its values.
  const carriedRate = carried ? await carriedRiskFree(hold, store) : undefined;
  const { info } = fetched;
  const releases = saved && !hold ? pendingReleases(company.identity.ticker, statementBasis(company), register) : [];
  try {
    const kind = openingKind(company);
    if (kind) {
      const data = await assembleKindWorkspace(kind, company, quote, info, carriedRate);
      const note = transactionNote(company, quote?.asOf);
      if (note) data.defaults.notes.unshift(note);
      if (hold) {
        data.filingHold = hold;
        data.defaults.notes.unshift(holdNote(hold));
        // The universe's review line names this week's headline and its distance from the price: not shown while held.
        if (data.coverage) data.coverage = { ...data.coverage, review: null };
      }
      if (releases.length) data.filedReleases = releases;
      return { ok: true, kind, data };
    }
    return { ok: true, kind: "operating", data: await assembleWorkspace(company, quote, info, { hold, releases, carriedRate }) };
  } catch (error) {
    return { ok: false, failure: failureFor(error, company.identity.ticker) };
  }
}

const VALID_TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;

/** GICS sub-industries whose revenue runs on the chip cycle: a trough's growth note applies to them. */
const SEMICONDUCTOR_GROUPS: readonly string[] = ["Semiconductors", "Semiconductor Materials & Equipment"];

/** `sources` defaults to the environment's; the landing page's wall passes the saved ones, so it makes no request. */
export async function loadWorkspace(rawTicker: string, sources: DataSources = resolveDataSources()): Promise<LoadResult> {
  const fetched = await fetchCompany(rawTicker, sources);
  if (!fetched.ok) return fetched;
  try {
    return { ok: true, data: await assembleWorkspace(fetched.company, fetched.quote, fetched.info) };
  } catch (error) {
    return { ok: false, failure: failureFor(error, fetched.company.identity.ticker) };
  }
}

type Fetched = { ok: true; company: CompanyFinancials; quote: MarketQuote | null; info: DataSourceInfo } | { ok: false; failure: LoadFailure };

/** The company's statements and its quote, from whichever sources are configured. */
async function fetchCompany(rawTicker: string, sources: DataSources): Promise<Fetched> {
  let decoded = rawTicker;
  try {
    decoded = decodeURIComponent(rawTicker);
  } catch {
    // A malformed escape: kept as typed, which the ticker check below refuses as invalid.
  }
  const ticker = decoded.trim().toUpperCase();
  if (!VALID_TICKER.test(ticker)) {
    return { ok: false, failure: { kind: "invalid-ticker", message: `"${rawTicker}" is not a ticker symbol.` } };
  }

  try {
    const company = await sources.financials.getFinancials(ticker);

    // A missing or failed quote must not hide the statements.
    let quote: MarketQuote | null = null;
    try {
      quote = await sources.market.getQuote(ticker);
    } catch {
      quote = null;
    }
    const info: DataSourceInfo = {
      financials: sources.financials.name,
      prices: sources.market.name,
      demoFinancials: sources.demoFinancials,
      demoPrices: sources.demoPrices,
      marketID: sources.demoFinancials && sources.demoPrices ? builtManifest()?.id : undefined,
    };
    return { ok: true, company, quote, info };
  } catch (error) {
    return { ok: false, failure: failureFor(error, ticker) };
  }
}

function failureFor(error: unknown, ticker: string): LoadFailure {
  if (error instanceof NotInDemoError) return { kind: "not-saved", message: error.message };
  if (error instanceof CompanyNotFoundError) return { kind: "not-found", message: error.message };
  if (error instanceof UnsupportedCompanyError) return { kind: "unsupported", message: error.message };
  if (error instanceof ProviderUnavailableError) return { kind: error.rateLimited ? "rate-limited" : "unavailable", message: error.message };
  console.error(`[company/${ticker}]`, error instanceof Error ? error.message : error);
  return { kind: "error", message: "Something went wrong loading this company." };
}

/**
 * Everything the workspace needs to open on a company's statements: reference
 * rates, the industry beta, the starting assumptions and what they assumed.
 * Used for a company read from the SEC and for one read from an uploaded report.
 */
export async function assembleWorkspace(company: CompanyFinancials, quote: MarketQuote | null, sources: DataSourceInfo,
  { hold, releases = [], carriedRate }: { hold?: FilingHold; releases?: FiledRelease[]; carriedRate?: CarriedRate } = {}): Promise<WorkspaceData> {
  // On saved data nothing is fetched, the risk-free rate included.
  // A company reporting in another currency starts from its own government's ten-year yield, where there is one.
  const localYield = localRiskFree(company.currency);
  const local = localYield ? risklessLocalRate(company.currency, localYield) : null;
  // A carried issuer (every member reports in US dollars) keeps the rate its last good release valued it on.
  const riskFree = carriedRate ? { ...carriedRate, live: false } :
    local ?? (sources.demoFinancials ? { ...RISK_FREE_RATE_SNAPSHOT, live: false } : await riskFreeRate());
  // Industry betas and multiples come from the region the reporting currency points to, and a
  // company outside the US carries its country's risk premium on top of the mature-market premium.
  const region = regionForCurrency(company.currency);
  const tables = industryTables(region);
  const premium = equityRiskPremiumFor(company.currency);
  const industry = industryBetaForSic(company.identity.sic, region);
  const multiple = industryEvToEbitda(industry.beta.industry, region);
  const market = marketEvToEbitda(region);
  const ticker = company.identity.ticker;
  const entry = universeEntry(ticker);
  // The beta starts from the peers' regression betas, on saved data where they were measured (a US company's).
  const peers = startingPeers(ticker, company.identity.sic).tickers;
  const issues = new Map(peers.flatMap(t => {
    // A peer as other companies see it: a carried one as its last good release published it (peerMultiples).
    const reason = peerMultiples(t)?.exclusion;
    return reason ? [[t, reason] as const] : [];
  }));
  // Recent post-balance-sheet transaction holds exclude trading multiples, not
  // independently measured returns or leverage. Structural spin-offs and held-for-sale
  // separations pair pre-separation returns with post-separation leverage and stay out.
  const riskPeers = peers.filter(t => !peerMultiples(t)?.separatedBasis);
  const measured = (t: string) => regressionBeta(t, quote?.asOf ?? null);
  const reference = {
    riskFreeRate: riskFree.value,
    equityRiskPremium: premium.value,
    industryBeta: industry.beta.beta,
    industryDebtToEquity: industry.beta.debtToEquity,
    industryUnleveredBeta: industry.beta.unleveredBetaCashCorrected,
    industryTaxRate: industry.beta.effectiveTaxRate,
    industryEvToEbitda: multiple.value,
    industryName: industry.beta.industry,
    marketEvToEbitda: market.value,
    peerBeta: region === "us" ? peerBeta(riskPeers, measured) : null,
    peerDebtWeight: region === "us" ? peerDebtWeight(riskPeers, measured) : null,
  };
  const financials = toHistoricalFinancials(company);
  const managedCare = isManagedCare(ticker, entry?.group);
  // Investments held against insurance reserves are not cash, for an industrial company running off an insurer as for managed care.
  const insurance = managedCare ? null : insurancePortfolio(financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets));
  // A commodity producer's spike, managed care's squeezed margin and a pandemic-hit growth base are read their own way.
  const sector = entry?.gicsSector?.trim().toLowerCase() ?? "";
  const pandemic = pandemicRevenue(ticker);
  // Years before the latest 10-K's restatement for a business sold, spun off or combined stay out of the growth history.
  const restated = company.warnings.find((w) => w.code === HISTORY_RESTATED && /^FY\d{4}$/.test(w.period ?? ""));
  const { inputs, notes, fieldNotes } = defaultInputs(financials, quote, reference, {
    ...(managedCare || insurance ? { investmentsAsCash: false } : {}),
    operating: {
      commodity: sector === "energy" || sector === "materials",
      noUpwardReversion: managedCare,
      semiconductorCycle: SEMICONDUCTOR_GROUPS.includes(entry?.group ?? ""),
      prePandemic: pandemic ? pandemic.before : null,
      restatedFrom: restated
        ? { fiscalYear: Number(restated.period!.slice(2)), why: `the restatement for it, which ${restated.period} and later years carry and earlier years do not` }
        : null,
    },
  });
  // Where a DCF is the wrong lens, or says little yet, the notes say so first.
  notes.unshift(...methodNotes(financials, entry?.gicsSector ?? null, inputs.ebitdaAdjustments));
  if (managedCare) notes.unshift(MANAGED_CARE_NOTE);
  if (insurance) notes.unshift(insuranceNote(insurance));
  const captive = isConsolidatedCaptive(ticker);
  if (captive) notes.unshift(CAPTIVE_NOTE);
  // A company saved with one footnoted exception to the accuracy checks says what it is. For a captive finance
  // company whose finance arm's receivables are now taken off its debt, the net debt's own basis says it instead.
  const receivablesNote = netDebtBasisFor(financials);
  const coverageNote = entry?.note;
  if (receivablesNote) notes.unshift(receivablesNote.replace(/^Starting value: /, "Net debt is "));
  else if (coverageNote) notes.unshift(coverageNote);
  // A company with no saved set of its own (one read from its accounts) starts from the set nearest its industry.
  if (inputs.peers.length === 0) inputs.peers = peers;
  // An unresolved SEC filing withholds the valuation like an invalid reporting basis, and says what was last published.
  const basis = basisIssue(company, quote?.asOf);
  const withheld = hold ? [holdReason(hold), basis].filter(Boolean).join(" ") : basis;
  const eventNote = transactionNote(company, quote?.asOf);
  if (eventNote && eventNote !== withheld) notes.unshift(eventNote);
  // A carried issuer's first note is its flag, dated (scripts/refresh/carried.ts); a withheld one's opens "Valuation withheld."
  if (withheld) notes.unshift(hold && carriedFrom(hold) ? holdNote(hold) + withheld.slice(holdReason(hold).length) : "Valuation withheld. " + withheld);
  const affiliate = affiliateReview(company);
  if (affiliate) notes.push(affiliate);
  if (inputs.dcf.strategicBasis) notes.push(inputs.dcf.strategicBasis);
  if (issues.size) {
    inputs.peers = inputs.peers.filter(t => !issues.has(t));
    notes.push(...Array.from(issues, ([t, reason]) => t + " excluded from peers. " + reason));
  }

  // Outside peers have a dated LTM label but no saved workspace of their own.
  for (const peer of inputs.peers) {
    if (peer !== "RIVN" && peer !== "BJ") continue;
    const saved = savedMultiples(peer);
    if (saved?.priceAsOf && saved.priceAsOf >= reviewClose && saved.period === (peer === "BJ" ? "LTM Oct 2026" : "LTM Sep 2026")) {
      const note = limitations[peer];
      notes.push(peer + " peer. " + note.text + " (SEC " + note.accession + ")");
    }
  }

  // Start with matched industry transactions regardless of the lead valuation method.
  // Preserve the broader sector comparison for companies led by comparables.
  // The universe report marks a company valued on a different lens (utilities, managed care, captives and any other it
  // names): the headline leads with the comparables. The state is written by the gates (src/data/universe).
  const state: string | undefined = entry?.state;
  const kindKnown = isUtility(entry?.gicsSector) || managedCare || captive;
  const lens: CompanyLens = {
    ...(withheld ? { withheld } : {}),
    ...(hold ? { filingHold: hold } : {}),
    ...(releases.length ? { filedReleases: releases } : {}),
    utility: isUtility(entry?.gicsSector),
    managedCare,
    // The universe's review line names this week's headline and its distance from the price: not shown while held.
    review: hold ? null : entry?.review ?? null,
    ...(entry?.reviewKeepsLead && !hold ? { reviewKeepsLead: true } : {}),
    captiveFinance: captive,
    differentLens: state === "covered-different-lens" && !kindKnown ? (entry?.lens ?? entry?.reason ?? entry?.note ?? null) : null,
    // The terminal-value rule's lead at the last release: kept while the terminal share stays from 88% to 90%.
    ...(entry?.terminalComps === true ? { terminalComps: true } : {}),
  };
  const adjusted = adjustedFinancials(financials, inputs.ebitdaAdjustments);
  const ltmEbitda = (adjusted.ltm.incomeStatement ?? latest(adjusted.annual.incomeStatements))?.ebitda ?? null;
  const dcf = baseCaseDcf(adjusted, quote, inputs);
  const terminalShare = Number.isFinite(dcf.terminalValue.tvAsPctOfEV) ? dcf.terminalValue.tvAsPctOfEV : null;
  const library = libraryDealsFor(company.identity.sic, company.identity.cik || null, MINIMUM_DEALS);
  if (!withheld && library.deals.length >= MINIMUM_DEALS &&
      (library.narrowed || headlineLens(lens, { ltmEbitda, terminalShare }).lead === "comps")) {
    inputs.deals = library.deals;
  }

  return {
    company,
    quote,
    reference,
    referenceNotes: [
      ...(ticker === "APD" && inputs.dcf.periodEnd === "2026-09-30" ? [
        { label: "FY26 adjusted effective tax rate", value: 0.18, asOf: "2026-09-30", source: "Air Products FY26 results and capital expenditure reconciliation", url: apdSources.reconciliation },
        { label: "FY26 capitalized share of interest", value: 454.4 / 674.8, asOf: "2026-09-30", source: "Air Products FY26 Form 10-K, interest incurred and FY27 investment outlook", url: apdSources.filing },
      ] : []),
      { label: "Risk-free rate", value: riskFree.value, asOf: riskFree.asOf, source: riskFree.source, url: riskFree.url },
      {
        label: premium.country ? `Equity risk premium (${premium.country.country})` : "Equity risk premium",
        value: premium.value,
        asOf: premium.asOf,
        source: premium.source,
        url: premium.url,
      },
      {
        label: `Industry beta (${industry.beta.industry}, ${tables.region})`,
        value: industry.beta.beta,
        asOf: tables.betas.asOf,
        source: tables.betas.source,
        url: tables.betas.url,
      },
      {
        label: `Industry EV / EBITDA (${multiple.industry}, ${tables.region})`,
        value: multiple.value,
        asOf: tables.multiples.asOf,
        source: tables.multiples.source,
        url: tables.multiples.url,
      },
    ],
    industry: {
      name: industry.beta.industry,
      matched: industry.matched,
      region: tables.region,
      premiumBasis: `${
        premium.country
          ? `Damodaran's implied premium for a mature market (${(EQUITY_RISK_PREMIUM.value * 100).toFixed(2)}%) plus his country risk premium for ${premium.country.country} (${premium.country.rating}, ${(premium.country.countryRiskPremium * 100).toFixed(2)}%), ${COUNTRY_RISK.asOf}`
          : `Damodaran's implied equity risk premium for the US, as at ${EQUITY_RISK_PREMIUM.asOf}`
      }. The risk-free rate is from ${datedAs(riskFree.asOf)}: the two are not measured on the same date, as the premium is the latest of Damodaran's published here, and the premium implied at the rate's own date may differ`,
    },
    lens,
    // On saved figures and saved prices the starting peers come with the page: the comparables are in the first paint.
    ...(sources.demoFinancials && sources.demoPrices ? { peerSeed: seededPeers(inputs.peers) } : {}),
    defaults: inputs,
    notes,
    fieldNotes,
    sources,
    unsupportedIndustry: unbuiltKind(company.identity),
  };
}
