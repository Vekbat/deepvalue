import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadSnapshot, type CompanySnapshot } from "@/data/providers/demo";
import { carriedFrom, filingHold, holdNote, withheldCarry, type FilingHold, type FilingRegister } from "./filingHolds";

/**
 * The values a carried issuer keeps (scripts/refresh/carried.ts, owner policy Dec 20 2026): for each issuer the register
 * carries, the company file its last good release published (src/data/demo/<ticker>.json, kept as its exact text) and
 * the Terminal row that release published. Read from disk at request time, like the company files themselves
 * (src/data/providers/demo.ts), so the server bundle never compiles it; next.config.ts traces it into the functions that
 * read it.
 */
export type CarriedStore = {
  schema: 1;
  /** The release this store belongs to: the register's date (an empty store keeps the last release that wrote it). */
  asOf: string;
  issuers: Record<string, { company: string; row: Record<string, unknown> & { ticker: string }; riskFree: CarriedRate; partsFigures?: Record<string, number | null> }>;
};
/** The US ten-year Treasury yield the carried release valued the issuer on, with its own date and source. */
export type CarriedRate = { value: number; asOf: string; source: string; url: string };

let store: Promise<CarriedStore> | null = null;
export function loadCarried(): Promise<CarriedStore> {
  store ??= readFile(join(process.cwd(), "src", "data", "universe", "carried.json"), "utf8")
    .then(text => JSON.parse(text) as CarriedStore)
    .catch((error: unknown) => {
      store = null;
      throw error;
    });
  return store;
}

/**
 * The company file a carried issuer's last good release published, or null where the hold carries none. `from`: the store
 * to read, when not the saved release's (an offline check of another register).
 */
export async function carriedCompany(hold: FilingHold | null | undefined, from?: CarriedStore): Promise<CompanySnapshot | null> {
  if (!carriedFrom(hold)) return null;
  const entry = (from ?? await loadCarried()).issuers[hold!.ticker];
  if (!entry) throw Error(hold!.ticker + " is carried without its published company file");
  return JSON.parse(entry.company) as CompanySnapshot;
}

/** The risk-free rate a carried issuer's last good release valued it on, or undefined where the hold carries none. */
export async function carriedRiskFree(hold: FilingHold | null | undefined, from?: CarriedStore): Promise<CarriedRate | undefined> {
  if (!carriedFrom(hold)) return undefined;
  const entry = (from ?? await loadCarried()).issuers[hold!.ticker];
  if (!entry?.riskFree) throw Error(hold!.ticker + " is carried without its release's risk-free rate");
  return entry.riskFree;
}

/**
 * A carried issuer's Terminal row: exactly the row its last good release published, flagged. It is open for review, its
 * note says why it is not updated and the date its values are from, and `carriedAsOf` dates its price and values.
 */
export async function carriedRow<T extends { ticker: string }>(hold: FilingHold | null | undefined, store?: CarriedStore): Promise<(T & {
  state: "review"; note: string; carriedAsOf: string }) | null> {
  const from = carriedFrom(hold);
  if (!from) return null;
  const current = store ?? await loadCarried();
  const entry = current.issuers[hold!.ticker];
  if (!entry || entry.row.ticker !== hold!.ticker) throw Error(hold!.ticker + " is carried without its published row");
  // The flag is dated by the release the store belongs to: "Not updated for 5 weeks" once escalated.
  return { ...(entry.row as unknown as T), state: "review", note: holdNote(hold!, current.asOf), carriedAsOf: from.asOf };
}

/**
 * A saved issuer as the saved release publishes it, when that release carries it with values: the company file its last
 * good release published (statements and quote together), the date its values are from, the flag every surface shows and
 * the risk-free rate that release used. Null for any other issuer, whose own saved file is current. Every route, export
 * and API that reads a saved issuer's quote, statements or rate goes through this (or carriedCompany), so no surface
 * serves this week's close under a carried issuer's name. `register`/`store`: another release's (an offline check).
 */
export async function carriedIssuer(ticker: string, register?: FilingRegister, store?: CarriedStore): Promise<{
  snapshot: CompanySnapshot; asOf: string; note: string; riskFree: CarriedRate } | null> {
  const hold = filingHold(ticker.trim().toUpperCase(), register);
  const from = carriedFrom(hold);
  if (!from) return null;
  const current = store ?? await loadCarried();
  const entry = current.issuers[hold!.ticker];
  if (!entry) throw Error(hold!.ticker + " is carried without its published company file");
  return { snapshot: JSON.parse(entry.company) as CompanySnapshot, asOf: from.asOf, note: holdNote(hold!, register?.asOf), riskFree: entry.riskFree };
}

/**
 * The company file a saved issuer publishes: a carried issuer's last good release's, one carried with no good values to
 * keep without its quote (withheldCarry), any other's own saved file.
 */
export async function publishedSnapshot(ticker: string): Promise<CompanySnapshot> {
  const carried = await carriedIssuer(ticker);
  if (carried) return carried.snapshot;
  const snapshot = await loadSnapshot(ticker);
  return withheldCarry(filingHold(ticker.trim().toUpperCase())) ? { ...snapshot, quote: null } : snapshot;
}
