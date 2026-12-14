import identities from "./issuer-baseline.json";
import { z } from "zod";
import { closeInstant } from "../../src/data/reference/exchangeCalendar";
import type { Manifest } from "../universe/manifest";

export { assertFilingBasis, filingsAtClose, factsAtClose, type FilingWindow } from "../../src/data/providers/edgar/eligibility";

const ticker = z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/);
const cik = z.string().regex(/^\d{10}$/).refine(x => Number(x) > 0);
const listing = z.strictObject({
  ticker, cik, security: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/),
});
export type Listing = z.infer<typeof listing>;
const announcement = z.strictObject({
  kind: z.enum(["add", "remove", "symbol", "merger", "spin-off", "delist"]),
  before: listing.nullable(), after: listing.nullable(),
  announced: z.iso.datetime({ offset: true }), effective: z.iso.datetime({ offset: true }),
  evidence: z.string().regex(/^[a-f0-9]{64}$/),
});
export type MembershipAction = z.infer<typeof announcement>;
type TableRow = { ticker: string; cik: string; addedToIndex: string | null };
type SecTicker = { ticker: string; cik_str: number };
// SEC company_tickers.json retrieval on 2026-12-13. The baseline retains only
// the 537 relevant symbol/CIK pairs, including the three additional classes.
// A new owner of a reused ticker must be reconciled before using that history.
export function checkIdentity(symbol: string, issuer:string, sec:readonly SecTicker[]=identities) {
  ticker.parse(symbol);
  cik.parse(issuer);
  const matched=sec.filter(s=>s.ticker.toUpperCase().replaceAll(".","-")===symbol);
  const previous=identities.find(s=>s.ticker===symbol);
  if (matched.length!==1 || matched[0].cik_str!==Number(issuer) || previous && previous.cik_str!==Number(issuer))
    throw Error(symbol+" has missing, changed or ambiguous SEC identity");
}

/** Initial security IDs are anchored to the first reviewed listing. A symbol event carries the
 * original ID forward. Keeping classes distinct here avoids merging two voting classes by CIK. */
export function priorListings(manifest: Manifest): Listing[] {
  return manifest.entries.filter(entry => entry.inIndex !== false).flatMap(entry => {
    const ids = (entry as { securityIds?: Record<string, string> }).securityIds;
    return [entry.ticker, ...entry.otherClasses ?? []].map(ticker => ({
      cik: entry.cik, ticker, security: ids?.[ticker] ?? "sec-" + entry.cik + "-" + ticker,
    }));
  });
}

export function reconcileMembership(
  session: string, prior: readonly Listing[], rows: readonly TableRow[],
  sec: readonly SecTicker[], announcements: readonly MembershipAction[],
) {
  const close = Date.parse(closeInstant(session));
  const active = new Map<string, Listing>();
  const seen = new Set<string>();
  const historical: Listing[] = [];
  const queued: MembershipAction[] = [];
  const insert = (row: Listing) => {
    if (active.has(row.ticker) || seen.has(row.security)) throw Error("Ambiguous security " + row.ticker);
    active.set(row.ticker, row);
    seen.add(row.security);
  };
  for (const row of z.array(listing).max(2000).parse(prior)) insert(row);
  const actions = z.array(announcement).max(2000).parse(announcements)
    .sort((a, b) => Date.parse(a.effective) - Date.parse(b.effective) || a.evidence.localeCompare(b.evidence));
  for (const action of actions) {
    const { before, after, kind } = action;
    const from = before && active.get(before.ticker);
    if (Date.parse(action.effective) > close || Date.parse(action.announced) > close) {
      queued.push(action);
      continue;
    }
    if ((kind === "add" && (before || !after)) ||
        ((kind === "remove" || kind === "delist") && (!before || after)) ||
        (kind === "symbol" && (!before || !after || before.cik !== after.cik || before.security !== after.security || before.ticker === after.ticker)) ||
        (kind === "merger" && (!before || (after && before.security === after.security))) ||
        (kind === "spin-off" && (!before || !after || before.cik === after.cik))) {
      throw Error("Inconsistent " + kind + " announcement");
    }
    if (before && (!from || before.cik !== from.cik || before.security !== from.security)) throw Error("Unknown predecessor security " + before.ticker);
    if (before && kind !== "spin-off") {
      active.delete(before.ticker);
      historical.push(before);
      if (kind === "symbol") seen.delete(before.security);
    }
    if (after) {
      // A merger into an existing member retires the target without creating a second survivor.
      const survivor = active.get(after.ticker);
      if (kind !== "merger" || survivor?.security !== after.security || survivor.cik !== after.cik) insert(after);
    }
  }

  const listed = new Set<string>();
  const mapping = new Map<string, string>();
  for (const row of sec) {
    const symbol = row.ticker.toUpperCase().replace(".", "-");
    if (!active.has(symbol)) continue;
    if (mapping.has(symbol) || !Number.isSafeInteger(row.cik_str) || row.cik_str <= 0) throw Error("Ambiguous SEC mapping for " + symbol);
    mapping.set(symbol, String(row.cik_str).padStart(10, "0"));
  }
  for (const row of rows) {
    ticker.parse(row.ticker);
    const matched = active.get(row.ticker);
    if (!matched || matched.cik !== row.cik || listed.has(row.ticker) ||
        (row.addedToIndex && z.iso.date().parse(row.addedToIndex) > session)) throw Error("Unverified membership change for " + row.ticker);
    if (mapping.get(row.ticker) !== row.cik) throw Error("Missing or conflicting SEC mapping for " + row.ticker);
    listed.add(row.ticker);
  }
  const missing = [...active.keys()].filter(t => !listed.has(t));
  if (missing.length) throw Error("Membership removals need effective announcements for " + missing.sort().join(", "));
  const sorted = [...active.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
  return { active: sorted, historical, queued };
}
