// The S&P 500 can change before this site's coverage does. The saved list then keeps the date it was last the index,
// and this says what has changed since (scripts/refresh/membership.ts writes it, companies.json carries it).

import { longDate } from "../../workspace/format";

export interface IndexName { ticker: string; name: string }
export interface IndexChange {
  /** The close the public constituents table was read at. */
  checked: string;
  source: string;
  /** Changes reviewed against S&P's announcement (scripts/refresh/membershipChanges.json). */
  reviewed: { announced: string; effective: string; source: string; added: IndexName[]; removed: IndexName[] }[];
  /** Differences in the public table that nobody has reviewed yet, including members it classifies differently. */
  unreviewed: { added: IndexName[]; removed: IndexName[]; reclassified: string[] };
}

/** Whether the index itself differs from the saved list. A different classification alone does not make it differ. */
export const indexMoved = (change: IndexChange | undefined): change is IndexChange =>
  !!change && change.reviewed.length + change.unreviewed.added.length + change.unreviewed.removed.length > 0;

const names = (list: readonly IndexName[]) => {
  const words = list.map((c) => `${c.name} (${c.ticker})`);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words.join("");
};
const both = (added: readonly IndexName[], joined: string, removed: readonly IndexName[], left: string) =>
  [added.length ? `${names(added)} ${joined}` : "", removed.length ? `${names(removed)} ${left}` : ""].filter(Boolean).join(", and ");

/** What a reader needs to know while the list is behind the index, or null while it is the index. */
export function indexNote({ asOf, indexChange }: { asOf: string; indexChange?: IndexChange }): string | null {
  if (!indexMoved(indexChange)) return null;
  const { reviewed, unreviewed, checked } = indexChange;
  const lines = reviewed.map((c) => `The S&P 500 changed on ${longDate(c.effective)}: ${both(c.added, "joined", c.removed, "left")}.`);
  const open = both(unreviewed.added, "added", unreviewed.removed, "missing");
  if (open) lines.push(`A public list of the index read at the ${longDate(checked)} close ${reviewed.length ? "also " : ""}shows ${open}. We have not reviewed that yet.`);
  return `${lines.join(" ")} This site still covers the companies in the index on ${longDate(asOf)}.`;
}
