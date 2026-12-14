import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { z } from "zod";
import { closeInstant, shift } from "../../src/data/reference/exchangeCalendar";
import type { ListedMinorityFile } from "../../src/data/reference/listedMinorities";

// The annual reports reviewed for the original capture. A new report, changed
// passage or intervening ownership action needs a fresh review of this basis.
export const LISTED_SUBSIDIARIES = [
  { parent: "LVS", subsidiary: "Sands China", symbol: "1928.HK", currency: "HKD", parentShare: 0.748, report: "Las Vegas Sands", period: "2025-12-31", quote: "74.80% ownership of Sands China Ltd" },
  { parent: "WYNN", subsidiary: "Wynn Macau", symbol: "1128.HK", currency: "HKD", parentShare: 0.72, report: "Wynn Resorts", period: "2025-12-31", quote: "owned approximately 72% of Wynn Macau, Limited" },
  { parent: "MGM", subsidiary: "MGM China", symbol: "2282.HK", currency: "HKD", parentShare: 0.56, report: "MGM Resorts", period: "2025-12-31", quote: "we own approximately 56% of MGM China" },
  { parent: "MPC", subsidiary: "MPLX", symbol: "MPLX", currency: "USD", parentShare: 0.64, report: "Marathon Petroleum", period: "2025-12-31", quote: "approximately 64 percent of the outstanding MPLX common units" },
  { parent: "XOM", subsidiary: "Imperial Oil", symbol: "IMO", currency: "USD", parentShare: 0.696, report: "Imperial Oil", period: "2025-12-31", quote: "ExxonMobil owns approximately 69.6 percent of the outstanding shares" },
  { parent: "NWSA", subsidiary: "REA Group", symbol: "REA.AX", currency: "AUD", parentShare: 0.62, report: "News Corp", period: "2026-06-30", quote: "its 62.0% interest in REA Group" },
] as const;
type Stake = typeof LISTED_SUBSIDIARIES[number];
const date = z.iso.date();
const instant = z.iso.datetime();
const shares = z.strictObject({ asOf: date, published: instant, count: z.int().positive() });
const ownership = z.strictObject({
  report: z.string().max(100), period: date, filed: instant, quote: z.string().max(300), parentShare: z.number().gt(0).lt(1),
});
const currency = z.enum(["USD", "HKD", "AUD"]);
const observation = z.strictObject({
  parent: z.string(), symbol: z.string(), currency, priceDate: date, price: z.number().positive(),
  shares: z.array(shares).min(1).max(100), ownership, actionsReviewedThrough: date,
});
const evidence = z.strictObject({
  schema: z.literal(1), provider: z.enum(["fixture", "Yahoo Finance"]), retrieved: instant,
  observations: z.array(observation).length(LISTED_SUBSIDIARIES.length),
  fx: z.array(z.strictObject({ pair: z.enum(["HKDUSD=X", "AUDUSD=X"]), date, published: instant, close: z.number().positive() })).length(2),
});
export type MinorityEvidence = z.infer<typeof evidence>;

// A trusted exchange calendar, supplied separately from the quote feed. No
// previous-close substitution on a missing bar. USD securities always require
// the US session. A closure does not shift the conversion date.
export type Closures = Partial<Record<"HKD" | "AUD", { session: string; previous: string; reference: string }>>;
function market(stake: Stake, session: string, closures: Closures) {
  const closed = stake.currency === "USD" ? undefined : closures[stake.currency];
  if (!closed) return { priceDate: session, closure: null };
  const previous = date.parse(closed.previous);
  assert(closed.session === session && previous < session && previous >= shift(session,-7)
    && ![0,6].includes(new Date(previous).getUTCDay()) && /^[\w. -]{3,100}$/.test(closed.reference),
    stake.parent + " invalid closure evidence");
  return { priceDate: previous, closure: closed.reference };
}
function ownershipSource(s: Stake) {
  return s.report + " 10-K for " + s.period + ': "' + s.quote + '"';
}
const source = (provider: MinorityEvidence["provider"]) => provider + " regular close, USD conversion and ordinary shares. Ownership from quoted annual filings.";
function cutoff(session: string) {
  // Same-session FX may be fixed after the equity close, by 18:00 Eastern.
  const close = Date.parse(closeInstant(session));
  const localHour = Number(new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York",hour:"2-digit",hourCycle:"h23"}).format(close));
  return {close, fx:close + (18-localHour)*3600000};
}

export function buildMinorities(raw: unknown, session: string, closures: Closures = {}) {
  const input = evidence.parse(raw);
  const { close, fx } = cutoff(session);
  const retrieved = Date.parse(input.retrieved);
  assert(retrieved >= close, "Minority collection precedes equity close");
  const parents: ListedMinorityFile["parents"] = {};
  for (const stake of LISTED_SUBSIDIARIES) {
    const { parent, symbol, subsidiary, currency, parentShare } = stake;
    const row = input.observations.find(r => r.parent === parent);
    assert(row && row.symbol === symbol && row.currency === currency && row.actionsReviewedThrough === session,
      parent + " missing or mismatched security, currency or action review");
    const { priceDate, closure } = market(stake,session,closures);
    assert(row.priceDate === priceDate, parent + " stale local price");
    const own = row.ownership;
    assert(own.report === stake.report && own.period === stake.period && own.quote === stake.quote && own.parentShare === parentShare,
      parent + " ownership filing needs review");
    const eligible = row.shares.filter(s => s.asOf <= session && Date.parse(s.published) <= close)
      .sort((a,b) => b.asOf.localeCompare(a.asOf));
    const count = eligible[0];
    assert(count && eligible[1]?.asOf !== count.asOf, parent + " missing or ambiguous eligible share count");
    const conversion = input.fx.find(f => f.pair === currency + "USD=X");
    if (currency !== "USD") assert(conversion && conversion.date === session && Date.parse(conversion.published) <= Math.min(fx,retrieved)
      && Date.parse(conversion.published) >= Date.parse(session), parent + " missing, delayed or inverted FX");
    const usdPerUnit = conversion?.close ?? 1;
    parents[parent] = {
      subsidiary, symbol, currency, price: row.price, priceDate, closure, usdPerUnit, fxDate: conversion?.date ?? null,
      shares: count.count, sharesAsOf: count.asOf, sharesPublished: count.published, parentShare,
      ownershipSource: ownershipSource(stake), ownershipAsOf: own.period, ownershipFiled: own.filed,
      minorityValueUsd: Math.round((1-parentShare) * count.count * row.price * usdPerUnit),
    };
  }
  return validateMinorities({source:source(input.provider), retrieved:input.retrieved, parents},session,closures);
}

const savedRow = z.strictObject({
  subsidiary:z.string(), symbol:z.string(), currency, price:z.number().positive(), priceDate:date, closure:z.string().nullable(),
  usdPerUnit:z.number().positive(), fxDate:date.nullable(), shares:z.int().positive(), sharesAsOf:date, sharesPublished:instant,
  parentShare:z.number(), ownershipSource:z.string(), ownershipAsOf:date, ownershipFiled:instant, minorityValueUsd:z.int().positive(),
});
const savedFile = z.strictObject({source:z.enum([source("fixture"),source("Yahoo Finance")]), retrieved:instant,
  parents:z.record(z.string(),savedRow)});

// Only this frozen file omitted the FX and publication dates. Its close and
// conversion were saved to 4 and 6 decimals respectively, after valuation.
const legacy = "f30db1e5757fde2f9dab3ad69a27e080cdf8aaaf21b1d0017f60c03248721142";
export function validateMinorities(raw: unknown, session: string, closures: Closures = {}): ListedMinorityFile {
  const {close} = cutoff(session);
  if (session === "2026-12-08" && createHash("sha256").update(JSON.stringify(raw)).digest("hex") === legacy) {
    const file = raw as ListedMinorityFile;
    for (const r of Object.values(file.parents)) {
      const units = r.shares * (1-r.parentShare);
      const bound = units * (0.00005*r.usdPerUnit + (r.currency === "USD" ? 0 : (r.price+0.00005)*0.0000005)) + 0.5;
      assert(Math.abs(r.minorityValueUsd - units*r.price*r.usdPerUnit) <= bound, "Historical minority precision");
    }
    return file;
  }
  const file = savedFile.parse(raw);
  assert(Date.parse(file.retrieved) >= close && Object.keys(file.parents).length === LISTED_SUBSIDIARIES.length, "Incomplete minority snapshot");
  const conversions = new Map<string,number>();
  for (const stake of LISTED_SUBSIDIARIES) {
    const {parent, currency} = stake;
    const row = file.parents[parent];
    const local = market(stake,session,closures);
    assert(row && row.symbol === stake.symbol && row.subsidiary === stake.subsidiary && row.currency === currency
      && row.priceDate === local.priceDate && row.closure === local.closure, parent + " invalid minority quote");
    const fx = row.usdPerUnit;
    // Broad inversion guards for USD per local unit. Changes outside these ranges need review.
    assert((currency === "USD" ? fx === 1 : currency === "HKD" ? fx > 0.10 && fx < 0.16 : fx > 0.3 && fx < 1)
      && row.fxDate === (currency === "USD" ? null : session) && (conversions.get(currency) ?? fx) === fx,
      parent + " inconsistent or inverted FX");
    conversions.set(currency,fx);
    assert(row.ownershipSource === ownershipSource(stake) && row.parentShare === stake.parentShare && row.ownershipAsOf === stake.period
      && row.ownershipAsOf >= shift(session,-460) && row.ownershipAsOf < row.ownershipFiled.slice(0,10)
      && Date.parse(row.ownershipFiled) <= close, parent + " ineligible ownership");
    assert(row.sharesAsOf <= row.priceDate && row.sharesAsOf >= shift(session,-220) && row.sharesAsOf <= row.sharesPublished.slice(0,10)
      && Date.parse(row.sharesPublished) <= close, parent + " ineligible share basis");
    assert(row.minorityValueUsd === Math.round((1-row.parentShare)*row.shares*row.price*fx), parent + " minority value mismatch");
  }
  return file;
}
