import { filingUrl, type CompanyFinancials, type SourcedCashFlowStatement, type SourcedValue } from "../model";
import type { CompanyFactsJson } from "./build";

const net = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect";
const fx = "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
const scopes = [
  { change: net, exchange: fx },
  { change: net + "DisposalGroupIncludingDiscontinuedOperations", exchange: fx + "IncludingDisposalGroupAndDiscontinuedOperations" },
];
const activities = ["operatingCashFlow", "investingCashFlow", "financingCashFlow"] as const;
const tags = ["Operating", "Investing", "Financing"].map(name => "NetCashProvidedByUsedIn" + name + "Activities");
type WithExchange = SourcedCashFlowStatement & { exchangeEffect?: SourcedValue };

function context(c: CompanyFinancials, cf: WithExchange) {
  const source = cf.operatingCashFlow?.source;
  if (c.currency !== "USD" || c.report || cf.period !== "FY" || source?.kind !== "reported" || !source.start) return;
  const ref = c.filings[source.filing];
  if (!ref || ref.form !== "10-K" || ref.cik && ref.cik !== c.identity.cik || !/^\d{10}-\d\d-\d{6}$/.test(ref.accession)) return;
  const matches = (line: SourcedValue | null | undefined, tag: string) => {
    const s = line?.source;
    return Number.isFinite(line?.value) && s?.kind === "reported" && s.taxonomy === "us-gaap" &&
      s.filing === source.filing && s.start === source.start && s.end === cf.date && s.tag === tag;
  };
  if (!activities.every((name, i) => matches(cf[name], tags[i]))) return;
  return { source, ref, matches };
}

// Company Facts is already filtered by accession and close. Retain the
// separately reported currency effect only on a matching consolidated basis.
// A missing FX fact is never inferred from the difference between totals.
export function retainCashEvidence(c: CompanyFinancials, facts: CompanyFactsJson) {
  const cf: WithExchange | undefined = c.annual.cashFlowStatements.at(-1);
  if (!cf) return;
  const aligned = context(c, cf);
  if (!aligned) return;
  const { ref, source, matches } = aligned;
  const reported = (tag: string): SourcedValue | undefined => {
    const rows = facts.facts["us-gaap"]?.[tag]?.units?.USD?.filter(r =>
      r.accn === ref.accession && r.filed === ref.filed && r.form === ref.form && r.start === source.start &&
      r.end === cf.date && (!r.cik || r.cik === c.identity.cik) && !r.concept);
    if (rows?.length !== 1 || !Number.isFinite(rows[0].val)) return;
    return { value: rows[0].val, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: source.filing,
      start: source.start, end: cf.date } };
  };
  const applicable = scopes.filter(s => cf.netChangeInCash ? matches(cf.netChangeInCash, s.change) : !!reported(s.change));
  if (applicable.length !== 1) return;
  const scope = applicable[0];
  const change = reported(scope.change), effect = reported(scope.exchange);
  if (!change || !effect || cf.netChangeInCash && cf.netChangeInCash.value !== change.value) return;
  cf.netChangeInCash ??= change;
  cf.exchangeEffect = effect;
  const sum = activities.reduce((total, key) => total + cf[key]!.value, effect.value);
  if (Math.abs(sum - change.value) <= 1) {
    c.warnings = c.warnings.filter(w => w.code !== "cash-flow-check-not-possible" || w.period !== "FY" + cf.fiscalYear);
  }
}

export function reportedCashReference(c: CompanyFinancials, cf: WithExchange) {
  const aligned = context(c, cf);
  if (!aligned || !cf.exchangeEffect || !scopes.some(s =>
    aligned.matches(cf.netChangeInCash, s.change) && aligned.matches(cf.exchangeEffect, s.exchange))) return;
  const { accession } = aligned.ref;
  return { ticker: c.identity.ticker, date: cf.date, accession,
    url: filingUrl(c.identity.cik, accession) + accession + "-index.htm", exchange: cf.exchangeEffect.value / 1e6 };
}
