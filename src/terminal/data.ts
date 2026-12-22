import "server-only";
import { economicHash } from "@/data/contentDigest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { modelRows, screenRows, screenPriceDate } from "@/components/landing/screenData";
import { shareEstimateNote } from "@/workspace/peerSources";
import { loadCompany } from "@/workspace/load";
import { resolveDataSources } from "@/data/sources";
import { filingUrl, toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { peerFigures, asSubject, subjectFigures } from "@/workspace/peers";
import { compsFor, beforeStockComp } from "@/workspace/relative";
import notes from "@/data/universe/peers.json";
import { UNIVERSE } from "@/data/universe";
import betas from "@/data/reference/betas.json";
import { RISK_FREE_RATE_SNAPSHOT } from "@/data/reference";
import { savedMultiples } from "@/data/reference/peerMultiples";

import { isSavedTicker, universeEntry } from "@/data/universe";
import { loadSnapshot } from "@/data/providers/demo";
import { reportedFfoOf } from "@/data/sector/text/reitFfo";
import { enrich, series } from "./facts";
import { balanceNote, balanceNotes, reconciliations, cashBridge } from "./cashBridge";
import { catalog } from "./catalog";
import { addReferenceInputs } from "./version";

let cached: Promise<Snapshot> | undefined;

// Production serves the exact screen packaged with this build. Development
// and offline audits work from source, even if a previous build is present.
async function loadScreen(): Promise<Snapshot> {
  if (process.env.NODE_ENV !== "production") return buildSnapshot();
  return JSON.parse(await readFile(join(process.cwd(), ".generated", "terminal.json"), "utf8"));
}

export function snapshot() {
  return (cached ??= loadScreen().catch((error) => {
    cached = undefined;
    throw error;
  }));
}
/** `holds: false` only for the refresh's offline attribution, which measures held issuers' models unpublished. */
export async function buildSnapshot({ holds = true }: { holds?: boolean } = {}) {
  const core = await (holds ? screenRows() : modelRows()),
    date = await screenPriceDate();
  const hash = createHash("sha256");
  const rows = [];
  for (const row of core) {
    const data = isSavedTicker(row.ticker) ? await loadSnapshot(row.ticker) : null;
    hash.update(economicHash(JSON.stringify(data)));
    // A carried issuer's row is already the Terminal row its last good release published (carried.ts), enriched then.
    rows.push(row.carriedAsOf ? (row as ReturnType<typeof enrich>) : enrich(row, data?.financials ?? null, universeEntry(row.ticker)?.cik ?? ""));
  }
  const ends = Object.values(betas.betas).map((b) => b.end);
  const dates = {
    date,
    betaCount: ends.length,
    lateBetas: date ? ends.filter((end) => end > date).length : null,
    betaRetrieved: betas.retrieved,
    pointInTime: false,
    membership: UNIVERSE.asOf,
    beta: betas.windowEnd,
    treasury: RISK_FREE_RATE_SNAPSHOT.asOf,
  };
  await addReferenceInputs(hash);
  const key = hash
    .update(economicHash(JSON.stringify(["terminal-v5", rows, { ...dates, betaRetrieved: undefined }, catalog, reconciliations, balanceNotes])))
    .digest("hex")
    .slice(0, 16);
  return { rows, ...dates, key };
}

// Enrich presentation only. The saved snapshot and external data contract stay unchanged.
export function terminalRows(rows: Snapshot["rows"]): Snapshot["rows"] {
  // Specialist models do not have an operating valuation object holding their review note.
  return rows.map((row) => {
    const note = row.state === "review" && !row.valuation && row.note === "Default figures under review"
      ? universeEntry(row.ticker)?.review ?? row.note : row.note;
    const report = row.kind === "reit" && row.priceToFfo != null ? reportedFfoOf(row.ticker) : undefined;
    // The latest 10-Q is often later than the FFO denominator. Retain the annual filing only on a period match.
    if (report && report.periodEnd === row.ffoPeriodEnd && report.basis !== "none" && report.perShare != null) {
      const {url, form, accession, perShare, basis} = report;
      return {...row,note,ffoFiling:{url, form, accession, perShare, basis}};
    }
    return note===row.note ? row : {...row,note};
  });
}

/** `holds: false` reads a withheld issuer's model unpublished, for offline checks; the API always publishes. */
export async function research(ticker: string, { holds = true }: { holds?: boolean } = {}) {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }), { holds });
  if (!loaded.ok) return null;
  const { company, quote } = loaded.data;
  const { identity, currency, filings, annual } = company;
  const docs = filings
    .map((f) => ({ ...f, url: filingUrl(f.cik ?? identity.cik, f.accession) }))
    .sort((a, b) => b.filed.localeCompare(a.filed));
  const history = series(annual),
    quarters = series(company.quarterly);
  const { priceSource, period } = (quote ? savedMultiples(ticker) : null) ?? {};
  const base = {
    ticker,
    priceSource: priceSource ?? quote?.source ?? null,
    period: period ?? null,
    cik: identity.cik,
    currency,
    docs,
    cash: cashBridge(company),
    balanceNote: balanceNote(company),
    history,
    quarters,
    retrievedAt: company.source.retrievedAt,
    industry: identity.sicDescription,
    exchange: identity.exchange,
    priceDate: quote?.asOf ?? null,
    adjustedEbitda: loaded.kind === "operating" && !loaded.data.lens?.withheld ? savedMultiples(ticker)?.ebitda ?? null : null,
    filings,
  };
  if (loaded.kind !== "operating" || loaded.data.lens?.withheld) return { ...base, peers: null };
  const { defaults, peerSeed } = loaded.data;
  const subject = peerFigures(
    adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments),
    identity.name,
    "LTM",
    quote?.price ?? null,
  );
  const bridge = asSubject(
    subjectFigures(beforeStockComp(subject, !!defaults.ebitdaBeforeStockComp), defaults.investmentsAsCash),
    defaults.investmentsAsCash,
  );
  const note = [ (notes as Record<string, { note?: string }>)[ticker]?.note,
    ...loaded.data.notes.filter(line => line.includes(" excluded from peers. "))
  ].filter(Boolean).join(" ") || null;
  const sets = [null, ...defaults.peers].map((excluded) => {
    const view = compsFor(
      subject,
      { ...defaults, peers: defaults.peers.filter((t) => t !== excluded) },
      peerSeed ?? {},
    );
    const { statistics, implied } = view.result;
    const mid = implied.find((y) => y.kind === "evEbitda")?.mid;
    return {
      excluded,
      multiple: mid?.multiple ?? null,
      price: mid?.perShare ?? null,
      q1: statistics.evEbitda?.lowerQuartile ?? null,
      q3: statistics.evEbitda?.upperQuartile ?? null,
      n: statistics.evEbitda?.count ?? 0,
    };
  });
  const shareEstimate = shareEstimateNote(subject.unitsIncome);
  return { ...base, peers: { note, sets, bridge, ...(shareEstimate ? { shareEstimate } : {}) } };
}
export type Research = NonNullable<Awaited<ReturnType<typeof research>>>;
export type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;
