import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompanySnapshot } from "@/data/providers/demo";
import { carriedFrom, holdNote, type FilingHold } from "./filingHolds";

/**
 * The values a carried issuer keeps (scripts/refresh/carried.ts, owner policy Dec 20 2026): for each issuer the register
 * carries, the company file its last good release published (src/data/demo/<ticker>.json, kept as its exact text) and
 * the Terminal row that release published. Read from disk at request time, like the company files themselves
 * (src/data/providers/demo.ts), so the server bundle never compiles it; next.config.ts traces it into the functions that
 * read it.
 */
export type CarriedStore = {
  schema: 1;
  /** The release this store belongs to: the register's date. */
  asOf: string;
  issuers: Record<string, { company: string; row: Record<string, unknown> & { ticker: string } }>;
};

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
