import "server-only";
import { createHash } from "node:crypto";
import { screenRows, screenPriceDate } from "@/components/landing/screenData";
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

export async function snapshot() {
  const rows = await screenRows(),
    date = await screenPriceDate();
  const dates = { date, membership: UNIVERSE.asOf, beta: betas.windowEnd, treasury: RISK_FREE_RATE_SNAPSHOT.asOf };
  const key = createHash("sha256")
    .update(JSON.stringify([dates, rows]))
    .digest("hex")
    .slice(0, 16);
  return { rows, ...dates, key };
}

export async function research(ticker: string) {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }));
  if (!loaded.ok) return null;
  const { company, quote } = loaded.data;
  const { identity, currency, filings, annual } = company;
  const docs = filings
    .map((f) => ({ ...f, url: filingUrl(f.cik ?? identity.cik, f.accession) }))
    .sort((a, b) => b.filed.localeCompare(a.filed));
  const history = annual.cashFlowStatements.map((s) => ({
    date: s.date,
    ocf: s.operatingCashFlow,
    capex: s.capitalExpenditure,
    revenue: annual.incomeStatements.find((i) => i.date === s.date)?.revenue ?? null,
  }));
  const { priceSource, period } = savedMultiples(ticker) ?? {};
  const base = {
    ticker,
    priceSource: priceSource ?? quote?.source ?? null,
    period: period ?? null,
    cik: identity.cik,
    currency,
    docs,
    history,
    filings,
  };
  if (loaded.kind !== "operating") return { ...base, peers: null };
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
  const note = (notes as Record<string, { note?: string }>)[ticker]?.note ?? null;
  const sets = [null, ...defaults.peers].map((excluded) => {
    const view = compsFor(subject, { ...defaults, peers: defaults.peers.filter((t) => t !== excluded) }, peerSeed ?? {});
    const { statistics, implied } = view.result;
    const mid = implied.find((y) => y.kind === "evEbitda")?.mid;
    return {
      excluded,
      multiple: mid?.multiple ?? null,
      price: mid?.perShare ?? null,
      n: statistics.evEbitda?.count ?? 0,
    };
  });
  return { ...base, peers: { note, sets, bridge } };
}
export type Research = NonNullable<Awaited<ReturnType<typeof research>>>;
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;
