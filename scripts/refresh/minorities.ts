import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { z } from "zod";
import { closeInstant, shift, ZONE } from "../../src/data/reference/exchangeCalendar";
import { foreignClosures, type Closures } from "./foreignCalendar";
import basis from "./shareBasis.json";
export type { Closures } from "./foreignCalendar";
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
const observationRun = z.union([z.string().regex(/^[1-9]\d{0,19}$/),z.literal("legacy-2026-12-11")]);
const amount = { asOf: date, count: z.int().positive() };
// A vendor time series establishes availability by the time we read it. It
// cannot establish when a particular observation was first published.
const shares = z.union([
  z.strictObject({ ...amount, published: instant }),
  z.strictObject({ ...amount, observedBy: instant, observationRun }),
]);
const ownership = z.strictObject({
  report: z.string().max(100), period: date, filed: instant, quote: z.string().max(300), parentShare: z.number().gt(0).lt(1),
  form: z.enum(["10-Q", "10-K"]).optional(), accession: z.string().regex(/^\d{10}-\d{2}-\d{6}$/).optional(),
});
type Ownership = z.infer<typeof ownership>;

// SEC acceptance times and verbatim passages reviewed for the live feed.
// The September 10-Qs supersede the original annual basis, including the
// Sands purchases and Wynn's revised percentage. Imperial's 10-Q describes
// buyback intentions, so retain its affirmative annual ownership disclosure.
export const REVIEWED_OWNERSHIP = {
  LVS: {
    report: "Las Vegas Sands", form: "10-Q", period: "2026-09-30", parentShare: 0.7556,
    accession: "0001300514-26-000103", filed: "2026-10-23T20:09:33.000Z",
    quote: "ownership of SCL to approximately 75.56 % as of September 30, 2026",
  },
  WYNN: {
    report: "Wynn Resorts", form: "10-Q", period: "2026-09-30", parentShare: 0.71,
    accession: "0001174922-26-000079", filed: "2026-11-05T21:42:09.000Z",
    quote: "the Company owns approximately 71 % of Wynn Macau, Limited",
  },
  MGM: {
    report: "MGM Resorts", form: "10-Q", period: "2026-09-30", parentShare: 0.56,
    accession: "0000789570-26-000107", filed: "2026-10-28T20:19:54.000Z",
    quote: "the Company has an approximate 56 % controlling interest in MGM China Holdings Limited",
  },
  MPC: {
    report: "Marathon Petroleum", form: "10-Q", period: "2026-09-30", parentShare: 0.64,
    accession: "0001510295-26-000071", filed: "2026-11-03T18:03:45.000Z",
    quote: "we owned approximately 64 percent of the outstanding MPLX common units",
  },
  XOM: {
    report: "Imperial Oil", form: "10-K", period: "2025-12-31", parentShare: 0.696,
    accession: "0000049938-26-000009", filed: "2026-02-18T21:10:47.000Z",
    quote: "Exxon Mobil Corporation (\"ExxonMobil\") owns approximately 69.6 percent of the outstanding shares",
  },
  NWSA: {
    report: "News Corp", form: "10-Q", period: "2026-09-30", parentShare: 0.62,
    accession: "0001564708-26-000250", filed: "2026-11-05T12:03:43.000Z",
    quote: "the Company’s 62.0% interest in REA Group",
  },
} as const satisfies Record<Stake["parent"], Required<Ownership>>;

const currency = z.enum(["USD", "HKD", "AUD"]);
const observation = z.strictObject({
  parent: z.string(), symbol: z.string(), currency, priceDate: date, price: z.number().positive(),
  shares: z.array(shares).min(1).max(100), sharesHeld: z.strictObject(amount).optional(), ownership, actionsReviewedThrough: date,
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
function market(stake: Stake, session: string, closures: Closures) {
  const closed = stake.currency === "USD" ? undefined : closures[stake.currency];
  if (!closed) return { priceDate: session, closure: null };
  const previous = date.parse(closed.previous);
  assert(closed.session === session && previous < session && previous >= shift(session,-7)
    && ![0,6].includes(new Date(previous).getUTCDay()) && /^[\w. -]{3,100}$/.test(closed.reference),
    stake.parent + " invalid closure evidence");
  return { priceDate: previous, closure: closed.reference };
}
function ownershipBasis(stake: Stake, live: boolean, filed: string): Ownership {
  if (live) return REVIEWED_OWNERSHIP[stake.parent];
  const { report, period, quote, parentShare } = stake;
  return { report, period, quote, parentShare, filed };
}
function ownershipSource(s: Ownership) {
  const accession = s.accession ? " (" + s.accession + ")" : "";
  return s.report + " " + (s.form ?? "10-K") + " for " + s.period + accession + ': "' + s.quote + '"';
}
const source = (provider: MinorityEvidence["provider"]) => provider + " regular close, USD conversion and ordinary shares. "
  + (provider === "fixture" ? "Ownership from quoted annual filings." : "Ownership from reviewed SEC filings.");
function cutoff(session: string) {
  // Same-session FX may be fixed after the equity close, by 18:00 Eastern.
  const close = Date.parse(closeInstant(session));
  const localHour = Number(new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York",hour:"2-digit",hourCycle:"h23"}).format(close));
  return {close, fx:close + (18-localHour)*3600000};
}

export function buildMinorities(raw: unknown, session: string, closures: Closures = foreignClosures(session)) {
  const input = evidence.parse(raw);
  const { close, fx } = cutoff(session);
  const retrieved = Date.parse(input.retrieved);
  assert(retrieved >= close, "Minority collection precedes equity close");
  const parents: ListedMinorityFile["parents"] = {};
  for (const stake of LISTED_SUBSIDIARIES) {
    const { parent, symbol, subsidiary, currency } = stake;
    const row = input.observations.find(r => r.parent === parent);
    assert(row && row.symbol === symbol && row.currency === currency && row.actionsReviewedThrough === session,
      parent + " missing or mismatched security, currency or action review");
    const { priceDate, closure } = market(stake,session,closures);
    assert(row.priceDate === priceDate, parent + " stale local price");
    const own = ownershipBasis(stake, input.provider === "Yahoo Finance", row.ownership.filed);
    assert.deepEqual(row.ownership, own, parent + " ownership filing needs review");
    const { parentShare } = own;
    const eligible = row.shares.filter(s => s.asOf <= session && ("published" in s ? Date.parse(s.published) <= close : Date.parse(s.observedBy) < close))
      .sort((a,b) => b.asOf.localeCompare(a.asOf));
    const count = eligible[0];
    assert(count && eligible[1]?.asOf !== count.asOf, parent + " missing or ambiguous eligible share count");
    const conversion = input.fx.find(f => f.pair === currency + "USD=X");
    if (currency !== "USD") assert(conversion && conversion.date === session && Date.parse(conversion.published) <= Math.min(fx,retrieved)
      && Date.parse(conversion.published) >= Date.parse(session), parent + " missing, delayed or inverted FX");
    const usdPerUnit = conversion?.close ?? 1;
    parents[parent] = {
      subsidiary, symbol, currency, price: row.price, priceDate, closure, usdPerUnit, fxDate: conversion?.date ?? null,
      shares: count.count, sharesAsOf: count.asOf,
      ...("published" in count ? { sharesPublished: count.published }
        : { sharesObservedBy: count.observedBy, sharesObservationRun: count.observationRun }),
      ...(row.sharesHeld ? { sharesHeld: row.sharesHeld } : {}),
      parentShare,
      ownershipSource: ownershipSource(own), ownershipAsOf: own.period, ownershipFiled: own.filed,
      minorityValueUsd: Math.round((1-parentShare) * count.count * row.price * usdPerUnit),
    };
  }
  return validateMinorities({source:source(input.provider), retrieved:input.retrieved, parents},session,closures);
}

const savedRow = z.strictObject({
  subsidiary:z.string(), symbol:z.string(), currency, price:z.number().positive(), priceDate:date, closure:z.string().nullable(),
  usdPerUnit:z.number().positive(), fxDate:date.nullable(), shares:z.int().positive(), sharesAsOf:date,
  sharesPublished:instant.optional(), sharesObservedBy:instant.optional(), sharesObservationRun:observationRun.optional(),
  sharesHeld:z.strictObject(amount).optional(),
  parentShare:z.number(), ownershipSource:z.string(), ownershipAsOf:date, ownershipFiled:instant, minorityValueUsd:z.int().positive(),
});
const savedFile = z.strictObject({source:z.enum([source("fixture"),source("Yahoo Finance")]), retrieved:instant,
  parents:z.record(z.string(),savedRow)});

// Only this frozen file omitted the FX and publication dates. Its close and
// conversion were saved to 4 and 6 decimals respectively, after valuation.
const legacy = "f30db1e5757fde2f9dab3ad69a27e080cdf8aaaf21b1d0017f60c03248721142";
export function validateMinorities(raw: unknown, session: string, closures: Closures = foreignClosures(session)): ListedMinorityFile {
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
    const own = ownershipBasis(stake, file.source === source("Yahoo Finance"), row.ownershipFiled);
    assert(row.ownershipSource === ownershipSource(own) && row.parentShare === own.parentShare
      && row.ownershipAsOf === own.period && row.ownershipFiled === own.filed
      && row.ownershipAsOf >= shift(session,-460) && row.ownershipAsOf < row.ownershipFiled.slice(0,10)
      && Date.parse(row.ownershipFiled) <= close, parent + " ineligible ownership");
    if(row.sharesObservationRun==="legacy-2026-12-11") {
      const original=basis.find(b=>b.parent===parent)?.shares;
      assert(original && row.sharesAsOf===original.asOf && row.shares===original.count &&
        row.sharesObservedBy===original.published, parent+" invalid legacy observation");
    }
    const maxDays=currency==="USD"?220:260;
    const knownBy = row.sharesPublished ?? row.sharesObservedBy;
    assert(knownBy && (row.sharesPublished ? !row.sharesObservedBy && !row.sharesObservationRun : row.sharesObservationRun)
      && row.sharesAsOf <= row.priceDate && row.sharesAsOf >= shift(session,-maxDays) && row.sharesAsOf <= knownBy.slice(0,10)
      && (row.sharesPublished ? Date.parse(knownBy) <= close : Date.parse(knownBy) < close), parent + " ineligible share basis");
    assert(!row.sharesHeld || row.sharesHeld.asOf !== row.sharesAsOf || row.sharesHeld.count !== row.shares, parent + " share count flagged without a difference");
    assert(row.minorityValueUsd === Math.round((1-row.parentShare)*row.shares*row.price*fx), parent + " minority value mismatch");
  }
  return file;
}

/**
 * Each share count the candidate saves, against main's: the same evidenced count (flagged where the feed now lists
 * another), or a later one captured before this session's close, from the day before the release Friday on.
 */
export function verifyShareCounts(candidate: ListedMinorityFile, saved: ListedMinorityFile, week: {friday: string; close: string}) {
  const basis = (r: ListedMinorityFile["parents"][string]) => [r.sharesAsOf, r.shares, r.sharesPublished ?? null, r.sharesObservedBy ?? null, r.sharesObservationRun ?? null];
  for (const { parent } of LISTED_SUBSIDIARIES) {
    const row = candidate.parents[parent], before = saved.parents[parent];
    if (row.sharesAsOf === before.sharesAsOf && row.shares === before.shares) {
      assert.deepEqual(basis(row), basis(before), parent + " share evidence changed without a new count");
      continue;
    }
    assert(!row.sharesHeld && row.sharesAsOf > before.sharesAsOf && row.sharesObservedBy
      && new Date(row.sharesObservedBy).toLocaleDateString("en-CA", { timeZone: ZONE }) >= shift(week.friday, -1)
      && Date.parse(row.sharesObservedBy) < Date.parse(week.close), parent + " new share count has no capture from this week");
  }
}
