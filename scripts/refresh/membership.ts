import assert from "node:assert/strict";
import { z } from "zod";
import { type IndexChange, indexMoved } from "../../src/data/universe/indexChange";
import type { Manifest } from "../universe/manifest";
import type { parseConstituents } from "../universe/members";
import { type Listing, priorListings } from "./filings";
import recorded from "./membershipChanges.json";

const day = z.iso.date();
const name = z.strictObject({ ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/), name: z.string().trim().min(1).max(120) });
const listed = name.extend({ cik: z.string().regex(/^\d{10}$/) });
const change = z.strictObject({
  announced: day, effective: day, source: z.url({ protocol: /^https$/, hostname: /^press\.spglobal\.com$/ }), reviewed: day,
  added: z.array(listed), removed: z.array(listed),
}).refine(c => c.announced < c.effective && c.announced <= c.reviewed && c.added.length + c.removed.length > 0);
export type RecordedChange = z.infer<typeof change>;
/** Index changes a person has checked against S&P's own announcement. */
export const RECORDED: readonly RecordedChange[] = z.array(change).parse(recorded);

/**
 * How many differences from the saved list may go unreviewed. A quarterly rebalance moves a handful of companies. More
 * than ten, the number of companies containment also treats as one shared failure, means the table is wrong or the list
 * is far out of date.
 */
export const UNREVIEWED_LIMIT = 10;
const unreviewed = z.strictObject({ added: z.array(name), removed: z.array(name), reclassified: z.array(name.shape.ticker) })
  .refine(u => u.added.length + u.removed.length + u.reclassified.length <= UNREVIEWED_LIMIT, "Too many unreviewed index changes");
export const IndexChangeRecord = z.strictObject({
  checked: day, source: z.string().trim().min(1).max(300),
  reviewed: z.array(z.strictObject({ announced: day, effective: day, source: change.shape.source, added: z.array(name), removed: z.array(name) })),
  unreviewed,
});

/** The recorded changes in effect at `session` that `active`, the saved listings, does not reflect yet. */
export function pendingChanges(session: string, active: readonly Listing[], changes: readonly RecordedChange[] = RECORDED) {
  const saved = new Map(active.map(l => [l.ticker, l]));
  return changes.filter(c => c.effective <= session).flatMap(c => {
    const added = c.added.filter(l => !saved.has(l.ticker)), removed = c.removed.filter(l => saved.has(l.ticker));
    for (const l of removed) assert.equal(saved.get(l.ticker)!.cik, l.cik, l.ticker + " recorded index change names another issuer");
    return added.length || removed.length ? [{ ...c, added, removed }] : [];
  });
}

type Row = ReturnType<typeof parseConstituents>[number];
/**
 * The saved list against the index's public table. The saved companies stay covered either way: a change here is
 * recorded and shown, never applied. Recorded changes must be in the table exactly as reviewed. A few others are
 * returned as unreviewed. An unreadable or mostly different table, a repeated row or a changed CIK stops.
 */
export function compareMembership(session: string, prior: Manifest, rows: readonly Row[], source: string,
  changes: readonly RecordedChange[] = RECORDED): IndexChange | null {
  assert(rows.length >= 495 && rows.length <= 510, "Expected about 503 index rows, found " + rows.length);
  const active = priorListings(prior), saved = new Map(active.map(l => [l.ticker, l]));
  const table = new Map(rows.map(r => [r.ticker, r]));
  assert.equal(table.size, rows.length, "The index table repeats a ticker");
  for (const r of rows) assert(!saved.has(r.ticker) || saved.get(r.ticker)!.cik === r.cik, r.ticker + " CIK differs from the index table");
  const pending = pendingChanges(session, active, changes);
  for (const { added, removed } of pending) {
    for (const l of added) assert.equal(table.get(l.ticker)?.cik, l.cik, l.ticker + " recorded as joining the index, but the table does not show it");
    for (const l of removed) assert(!table.has(l.ticker), l.ticker + " recorded as leaving the index, but the table still lists it");
  }
  // The table can show an announced change before it takes effect. The saved list is still the index until then.
  const known = new Set([...pending, ...changes.filter(c => c.effective > session)].flatMap(c => [...c.added, ...c.removed]).map(l => l.ticker + l.cik));
  const plain = (l: { ticker: string; name: string }) => ({ ticker: l.ticker, name: l.name });
  const nameOf = (ticker: string) => prior.entries.find(e => e.ticker === ticker || e.otherClasses?.includes(ticker))!.name;
  const open = {
    added: rows.filter(r => !saved.has(r.ticker) && !known.has(r.ticker + r.cik)).map(plain),
    removed: active.filter(l => !table.has(l.ticker) && !known.has(l.ticker + l.cik)).map(l => ({ ticker: l.ticker, name: nameOf(l.ticker) })),
    reclassified: prior.entries.filter(e => {
      const r = table.get(e.ticker);
      return r && (e.gicsSector !== r.gicsSector || e.group !== r.gicsSubIndustry || e.addedToIndex !== r.addedToIndex);
    }).map(e => e.ticker),
  };
  unreviewed.parse(open);
  if (!pending.length && !open.added.length && !open.removed.length && !open.reclassified.length) return null;
  return IndexChangeRecord.parse({ checked: session, source, unreviewed: open,
    reviewed: pending.map(({ announced, effective, source, added, removed }) => ({ announced, effective, source, added: added.map(plain), removed: removed.map(plain) })) });
}

/**
 * The candidate's list against main's (`saved`) and the recorded changes on main, worked out here rather than taken from
 * the evidence. The covered companies never change in a weekly release. While the index has moved, the list keeps the
 * date and source it was last the index at, and every recorded change is shown.
 */
export function verifyMembership(candidate: Manifest, saved: Manifest, session: string, changes: readonly RecordedChange[] = RECORDED) {
  const ids = (m: Manifest) => m.entries.map(e => [e.ticker, e.cik, e.gicsSector, e.group, e.addedToIndex, e.otherClasses ?? []]);
  assert.deepEqual(ids(candidate), ids(saved), "The covered companies differ from the last release");
  const { indexChange } = candidate;
  if (indexChange) IndexChangeRecord.parse(indexChange);
  assert(!indexChange || indexChange.checked === session, "The index was compared at another close");
  const plain = (l: { ticker: string; name: string }) => ({ ticker: l.ticker, name: l.name });
  assert.deepEqual(indexChange?.reviewed ?? [], pendingChanges(session, priorListings(saved), changes).map(c =>
    ({ announced: c.announced, effective: c.effective, source: c.source, added: c.added.map(plain), removed: c.removed.map(plain) })),
  "Index changes differ from the recorded ones");
  if (indexMoved(indexChange)) assert.deepEqual([candidate.asOf, candidate.description, candidate.source], [saved.asOf, saved.description, saved.source],
    "The list claims a date after the index changed");
  else assert.equal(candidate.asOf, session, "The list is not dated at this close");
}
